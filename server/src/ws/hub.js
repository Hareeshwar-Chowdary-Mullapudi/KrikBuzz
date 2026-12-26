const { WebSocketServer } = require('ws');
const prisma = require('../config/prisma');
const ballService = require('../services/ball.service');

const HEARTBEAT_MS = parseInt(process.env.WS_HEARTBEAT_MS || '30000', 10);
// Slow-consumer guard: a client that stops reading (stalled tab, dead
// network without a FIN) makes ws buffer every outgoing ball in memory.
// Past this many buffered bytes we drop the client — it can reconnect with
// ?since= and replay what it missed. One slow fan must never grow server
// memory or delay the fan-out for everyone else.
const MAX_BUFFERED_BYTES = parseInt(process.env.WS_MAX_BUFFERED_BYTES || '1048576', 10);
// Clients never send application data, so anything large is abuse.
const MAX_CLIENT_MESSAGE_BYTES = 4096;

/**
 * WebSocket hub — fans out every ball to every connected fan of a match (M3).
 *
 * Contract: ws://host/ws?matchId=<id>&since=<seq>
 *  - Live messages are JSON: { "type": "ball", "seq": <int>, "ball": {...} }
 *  - On (re)connect, every stored ball with seq > `since` is replayed IN
 *    ORDER, then a { type: "caught_up" } marker, then live balls.
 *
 * Replay/live race safety: a replaying client stays in the room (so no ball
 * is missed), but live broadcasts are BUFFERED per client until the DB
 * replay finishes. The buffer is then flushed with seq-based dedupe, so the
 * client sees each ball exactly once, in order — even if balls were being
 * broadcast while its replay query was running.
 *
 * Heartbeat: server pings every 30s; clients that miss two pongs are
 * terminated so rooms don't leak dead connections.
 */

function createHub() {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE_BYTES });

  /** matchId -> Set<ws> */
  const rooms = new Map();
  /** ws -> { matchId, replaying, queue, lastSent } */
  const clients = new Map();

  function join(matchId, ws, state) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    rooms.get(matchId).add(ws);
    clients.set(ws, { matchId, ...state });
  }

  function leave(ws) {
    const client = clients.get(ws);
    if (!client) return;
    const room = rooms.get(client.matchId);
    if (room) {
      room.delete(ws);
      if (room.size === 0) rooms.delete(client.matchId);
    }
    clients.delete(ws);
  }

  /** True when the socket is drowning — terminate before memory balloons. */
  function isDrowning(ws) {
    return ws.bufferedAmount > MAX_BUFFERED_BYTES;
  }

  function dropSlowConsumer(ws, matchId) {
    console.warn(`[ws] dropping slow client on match "${matchId}" (buffered ${ws.bufferedAmount} bytes)`);
    leave(ws);
    ws.terminate();
  }

  function send(ws, message) {
    if (ws.readyState !== ws.OPEN) return;
    if (isDrowning(ws)) {
      const client = clients.get(ws);
      dropSlowConsumer(ws, client?.matchId ?? '?');
      return;
    }
    ws.send(JSON.stringify(message));
  }

  /** Fan out a stored ball; replaying clients buffer it for ordered flush. */
  function broadcastBall(matchId, ball) {
    const room = rooms.get(matchId);
    if (!room) return;
    for (const ws of room) {
      const client = clients.get(ws);
      if (!client) continue;
      if (client.replaying) {
        client.queue.push(ball);
      } else if (ws.readyState === ws.OPEN) {
        if (isDrowning(ws)) {
          dropSlowConsumer(ws, matchId);
          continue;
        }
        ws.send(JSON.stringify({ type: 'ball', seq: ball.seq, ball }));
      }
    }
  }

  /** Fan out any event (chat, innings_break, match_result, …). */
  function broadcastEvent(matchId, event) {
    const room = rooms.get(matchId);
    if (!room) return;
    const payload = JSON.stringify(event);
    for (const ws of room) {
      if (ws.readyState !== ws.OPEN) continue;
      if (isDrowning(ws)) {
        dropSlowConsumer(ws, matchId);
        continue;
      }
      ws.send(payload);
    }
  }

  function broadcastChat(matchId, message) {
    broadcastEvent(matchId, { type: 'chat', message });
  }

  async function handleConnection(ws, matchId, since) {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    // Attached before any await: the client can drop during lookup or replay.
    ws.on('close', () => leave(ws));
    ws.on('error', () => leave(ws));

    // Unknown match: say so and close cleanly instead of hanging.
    const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!match) {
      send(ws, { type: 'error', error: `Match not found: ${matchId}` });
      ws.close(4004, 'match not found');
      return;
    }

    // Join immediately (so nothing is missed) but buffer live balls until
    // the replay from PostgreSQL completes. Replay starts at the current
    // demo cycle — a fresh client (since=0) must not receive thousands of
    // balls from finished cycles, and a client reconnecting from an old
    // cycle should start the new one fresh.
    const cycleStart = await ballService.getCycleStartSeq(matchId);
    const effectiveSince = Math.max(since, cycleStart);
    if (ws.readyState !== ws.OPEN) return; // dropped during the lookups
    const state = { replaying: true, queue: [], lastSent: effectiveSince };
    join(matchId, ws, state);

    const client = clients.get(ws);
    try {
      const missed = await ballService.getBallsSince(matchId, effectiveSince);
      for (const ball of missed) {
        if (ball.seq > client.lastSent) {
          send(ws, { type: 'ball', seq: ball.seq, ball, replayed: true });
          client.lastSent = ball.seq;
        }
      }
      // Flush anything broadcast while the replay query was running.
      for (const ball of client.queue) {
        if (ball.seq > client.lastSent) {
          send(ws, { type: 'ball', seq: ball.seq, ball });
          client.lastSent = ball.seq;
        }
      }
      client.queue = [];
      client.replaying = false;
      send(ws, { type: 'caught_up', matchId, seq: client.lastSent, cycleStartSeq: cycleStart });
    } catch (err) {
      console.error('[ws] replay failed:', err.message);
      send(ws, { type: 'error', error: 'Failed to replay missed balls' });
      // Close instead of continuing with a gap: the client reconnects with
      // its last seq and gets the missed balls then.
      leave(ws);
      ws.close(1011, 'replay failed');
    }
  }

  /** Attach to an existing HTTP server, only upgrading /ws requests. */
  function attach(server) {
    server.on('upgrade', (req, socket, head) => {
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch {
        socket.destroy();
        return;
      }
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      const matchId = url.searchParams.get('matchId');
      const sinceRaw = parseInt(url.searchParams.get('since') || '0', 10);
      const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
      if (!matchId) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        handleConnection(ws, matchId, since).catch((err) => {
          console.error('[ws] connection setup failed:', err.message);
          ws.close(1011, 'internal error');
        });
      });
    });

    // Heartbeat: drop dead connections so rooms don't leak.
    const heartbeat = setInterval(() => {
      wss.clients.forEach((ws) => {
        if (ws.isAlive === false) {
          leave(ws);
          return ws.terminate();
        }
        ws.isAlive = false;
        ws.ping();
      });
    }, HEARTBEAT_MS);
    wss.on('close', () => clearInterval(heartbeat));
  }

  function stats() {
    return {
      matches: rooms.size,
      connections: clients.size,
      replaying: [...clients.values()].filter((c) => c.replaying).length,
    };
  }

  return { attach, broadcastBall, broadcastChat, broadcastEvent, stats };
}

module.exports = { createHub };
