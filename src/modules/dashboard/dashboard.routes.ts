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
  async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;

      // Only sellers and admins can access this endpoint.
      if (user.role !== "seller" && user.role !== "admin") {
        return res.status(403).json({
          message: "Seller account required.",
        });
      }

      // Pending or rejected sellers can see their application status,
      // but cannot access seller statistics.
      if (user.role === "seller" && user.sellerStatus !== "approved") {
        return res.json({
          sellerStatus: user.sellerStatus,
          stats: {
            totalListings: 0,
            activeListings: 0,
            pendingListings: 0,
            soldListings: 0,
            totalOrders: 0,
            revenue: 0,
            pendingShipments: 0,
          },
          recentOrders: [],
        });
      }

      const listings = getDB().collection("listings");
      const orders = getDB().collection("orders");

      const [totalListings, approvedListings, pendingListings, soldListings, sales] =
        await Promise.all([
          listings.countDocuments({ seller: user._id }),
          listings.countDocuments({
            seller: user._id,
            status: "approved",
          }),
          listings.countDocuments({
            seller: user._id,
            status: "pending",
          }),
          listings.countDocuments({
            seller: user._id,
            status: "sold",
          }),
          orders
            .find({
              seller: user._id,
              status: { $in: ["paid", "shipped", "delivered"] },
            })
            .sort({ createdAt: -1 })
            .toArray(),
        ]);

      const revenue = sales.reduce(
        (sum, order) => sum + Number(order.amount || 0),
        0
      );

      return res.json({
        sellerStatus: user.sellerStatus,
        stats: {
          totalListings,
          activeListings: approvedListings,
          pendingListings,
          soldListings,
          totalOrders: sales.length,
          revenue,
          pendingShipments: sales.filter(
            (order) => order.status === "paid"
          ).length,
        },
        recentOrders: sales.slice(0, 5),
      });
    } catch (error) {
      console.error("Seller dashboard error:", error);

      return res.status(500).json({
        message: "Failed to load seller dashboard.",
      });
    }
  }
);

router.get(
  "/admin/overview",
  requireAuth,
  requireRole("admin"),
  async (_req, res: Response) => {
    const db = getDB();
    const [totalUsers, pendingSellers, pendingListings, totalOrders] = await Promise.all([
      db.collection("user").countDocuments(),
      db.collection("user").countDocuments({ role: "seller", sellerStatus: "pending" }),
      db.collection("listings").countDocuments({ status: "pending" }),
      db.collection("orders").countDocuments(),
    ]);

    return res.json({
      stats: { totalUsers, pendingSellers, pendingListings, totalOrders },
    });
  }
);

export default router;