import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port }, () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

export async function ensureLocalPostgres() {
  const url = process.env.DATABASE_URL || "";
  if (!url.includes("55432")) return;
  if (await portOpen(55432)) return;

  const pgBin = process.env.PG_BIN || "C:\\Program Files\\PostgreSQL\\18\\bin";
  const dataDir = process.env.PGDATA_DIR || path.join(os.homedir(), "AppData", "Local", "KrikBuzz", "pgdata");
  const logFile = path.join(path.dirname(dataDir), "pg.log");
  if (!fs.existsSync(dataDir)) {
    throw new Error(`Local Postgres data directory missing: ${dataDir}`);
  }
  const result = spawnSync(path.join(pgBin, "pg_ctl.exe"), ["-D", dataDir, "-l", logFile, "-o", "-p 55432", "start"], {
    encoding: "utf8",
  });
  if (result.status !== 0 && !(await portOpen(55432))) {
    throw new Error(result.stderr || result.stdout || "Unable to start local Postgres");
  }
}
