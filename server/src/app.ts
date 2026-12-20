import compression from "compression";
import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import helmet from "helmet";
import { z } from "zod";
import { ACHIEVEMENTS, AVATARS, BUILDING_CATEGORIES, CITY_LEVELS, TECH_CATEGORY_NAMES } from "@empire/shared";
import { teacherOnly } from "./auth/auth.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { ah, errorHandler, notFound, parse } from "./lib/http.js";
import { authRouter } from "./routes/auth.js";
import { contentRouter } from "./routes/content.js";
import { playRouter } from "./routes/play.js";
import { teacherRouter } from "./routes/teacher.js";
import { toolsRouter } from "./routes/tools.js";
import { socialRouter } from "./routes/social.js";
import { getDefinitions, invalidateDefinitions } from "./services/definitions.js";

export function createApp() {
  const app = express();
  // gzip JSON, JS and 3D models: several times less data for phones on mobile networks.
  app.use(compression({ threshold: 1024 }));
  app.set("trust proxy", 1); // behind the hosting provider's proxy: correct client IPs for rate limiting
  app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        "img-src": ["'self'", "data:", "blob:"],
        "connect-src": ["'self'", "blob:", "data:", "ws:", "wss:"],
        "worker-src": ["'self'", "blob:"],
        "script-src": ["'self'", "'wasm-unsafe-eval'"],
      },
    },
  }));
  app.use(cors({ origin: config.origins, credentials: true }));
  app.use(express.json({ limit: "200kb" }));

  app.get("/api/health", ah(async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true });
  }));

  // Public, read-only game data.
  app.get("/api/catalog", ah(async (_req, res) => {
    const defs = await getDefinitions();
    res.json({
      buildings: [...defs.values()].filter((d) => (d as unknown as { active?: boolean }).active !== false),
      categories: BUILDING_CATEGORIES, avatars: AVATARS, cityLevels: CITY_LEVELS, achievements: ACHIEVEMENTS, techCategories: TECH_CATEGORY_NAMES,
    });
  }));

  // Catalog extension point: teachers/admins can add new building definitions (pointing at new GLB assets).
  app.post("/api/catalog/buildings", ...teacherOnly, ah(async (req, res) => {
    const L = z.object({ ky: z.string().min(1), ru: z.string().min(1), en: z.string().min(1) });
    const b = parse(z.object({
      id: z.string().regex(/^[a-z0-9_]{3,40}$/), name: L, description: L,
      category: z.enum(["RESIDENTIAL", "EDUCATION", "COMMERCIAL", "INDUSTRIAL", "PUBLIC", "PARKS", "TRANSPORT", "FUTURISTIC"]),
      assetPath: z.string().regex(/^\/assets\/[\w/.-]+\.glb$/), price: z.number().int().min(1).max(100000),
      footprintW: z.number().int().min(1).max(6), footprintD: z.number().int().min(1).max(6), minCityLevel: z.number().int().min(1).max(5),
      requiredTech: z.string().nullish(), maxLevel: z.number().int().min(1).max(5), incomePerHour: z.number().int().min(0), population: z.number().int().min(0), researchPerHour: z.number().int().min(0),
    }), req.body);
    const created = await prisma.buildingDefinition.create({ data: { ...b, requiredTech: b.requiredTech ?? null } });
    invalidateDefinitions();
    res.status(201).json(created);
  }));

  app.use("/api/auth", authRouter);
  app.use("/api/teacher", toolsRouter);
  app.use("/api/teacher", teacherRouter);
  app.use("/api/teacher", contentRouter);
  app.use("/api/play", socialRouter);
  app.use("/api/play", playRouter);
  app.use("/uploads", express.static(config.UPLOAD_DIR, { maxAge: "7d", fallthrough: false }));

  app.use("/api", (_req, _res, next) => next(notFound("ROUTE_NOT_FOUND")));

  // Single-service deployment: serve the built website (client/dist) from the same server.
  const dist = [path.resolve("client/dist"), path.resolve("../client/dist")].find((p) => fs.existsSync(path.join(p, "index.html")));
  if (dist) {
    app.use(express.static(dist, { index: false, maxAge: "1h", setHeaders: (res, p) => { if (p.endsWith("sw.js") || p.endsWith(".webmanifest")) res.setHeader("Cache-Control", "no-cache"); } }));
    app.get(/^\/(?!api\/|uploads\/|socket\.io\/).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
  }
  app.use(errorHandler);
  return app;
}
