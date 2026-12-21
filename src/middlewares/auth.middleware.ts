import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { getDB } from "../config/db.js";

export type UserRole = "admin" | "seller" | "user";
export type SellerStatus = "pending" | "approved" | "rejected";

export interface AuthUser {
  _id: ObjectId;
  name: string;
  email: string;
  role: UserRole;
  sellerStatus: SellerStatus;
  profileImage?: string;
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
    const authHeader = req.headers.authorization;
    const token =
      req.cookies?.token ||
      (authHeader?.startsWith("Bearer ") ? authHeader.split(" ")[1] : null);

    if (!token) {
      return res.status(401).json({ message: "Unauthorized: No token provided" });
    }

    const decoded = jwt.verify(token, env.JWT_SECRET) as { userId: string };
    if (!ObjectId.isValid(decoded.userId)) {
      return res.status(401).json({ message: "Unauthorized: Invalid user ID" });
    }

    const users = getDB().collection<AuthUser>("users");
    const user = await users.findOne(
      { _id: new ObjectId(decoded.userId) },
      { projection: { password: 0 } }
    );

    if (!user) {
      return res.status(401).json({ message: "Unauthorized: User not found" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ message: "Unauthorized: Invalid token" });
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