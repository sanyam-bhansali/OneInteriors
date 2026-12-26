import { sameOrigin } from '@/modules/project/site-http';
import { mySocietyAccess } from '@/modules/studio-practice/societies';
import { societyPlan } from '@/modules/studio-practice/society-plan-data';
import { readWeek, weekToken } from '@/modules/studio-practice/society-plan';
import { reportCsv } from '@/modules/studio-practice/society-report';

/**
 * GET /api/studio/societies/report?week=YYYY-MM-DD — the society weekly
 * report as a CSV for Excel (owner, 26 Dec 2026): one row per society with
 * its category, numbers and action, then one row per person. Only the
 * societies this person sees on the Societies tab. A route, because the
 * browser has to save a file.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const text = (status: number, body: string) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  if (!sameOrigin(req)) return text(403, 'Not from here.');
  const access = await mySocietyAccess();
  if (!access) return text(403, 'Societies are part of the Max plan.');
  const now = new Date();
  const start = readWeek(new URL(req.url).searchParams.get('week'), now);
  const plan = await societyPlan(access, start, now);
  return new Response(reportCsv(plan.planned, plan.weeks, plan.thisWeek.bySociety), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="society-weekly-report-${weekToken(start)}.csv"`,
      'cache-control': 'no-store, private',
      'x-content-type-options': 'nosniff',
    },
  });
}
