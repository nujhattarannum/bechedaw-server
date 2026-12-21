import { Router, Response } from "express";
import { ObjectId } from "mongodb";
import { requireAuth, requireRole } from "../../middlewares/auth.middleware.js";
import { getDB } from "../../config/db.js";

const router = Router();
router.use(requireAuth, requireRole("admin"));

router.get("/sellers", async (_req, res: Response) => {
  const sellers = await getDB()
    .collection("users")
    .find({ role: "seller" }, { projection: { password: 0 } })
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ sellers });
});

router.patch("/sellers/:id/status", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid seller ID." });
  }

  const { sellerStatus } = req.body;
  const users = getDB().collection("users");
  const objectId = new ObjectId(id);

  await users.updateOne({ _id: objectId }, { $set: { sellerStatus } });
  const user = await users.findOne({ _id: objectId }, { projection: { password: 0 } });
  return res.json({ user });
});

router.get("/listings", async (_req, res: Response) => {
  const listings = await getDB()
    .collection("listings")
    .find({})
    .sort({ createdAt: -1 })
    .toArray();

  return res.json({ listings });
});

router.patch("/listings/:id/status", async (req, res: Response) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid listing ID." });
  }

  const { status } = req.body;
  const listings = getDB().collection("listings");
  const objectId = new ObjectId(id);

  await listings.updateOne({ _id: objectId }, { $set: { status } });
  const listing = await listings.findOne({ _id: objectId });
  return res.json({ listing });
});

export default router;