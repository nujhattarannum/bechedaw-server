import { Router } from "express";
import { createCheckout, getMyOrders } from "./order.controller.js";
import { requireAuth } from "../../middlewares/auth.middleware.js";

const router = Router();
router.post("/checkout", requireAuth, createCheckout);
router.get("/mine", requireAuth, getMyOrders);

export default router;