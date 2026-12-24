import 'server-only';

/**
 * The Execution desk's figures (owner, 24 Dec 2026; rules in
 * execution-desk-rules.ts). For an owner, a director or a project manager:
 * the projects are the ones the Projects list shows them, and the stage,
 * late days and today's update come from that same list, so the desk never
 * disagrees with it.
 */

import { prisma } from '@/lib/prisma';
import { currentMember, type StudioMemberRef } from '@/modules/studio/access';
import { projectsVisibleTo } from '@/modules/studio/roles';
import { siteLabel } from '@/modules/studio/team-rules';
import { studioProjects } from '@/modules/studio/workspace';
import { handoverStage } from '@/modules/project/project-rules';
import { progressOf } from '@/modules/project/step-rules';
import { calendarOf, dayFromDb, istDay } from '@/modules/project/working-days';
import { crewsPastDue, type CrewPastDue } from '@/modules/studio-crews/store';
import { moneyDeskFor } from './money-desk';
import type { WaitingRow } from './money-desk-rules';
import {
  execTotals,
  handoversSoon,
  lateSteps,
  type ExecProjectInput,
  type ExecTotals,
  type HandoverRow,
  type LateStepRow,
} from './execution-desk-rules';

export interface ExecutionDesk {
  today: string;
  projects: ExecProjectInput[];
  totals: ExecTotals;
  /** Projects still "Setting the plan", the soonest handover first. */
  toCommit: { id: string; client: string; flat: string; handoverOn: string | null }[];
  lateSteps: LateStepRow[];
  handovers: HandoverRow[];
  /** Null for a member who sees no money (a project manager). */
  waiting: WaitingRow[] | null;
  crews: { pastDue: CrewPastDue[]; open: number } | null;
  glance: { preExecution: number; snags: number; openSnags: number; onHold: number };
}

const clientOf = (b: { contactName: string | null; user: { name: string | null } | null }): string => b.contactName?.trim() || b.user?.name?.trim() || 'Client';
const firstOf = (name: string | null | undefined): string | null => name?.trim().split(/\s+/)[0] || null;
const istClock = (d: Date): string => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/** Who may be given the Execution desk: an owner (directors too) or a project manager. */
export const seesExecutionDesk = (m: Pick<StudioMemberRef, 'role'>): boolean => m.role === 'OWNER' || m.role === 'PM';

export async function executionDeskFor(given?: StudioMemberRef, now = new Date()): Promise<ExecutionDesk | null> {
  const member = given ?? (await currentMember());
  if (!member || !seesExecutionDesk(member)) return null;
  const today = istDay(now);
  const [overview, rows, studio, waiting, crews, snagPhase] = await Promise.all([
    studioProjects(now),
    prisma.homeProject.findMany({
      where: { ...projectsVisibleTo(member), cancelledAt: null, phase: { in: ['PRE_EXECUTION', 'EXECUTION'] } },
      take: 300,
      select: {
        id: true,
        phase: true,
        planCommittedAt: true,
        planCommittedHandover: true,
        provisionalHandoverAt: true,
        executionPlannedAt: true,
        introduction: { select: { brief: { select: { society: true, locality: true, propertyType: true, contactName: true, user: { select: { name: true } } } } } },
        team: { where: { member: { role: 'SUPERVISOR', status: 'ACTIVE' } }, orderBy: { createdAt: 'asc' }, take: 1, select: { member: { select: { user: { select: { name: true } } } } } },
        stages: {
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            kind: true,
            name: true,
            plannedEnd: true,
            actualEnd: true,
            items: { orderBy: { sortOrder: 'asc' }, select: { id: true, label: true, weightBp: true, inScope: true, doneAt: true, plannedOn: true } },
          },
        },
      },
    }),
    prisma.studio.findUnique({ where: { id: member.studioId }, select: { workingDays: true, holidays: { select: { day: true } } } }),
    moneyDeskFor(member, now).then((d) => d?.waiting ?? null).catch(() => null),
    crewsPastDue(member, now).catch(() => null),
    prisma.homeProject.count({ where: { ...projectsVisibleTo(member), cancelledAt: null, phase: 'SNAGS' } }),
  ]);
  const cal = calendarOf(studio ?? {});
  const listed = new Map((overview?.rows ?? []).map((r) => [r.id, r]));

  const projects: ExecProjectInput[] = [];
  const toCommit: ExecutionDesk['toCommit'] = [];
  let preExecution = 0;
  for (const p of rows) {
    const brief = p.introduction.brief;
    const client = clientOf(brief);
    const flat = siteLabel(brief);
    const exec = p.stages.filter((s) => s.kind !== 'DESIGN');
    const hand = handoverStage(exec);
    const handoverOn = p.provisionalHandoverAt ? istDay(p.provisionalHandoverAt) : hand?.actualEnd ? dayFromDb(hand.actualEnd) : p.executionPlannedAt && hand?.plannedEnd ? dayFromDb(hand.plannedEnd) : null;
    if (p.phase === 'PRE_EXECUTION') {
      preExecution++;
      continue;
    }
    const row = listed.get(p.id);
    const steps = exec.flatMap((s) => s.items.map((it) => ({ ...it, stageId: s.id, stage: s.name })));
    const progress = progressOf(steps.map((it) => ({ id: it.id, stageId: it.stageId, weightBp: it.weightBp, inScope: it.inScope, done: it.doneAt !== null })));
    const committed = p.planCommittedAt !== null;
    const input: ExecProjectInput = {
      id: p.id,
      client,
      flat,
      stageNow: row?.stage?.label ?? exec.find((s) => !s.actualEnd)?.name ?? null,
      pct: progress.pct,
      handoverOn,
      committedHandover: p.planCommittedHandover ? dayFromDb(p.planCommittedHandover) : null,
      committed,
      lateDays: row ? Math.max(0, row.lateDays - row.customerLateDays) : 0,
      onHold: row?.onHold === true,
      supervisor: firstOf(p.team[0]?.member.user.name),
      postedToday: row?.postedToday ? istClock(row.postedToday) : null,
      openSteps: steps.filter((it) => it.inScope && !it.doneAt).map((it) => ({ id: it.id, label: it.label, stage: it.stage, plannedOn: it.plannedOn ? dayFromDb(it.plannedOn) : null })),
      openSnags: row?.snags.open ?? 0,
    };
    projects.push(input);
    if (!committed) toCommit.push({ id: p.id, client, flat, handoverOn });
  }
  toCommit.sort((a, b) => (a.handoverOn ?? '9999').localeCompare(b.handoverOn ?? '9999'));

  return {
    today,
    projects,
    totals: execTotals(projects, today),
    toCommit,
    lateSteps: lateSteps(projects, today, cal),
    handovers: handoversSoon(projects, today),
    waiting,
    crews,
    glance: {
      preExecution,
      snags: snagPhase,
      openSnags: projects.reduce((n, p) => n + p.openSnags, 0),
      onHold: projects.filter((p) => p.onHold).length,
    },
  };
}
