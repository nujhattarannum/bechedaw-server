import { Router, Request, Response } from "express";
import { getDB } from "../../config/db.js";

const router = Router();

router.get("/", async (_req: Request, res: Response) => {
  const db = getDB();

  const categories = await db
    .collection("categories")
    .aggregate([
      { $match: { isActive: { $ne: false } } },
      {
        $lookup: {
          from: "listings",
          let: { categoryId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$categoryId", "$$categoryId"] },
                status: { $in: ["approved", "active"] },
              },
            },
            { $count: "count" },
          ],
          as: "listingStats",
        },
      },
      {
        $addFields: {
          listingCount: {
            $ifNull: [{ $first: "$listingStats.count" }, 0],
          },
        },
      },
      { $project: { listingStats: 0 } },
      { $sort: { name: 1 } },
    ])
    .toArray();

  return res.json({ categories });
});

export default router;