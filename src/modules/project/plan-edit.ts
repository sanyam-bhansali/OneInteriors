import 'server-only';

/**
 * The studio editing a customer's plan from the office (studio workspace
 * Phase 3 and the step tracker, docs/studio-workspace/STEP-TRACKER.md):
 * move a date with a reason, untick a step, edit the steps, mark a stage
 * done or reopen it, rename a stage — and the Plan tab's read. Rules in
 * project-rules.ts and step-rules.ts; the customer reads the result through
 * the projection (portal/tracker-view.ts), so there is no separate "tell the
 * customer" step.
 *
 * Ticking a step is NOT here: a tick needs a photo and a sentence, so it is
 * a site post (site-log.ts `postSiteLog`) — from site mode, or from the
 * office's "Tick with a photo", which posts into today's site log the same
 * way.
 *
 * Access (studio/roles.ts, checked here through `memberOnProject` on every
 * call, not only in the UI):
 * - change a date or the steps (move a date, a step or the handover; rename /
 *   add / remove / re-weight a step, mark it in or out of scope): the owner
 *   only (owner, 17 Dec 2026; `ownerOn`).
 * - rename a stage, star or untick a step: `plan.edit` — the owner, or the
 *   PM on the project. Never a supervisor.
 * - say why a step was ticked late: `checklist.tick`.
 * - mark a stage done / reopen it: `checklist.tick` — the owner, the PM or
 *   the supervisor on the project.
 * - read the plan: `project.read`.
 *
 * Every write is one transaction with its `HomeProjectEvent`. Date changes
 * are append-only (`HomeProjectDateChange`, tests/append-only.test.ts): the
 * stage's column holds today's date, the rows hold its history. Steps are
 * not append-only (they are the plan), but a ticked step is never removed,
 * and its photo stays in the site log when it is unticked.
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { memberOnProject } from '@/modules/studio/access';
import { PLAN_KINDS, type PlanKind } from '@/modules/portal/tracker';
import { movesOf, type CustomerMove } from '@/modules/portal/tracker-view';
import { recordEvent, type ProjectActor } from './events';
import type { ClosureDue } from './closure-due';
import { closureDueFor } from './statement';
import { isProjectClosureStep } from './step-template';
import {
  canMarkStageDone,
  currentStatus,
  dayWords,
  designMoveInstants,
  gateWords,
  handoverStage,
  isDelayReason,
  overallDelay,
  planMove,
  stageStatuses,
  type DateField,
  type DelayReason,
  type DoneGate,
  type OverallDelay,
  type RuleChange,
  type RuleStage,
  type StageKind,
  type StageStatus,
} from './project-rules';
import { findReason, readReasons, storedReason, type ReasonSide, type StudioReason } from './delay-reasons';
import { checkStepDay, pushFromStep, shiftAfter, spreadHandover, stepGap, STEP_DAYS_MAX, stretchStage, weightForDays, type DatesPlan, type PlanStepDay } from './plan-dates';
import { bpToPct, checkGroup, checkLabel, checkRemove, checkScope, checkWeight, progressOf } from './step-rules';
import { countedSteps, photosByStage, settleStageAfterTicks, shiftStepsWithStage, writeDone } from './stage-settle';
import { calendarOf, dayFromDb, dayToDb, EVERY_DAY, istDay, shiftWorkingDays, workingDaysBetween } from './working-days';

/** The project's studio calendar (owner, 13 Nov 2026: Monday off): a moved end moves later stages by working days. */
async function studioCalendarOf(projectId: string) {
  const p = await prisma.homeProject.findUnique({ where: { id: projectId }, select: { introduction: { select: { studio: { select: { workingDays: true, holidays: { select: { day: true } } } } } } } });
  const studio = p?.introduction?.studio;
  // Unreadable: every day counts, as before Monday off.
  return studio ? calendarOf({ workingDays: studio.workingDays, holidays: studio.holidays }) : EVERY_DAY;
}

export { settleStageAfterTicks } from './stage-settle';

export type PlanEditResult = { ok: true; message: string } | { ok: false; error: string };

export const NOTE_MAX = 500;
export const STAGE_NAME_MAX = 40;
/** Steps one stage may hold: the template's largest stage has 22. */
export const STEPS_PER_STAGE_MAX = 60;

const isKind = (k: string): k is PlanKind => (PLAN_KINDS as readonly string[]).includes(k);
const day = (d: Date) => istDay(d);
const later = (a: string, b: string) => (a > b ? a : b);
const GONE = 'That step is not on this plan any more. Reload the page.';

// ── Move a date ───────────────────────────────────────────────

/** Dates and steps are the owner's to change (owner, 17 Dec 2026: "only owners"). */
export const OWNER_ONLY = 'Only the studio owner changes the dates and steps of a plan. Ask them to make this change.';
async function ownerOn(projectId: string) {
  const check = await memberOnProject(projectId, 'plan.edit');
  if (!check.ok) return check;
  return check.member.role === 'OWNER' ? check : { ok: false as const, error: OWNER_ONLY };
}

/** The studio's delay reasons for this project (Settings, Delay reasons). */
async function reasonsFor(projectId: string): Promise<StudioReason[]> {
  const p = await prisma.homeProject.findUnique({ where: { id: projectId }, select: { introduction: { select: { studio: { select: { delayReasons: true } } } } } });
  return readReasons(p?.introduction?.studio?.delayReasons ?? null);
}

export interface MoveDateInput {
  projectId: string;
  stageId: string;
  field: 'PLANNED_START' | 'PLANNED_END';
  /** The new day, 'YYYY-MM-DD'. */
  to: string;
  reason: unknown;
  /** A late decision of the customer's: makes it customer delay. */
  decisionId?: string | null;
  /** The PM's own words. Only the team sees them. */
  note?: string | null;
  /** Move the later stages by the same number of days. */
  shiftLater?: boolean;
}

/** Moving an execution or handover date during design (owner, 21 Nov 2026). */
export const EXECUTION_UNDATED = 'Execution and the handover are dated when the project exits design. Until then only the design’s dates can be moved.';

const toRule = (s: { id: string; kind: string; name: string; plannedStart: Date; plannedEnd: Date; actualEnd: Date | null }): RuleStage => ({
  id: s.id,
  kind: s.kind as StageKind,
  name: s.name,
  plannedStart: day(s.plannedStart),
  plannedEnd: day(s.plannedEnd),
  actualEnd: s.actualEnd ? day(s.actualEnd) : null,
});

/**
 * Moves a plan date. One transaction: each stage's new dates and its steps'
 * planned days (moved by the same number of days, step-rules.ts
 * `shiftStepDay`), one `HomeProjectDateChange` per date that moved (all
 * with the same `at`, so the customer sees them as one move), and one
 * `date.moved` event. A reason is required; a decision makes it the
 * customer's delay.
 */
