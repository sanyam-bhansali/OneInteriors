import 'server-only';

/**
 * The lookups Ask's Claude may make (rules.ts lists them). Every one:
 *
 * - **reads only**: `findMany`, `count`, `groupBy`, `aggregate`, or a SELECT;
 * - **is this studio's only**: the studio id comes from the signed-in member
 *   (`AskContext`), never from what Claude asked for; projects go through
 *   `projectsVisibleTo`, the rule every project screen uses;
 * - **never selects a customer's phone number or email**;
 * - returns small, already-counted rows, never thousands of lines (Hauspire
 *   has ~26,000 leads and ~100,000 call lines): counts are SQL `count` and
 *   `GROUP BY`.
 *
 * Where a screen already shows the number (Calling, the leads dashboard,
 * Money due) the lookup reads it through that screen's own module, so Ask and
 * the screen never disagree.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { formatINR, fromDb } from '@/lib/money';
import type { StudioMemberRef } from '@/modules/studio/access';
import { leadScopeFor } from '@/modules/studio/lead-scope';
import { projectsVisibleTo } from '@/modules/studio/roles';
import { siteLabel } from '@/modules/studio/team-rules';
import { LIVE } from '@/modules/studio-practice/demo-lead';
import { callStatsFor } from '@/modules/studio-sales/call-stats-data';
import { callRange } from '@/modules/studio-sales/call-stats';
import { myDashboard } from '@/modules/studio-sales/dashboard';
import { rangeBounds, rangeLabel, type RangeToken } from '@/modules/studio-sales/ist-range';
import { moneyDueList } from '@/modules/project/statement';
import { addDays, istDay } from '@/modules/project/working-days';
import { forecastNext, loadFlags, mayAsk, monthPace, nextMonth, pastMonths, readInt, readName, readRange } from './rules';

export interface AskContext {
  member: StudioMemberRef;
  now: Date;
}

type Input = Record<string, unknown>;
type Lookup = (ctx: AskContext, input: Input) => Promise<unknown>;

const rupees = (paise: number | bigint | null | undefined): string => formatINR(typeof paise === 'bigint' ? fromDb(paise) : (paise ?? 0));
const nameOf = (u: { name: string | null } | null | undefined, fallback = 'Someone'): string => u?.name?.trim() || fallback;
const short = (d: Date | null | undefined): string | null => (d ? istDay(d) : null);
/** A Date-only column (`@db.Date`) for an India day. */
const dateCol = (day: string): Date => new Date(`${day}T00:00:00Z`);
/** A JS instant as the UTC wall-clock our TIMESTAMP(3) columns hold (as call-stats-data.ts). */
const ts = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

function span(range: RangeToken, now: Date): { from: Date; to: Date; fromDay: string; toDay: string; label: string } {
  const b = rangeBounds(range, now);
  const to = b.lte && b.lte < now ? b.lte : now;
  return { from: b.gte, to, fromDay: istDay(b.gte), toDay: istDay(to), label: rangeLabel(range) };
}

/** The customer's name on a project's brief (never their phone or email). */
type BriefNames = { society: string | null; locality: string | null; propertyType: string | null; contactName: string | null; user: { name: string | null } | null } | null;
const BRIEF_NAMES = { select: { society: true, locality: true, propertyType: true, contactName: true, user: { select: { name: true } } } } as const;
const clientName = (b: BriefNames): string => b?.contactName?.trim() || b?.user?.name?.trim() || 'Client';

// ── calls ──────────────────────────────────────────────────────

const calls: Lookup = async ({ member, now }, input) => {
  const range = readRange(input);
  const s = span(range, now);
  /* The Calling tab's own reader (same numbers as the screen). Its presets are today / 7d / 30d; anything else as days. */
  const cr = typeof range === 'string' && ['today', '7d', '30d'].includes(range) ? callRange({ range }, now) : callRange({ from: s.fromDay, to: s.toDay }, now);
  const scope = leadScopeFor(member);
  const page = scope ? await callStatsFor(cr, scope) : null;
  if (!page) return { error: 'Calls are not available.' };
  const st = page.stats;
  const person = (p: (typeof st.people)[number]) => ({
    name: p.name,
    dials: p.dials,
    connects: p.connects,
    connectRatePct: p.connectRate,
    leadsDialled: p.dialled,
    leadsReached: p.reached,
    firstCallsToNewLeads: p.firstCalls,
    medianMinutesToFirstCall: p.medianMinutesToFirstCall,
  });
  return {
    period: `${st.range.label} (${st.range.fromDay} to ${st.range.toDay})`,
    total: person(st.total),
    people: st.people.map(person),
    newLeadsNeverCalled: st.notCalled,
    perDay: st.daily.length <= 31 ? st.daily : undefined,
    note: 'Dials are call attempts; connects are spoke / busy / not interested. Met, site visit and messaged are logged but are not dials.',
  };
};

