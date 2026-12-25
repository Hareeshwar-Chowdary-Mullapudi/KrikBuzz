import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";
import { createWsHub } from "../src/ws/hub.js";
import { prisma } from "../src/db.js";
import { seed } from "../prisma/seed.js";
import { recordDelivery } from "../src/services/engine.js";

process.env.SIMULATOR_ENABLED = "false";
process.env.NODE_ENV = "test";

let server;
let base;
let port;

async function json(path, { method = "GET", body, token } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

test.before(async () => {
  await seed();
  await prisma.chatMessage.deleteMany({ where: { matchId: "demo" } });
  const app = createApp();
  server = http.createServer(app);
  createWsHub(server);
  await new Promise((resolve) => server.listen(0, resolve));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
});

test("GET /api/health", async () => {
  const { status, data } = await json("/api/health");
  assert.equal(status, 200);
  assert.deepEqual(data, { status: "ok" });
});

test("signup and login return bearer token", async () => {
  const email = `fan-${Date.now()}@krikbuzz.live`;
  const signup = await json("/api/auth/signup", {
    method: "POST",
    body: { email, password: "secret1", name: "Contract Fan", role: "admin" },
  });
  assert.equal(signup.status, 201);
  assert.ok(signup.data.token);
  assert.equal(signup.data.user.role, "fan");

  const login = await json("/api/auth/login", {
    method: "POST",
    body: { email, password: "secret1" },
  });
  assert.equal(login.status, 200);
  assert.ok(login.data.token);
});

test("matches and balls replay after seq", async () => {
  const before = await json("/api/matches/demo/balls?since=0");
  const since = before.data.balls.at(-1)?.seq || 0;
  await recordDelivery("demo", { legal: true, runs: 4, batRuns: 4, extraRuns: 0, wicket: false });
  const matches = await json("/api/matches");
  assert.equal(matches.status, 200);
  assert.ok(matches.data.matches.some((match) => match.id === "demo"));
  const replay = await json(`/api/matches/demo/balls?since=${since}`);
  assert.equal(replay.status, 200);
  assert.ok(replay.data.balls.length >= 1);
  assert.ok(replay.data.balls.every((ball) => ball.seq > since && ball.type === "ball"));
});

test("simulate is admin only", async () => {
  const fan = await json("/api/auth/login", {
    method: "POST",
    body: { email: "fan@krikbuzz.live", password: "fan123" },
  });
  const denied = await json("/api/matches/demo/simulate", { method: "POST", token: fan.data.token, body: {} });
  assert.equal(denied.status, 403);

  const admin = await json("/api/auth/login", {
    method: "POST",
    body: { email: "admin@krikbuzz.live", password: "admin123" },
  });
  const allowed = await json("/api/matches/demo/simulate", { method: "POST", token: admin.data.token, body: {} });
  assert.equal(allowed.status, 201);
  assert.equal(allowed.data.ball.type, "ball");
});

test("predictions lock, leaderboard, chat moderation and ask", async () => {
  const login = await json("/api/auth/login", {
    method: "POST",
    body: { email: "fan@krikbuzz.live", password: "fan123" },
  });
  const token = login.data.token;
  const match = await json("/api/matches/demo");
  const windowInfo = match.data.predictionWindow;

  if (windowInfo.accepting) {
    const first = await json("/api/matches/demo/predictions", {
      method: "POST",
      token,
      body: { innings: windowInfo.innings, over: windowInfo.openOver, bucket: "6-10" },
    });
    assert.ok([201, 409].includes(first.status));
    const duplicate = await json("/api/matches/demo/predictions", {
      method: "POST",
      token,
      body: { innings: windowInfo.innings, over: windowInfo.openOver, bucket: "0-5" },
    });
    assert.equal(duplicate.status, 409);
  }

  const locked = await json("/api/matches/demo/predictions", {
    method: "POST",
    token,
    body: { innings: windowInfo.innings, over: windowInfo.currentOver, bucket: "0-5" },
  });
  if (windowInfo.currentOver !== windowInfo.openOver) {
    assert.equal(locked.status, 409);
  }

  const board = await json("/api/matches/demo/leaderboard");
  assert.equal(board.status, 200);
  assert.ok(Array.isArray(board.data.leaderboard));

  const abuse = await json("/api/matches/demo/chat", {
    method: "POST",
    token,
    body: { text: "you are an idiot" },
  });
  assert.equal(abuse.status, 422);

  const chat = await json("/api/matches/demo/chat", {
    method: "POST",
    token,
    body: { text: "What a chase!" },
  });
  assert.equal(chat.status, 201);

  const ask = await json("/api/matches/demo/ask", {
    method: "POST",
    token,
    body: { question: "Who is the top scorer?" },
  });
  assert.equal(ask.status, 200);
  assert.equal(typeof ask.data.answer, "string");
});

test("websocket replays missed balls in order", async () => {
  const before = await json("/api/matches/demo/balls?since=0");
  const since = before.data.balls.at(-1)?.seq || 0;
  await recordDelivery("demo");
  await recordDelivery("demo");

  const messages = await new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${since}`);
    const collected = [];
    const timer = setTimeout(() => {
      socket.close();
      resolve(collected);
    }, 800);
    socket.addEventListener("message", (event) => collected.push(JSON.parse(event.data)));
    socket.addEventListener("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  const balls = messages.filter((message) => message.type === "ball");
  assert.ok(balls.length >= 2);
  assert.ok(balls.every((ball) => ball.seq > since));
  const seqs = balls.map((ball) => ball.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
});