export async function moveDate(input: MoveDateInput, now = new Date()): Promise<PlanEditResult> {
  const check = await ownerOn(input.projectId);
  if (!check.ok) return check;
  const note = (input.note ?? '').replace(/\r\n/g, '\n').trim();
  if (note.length > NOTE_MAX) return { ok: false, error: `Keep the note under ${NOTE_MAX} characters.` };
  if (input.field !== 'PLANNED_START' && input.field !== 'PLANNED_END') return { ok: false, error: 'Pick which date is moving.' };
  /* An execution stage (owner, 24 Dec 2026): its start stays and its end moves, with its days shared again by weight. */
  const kind = await prisma.homeProjectStage.findFirst({ where: { id: input.stageId, projectId: input.projectId }, select: { kind: true } });
  if (kind && kind.kind !== 'DESIGN') return moveStageEnd(input, check.member.userId, note, now);
  const decisionId = input.decisionId || null;
  /* One of the studio's reasons (delay-reasons.ts), or a late decision of the customer's. */
  const picked = decisionId || isDelayReason(input.reason) ? null : findReason(await reasonsFor(input.projectId), input.reason);
  const given = picked ? storedReason(picked) : input.reason;
  if (!isDelayReason(given)) return { ok: false, error: 'Pick why the date is moving. It decides whose delay it is.' };
  let reason = given;

  const rows = await prisma.homeProjectStage.findMany({
    where: { projectId: input.projectId },
    orderBy: { sortOrder: 'asc' },
    select: { id: true, kind: true, name: true, plannedStart: true, plannedEnd: true, actualEnd: true },
  });
  if (rows.length === 0) return { ok: false, error: 'This project has no plan built from its quote yet.' };
  /* Owner, 21 Nov 2026: execution and the handover have no dates until the project exits design. */
  const moving = rows.find((r) => r.id === input.stageId);
  if (moving && moving.kind !== 'DESIGN') {
    const p = await prisma.homeProject.findUnique({ where: { id: input.projectId }, select: { executionPlannedAt: true } });
    if (p && p.executionPlannedAt === null) return { ok: false, error: EXECUTION_UNDATED };
  }
  if (decisionId) {
    const d = await prisma.homeDecision.findFirst({ where: { id: decisionId, projectId: input.projectId }, select: { id: true } });
    if (!d) return { ok: false, error: 'That decision is not on this project.' };
    reason = 'CUSTOMER_CHANGE'; // a late decision is the customer's delay, whatever was picked
  }
  const stages = rows.map(toRule);
  const planned = planMove(stages, { stageId: input.stageId, field: input.field, to: input.to, reason, shiftLater: input.shiftLater === true }, await studioCalendarOf(input.projectId));
  if (!planned.ok) return planned;
  const { plan } = planned;
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  const before = new Map(stages.map((s) => [s.id, { start: s.plannedStart, end: s.plannedEnd }]));

  await prisma.$transaction(async (tx) => {
    for (const s of plan.stages) {
      await tx.homeProjectStage.update({
        where: { id: s.stageId },
        data: { plannedStart: dayToDb(s.plannedStart), plannedEnd: dayToDb(s.plannedEnd) },
      });
      // Its steps' planned days move with it.
      await shiftStepsWithStage(tx, s.stageId, before.get(s.stageId)!, { start: s.plannedStart, end: s.plannedEnd });
    }
    let leadId: string | null = null;
    for (const [i, r] of plan.rows.entries()) {
      const row = await tx.homeProjectDateChange.create({
        data: {
          projectId: input.projectId,
          stageId: r.stageId,
          field: r.field,
          fromDate: dayToDb(r.from),
          toDate: dayToDb(r.to),
          reason,
          reasonLabel: picked?.label ?? null,
          decisionId,
          // The PM's words go on the move itself, never on the rows that followed it.
          note: i === 0 && note ? note : null,
          byId: check.member.userId,
          at: now,
        },
        select: { id: true },
      });
      leadId ??= row.id;
    }
    await recordEvent(tx, {
      projectId: input.projectId,
      type: 'date.moved',
      actor,
      refId: leadId,
      payload: { stageId: input.stageId, field: plan.rows[0]!.field, days: plan.days, rows: plan.rows.length, reason, customer: reason === 'CUSTOMER_CHANGE' || decisionId !== null },
      at: now,
    });
  });

  const moved = stages.find((s) => s.id === input.stageId)!;
  const later = plan.stages.length - 1;
  return {
    ok: true,
    message: `${moved.name} moved${later > 0 ? `, with ${later} later stage${later === 1 ? '' : 's'}` : ''}. Its steps moved with it. The customer's app shows the new date and the reason now.`,
  };
}

/**
 * An execution stage's end on a new day (owner, 24 Dec 2026, plan-dates.ts
 * `stretchStage`): its start stays, its open steps share its days again by
 * weight, and everything after it moves by the same working days. Only while
 * the plan is being set; a reason is optional then.
 */
async function moveStageEnd(input: MoveDateInput, byId: string, note: string, now: Date): Promise<PlanEditResult> {
  const p = await datedPlan(input.projectId, now);
  if (!p.dated) return { ok: false, error: EXECUTION_UNDATED };
  if (p.committed) return { ok: false, error: COMMITTED_ONLY_DELAY };
  if (input.field !== 'PLANNED_END') return { ok: false, error: 'A stage keeps its start. Move its end, or the end of the stage before it.' };
  const r = stretchStage(p.stages, p.steps, input.stageId, input.to, p.today, p.cal);
  if (!r.ok) return r;
  const picked = findReason(await reasonsFor(input.projectId), input.reason);
  const why: Why = picked ? { reason: storedReason(picked), label: picked.label, note: note || null } : { ...PLANNING, note: note || null };
  const actor: ProjectActor = { type: 'STUDIO', id: byId };
  await prisma.$transaction((tx) => writeDates(tx, input.projectId, r.plan, why, byId, actor, now));
  const name = p.stages.find((s) => s.id === input.stageId)?.name ?? 'The stage';
  const later = r.plan.stages.length - 1;
  return {
    ok: true,
    message: `${name} now ends ${dayWords(input.to)}, ${workDays(r.days)} ${r.days > 0 ? 'more' : 'less'}. Its start stays and its steps shared the days by weight${later > 0 ? `; ${later} later stage${later === 1 ? '' : 's'} moved ${workDays(r.days)}` : ''}.${handoverWords(r.plan)}`,
  };
}

// ── Stages done ───────────────────────────────────────────────

/**
 * Marks a stage done by hand (a stage with no step in scope, or every one
 * ticked) or reopens it. Done needs a site photo from the stage.
 */
export async function markStageDone(projectId: string, stageId: string, done: boolean, now = new Date()): Promise<PlanEditResult> {
  const check = await memberOnProject(projectId, 'checklist.tick');
  if (!check.ok) return check;
  const stage = await prisma.homeProjectStage.findFirst({
    where: { id: stageId, projectId },
    select: { id: true, kind: true, name: true, actualEnd: true, items: { select: { doneAt: true, inScope: true, donePhotoId: true, doneSource: true } } },
  });
  if (!stage) return { ok: false, error: 'That stage is not on this plan any more. Reload the page.' };
  if ((stage.actualEnd !== null) === done) return { ok: true, message: done ? 'Already done.' : 'Already open.' };
  if (done) {
    const photos = (await photosByStage(prisma, projectId, [stage])).get(stage.id) ?? 0;
    const gate = canMarkStageDone({ items: countedSteps(stage.items).map((i) => ({ done: i.doneAt !== null })), photos });
    if (!gate.ok) return { ok: false, error: gateWords(gate) };
  }
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => writeDone(tx, projectId, stage, done, actor, now));
  return { ok: true, message: done ? `${stage.name} is done. The customer sees it ticked off.` : `${stage.name} is open again.` };
}

