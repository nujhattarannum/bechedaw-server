import { Response } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import { AuthRequest } from "../../middlewares/auth.middleware.js";

function idVariants(id: string) {
  return ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];
}

export async function getMyOrders(req: AuthRequest, res: Response) {
  try {
    const db = getDB();
    const userId = req.user!._id;
    const variants = idVariants(userId.toString());

    const orders = await db
      .collection("orders")
      .aggregate([
        {
          $match: {
            $or: [{ buyerId: { $in: variants } }, { userId: { $in: variants } }],
          },
        },
        { $sort: { createdAt: -1 } },
        {
          $lookup: {
            from: "listings",
            localField: "listingId",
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
  } catch (err) {
    console.error("Get my orders error:", err);
    return res.status(500).json({ message: "Failed to load orders." });
  }
}

export async function getOrderById(req: AuthRequest, res: Response) {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const db = getDB();
    const variants = idVariants(req.user!._id.toString());
    const orderObjectId = new ObjectId(id);

    const orders = await db
      .collection("orders")
      .aggregate([
        {
          $match: {
            _id: orderObjectId,
            $or: [{ buyerId: { $in: variants } }, { userId: { $in: variants } }],
          },
        },
        {
          $lookup: {
            from: "listings",
            localField: "listingId",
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

    const order = orders[0];
    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    const existingReview = await db.collection("reviews").findOne({
      orderId: { $in: [id, orderObjectId] },
    });

    return res.json({ order, hasReview: Boolean(existingReview) });
  } catch (err) {
    console.error("Get order by ID error:", err);
    return res.status(500).json({ message: "Failed to load order." });
  }
}

export async function getSellerSales(req: AuthRequest, res: Response) {
  try {
    const user = req.user!;
    if (user.role !== "seller" && user.role !== "admin") {
      return res.status(403).json({ message: "Seller access required." });
    }
    if (user.role === "seller" && user.sellerStatus !== "approved") {
      return res.json({ orders: [] });
    }

    const db = getDB();
    const variants = idVariants(user._id.toString());

    const orders = await db
      .collection("orders")
      .aggregate([
        {
          $match: {
            $or: [
              { sellerId: { $in: variants } },
              { "listing.sellerId": { $in: variants } },
            ],
          },
        },
        { $sort: { createdAt: -1 } },
        {
          $lookup: {
            from: "listings",
            localField: "listingId",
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
  } catch (err) {
    console.error("Get seller sales error:", err);
    return res.status(500).json({ message: "Failed to load sales." });
  }
}

export async function updateOrderStatus(req: AuthRequest, res: Response) {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const { status } = req.body as { status?: string };
    if (status !== "shipped") {
      return res
        .status(400)
        .json({ message: "Sellers can only mark orders as shipped." });
    }

    const user = req.user!;
    if (user.role !== "seller" && user.role !== "admin") {
      return res.status(403).json({ message: "Seller access required." });
    }
    if (user.role === "seller" && user.sellerStatus !== "approved") {
      return res.status(403).json({ message: "Seller account not approved." });
    }

    const db = getDB();
    const variants = idVariants(user._id.toString());
    const orderObjectId = new ObjectId(id);

    const filter: Record<string, unknown> = {
      _id: orderObjectId,
      paymentStatus: "paid",
      status: { $in: ["confirmed", "paid"] },
    };
    if (user.role !== "admin") {
      filter.sellerId = { $in: variants };
    }

    const result = await db.collection("orders").updateOne(filter, {
      $set: {
        status: "shipped",
        shippedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    if (result.matchedCount === 0) {
      return res.status(400).json({
        message: "Order cannot be marked shipped in its current state.",
      });
    }

    const order = await db.collection("orders").findOne({ _id: orderObjectId });
    return res.json({ order });
  } catch (err) {
    console.error("Update order status error:", err);
    return res.status(500).json({ message: "Failed to update order status." });
  }
}
export async function markOrderDelivered(req: AuthRequest, res: Response) {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const db = getDB();
    const variants = idVariants(req.user!._id.toString());
    const orderObjectId = new ObjectId(id);

    const result = await db.collection("orders").updateOne(
      {
        _id: orderObjectId,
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

    const order = await db.collection("orders").findOne({ _id: orderObjectId });
    return res.json({ order });
  } catch (err) {
    console.error("Mark order delivered error:", err);
    return res.status(500).json({ message: "Failed to update order status." });
  }
}