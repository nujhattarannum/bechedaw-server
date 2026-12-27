import { Router, Response } from "express";
import { ObjectId } from "mongodb";
import { requireAuth, AuthRequest } from "../../middlewares/auth.middleware.js";
import { getDB } from "../../config/db.js";

const router = Router();
router.use(requireAuth);

function idVariants(id: string) {
  return ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];
}

// A. Overview stats + recent orders & reviews
router.get("/overview", async (req: AuthRequest, res: Response) => {
  try {
    const db = getDB();
    const userId = req.user!._id;
    const variants = idVariants(userId.toString());

    const [orders, reviews, wishlistCount] = await Promise.all([
      db
        .collection("orders")
        .find({ $or: [{ buyerId: { $in: variants } }, { userId: { $in: variants } }] })
        .sort({ createdAt: -1 })
        .toArray(),
      db
        .collection("reviews")
        .find({ $or: [{ reviewerId: { $in: variants } }, { userId: { $in: variants } }] })
        .sort({ createdAt: -1 })
        .toArray(),
      db.collection("wishlist").countDocuments({
        $or: [{ userId: { $in: variants } }, { buyerId: { $in: variants } }],
      }),
    ]);

    const totalSpent = orders
      .filter(
        (o) =>
          o.paymentStatus === "paid" &&
          !["cancelled", "refunded"].includes(o.status)
      )
      .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);

    return res.json({
      stats: {
        totalOrders: orders.length,
        totalSpent,
        wishlistCount,
      },
      recentOrders: orders.slice(0, 5),
      recentReviews: reviews.slice(0, 5),
    });
  } catch (err) {
    console.error("User overview error:", err);
    return res.status(500).json({ message: "Failed to load user overview." });
  }
});

// B. My Orders
router.get("/orders", async (req: AuthRequest, res: Response) => {
  const variants = idVariants(req.user!._id.toString());
  const orders = await getDB()
    .collection("orders")
    .find({ $or: [{ buyerId: { $in: variants } }, { userId: { $in: variants } }] })
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ orders });
});

// C. Order Details
router.get("/orders/:id", async (req: AuthRequest, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid order ID." });
  }

  const db = getDB();
  const variants = idVariants(req.user!._id.toString());
  const order = await db.collection("orders").findOne({
    _id: new ObjectId(id),
    $or: [{ buyerId: { $in: variants } }, { userId: { $in: variants } }],
  });

  if (!order) {
    return res.status(404).json({ message: "Order not found." });
  }

  const existingReview = await db.collection("reviews").findOne({
    orderId: { $in: [id, new ObjectId(id)] },
  });

  return res.json({ order, hasReview: Boolean(existingReview) });
});

// Mark order as delivered (buyer confirmation)
router.patch("/orders/:id/deliver", async (req: AuthRequest, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid order ID." });
  }

  const db = getDB();
  const variants = idVariants(req.user!._id.toString());
  const objectId = new ObjectId(id);

  const result = await db.collection("orders").updateOne(
    {
      _id: objectId,
      $or: [{ buyerId: { $in: variants } }, { userId: { $in: variants } }],
      status: { $in: ["confirmed", "shipped"] },
    },
    {
      $set: {
        status: "delivered",
        deliveredAt: new Date(),
        updatedAt: new Date(),
      },
    }
  );

  if (result.matchedCount === 0) {
    return res.status(400).json({
      message: "Order cannot be marked delivered in its current state.",
    });
  }

  const order = await db.collection("orders").findOne({ _id: objectId });
  return res.json({ order });
});

// E. Reviews (only delivered orders, no duplicates)
router.get("/reviews", async (req: AuthRequest, res: Response) => {
  const variants = idVariants(req.user!._id.toString());
  const db = getDB();

  const [reviews, eligibleOrders] = await Promise.all([
    db
      .collection("reviews")
      .find({ $or: [{ reviewerId: { $in: variants } }, { userId: { $in: variants } }] })
      .sort({ createdAt: -1 })
      .toArray(),
    db
      .collection("orders")
      .find({
        $or: [{ buyerId: { $in: variants } }, { userId: { $in: variants } }],
        status: "delivered",
      })
      .sort({ createdAt: -1 })
      .toArray(),
  ]);

  const reviewedOrderIds = new Set(reviews.map((r) => String(r.orderId)));
  const reviewableOrders = eligibleOrders.filter(
    (o) => !reviewedOrderIds.has(String(o._id))
  );

  return res.json({ reviews, reviewableOrders });
});

router.post("/reviews", async (req: AuthRequest, res: Response) => {
  const { orderId, rating, comment } = req.body as {
    orderId?: string;
    rating?: number;
    comment?: string;
  };

  if (!orderId || !ObjectId.isValid(orderId)) {
    return res.status(400).json({ message: "Valid delivered orderId is required." });
  }
  const numericRating = Number(rating);
  if (!numericRating || numericRating < 1 || numericRating > 5) {
    return res.status(400).json({ message: "Rating must be between 1 and 5." });
  }
  if (!comment?.trim()) {
    return res.status(400).json({ message: "Review comment is required." });
  }

  const db = getDB();
  const variants = idVariants(req.user!._id.toString());
  const orderObjectId = new ObjectId(orderId);

  const order = await db.collection("orders").findOne({
    _id: orderObjectId,
    $or: [{ buyerId: { $in: variants } }, { userId: { $in: variants } }],
  });

  if (!order) {
    return res.status(404).json({ message: "Order not found." });
  }
  if (order.status !== "delivered") {
    return res.status(400).json({
      message: "You can only review an order after it is delivered.",
    });
  }

  const duplicate = await db.collection("reviews").findOne({
    orderId: { $in: [orderId, orderObjectId] },
  });
  if (duplicate) {
    return res.status(409).json({
      message: "You have already submitted a review for this order.",
    });
  }

  const reviewDoc = {
    orderId: orderObjectId,
    reviewerId: req.user!._id.toString(),
    sellerId: order.sellerId,
    listingId: order.listingId,
    listingTitle: order.listingTitle || "Marketplace Item",
    reviewerName: req.user!.name,
    rating: numericRating,
    comment: comment.trim(),
    createdAt: new Date(),
  };

  const result = await db.collection("reviews").insertOne(reviewDoc);
  return res.status(201).json({ review: { _id: result.insertedId, ...reviewDoc } });
});

// F. Become a Seller status check
router.get("/seller-application", async (req: AuthRequest, res: Response) => {
  const db = getDB();
  const application = await db
    .collection("sellerApplications")
    .findOne(
      { userId: req.user!._id.toString() },
      { sort: { createdAt: -1 } }
    );

  return res.json({
    application,
    role: req.user!.role,
    sellerStatus: req.user!.sellerStatus,
  });
});

// G. Profile Management
router.patch("/profile", async (req: AuthRequest, res: Response) => {
  const { name, profileImage, phone, address } = req.body as {
    name?: string;
    profileImage?: string;
    phone?: string;
    address?: string;
  };
  const users = getDB().collection("user");

  const updateFields: Record<string, unknown> = {
    phone: phone?.trim() || "",
    address: address?.trim() || "",
    updatedAt: new Date(),
  };

  if (name?.trim()) {
    updateFields.name = name.trim();
  }
  if (typeof profileImage === "string") {
    updateFields.profileImage = profileImage.trim();
  }

  await users.updateOne({ _id: req.user!._id }, { $set: updateFields });

  const user = await users.findOne(
    { _id: req.user!._id },
    { projection: { password: 0 } }
  );

  return res.json({ message: "Profile updated.", user });
});

export default router;