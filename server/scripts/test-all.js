/**
 * Runs every suite against a local test database: starts the API on :4000
 * with Groq off and a 3s simulator, runs the suites, prints a summary.
 *
 *   npm test                     all suites, 60s load test
 *   LOAD_MS=180000 npm test      longer load test
 *
 * DATABASE_URL must point at a local database that is migrated and seeded.
 */
require('./local-db-only');
const { spawn, spawnSync } = require('child_process');
const path = require('path');

const serverDir = path.join(__dirname, '..');
const env = {
  ...process.env,
  NODE_ENV: 'development',
  PORT: '4000',
  JWT_SECRET: 'local-test-secret',
  LLM_PROVIDER: 'none', // no real Groq requests
  SIMULATOR_ENABLED: 'true',
  SIMULATOR_INTERVAL_MS: '3000',
  SIM_MAX_OVERS: '20',
  DEMO_MATCH_ID: 'demo',
  LOAD_MS: process.env.LOAD_MS || '60000',
};
const HEALTH = 'http://localhost:4000/api/health';
const powershell = process.platform === 'win32' ? 'powershell' : 'pwsh';

const SUITES = [
  ['test-api', powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/test-api.ps1']],
  ...[
    'verify-db', 'verify-scoring', 'verify-simulator', 'verify-pred-chat', 'verify-ai',
    'verify-innings', 'verify-commentary', 'verify-resilience', 'verify-regressions', 'load-ws',
  ].map((name) => [name, process.execPath, [`scripts/${name}.js`]]),
  ['verify-catalogue', process.execPath, ['../client/scripts/verify-catalogue.js']],
];

const healthy = () => fetch(HEALTH).then((r) => r.ok, () => false);

async function main() {
  if (await healthy()) throw new Error('Port 4000 is in use — stop the running server first.');
  const server = spawn(process.execPath, ['src/index.js'], { cwd: serverDir, env, stdio: 'ignore' });
  process.on('exit', () => server.kill());
  for (let i = 0; i < 60 && !(await healthy()); i += 1) await new Promise((r) => setTimeout(r, 500));
  if (!(await healthy())) throw new Error('The server did not start. Is the database migrated and seeded?');

  const results = [];
  for (const [name, command, args] of SUITES) {
    process.stdout.write(`${name} ... `);
    const run = spawnSync(command, args, { cwd: serverDir, env, encoding: 'utf8', timeout: 600_000 });
    const output = run.stdout || '';
    const passed = (output.match(/^\s*(?:ok|PASS) /gm) || []).length;
    const failed = (`${output}\n${run.stderr || ''}`.match(/^\s*FAIL /gm) || []).length;
    const ok = run.status === 0;
    results.push({ suite: name, passed, failed, result: run.error?.code === 'ENOENT' ? 'skipped' : ok ? 'pass' : 'FAIL' });
    console.log(results.at(-1).result);
    if (!ok && !run.error) console.log(output, run.stderr);
    if (name === 'load-ws') console.log(output.match(/^ {2}samples:.*$/gm)?.join('\n'));
  }
  console.table(results);
  console.log(`${results.reduce((n, r) => n + r.passed, 0)} checks passed, ${results.reduce((n, r) => n + r.failed, 0)} failed`);
  process.exit(results.some((r) => r.result === 'FAIL') ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
