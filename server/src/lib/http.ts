import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ZodError, type ZodTypeAny, type z } from "zod";

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string, public details?: unknown) {
    super(message ?? code);
  }
}

export const badRequest = (code: string, msg?: string, details?: unknown) => new HttpError(400, code, msg, details);
export const forbidden = (code = "FORBIDDEN", msg?: string) => new HttpError(403, code, msg);
export const notFound = (code = "NOT_FOUND", msg?: string) => new HttpError(404, code, msg);
export const conflict = (code: string, msg?: string) => new HttpError(409, code, msg);

/** Wraps async route handlers so rejected promises reach the error middleware. */
export function ah(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest("VALIDATION_ERROR", "Invalid input", r.error.flatten());
  return r.data;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.code, message: err.message, details: err.details });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({ error: "VALIDATION_ERROR", details: err.flatten() });
  }
  const e = err as { type?: string; status?: number; message?: string; code?: string };
  if (e?.message === "TOO_MANY_PENDING_ACTIONS") return res.status(429).json({ error: "TOO_MANY_PENDING_ACTIONS", message: "Too many actions at once, wait a moment" });
  // Database briefly overloaded (pool/transaction timeouts): tell the client to retry instead of a generic 500.
  if (e?.code === "P2028" || /Unable to start a transaction|expired transaction|timeout exceeded when trying to connect/i.test(e?.message ?? "")) {
    console.warn("db busy:", e.message);
    return res.status(503).json({ error: "SERVER_BUSY", message: "Server is busy, try again" });
  }
  if (e?.type === "entity.parse.failed") return res.status(400).json({ error: "INVALID_JSON" });
  if (e?.status === 413) return res.status(413).json({ error: "PAYLOAD_TOO_LARGE" });
  console.error(err);
  return res.status(500).json({ error: "INTERNAL_ERROR" });
}
