/**
 * The throwaway database for the pre-production scenarios (docs/STAGING-AND-RELEASE.md).
 *
 *   node e2e/db/server.mjs            # port 54330, in memory
 *
 * Real Postgres (PGlite: Postgres 17 compiled to WebAssembly) in this Node
 * process, spoken to over the normal wire protocol on 127.0.0.1 only. It lives
 * in memory: stop the process and every row is gone, so nothing written by a
 * test can leak anywhere. It never talks to Supabase, staging or production.
 *
 * Supabase creates the roles anon / authenticated / service_role; our RLS
 * lockdown migration revokes from them, so they must exist before
 * `prisma migrate deploy`.
 */
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const port = Number(process.env.E2E_DB_PORT ?? 54330);
const db = await PGlite.create();
for (const role of ['anon', 'authenticated', 'service_role']) {
  await db.exec(`DO $$ BEGIN CREATE ROLE ${role} NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
}
const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1', maxConnections: 50 });
await server.start();
console.log(`e2e database ready on 127.0.0.1:${port} (in memory, gone when this stops)`);

const stop = async () => { await server.stop().catch(() => {}); await db.close().catch(() => {}); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
