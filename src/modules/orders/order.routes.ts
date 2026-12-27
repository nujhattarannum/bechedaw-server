import { Router } from "express";
import {
  getMyOrders,
  getOrderById,
  markOrderDelivered,
  getSellerSales,
  updateOrderStatus,
} from "./order.controller.js";
import { requireAuth } from "../../middlewares/auth.middleware.js";

const router = Router();

// Order creation is handled solely by POST /api/payments/checkout
router.get("/mine", requireAuth, getMyOrders);
router.get("/sales", requireAuth, getSellerSales);
router.get("/:id", requireAuth, getOrderById);
router.patch("/:id/status", requireAuth, updateOrderStatus);
router.patch("/:id/deliver", requireAuth, markOrderDelivered);

export default router;