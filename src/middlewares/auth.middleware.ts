import { Request, Response, NextFunction } from "express";
import { ObjectId } from "mongodb";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { getDB } from "../config/db.js";

export type UserRole = "admin" | "seller" | "user";
export type SellerStatus = "none" | "pending" | "approved" | "rejected";

export interface AuthUser {
  _id: ObjectId;
  name: string;
  email: string;
  role: UserRole;
  sellerStatus: SellerStatus;
  image?: string;
  isBanned?: boolean;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

const authBaseUrl = (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(
  /\/$/,
  ""
);
const jwksUrl = new URL( `${authBaseUrl}/api/auth/jwks`
);
const JWKS = createRemoteJWKSet(jwksUrl);

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader) return null;
  const [scheme, token] = authHeader.trim().split(/\s+/);
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const db = getDB();
    let userId: string | undefined;

    const jwt = extractBearerToken(req);
    if (jwt) {
      const verifyOptions = process.env.BETTER_AUTH_URL
        ? {
            issuer: process.env.BETTER_AUTH_URL,
            audience: process.env.BETTER_AUTH_URL,
          }
        : undefined;

      const { payload } = await jwtVerify(jwt, JWKS, verifyOptions);
      userId =
        (typeof payload.sub === "string" && payload.sub) ||
        (typeof payload.id === "string" && payload.id) ||
        undefined;
    }

    if (!userId) {
      const rawCookie =
        req.cookies?.["better-auth.session_token"] ||
        req.cookies?.["__Secure-better-auth.session_token"];
      const token = rawCookie ? rawCookie.split(".")[0] : null;
      if (!token) {
        return res
          .status(401)
          .json({ message: "Unauthorized: Missing token or session" });
      }
      const session = await db.collection("session").findOne({ token });
      if (!session || new Date(session.expiresAt) < new Date()) {
        return res
          .status(401)
          .json({ message: "Unauthorized: Session expired" });
      }
      userId = String(session.userId);
    }

    const user = await db.collection<AuthUser>("user").findOne({
      $or: [
        ...(ObjectId.isValid(userId) ? [{ _id: new ObjectId(userId) }] : []),
        { _id: userId as unknown as ObjectId },
        { id: userId } as Record<string, unknown>,
      ],
    });

    if (!user) {
      return res.status(401).json({ message: "Unauthorized: User not found" });
    }
    if (user.isBanned) {
      return res
        .status(403)
        .json({ message: "Forbidden: Account is suspended." });
    }

    req.user = user;
    next();
  } catch {
    return res
      .status(401)
      .json({ message: "Unauthorized: Invalid JWT or session" });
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
    return res.status(401).json({ message: "Unauthorized" });
  }
  if (req.user.role === "admin") return next();
  if (req.user.role !== "seller" || req.user.sellerStatus !== "approved") {
    return res.status(403).json({
      message: "Forbidden: Seller account requires admin approval.",
    });
  }
  next();
}