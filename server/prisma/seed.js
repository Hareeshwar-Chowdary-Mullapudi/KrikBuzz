const bcrypt = require('bcryptjs');
const prisma = require('../src/config/prisma');

/**
 * Seeds the always-live demo match and an admin user.
 * Run with: npm run prisma:seed
 */
async function main() {
  await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: { id: 'demo', teamA: 'India', teamB: 'Australia', status: 'live' },
  });
  console.log('Seeded match: demo (India vs Australia)');

  const adminEmail = 'admin@krikbuzz.local';
  const existing = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!existing) {
    await prisma.user.create({
      data: {
        email: adminEmail,
        name: 'Admin',
        role: 'ADMIN',
        password: await bcrypt.hash('admin123', 10),
      },
    });
    console.log('Seeded admin user: admin@krikbuzz.local / admin123');
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