/** Renames a stage. The studio owns names; we own the kind, so nothing that reads the plan changes. */
export async function renameStage(projectId: string, stageId: string, name: string): Promise<PlanEditResult> {
  const check = await memberOnProject(projectId, 'plan.edit');
  if (!check.ok) return check;
  const clean = name.replace(/\s+/g, ' ').trim();
  if (clean.length < 2) return { ok: false, error: 'Give the stage a name.' };
  if (clean.length > STAGE_NAME_MAX) return { ok: false, error: `Keep it under ${STAGE_NAME_MAX} characters.` };
  const stage = await prisma.homeProjectStage.findFirst({ where: { id: stageId, projectId }, select: { id: true, name: true } });
  if (!stage) return { ok: false, error: 'That stage is not on this plan any more. Reload the page.' };
  if (stage.name === clean) return { ok: true, message: 'No change.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeProjectStage.update({ where: { id: stage.id }, data: { name: clean } });
    await recordEvent(tx, { projectId, type: 'stage.renamed', actor, refId: stage.id });
  });
  return { ok: true, message: `Renamed to ${clean}. The customer sees the new name.` };
}

// ── Dates that follow from a change (plan-dates.ts) ───────────

/** The plan as the date rules read it: its stages, every step in plan order, the calendar, and whether execution is dated. */
async function datedPlan(projectId: string, now: Date, db: Tx = prisma) {
  const [p, cal] = await Promise.all([
    db.homeProject.findUnique({
      where: { id: projectId },
      select: {
        executionPlannedAt: true,
        planCommittedAt: true,
        stages: {
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            kind: true,
            name: true,
            plannedStart: true,
            plannedEnd: true,
            actualEnd: true,
            items: { orderBy: { sortOrder: 'asc' }, select: { id: true, room: true, label: true, inScope: true, doneAt: true, plannedOn: true, sortOrder: true, weightBp: true } },
          },
        },
      },
    }),
    studioCalendarOf(projectId),
  ]);
  const rows = p?.stages ?? [];
  const stages = rows.map(toRule);
  const steps: PlanStepDay[] = rows.flatMap((s) =>
    s.items.map((i) => ({ id: i.id, stageId: s.id, done: i.doneAt !== null, inScope: i.inScope, day: i.plannedOn ? dayFromDb(i.plannedOn) : null, weightBp: i.weightBp })),
  );
  return { rows, stages, steps, cal, today: istDay(now), dated: p?.executionPlannedAt != null, committed: p?.planCommittedAt != null };
}

type Tx = Prisma.TransactionClient;
interface Why {
  reason: DelayReason;
  label: string | null;
  note: string | null;
  /** The client's own change (a paid scope, a hold): kept for the customer even before commit. */
  always?: boolean;
  /** Extra fields for the `date.moved` event (the change order or hold it came from). */
  ref?: Record<string, string>;
}
const TAKEN_OUT: Why = { reason: 'OTHER', label: 'Work taken out of the plan', note: null };
const PUT_BACK: Why = { reason: 'OTHER', label: 'Work put back in the plan', note: null };
const AHEAD: Why = { reason: 'OTHER', label: 'Work ahead of plan', note: null };
/* A move while the plan is still being set, with no reason given: writeDates keeps no row for it. */
const PLANNING: Why = { reason: 'OTHER', label: 'Plan being set', note: null };

/** Once committed (owner, 24 Dec 2026), the plan changes only by a step's delay. */
export const COMMITTED_ONLY_DELAY = 'This plan is committed. Now only a step can be delayed, with its reason: edit the step that is running late.';

/** Writes new dates: the stages and steps, one append-only row per stage date, and one `date.moved` event. */
async function writeDates(tx: Tx, projectId: string, plan: DatesPlan, why: Why, byId: string, actor: ProjectActor, now: Date): Promise<void> {
  for (const s of plan.stages)
    await tx.homeProjectStage.update({ where: { id: s.stageId }, data: { plannedStart: dayToDb(s.plannedStart), plannedEnd: dayToDb(s.plannedEnd) } });
  for (const st of plan.steps) await tx.homeChecklistItem.update({ where: { id: st.id }, data: { plannedOn: dayToDb(st.day) } });
  /* First-time planning (owner, 24 Dec 2026): until the plan is committed a move is the plan being set, not a delay. No row, nothing for the customer. */
  const p = await tx.homeProject.findUnique({ where: { id: projectId }, select: { planCommittedAt: true } });
  if (!p?.planCommittedAt && !why.always) return;
  let leadId: string | null = null;
  for (const [i, r] of plan.rows.entries()) {
    const row = await tx.homeProjectDateChange.create({
      data: {
        projectId,
        stageId: r.stageId,
        field: r.field,
        fromDate: dayToDb(r.from),
        toDate: dayToDb(r.to),
        reason: why.reason,
        reasonLabel: why.label,
        decisionId: null,
        note: i === 0 ? why.note : null,
        byId,
        at: now,
      },
      select: { id: true },
    });
    leadId ??= row.id;
  }
  const lead = plan.rows[0];
  if (lead)
    await recordEvent(tx, {
      projectId,
      type: 'date.moved',
      actor,
      refId: leadId,
      payload: { stageId: lead.stageId, field: lead.field, days: plan.handoverDays, rows: plan.rows.length, reason: why.reason, customer: why.reason === 'CUSTOMER_CHANGE', ...why.ref },
      at: now,
    });
}

const workDays = (n: number) => `${Math.abs(n)} working day${Math.abs(n) === 1 ? '' : 's'}`;

/** " Handover moves from 3 Jan to 8 Jan." or nothing when it did not move. */
function handoverWords(p: DatesPlan | null): string {
  const h = p?.rows.find((r) => r.field === 'HANDOVER');
  return h ? ` Handover moves from ${dayWords(h.from)} to ${dayWords(h.to)}.` : '';
}

function noteOf(raw: unknown): { ok: true; note: string | null } | { ok: false; error: string } {
  const note = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n').trim() : '';
  return note.length > NOTE_MAX ? { ok: false, error: `Keep the note under ${NOTE_MAX} characters.` } : { ok: true, note: note || null };
}

/** The dates once a step is taken out (-1) or put back (1): the working days it takes come off, or back on, what follows it. Null when nothing moves. */
async function datesWithout(projectId: string, stepId: string, sign: 1 | -1, now: Date): Promise<DatesPlan | null> {
  const p = await datedPlan(projectId, now);
  const i = p.steps.findIndex((s) => s.id === stepId);
  const st = p.steps[i];
  if (!p.dated || !st || p.stages.find((s) => s.id === st.stageId)?.kind === 'DESIGN') return null;
  const plan = shiftAfter(p.stages, p.steps, st.stageId, i, sign * stepGap(p.stages, p.steps, stepId, p.cal), p.today, p.cal);
  return plan.rows.length || plan.steps.length ? plan : null;
}

/** A new handover date, with every open step and stage ahead spread to end on it (owner, 17 Dec 2026). */
export async function moveHandover(projectId: string, input: { to: string; reason: unknown; note?: unknown }, now = new Date()): Promise<PlanEditResult> {
  const check = await ownerOn(projectId);
  if (!check.ok) return check;
  const note = noteOf(input.note);
  if (!note.ok) return note;
  const reason = findReason(await reasonsFor(projectId), input.reason);
  const p = await datedPlan(projectId, now);
  if (!p.dated) return { ok: false, error: EXECUTION_UNDATED };
  /* After commit (owner, 24 Dec 2026) a manual handover move always says why: Hauspire's side or the client's. */
  if (p.committed && !reason) return { ok: false, error: 'This plan is committed: pick why the handover moves, Hauspire’s side or the client’s.' };
  const r = spreadHandover(p.stages, p.steps, input.to, p.today, p.cal);
  if (!r.ok) return r;
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction((tx) => writeDates(tx, projectId, r.plan, reason ? { reason: storedReason(reason), label: reason.label, note: note.note } : { ...PLANNING, note: note.note }, check.member.userId, actor, now));
  const n = r.plan.steps.length;
  return {
    ok: true,
    message: `${handoverWords(r.plan).trim()} Execution keeps its start; ${n} open step${n === 1 ? '' : 's'} shared the days again by weight.${p.committed ? " The customer's app shows the new date now." : ''}`,
  };
}

