const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const env = require('../config/env');

/**
 * Auth (M1): bcrypt-hashed passwords, JWT Bearer tokens, FAN/ADMIN roles.
 * Input is pre-validated by Zod at the route layer. Every signup is
 * hard-coded to the FAN role — there is no code path that lets a client
 * register as ADMIN (admins are seeded or promoted directly in the DB).
 */

const BCRYPT_ROUNDS = 10;

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
}

function publicUser(user) {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

async function signup({ email, password, name }) {
  const normalizedEmail = email.toLowerCase();

  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    throw Object.assign(new Error('Email is already registered'), { status: 409 });
  }

  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const user = await prisma.user.create({
    data: {
      email: normalizedEmail,
      password: hash,
      name,
      role: 'FAN', // never trust client-supplied roles
    },
  });

  return { token: signToken(user), user: publicUser(user) };
}

async function login({ email, password }) {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  // Same error for unknown email and wrong password — no user enumeration.
  if (!user || !(await bcrypt.compare(password, user.password))) {
    throw Object.assign(new Error('Invalid email or password'), { status: 401 });
  }
  return { token: signToken(user), user: publicUser(user) };
}

module.exports = { signup, login };
