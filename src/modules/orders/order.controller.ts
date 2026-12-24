import { Response } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import { AuthRequest } from "../../middlewares/auth.middleware.js";

export async function getMyOrders(req: AuthRequest, res: Response) {
  const userId = req.user!._id;
  const userIdStr = userId.toString();

  const orders = await getDB()
    .collection("orders")
    .aggregate([
      {
        $match: {
          $or: [
            { buyerId: userIdStr },
            { buyerId: userId },
            { buyer: userId },
          ],
        },
      },
      { $sort: { createdAt: -1 } },
      {
        $addFields: {
          resolvedListingId: {
            $ifNull: ["$listingId", "$listing"],
          },
        },
      },
      {
        $lookup: {
          from: "listings",
          localField: "resolvedListingId",
          foreignField: "_id",
          as: "listingInfo",
        },
      },
      {
        $addFields: {
          listing: { $arrayElemAt: ["$listingInfo", 0] },
        },
      },
      { $project: { listingInfo: 0, resolvedListingId: 0 } },
    ])
    .toArray();

  // Handle any legacy string listingId values if needed
  const normalized = orders.map((order) => {
    if (!order.listing && typeof order.listingId === "string" && ObjectId.isValid(order.listingId)) {
      return order;
    }
    return order;
  });

  return res.json({ orders: normalized });
}