/**
 * The client's change moves the handover (owner, 24 Dec 2026): a paid
 * additional scope's days, or the days a project was on hold for the client.
 * The handover moves later by those working days; execution keeps its start
 * and every open step shares the days again by its weight. Never a slide of
 * the whole plan. Null when execution is not dated yet or has no open
 * handover: the caller moves the plan its old way.
 */
export async function extendHandoverForClient(
  tx: Tx,
  input: { projectId: string; days: number; note: string; byId: string; actor: ProjectActor; now: Date; ref: Record<string, string> },
): Promise<number | null> {
  if (input.days <= 0) return 0;
  const p = await datedPlan(input.projectId, input.now, tx);
  const hand = handoverStage(p.stages);
  if (!p.dated || !hand || hand.kind === 'DESIGN' || hand.actualEnd !== null) return null;
  // From the planned handover, or from today when that day has gone by.
  const base = hand.plannedEnd > p.today ? hand.plannedEnd : p.today;
  const r = spreadHandover(p.stages, p.steps, shiftWorkingDays(base, input.days, p.cal), p.today, p.cal);
  if (!r.ok) return null;
  await writeDates(tx, input.projectId, r.plan, { reason: 'CUSTOMER_CHANGE', label: null, note: input.note, always: true, ref: input.ref }, input.byId, input.actor, input.now);
  return input.days;
}

/**
 * One open execution step on a new day (owner, 17 and 18 Dec 2026). Later
 * pushes every step after it, the stage's end and the handover by the same
 * working days, with a reason (whose delay) and a note for the team. Earlier
 * pulls them back the same way (18 Dec 2026), with only an optional note:
 * work ahead of plan is nobody's delay.
 */
export async function moveStepDay(projectId: string, stepId: string, to: string, input: { reason?: unknown; note?: unknown } = {}, now = new Date()): Promise<PlanEditResult> {
  const check = await ownerOn(projectId);
  if (!check.ok) return check;
  const note = noteOf(input.note);
  if (!note.ok) return note;
  const p = await datedPlan(projectId, now);
  const stage = p.rows.find((s) => s.items.some((i) => i.id === stepId));
  const step = stage?.items.find((i) => i.id === stepId);
  if (!stage || !step) return { ok: false, error: GONE };
  if (stage.kind === 'DESIGN') return { ok: false, error: 'Move a design step on the Design tab.' };
  if (!p.dated) return { ok: false, error: EXECUTION_UNDATED };
  if (step.doneAt) return { ok: false, error: 'This step is ticked, so its day stays.' };
  const from = step.plannedOn ? dayFromDb(step.plannedOn) : null;
  const ok = checkStepDay(toRule(stage), from, to);
  if (!ok.ok) return ok;
  if (from === to) return { ok: true, message: 'No change.' };
  const push = pushFromStep(p.stages, p.steps, stepId, to, p.today, p.cal);
  const later = !!push && push.days > 0;
  const reason = later ? findReason(await reasonsFor(projectId), input.reason) : null;
  /* While the plan is being set a reason is optional (owner, 24 Dec 2026); after commit a delay always says why. */
  if (later && !reason && p.committed) return { ok: false, error: 'Pick why this step is delayed: Hauspire’s side or the client’s. The client sees their side’s reason; ours stays with the team.' };
  const why: Why | null = !push ? null : reason ? { reason: storedReason(reason), label: reason.label, note: note.note } : { ...(later ? PLANNING : AHEAD), note: note.note };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await recordEvent(tx, { projectId, type: 'step.moved', actor, refId: stepId, payload: { from, to, ...(push ? { days: push.days } : {}), ...(reason ? { reason: reason.id } : {}) }, at: now });
    if (push && why) await writeDates(tx, projectId, push.plan, why, check.member.userId, actor, now);
    else await tx.homeChecklistItem.update({ where: { id: stepId }, data: { plannedOn: dayToDb(to) } });
  });
  if (!push) return { ok: true, message: `“${step.label}” is now planned for ${dayWords(to)}.` };
  const n = push.plan.steps.length - 1;
  return { ok: true, message: `“${step.label}” is now planned for ${dayWords(to)}, ${workDays(push.days)} ${push.days > 0 ? 'later' : 'earlier'}. ${n} step${n === 1 ? '' : 's'} after it moved too.${handoverWords(push.plan)}` };
}

/**
 * Why a step was ticked late, and whose delay it was (owner, 17 Dec 2026): an
 * append-only record for the Delays list. It moves no date; the owner moves
 * the handover when the plan really changes. Once per tick.
 */
export async function explainLateStep(projectId: string, stepId: string, input: { reason: unknown; note?: unknown }, now = new Date()): Promise<PlanEditResult> {
  const check = await memberOnProject(projectId, 'checklist.tick');
  if (!check.ok) return check;
  const note = noteOf(input.note);
  if (!note.ok) return note;
  const reason = findReason(await reasonsFor(projectId), input.reason);
  if (!reason) return { ok: false, error: 'Pick why it was late. It decides whose delay it is.' };
  const step = await prisma.homeChecklistItem.findFirst({
    where: { id: stepId, stage: { projectId, kind: { not: 'DESIGN' } } },
    select: { id: true, label: true, doneAt: true, plannedOn: true },
  });
  if (!step) return { ok: false, error: GONE };
  const { doneAt, plannedOn } = step;
  if (!doneAt || !plannedOn) return { ok: false, error: 'Tick the step first, then say why it was late.' };
  const days = workingDaysBetween(dayFromDb(plannedOn), day(doneAt), await studioCalendarOf(projectId));
  if (days <= 0) return { ok: true, message: 'It was on time: no reason needed.' };
  const said = await prisma.$transaction(async (tx) => {
    if (await tx.homeStepDelay.findFirst({ where: { projectId, stepId, at: { gte: doneAt } }, select: { id: true } })) return false;
    await tx.homeStepDelay.create({
      data: { projectId, stepId, fromDate: plannedOn, toDate: dayToDb(day(doneAt)), side: reason.side, reason: reason.id, label: reason.label, note: note.note, byId: check.member.userId, at: now },
    });
    return true;
  });
  if (!said) return { ok: true, message: 'Its reason was given already.' };
  return { ok: true, message: `${workDays(days)} late: ${reason.label}, ${reason.side === 'CLIENT' ? "the client's side" : 'our side'}.` };
}

// ── Editing the steps (the owner; star: plan.edit) ──────────────────

const STEP_SELECT = { id: true, stageId: true, label: true, room: true, weightBp: true, inScope: true, doneAt: true, plannedOn: true, sortOrder: true, customerMilestone: true } as const;

/** One step of this project, and every step of it (for the rules that look at the whole plan). */
async function stepOn(projectId: string, stepId: string) {
  const all = await prisma.homeChecklistItem.findMany({ where: { stage: { projectId } }, select: STEP_SELECT });
  const step = all.find((s) => s.id === stepId) ?? null;
  return { step, all: all.map((s) => ({ id: s.id, inScope: s.inScope, done: s.doneAt !== null })) };
}

