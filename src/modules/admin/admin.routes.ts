import { Router, Response } from "express";
import { ObjectId, Filter, Document } from "mongodb";
import {
  requireAuth,
  requireRole,
  AuthRequest,
} from "../../middlewares/auth.middleware.js";
import { getDB } from "../../config/db.js";

const router = Router();
router.use(requireAuth, requireRole("admin"));

function findByIdOrString(id: string) {
  return ObjectId.isValid(id)
    ? ({ _id: new ObjectId(id) } as const)
    : ({ _id: id as unknown as ObjectId } as const);
}

function idVariants(id: string) {
  return ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];
}

// ============================================================================
// A. Overview (MongoDB Aggregation Pipelines)
// ============================================================================
router.get("/overview", async (_req, res: Response) => {
  try {
    const db = getDB();

    const [userAgg, listingAgg, orderAgg, revenueAgg, listingTrends, orderTrends] =
      await Promise.all([
        db
          .collection("user")
          .aggregate([
            {
              $group: {
                _id: null,
                totalUsers: {
                  $sum: { $cond: [{ $eq: ["$role", "user"] }, 1, 0] },
                },
                sellersPending: {
                  $sum: {
                    $cond: [{ $eq: ["$sellerStatus", "pending"] }, 1, 0],
                  },
                },
                sellersApproved: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ["$role", "seller"] },
                          { $eq: ["$sellerStatus", "approved"] },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
                sellersTotal: {
                  $sum: { $cond: [{ $eq: ["$role", "seller"] }, 1, 0] },
                },
              },
            },
          ])
          .toArray(),

        db
          .collection("listings")
          .aggregate([
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                active: {
                  $sum: {
                    $cond: [{ $in: ["$status", ["approved", "active"]] }, 1, 0],
                  },
                },
                pending: {
                  $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
                },
                sold: {
                  $sum: { $cond: [{ $eq: ["$status", "sold"] }, 1, 0] },
                },
              },
            },
          ])
          .toArray(),

        db.collection("orders").countDocuments(),

        db
          .collection("orders")
          .aggregate([
            {
              $match: {
                paymentStatus: "paid",
                status: { $nin: ["cancelled", "refunded"] },
              },
            },
            {
              $group: {
                _id: null,
                totalRevenue: { $sum: { $ifNull: ["$amount", 0] } },
              },
            },
          ])
          .toArray(),

        db
          .collection("listings")
          .aggregate([
            { $match: { createdAt: { $type: "date" } } },
            {
              $group: {
                _id: {
                  $dateToString: { format: "%Y-%m", date: "$createdAt" },
                },
                listings: { $sum: 1 },
              },
            },
            { $sort: { _id: -1 } },
            { $limit: 6 },
          ])
          .toArray(),

        db
          .collection("orders")
          .aggregate([
            { $match: { createdAt: { $type: "date" } } },
            {
              $group: {
                _id: {
                  $dateToString: { format: "%Y-%m", date: "$createdAt" },
                },
                orders: { $sum: 1 },
              },
            },
            { $sort: { _id: -1 } },
            { $limit: 6 },
          ])
          .toArray(),
      ]);

    const trendMap = new Map<
      string,
      { month: string; listings: number; orders: number }
    >();
    for (const row of listingTrends) {
      trendMap.set(row._id, { month: row._id, listings: row.listings, orders: 0 });
    }
    for (const row of orderTrends) {
      const existing = trendMap.get(row._id) || {
        month: row._id,
        listings: 0,
        orders: 0,
      };
      existing.orders = row.orders;
      trendMap.set(row._id, existing);
    }

    const monthlyTrends = Array.from(trendMap.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-6);

    const u = userAgg[0] || {};
    const l = listingAgg[0] || {};

    return res.json({
      totalUsers: u.totalUsers ?? 0,
      sellers: {
        pending: u.sellersPending ?? 0,
        approved: u.sellersApproved ?? 0,
        total: u.sellersTotal ?? 0,
      },
      listings: {
        active: l.active ?? 0,
        pending: l.pending ?? 0,
        sold: l.sold ?? 0,
        total: l.total ?? 0,
      },
      totalOrders: orderAgg,
      totalRevenue: revenueAgg[0]?.totalRevenue ?? 0,
      monthlyTrends,
    });
  } catch (err) {
    console.error("Admin overview error:", err);
    return res.status(500).json({ message: "Failed to load admin overview." });
  }
});

