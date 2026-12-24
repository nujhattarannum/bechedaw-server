import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import crypto from "crypto";
import Stripe from "stripe";
import { requireAuth, AuthRequest } from "../../middlewares/auth.middleware.js";
import { getDB } from "../../config/db.js";

const router = Router();

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || "", {
  apiVersion: "2025-02-24.acacia" as Stripe.LatestApiVersion,
});

function idVariants(id: string) {
  return ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];
}

function toObjectIdIfValid(val: unknown): ObjectId | null {
  if (!val) return null;
  if (val instanceof ObjectId) return val;
  const str = String(val);
  return ObjectId.isValid(str) ? new ObjectId(str) : null;
}

function getBackendBaseUrl(req: Request): string {
  const configured =
    process.env.BACKEND_URL ||
    process.env.API_URL ||
    process.env.RENDER_EXTERNAL_URL;
  if (configured) return configured.replace(/\/$/, "");
  const host = req.get("host");
  return host ? `${req.protocol}://${host}` : "http://localhost:5000";
}

async function createNotification(
  db: ReturnType<typeof getDB>,
  params: {
    userId: string;
    type: "order_placed" | "payment_success";
    title: string;
    message: string;
  }
) {
  if (!params.userId) return;
  await db.collection("notifications").insertOne({
    userId: params.userId,
    type: params.type,
    title: params.title,
    message: params.message,
    isRead: false,
    createdAt: new Date(),
  });
}

// POST /api/payments/checkout — Create order + payment + Stripe session (server-priced)
router.post("/checkout", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { listingId, shippingAddress, phone } = req.body as {
      listingId?: string;
      shippingAddress?: string;
      phone?: string;
    };

    if (!listingId || !ObjectId.isValid(listingId)) {
      return res.status(400).json({ message: "Valid listingId is required." });
    }
    if (!shippingAddress?.trim() || !phone?.trim()) {
      return res
        .status(400)
        .json({ message: "Shipping address and phone number are required." });
    }

    const db = getDB();
    const listingObjectId = new ObjectId(listingId);
    const listing = await db
      .collection("listings")
      .findOne({ _id: listingObjectId });

    if (!listing) {
      return res.status(404).json({ message: "Listing not found." });
    }
    if (!["approved", "active"].includes(String(listing.status))) {
      return res
        .status(400)
        .json({ message: "Listing is not available for purchase." });
    }

    const sellerRaw = listing.sellerId ?? listing.seller;
    const sellerObjectId = toObjectIdIfValid(sellerRaw);
    const sellerIdStr = sellerRaw ? String(sellerRaw) : "";

    if (sellerIdStr === req.user!._id.toString()) {
      return res
        .status(400)
        .json({ message: "You cannot buy your own listing." });
    }

    // Prevent multiple active/paid orders on the same listing
    const existingPaidOrder = await db.collection("orders").findOne({
      listingId: { $in: [listingId, listingObjectId] },
      paymentStatus: "paid",
    });
    if (existingPaidOrder) {
      return res
        .status(409)
        .json({ message: "This listing has already been paid for." });
    }

    const amount = Number(listing.price);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ message: "Invalid listing price." });
    }

    const sellerDoc = sellerObjectId
      ? await db
          .collection("user")
          .findOne({ _id: sellerObjectId }, { projection: { name: 1, email: 1 } })
      : null;

    const now = new Date();
    const orderDoc = {
      listingId: listingObjectId,
      listingTitle: listing.title,
      buyerId: req.user!._id.toString(),
      buyerName: req.user!.name,
      buyerEmail: req.user!.email,
      sellerId: sellerIdStr,
      sellerName: sellerDoc?.name || "Seller",
      sellerEmail: sellerDoc?.email || "",
      amount,
      currency: "BDT",
      shippingAddress: shippingAddress.trim(),
      phone: phone.trim(),
      status: "pending",
      paymentStatus: "pending",
      createdAt: now,
      updatedAt: now,
    };

    const orderInsert = await db.collection("orders").insertOne(orderDoc);
    const orderId = orderInsert.insertedId;

    const transactionId = `TXN-${Date.now()}-${crypto
      .randomBytes(4)
      .toString("hex")
      .toUpperCase()}`;

    const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
    const backendUrl = getBackendBaseUrl(req);

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          price_data: {
            currency: "bdt",
            product_data: { name: String(listing.title) },
            unit_amount: Math.round(amount * 100),
          },
          quantity: 1,
        },
      ],
      metadata: {
        orderId: orderId.toString(),
        transactionId,
        buyerId: req.user!._id.toString(),
      },
      // Return to backend callback route for server-side verification
      success_url: `${backendUrl}/api/payments/callback?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${frontendUrl}/checkout/cancel?orderId=${orderId.toString()}&listingId=${listingObjectId.toString()}`,
    });

    const paymentDoc = {
      transactionId,
      orderId,
      orderIdString: orderId.toString(),
      listingId: listingObjectId,
      buyerId: req.user!._id.toString(),
      buyerName: req.user!.name,
      sellerId: sellerIdStr,
      sellerName: sellerDoc?.name || "Seller",
      amount,
      currency: "BDT",
      method: "Stripe",
      stripeSessionId: session.id,
      status: "pending",
      gatewayResponse: null,
      createdAt: now,
    };

    await db.collection("payments").insertOne(paymentDoc);

    await createNotification(db, {
      userId: sellerIdStr,
      type: "order_placed",
      title: "New Order Placed",
      message: `${req.user!.name} placed an order for "${listing.title}" (BDT ${amount}).`,
    });

    return res.status(201).json({
      orderId: orderId.toString(),
      transactionId,
      checkoutUrl: session.url,
    });
  } catch (err) {
    console.error("Checkout error:", err);
    return res.status(500).json({ message: "Failed to initialize checkout." });
  }
});

