import { Request, Response } from "express";
import { ObjectId, Filter, Sort } from "mongodb";
import { getDB } from "../../config/db.js";
import { AuthRequest } from "../../middlewares/auth.middleware.js";

const VALID_CONDITIONS = ["new", "like-new", "used", "refurbished"] as const;
type ListingCondition = (typeof VALID_CONDITIONS)[number];

interface ListingDoc {
  _id?: ObjectId;
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId?: string | ObjectId;
  category?: string;
  condition: ListingCondition;
  location: string;
  status: "pending" | "approved" | "rejected" | "sold" | "active";
  isFeatured: boolean;
  views: number;
  sellerId: ObjectId;
  seller?: ObjectId; // Legacy fallback for older docs
  createdAt: Date;
  updatedAt?: Date;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isValidImageUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function validateListingPayload(
  input: Record<string, unknown>,
  mode: "create" | "update"
): { ok: true; data: Partial<ListingDoc> } | { ok: false; message: string } {
  const data: Partial<ListingDoc> = {};

  if (mode === "create" || input.title !== undefined) {
    const title = String(input.title ?? "").trim();
    if (title.length < 3) {
      return { ok: false, message: "Title must be at least 3 characters." };
    }
    data.title = title;
  }

  if (mode === "create" || input.description !== undefined) {
    const description = String(input.description ?? "").trim();
    if (description.length < 10) {
      return {
        ok: false,
        message: "Description must be at least 10 characters.",
      };
    }
    data.description = description;
  }

  if (mode === "create" || input.price !== undefined) {
    const price = Number(input.price);
    if (!Number.isFinite(price) || price <= 0) {
      return { ok: false, message: "Price must be a valid number greater than 0." };
    }
    data.price = Math.round(price * 100) / 100;
  }

  if (mode === "create" || input.images !== undefined) {
    if (!Array.isArray(input.images) || input.images.length === 0) {
      return { ok: false, message: "At least one listing image is required." };
    }
    const cleanedImages = input.images
      .filter(isValidImageUrl)
      .map((u) => u.trim());
    if (cleanedImages.length !== input.images.length) {
      return {
        ok: false,
        message: "All image entries must be valid http(s) URLs or paths.",
      };
    }
    data.images = cleanedImages;
  }

  const rawCategory = input.categoryId ?? input.category;
  if (mode === "create" || rawCategory !== undefined) {
    const normalized = String(rawCategory ?? "").trim().toLowerCase();
    if (!normalized) {
      return { ok: false, message: "Please select a valid category." };
    }
    data.categoryId = ObjectId.isValid(normalized)
      ? new ObjectId(normalized)
      : normalized;
    data.category = normalized;
  }

  if (mode === "create" || input.condition !== undefined) {
    const condition = String(input.condition ?? "") as ListingCondition;
    if (!VALID_CONDITIONS.includes(condition)) {
      return {
        ok: false,
        message: "Condition must be new, like-new, used, or refurbished.",
      };
    }
    data.condition = condition;
  }

  if (mode === "create" || input.location !== undefined) {
    const location = String(input.location ?? "").trim();
    if (location.length < 2) {
      return { ok: false, message: "Location is required." };
    }
    data.location = location;
  }

  return { ok: true, data };
}

export async function getListings(req: Request, res: Response) {
  const {
    search,
    category,
    categoryId,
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

  const catParam = (categoryId || category || "").trim();
  if (catParam && catParam !== "all") {
    const lower = catParam.toLowerCase();
    const catConditions: Filter<ListingDoc>[] = [
      { category: lower },
      { categoryId: lower },
    ];
    if (ObjectId.isValid(catParam)) {
      catConditions.push({ categoryId: new ObjectId(catParam) });
    }
    filter.$or = [...(filter.$or || []), ...catConditions];
  }

  if (condition && condition !== "all") {
    filter.condition = condition as ListingCondition;
  }
  if (location?.trim()) {
    filter.location = { $regex: escapeRegex(location.trim()), $options: "i" };
  }
  if (search?.trim()) {
    const safe = escapeRegex(search.trim());
    const searchClause: Filter<ListingDoc>[] = [
      { title: { $regex: safe, $options: "i" } },
      { description: { $regex: safe, $options: "i" } },
    ];
    filter.$and = [...(filter.$and || []), { $or: searchClause }];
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

  const ownerId = listing.sellerId ?? listing.seller;

  const [seller, confirmedOrderCount] = await Promise.all([
    ownerId
      ? db.collection("user").findOne(
          { _id: ownerId },
          {
            projection: {
              name: 1,
              businessName: 1,
              profileImage: 1,
              image: 1,
            },
          }
        )
      : null,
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
      sellerId: ownerId,
      seller,
      hasConfirmedOrders: confirmedOrderCount > 0,
    },
  });
}

export async function getMyListings(req: AuthRequest, res: Response) {
  const userId = req.user!._id;
  const listings = await getDB()
    .collection<ListingDoc>("listings")
    .find({
      $or: [
        { sellerId: userId },
        { sellerId: userId.toString() as unknown as ObjectId },
        { seller: userId },
      ],
    })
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

  const validation = validateListingPayload(
    (req.body || {}) as Record<string, unknown>,
    "create"
  );
  if (!validation.ok) {
    return res.status(400).json({ message: validation.message });
  }

  const now = new Date();
  const doc: ListingDoc = {
    title: validation.data.title!,
    description: validation.data.description!,
    images: validation.data.images!,
    price: validation.data.price!,
    categoryId: validation.data.categoryId,
    category: validation.data.category,
    condition: validation.data.condition!,
    location: validation.data.location!,
    status: "pending",
    isFeatured: false,
    views: 0,
    sellerId: req.user!._id,
    createdAt: now,
    updatedAt: now,
  };

  const result = await getDB().collection<ListingDoc>("listings").insertOne(doc);
  return res
    .status(201)
    .json({ listing: { _id: result.insertedId, ...doc } });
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

  const ownerId = (listing.sellerId ?? listing.seller)?.toString();
  const isOwner = ownerId === req.user!._id.toString();
  if (!isOwner && req.user!.role !== "admin") {
    return res
      .status(403)
      .json({ message: "Not authorized to edit this listing." });
  }

  const validation = validateListingPayload(
    (req.body || {}) as Record<string, unknown>,
    "update"
  );
  if (!validation.ok) {
    return res.status(400).json({ message: validation.message });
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

  const updateFields: Partial<ListingDoc> = {
    ...validation.data,
    updatedAt: new Date(),
  };

  if (validation.data.price !== undefined && hasConfirmedOrders) {
    delete updateFields.price;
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

  const ownerId = (listing.sellerId ?? listing.seller)?.toString();
  const isOwner = ownerId === req.user!._id.toString();
  if (!isOwner && req.user!.role !== "admin") {
    return res
      .status(403)
      .json({ message: "Not authorized to delete this listing." });
  }

  // Deletes only the listing document; historical order records remain intact.
  await listingsCol.deleteOne({ _id: listing._id });
  return res.json({ message: "Listing deleted." });
}