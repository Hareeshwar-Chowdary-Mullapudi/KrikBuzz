/** Quick check: latest demo balls carry delivery/shot meta + commentary uses it. */
process.env.SKIP_ENV_VALIDATION = '1';
const prisma = require('../src/config/prisma');

async function main() {
  const balls = await prisma.ball.findMany({
    where: { matchId: 'demo' },
    orderBy: { seq: 'desc' },
    take: 6,
    select: {
      seq: true,
      runs: true,
      extraType: true,
      isWicket: true,
      meta: true,
      commentary: { select: { text: true } },
    },
  });
  for (const b of balls.reverse()) {
    console.log(`seq ${b.seq} runs=${b.runs} extra=${b.extraType} wicket=${b.isWicket}`);
    console.log(`  meta: ${JSON.stringify(b.meta)}`);
    console.log(`  comm: ${b.commentary?.text ?? '(pending)'}`);
  }
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