/**
 * Unticks a step: a correction, owner or PM only. Its photo stays in the
 * site log (append-only); the step just stops pointing at it. Reopens the
 * stage if it was done.
 */
export async function untickStep(projectId: string, stepId: string, now = new Date()): Promise<PlanEditResult> {
  const check = await memberOnProject(projectId, 'plan.edit');
  if (!check.ok) return check;
  const { step } = await stepOn(projectId, stepId);
  if (!step) return { ok: false, error: GONE };
  if (step.doneAt === null) return { ok: true, message: 'Already open.' };
  // A design step's untick undoes its tick and asks why (owner, 12 Nov 2026): on the Design tab.
  const kind = await prisma.homeProjectStage.findFirst({ where: { id: step.stageId }, select: { kind: true } });
  if (kind?.kind === 'DESIGN') return { ok: false, error: 'Untick a design step on the Design tab: it asks why and puts back the dates the tick moved.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.homeChecklistItem.update({
      where: { id: step.id },
      // A design step's note and file stay in the locker and the event log; the step just lets go of them.
      data: { doneAt: null, doneById: null, doneSource: null, doneSiteLogId: null, donePhotoId: null, doneNote: null, doneDocumentId: null },
    });
    await recordEvent(tx, { projectId, type: 'checklist.unticked', actor, refId: step.id, at: now });
    // Why it was late goes with the tick: voided, never deleted (the Delays list leaves it out).
    for (const d of await tx.homeStepDelay.findMany({ where: { projectId, stepId: step.id, at: { gte: step.doneAt! } }, select: { id: true } }))
      await recordEvent(tx, { projectId, type: 'design.delay_voided', actor, refId: d.id, payload: { stepId: step.id }, at: now });
    return settleStageAfterTicks(tx, projectId, step.stageId, actor, now);
  });
  const tail = outcome === 'reopen' ? ' The stage is open again.' : '';
  return { ok: true, message: `Unticked: ${step.label}. Its photo stays in the site log.${tail}` };
}

/** Renames a step. The customer sees the new name. */
export async function renameStep(projectId: string, stepId: string, name: string): Promise<PlanEditResult> {
  const check = await ownerOn(projectId);
  if (!check.ok) return check;
  const label = checkLabel(name);
  if (!label.ok) return label;
  const { step } = await stepOn(projectId, stepId);
  if (!step) return { ok: false, error: GONE };
  if (step.label === label.label) return { ok: true, message: 'No change.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeChecklistItem.update({ where: { id: step.id }, data: { label: label.label } });
    await recordEvent(tx, { projectId, type: 'step.renamed', actor, refId: step.id });
  });
  return { ok: true, message: `Renamed to “${label.label}”.${step.customerMilestone ? ' It is starred, so the customer sees the new name.' : ''}` };
}

/** Changes a step's weight (basis points). The in-scope steps are shared again so the project still adds to 100%. */
export async function reweightStep(projectId: string, stepId: string, weightBp: number): Promise<PlanEditResult> {
  const check = await ownerOn(projectId);
  if (!check.ok) return check;
  const ok = checkWeight(weightBp);
  if (!ok.ok) return ok;
  const { step } = await stepOn(projectId, stepId);
  if (!step) return { ok: false, error: GONE };
  if (step.weightBp === weightBp) return { ok: true, message: 'No change.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeChecklistItem.update({ where: { id: step.id }, data: { weightBp } });
    await recordEvent(tx, { projectId, type: 'step.reweighted', actor, refId: step.id, payload: { from: step.weightBp, to: weightBp } });
  });
  return { ok: true, message: `${step.label} now weighs ${bpToPct(weightBp)}%. Every step's share was worked out again so the project still adds up to 100%.` };
}

/**
 * Marks a step in or out of scope. Out of scope: hidden from the customer,
 * its weight shared across the rest, never needed to finish its stage — so
 * the stage may finish now, or reopen when a step comes back in. The working
 * days it takes come off the plan, or back on (owner, 17 Dec 2026).
 */
export async function scopeStep(projectId: string, stepId: string, inScope: boolean, now = new Date()): Promise<PlanEditResult> {
  const check = await ownerOn(projectId);
  if (!check.ok) return check;
  const { step, all } = await stepOn(projectId, stepId);
  if (!step) return { ok: false, error: GONE };
  if (step.inScope === inScope) return { ok: true, message: 'No change.' };
  const ok = checkScope({ id: step.id, done: step.doneAt !== null, inScope: step.inScope }, inScope, all);
  if (!ok.ok) return ok;
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  const dates = await datesWithout(projectId, step.id, inScope ? 1 : -1, now);
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.homeChecklistItem.update({ where: { id: step.id }, data: { inScope } });
    await recordEvent(tx, { projectId, type: 'step.scoped', actor, refId: step.id, payload: { inScope } });
    if (dates) await writeDates(tx, projectId, dates, inScope ? PUT_BACK : TAKEN_OUT, check.member.userId, actor, now);
    return settleStageAfterTicks(tx, projectId, step.stageId, actor, now);
  });
  const tail = handoverWords(dates) + (outcome === 'mark-done' ? ' Every other step is ticked, so the stage now shows done.' : outcome === 'reopen' ? ' The stage is open again.' : '');
  return {
    ok: true,
    message: inScope
      ? `${step.label} is back in scope.${step.customerMilestone ? ' It is starred, so the customer sees it again.' : ''}${tail}`
      : `${step.label} is not in scope. Its weight is shared across the other steps${step.customerMilestone ? ', and the customer no longer sees it' : ''}.${tail}`,
  };
}

/**
 * Stars or unstars a step (owner, 12 Oct 2026; docs/studio-os/CUSTOMER-MILESTONES.md):
 * a starred step is one of its stage's milestones the customer sees; every
 * other step is the studio's own. Percentages do not change. No limit: the
 * Plan and Design tabs only warn when a stage has none or more than
 * `MILESTONES_WARN_ABOVE`.
 */
export async function starStep(projectId: string, stepId: string, starred: boolean): Promise<PlanEditResult> {
  const check = await memberOnProject(projectId, 'plan.edit');
  if (!check.ok) return check;
  const { step } = await stepOn(projectId, stepId);
  if (!step) return { ok: false, error: GONE };
  if (step.customerMilestone === starred) return { ok: true, message: 'No change.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeChecklistItem.update({ where: { id: step.id }, data: { customerMilestone: starred } });
    await recordEvent(tx, { projectId, type: 'step.starred', actor, refId: step.id, payload: { starred } });
  });
  return {
    ok: true,
    message: starred
      ? `Starred “${step.label}”. The client sees it as a milestone${step.inScope ? '' : ' once it is back in scope'}.`
      : `“${step.label}” is no longer starred. Only your team sees it.`,
  };
}

/**
 * Adds a step (owner, 17 Dec 2026): after the step picked, or first in its
 * group; by the working days it takes, not a percentage. Its days push what
 * comes after it, and the handover, with the reason picked. The steps before
 * it keep their dates. 0 days: done alongside, so nothing moves.
 */
