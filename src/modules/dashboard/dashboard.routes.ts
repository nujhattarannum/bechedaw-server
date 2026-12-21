import { Router, Response } from "express";
import { requireAuth, requireRole, AuthRequest } from "../../middlewares/auth.middleware.js";
import { getDB } from "../../config/db.js";

const router = Router();

router.get("/user/overview", requireAuth, async (req: AuthRequest, res: Response) => {
  const orders = getDB().collection("orders");
  const [totalOrders, deliveredOrders] = await Promise.all([
    orders.countDocuments({ buyer: req.user!._id }),
    orders.countDocuments({ buyer: req.user!._id, status: "delivered" }),
  ]);

  return res.json({ stats: { totalOrders, deliveredOrders, totalReviews: 0 } });
});

router.get(
  "/seller/overview",
  requireAuth,
  requireRole("seller", "admin"),
  async (req: AuthRequest, res: Response) => {
    const listings = getDB().collection("listings");
    const orders = getDB().collection("orders");

    const [totalListings, approvedListings, sales] = await Promise.all([
      listings.countDocuments({ seller: req.user!._id }),
      listings.countDocuments({ seller: req.user!._id, status: "approved" }),
      orders
        .find({ seller: req.user!._id, status: { $in: ["paid", "shipped", "delivered"] } })
        .toArray(),
    ]);

    const revenue = sales.reduce((sum, o) => sum + Number(o.amount || 0), 0);
    return res.json({
      sellerStatus: req.user!.sellerStatus,
      stats: { totalListings, approvedListings, totalSales: sales.length, revenue },
    });
  }
);

router.get(
  "/admin/overview",
  requireAuth,
  requireRole("admin"),
  async (_req, res: Response) => {
    const db = getDB();
    const [totalUsers, pendingSellers, pendingListings, totalOrders] = await Promise.all([
      db.collection("users").countDocuments(),
      db.collection("users").countDocuments({ role: "seller", sellerStatus: "pending" }),
      db.collection("listings").countDocuments({ status: "pending" }),
      db.collection("orders").countDocuments(),
    ]);

    return res.json({
      stats: { totalUsers, pendingSellers, pendingListings, totalOrders },
    });
  }
);

export default router;