// ============================================================================
// B. Users
// ============================================================================
router.get("/users", async (req, res: Response) => {
  const filter: Filter<Document> = {};
  if (typeof req.query.role === "string" && req.query.role) {
    filter.role = req.query.role;
  }

  const users = await getDB()
    .collection("user")
    .find(filter, { projection: { password: 0 } })
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ users });
});

router.get("/users/:id/orders", async (req, res: Response) => {
  const id = String(req.params.id);
  const variants = idVariants(id);

  const orders = await getDB()
    .collection("orders")
    .find({
      $or: [{ buyerId: { $in: variants } }, { userId: { $in: variants } }],
    })
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ orders });
});

router.patch("/users/:id/ban", async (req, res: Response) => {
  const id = String(req.params.id);
  const { isBanned } = req.body as { isBanned?: boolean };

  const users = getDB().collection("user");
  const filter = findByIdOrString(id);

  const result = await users.updateOne(filter, {
    $set: { isBanned: Boolean(isBanned), updatedAt: new Date() },
  });
  if (result.matchedCount === 0) {
    return res.status(404).json({ message: "User not found." });
  }

  const user = await users.findOne(filter, { projection: { password: 0 } });
  return res.json({ user });
});

router.patch("/users/:id/role", async (req, res: Response) => {
  const id = String(req.params.id);
  const { role, sellerStatus } = req.body as {
    role?: string;
    sellerStatus?: string;
  };

  if (!role || !["user", "seller", "admin"].includes(role)) {
    return res.status(400).json({ message: "Invalid role." });
  }

  const users = getDB().collection("user");
  const filter = findByIdOrString(id);

  const updateFields: Record<string, unknown> = {
    role,
    updatedAt: new Date(),
  };

  if (role === "seller") {
    updateFields.sellerStatus =
      sellerStatus && ["pending", "approved", "rejected"].includes(sellerStatus)
        ? sellerStatus
        : "approved";
  } else {
    // Keep sellerStatus strictly relevant to sellers unless explicitly set
    updateFields.sellerStatus = sellerStatus || "none";
  }

  const result = await users.updateOne(filter, { $set: updateFields });
  if (result.matchedCount === 0) {
    return res.status(404).json({ message: "User not found." });
  }

  const user = await users.findOne(filter, { projection: { password: 0 } });
  return res.json({ user });
});

router.patch("/users/:id/seller-status", async (req, res: Response) => {
  const id = String(req.params.id);
  const { sellerStatus } = req.body as {
    sellerStatus: "none" | "pending" | "approved" | "rejected";
  };

  if (!["none", "pending", "approved", "rejected"].includes(sellerStatus)) {
    return res.status(400).json({ message: "Invalid sellerStatus." });
  }

  const db = getDB();
  const users = db.collection("user");
  const filter = findByIdOrString(id);

  const updateFields: Record<string, unknown> = {
    sellerStatus,
    updatedAt: new Date(),
  };
  if (sellerStatus === "approved") {
    updateFields.role = "seller";
  } else if (sellerStatus === "rejected") {
    updateFields.role = "user";
  }

  const result = await users.updateOne(filter, { $set: updateFields });
  if (result.matchedCount === 0) {
    return res.status(404).json({ message: "User not found." });
  }

  if (sellerStatus === "approved" || sellerStatus === "rejected") {
    await db.collection("notifications").insertOne({
      userId: id,
      type: "seller_application",
      title:
        sellerStatus === "approved"
          ? "Seller Account Approved"
          : "Seller Account Rejected",
      message:
        sellerStatus === "approved"
          ? "Your seller account has been approved! You can now create listings."
          : "Your seller application was rejected by an admin.",
      isRead: false,
      createdAt: new Date(),
    });
  }

  const user = await users.findOne(filter, { projection: { password: 0 } });
  return res.json({ user });
});

