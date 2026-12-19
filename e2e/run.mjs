/**
 * Run the pre-production scenarios, start to finish (docs/STAGING-AND-RELEASE.md).
 *
 *   npm run e2e                      # build like Vercel, then every scenario
 *   npm run e2e -- --dev             # next dev instead of a build (slower pages, no build wait)
 *   npm run e2e -- --skip-build      # reuse the last e2e build in .next
 *   npm run e2e -- -g "Pool"         # anything else goes to Playwright (here: only Pool scenarios)
 *   npm run e2e -- --headed          # watch it click
 *
 * 1. Starts a throwaway Postgres in memory on 127.0.0.1 (e2e/db/server.mjs).
 * 2. Applies every migration and seeds the made-up studio (e2e/seed/world.ts).
 * 3. Builds and starts the app against it, on http://localhost:3210.
 * 4. Runs every scenario in e2e/scenarios, then stops everything.
 *
 * It refuses to run in a folder holding a real .env file, because Next loads
 * those on its own and the main checkout's .env.local carries production keys
 * (Resend, Supabase, Meta…): a test run must never be able to send an email,
 * upload a file or post a lead anywhere real. Run it from a worktree or a
 * fresh clone, where there is no .env file.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createConnection } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);

const argv = process.argv.slice(2);
const dev = argv.includes('--dev');
const skipBuild = argv.includes('--skip-build');
const pwArgs = argv.filter((a) => a !== '--dev' && a !== '--skip-build');

const envFiles = readdirSync('.').filter((f) => /^\.env/.test(f) && f !== '.env.example');
if (envFiles.length) {
  console.error(
    `\n✖ Refusing to run: this folder has ${envFiles.join(', ')}.\n` +
      '  Next would load it into the app under test, and in the main checkout that\n' +
      '  file holds production keys. Run the scenarios from a worktree or a fresh\n' +
      '  clone (no .env files), e.g. C:\\Sanyam\\OneInteriors\\.claude\\worktrees\\<name>.\n',
  );
  process.exit(1);
}

const DB_PORT = Number(process.env.E2E_DB_PORT ?? 54330);
const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3210);
const DB = `postgresql://postgres:postgres@127.0.0.1:${DB_PORT}/postgres?sslmode=disable`;

/* Everything the app and the scripts see. Built from scratch for the
   children (only PATH-like basics are inherited), so a key exported in the
   owner's shell cannot reach the app under test either. */
const keep = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'ProgramFiles', 'ProgramData', 'ComSpec', 'CI', 'GITHUB_ACTIONS', 'GITHUB_STEP_SUMMARY', 'PLAYWRIGHT_BROWSERS_PATH', 'npm_config_cache'];
const base = Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
const env = {
  ...base,
  DATABASE_URL: `${DB}&connection_limit=5&pgbouncer=true`,
  DIRECT_URL: DB,
  SESSION_SECRET: 'e2e-only-not-a-secret-e2e-only-not-a-secret',
  NEXT_PUBLIC_SITE_URL: `http://localhost:${APP_PORT}`,
  /* No STUDIO_HOST / OPS_HOST / PUBLIC_HOST: one host serves every product
     (lib/host.ts "Degrading to one host"). */
  LOCAL_HTTP_TEST: '1', // no upgrade-insecure-requests on plain http (next.config.ts)
  CUSTOMER_LIVE: '1',
  CUSTOMER_PROJECTS_LIVE: '1',
  NEXT_TELEMETRY_DISABLED: '1',
  E2E: '1',
  E2E_BASE_URL: `http://localhost:${APP_PORT}`,
};

const children = [];
function start(name, cmd, args, extra = {}) {
  const child = spawn(cmd, args, { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  const tag = (d) => String(d).split(/\r?\n/).filter(Boolean).map((l) => `[${name}] ${l}`).join('\n');
  child.stdout.on('data', (d) => { if (process.env.E2E_VERBOSE || name === 'db') console.log(tag(d)); });
  child.stderr.on('data', (d) => console.error(tag(d)));
  children.push(child);
  return child;
}
function run(name, cmd, args, extra = {}) {
  console.log(`\n▶ ${name}`);
  const r = spawnSync(cmd, args, { env: { ...env, ...extra }, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) { stopAll(); console.error(`\n✖ ${name} failed (exit ${r.status}).`); process.exit(r.status ?? 1); }
}
function stopAll() {
  for (const c of children) {
    if (c.exitCode !== null) continue;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
    else c.kill('SIGTERM');
  }
}
process.on('SIGINT', () => { stopAll(); process.exit(130); });

async function waitFor(what, check, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    if (await check()) return;
    await sleep(500);
  }
  stopAll();
  console.error(`\n✖ ${what} did not come up within ${seconds}s.`);
  process.exit(1);
}
const portOpen = (port) => new Promise((ok) => {
  const s = createConnection({ port, host: '127.0.0.1' }, () => { s.end(); ok(true); });
  s.on('error', () => ok(false));
});

if (await portOpen(DB_PORT)) {
  console.error(`\n✖ Port ${DB_PORT} is already in use (another test database?). Stop it, or set E2E_DB_PORT.`);
  process.exit(1);
}
if (await portOpen(APP_PORT)) {
  console.error(`\n✖ Port ${APP_PORT} is already in use. Stop that server, or set E2E_APP_PORT.`);
  process.exit(1);
}

start('db', 'node', ['e2e/db/server.mjs'], { E2E_DB_PORT: String(DB_PORT) });
await waitFor('The test database', () => portOpen(DB_PORT), 60);

run('Apply every migration', 'npx', ['prisma', 'migrate', 'deploy']);
run('Seed the made-up studio', 'npx', ['tsx', '--conditions=react-server', 'e2e/seed/world.ts']);

if (!dev && !skipBuild) run('Build the app (as Vercel does)', 'npx', ['next', 'build']);
if (!dev && skipBuild && !existsSync('.next/BUILD_ID')) {
  stopAll();
  console.error('\n✖ --skip-build, but there is no build in .next. Run without it once.');
  process.exit(1);
}

const app = dev
  ? start('app', 'npx', ['next', 'dev', '-p', String(APP_PORT)], { NODE_ENV: 'development' })
  : start('app', 'npx', ['next', 'start', '-p', String(APP_PORT)], { NODE_ENV: 'production' });
app.on('exit', (code) => { if (code) console.error(`[app] exited with ${code}`); });
await waitFor('The app', async () => {
  try { return (await fetch(`http://localhost:${APP_PORT}/robots.txt`)).ok; } catch { return false; }
}, 180);

console.log(`\n▶ Scenarios against http://localhost:${APP_PORT}\n`);
const pw = spawnSync('npx', ['playwright', 'test', ...pwArgs], { env: { ...env }, stdio: 'inherit', shell: process.platform === 'win32' });
stopAll();
process.exit(pw.status ?? 1);
