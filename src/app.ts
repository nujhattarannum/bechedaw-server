import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { errorHandler } from "./middlewares/error.middleware.js";
import categoryRoutes from "./modules/category/category.routes.js";
import listingRoutes from "./modules/listing/listing.routes.js";
import orderRoutes from "./modules/orders/order.routes.js";
import sellerRoutes from "./modules/seller/seller.routes.js";
import userRoutes from "./modules/user/user.routes.js";
import adminRoutes from "./modules/admin/admin.routes.js";
import dashboardRoutes from "./modules/dashboard/dashboard.routes.js";
import aiRoutes from "./modules/ai/ai.routes.js";
import reviewRoutes from "./modules/review/review.routes.js";
import paymentRoutes, {
  handleStripeWebhook,
} from "./modules/payment/payment.routes.js";

const app = express();

app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true,
  })
);

// Ensure MongoDB is connected before any route (including webhook) calls getDB()
app.use(async (_req, _res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    next(err);
  }
});

// Stripe webhook requires the raw request body for signature verification
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  handleStripeWebhook
);

app.use(express.json());
app.use(cookieParser());

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "bechedaw-server" });
});

app.use("/api/listings", listingRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/sellers", sellerRoutes);
app.use("/api/seller", sellerRoutes);
app.use("/api/user", userRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/assistant", aiRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/categories", categoryRoutes);
app.use(errorHandler);

export default app;