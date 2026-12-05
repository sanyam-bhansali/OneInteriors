import 'server-only';

/**
 * "Too few carpenters on site" (owner, 5 Dec 2026): the supervisor taps the
 * alert on a trade under "Who is on site?" and the office (owner, PMs) and
 * the project's team hear it at once, in the app. Sent live, not through the
 * offline queue: an alert that arrives tomorrow is no use.
 */

import { prisma } from '@/lib/prisma';
import { memberOnProject } from '@/modules/studio/access';
import { notifyStudio } from '@/modules/notify/service';
import { clientName, homeLabel } from '@/modules/studio/workspace-view';
import { isTrade, TRADE_MAX, TRADE_WORDS } from './site-log-rules';

export type AlertResult = { ok: true } | { ok: false; error: 'invalid' | 'sign_in' | 'not_yours' };

export async function raiseManpowerAlert(raw: unknown): Promise<AlertResult> {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const projectId = o && typeof o.projectId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(o.projectId) ? o.projectId : null;
  const present = o && typeof o.present === 'number' && Number.isInteger(o.present) && o.present >= 0 && o.present <= TRADE_MAX ? o.present : null;
  if (!projectId || !o || !isTrade(o.trade) || present === null) return { ok: false, error: 'invalid' };
  const check = await memberOnProject(projectId);
  if (!check.ok) return { ok: false, error: check.error.startsWith('Sign in') ? 'sign_in' : 'not_yours' };
  const p = await prisma.homeProject.findFirst({
    where: { id: projectId, introduction: { studioId: check.member.studioId } },
    select: { introduction: { select: { brief: { select: { society: true, locality: true, propertyType: true, contactName: true, user: { select: { name: true } } } } } } },
  });
  if (!p) return { ok: false, error: 'not_yours' };
  const b = p.introduction.brief;
  const me = await prisma.user.findUnique({ where: { id: check.member.userId }, select: { name: true } });
  await notifyStudio(check.member.studioId, {
    kind: 'site-manpower',
    projectId,
    home: clientName(b) ?? homeLabel(b),
    trade: TRADE_WORDS[o.trade].en,
    present,
    by: me?.name?.trim() || 'The site supervisor',
  });
  return { ok: true };
}
