import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env") });

export const config = {
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || "krikbuzz-dev-secret",
  groqApiKey: process.env.GROQ_API_KEY || "",
  groqModel: process.env.GROQ_MODEL || "llama-3.1-8b-instant",
  clientOrigin: process.env.CLIENT_ORIGIN || "http://localhost:5173",
  adminEmail: process.env.ADMIN_EMAIL || "admin@krikbuzz.live",
  adminPassword: process.env.ADMIN_PASSWORD || "admin123",
  fanEmail: process.env.FAN_EMAIL || "fan@krikbuzz.live",
  fanPassword: process.env.FAN_PASSWORD || "fan123",
  redisUrl: process.env.REDIS_URL || "",
  simulatorEnabled: process.env.SIMULATOR_ENABLED !== "false",
  ballIntervalMs: Number(process.env.BALL_INTERVAL_MS || 3000),
  oversPerInnings: Number(process.env.OVERS_PER_INNINGS || 6),
  nodeEnv: process.env.NODE_ENV || "development",
};
