import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";

const router = Router();

// GET /api/reviews/listing/:listingId
// Public endpoint to fetch reviews and average rating for a listing page
router.get("/listing/:listingId", async (req: Request, res: Response) => {
  try {
    const listingId = String(req.params.listingId);
    const variants = ObjectId.isValid(listingId)
      ? [listingId, new ObjectId(listingId)]
      : [listingId];

    const reviews = await getDB()
      .collection("reviews")
      .find({ listingId: { $in: variants } })
      .sort({ createdAt: -1 })
      .toArray();

    const avgRating =
      reviews.length > 0
        ? Number(
            (
              reviews.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) /
              reviews.length
            ).toFixed(1)
          )
        : 0;

    return res.json({
      reviews,
      avgRating,
      count: reviews.length,
    });
  } catch (err) {
    console.error("Listing reviews error:", err);
    return res.status(500).json({ message: "Failed to load reviews." });
  }
});

// GET /api/reviews/seller/:sellerId
// Public endpoint to fetch reviews for a seller profile/storefront
router.get("/seller/:sellerId", async (req: Request, res: Response) => {
  try {
    const sellerId = String(req.params.sellerId);
    const variants = ObjectId.isValid(sellerId)
      ? [sellerId, new ObjectId(sellerId)]
      : [sellerId];

    const reviews = await getDB()
      .collection("reviews")
      .find({ sellerId: { $in: variants } })
      .sort({ createdAt: -1 })
      .toArray();

    const avgRating =
      reviews.length > 0
        ? Number(
            (
              reviews.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) /
              reviews.length
            ).toFixed(1)
          )
        : 0;

    return res.json({
      reviews,
      avgRating,
      count: reviews.length,
    });
  } catch (err) {
    console.error("Seller reviews error:", err);
    return res.status(500).json({ message: "Failed to load seller reviews." });
  }
});

export default router;