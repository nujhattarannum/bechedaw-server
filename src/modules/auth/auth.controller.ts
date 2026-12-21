import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import { env } from "../../config/env.js";
import { AuthRequest, UserRole, SellerStatus } from "../../middlewares/auth.middleware.js";

interface UserDoc {
  _id?: ObjectId;
  name: string;
  email: string;
  password: string;
  role: UserRole;
  sellerStatus: SellerStatus;
  profileImage?: string;
  createdAt: Date;
}

const signToken = (userId: string) =>
  jwt.sign({ userId }, env.JWT_SECRET, { expiresIn: "7d" });

const cookieOptions = {
  httpOnly: true,
  sameSite: (env.NODE_ENV === "production" ? "none" : "lax") as "none" | "lax",
  secure: env.NODE_ENV === "production",
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

export async function register(req: Request, res: Response) {
  try {
    const { name, email, password, role, profileImage } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ message: "Name, email, and password are required." });
    }

    const users = getDB().collection<UserDoc>("users");
    const normalizedEmail = String(email).toLowerCase().trim();

    const exists = await users.findOne({ email: normalizedEmail });
    if (exists) {
      return res.status(409).json({ message: "Email is already registered." });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const assignedRole: UserRole = role === "seller" ? "seller" : "user";
    const sellerStatus: SellerStatus = assignedRole === "seller" ? "pending" : "approved";

    const doc: UserDoc = {
      name: String(name).trim(),
      email: normalizedEmail,
      password: hashedPassword,
      role: assignedRole,
      sellerStatus,
      profileImage: profileImage || undefined,
      createdAt: new Date(),
    };

    const result = await users.insertOne(doc);
    const token = signToken(result.insertedId.toString());
    res.cookie("token", token, cookieOptions);

    return res.status(201).json({
      token,
      user: {
        id: result.insertedId.toString(),
        name: doc.name,
        email: doc.email,
        role: doc.role,
        sellerStatus: doc.sellerStatus,
        profileImage: doc.profileImage,
      },
    });
  } catch {
    return res.status(500).json({ message: "Registration failed" });
  }
}

export async function login(req: Request, res: Response) {
  try {
    const { email, password } = req.body;
    const users = getDB().collection<UserDoc>("users");
    const user = await users.findOne({ email: String(email || "").toLowerCase().trim() });

    if (!user) {
      return res.status(401).json({ message: "Invalid email or password." });
    }

    const valid = await bcrypt.compare(password || "", user.password);
    if (!valid) {
      return res.status(401).json({ message: "Invalid email or password." });
    }

    const token = signToken(user._id!.toString());
    res.cookie("token", token, cookieOptions);

    return res.json({
      token,
      user: {
        id: user._id!.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        sellerStatus: user.sellerStatus,
        profileImage: user.profileImage,
      },
    });
  } catch {
    return res.status(500).json({ message: "Login failed" });
  }
}

export async function logout(_req: Request, res: Response) {
  res.clearCookie("token", cookieOptions);
  return res.json({ message: "Logged out successfully" });
}

export async function getMe(req: AuthRequest, res: Response) {
  return res.json({ user: req.user });
}