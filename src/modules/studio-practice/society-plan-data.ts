import 'server-only';

/**
 * Reads what the weekly society plan needs (owner, 26 Dec 2026): every
 * society this member sees, its wings, where its leads stand, the plan
 * fields typed by hand, and the week's calls, moves and bookings. The rules
 * are pure, in `society-plan.ts` and `society-report.ts`; this only reads,
 * always inside the member's society fence (`SocietyAccess.where`).
 */

import { prisma } from '@/lib/prisma';
import { LIVE } from './demo-lead';
import { goodStageIds } from './society-stages';
import { classifyCall, effectiveHeat, heatFromStages } from './society-rules';
import { CALLS_PER_DAY, HAND_CATEGORIES, planSociety, planWeeks, sortPlanned, weekStart as mondayOf, type Category, type PersonWeek, type PlanSociety, type PlannedSociety } from './society-plan';
import { NO_NUMBERS, weekNumbers, weeklyReport, type WeekEvent, type WeekNumbers, type WeeklyReport } from './society-report';
import { syncLeadSocieties, syncLeadWings, syncSocietyOwners, type SocietyAccess } from './societies';

const WEEK = 7 * 86_400_000;

const nameOf = (u: { name: string | null; email: string | null; phone: string | null } | null | undefined) =>
  u?.name?.trim() || u?.email?.split('@')[0] || u?.phone || 'Someone';

export interface SocietyPlan {
  planned: PlannedSociety[];
  weeks: PersonWeek[];
  report: WeeklyReport;
  weekStart: Date;
  thisWeek: { total: WeekNumbers; bySociety: Map<string, WeekNumbers>; byPerson: Map<string, WeekNumbers> };
  lastWeek: { total: WeekNumbers; byPerson: Map<string, WeekNumbers> };
  people: Map<string, string>;
}

export async function societyPlan(access: SocietyAccess, weekStart: Date, now = new Date()): Promise<SocietyPlan> {
  const studioId = access.scope.studioId;
  await syncLeadSocieties(studioId);
  await syncLeadWings(studioId);
  await syncSocietyOwners(studioId);
  const [societies, pipeline] = await Promise.all([
    prisma.studioSociety.findMany({
      where: { AND: [access.where, { studioId }] },
      select: {
        id: true,
        name: true,
        assignedToId: true,
        assignedTo: { select: { user: { select: { name: true, email: true, phone: true } } } },
        heatOverride: true,
        heatOverrideAt: true,
        doneAt: true,
        actionNote: true,
        holdUntil: true,
        holdReason: true,
        valueFromLakh: true,
        valueToLakh: true,
        farAway: true,
        categoryOverride: true,
        categoryReason: true,
        weeklyCalls: true,
        weeklyCallsWeek: true,
        weekFirst: true,
        wings: { select: { id: true, name: true, possessionOn: true }, orderBy: { name: 'asc' } },
      },
      take: 2000,
    }),
    prisma.studioStage.findMany({ where: { studioId }, select: { id: true, name: true, kind: true, colour: true, sortOrder: true, isIntake: true, isCallStep: true } }),
  ]);
  const ids = societies.map((s) => s.id);
  const intake = new Set(pipeline.filter((s) => s.isIntake).map((s) => s.id));
  const calling = new Set(pipeline.filter((s) => s.isCallStep && s.kind === 'OPEN').map((s) => s.id));
  const good = goodStageIds(pipeline);
  const lostIds = new Set(pipeline.filter((s) => s.kind === 'LOST').map((s) => s.id));
  const bookedIds = new Set(pipeline.filter((s) => s.kind === 'WON' || s.kind === 'DONE').map((s) => s.id));

  const rows = ids.length
    ? await prisma.studioClient.groupBy({ by: ['societyId', 'stageId', 'wingId'], where: { studioId, ...LIVE, societyId: { in: ids } }, _count: { _all: true } })
    : [];
  const bySociety = new Map<string, typeof rows>();
  for (const r of rows) if (r.societyId) bySociety.set(r.societyId, [...(bySociety.get(r.societyId) ?? []), r]);

  const raw: PlanSociety[] = societies.map((s) => {
    const rs = bySociety.get(s.id) ?? [];
    const sum = (f: (r: (typeof rows)[number]) => boolean) => rs.filter(f).reduce((x, r) => x + r._count._all, 0);
    const total = sum(() => true);
    const notCalled = sum((r) => intake.has(r.stageId));
    const goodN = sum((r) => good.has(r.stageId));
    const lost = sum((r) => lostIds.has(r.stageId));
    const auto = heatFromStages({ reached: total - notCalled, good: goodN, lost });
    return {
      id: s.id,
      name: s.name,
      ownerId: s.assignedToId,
      owner: s.assignedTo ? nameOf(s.assignedTo.user) : null,
      wings: s.wings.map((w) => ({ name: w.name, possessionOn: w.possessionOn, notCalled: sum((r) => r.wingId === w.id && intake.has(r.stageId)) })),
      total,
      notCalled,
      inCalling: sum((r) => calling.has(r.stageId)),
      good: goodN,
      booked: sum((r) => bookedIds.has(r.stageId)),
      lost,
      noWing: sum((r) => !r.wingId),
      heat: effectiveHeat(auto.heat, s.heatOverride, s.heatOverrideAt, now).heat,
      done: s.doneAt !== null,
      holdUntil: s.holdUntil,
      holdReason: s.holdReason,
      actionNote: s.actionNote,
      valueFrom: s.valueFromLakh,
      valueTo: s.valueToLakh,
      farAway: s.farAway,
      categoryOverride: (HAND_CATEGORIES as readonly string[]).includes(s.categoryOverride ?? '') ? (s.categoryOverride as Category) : null,
      categoryReason: s.categoryReason,
      /* Calls set by hand count for the week they were set for only. */
      weeklyCalls: s.weeklyCallsWeek && s.weeklyCallsWeek.getTime() === mondayOf(now).getTime() ? s.weeklyCalls : null,
      weekFirst: s.weekFirst,
    };
  });
  const planned = sortPlanned(raw.map((s) => planSociety(s, now)), now);
  const members = await prisma.studioMember.findMany({ where: { studioId }, select: { id: true, callsPerDay: true, user: { select: { name: true, email: true, phone: true } } } });
  const perDayOf = new Map(members.flatMap((m) => (m.callsPerDay ? [[m.id, m.callsPerDay] as const] : [])));
  const weeks = planWeeks(planned.filter((s) => s.category !== 'DONE'), now, CALLS_PER_DAY, perDayOf);

  const [thisWeek, lastWeek] = await Promise.all([weekFor(studioId, ids, weekStart, good, lostIds), weekFor(studioId, ids, new Date(weekStart.getTime() - WEEK), good, lostIds)]);
  return {
    planned,
    weeks,
    report: weeklyReport(planned, weeks, now),
    weekStart,
    thisWeek,
    lastWeek,
    people: new Map(members.map((m) => [m.id, nameOf(m.user)])),
  };
}

