import { Request, Response } from "express";
import { ObjectId, Filter, Sort } from "mongodb";
import { getDB } from "../../config/db.js";
import { AuthRequest } from "../../middlewares/auth.middleware.js";

interface ListingDoc {
  _id?: ObjectId;
  title: string;
  description: string;
  images: string[];
  price: number;
  category: string;
  condition: "new" | "like-new" | "used" | "refurbished";
  location: string;
  status: "pending" | "approved" | "rejected" | "sold";
  isFeatured: boolean;
  views: number;
  seller: ObjectId;
  createdAt: Date;
  updatedAt?: Date;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function getListings(req: Request, res: Response) {
  const {
    search,
    category,
    condition,
    location,
    minPrice,
    maxPrice,
    isFeatured,
    status = "approved",
    sort = "newest",
    page = "1",
    limit = "8",
  } = req.query as Record<string, string>;

  const filter: Filter<ListingDoc> = {
    status: (status || "approved") as ListingDoc["status"],
  };
  if (isFeatured === "true") filter.isFeatured = true;
  if (category && category !== "all") {
    filter.category = category.toLowerCase().trim();
  }
  if (condition && condition !== "all") {
    filter.condition = condition as ListingDoc["condition"];
  }
  if (location?.trim()) {
    filter.location = { $regex: escapeRegex(location.trim()), $options: "i" };
  }
  if (search?.trim()) {
    const safe = escapeRegex(search.trim());
    filter.$or = [
      { title: { $regex: safe, $options: "i" } },
      { description: { $regex: safe, $options: "i" } },
    ];
  }
  if (minPrice || maxPrice) {
    filter.price = {};
    if (minPrice && Number.isFinite(Number(minPrice))) {
      filter.price.$gte = Number(minPrice);
    }
    if (maxPrice && Number.isFinite(Number(maxPrice))) {
      filter.price.$lte = Number(maxPrice);
    }
  }

  const sortMap: Record<string, Sort> = {
    newest: { createdAt: -1 },
    price_asc: { price: 1 },
    price_desc: { price: -1 },
    popularity: { views: -1 },
    views: { views: -1 },
  };

  const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
  const limitNum = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 8));
  const skip = (pageNum - 1) * limitNum;

  const listingsCol = getDB().collection<ListingDoc>("listings");

  const [listings, total] = await Promise.all([
    listingsCol
      .find(filter)
      .sort(sortMap[sort] || { createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .toArray(),
    listingsCol.countDocuments(filter),
  ]);

  return res.json({
    listings,
    total,
    page: pageNum,
    totalPages: Math.max(1, Math.ceil(total / limitNum)),
  });
}

export async function getListingById(req: Request, res: Response) {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid listing ID." });
  }

  const db = getDB();
  const objectId = new ObjectId(id);
  const listingsCol = db.collection<ListingDoc>("listings");
  const listing = await listingsCol.findOneAndUpdate(
    { _id: objectId },
    { $inc: { views: 1 } },
    { returnDocument: "after" }
  );

  if (!listing) {
    return res.status(404).json({ message: "Listing not found." });
  }

  const [seller, confirmedOrderCount] = await Promise.all([
    db.collection("user").findOne(
      { _id: listing.seller },
      {
        projection: {
          name: 1,
          businessName: 1,
          profileImage: 1,
          image: 1,
        },
      }
    ),
    db.collection("orders").countDocuments({
      $or: [
        { listingId: objectId },
        { listingId: id },
        { "listing._id": objectId },
      ],
      status: { $in: ["paid", "shipped", "delivered"] },
    }),
  ]);

  return res.json({
    listing: {
      ...listing,
      seller,
      hasConfirmedOrders: confirmedOrderCount > 0,
    },
  });
}

export async function getMyListings(req: AuthRequest, res: Response) {
  const listings = await getDB()
    .collection<ListingDoc>("listings")
    .find({ seller: req.user!._id })
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ listings });
}

export async function createListing(req: AuthRequest, res: Response) {
  if (req.user!.role === "seller" && req.user!.sellerStatus !== "approved") {
    return res
      .status(403)
      .json({ message: "Your seller account is not approved yet." });
  }

  const { title, description, images, price, category, condition, location } =
    req.body;

  const doc: ListingDoc = {
    title: String(title || "").trim(),
    description: String(description || "").trim(),
    images: Array.isArray(images) ? images : [],
    price: Number(price),
    category: String(category || "general").toLowerCase(),
    condition: condition || "used",
    location: String(location || "").trim(),
    status: "pending",
    isFeatured: false,
    views: 0,
    seller: req.user!._id,
    createdAt: new Date(),
  };

  const result = await getDB().collection<ListingDoc>("listings").insertOne(doc);
  return res.status(201).json({ listing: { _id: result.insertedId, ...doc } });
}

export async function updateListing(req: AuthRequest, res: Response) {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid listing ID." });
  }

  const db = getDB();
  const objectId = new ObjectId(id);
  const listingsCol = db.collection<ListingDoc>("listings");
  const listing = await listingsCol.findOne({ _id: objectId });

  if (!listing) {
    return res.status(404).json({ message: "Listing not found." });
  }

  const isOwner = listing.seller.toString() === req.user!._id.toString();
  if (!isOwner && req.user!.role !== "admin") {
    return res
      .status(403)
      .json({ message: "Not authorized to edit this listing." });
  }

  const confirmedOrderCount = await db.collection("orders").countDocuments({
    $or: [
      { listingId: objectId },
      { listingId: id },
      { "listing._id": objectId },
    ],
    status: { $in: ["paid", "shipped", "delivered"] },
  });
  const hasConfirmedOrders =
    confirmedOrderCount > 0 || listing.status === "sold";

  const { title, description, images, price, category, condition, location } =
    req.body;

  const updateFields: Partial<ListingDoc> = {
    updatedAt: new Date(),
  };
  if (title !== undefined) updateFields.title = String(title).trim();
  if (description !== undefined)
    updateFields.description = String(description).trim();
  if (Array.isArray(images)) updateFields.images = images;
  if (category !== undefined)
    updateFields.category = String(category).toLowerCase();
  if (condition !== undefined)
    updateFields.condition = condition as ListingDoc["condition"];
  if (location !== undefined) updateFields.location = String(location).trim();

  if (price !== undefined && !hasConfirmedOrders) {
    updateFields.price = Number(price);
  }

  await listingsCol.updateOne({ _id: objectId }, { $set: updateFields });
  const updated = await listingsCol.findOne({ _id: objectId });

  return res.json({
    listing: { ...updated, hasConfirmedOrders },
  });
}

export async function deleteListing(req: AuthRequest, res: Response) {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid listing ID." });
  }

  const listingsCol = getDB().collection<ListingDoc>("listings");
  const listing = await listingsCol.findOne({ _id: new ObjectId(id) });
  if (!listing) {
    return res.status(404).json({ message: "Listing not found." });
  }

  const isOwner = listing.seller.toString() === req.user!._id.toString();
  if (!isOwner && req.user!.role !== "admin") {
    return res
      .status(403)
      .json({ message: "Not authorized to delete this listing." });
  }

  // Deletes only the listing document; historical order records remain intact.
  await listingsCol.deleteOne({ _id: listing._id });
  return res.json({ message: "Listing deleted." });
}