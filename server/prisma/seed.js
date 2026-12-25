const bcrypt = require('bcryptjs');
const prisma = require('../src/config/prisma');

/**
 * Seeds:
 *  - two teams (India, Australia) with 11 players each
 *  - the always-live demo match (id: "demo")
 *  - an admin account
 *  - the simulator state row for the demo match
 *
 * Run with: npm run prisma:seed   (safe to re-run — everything upserts)
 */

const INDIA = {
  name: 'India',
  shortName: 'IND',
  players: [
    { name: 'R. Sharma', role: 'BATSMAN', battingOrder: 1 },
    { name: 'S. Gill', role: 'BATSMAN', battingOrder: 2 },
    { name: 'V. Kohli', role: 'BATSMAN', battingOrder: 3 },
    { name: 'S. Iyer', role: 'BATSMAN', battingOrder: 4 },
    { name: 'K. Rahul', role: 'WICKET_KEEPER', battingOrder: 5 },
    { name: 'H. Pandya', role: 'ALL_ROUNDER', battingOrder: 6 },
    { name: 'R. Jadeja', role: 'ALL_ROUNDER', battingOrder: 7 },
    { name: 'A. Patel', role: 'ALL_ROUNDER', battingOrder: 8 },
    { name: 'K. Yadav', role: 'BOWLER', battingOrder: 9 },
    { name: 'J. Bumrah', role: 'BOWLER', battingOrder: 10 },
    { name: 'M. Siraj', role: 'BOWLER', battingOrder: 11 },
  ],
};

const AUSTRALIA = {
  name: 'Australia',
  shortName: 'AUS',
  players: [
    { name: 'T. Head', role: 'BATSMAN', battingOrder: 1 },
    { name: 'J. Fraser-McGurk', role: 'BATSMAN', battingOrder: 2 },
    { name: 'S. Smith', role: 'BATSMAN', battingOrder: 3 },
    { name: 'M. Labuschagne', role: 'BATSMAN', battingOrder: 4 },
    { name: 'J. Inglis', role: 'WICKET_KEEPER', battingOrder: 5 },
    { name: 'G. Maxwell', role: 'ALL_ROUNDER', battingOrder: 6 },
    { name: 'M. Stoinis', role: 'ALL_ROUNDER', battingOrder: 7 },
    { name: 'P. Cummins', role: 'BOWLER', battingOrder: 8 },
    { name: 'M. Starc', role: 'BOWLER', battingOrder: 9 },
    { name: 'A. Zampa', role: 'BOWLER', battingOrder: 10 },
    { name: 'J. Hazlewood', role: 'BOWLER', battingOrder: 11 },
  ],
};

async function upsertTeam({ name, shortName, players }) {
  const team = await prisma.team.upsert({
    where: { shortName },
    update: { name },
    create: { name, shortName },
  });

  for (const p of players) {
    await prisma.player.upsert({
      where: { teamId_battingOrder: { teamId: team.id, battingOrder: p.battingOrder } },
      update: { name: p.name, role: p.role },
      create: { ...p, teamId: team.id },
    });
  }
  return team;
}

async function main() {
  // Teams + players
  const india = await upsertTeam(INDIA);
  const australia = await upsertTeam(AUSTRALIA);
  console.log(`Seeded teams: ${india.name} (${india.shortName}), ${australia.name} (${australia.shortName})`);

  // Demo match
  await prisma.match.upsert({
    where: { id: 'demo' },
    update: { teamAId: india.id, teamBId: australia.id, status: 'LIVE' },
    create: {
      id: 'demo',
      name: 'KrikBuzz Demo T20',
      venue: 'Wankhede Stadium, Mumbai',
      status: 'LIVE',
      teamAId: india.id,
      teamBId: australia.id,
    },
  });
  console.log('Seeded match: demo (India vs Australia)');

  // Simulator state (stopped — the server flips it to RUNNING on boot)
  await prisma.simulatorState.upsert({
    where: { matchId: 'demo' },
    update: {},
    create: { matchId: 'demo', status: 'STOPPED', intervalMs: 3000 },
  });
  console.log('Seeded simulator state for match "demo"');

  // Admin account
  const adminEmail = 'admin@krikbuzz.local';
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: { role: 'ADMIN' },
    create: {
      email: adminEmail,
      name: 'Admin',
      role: 'ADMIN',
      password: await bcrypt.hash('admin123', 10),
    },
  });
  console.log('Seeded admin user: admin@krikbuzz.local / admin123');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
