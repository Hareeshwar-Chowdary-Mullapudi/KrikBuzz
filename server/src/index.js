import http from "node:http";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Redis from "ioredis";
import { config } from "./config.js";
import { createApp } from "./app.js";
import { prisma } from "./db.js";
import { seed } from "../prisma/seed.js";
import { createWsHub, attachRedis } from "./ws/hub.js";
import { startSimulator } from "./services/engine.js";
import { ensureLocalPostgres } from "./ensureDb.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  await ensureLocalPostgres();
  spawnSync("npx", ["prisma", "db", "push", "--skip-generate"], {
    cwd: path.join(__dirname, ".."),
    stdio: "inherit",
    shell: true,
    env: process.env,
  });
  await seed();

  const app = createApp();
  const server = http.createServer(app);
  createWsHub(server);

  if (config.redisUrl) {
    const pub = new Redis(config.redisUrl);
    const sub = new Redis(config.redisUrl);
    attachRedis(pub, sub);
    console.log("Redis pub/sub enabled");
  }

  startSimulator();

  server.listen(config.port, () => {
    console.log(`Krikbuzz API listening on http://localhost:${config.port}`);
  });
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