// ============================================================================
// C. Sellers & Seller Applications
// ============================================================================
router.get("/sellers", async (_req, res: Response) => {
  const sellers = await getDB()
    .collection("user")
    .find({ role: "seller" }, { projection: { password: 0 } })
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ sellers });
});

router.get("/sellers/:id/summary", async (req, res: Response) => {
  const id = String(req.params.id);
  const variants = idVariants(id);
  const db = getDB();

  const [listings, sales] = await Promise.all([
    db
      .collection("listings")
      .find({
        $or: [
          { sellerId: { $in: variants } },
          { seller: { $in: variants } },
        ],
      })
      .sort({ createdAt: -1 })
      .toArray(),
    db
      .collection("orders")
      .find({ sellerId: { $in: variants } })
      .sort({ createdAt: -1 })
      .toArray(),
  ]);

  return res.json({ listings, sales });
});

router.patch("/sellers/:id/status", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid seller ID." });
  }

  const { sellerStatus } = req.body;
  const users = getDB().collection("user");
  const objectId = new ObjectId(id);

  await users.updateOne(
    { _id: objectId },
    { $set: { sellerStatus, updatedAt: new Date() } }
  );
  const user = await users.findOne(
    { _id: objectId },
    { projection: { password: 0 } }
  );
  return res.json({ user });
});

router.get("/seller-applications", async (_req, res: Response) => {
  const db = getDB();
  const applications = await db
    .collection("sellerApplications")
    .find({})
    .sort({ createdAt: -1 })
    .toArray();

  const pendingUsers = await db
    .collection("user")
    .find(
      { sellerStatus: "pending", role: { $in: ["user", "seller"] } },
      { projection: { password: 0 } }
    )
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ applications, pendingUsers });
});

router.patch(
  "/seller-applications/:id",
  async (req: AuthRequest, res: Response) => {
    const id = String(req.params.id);
    const { status, userId, reason } = req.body as {
      status: "approved" | "rejected";
      userId?: string;
      reason?: string;
    };

    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).json({ message: "Invalid status." });
    }

    const db = getDB();
    const appFilter = findByIdOrString(id);
    const application = await db
      .collection("sellerApplications")
      .findOne(appFilter);

    await db.collection("sellerApplications").updateOne(appFilter, {
      $set: {
        status,
        rejectionReason:
          status === "rejected" ? reason || "Application rejected." : null,
        reviewedBy: req.user?._id?.toString() ?? null,
        reviewedAt: new Date(),
      },
    });

    const targetUserId = userId || application?.userId;
    if (targetUserId) {
      const userFilter = findByIdOrString(String(targetUserId));
      if (status === "approved") {
        await db.collection("user").updateOne(userFilter, {
          $set: {
            role: "seller",
            sellerStatus: "approved",
            updatedAt: new Date(),
          },
        });
      } else {
        await db.collection("user").updateOne(userFilter, {
          $set: {
            role: "user",
            sellerStatus: "rejected",
            updatedAt: new Date(),
          },
        });
      }

      await db.collection("notifications").insertOne({
        userId: String(targetUserId),
        type: "seller_application",
        title:
          status === "approved"
            ? "Seller Application Approved"
            : "Seller Application Rejected",
        message:
          status === "approved"
            ? "Congratulations! Your seller application is approved. You can now access the Seller Dashboard and create listings."
            : reason || "Your seller application was rejected.",
        isRead: false,
        createdAt: new Date(),
      });
    }

    return res.json({ message: `Application ${status}.` });
  }
);