export async function addStep(
  projectId: string,
  input: { stageId: string; group: string; label: string; days: number; afterStepId: string | null; reason?: unknown; note?: unknown },
  now = new Date(),
): Promise<PlanEditResult> {
  const check = await ownerOn(projectId);
  if (!check.ok) return check;
  const label = checkLabel(input.label);
  if (!label.ok) return label;
  const group = checkGroup(input.group);
  if (!group.ok) return group;
  const note = noteOf(input.note);
  if (!note.ok) return note;
  const { days } = input;
  if (!Number.isInteger(days) || days < 0 || days > STEP_DAYS_MAX) return { ok: false, error: `Days is a whole number from 0 to ${STEP_DAYS_MAX}.` };
  const p = await datedPlan(projectId, now);
  const stage = p.rows.find((s) => s.id === input.stageId);
  if (!stage) return { ok: false, error: 'That stage is not on this plan any more. Reload the page.' };
  if (stage.items.length >= STEPS_PER_STAGE_MAX) return { ok: false, error: `A stage holds up to ${STEPS_PER_STAGE_MAX} steps.` };
  /* Owner, 24 Dec 2026: steps are not added once the plan is committed; a note on the step holds the extra work. */
  if (p.committed && stage.kind !== 'DESIGN') return { ok: false, error: 'This plan is committed, so no step is added. Put the extra work in a note on the step it belongs to, and delay that step if it needs days.' };
  const reason = days > 0 ? findReason(await reasonsFor(projectId), input.reason) : null;
  if (days > 0) {
    if (stage.kind === 'DESIGN') return { ok: false, error: 'Add days to the design on the Design tab.' };
    if (!p.dated) return { ok: false, error: EXECUTION_UNDATED };
    if (stage.actualEnd) return { ok: false, error: `${stage.name} is done. Reopen it before adding days to it.` };
  }
  const after = input.afterStepId === null ? null : stage.items.find((i) => i.id === input.afterStepId && i.room === group.group);
  if (after === undefined) return { ok: false, error: GONE };
  // First in its group: before the group's first step (a new group goes last).
  const first = stage.items.findIndex((i) => i.room === group.group);
  const at = after ? stage.items.indexOf(after) + 1 : first >= 0 ? first : stage.items.length;
  const prev = stage.items[at - 1]?.plannedOn;
  const prevDay = prev ? dayFromDb(prev) : day(stage.plannedStart);
  const planned = dayToDb(days > 0 ? shiftWorkingDays(prevDay, days, p.cal) : prevDay);
  // Its place in the whole plan: everything from here on comes after it.
  const offset = p.rows.slice(0, p.rows.indexOf(stage)).reduce((a, s) => a + s.items.length, 0);
  const dates = days > 0 ? shiftAfter(p.stages, p.steps, stage.id, offset + at - 1, days, p.today, p.cal) : null;
  const total = p.rows.flatMap((s) => s.items).filter((i) => i.inScope).reduce((a, i) => a + i.weightBp, 0);
  const weightBp = weightForDays(days, total, p.stages, p.cal);
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    // Make room for it: the stage's steps renumbered around the new one.
    for (const [i, it] of stage.items.entries()) {
      const order = i < at ? i : i + 1;
      if (it.sortOrder !== order) await tx.homeChecklistItem.update({ where: { id: it.id }, data: { sortOrder: order } });
    }
    const made = await tx.homeChecklistItem.create({
      data: { stageId: stage.id, room: group.group, label: label.label, sortOrder: at, weightBp, inScope: true, plannedOn: planned, firstPlannedOn: planned },
      select: { id: true },
    });
    await recordEvent(tx, { projectId, type: 'step.added', actor, refId: made.id, payload: { stageId: stage.id, weightBp, days, ...(reason ? { reason: reason.id } : {}) } });
    if (dates) await writeDates(tx, projectId, dates, reason ? { reason: storedReason(reason), label: reason.label, note: note.note } : { ...PLANNING, note: note.note }, check.member.userId, actor, now);
    // A stage that was done has an open step now.
    await settleStageAfterTicks(tx, projectId, stage.id, actor, now);
  });
  return { ok: true, message: `Added “${label.label}” to ${group.group}${days > 0 ? `, ${workDays(days)}` : ''}.${handoverWords(dates)} Only your team sees the step until you star it.` };
}

/** Removes a step that was never ticked, and the working days it takes. A ticked step stays: untick it first. */
export async function removeStep(projectId: string, stepId: string, now = new Date()): Promise<PlanEditResult> {
  const check = await ownerOn(projectId);
  if (!check.ok) return check;
  const { step, all } = await stepOn(projectId, stepId);
  if (!step) return { ok: false, error: GONE };
  const ok = checkRemove({ id: step.id, done: step.doneAt !== null, inScope: step.inScope }, all);
  if (!ok.ok) return ok;
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  const dates = step.inScope ? await datesWithout(projectId, step.id, -1, now) : null;
  await prisma.$transaction(async (tx) => {
    await tx.homeChecklistItem.delete({ where: { id: step.id } });
    await recordEvent(tx, { projectId, type: 'step.removed', actor, refId: step.id, payload: { stageId: step.stageId, weightBp: step.weightBp } });
    if (dates) await writeDates(tx, projectId, dates, TAKEN_OUT, check.member.userId, actor, now);
    // Removing the last open step may finish the stage.
    await settleStageAfterTicks(tx, projectId, step.stageId, actor, now);
  });
  return { ok: true, message: `Removed “${step.label}”. Its weight is shared across the other steps.${handoverWords(dates)}` };
}

// ── Commit plan and notes (owner, 24 Dec 2026) ───────────────

/** The word typed to commit, so a stray click never does. */
export const COMMIT_WORD = 'COMMIT';

/**
 * Commits the execution plan: from now the customer sees its dates, moves are
 * delays with a reason, and total delay counts from today's handover date.
 * Once only. The owner, with the word typed.
 */
export async function commitPlan(projectId: string, typed: string, now = new Date()): Promise<PlanEditResult> {
  const check = await ownerOn(projectId);
  if (!check.ok) return check;
  if (typed.trim().toUpperCase() !== COMMIT_WORD) return { ok: false, error: `Type ${COMMIT_WORD} to commit the plan.` };
  const p = await datedPlan(projectId, now);
  if (!p.dated) return { ok: false, error: EXECUTION_UNDATED };
  if (p.committed) return { ok: false, error: 'This plan is committed already.' };
  const hand = handoverStage(p.stages);
  if (!hand || hand.kind === 'DESIGN') return { ok: false, error: 'This project has no handover on its plan.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeProject.update({ where: { id: projectId }, data: { planCommittedAt: now, planCommittedHandover: dayToDb(hand.plannedEnd) } });
    await recordEvent(tx, { projectId, type: 'plan.committed', actor, payload: { handover: hand.plannedEnd }, at: now });
  });
  return { ok: true, message: `Plan committed, handover ${dayWords(hand.plannedEnd)}. The client sees it now. From here a step is delayed with its reason.` };
}

/** The team's note on a step: a reminder for the weekly meeting. Never sent to the customer. Empty clears it. */
export async function noteStep(projectId: string, stepId: string, text: string): Promise<PlanEditResult> {
  const check = await memberOnProject(projectId, 'plan.edit');
  if (!check.ok) return check;
  const note = noteOf(text);
  if (!note.ok) return note;
  const { step } = await stepOn(projectId, stepId);
  if (!step) return { ok: false, error: GONE };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeChecklistItem.update({ where: { id: step.id }, data: { teamNote: note.note } });
    await recordEvent(tx, { projectId, type: 'step.noted', actor, refId: step.id, payload: { cleared: note.note === null } });
  });
  return { ok: true, message: note.note ? `Note saved on “${step.label}”. Only your team sees it.` : `Note cleared from “${step.label}”.` };
}

