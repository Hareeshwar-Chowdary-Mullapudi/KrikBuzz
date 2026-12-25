const { WebSocketServer } = require('ws');
const ballService = require('../services/ball.service');

/**
 * WebSocket hub — fans out every ball to every connected fan of a match (M3).
 *
 * Contract: ws://host/ws?matchId=<id>&since=<seq>
 *  - On connect, the server replays every stored ball with seq > `since`
 *    (in order) before any live ball is forwarded, so reconnecting fans
 *    never miss a delivery.
 *  - Live messages are JSON: { "type": "ball", "seq": <int>, "ball": {...} }
 *
 * Rooms are per-match. G1 (Redis pub/sub across instances) will slot in
 * behind broadcastBall() later without changing the client contract.
 */

function createHub() {
  const wss = new WebSocketServer({ noServer: true });

  /** matchId -> Set<ws> */
  const rooms = new Map();

  function join(matchId, ws) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    rooms.get(matchId).add(ws);
  }

  function leave(matchId, ws) {
    const room = rooms.get(matchId);
    if (!room) return;
    room.delete(ws);
    if (room.size === 0) rooms.delete(matchId);
  }

  function send(ws, message) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  /** Fan out a stored ball to everyone watching the match. */
  function broadcastBall(matchId, ball) {
    const room = rooms.get(matchId);
    if (!room) return;
    const payload = JSON.stringify({ type: 'ball', seq: ball.seq, ball });
    for (const ws of room) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  }

  /** Fan out a chat message to everyone watching the match. */
  function broadcastChat(matchId, message) {
    const room = rooms.get(matchId);
    if (!room) return;
    const payload = JSON.stringify({ type: 'chat', message });
    for (const ws of room) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  }

  async function handleConnection(ws, matchId, since) {
    join(matchId, ws);
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    // Replay missed balls in order before live ones arrive (M3).
    try {
      const missed = await ballService.getBallsSince(matchId, since);
      for (const ball of missed) {
        send(ws, { type: 'ball', seq: ball.seq, ball, replayed: true });
      }
      send(ws, { type: 'caught_up', matchId });
    } catch (err) {
      console.error('[ws] replay failed:', err.message);
      send(ws, { type: 'error', error: 'Failed to replay missed balls' });
    }

    ws.on('close', () => leave(matchId, ws));
    ws.on('error', () => leave(matchId, ws));
  }

  /** Attach to an existing HTTP server, only upgrading /ws requests. */
  function attach(server) {
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      const matchId = url.searchParams.get('matchId');
      const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
      if (!matchId) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        handleConnection(ws, matchId, since);
      });
    });

    // Heartbeat: drop dead connections so rooms don't leak.
    const heartbeat = setInterval(() => {
      wss.clients.forEach((ws) => {
        if (ws.isAlive === false) return ws.terminate();
        ws.isAlive = false;
        ws.ping();
      });
    }, 30000);
    wss.on('close', () => clearInterval(heartbeat));
  }

  function stats() {
    return {
      matches: rooms.size,
      connections: [...rooms.values()].reduce((n, room) => n + room.size, 0),
    };
  }

  return { attach, broadcastBall, broadcastChat, stats };
}

module.exports = { createHub };
