/**
 * One-command local start:  npm start
 *
 * 1. Uses DATABASE_URL from server/.env if you configured a real one.
 *    Otherwise it runs a private PostgreSQL inside the project (server/.local-db, port 5433) —
 *    no separate PostgreSQL installation needed.
 * 2. Applies migrations, generates the Prisma client, seeds definitions + demo data (idempotent).
 * 3. Starts the API (:4000) and the website (:5173).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = path.join(ROOT, "server");
const ENV_FILE = path.join(SERVER, ".env");
const LOCAL_DIR = path.join(SERVER, ".local-db");
const LOCAL_PORT = 5433;

function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

const log = (m: string) => console.log(`\x1b[36m[empire]\x1b[0m ${m}`);

function run(cmd: string, env: NodeJS.ProcessEnv, cwd = ROOT): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, { cwd, env, stdio: "inherit", shell: true });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`"${cmd}" failed (exit ${code})`))));
  });
}

/**
 * Applies prisma/migrations/* in order and records them in _prisma_migrations exactly like
 * `prisma migrate deploy` does, so both tools stay interchangeable.
 */
async function migrate(url: string) {
  const req = createRequire(path.join(SERVER, "package.json"));
  const { Client } = req("pg") as typeof import("pg");
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
      "id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ,
      "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ,
      "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
    const done = new Set((await c.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)).rows.map((r) => r.migration_name));
    const dir = path.join(SERVER, "prisma", "migrations");
    for (const name of fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "migration.sql"))).sort()) {
      if (done.has(name)) continue;
      const sql = fs.readFileSync(path.join(dir, name, "migration.sql"), "utf8");
      log(`Applying migration ${name}`);
      await c.query("BEGIN");
      try {
        await c.query(sql);
        await c.query(`INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count) VALUES ($1, $2, now(), $3, 1)`,
          [randomUUID(), createHash("sha256").update(sql).digest("hex"), name]);
        await c.query("COMMIT");
      } catch (e) { await c.query("ROLLBACK"); throw e; }
    }
  } finally { await c.end(); }
}