/** One week's calls, moves and bookings in these societies. */
async function weekFor(studioId: string, ids: readonly string[], start: Date, good: ReadonlySet<string>, lost: ReadonlySet<string>) {
  if (ids.length === 0) return { total: { ...NO_NUMBERS }, bySociety: new Map<string, WeekNumbers>(), byPerson: new Map<string, WeekNumbers>() };
  const end = new Date(start.getTime() + WEEK);
  const [events, bookings] = await Promise.all([
    prisma.studioClientEvent.findMany({
      where: { studioId, kind: { in: ['CONTACTED', 'STAGE_CHANGED'] }, createdAt: { gte: start, lt: end }, client: { societyId: { in: [...ids] }, ...LIVE } },
      select: { kind: true, byId: true, meta: true, client: { select: { societyId: true } } },
      take: 50_000,
    }),
    prisma.studioClient.findMany({ where: { studioId, ...LIVE, societyId: { in: [...ids] }, bookedAt: { gte: start, lt: end } }, select: { societyId: true, assignedToId: true } }),
  ]);
  const ev: WeekEvent[] = events.flatMap((e): WeekEvent[] => {
    const societyId = e.client.societyId;
    if (!societyId) return [];
    const m = (e.meta ?? {}) as { fromStageId?: unknown; toStageId?: unknown };
    return e.kind === 'CONTACTED'
      ? [{ kind: 'CONTACTED' as const, societyId, byId: e.byId, reached: classifyCall(e.meta) !== null }]
      : [{ kind: 'STAGE_CHANGED' as const, societyId, byId: e.byId, fromStageId: typeof m.fromStageId === 'string' ? m.fromStageId : null, toStageId: typeof m.toStageId === 'string' ? m.toStageId : null }];
  });
  return weekNumbers(
    ev,
    bookings.flatMap((b) => (b.societyId ? [{ societyId: b.societyId, assignedToId: b.assignedToId }] : [])),
    good,
    lost,
  );
}
