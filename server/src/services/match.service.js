const prisma = require('../config/prisma');
const ballService = require('./ball.service');

async function listMatches() {
  const matches = await prisma.match.findMany({ orderBy: { createdAt: 'desc' } });
  // Attach a live scorecard summary to each match.
  return Promise.all(
    matches.map(async (m) => ({
      ...m,
      scorecard: await ballService.getScorecard(m.id),
    }))
  );
}

async function getMatch(id) {
  const match = await prisma.match.findUnique({ where: { id } });
  if (!match) {
    throw Object.assign(new Error(`Match not found: ${id}`), { status: 404 });
  }
  return match;
}

async function ensureMatch(id, defaults = {}) {
  return prisma.match.upsert({
    where: { id },
    update: {},
    create: { id, teamA: defaults.teamA ?? 'Team A', teamB: defaults.teamB ?? 'Team B' },
  });
}

module.exports = { listMatches, getMatch, ensureMatch };