/** Creates the "empire" database in UTF-8, and rebuilds it if an earlier run created it in a non-UTF-8 encoding. */
async function ensureUtf8Database(port: number) {
  const req = createRequire(path.join(SERVER, "package.json"));
  const { Client } = req("pg") as typeof import("pg");
  const c = new Client({ connectionString: `postgresql://postgres:postgres@localhost:${port}/postgres` });
  await c.connect();
  try {
    const r = await c.query(`SELECT pg_encoding_to_char(encoding) AS enc FROM pg_database WHERE datname = 'empire'`);
    if (r.rows[0] && r.rows[0].enc !== "UTF8") {
      log(`Local database was created as ${r.rows[0].enc}; recreating it as UTF-8 (it could not hold any game data yet).`);
      await c.query(`DROP DATABASE empire`);
    }
    if (!r.rows[0] || r.rows[0].enc !== "UTF8") {
      await c.query(`CREATE DATABASE empire ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
    }
  } finally { await c.end(); }
}

/** This computer's address on the local network (Wi-Fi/Ethernet), so phones can open the game. */
function lanAddress(): string | null {
  const candidates: { ip: string; score: number }[] = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== "IPv4" || a.internal) continue;
      const virtual = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|docker|vbox|Loopback|Bluetooth/i.test(name);
      let score = virtual ? 0 : 10;
      if (a.address.startsWith("192.168.") && !a.address.startsWith("192.168.56.")) score += 5;
      else if (a.address.startsWith("10.")) score += 4;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) score += 2;
      if (/Wi-?Fi|Wireless|WLAN|Беспровод|Ethernet/i.test(name)) score += 3;
      candidates.push({ ip: a.address, score });
    }
  }
  candidates.sort((x, y) => y.score - x.score);
  return candidates[0]?.ip ?? null;
}

async function main() {
  if (!fs.existsSync(ENV_FILE)) fs.copyFileSync(path.join(SERVER, ".env.example"), ENV_FILE);
  const fileEnv = parseEnv(fs.readFileSync(ENV_FILE, "utf8"));
  const env: NodeJS.ProcessEnv = { ...process.env, ...fileEnv };

  // JWT secret: keep the user's own, otherwise generate one and remember it.
  if (!env.JWT_SECRET || env.JWT_SECRET.startsWith("replace-with")) {
    fs.mkdirSync(LOCAL_DIR, { recursive: true });
    const f = path.join(LOCAL_DIR, "jwt-secret");
    if (!fs.existsSync(f)) fs.writeFileSync(f, randomBytes(48).toString("hex"));
    env.JWT_SECRET = fs.readFileSync(f, "utf8").trim();
  }
  // Phones join through the QR code, so it must contain this computer's network address, not "localhost".
  const ip = lanAddress();
  const lanUrl = ip ? `http://${ip}:5173` : null;
  if (!env.PUBLIC_APP_URL || env.PUBLIC_APP_URL.includes("localhost")) env.PUBLIC_APP_URL = lanUrl ?? "http://localhost:5173";
  const origins = new Set((env.CLIENT_ORIGIN || "http://localhost:5173").split(",").map((o) => o.trim()).filter(Boolean));
  origins.add("http://localhost:5173");
  if (lanUrl) origins.add(lanUrl);
  env.CLIENT_ORIGIN = [...origins].join(",");

  let pg: { stop: () => Promise<void> } | null = null;
  const configured = env.DATABASE_URL && !env.DATABASE_URL.includes("USER:PASSWORD") && env.USE_LOCAL_DB !== "true";
  if (configured) {
    log("Using DATABASE_URL from server/.env");
  } else {
    const { default: EmbeddedPostgres } = await import("embedded-postgres");
    const db = new EmbeddedPostgres({ databaseDir: path.join(LOCAL_DIR, "data"), user: "postgres", password: "postgres", port: LOCAL_PORT, persistent: true, onLog: (m: unknown) => { if (process.env.EMPIRE_DEBUG) console.log(String(m)); }, onError: (m: unknown) => { if (process.env.EMPIRE_DEBUG) console.error(String(m)); },
      // Always UTF-8: a Russian/Kyrgyz Windows locale would otherwise default to WIN1251, which cannot store Kyrgyz letters (ү, ө, ң).
      initdbFlags: ["--encoding=UTF8", "--locale=C"] });
    const fresh = !fs.existsSync(path.join(LOCAL_DIR, "data", "PG_VERSION"));
    if (fresh) { log("First run: creating a local PostgreSQL database (server/.local-db)…"); await db.initialise(); }
    try {
      await db.start();
    } catch {
      throw new Error("Could not start the local database. If another `npm start` window is still open, close it and try again. (Run `$env:EMPIRE_DEBUG=1; npm start` in PowerShell to see details.)");
    }
    await ensureUtf8Database(LOCAL_PORT);
    pg = db;
    env.DATABASE_URL = `postgresql://postgres:postgres@localhost:${LOCAL_PORT}/empire`;
    log(`Local PostgreSQL running on port ${LOCAL_PORT}`);
  }

  log("Applying database migrations…");
  await migrate(env.DATABASE_URL!);
  await run("npx prisma generate", env, SERVER);
  log("Seeding game data (skips what already exists)…");
  await run("npx tsx prisma/seed.ts", env, SERVER);

  log("Starting API on http://localhost:4000 and website on http://localhost:5173 …");
  const procs: ChildProcess[] = [
    spawn("npx tsx watch src/index.ts", { cwd: SERVER, env, stdio: "inherit", shell: true }),
    spawn("npx vite", { cwd: path.join(ROOT, "client"), env, stdio: "inherit", shell: true }),
  ];
  setTimeout(() => {
    log("Open http://localhost:5173  —  demo teacher: demo.teacher@empire.dev / DemoTeacher123!  —  class code: DEMO42");
    if (lanUrl) log(`Phones on the same Wi-Fi: ${lanUrl}   (QR codes use this address)`);
    else log("No network address found — phones cannot connect. Check that this computer is on Wi-Fi/Ethernet.");
  }, 4000);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    for (const p of procs) p.kill();
    if (pg) await pg.stop().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  for (const p of procs) p.on("exit", () => stop());
}

main().catch(async (e) => {
  console.error(`\n\x1b[31m[empire] ${e instanceof Error ? e.message : String(e)}\x1b[0m`, e);
  process.exit(1);
});
