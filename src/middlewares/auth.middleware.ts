import { Request, Response, NextFunction } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

export type UserRole = "admin" | "seller" | "user";
export type SellerStatus = "pending" | "approved" | "rejected";

export interface AuthUser {
  _id: ObjectId;
  name: string;
  email: string;
  role: UserRole;
  sellerStatus: SellerStatus;
  image?: string;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const rawCookie =
      req.cookies?.["better-auth.session_token"] ||
      req.cookies?.["__Secure-better-auth.session_token"];
    const authHeader = req.headers.authorization;
    const token =
      (rawCookie ? rawCookie.split(".")[0] : null) ||
      (authHeader?.startsWith("Bearer ") ? authHeader.split(" ")[1] : null);

    if (!token) {
      return res.status(401).json({ message: "Unauthorized: No session token" });
    }

    const db = getDB();
    const session = await db.collection("session").findOne({ token });
    if (!session || new Date(session.expiresAt) < new Date()) {
      return res.status(401).json({ message: "Unauthorized: Session expired or invalid" });
    }

    const user = await db.collection<AuthUser>("user").findOne({
      _id:
        typeof session.userId === "string" && ObjectId.isValid(session.userId)
          ? new ObjectId(session.userId)
          : session.userId,
    });

    if (!user) {
      return res.status(401).json({ message: "Unauthorized: User not found" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ message: "Unauthorized: Invalid session" });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: "Forbidden: Insufficient role" });
    }
    next();
  };
}

export function requireApprovedSeller(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized: No user session" });
  }

  if (req.user.role === "admin") {
    return next();
  }

  if (req.user.role !== "seller" || req.user.sellerStatus !== "approved") {
    return res.status(403).json({
      message:
        "Forbidden: Your seller account is pending admin approval. You cannot create or manage listings yet.",
    });
  }

  next();
}