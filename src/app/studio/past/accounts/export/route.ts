import { sameOrigin } from '@/modules/project/site-http';
import { pastLedgerCsv } from '@/modules/studio-past/store';

/**
 * GET /studio/past/accounts/export: the records portal's Accounts tab as a
 * CSV for the CA (owner, 19 Dec 2026). Whoever may open the portal; one audit
 * line per download (modules/studio-past/store.ts). A route because the
 * browser has to save a file.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!sameOrigin(req)) return new Response('Not from here.', { status: 403, headers: { 'cache-control': 'no-store' } });
  const out = await pastLedgerCsv();
  if (!out.ok) return new Response(out.error, { status: out.status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  return new Response(out.body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${out.filename}"`,
      'cache-control': 'no-store, private',
      'x-content-type-options': 'nosniff',
    },
  });
}
