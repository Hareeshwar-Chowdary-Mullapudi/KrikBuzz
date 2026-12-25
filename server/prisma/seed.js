import bcrypt from "bcryptjs";
import { prisma } from "../src/db.js";
import { config } from "../src/config.js";

async function upsertUser({ email, password, name, role }) {
  const passwordHash = await bcrypt.hash(password, 10);
  await prisma.user.upsert({
    where: { email },
    update: { name, role, passwordHash },
    create: { email, passwordHash, name, role },
  });
}

export async function seed() {
  await upsertUser({
    email: config.adminEmail,
    password: config.adminPassword,
    name: "Match Admin",
    role: "admin",
  });
  await upsertUser({
    email: config.fanEmail,
    password: config.fanPassword,
    name: "Demo Fan",
    role: "fan",
  });
  await prisma.match.upsert({
    where: { id: "demo" },
    update: {},
    create: {
      id: "demo",
      title: "India vs Australia",
      teamA: "India",
      teamB: "Australia",
      battingTeam: "India",
      bowlingTeam: "Australia",
      status: "live",
      cycle: 1,
      currentInnings: 1,
    },
  });
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("seed.js")) {
  seed()
    .then(() => {
      console.log("Seeded admin, fan, and demo match");
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