// ── leads ──────────────────────────────────────────────────────

const leads: Lookup = async ({ member, now }, input) => {
  const range = readRange(input);
  const scope = leadScopeFor(member);
  const d = scope ? await myDashboard(range, now, scope) : null;
  if (!d) return { error: 'Leads are not available.' };
  const kpi = (k: { label: string; value: number; note?: string }) => ({ what: k.label, count: k.value, ...(k.note ? { note: k.note } : {}) });
  return {
    period: rangeLabel(range),
    rightNow: d.now.map(kpi),
    newLeads: d.fresh.map(kpi),
    inPeriod: d.range.map(kpi),
    bookingsValue: rupees(d.bookedPaise),
    conversion: { bookedPct: d.conversion.pct, booked: d.conversion.booked, added: d.conversion.added },
    lost: d.lost,
    bySource: d.sources.map((s) => ({ source: s.label, leads: s.leads, booked: s.booked, bookedPct: s.pct })),
    perSalesperson: d.people.map((p) => ({ name: p.name, ...Object.fromEntries(d.columns.map((c) => [c.label, p.cells[c.key] ?? 0])) })),
  };
};

// ── quotations ─────────────────────────────────────────────────

const quotations: Lookup = async ({ member, now }, input) => {
  const range = readRange(input);
  const s = span(range, now);
  const studioId = member.studioId;
  const inRange = { gte: s.from, lte: s.to };
  const [made, sent, finals, designClosed, people] = await Promise.all([
    prisma.studioQuote.groupBy({ by: ['stage'], where: { studioId, createdAt: inRange, importedFrom: null }, _count: { _all: true } }),
    prisma.studioQuoteRevision.groupBy({ by: ['sentById'], where: { studioId, sentAt: inRange }, _count: { _all: true }, _sum: { totalPaise: true } }),
    prisma.studioQuote.findMany({
      where: { studioId, salesFinalAt: inRange },
      take: 500,
      select: { salesFinalById: true, salesFinalRevision: { select: { totalPaise: true } } },
    }),
    prisma.homeProject.count({ where: { ...projectsVisibleTo(member), cancelledAt: null, designClosedAt: inRange } }),
    prisma.studioMember.findMany({ where: { studioId }, select: { id: true, user: { select: { name: true } } } }),
  ]);
  const who = new Map(people.map((p) => [p.id, nameOf(p.user)]));
  const finalBy = new Map<string, { count: number; paise: number }>();
  for (const f of finals) {
    const k = f.salesFinalById ? (who.get(f.salesFinalById) ?? 'Not on the team now') : 'Unknown';
    const cur = finalBy.get(k) ?? { count: 0, paise: 0 };
    finalBy.set(k, { count: cur.count + 1, paise: cur.paise + fromDb(f.salesFinalRevision?.totalPaise ?? 0n) });
  }
  const finalsPaise = finals.reduce((n, f) => n + fromDb(f.salesFinalRevision?.totalPaise ?? 0n), 0);
  return {
    period: `${s.label} (${s.fromDay} to ${s.toDay})`,
    newQuotations: { sales: made.find((m) => m.stage === 'SALES')?._count._all ?? 0, design: made.find((m) => m.stage === 'DESIGN')?._count._all ?? 0 },
    revisionsSent: {
      count: sent.reduce((n, r) => n + r._count._all, 0),
      value: rupees(sent.reduce((n, r) => n + fromDb(r._sum.totalPaise ?? 0n), 0)),
      perPerson: sent.map((r) => ({ name: r.sentById ? (who.get(r.sentById) ?? 'Not on the team now') : 'Unknown', sent: r._count._all, value: rupees(r._sum.totalPaise ?? 0n) })),
    },
    salesFinals: {
      count: finals.length,
      value: rupees(finalsPaise),
      perPerson: [...finalBy.entries()].map(([name, v]) => ({ name, count: v.count, value: rupees(v.paise) })),
    },
    designsSignedOff: designClosed,
    note: 'Value of a sent revision is its quoted total; a sales final is valued at the revision marked final.',
  };
};