// ── The Plan tab's read ───────────────────────────────────────

export interface PlanStepView {
  id: string;
  label: string;
  group: string;
  /** The weight the studio set, in basis points and as a percentage. */
  weightBp: number;
  weightPct: number;
  /** What it counts for now: its share after not-in-scope steps are shared out. 0 when not in scope. */
  effectivePct: number;
  inScope: boolean;
  done: boolean;
  doneOn: string | null;
  plannedOn: string | null;
  /** Ticked from a voice note in site mode. */
  fromVoice: boolean;
  /** Ticked with a photo (in the site log). False for an older tick or a backfill. */
  hasPhoto: boolean;
  /** Ticked by the backfill because its stage was already done. */
  backfilled: boolean;
  /** Done before the project was brought onto One Interiors (docs/studio-os/BRING-IN-PROJECTS.md): no photo. */
  beforeJoining: boolean;
  /** Starred: a milestone the customer sees (docs/studio-os/CUSTOMER-MILESTONES.md). */
  milestone: boolean;
  /** Working days it was ticked after its day (an execution step); 0 when on time or open. */
  lateBy: number;
  /** Why it was late, once somebody said. */
  late: { label: string; side: ReasonSide } | null;
  /** The team's own note (owner, 24 Dec 2026). Never the customer's. */
  note: string | null;
}

/** A design step shown on the execution plan too (owner, 24 Dec 2026): ticked on the Design tab. */
export interface PreExecutionStep {
  id: string;
  label: string;
  plannedOn: string | null;
  done: boolean;
  doneOn: string | null;
}

/** The design steps the execution team also follows, by name. */
export const PRE_EXECUTION_STEPS: readonly ((label: string) => boolean)[] = [(l) => /^handover to execution team/i.test(l), (l) => /^material procurement/i.test(l)];

export interface PlanStageView extends StageStatus {
  /** The client is not shown its last move: one that started on the design stage (the client reads no design date; tracker-view.ts). */
  moveHidden: boolean;
  photos: number;
  gate: DoneGate;
  /** Whole percent of the stage done (in-scope steps); null when nothing in it is in scope. */
  progressPct: number | null;
  /** The stage's share of the project, as a percentage. */
  sharePct: number;
  /** In-scope steps ticked / in scope; every in-scope step ticked. */
  completion: { done: number; total: number; open: number; complete: boolean };
  groups: { group: string; steps: PlanStepView[] }[];
  /** Starred steps in scope: what the customer sees under this stage. */
  milestones: number;
}

export interface PlanMoveView extends CustomerMove {
  /** The note on why: only the team sees it. */
  note: string | null;
  /** The reason as picked: only the team reads the studio's own. */
  reasonLabel: string | null;
}

export interface StudioPlan {
  projectId: string;
  today: string;
  stages: PlanStageView[];
  /** On hold (owner, 12 Nov 2026): nothing counts as late. */
  onHold: boolean;
  /** Whole percent of the project done. */
  progressPct: number;
  /** The in-scope weights as set, added up: the editor shows it against 100%. */
  weightTotalPct: number;
  overall: OverallDelay;
  /** False while design is under way: execution dates are not planned yet, no handover is given. */
  executionPlanned: boolean;
  executionPlannedAt: string | null;
  current: ReturnType<typeof currentStatus>;
  moves: PlanMoveView[];
  /** The customer's decisions, for "waiting on their decision". */
  decisions: { id: string; title: string; dueOn: string; picked: boolean }[];
  canEdit: boolean;
  /** May change dates and steps: the owner. */
  canPlan: boolean;
  /** The studio's delay reasons, for the dropdown. */
  reasons: StudioReason[];
  canTick: boolean;
  /** May post to the site log (a tick from the office is a post). */
  canPost: boolean;
  /** For the Move a date preview, worked out in the browser with the same rules. */
  changes: RuleChange[];
  calendar: { workingDays: number[]; holidays: string[] };
  /**
   * The project closure step (owner, 13 Nov 2026): what is still due, shown when it is ticked so the team asks for
   * it (the handover payment first). Null without a closure step, a signed plan, or the right to read payments.
   */
  closureDue: ClosureDue | null;
  /** Commit plan (owner, 24 Dec 2026): null while the plan is being set. */
  committedAt: string | null;
  /** The handover day as committed; total delay counts from it. */
  committedHandover: string | null;
  /** The customer sees the plan: committed, or a project already running before Commit plan. */
  customerSees: boolean;
  /** Whole percent of execution done: its own steps only, not the design's. */
  executionPct: number;
  /** Execution's first day and the handover (planned, or the day it was handed over). */
  executionStart: string | null;
  handoverOn: string | null;
  /** Working days the handover is behind the committed one (or today, once that day has passed undone). 0 before commit. */
  delayDays: number;
  /** "Handover to execution team" and the procurement step, from the design. */
  preExecution: PreExecutionStep[];
}

export type StudioPlanResult = { ok: true; plan: StudioPlan | null } | { ok: false; error: string };


