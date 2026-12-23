import { Router } from "express";
import {
  getListings,
  getListingById,
  getMyListings,
  createListing,
  updateListing,
  deleteListing,
} from "./listing.controller.js";
import {
  requireAuth,
  requireRole,
  requireApprovedSeller,
} from "../../middlewares/auth.middleware.js";

const router = Router();

router.get("/", getListings);
router.get(
  "/mine",
  requireAuth,
  requireRole("seller", "admin"),
  requireApprovedSeller,
  getMyListings
);
router.get("/:id", getListingById);
router.post(
  "/",
  requireAuth,
  requireRole("seller", "admin"),
  requireApprovedSeller,
  createListing
);
router.patch(
  "/:id",
  requireAuth,
  requireRole("seller", "admin"),
  requireApprovedSeller,
  updateListing
);
router.delete("/:id", requireAuth, deleteListing);

export default router;