// GET /api/payments/callback — Server-side verification on return
router.get("/callback", async (req: Request, res: Response) => {
  const sessionId = String(req.query.session_id || "");
  const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";

  if (!sessionId) {
    return res.redirect(`${frontendUrl}/dashboard/user/orders?payment=failed`);
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const orderIdStr = session.metadata?.orderId;

    if (!orderIdStr || !ObjectId.isValid(orderIdStr)) {
      return res.redirect(`${frontendUrl}/dashboard/user/orders?payment=failed`);
    }

    const db = getDB();
    const orderObjectId = new ObjectId(orderIdStr);
    const order = await db.collection("orders").findOne({ _id: orderObjectId });

    if (!order || order.status === "cancelled") {
      return res.redirect(
        `${frontendUrl}/dashboard/user/orders/${orderIdStr}?payment=invalid`
      );
    }

    const isPaid = session.payment_status === "paid";

    if (isPaid && order.paymentStatus !== "paid") {
      await Promise.all([
        db.collection("payments").updateOne(
          { stripeSessionId: sessionId },
          {
            $set: {
              status: "paid",
              paidAt: new Date(),
              stripePaymentIntentId: session.payment_intent || null,
              gatewayResponse: {
                id: session.id,
                payment_status: session.payment_status,
                status: session.status,
              },
            },
          }
        ),
        db.collection("orders").updateOne(
          { _id: orderObjectId },
          {
            $set: {
              paymentStatus: "paid",
              status: "confirmed",
              paidAt: new Date(),
              updatedAt: new Date(),
            },
          }
        ),
        db.collection("listings").updateOne(
          { _id: order.listingId },
          { $set: { status: "sold", updatedAt: new Date() } }
        ),
      ]);

      await createNotification(db, {
        userId: String(order.buyerId),
        type: "payment_success",
        title: "Payment Successful",
        message: `Your payment of BDT ${order.amount} for "${order.listingTitle || "your order"}" succeeded.`,
      });
    } else if (!isPaid && order.paymentStatus === "pending") {
      await db.collection("payments").updateOne(
        { stripeSessionId: sessionId },
        {
          $set: {
            status: "failed",
            gatewayResponse: {
              id: session.id,
              payment_status: session.payment_status,
              status: session.status,
            },
          },
        }
      );
    }

    return res.redirect(
      `${frontendUrl}/dashboard/user/orders/${orderIdStr}?payment=${
        isPaid ? "success" : "failed"
      }`
    );
  } catch (err) {
    console.error("Payment callback error:", err);
    return res.redirect(`${frontendUrl}/dashboard/user/orders?payment=failed`);
  }
});

// POST /api/payments/webhook — Mount with express.raw({ type: "application/json" }) in app.ts
export async function handleStripeWebhook(req: Request, res: Response) {
  const sig = req.headers["stripe-signature"];
  const secret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!sig || !secret) {
    return res.status(400).send("Missing Stripe webhook signature or secret.");
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, secret);
  } catch (err) {
    return res
      .status(400)
      .send(
        `Webhook Error: ${
          err instanceof Error ? err.message : "Invalid signature"
        }`
      );
  }

  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const session = event.data.object as Stripe.Checkout.Session;
    const orderIdStr = session.metadata?.orderId;

    if (
      orderIdStr &&
      ObjectId.isValid(orderIdStr) &&
      session.payment_status === "paid"
    ) {
      const db = getDB();
      const orderObjectId = new ObjectId(orderIdStr);
      const order = await db.collection("orders").findOne({ _id: orderObjectId });

      if (order && order.status !== "cancelled" && order.paymentStatus !== "paid") {
        await Promise.all([
          db.collection("payments").updateOne(
            { stripeSessionId: session.id },
            {
              $set: {
                status: "paid",
                paidAt: new Date(),
                stripePaymentIntentId: session.payment_intent || null,
                gatewayResponse: {
                  eventType: event.type,
                  id: session.id,
                  payment_status: session.payment_status,
                },
              },
            }
          ),
          db.collection("orders").updateOne(
            { _id: orderObjectId },
            {
              $set: {
                paymentStatus: "paid",
                status: "confirmed",
                paidAt: new Date(),
                updatedAt: new Date(),
              },
            }
          ),
          db.collection("listings").updateOne(
            { _id: order.listingId },
            { $set: { status: "sold", updatedAt: new Date() } }
          ),
        ]);

        await createNotification(db, {
          userId: String(order.buyerId),
          type: "payment_success",
          title: "Payment Successful",
          message: `Your payment of BDT ${order.amount} for "${order.listingTitle || "your order"}" succeeded.`,
        });
      }
    }
  }

  return res.json({ received: true });
}

// GET /api/payments/history — Role-scoped payment history
router.get("/history", requireAuth, async (req: AuthRequest, res: Response) => {
  const db = getDB();
  const uid = req.user!._id.toString();
  const variants = idVariants(uid);

  const filter =
    req.user!.role === "admin"
      ? {}
      : req.user!.role === "seller"
        ? {
            $or: [
              { sellerId: { $in: variants } },
              { buyerId: { $in: variants } },
            ],
          }
        : { buyerId: { $in: variants } };

  const payments = await db
    .collection("payments")
    .find(filter)
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ payments });
});

export default router;