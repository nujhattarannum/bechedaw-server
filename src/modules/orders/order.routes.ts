import { Router } from "express";
import { getMyOrders } from "./order.controller.js";
import { requireAuth } from "../../middlewares/auth.middleware.js";

const router = Router();

// Order creation is handled solely by POST /api/payments/checkout
router.get("/mine", requireAuth, getMyOrders);

export default router;