// ── projects (also team_load) ──────────────────────────────────

/** Running: not cancelled (deleted), not closed. */
const NOT_CLOSED = { not: 'CLOSED' as const };

interface ProjectRow {
  id: string;
  site: string;
  client: string;
  phase: string;
  designer: string | null;
  designerId: string | null;
  stepsDonePct: number | null;
  late: { step: string; room: string; planned: string }[];
  next7Days: { step: string; room: string; planned: string }[];
  lastSiteUpdate: string | null;
  daysSinceSiteUpdate: number | null;
  onHold: boolean;
}

/** Every running project of the studio with its step counts, late and coming steps, and last site update. A handful of grouped reads. */
async function runningProjects(ctx: AskContext): Promise<ProjectRow[]> {
  const { member, now } = ctx;
  const today = istDay(now);
  const projects = await prisma.homeProject.findMany({
    where: { ...projectsVisibleTo(member), cancelledAt: null, phase: NOT_CLOSED },
    orderBy: { startOn: 'desc' },
    take: 200,
    select: {
      id: true,
      phase: true,
      designerId: true,
      designer: { select: { user: { select: { name: true } } } },
      introduction: { select: { brief: BRIEF_NAMES } },
      holds: { where: { status: 'ON' }, select: { id: true }, take: 1 },
    },
  });
  if (projects.length === 0) return [];
  const ids = projects.map((p) => p.id);
  const stages = await prisma.homeProjectStage.findMany({ where: { projectId: { in: ids } }, select: { id: true, projectId: true } });
  const projectOf = new Map(stages.map((s) => [s.id, s.projectId]));
  const stageIds = stages.map((s) => s.id);
  const [all, done, open, logs] = await Promise.all([
    prisma.homeChecklistItem.groupBy({ by: ['stageId'], where: { stageId: { in: stageIds }, inScope: true }, _count: { _all: true } }),
    prisma.homeChecklistItem.groupBy({ by: ['stageId'], where: { stageId: { in: stageIds }, inScope: true, doneAt: { not: null } }, _count: { _all: true } }),
    prisma.homeChecklistItem.findMany({
      where: { stageId: { in: stageIds }, inScope: true, doneAt: null, plannedOn: { not: null, lte: dateCol(addDays(today, 7)) } },
      orderBy: { plannedOn: 'asc' },
      take: 2000,
      select: { stageId: true, label: true, room: true, plannedOn: true },
    }),
    prisma.homeSiteLog.groupBy({ by: ['projectId'], where: { projectId: { in: ids } }, _max: { date: true } }),
  ]);
  const sumBy = (rows: { stageId: string; _count: { _all: number } }[]) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const p = projectOf.get(r.stageId);
      if (p) m.set(p, (m.get(p) ?? 0) + r._count._all);
    }
    return m;
  };
  const allBy = sumBy(all);
  const doneBy = sumBy(done);
  const lastLog = new Map(logs.map((l) => [l.projectId, l._max.date]));
  return projects.map((p) => {
    const mine = open.filter((i) => projectOf.get(i.stageId) === p.id);
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const step = (i: (typeof mine)[number]) => ({ step: i.label, room: i.room, planned: day(i.plannedOn!) });
    const total = allBy.get(p.id) ?? 0;
    const last = lastLog.get(p.id) ?? null;
    const lastDay = last ? day(last) : null;
    return {
      id: p.id,
      site: siteLabel(p.introduction.brief),
      client: clientName(p.introduction.brief),
      phase: p.phase,
      designer: p.designer ? nameOf(p.designer.user) : null,
      designerId: p.designerId,
      stepsDonePct: total ? Math.round(((doneBy.get(p.id) ?? 0) / total) * 100) : null,
      late: mine.filter((i) => day(i.plannedOn!) < today).map(step),
      next7Days: mine.filter((i) => day(i.plannedOn!) >= today).map(step),
      lastSiteUpdate: lastDay,
      daysSinceSiteUpdate: lastDay ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastDay}T00:00:00Z`)) / 86_400_000) : null,
      onHold: p.holds.length > 0,
    };
  });
}

const projects: Lookup = async (ctx, input) => {
  const rows = await runningProjects(ctx);
  const name = readName(input.name)?.toLowerCase() ?? null;
  const byPhase: Record<string, number> = {};
  for (const r of rows) byPhase[r.phase] = (byPhase[r.phase] ?? 0) + 1;
  if (name) {
    const hits = rows.filter((r) => r.site.toLowerCase().includes(name) || r.client.toLowerCase().includes(name)).slice(0, 3);
    return {
      matches: hits.map(({ id: _id, designerId: _d, late, next7Days, ...r }) => ({ ...r, late: late.slice(0, 20), lateCount: late.length, next7Days: next7Days.slice(0, 20) })),
      note: hits.length ? undefined : 'No running project matches that name.',
    };
  }
  return {
    running: rows.length,
    byPhase,
    onHold: rows.filter((r) => r.onHold).length,
    projects: rows.map((r) => ({
      site: r.site,
      client: r.client,
      phase: r.phase,
      designer: r.designer,
      stepsDonePct: r.stepsDonePct,
      lateSteps: r.late.length,
      oldestLateSince: r.late[0]?.planned ?? null,
      stepsNext7Days: r.next7Days.length,
      daysSinceSiteUpdate: r.daysSinceSiteUpdate,
      onHold: r.onHold,
    })),
    note: 'A late step: its planned date has passed and it is not ticked. Projects on hold have their dates paused.',
  };
};

// ── money ──────────────────────────────────────────────────────

const money: Lookup = async ({ member, now }, input) => {
  const range = readRange(input);
  const s = span(range, now);
  const scope = { ...projectsVisibleTo(member, 'payments'), cancelledAt: null };
  const [paid, due] = await Promise.all([
    prisma.homeProjectPayment.findMany({
      where: { project: scope, receivedOn: { gte: dateCol(s.fromDay), lte: dateCol(s.toDay) }, disputedAt: null },
      take: 1000,
      select: { id: true, amountPaise: true, projectId: true, project: { select: { introduction: { select: { brief: BRIEF_NAMES } } } } },
    }),
    moneyDueList(member),
  ]);
  /* A payment later corrected by another row is not counted (payment-ledger.ts: "replaced"). */
  const replaced = new Set(
    paid.length
      ? (await prisma.homeProjectPayment.findMany({ where: { correctsId: { in: paid.map((p) => p.id) } }, select: { correctsId: true } })).map((r) => r.correctsId)
      : [],
  );
  const counted = paid.filter((p) => !replaced.has(p.id));
  const perProject = new Map<string, { site: string; paise: number }>();
  for (const p of counted) {
    const cur = perProject.get(p.projectId) ?? { site: `${siteLabel(p.project.introduction.brief)} (${clientName(p.project.introduction.brief)})`, paise: 0 };
    perProject.set(p.projectId, { ...cur, paise: cur.paise + fromDb(p.amountPaise) });
  }
  return {
    period: `${s.label} (${s.fromDay} to ${s.toDay})`,
    received: {
      total: rupees(counted.reduce((n, p) => n + fromDb(p.amountPaise), 0)),
      payments: counted.length,
      perProject: [...perProject.values()].sort((a, b) => b.paise - a.paise).map((v) => ({ project: v.site, received: rupees(v.paise) })),
    },
    stillOwed: due
      ? {
          total: rupees(due.totals.remainingPaise),
          contractTotal: rupees(due.totals.totalPaise),
          paidSoFar: rupees(due.totals.paidPaise),
          projects: due.rows
            .filter((r) => r.remainingPaise > 0)
            .slice(0, 40)
            .map((r) => ({ project: `${r.label} (${r.customer})`, owed: rupees(r.remainingPaise), nextStage: r.nextStage, dueOnNextStage: rupees(r.nextDuePaise) })),
        }
      : 'Not available.',
  };
};

// ── team_load ──────────────────────────────────────────────────

/** Grouped counts by one id column, as a map (rows with no id are left out). */
function tally<K extends string>(rows: readonly (Record<K, string | null> & { _count: { _all: number } })[], key: K): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = r[key];
    if (k) m.set(k, (m.get(k) ?? 0) + r._count._all);
  }
  return m;
}

const team_load: Lookup = async (ctx) => {
  const { member, now } = ctx;
  const studioId = member.studioId;
  const week = { gte: now, lte: new Date(now.getTime() + 7 * 86_400_000) };
  const [team, rows, onProjects, leadsOpen, overdue, guestOf, organised, leadMeetings, leave] = await Promise.all([
    prisma.studioMember.findMany({
      where: { studioId, status: 'ACTIVE', pastOnly: false },
      orderBy: { createdAt: 'asc' },
      select: { id: true, role: true, designHead: true, director: true, user: { select: { name: true } } },
    }),
    runningProjects(ctx),
    prisma.studioProjectMember.findMany({ where: { homeProject: { ...projectsVisibleTo(member), cancelledAt: null, phase: NOT_CLOSED } }, select: { memberId: true, homeProjectId: true } }),
    prisma.studioClient.groupBy({ by: ['assignedToId'], where: { ...LIVE, studioId, assignedToId: { not: null }, stage: { kind: 'OPEN' } }, _count: { _all: true } }),
    prisma.studioClient.groupBy({ by: ['assignedToId'], where: { ...LIVE, studioId, assignedToId: { not: null }, stage: { kind: 'OPEN' }, nextActionOn: { lt: now } }, _count: { _all: true } }),
    prisma.studioMeetingGuest.groupBy({ by: ['memberId'], where: { meeting: { studioId, cancelledAt: null, startsAt: week } }, _count: { _all: true } }),
    prisma.studioMeeting.groupBy({ by: ['organiserId'], where: { studioId, cancelledAt: null, startsAt: week }, _count: { _all: true } }),
    prisma.studioClient.groupBy({ by: ['assignedToId'], where: { ...LIVE, studioId, meetingAt: week }, _count: { _all: true } }),
    prisma.studioLeave.findMany({
      where: { studioId, status: { in: ['ASKED', 'APPROVED'] }, toDay: { gte: dateCol(istDay(now)) }, fromDay: { lte: dateCol(addDays(istDay(now), 14)) } },
      select: { memberId: true, fromDay: true, toDay: true, status: true },
    }),
  ]);
  const byProject = new Map(rows.map((r) => [r.id, r]));
  const leadsBy = tally(leadsOpen, 'assignedToId');
  const overdueBy = tally(overdue, 'assignedToId');
  const guestBy = tally(guestOf, 'memberId');
  const organisedBy = tally(organised, 'organiserId');
  const leadMeetingsBy = tally(leadMeetings, 'assignedToId');
  const people = team.map((m) => {
    const projectIds = new Set(onProjects.filter((p) => p.memberId === m.id).map((p) => p.homeProjectId));
    for (const r of rows) if (r.designerId === m.id) projectIds.add(r.id);
    const mine = [...projectIds].map((id) => byProject.get(id)).filter((r): r is ProjectRow => Boolean(r));
    const lateSteps = mine.reduce((n, r) => n + r.late.length, 0);
    const leadsAssigned = leadsBy.get(m.id) ?? 0;
    const overdueFollowUps = overdueBy.get(m.id) ?? 0;
    const meetings7Days = (guestBy.get(m.id) ?? 0) + (organisedBy.get(m.id) ?? 0) + (leadMeetingsBy.get(m.id) ?? 0);
    return {
      name: nameOf(m.user),
      role: m.role === 'OWNER' && m.director ? 'DIRECTOR' : m.role === 'DESIGNER' && m.designHead ? 'DESIGN_HEAD' : m.role,
      runningProjects: mine.length,
      designProjects: mine.filter((r) => r.phase === 'DESIGN' && r.designerId === m.id).length,
      lateStepsOnTheirProjects: lateSteps,
      openLeadsAssigned: leadsAssigned,
      overdueFollowUps,
      meetingsNext7Days: meetings7Days,
      leaveNext14Days: leave.filter((l) => l.memberId === m.id).map((l) => `${l.fromDay.toISOString().slice(0, 10)} to ${l.toDay.toISOString().slice(0, 10)}${l.status === 'ASKED' ? ' (asked, not approved)' : ''}`),
      load: mine.length + lateSteps + overdueFollowUps,
    };
  });
  const flags = loadFlags(people.map((p) => ({ name: p.name, role: p.role, load: p.load })));
  return {
    people: people.map((p, i) => ({ ...p, hint: flags[i]?.flag ?? null })),
    lateProjects: rows
      .filter((r) => r.late.length > 0 && !r.onHold)
      .sort((a, b) => b.late.length - a.late.length)
      .slice(0, 15)
      .map((r) => ({ project: `${r.site} (${r.client})`, phase: r.phase, designer: r.designer, lateSteps: r.late.length, oldestLateSince: r.late[0]?.planned, nextSteps: r.next7Days.slice(0, 5).map((s) => `${s.step} (${s.room}) ${s.planned}`) })),
    note: 'load = running projects + late steps on them + overdue lead follow-ups. "overloaded" / "free" compares people of the same role only. Suggestions only; nothing here assigns work.',
  };
};

// ── calendar ───────────────────────────────────────────────────

const calendar: Lookup = async ({ member, now }, input) => {
  const days = readInt(input.days, 1, 31, 7);
  const studioId = member.studioId;
  const window = { gte: now, lte: new Date(now.getTime() + days * 86_400_000) };
  const [meetings, leadMeetings, leave] = await Promise.all([
    prisma.studioMeeting.findMany({
      where: { studioId, cancelledAt: null, startsAt: window },
      orderBy: { startsAt: 'asc' },
      take: 60,
      select: { title: true, startsAt: true, minutes: true, place: true, organiser: { select: { user: { select: { name: true } } } }, guests: { select: { answer: true, member: { select: { user: { select: { name: true } } } } } } },
    }),
    prisma.studioClient.findMany({
      where: { ...LIVE, studioId, meetingAt: window },
      orderBy: { meetingAt: 'asc' },
      take: 60,
      select: { name: true, meetingAt: true, society: true, stage: { select: { name: true } }, assignedTo: { select: { user: { select: { name: true } } } } },
    }),
    prisma.studioLeave.findMany({
      where: { studioId, status: { in: ['ASKED', 'APPROVED'] }, toDay: { gte: dateCol(istDay(now)) }, fromDay: { lte: dateCol(istDay(window.lte)) } },
      select: { fromDay: true, toDay: true, status: true, member: { select: { user: { select: { name: true } } } } },
    }),
  ]);
  const when = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return {
    nextDays: days,
    officeMeetings: meetings.map((m) => ({
      title: m.title,
      when: when(m.startsAt),
      minutes: m.minutes,
      place: m.place,
      organiser: m.organiser ? nameOf(m.organiser.user) : null,
      guests: m.guests.map((g) => `${nameOf(g.member.user)} (${g.answer.toLowerCase()})`),
    })),
    leadMeetings: leadMeetings.map((l) => ({ lead: l.name, society: l.society, when: when(l.meetingAt!), stage: l.stage.name, salesperson: l.assignedTo ? nameOf(l.assignedTo.user) : 'Nobody' })),
    leave: leave.map((l) => ({ name: nameOf(l.member.user), from: l.fromDay.toISOString().slice(0, 10), to: l.toDay.toISOString().slice(0, 10), approved: l.status === 'APPROVED' })),
  };
};

// ── find ───────────────────────────────────────────────────────

const find: Lookup = async ({ member }, input) => {
  const name = readName(input.name);
  if (!name) return { error: 'Give at least 2 letters of a name.' };
  const studioId = member.studioId;
  const like = { contains: name, mode: 'insensitive' as const };
  const [leadsFound, projectsFound] = await Promise.all([
    prisma.studioClient.findMany({
      where: { ...LIVE, studioId, OR: [{ name: like }, { society: like }] },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      select: {
        name: true,
        society: true,
        locality: true,
        config: true,
        source: true,
        createdAt: true,
        lastContactedAt: true,
        nextAction: true,
        nextActionOn: true,
        meetingAt: true,
        bookedAt: true,
        budgetPaise: true,
        lostReason: true,
        stage: { select: { name: true, kind: true } },
        assignedTo: { select: { user: { select: { name: true } } } },
        quotes: { orderBy: { updatedAt: 'desc' }, take: 3, select: { number: true, stage: true, status: true, salesFinalAt: true, revisions: { orderBy: { n: 'desc' }, take: 1, select: { n: true, totalPaise: true, sentAt: true } } } },
      },
    }),
    prisma.homeProject.findMany({
      /* AND, not a spread: the project rule's own `introduction` (the studio) must stay. */
      where: {
        AND: [projectsVisibleTo(member), { cancelledAt: null }, { introduction: { brief: { OR: [{ society: like }, { contactName: like }, { user: { name: like } }] } } }],
      },
      take: 5,
      select: { phase: true, startOn: true, designer: { select: { user: { select: { name: true } } } }, introduction: { select: { brief: BRIEF_NAMES } } },
    }),
  ]);
  return {
    leads: leadsFound.map((l) => ({
      name: l.name,
      society: l.society,
      locality: l.locality,
      home: l.config,
      source: l.source,
      stage: l.stage.name,
      lost: l.stage.kind === 'LOST' ? (l.lostReason ?? 'yes') : undefined,
      salesperson: l.assignedTo ? nameOf(l.assignedTo.user) : 'Nobody (pool)',
      added: short(l.createdAt),
      lastContacted: short(l.lastContactedAt),
      nextFollowUp: l.nextActionOn ? `${short(l.nextActionOn)}${l.nextAction ? `: ${l.nextAction}` : ''}` : null,
      meeting: short(l.meetingAt),
      booked: short(l.bookedAt),
      budget: l.budgetPaise ? rupees(l.budgetPaise) : null,
      quotations: l.quotes.map((q) => ({
        number: q.number,
        stage: q.stage,
        status: q.status,
        salesFinal: short(q.salesFinalAt),
        latest: q.revisions[0] ? `R${q.revisions[0].n} ${rupees(q.revisions[0].totalPaise)} sent ${short(q.revisions[0].sentAt)}` : 'not sent',
      })),
    })),
    projects: projectsFound.map((p) => ({ site: siteLabel(p.introduction.brief), client: clientName(p.introduction.brief), phase: p.phase, started: short(p.startOn), designer: p.designer ? nameOf(p.designer.user) : null })),
  };
};

// ── forecast ───────────────────────────────────────────────────

/* SUM over a bigint comes back from Postgres as numeric (a Prisma Decimal); COUNT is cast to int. */
type MonthRow = { month: string; n: number; paise?: unknown };

const forecast: Lookup = async ({ member, now }, input) => {
  const months = readInt(input.months, 3, 12, 6);
  const studioId = member.studioId;
  const today = istDay(now);
  const thisMonth = today.slice(0, 7);
  const keys = pastMonths(thisMonth, months);
  const start = new Date(Date.parse(`${keys[0]}-01T00:00:00Z`) - 330 * 60_000);
  const from = ts(start);
  const ist = (col: string) => Prisma.raw(`to_char(${col} + interval '330 minutes', 'YYYY-MM')`);
  /* Projects of this studio (introductions.studioId), for money. */
  const [added, called, sent, finals, booked, received, meetingsNext, finalsWaiting] = await Promise.all([
    prisma.$queryRaw<MonthRow[]>(Prisma.sql`
      SELECT ${ist('c."createdAt"')} AS month, COUNT(*)::int AS n FROM studio_clients c
      WHERE c."studioId" = ${studioId} AND c."isDemo" = false AND c."deletedAt" IS NULL AND c."createdAt" >= ${from} GROUP BY 1`),
    prisma.$queryRaw<MonthRow[]>(Prisma.sql`
      SELECT ${ist('e."createdAt"')} AS month, COUNT(*)::int AS n FROM studio_client_events e
      JOIN studio_clients c ON c.id = e."clientId" AND c."isDemo" = false
      WHERE e."studioId" = ${studioId} AND e.kind = 'CONTACTED' AND e."createdAt" >= ${from} GROUP BY 1`),
    prisma.$queryRaw<MonthRow[]>(Prisma.sql`
      SELECT ${ist('r."sentAt"')} AS month, COUNT(*)::int AS n, SUM(r."totalPaise") AS paise FROM studio_quote_revisions r
      WHERE r."studioId" = ${studioId} AND r."sentAt" >= ${from} GROUP BY 1`),
    prisma.$queryRaw<MonthRow[]>(Prisma.sql`
      SELECT ${ist('q."salesFinalAt"')} AS month, COUNT(*)::int AS n, SUM(r."totalPaise") AS paise FROM studio_quotes q
      LEFT JOIN studio_quote_revisions r ON r.id = q."salesFinalRevisionId"
      WHERE q."studioId" = ${studioId} AND q."salesFinalAt" >= ${from} GROUP BY 1`),
    prisma.$queryRaw<MonthRow[]>(Prisma.sql`
      SELECT ${ist('c."bookedAt"')} AS month, COUNT(DISTINCT c.id)::int AS n, SUM(r."totalPaise") AS paise FROM studio_clients c
      LEFT JOIN studio_quotes q ON q."clientId" = c.id AND q."studioId" = ${studioId} AND q."salesFinalRevisionId" IS NOT NULL
      LEFT JOIN studio_quote_revisions r ON r.id = q."salesFinalRevisionId"
      WHERE c."studioId" = ${studioId} AND c."isDemo" = false AND c."deletedAt" IS NULL AND c."bookedAt" >= ${from} GROUP BY 1`),
    prisma.$queryRaw<MonthRow[]>(Prisma.sql`
      SELECT to_char(p."receivedOn", 'YYYY-MM') AS month, COUNT(*)::int AS n, SUM(p."amountPaise") AS paise FROM home_project_payments p
      JOIN home_projects h ON h.id = p."projectId" AND h."cancelledAt" IS NULL
      JOIN introductions i ON i.id = h."introductionId" AND i."studioId" = ${studioId}
      WHERE p."receivedOn" >= ${`${keys[0]}-01`}::date AND p."disputedAt" IS NULL
        AND NOT EXISTS (SELECT 1 FROM home_project_payments x WHERE x."correctsId" = p.id)
      GROUP BY 1`),
    prisma.studioClient.count({
      where: { ...LIVE, studioId, meetingAt: { gte: new Date(Date.parse(`${nextMonth(thisMonth)}-01T00:00:00Z`) - 330 * 60_000), lt: new Date(Date.parse(`${nextMonth(nextMonth(thisMonth))}-01T00:00:00Z`) - 330 * 60_000) } },
    }),
    prisma.studioQuote.findMany({
      where: { studioId, salesFinalAt: { not: null }, client: { is: { ...LIVE, bookedAt: null, stage: { kind: { not: 'LOST' } } } } },
      take: 300,
      select: { salesFinalRevision: { select: { totalPaise: true } } },
    }),
  ]);

  const [ty, tm] = thisMonth.split('-').map(Number) as [number, number];
  const daysInMonth = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  const daysGone = Number(today.slice(8, 10));
  const toNum = (v: unknown): number => (typeof v === 'bigint' ? fromDb(v) : Number(v ?? 0) || 0);
  const measure = (rows: MonthRow[], value: 'n' | 'paise', money: boolean) => {
    const get = (k: string) => toNum(rows.find((r) => r.month === k)?.[value]);
    const series = keys.map(get);
    const f = forecastNext(series);
    const fmt = (n: number) => (money ? rupees(Math.round(n)) : n);
    const soFar = get(thisMonth);
    const pace = monthPace(soFar, daysGone, daysInMonth);
    return {
      byMonth: Object.fromEntries(keys.map((k, i) => [k, fmt(series[i]!)])),
      thisMonthSoFar: fmt(soFar),
      thisMonthAtCurrentPace: pace === null ? null : fmt(pace),
      nextMonthEstimate: fmt(f.estimate),
      nextMonthRange: `${fmt(f.low)} to ${fmt(f.high)}`,
      trend: f.trend,
      method: f.basis,
    };
  };
  return {
    months: keys,
    thisMonth: `${thisMonth} (day ${daysGone} of ${daysInMonth})`,
    nextMonth: nextMonth(thisMonth),
    leadsAdded: measure(added, 'n', false),
    callLinesLogged: measure(called, 'n', false),
    quotationRevisionsSent: measure(sent, 'n', false),
    salesFinals: measure(finals, 'n', false),
    salesFinalsValue: measure(finals, 'paise', true),
    bookings: measure(booked, 'n', false),
    bookingsValue: measure(booked, 'paise', true),
    moneyReceived: measure(received, 'paise', true),
    knownPipeline: {
      leadMeetingsBookedNextMonth: meetingsNext,
      salesFinalsNotYetBooked: finalsWaiting.length,
      salesFinalsNotYetBookedValue: rupees(finalsWaiting.reduce((n, q) => n + fromDb(q.salesFinalRevision?.totalPaise ?? 0n), 0)),
    },
    note: 'Estimates from past months only; not a promise. Call lines include every logged call outcome.',
  };
};

// ── The door ───────────────────────────────────────────────────

const LOOKUPS: Record<string, Lookup> = { calls, leads, quotations, projects, money, team_load, calendar, find, forecast };

/**
 * Run one lookup for this member. Refuses anyone `mayAsk` refuses, and any
 * name not in the list, before touching the database. Never throws: a failed
 * read comes back as `{ error }` for Claude to say so.
 */
export async function runLookup(ctx: AskContext, name: string, input: unknown): Promise<unknown> {
  if (!mayAsk(ctx.member)) return { error: 'Not allowed.' };
  const lookup = Object.hasOwn(LOOKUPS, name) ? LOOKUPS[name] : undefined;
  if (!lookup) return { error: `No lookup called ${name}.` };
  const args = input && typeof input === 'object' && !Array.isArray(input) ? (input as Input) : {};
  try {
    return await lookup(ctx, args);
  } catch (error) {
    console.error(`[ask] lookup ${name} failed`, error instanceof Error ? `${error.name}: ${error.message}` : error);
    return { error: 'That lookup failed. Say the number could not be read just now.' };
  }
}
