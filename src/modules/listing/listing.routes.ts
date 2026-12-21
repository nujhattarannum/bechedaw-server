import { Router } from "express";
import {
  getListings,
  getListingById,
  getMyListings,
  createListing,
  deleteListing,
} from "./listing.controller.js";
import { requireAuth, requireRole } from "../../middlewares/auth.middleware.js";

const router = Router();
router.get("/", getListings);
router.get("/mine", requireAuth, requireRole("seller", "admin"), getMyListings);
router.get("/:id", getListingById);
router.post("/", requireAuth, requireRole("seller", "admin"), createListing);
router.delete("/:id", requireAuth, deleteListing);

export default router;