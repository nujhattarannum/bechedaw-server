import { Router, Request, Response, NextFunction } from "express";
import { connectDB, getDB } from "../../config/db.js";

const router = Router();

router.get("/", async (_req: Request, res: Response , next: NextFunction) => {
 try{
   const db = await connectDB();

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
}
catch(err){
  return next(err);}
});

export default router;