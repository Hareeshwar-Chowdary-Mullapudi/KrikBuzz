/**
 * Required first by every suite that writes to the database. The suites
 * create and delete matches and users, so they refuse to run against a
 * remote (production) database unless ALLOW_REMOTE_DB_TESTS=1.
 */
require('dotenv').config({ quiet: true });

let host = '';
try {
  host = new URL(process.env.DATABASE_URL).hostname;
} catch {
  // handled below
}

const local = ['localhost', '127.0.0.1', '[::1]'].includes(host);
if (!local && process.env.ALLOW_REMOTE_DB_TESTS !== '1') {
  console.error(
    `Refusing to run: DATABASE_URL points at "${host || 'nothing'}", not a local database.\n` +
      'These tests write and delete data. Set DATABASE_URL to a local test database first.',
  );
  process.exit(2);
}
