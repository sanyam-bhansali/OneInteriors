import { hasDatabase } from '@/lib/env';
import { pollMeta } from '@/modules/studio-intake/intake';

/**
 * GET /api/cron/meta-poll — pull new Meta lead-ad leads (owner, 1 Dec 2026:
 * leads came in on the ads after 24 Nov and none reached the CRM). The
 * webhook should bring each lead at once; this reads every connected Page's
 * forms for the last two days and lands any it missed, the same way. A lead
 * already here is left alone, so running it often is safe.
 *
 * Called with `Authorization: Bearer $CRON_SECRET`: by Vercel once a day
 * (vercel.json; Hobby allows no more) and every 15 minutes by the GitHub
 * Action .github/workflows/meta-poll.yml. Without the secret it does nothing.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ ok: false }, { status: 401 });
  }
  if (!hasDatabase()) return Response.json({ ok: true, pages: 0 });
  const run = await pollMeta(45_000);
  if (run.errors.length) console.error('[meta-poll]', run.errors.join(' | '));
  return Response.json({ ok: true, pages: run.pages, ...run.tally, errors: run.errors.length });
}
