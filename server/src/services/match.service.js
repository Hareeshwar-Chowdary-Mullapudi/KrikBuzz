const prisma = require('../config/prisma');
const ballService = require('./ball.service');

const matchInclude = {
  teamA: { select: { id: true, name: true, shortName: true } },
  teamB: { select: { id: true, name: true, shortName: true } },
};

/** Flatten team relations into the wire shape clients expect. */
function flatten(match) {
  if (!match) return null;
  const { teamA, teamB, ...rest } = match;
  return {
    ...rest,
    teamA: teamA?.name ?? null,
    teamB: teamB?.name ?? null,
    teamAShort: teamA?.shortName ?? null,
    teamBShort: teamB?.shortName ?? null,
  };
}

async function listMatches() {
  const matches = await prisma.match.findMany({
    orderBy: { createdAt: 'desc' },
    include: matchInclude,
  });
  // Attach a live scorecard summary (current demo cycle only) to each match.
  return Promise.all(
    matches.map(async (m) => ({
      ...flatten(m),
      scorecard: await ballService.getScorecard(m.id, null, await ballService.getCycleStartSeq(m.id)),
    }))
  );
}

async function getMatch(id) {
  const match = await prisma.match.findUnique({ where: { id }, include: matchInclude });
  if (!match) {
    throw Object.assign(new Error(`Match not found: ${id}`), { status: 404 });
  }
  return flatten(match);
}

/** Raw match row (with team IDs) for internal service use. */
async function getMatchRaw(id) {
  const match = await prisma.match.findUnique({ where: { id } });
  if (!match) {
    throw Object.assign(new Error(`Match not found: ${id}`), { status: 404 });
  }
  return match;
}

async function ensureMatch(id, { teamAId, teamBId, name, venue } = {}) {
  return prisma.match.upsert({
    where: { id },
    update: {},
    create: { id, teamAId, teamBId, name, venue },
  });
}

module.exports = { listMatches, getMatch, getMatchRaw, ensureMatch };
