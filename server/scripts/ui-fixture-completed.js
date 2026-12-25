/**
 * UI fixture: drive a throwaway match to completion and leave it in the
 * COMPLETED state (result persisted, simulator stopped) so the finished-
 * match UI can be checked in the browser. Long cycleBreakMs means the
 * automatic new cycle never arrives before we stop.
 *
 * Run with: node scripts/ui-fixture-completed.js
 * Clean up with: node scripts/ui-fixture-completed.js --cleanup
 */
process.env.SIM_MAX_OVERS = '2'; // must be set before the simulator module loads

const prisma = require('../src/config/prisma');
const { createSimulator } = require('../src/services/simulator.service');

const MATCH_ID = 'ui-completed';

async function cleanup() {
  await prisma.simulatorState.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.match.deleteMany({ where: { id: MATCH_ID } });
  console.log(`fixture match "${MATCH_ID}" removed`);
}

async function main() {
  if (process.argv.includes('--cleanup')) {
    await cleanup();
    return;
  }

  const india = await prisma.team.findUnique({ where: { shortName: 'IND' } });
  const australia = await prisma.team.findUnique({ where: { shortName: 'AUS' } });
  await prisma.match.create({
    data: { id: MATCH_ID, teamAId: india.id, teamBId: australia.id, status: 'LIVE' },
  });

  const events = [];
  const hub = {
    broadcastBall() {},
    broadcastEvent(matchId, event) { events.push(event); },
    broadcastChat() {},
  };

  const sim = createSimulator({
    matchId: MATCH_ID,
    intervalMs: 20,
    inningsBreakMs: 100,
    cycleBreakMs: 60_000, // stays COMPLETED long enough for a browser check
    staleMs: 1000,
  });
  await sim.start(hub);

  const start = Date.now();
  while (!events.some((e) => e.type === 'match_result')) {
    if (Date.now() - start > 30_000) throw new Error('timed out waiting for match_result');
    await new Promise((r) => setTimeout(r, 100));
  }
  await sim.stop();

  const match = await prisma.match.findUnique({ where: { id: MATCH_ID } });
  console.log(`fixture ready: ${MATCH_ID} — ${match.status} — ${match.result}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('fixture failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
