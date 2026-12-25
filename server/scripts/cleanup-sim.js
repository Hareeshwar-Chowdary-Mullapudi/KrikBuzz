// One-off: remove leftovers from interrupted simulator verification runs.
const prisma = require('../src/config/prisma');

(async () => {
  await prisma.match.deleteMany({ where: { id: 'sim-verify' } });
  console.log('cleanup done');
  await prisma.$disconnect();
})();
