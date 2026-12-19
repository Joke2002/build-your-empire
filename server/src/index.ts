import http from "node:http";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { initRealtime } from "./realtime.js";

const app = createApp();
const server = http.createServer(app);
initRealtime(server);

server.listen(config.PORT, () => {
  console.log(`Build Your Empire API listening on :${config.PORT} (${config.NODE_ENV})`);
});

const shutdown = async () => {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
};
// A stray rejected promise (e.g. a socket handler hitting a busy database) must never take the
// whole server down for every student — log it and keep serving.
process.on("unhandledRejection", (e) => console.error("unhandledRejection:", e));
process.on("uncaughtException", (e) => console.error("uncaughtException:", e));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
