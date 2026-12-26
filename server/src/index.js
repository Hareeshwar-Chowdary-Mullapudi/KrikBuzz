const http = require('http');
const env = require('./config/env');
const { createApp } = require('./app');
const { createHub } = require('./ws/hub');
const simulator = require('./services/simulator.service');

async function main() {
  const app = createApp();
  const hub = createHub();
  app.set('hub', hub);

  const server = http.createServer(app);
  hub.attach(server);

  server.listen(env.port, () => {
    console.log(`[server] KrikBuzz API listening on http://localhost:${env.port}`);
    console.log(`[server] WebSocket hub on ws://localhost:${env.port}/ws?matchId=<id>&since=<seq>`);
  });

  if (env.simulatorEnabled) {
    // Don't crash the API if the DB isn't reachable yet — retry shortly.
    try {
      await simulator.start(hub);
    } catch (err) {
      console.error('[simulator] start failed (is the DB migrated?):', err.message);
    }
  }

  const shutdown = async () => {
    // Open WebSockets keep server.close() waiting, so exit once the simulator
    // has released the match; clients reconnect and replay what they missed.
    server.close();
    await simulator.stop().catch((err) => console.error('[simulator] stop failed:', err.message));
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[server] fatal:', err);
  process.exit(1);
});
