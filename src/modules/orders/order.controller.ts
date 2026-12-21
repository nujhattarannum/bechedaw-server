import { Response } from "express";
import { ObjectId } from "mongodb";
import Stripe from "stripe";
import { getDB } from "../../config/db.js";
import { AuthRequest } from "../../middlewares/auth.middleware.js";
import { env } from "../../config/env.js";

const stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY) : null;

export async function createCheckout(req: AuthRequest, res: Response) {
  const { listingId, gateway = "stripe", shippingAddress } = req.body;
  if (!ObjectId.isValid(listingId)) {
    return res.status(400).json({ message: "Invalid listing ID." });
  }

  const listing = await getDB()
    .collection("listings")
    .findOne({ _id: new ObjectId(listingId), status: "approved" });

  if (!listing) {
    return res.status(404).json({ message: "Listing unavailable for purchase." });
  }

  const orderDoc = {
    listing: listing._id,
    buyer: req.user!._id,
    seller: listing.seller,
    amount: Number(listing.price),
    gateway,
    status: "pending",
    shippingAddress,
    createdAt: new Date(),
  };

  const ordersCol = getDB().collection("orders");
  const result = await ordersCol.insertOne(orderDoc);
  const orderId = result.insertedId.toString();

  if (gateway === "stripe" && stripe) {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          price_data: {
            currency: "bdt",
            product_data: { name: listing.title },
            unit_amount: Number(listing.price) * 100,
          },
          quantity: 1,
        },
      ],
      success_url: `${env.CLIENT_URL}/dashboard/user/orders?success=1`,
      cancel_url: `${env.CLIENT_URL}/listings/${listing._id.toString()}?cancelled=1`,
      metadata: { orderId },
    });

    await ordersCol.updateOne(
      { _id: result.insertedId },
      { $set: { stripeSessionId: session.id } }
    );

    return res.json({ url: session.url, orderId });
  }

  return res.json({
    url: `${env.CLIENT_URL}/dashboard/user/orders?orderId=${orderId}`,
    orderId,
  });
}

export async function getMyOrders(req: AuthRequest, res: Response) {
  const orders = await getDB()
    .collection("orders")
    .aggregate([
      { $match: { buyer: req.user!._id } },
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: "listings",
          localField: "listing",
          foreignField: "_id",
          as: "listingInfo",
        },
      },
      {
        $addFields: {
          listing: { $arrayElemAt: ["$listingInfo", 0] },
        },
      },
      { $project: { listingInfo: 0 } },
    ])
    .toArray();

  return res.json({ orders });
}