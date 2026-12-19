import 'server-only';

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { currentMember } from '@/modules/studio/access';
import { can } from '@/modules/studio/roles';
import { checkReasons, readReasons, type StudioReason } from './delay-reasons';

/** Settings → Delay reasons (owner, 17 Dec 2026): the studio's list, read and saved by the owner only. */

export type ReasonsResult = { ok: true; message: string } | { ok: false; error: string };
const REFUSED = { ok: false as const, error: 'Only the studio owner sets the delay reasons.' };

/** The owner, never a director or another role: the same right as the studio's design steps. */
async function owner() {
  const member = await currentMember();
  return member && can(member, 'design.template') ? member : null;
}

export async function myDelayReasons(): Promise<{ reasons: StudioReason[]; custom: boolean } | null> {
  const member = await owner();
  if (!member) return null;
  const s = await prisma.studio.findUnique({ where: { id: member.studioId }, select: { delayReasons: true } });
  return { reasons: readReasons(s?.delayReasons ?? null), custom: Boolean(s?.delayReasons) };
}

/** Saves the list. A reason already given keeps its own words and side: they were copied onto it. */
export async function saveDelayReasons(raw: unknown): Promise<ReasonsResult> {
  const member = await owner();
  if (!member) return REFUSED;
  const c = checkReasons(raw);
  if (!c.ok) return c;
  await prisma.studio.update({ where: { id: member.studioId }, data: { delayReasons: c.reasons as unknown as Prisma.InputJsonValue } });
  return { ok: true, message: `Saved ${c.reasons.length} reasons. Delays already recorded keep the reason they were given.` };
}

/** Back to the standard list. */
export async function resetDelayReasons(): Promise<ReasonsResult> {
  const member = await owner();
  if (!member) return REFUSED;
  await prisma.studio.update({ where: { id: member.studioId }, data: { delayReasons: Prisma.DbNull } });
  return { ok: true, message: 'Back to the standard reasons.' };
}
