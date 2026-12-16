import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { HttpError } from "../lib/http.js";

export interface TokenPayload {
  sub: string; // user id
  role: "TEACHER" | "STUDENT";
  pid: string; // teacher or student profile id
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: TokenPayload;
    }
  }
}

export const hashSecret = (s: string) => bcrypt.hash(s, 10);
export const verifySecret = (s: string, hash: string) => bcrypt.compare(s, hash);

export function signToken(p: TokenPayload): string {
  return jwt.sign(p, config.JWT_SECRET, { expiresIn: p.role === "TEACHER" ? "7d" : "30d", algorithm: "HS256" });
}

export function verifyToken(token: string): TokenPayload {
  const d = jwt.verify(token, config.JWT_SECRET, { algorithms: ["HS256"] }) as jwt.JwtPayload & TokenPayload;
  if (!d.sub || !d.pid || (d.role !== "TEACHER" && d.role !== "STUDENT")) throw new Error("bad token");
  return { sub: d.sub, role: d.role, pid: d.pid };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  if (!h?.startsWith("Bearer ")) return next(new HttpError(401, "UNAUTHENTICATED"));
  try {
    req.auth = verifyToken(h.slice(7));
    next();
  } catch {
    next(new HttpError(401, "INVALID_TOKEN"));
  }
}

export const requireRole = (role: TokenPayload["role"]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth) return next(new HttpError(401, "UNAUTHENTICATED"));
  if (req.auth.role !== role) return next(new HttpError(403, "FORBIDDEN_ROLE"));
  next();
};

export const teacherOnly = [requireAuth, requireRole("TEACHER")];
export const studentOnly = [requireAuth, requireRole("STUDENT")];

/** Normalizes a student name for duplicate detection: "  Aibek   Toktogulov " → "aibek toktogulov". */
export function normalizeName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
export function randomCode(len = 6): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}
export function randomPin(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 10000;
  return n.toString().padStart(4, "0");
}