/** The Plan tab: null `plan` for a project whose plan was never built from a quote. */
export async function planForStudio(projectId: string, now = new Date()): Promise<StudioPlanResult> {
  const check = await memberOnProject(projectId, 'project.read');
  if (!check.ok) return check;
  const p = await prisma.homeProject.findUnique({
    where: { id: projectId },
    select: {
      introduction: { select: { studio: { select: { workingDays: true, delayReasons: true, holidays: { select: { day: true } } } } } },
      stages: {
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          kind: true,
          name: true,
          plannedStart: true,
          plannedEnd: true,
          actualEnd: true,
          items: {
            orderBy: { sortOrder: 'asc' },
            select: { id: true, room: true, label: true, weightBp: true, inScope: true, plannedOn: true, doneAt: true, doneSource: true, donePhotoId: true, customerMilestone: true, teamNote: true },
          },
        },
      },
      dateChanges: {
        orderBy: [{ at: 'asc' }, { id: 'asc' }],
        select: { stageId: true, field: true, fromDate: true, toDate: true, reason: true, reasonLabel: true, decisionId: true, note: true, at: true },
      },
      stepDelays: { where: { label: { not: null } }, orderBy: { at: 'asc' }, select: { stepId: true, side: true, label: true, at: true } },
      decisions: { orderBy: { dueOn: 'asc' }, select: { id: true, title: true, dueOn: true, chosenIndex: true } },
      holds: { where: { status: 'ON' }, take: 1, select: { id: true } },
      executionPlannedAt: true,
      planCommittedAt: true,
      planCommittedHandover: true,
      planShownBeforeCommit: true,
      provisionalHandoverAt: true,
    },
  });
  if (!p) return { ok: false, error: 'That project is not one of yours.' };
  const stored = p.stages.filter((s) => isKind(s.kind));
  if (stored.length === 0) return { ok: true, plan: null };

  const cal = calendarOf({ workingDays: p.introduction.studio.workingDays, holidays: p.introduction.studio.holidays });
  const today = istDay(now);
  const stages = stored.map(toRule);
  /* Owner, 24 Dec 2026: a move counts as a delay only after the plan is committed; before, the plan is being set. */
  const committedAt = p.planCommittedAt;
  const counted = committedAt ? p.dateChanges.filter((c) => c.at >= committedAt) : [];
  const changes: RuleChange[] = counted.map((c) => ({
    stageId: c.stageId,
    field: c.field as DateField,
    from: dayFromDb(c.fromDate),
    to: dayFromDb(c.toDate),
    reason: c.reason,
    reasonLabel: c.reasonLabel,
    decisionId: c.decisionId,
    at: c.at,
  }));
  const photos = await photosByStage(prisma, projectId, stored);
  const statuses = stageStatuses(stages, changes, today, cal);
  const hiddenAt = designMoveInstants(stages, changes);
  const notes = new Map<number, string | null>();
  const labels = new Map(p.dateChanges.map((c) => [c.at.getTime(), c.reasonLabel]));
  for (const c of p.dateChanges) if (!notes.has(c.at.getTime())) notes.set(c.at.getTime(), c.note);
  const names = new Map(stages.map((s) => [s.id, s.name]));
  const progress = progressOf(stored.flatMap((s) => s.items.map((it) => ({ id: it.id, stageId: s.id, weightBp: it.weightBp, inScope: it.inScope, done: it.doneAt !== null }))));
  const weightTotalBp = stored.reduce((a, s) => a + s.items.filter((i) => i.inScope).reduce((b, i) => b + i.weightBp, 0), 0);
  const hasClosure = stored.some((s) => s.items.some((i) => isProjectClosureStep(i.label)));
  const closureDue = hasClosure && check.access.may('payment.read') ? await closureDueFor(projectId).catch(() => null) : null;

  const said = new Map(p.stepDelays.map((d) => [d.stepId, d]));
  const lateness = (it: { id: string; doneAt: Date | null; plannedOn: Date | null; doneSource: string | null }, kind: string): Pick<PlanStepView, 'lateBy' | 'late'> => {
    if (kind === 'DESIGN' || !it.doneAt || !it.plannedOn || it.doneSource === 'BEFORE_JOINING' || it.doneSource === 'BACKFILL') return { lateBy: 0, late: null };
    const why = said.get(it.id);
    return {
      lateBy: Math.max(0, workingDaysBetween(dayFromDb(it.plannedOn), day(it.doneAt), cal)),
      late: why?.label && why.at >= it.doneAt ? { label: why.label, side: why.side } : null,
    };
  };

  const execIds = new Set(stored.filter((s) => s.kind !== 'DESIGN').map((s) => s.id));
  const execProgress = progressOf(stored.filter((s) => execIds.has(s.id)).flatMap((s) => s.items.map((it) => ({ id: it.id, stageId: s.id, weightBp: it.weightBp, inScope: it.inScope, done: it.doneAt !== null }))));
  const execStages = stages.filter((s) => s.kind !== 'DESIGN');
  const dated = p.executionPlannedAt !== null && execStages.length > 0;
  const hand = handoverStage(stages);
  const handedOn = p.provisionalHandoverAt ? day(p.provisionalHandoverAt) : hand?.actualEnd ?? null;
  const handoverOn = dated ? (handedOn ?? hand?.plannedEnd ?? null) : null;
  const committedHandover = p.planCommittedHandover ? dayFromDb(p.planCommittedHandover) : null;
  // Behind the committed handover: the day it was handed over, else the expected handover (the stage under way running over counts), never before today.
  const overall = overallDelay(stages, changes, today, cal, p.executionPlannedAt);
  const behind = committedHandover && handoverOn ? (handedOn ?? later(overall.forecastHandover ?? handoverOn, today)) : null;
  const delayDays = committedHandover && behind && behind > committedHandover ? workingDaysBetween(committedHandover, behind, cal) : 0;
  const design = stored.find((s) => s.kind === 'DESIGN');
  const preExecution: PreExecutionStep[] = PRE_EXECUTION_STEPS.flatMap((is) => {
    const it = design?.items.find((x) => is(x.label));
    return it ? [{ id: it.id, label: it.label, plannedOn: it.plannedOn ? dayFromDb(it.plannedOn) : null, done: it.doneAt !== null, doneOn: it.doneAt ? day(it.doneAt) : null }] : [];
  });

  return {
    ok: true,
    plan: {
      projectId,
      today,
      committedAt: committedAt?.toISOString() ?? null,
      committedHandover,
      customerSees: committedAt !== null || p.planShownBeforeCommit,
      executionPct: execProgress.pct,
      executionStart: dated ? execStages[0]!.plannedStart : null,
      handoverOn,
      delayDays,
      preExecution,
      onHold: (p.holds?.length ?? 0) > 0,
      progressPct: progress.pct,
      weightTotalPct: bpToPct(weightTotalBp),
      stages: statuses.map((s, i) => {
        const items = stored[i]!.items;
        const flags = countedSteps(items).map((it) => ({ done: it.doneAt !== null }));
        const n = photos.get(s.id) ?? 0;
        const sp = progress.stages.get(s.id);
        const groups = new Map<string, PlanStepView[]>();
        for (const it of items) {
          const list = groups.get(it.room) ?? [];
          list.push({
            id: it.id,
            label: it.label,
            group: it.room,
            weightBp: it.weightBp,
            weightPct: bpToPct(it.weightBp),
            effectivePct: bpToPct(progress.weights.get(it.id) ?? 0),
            inScope: it.inScope,
            done: it.doneAt !== null,
            doneOn: it.doneAt ? day(it.doneAt) : null,
            plannedOn: it.plannedOn ? dayFromDb(it.plannedOn) : null,
            fromVoice: it.doneSource === 'VOICE',
            hasPhoto: it.donePhotoId !== null,
            backfilled: it.doneSource === 'BACKFILL',
            beforeJoining: it.doneSource === 'BEFORE_JOINING',
            milestone: it.customerMilestone,
            note: it.teamNote,
            ...lateness(it, stored[i]!.kind),
          });
          groups.set(it.room, list);
        }
        const done = flags.filter((f) => f.done).length;
        return {
          ...s,
          moveHidden: s.lastMove !== null && hiddenAt.has(s.lastMove.at.getTime()),
          photos: n,
          gate: canMarkStageDone({ items: flags, photos: n }),
          progressPct: sp?.pct ?? null,
          sharePct: bpToPct(sp?.totalBp ?? 0),
          completion: { done, total: flags.length, open: flags.length - done, complete: flags.length > 0 && done === flags.length },
          groups: [...groups.entries()].map(([group, steps]) => ({ group, steps })),
          milestones: items.filter((it) => it.inScope && it.customerMilestone).length,
        };
      }),
      overall,
      /* Execution is planned, and the handover given, once design is complete (owner, 21 Nov 2026). */
      executionPlanned: p.executionPlannedAt !== null,
      executionPlannedAt: p.executionPlannedAt?.toISOString() ?? null,
      current: currentStatus(statuses),
      moves: movesOf(changes, names, handoverStage(stages)?.id ?? null).map((m) => ({ ...m, note: notes.get(Date.parse(m.at)) ?? null, reasonLabel: labels.get(Date.parse(m.at)) ?? null })),
      decisions: p.decisions.map((d) => ({ id: d.id, title: d.title, dueOn: istDay(d.dueOn), picked: d.chosenIndex !== null })),
      canEdit: check.access.may('plan.edit'),
      canPlan: check.access.may('plan.edit') && check.member.role === 'OWNER',
      reasons: readReasons(p.introduction.studio.delayReasons),
      canTick: check.access.may('checklist.tick'),
      canPost: check.access.may('update.post'),
      changes,
      calendar: { workingDays: [...cal.workingDays], holidays: [...cal.holidays] },
      closureDue,
    },
  };
}
