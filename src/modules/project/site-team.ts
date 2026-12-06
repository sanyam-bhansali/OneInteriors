import { prisma } from '@/lib/prisma';
import { memberOnProject } from '@/modules/studio/access';
import { recordEvent } from '@/modules/project/events';

/**
 * The site supervisors on one project (owner, 6 Dec 2026: "Project manager
 * assigns projects to site supervisors"). The project's PM (or the owner)
 * ticks who is on it, on the project page; a supervisor sees only the
 * projects they are on, in site mode. The owner can still do it per person
 * from Settings → Team (team-store.ts `setMemberSites`); both write the same
 * `StudioProjectMember` rows. Only supervisors' rows are touched here.
 */

export interface SiteTeamPerson {
  id: string;
  name: string;
  /** The last four digits of their mobile, to tell two people of the same name apart. */
  phone4: string | null;
  /** Invited: added to the team, not signed in yet. */
  invited: boolean;
  onIt: boolean;
}

export interface SiteTeamView {
  projectId: string;
  people: SiteTeamPerson[];
  canAssign: boolean;
}

export type SiteTeamResult = { ok: true; message: string } | { ok: false; error: string };

const SUPERVISOR_SELECT = { id: true, status: true, user: { select: { name: true, phone: true } } } as const;

/** The studio's site supervisors, with who is on this project; null when the member may not see the project. */
export async function siteTeamFor(projectId: string): Promise<SiteTeamView | null> {
  const check = await memberOnProject(projectId);
  if (!check.ok) return null;
  const canAssign = (await memberOnProject(projectId, 'site.assign')).ok;
  const [all, on] = await Promise.all([
    prisma.studioMember.findMany({
      where: { studioId: check.member.studioId, role: 'SUPERVISOR', status: { in: ['ACTIVE', 'INVITED'] } },
      orderBy: { createdAt: 'asc' },
      select: SUPERVISOR_SELECT,
    }),
    prisma.studioProjectMember.findMany({ where: { homeProjectId: projectId, member: { role: 'SUPERVISOR' } }, select: { memberId: true } }),
  ]);
  const onIds = new Set(on.map((r) => r.memberId));
  const people = all
    .map((m) => ({ id: m.id, name: m.user.name?.trim() || 'Supervisor', phone4: m.user.phone ? m.user.phone.slice(-4) : null, invited: m.status === 'INVITED', onIt: onIds.has(m.id) }))
    .filter((p) => canAssign || p.onIt);
  return { projectId, people, canAssign };
}

/** Set exactly which site supervisors are on this project. The project's PM or the owner. */
export async function setSiteTeam(projectId: string, rawIds: unknown): Promise<SiteTeamResult> {
  const check = await memberOnProject(projectId, 'site.assign');
  if (!check.ok) return check;
  const wanted = Array.isArray(rawIds) ? [...new Set(rawIds.filter((s): s is string => typeof s === 'string' && s.length <= 64))].slice(0, 50) : [];
  const supervisors = await prisma.studioMember.findMany({
    where: { studioId: check.member.studioId, role: 'SUPERVISOR', status: { in: ['ACTIVE', 'INVITED'] } },
    select: { id: true },
  });
  const known = new Set(supervisors.map((s) => s.id));
  if (wanted.some((id) => !known.has(id))) return { ok: false, error: 'Pick site supervisors from your team. Add one in Settings, Team.' };
  const before = await prisma.studioProjectMember.findMany({ where: { homeProjectId: projectId, member: { role: 'SUPERVISOR' } }, select: { memberId: true } });
  const had = new Set(before.map((r) => r.memberId));
  const added = wanted.filter((id) => !had.has(id));
  const removed = [...had].filter((id) => !wanted.includes(id));
  if (added.length === 0 && removed.length === 0) return { ok: true, message: 'No change.' };
  await prisma.$transaction(async (tx) => {
    if (removed.length) await tx.studioProjectMember.deleteMany({ where: { homeProjectId: projectId, memberId: { in: removed } } });
    if (added.length) await tx.studioProjectMember.createMany({ data: added.map((memberId) => ({ homeProjectId: projectId, memberId })), skipDuplicates: true });
    await recordEvent(tx, { projectId, type: 'site.team_set', actor: { type: 'STUDIO', id: check.member.userId }, payload: { added: added.length, removed: removed.length, on: wanted.length } });
  });
  return { ok: true, message: wanted.length === 0 ? 'No site supervisor on this project now.' : `${wanted.length} site supervisor${wanted.length === 1 ? '' : 's'} on this project. They see it in site mode.` };
}
