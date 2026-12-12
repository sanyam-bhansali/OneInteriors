import { opening, refuse, reply } from '@/modules/project/site-http';
import { raiseManpowerAlert } from '@/modules/project/site-alert';

/** POST /api/studio/site/alert — "too few of a trade on site today" to the office (site-alert.ts). */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const open = await opening(req);
  if (!open.ok) return open.response;
  const r = await raiseManpowerAlert(open.body);
  if (!r.ok) return refuse(r.error);
  return reply({ ok: true });
}
