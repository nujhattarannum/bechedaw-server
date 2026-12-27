import { Router, Response } from "express";
import {
  requireAuth,
  requireApprovedSeller,
  AuthRequest,
} from "../../middlewares/auth.middleware.js";
import { getDB } from "../../config/db.js";

const router = Router();

// POST /api/seller/apply
// Submit a "Become a Seller" application
// Keeps role as "user" until an admin approves the application.
router.post("/apply", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const {
      businessName,
      businessDescription: rawBusinessDescription,
      description,
      bio,
      phone,
      location,
      nidOrDocument,
      documentUrl,
    } = req.body as {
      businessName?: string;
      businessDescription?: string;
      description?: string;
      bio?: string;
      phone?: string;
      location?: string;
      nidOrDocument?: string;
      documentUrl?: string;
    };

    if (!businessName?.trim()) {
      return res.status(400).json({
        message: "Business name is required.",
      });
    }

    const db = getDB();
    const userId = req.user!._id;

    if (req.user!.role === "admin") {
      return res.status(400).json({
        message: "Admin accounts do not need seller applications.",
      });
    }

    if (req.user!.role === "seller" && req.user!.sellerStatus === "approved") {
      return res.status(400).json({
        message: "You are already an approved seller.",
      });
    }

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

    const businessDescription = (
      rawBusinessDescription ||
      description ||
      bio ||
      ""
    ).trim();
    const docUrl = (nidOrDocument || documentUrl || "").trim();

    const application = {
      userId: userId.toString(),
      applicantName: req.user!.name,
      applicantEmail: req.user!.email,
      businessName: businessName.trim(),
      businessDescription,
      nidOrDocument: docUrl,
      phone: phone?.trim() || "",
      location: location?.trim() || "",
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date(),
    };

    const result = await db
      .collection("sellerApplications")
      .insertOne(application);

    // IMPORTANT: Do NOT set role: "seller" here.
    // The user remains role: "user" until an admin approves the application.
    await db.collection("user").updateOne(
      { _id: userId },
      {
        $set: {
          sellerStatus: "pending",
          businessName: businessName.trim(),
          businessDescription,
          contactPhone: phone?.trim() || "",
          contactAddress: location?.trim() || "",
          updatedAt: new Date(),
        },
      }
    );

    const user = await db
      .collection("user")
      .findOne({ _id: userId }, { projection: { password: 0 } });

    return res.status(201).json({
      message: "Seller application submitted successfully. Awaiting admin approval.",
      application: {
        ...application,
        _id: result.insertedId,
      },
      user,
    });
  } catch (err) {
    console.error("Seller apply error:", err);
    return res.status(500).json({
      message: "Failed to submit seller application.",
    });
  }
});

// PATCH /api/seller/profile
// Only approved sellers can update their business profile.
router.patch(
  "/profile",
  requireAuth,
  requireApprovedSeller,
  async (req: AuthRequest, res: Response) => {
    try {
      const {
        businessName,
        businessDescription,
        profileImage,
        contactPhone,
        contactAddress,
      } = req.body as {
        businessName?: string;
        businessDescription?: string;
        profileImage?: string;
        contactPhone?: string;
        contactAddress?: string;
      };

      const users = getDB().collection("user");
      const updateFields: Record<string, unknown> = {
        businessName: businessName?.trim() || "",
        businessDescription: businessDescription?.trim() || "",
        contactPhone: contactPhone?.trim() || "",
        contactAddress: contactAddress?.trim() || "",
        updatedAt: new Date(),
      };

      if (typeof profileImage === "string") {
        updateFields.profileImage = profileImage.trim();
      }

      await users.updateOne({ _id: req.user!._id }, { $set: updateFields });

      const user = await users.findOne(
        { _id: req.user!._id },
        { projection: { password: 0 } }
      );

      return res.json({
        message: "Seller profile updated.",
        user,
      });
    } catch (err) {
      console.error("Seller profile update error:", err);
      return res.status(500).json({
        message: "Failed to update seller profile.",
      });
    }
  }
);

// GET /api/seller/overview
// Pending/rejected sellers only see their status; only approved sellers get stats.
router.get(
  "/overview",
  requireAuth,
  async (req: AuthRequest, res: Response) => {
    try {
      const db = getDB();
      const user = req.user!;

      if (user.role !== "seller" && user.role !== "admin") {
        return res.status(403).json({
          message: "You do not have permission to access the seller dashboard.",
        });
      }

      if (user.role === "seller" && user.sellerStatus !== "approved") {
        return res.json({
          sellerStatus: user.sellerStatus || "pending",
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

      const sellerId = user._id.toString();

      const listings = await db
        .collection("listings")
        .find({
          $or: [{ sellerId }, { sellerId: user._id }],
        })
        .toArray();

      const orders = await db
        .collection("orders")
        .find({
          $or: [{ sellerId }, { sellerId: user._id }],
        })
        .sort({ createdAt: -1 })
        .toArray();

      const activeListings = listings.filter(
        (listing) =>
          listing.status === "approved" || listing.status === "active"
      ).length;

      const pendingListings = listings.filter(
        (listing) => listing.status === "pending"
      ).length;

      const soldListings = listings.filter(
        (listing) => listing.status === "sold"
      ).length;

      const paidOrders = orders.filter(
        (order) =>
          order.paymentStatus === "paid" &&
          !["cancelled", "refunded"].includes(order.status)
      );

      const revenue = paidOrders.reduce(
        (sum, order) => sum + (Number(order.amount) || 0),
        0
      );

      const pendingShipments = orders.filter(
        (order) =>
          order.status === "confirmed" && order.paymentStatus === "paid"
      ).length;

      return res.json({
        sellerStatus: user.sellerStatus,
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
      return res.status(500).json({
        message: "Failed to load seller overview.",
      });
    }
  }
);

export default router;