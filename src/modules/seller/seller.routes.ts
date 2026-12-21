import { Router, Response } from "express";
import { requireAuth, AuthRequest } from "../../middlewares/auth.middleware.js";
import { getDB } from "../../config/db.js";

const router = Router();

router.post("/apply", requireAuth, async (req: AuthRequest, res: Response) => {
  const { businessName, phone, location, bio } = req.body;
  const users = getDB().collection("users");

  await users.updateOne(
    { _id: req.user!._id },
    {
      $set: {
        role: "seller",
        sellerStatus: "pending",
        businessName,
        phone,
        location,
        bio,
      },
    }
  );

  const user = await users.findOne(
    { _id: req.user!._id },
    { projection: { password: 0 } }
  );

  return res.json({ message: "Seller application submitted.", user });
});

export default router;