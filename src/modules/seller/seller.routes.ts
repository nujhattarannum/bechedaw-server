import { Router, Response } from "express";
import {
  requireAuth,
  requireApprovedSeller,
  AuthRequest,
} from "../../middlewares/auth.middleware.js";
import { getDB } from "../../config/db.js";

const router = Router();

// POST /api/seller/apply — Submit a "Become a Seller" application
router.post("/apply", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { businessName, description, bio, phone, location, documentUrl } =
      req.body as {
        businessName?: string;
        description?: string;
        bio?: string;
        phone?: string;
        location?: string;
        documentUrl?: string;
      };

    if (!businessName?.trim()) {
      return res.status(400).json({ message: "Business name is required." });
    }

    const db = getDB();
    const userId = req.user!._id;

    // Prevent duplicate pending applications
    const existing = await db.collection("sellerApplications").findOne({
      userId: userId.toString(),
      status: "pending",
    });

    if (existing) {
      return res.status(400).json({
        message: "You already have a pending seller application under review.",
      });
    }

    const application = {
      userId: userId.toString(),
      applicantName: req.user!.name,
      applicantEmail: req.user!.email,
      businessName: businessName.trim(),
      description: (description || bio || "").trim(),
      phone: phone?.trim() || "",
      location: location?.trim() || "",
      documentUrl: documentUrl?.trim() || "",
      status: "pending",
      createdAt: new Date(),
    };

    const result = await db
      .collection("sellerApplications")
      .insertOne(application);

    // Keep role as "user" until admin approves, and mark sellerStatus as pending
    await db.collection("user").updateOne(
      { _id: userId },
      {
        $set: {
          sellerStatus: "pending",
          businessName: businessName.trim(),
          businessDescription: (description || bio || "").trim(),
          contactPhone: phone?.trim() || "",
          contactAddress: location?.trim() || "",
        },
      }
    );

    const user = await db
      .collection("user")
      .findOne({ _id: userId }, { projection: { password: 0 } });

    return res.status(201).json({
      message: "Seller application submitted.",
      application: { ...application, _id: result.insertedId },
      user,
    });
  } catch (err) {
    console.error("Seller apply error:", err);
    return res
      .status(500)
      .json({ message: "Failed to submit seller application." });
  }
});

// PATCH /api/seller/profile — Update seller business & contact info
router.patch(
  "/profile",
  requireAuth,
  requireApprovedSeller,
  async (req: AuthRequest, res: Response) => {
    try {
      const {
        businessName,
        businessDescription,
        contactPhone,
        contactAddress,
      } = req.body as {
        businessName?: string;
        businessDescription?: string;
        contactPhone?: string;
        contactAddress?: string;
      };

      const users = getDB().collection("user");

      await users.updateOne(
        { _id: req.user!._id },
        {
          $set: {
            businessName: businessName?.trim() || "",
            businessDescription: businessDescription?.trim() || "",
            contactPhone: contactPhone?.trim() || "",
            contactAddress: contactAddress?.trim() || "",
          },
        }
      );

      const user = await users.findOne(
        { _id: req.user!._id },
        { projection: { password: 0 } }
      );

      return res.json({ message: "Seller profile updated.", user });
    } catch (err) {
      console.error("Seller profile update error:", err);
      return res
        .status(500)
        .json({ message: "Failed to update seller profile." });
    }
  }
);

// GET /api/seller/overview — Stats & recent orders for Seller Dashboard
router.get(
  "/overview",
  requireAuth,
  async (req: AuthRequest, res: Response) => {
    try {
      const db = getDB();
      const sellerId = req.user!._id.toString();

      if (req.user!.role !== "admin" && req.user!.sellerStatus !== "approved") {
        return res.json({
          sellerStatus: req.user!.sellerStatus || "pending",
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

     const listings = await db
  .collection("listings")
  .find({ seller: req.user!._id })
  .toArray();

      const orders = await db
        .collection("orders")
        .find({
          $or: [{ sellerId }, { sellerId: req.user!._id }],
        })
        .sort({ createdAt: -1 })
        .toArray();

      const activeListings = listings.filter((l) => l.status === "approved").length;
      const pendingListings = listings.filter((l) => l.status === "pending").length;
      const soldListings = listings.filter((l) => l.status === "sold").length;

      const revenue = orders
        .filter((o) => ["paid", "shipped", "delivered"].includes(o.status))
        .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);

      const pendingShipments = orders.filter((o) => o.status === "paid").length;

      return res.json({
        sellerStatus: req.user!.sellerStatus,
        stats: {
          totalListings: listings.length,
          activeListings,
          pendingListings,
          soldListings,
          totalOrders: orders.length,
          revenue,
          pendingShipments,
        },
        recentOrders: orders.slice(0, 5),
      });
    } catch (err) {
      console.error("Seller overview error:", err);
      return res
        .status(500)
        .json({ message: "Failed to load seller overview." });
    }
  }
);

export default router;