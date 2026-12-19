import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  /** Comma-separated list of allowed browser origins (the deployed frontend URL). */
  CLIENT_ORIGIN: z.string().default("http://localhost:5173"),
  /** Public URL of the frontend, used in QR codes. Defaults to the first CLIENT_ORIGIN. */
  PUBLIC_APP_URL: z.string().optional(),
  /** Time zone that defines "today" for daily missions. */
  APP_TIMEZONE: z.string().default("Asia/Bishkek"),
  UPLOAD_DIR: z.string().default("uploads"),
  /** Max PostgreSQL connections held by this process (Render free Postgres allows ~100 in total). */
  DB_POOL_MAX: z.coerce.number().int().min(3).max(80).default(15),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

// On Render, RENDER_EXTERNAL_URL is the service's public https address.
const renderUrl = process.env.RENDER_EXTERNAL_URL;
const origins = parsed.data.CLIENT_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean);
if (renderUrl && !origins.includes(renderUrl)) origins.push(renderUrl);

export const config = {
  ...parsed.data,
  origins,
  get appUrl(): string {
    return this.PUBLIC_APP_URL ?? renderUrl ?? this.origins[0];
  },
};