// ============================================================================
// D. Listings
// ============================================================================
router.get("/listings", async (_req, res: Response) => {
  const listings = await getDB()
    .collection("listings")
    .find({})
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ listings });
});

router.patch("/listings/:id/status", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid listing ID." });
  }

  const { status } = req.body;
  const db = getDB();
  const listings = db.collection("listings");
  const objectId = new ObjectId(id);

  await listings.updateOne(
    { _id: objectId },
    { $set: { status, updatedAt: new Date() } }
  );
  const listing = await listings.findOne({ _id: objectId });

  if (listing && (status === "approved" || status === "rejected")) {
    const ownerId = listing.sellerId || listing.seller;
    if (ownerId) {
      await db.collection("notifications").insertOne({
        userId: String(ownerId),
        type: "listing_status",
        title:
          status === "approved" ? "Listing Approved" : "Listing Rejected",
        message: `Your listing "${listing.title}" has been ${status}.`,
        isRead: false,
        createdAt: new Date(),
      });
    }
  }

  return res.json({ listing });
});

router.patch("/listings/:id/feature", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid listing ID." });
  }

  const { isFeatured } = req.body as { isFeatured?: boolean };
  const listings = getDB().collection("listings");
  const objectId = new ObjectId(id);

  await listings.updateOne(
    { _id: objectId },
    { $set: { isFeatured: Boolean(isFeatured), updatedAt: new Date() } }
  );
  const listing = await listings.findOne({ _id: objectId });
  return res.json({ listing });
});

router.delete("/listings/:id", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid listing ID." });
  }

  const result = await getDB()
    .collection("listings")
    .deleteOne({ _id: new ObjectId(id) });

  if (result.deletedCount === 0) {
    return res.status(404).json({ message: "Listing not found." });
  }

  return res.json({ message: "Listing removed." });
});

// ============================================================================
// E. Categories (CRUD + listing-count deletion guard)
// ============================================================================
router.get("/categories", async (_req, res: Response) => {
  const db = getDB();
  const categories = await db
    .collection("categories")
    .find({})
    .sort({ name: 1 })
    .toArray();

  const listings = db.collection("listings");
  const enriched = await Promise.all(
    categories.map(async (cat) => {
      const slug =
        cat.slug ||
        String(cat.name || "")
          .toLowerCase()
          .trim()
          .replace(/[^a-z0-9]+/g, "-");
      const matchValues = [cat.name, cat.name?.toLowerCase(), slug, cat._id, String(cat._id)];
      const listingCount = await listings.countDocuments({
        $or: [
          { categoryId: { $in: matchValues } },
          { category: { $in: matchValues } },
        ],
      });
      return { ...cat, listingCount };
    })
  );

  return res.json({ categories: enriched });
});

router.post("/categories", async (req, res: Response) => {
  const { name, description, image, isActive } = req.body as {
    name?: string;
    description?: string;
    image?: string;
    isActive?: boolean;
  };

  if (!name?.trim()) {
    return res.status(400).json({ message: "Category name is required." });
  }

  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  const doc = {
    name: name.trim(),
    slug,
    description: description?.trim() || "",
    image: image?.trim() || "",
    isActive: isActive ?? true,
    createdAt: new Date(),
  };

  const result = await getDB().collection("categories").insertOne(doc);
  return res
    .status(201)
    .json({ category: { _id: result.insertedId, ...doc, listingCount: 0 } });
});

router.patch("/categories/:id", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid category ID." });
  }

  const { name, description, image, isActive } = req.body as {
    name?: string;
    description?: string;
    image?: string;
    isActive?: boolean;
  };

  const update: Record<string, unknown> = { updatedAt: new Date() };
  if (name !== undefined) {
    update.name = name.trim();
    update.slug = name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
  }
  if (description !== undefined) update.description = description.trim();
  if (image !== undefined) update.image = image.trim();
  if (isActive !== undefined) update.isActive = Boolean(isActive);

  const categories = getDB().collection("categories");
  const objectId = new ObjectId(id);
  const result = await categories.updateOne({ _id: objectId }, { $set: update });

  if (result.matchedCount === 0) {
    return res.status(404).json({ message: "Category not found." });
  }

  const category = await categories.findOne({ _id: objectId });
  return res.json({ category });
});

router.delete("/categories/:id", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid category ID." });
  }

  const db = getDB();
  const objectId = new ObjectId(id);
  const category = await db.collection("categories").findOne({ _id: objectId });
  if (!category) {
    return res.status(404).json({ message: "Category not found." });
  }

  const matchValues = [
    category.name,
    category.name?.toLowerCase(),
    category.slug,
    category._id,
    String(category._id),
  ];
  const attachedCount = await db.collection("listings").countDocuments({
    $or: [
      { categoryId: { $in: matchValues } },
      { category: { $in: matchValues } },
    ],
  });

  if (attachedCount > 0) {
    return res.status(409).json({
      message: `Cannot delete category with ${attachedCount} attached listing(s).`,
    });
  }

  await db.collection("categories").deleteOne({ _id: objectId });
  return res.json({ message: "Category deleted." });
});

// ============================================================================
// F. Orders & Refunds
// ============================================================================
router.get("/orders", async (_req, res: Response) => {
  const orders = await getDB()
    .collection("orders")
    .find({})
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ orders });
});

router.patch("/orders/:id/status", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid order ID." });
  }

  const { status } = req.body;
  const orders = getDB().collection("orders");
  const objectId = new ObjectId(id);

  const result = await orders.updateOne(
    { _id: objectId },
    { $set: { status, updatedAt: new Date() } }
  );
  if (result.matchedCount === 0) {
    return res.status(404).json({ message: "Order not found." });
  }

  const order = await orders.findOne({ _id: objectId });
  return res.json({ order });
});

router.patch("/orders/:id/refund", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid order ID." });
  }

  const { action } = req.body as { action: "approve" | "reject" };
  const db = getDB();
  const objectId = new ObjectId(id);

  if (action === "approve") {
    await db.collection("orders").updateOne(
      { _id: objectId },
      {
        $set: {
          status: "cancelled",
          paymentStatus: "refunded",
          refundRequested: false,
          refundedAt: new Date(),
          updatedAt: new Date(),
        },
      }
    );
    await db.collection("payments").updateMany(
      { $or: [{ orderId: { $in: [id, objectId] } }, { orderIdString: id }] },
      { $set: { status: "refunded", refundedAt: new Date() } }
    );
  } else {
    await db.collection("orders").updateOne(
      { _id: objectId },
      { $set: { refundRequested: false, updatedAt: new Date() } }
    );
  }

  const order = await db.collection("orders").findOne({ _id: objectId });
  return res.json({ order });
});

// ============================================================================
// G. Transactions (backed by payments collection)
// ============================================================================
router.get("/transactions", async (_req, res: Response) => {
  const transactions = await getDB()
    .collection("payments")
    .find({})
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ transactions });
});

// ============================================================================
// I. Reviews
// ============================================================================
// GET /api/admin/reviews
router.get("/reviews", async (_req, res) => {
  try {
    const reviews = await getDB()
      .collection("reviews")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    return res.json({ reviews });
  } catch (err) {
    console.error("Admin get reviews error:", err);
    return res.status(500).json({ message: "Failed to load reviews." });
  }
});

// DELETE /api/admin/reviews/:id
router.delete("/reviews/:id", async (req, res) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid review ID." });
    }

    const result = await getDB()
      .collection("reviews")
      .deleteOne({ _id: new ObjectId(id) });

    if (result.deletedCount === 0) {
      return res.status(404).json({ message: "Review not found." });
    }

    return res.json({ message: "Review deleted successfully." });
  } catch (err) {
    console.error("Admin delete review error:", err);
    return res.status(500).json({ message: "Failed to delete review." });
  }
});

export default router;