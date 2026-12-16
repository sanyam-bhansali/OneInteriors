/**
 * The design phase's rules (Studio OS Phase 2, docs/studio-os/PHASE-2-DESIGN.md):
 * building the design steps, their linked days, payment gates, what a tick
 * needs, moving a late step, drawings and the client's answers, site visits,
 * measurements and a designer's load. Pure — days are 'YYYY-MM-DD' strings
 * (project/working-days.ts) — so the office, the customer's app and the tests
 * read the same answers. Tested in tests/studio-design-rules.test.ts.
 *
 * Nothing here decides for anybody: a gate says the step is locked and why,
 * a late step says how late; people tick, move and answer.
 */

import { splitAcross } from '@/lib/money';
import { addDays, daysBetween, DEFAULT_CALENDAR, EVERY_DAY, isDay, onWorkingDay, shiftWorkingDays, workingDaysBetween, type StudioCalendar } from '@/modules/project/working-days';
import { planMove, type MovePlan as StageMovePlan, type RuleStage } from '@/modules/project/project-rules';
import { DESIGN_GROUP, DESIGN_SHARE_BP, DESIGNER_DAY_HOURS, HAUSPIRE_DESIGN, PRE_EXECUTION_GROUP, scaledEffort, scaledGaps, type ApprovalKind, type DesignTemplateStep, type Responsible, type StepGroup } from './template';

// ── Building the steps ────────────────────────────────────────

/**
 * Each step's day: the previous step's plus its gap, with the gaps scaled so
 * the last step lands on the end of the window (`length` days after `start`).
 * Rounded on the running total, so the days never go backwards and the last
 * is exactly on the end. With no length, the gaps are used as they are.
 * Counted in the studio's working days (owner, 13 Nov 2026: Monday off), so
 * no step lands on a day off; every day counts without a calendar.
 */
export function linkedDays(gaps: readonly number[], start: string, length: number | null, cal: StudioCalendar = EVERY_DAY): string[] {
  const clean = gaps.map((g) => (Number.isFinite(g) && g > 0 ? Math.round(g) : 0));
  const total = clean.reduce((a, b) => a + b, 0);
  let run = 0;
  return clean.map((g) => {
    run += g;
    const n = length === null ? run : total === 0 ? Math.max(0, length) : Math.round((run * Math.max(0, length)) / total);
    return onWorkingDay(shiftWorkingDays(start, n, cal), cal);
  });
}

/**
 * The steps' weights as basis points of the whole project: the DESIGN
 * stage's share, split by effort (DESIGN-PROCESS-PLAN.md Decision 3). A step
 * with no effort (the client's) weighs nothing; when no step has any effort,
 * they share it equally.
 */
export function designWeights(efforts: readonly number[]): number[] {
  if (efforts.length === 0) return [];
  const clean = efforts.map((e) => (Number.isFinite(e) && e > 0 ? e : 0));
  const at = clean.map((e, i) => (e > 0 ? i : -1)).filter((i) => i >= 0);
  if (at.length === 0) return splitAcross(DESIGN_SHARE_BP, clean.map(() => 1));
  const parts = splitAcross(DESIGN_SHARE_BP, at.map((i) => clean[i]!));
  const out = clean.map(() => 0);
  at.forEach((i, k) => (out[i] = parts[k]!));
  return out;
}

/** The index of the payment stage a gate word names ("design advance" → "Design advance 5%"), or null. */
export function gateIndexFor(word: string | null | undefined, payments: readonly { label: string }[]): number | null {
  const w = (word ?? '').trim().toLowerCase();
  if (!w) return null;
  const i = payments.findIndex((p) => p.label.toLowerCase().includes(w));
  return i >= 0 ? i : null;
}

export interface DesignPlanStep {
  room: string;
  label: string;
  quoteLineId: null;
  sortOrder: number;
  weightBp: number;
  inScope: true;
  plannedOn: string;
  responsible: Responsible;
  needsDocument: boolean;
  gatePayment: number | null;
  gapDays: number;
  /** Starred: a milestone. */
  customerMilestone: boolean;
  /** Effort for this home, in minutes. */
  effortMin: number;
  /** On a client's approval step: what approves it in the app. */
  approvalKind: ApprovalKind | null;
  /** To-dos seeded inside the step. */
  tasks: string[];
}

/**
 * The design steps of a new project from the DESIGN stage's start: each the
 * previous one's day plus its days, exactly (never stretched to a window;
 * DESIGN-PROCESS-PLAN.md Decision 1), days and effort scaled by the flat's
 * size, weights by effort, gates matched to its payment stages.
 */
export function designSteps(
  template: readonly DesignTemplateStep[],
  start: string,
  payments: readonly { label: string }[],
  bhk: number | null = null,
  length: number | null = null,
  cal: StudioCalendar = EVERY_DAY,
  /** Premium is the base; Essential and Luxe scale the days (owner, 13 Nov 2026). Ignored when `length` is set. */
  category: string | null = null,
): DesignPlanStep[] {
  const gaps = scaledGaps(template.map((t) => t.days), bhk, length, category);
  const days = linkedDays(gaps, start, null, cal);
  const efforts = template.map((t) => scaledEffort(t.effortMin, bhk));
  const weights = designWeights(efforts);
  return template.map((t, i) => ({
    room: t.group as StepGroup,
    label: t.label,
    quoteLineId: null,
    sortOrder: i,
    weightBp: weights[i]!,
    inScope: true,
    plannedOn: days[i]!,
    responsible: t.responsible,
    needsDocument: t.needsDocument,
    gatePayment: gateIndexFor(t.gate, payments),
    gapDays: gaps[i]!,
    customerMilestone: t.milestone === true,
    effortMin: efforts[i]!,
    approvalKind: t.approval,
    tasks: [...t.tasks],
  }));
}

// ── Gates and ticks ───────────────────────────────────────────

/** A payment stage as the gate reads it (payment-ledger.ts `LedgerStage`). */
export interface GateStage {
  index: number;
  label: string;
  state: 'paid' | 'part' | 'due' | 'later';
}

export type GateState = { open: true } | { open: false; payment: string };

/**
 * Is the step's payment gate open? Open when it has none, when the project
 * has no payment stages to check (a tracker ops started by hand), when the
 * stage is not on the project, or when the payment is paid: recorded by the
 * studio team in full (clients no longer confirm, owner 22 Nov 2026).
 */
export function gateOf(gatePayment: number | null | undefined, stages: readonly GateStage[] | null): GateState {
  if (gatePayment === null || gatePayment === undefined || !stages) return { open: true };
  const st = stages.find((s) => s.index === gatePayment);
  if (!st) return { open: true };
  return st.state === 'paid' ? { open: true } : { open: false, payment: st.label };
}

/**
 * Which open steps wait on a payment (DESIGN-PROCESS-PLAN.md Decision 5):
 * the first open step whose payment is not recorded, and every open step
 * after it, wait on that payment (the first draft waits on the design
 * advance, and so does everything after it until the design closure). Each
 * entry is the payment's name, or null. Done and out-of-scope steps never
 * wait. In plan order.
 */
export function chainLocks(steps: readonly { gatePayment: number | null; done: boolean; inScope?: boolean }[], stages: readonly GateStage[] | null): (string | null)[] {
  let waiting: string | null = null;
  return steps.map((s) => {
    if (s.done || s.inScope === false) return null;
    if (!waiting) {
      const g = gateOf(s.gatePayment, stages);
      if (!g.open) waiting = g.payment;
    }
    return waiting;
  });
}

/**
 * After a payment is recorded (DESIGN-PROCESS-PLAN.md Decision 5): the first
 * open step whose gate is now open counts its days from the payment's day,
 * not from the plan. When it was planned earlier than that (the client paid
 * late), it and every open step after it move later by the same days, so the
 * days stay linked. Never earlier: a payment made early leaves the plan as it
 * is. Null when nothing moves, so running it twice moves nothing twice.
 */
export function planRedateAfterPayment(
  steps: readonly { id: string; plannedOn: string | null; done: boolean; inScope: boolean; gatePayment: number | null; gapDays: number | null }[],
  stages: readonly GateStage[] | null,
  paidOn: string,
  cal: StudioCalendar = EVERY_DAY,
): { stepId: string; days: number; moves: { id: string; from: string; to: string }[] } | null {
  if (!stages || !isDay(paidOn)) return null;
  const at = steps.findIndex((s) => !s.done && s.inScope && s.gatePayment !== null && gateOf(s.gatePayment, stages).open);
  if (at < 0) return null;
  // Only when no open step before it is still waiting: the chain reads in order.
  if (chainLocks(steps.slice(0, at), stages).some(Boolean)) return null;
  const step = steps[at]!;
  if (!step.plannedOn) return null;
  const earliest = onWorkingDay(shiftWorkingDays(paidOn, Math.max(0, step.gapDays ?? 0), cal), cal);
  const days = workingDaysBetween(step.plannedOn, earliest, cal);
  if (days <= 0) return null;
  const moves = steps
    .slice(at)
    .filter((s, k) => (k === 0 || (!s.done && s.inScope)) && s.plannedOn)
    .map((s) => ({ id: s.id, from: s.plannedOn!, to: shiftWorkingDays(s.plannedOn!, days, cal) }));
  return { stepId: step.id, days, moves };
}

/**
 * Where the design stage's ticks put the project (DESIGN-PROCESS-PLAN.md
 * Decision 10): every in-scope pre-execution step done → execution; every
 * in-scope design step done (and pre-execution steps to come) →
 * pre-execution; else nothing. A plan without pre-execution steps (older
 * projects) moves on the design sign-off instead, as before.
 */
export function designPhaseAfterTicks(items: readonly { room: string; inScope: boolean; done: boolean }[]): 'design.done' | 'preexecution.done' | null {
  const inScope = items.filter((i) => i.inScope);
  const design = inScope.filter((i) => i.room === DESIGN_GROUP);
  const pre = inScope.filter((i) => i.room === PRE_EXECUTION_GROUP);
  if (pre.length === 0) return null;
  if (pre.every((i) => i.done) && design.every((i) => i.done)) return 'preexecution.done';
  if (design.length > 0 && design.every((i) => i.done)) return 'design.done';
  return null;
}

/**
 * Re-links the days after a step moved or was added (DESIGN-PROCESS-PLAN.md
 * Decision 8): from `from` on, each open step is the step before it plus its
 * days after; a done step keeps its day and the next counts from it. The
 * moves to make, oldest first.
 */
export function rechainDays(steps: readonly { id: string; plannedOn: string | null; done: boolean; gapDays: number | null }[], from: number, cal: StudioCalendar = EVERY_DAY): { id: string; from: string | null; to: string }[] {
  const days = steps.map((s) => s.plannedOn);
  const moves: { id: string; from: string | null; to: string }[] = [];
  for (let k = Math.max(1, from); k < steps.length; k += 1) {
    const s = steps[k]!;
    const prev = days[k - 1];
    if (s.done || !prev) continue;
    const to = onWorkingDay(shiftWorkingDays(prev, Math.max(0, s.gapDays ?? 0), cal), cal);
    if (to !== s.plannedOn) moves.push({ id: s.id, from: s.plannedOn, to });
    days[k] = to;
  }
  return moves;
}

export const TASK_MAX = 120;

/** A to-do's words, cleaned; or why not. */
export function checkTask(raw: unknown): { ok: true; label: string } | { ok: false; error: string } {
  const label = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (label.length < 2) return { ok: false, error: 'Say what the task is.' };
  if (label.length > TASK_MAX) return { ok: false, error: `Keep it under ${TASK_MAX} characters.` };
  return { ok: true, label };
}

export type DesignCheck = { ok: true } | { ok: false; error: string };

export const DONE_NOTE_MAX = 500;

/** How far back a tick's done date may go (owner, 13 Nov 2026: ticking work done days ago). */
export const DONE_ON_BACK_DAYS = 60;

/**
 * The day a step was really done (owner, 13 Nov 2026: "2D layout was done on
 * 5th … main abhi tick karungi toh woh aaj ki date le lega"): today when
 * left empty; never a day still to come, nor more than two months back.
 * Late or early is counted from this day.
 */
export function checkDoneOn(raw: unknown, today: string): { ok: true; day: string } | { ok: false; error: string } {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v) return { ok: true, day: today };
  if (!isDay(v)) return { ok: false, error: 'Pick the day it was done.' };
  if (v > today) return { ok: false, error: 'The day it was done cannot be after today.' };
  if (daysBetween(v, today) > DONE_ON_BACK_DAYS) return { ok: false, error: `Pick a day in the last ${DONE_ON_BACK_DAYS} days.` };
  return { ok: true, day: v };
}

/** May this design step be ticked now? In scope, open, its payment recorded, and its file there when one is needed. */
export function checkDesignTick(step: { done: boolean; inScope: boolean; needsDocument: boolean; label: string; responsible?: string | null }, gate: GateState, hasFile: boolean, note = '', agreementSigned = false): DesignCheck {
  if (!step.inScope) return { ok: false, error: 'This step is not in scope for this home.' };
  if (step.done) return { ok: false, error: 'Already ticked.' };
  if (!gate.open) return { ok: false, error: `${step.label} opens when the ${gate.payment} is recorded. Ask accounts to record it.` };
  if (step.needsDocument && !hasFile) return { ok: false, error: `${step.label} needs its file. Attach it, then tick.` };
  if (note.length > DONE_NOTE_MAX) return { ok: false, error: `Keep the note under ${DONE_NOTE_MAX} characters.` };
  /* A client's step ticked by the studio says how they agreed (16 Dec 2026): their approval was one bare tap. */
  if (isAgreementStep(step.label)) {
    if (!agreementSigned && !hasFile) return { ok: false, error: 'No signed agreement is on this project yet. Attach the signed copy, or send it to the client to sign, then tick.' };
  } else if (step.responsible === 'CLIENT' && note.length < CLIENT_NOTE_MIN) {
    return { ok: false, error: `${step.label} is the client's step. Say how they agreed (a call, a message, at the meeting), then tick.` };
  }
  return { ok: true };
}

/** The shortest "how they agreed" on a client's step. */
export const CLIENT_NOTE_MIN = 5;
/** The step the signed client agreement finishes (template.ts). */
export const isAgreementStep = (label: string): boolean => /^agreement signed$/i.test(label.trim());

/** The step to do next: the first open, in-scope one, in order. */
export function nextStep<T extends { done: boolean; inScope: boolean }>(steps: readonly T[]): T | null {
  return steps.find((s) => s.inScope && !s.done) ?? null;
}

/**
 * Why the studio's design steps may not replace this DESIGN stage's steps, or
 * null when they may: only a stage made before Phase 2 (no step has a
 * responsible role — the one "Final design and drawings signed off" step),
 * and nothing in it ticked. Applying twice would wipe the project's own
 * edits and its moved days.
 */
export function applyRefusal(items: readonly { doneAt: Date | null; responsible: string | null }[]): string | null {
  if (items.some((i) => i.doneAt)) return 'A design step is ticked already. Edit the steps in the Plan tab instead.';
  if (items.some((i) => i.responsible)) return 'This project has its design steps already. Edit them here or in the Plan tab.';
  return null;
}

// ── Late steps ────────────────────────────────────────────────

/*
 * Two choices now (owner, 27 Oct 2026: "the user should only choose if it is
 * a client delay or our delay"): CLIENT_DELAY, shown to the client as days
 * waiting on them, and STUDIO_DELAY, never shown; the team's note says why.
 * The older reasons stay readable on delays filed before.
 */
export const CLIENT_REASONS = {
  CLIENT_DELAY: 'Client delay',
  CLIENT_UNAVAILABLE: 'Client not available',
  CLIENT_NOT_RESPONDING: 'Client not responding',
  POSSESSION_LATE: 'Possession is late',
  PAYMENT_PENDING: 'Payment pending',
  MANY_CHANGES: 'Many changes by the client',
} as const;

export const STUDIO_REASONS = {
  STUDIO_DELAY: 'Our delay',
  DESIGNER_LEAVE: 'Designer on leave',
  STUDIO_WORKLOAD: 'Too much work at the studio',
  STUDIO_OTHER: 'Our own delay',
  /* Owner, 13 Nov 2026 (Diwali): "Holidays na, leaves kyun?" A step moved for a holiday: the studio's side, never counted as anyone's delay. */
  HOLIDAY: 'Holiday',
} as const;

export type DelayReasonKey = keyof typeof CLIENT_REASONS | keyof typeof STUDIO_REASONS;
export type DelaySideName = 'CLIENT' | 'STUDIO';

export const isDelayReasonKey = (v: unknown): v is DelayReasonKey => typeof v === 'string' && (v in CLIENT_REASONS || v in STUDIO_REASONS);
export const sideOfReason = (r: DelayReasonKey): DelaySideName => (r in CLIENT_REASONS ? 'CLIENT' : 'STUDIO');
/** Reasons filed on the studio's side that are nobody's delay (owner, 13 Nov 2026: a holiday). Left out of "our delay" counts. */
export const NOT_A_DELAY: ReadonlySet<string> = new Set<DelayReasonKey>(['HOLIDAY']);
export const countsAsDelay = (r: string): boolean => !NOT_A_DELAY.has(r);
export const reasonLabel = (r: string): string => (CLIENT_REASONS as Record<string, string>)[r] ?? (STUDIO_REASONS as Record<string, string>)[r] ?? 'Other';

/** What the customer reads for a moved step: plain words, never the studio's note. */
export const CUSTOMER_REASON: Record<DelayReasonKey, string> = {
  CLIENT_DELAY: 'Waiting on you.',
  STUDIO_DELAY: "The studio's own delay.",
  CLIENT_UNAVAILABLE: 'Moved to a day that suits you.',
  CLIENT_NOT_RESPONDING: 'Waiting to hear from you.',
  POSSESSION_LATE: 'Waiting for possession of the flat.',
  PAYMENT_PENDING: 'Waiting for the payment.',
  MANY_CHANGES: 'Your changes are being worked in.',
  DESIGNER_LEAVE: "The studio's own delay.",
  STUDIO_WORKLOAD: "The studio's own delay.",
  STUDIO_OTHER: "The studio's own delay.",
  HOLIDAY: 'Holidays.',
};

export const DELAY_NOTE_MAX = 500;

/**
 * A late step's tick needs a reason (DESIGN-PROCESS-PLAN.md Decision 6):
 * whose delay and why, filed on the Delays list for somebody to check. A
 * client's step is the client's delay by itself ("Client not responding")
 * when nobody says otherwise. A step on time needs nothing. `delay` is what
 * to file, or null.
 */
export function lateTickCheck(
  step: { plannedOn: string | null; responsible: string | null },
  today: string,
  reason: unknown,
  cal: StudioCalendar = EVERY_DAY,
): { ok: true; delay: { reason: DelayReasonKey; side: DelaySideName; days: number } | null } | { ok: false; error: string } {
  const days = step.plannedOn ? Math.max(0, workingDaysBetween(step.plannedOn, today, cal)) : 0;
  if (days === 0) return { ok: true, delay: null };
  if (isDelayReasonKey(reason)) return { ok: true, delay: { reason, side: sideOfReason(reason), days } };
  if (step.responsible === 'CLIENT') return { ok: true, delay: { reason: 'CLIENT_DELAY', side: 'CLIENT', days } };
  return { ok: false, error: `This step is ${days === 1 ? '1 day' : `${days} days`} late. Say whose delay: the client's or ours.` };
}

export interface StepDay {
  id: string;
  plannedOn: string | null;
  done: boolean;
}

export type MovePlan = { ok: true; days: number; moves: { id: string; from: string; to: string }[] } | { ok: false; error: string };

/**
 * Moving a design step to a later (or earlier) day: the step and every OPEN
 * step after it move by the same number of days (the days are linked), done
 * steps stay where they were. Refused for a ticked step or a day that is not
 * a day.
 */
export function planStepMove(steps: readonly StepDay[], stepId: string, to: string, cal: StudioCalendar = EVERY_DAY): MovePlan {
  if (!isDay(to)) return { ok: false, error: 'Pick the new day.' };
  const at = steps.findIndex((s) => s.id === stepId);
  if (at < 0) return { ok: false, error: 'That step is not on this plan any more. Reload the page.' };
  const step = steps[at]!;
  if (step.done) return { ok: false, error: 'This step is done; there is nothing to move.' };
  if (!step.plannedOn) return { ok: false, error: 'This step has no planned day to move.' };
  if (daysBetween(step.plannedOn, to) === 0) return { ok: false, error: 'That is the day it is planned already.' };
  // The step goes to the day picked; the open steps after it by the same working days (Monday off, 13 Nov 2026).
  const days = workingDaysBetween(step.plannedOn, to, cal);
  const moves = steps
    .slice(at)
    .filter((s, k) => (k === 0 || !s.done) && s.plannedOn)
    .map((s, k) => ({ id: s.id, from: s.plannedOn!, to: k === 0 ? to : shiftWorkingDays(s.plannedOn!, days, cal) }));
  return { ok: true, days: days === 0 ? daysBetween(step.plannedOn, to) : days, moves };
}

/**
 * A step ticked after its day (owner, 12 Nov 2026: "when a task is ticked
 * after delay the next steps should automatically calculate the new
 * completion deadline and planned date both"): every later step not ticked
 * yet moves later by the days it was late, so each keeps its gap to the one
 * before it. Steps already ticked never move. `days` 0 and no moves when the
 * tick is on time (or early), or the step has no planned day.
 */
export function lateTickShift(steps: readonly StepDay[], tickedId: string, today: string, cal: StudioCalendar = EVERY_DAY): { days: number; moves: { id: string; from: string; to: string }[] } {
  const at = steps.findIndex((s) => s.id === tickedId);
  const ticked = steps[at];
  if (!ticked?.plannedOn || !isDay(today)) return { days: 0, moves: [] };
  const days = workingDaysBetween(ticked.plannedOn, today, cal);
  if (days <= 0) return { days: 0, moves: [] };
  const moves = steps
    .slice(at + 1)
    .filter((s) => !s.done && s.plannedOn)
    .map((s) => ({ id: s.id, from: s.plannedOn!, to: shiftWorkingDays(s.plannedOn!, days, cal) }));
  return { days, moves };
}

/**
 * A step ticked before its day (owner, 12 Nov 2026: "it should change
 * according to the last task completed date"): every later step not ticked
 * yet comes forward by the days it was early, keeping its gap. Never into
 * the past: the move stops so no step lands before today. `days` is
 * negative (or 0 when nothing moves).
 */
export function earlyTickShift(steps: readonly StepDay[], tickedId: string, doneDay: string, today: string, cal: StudioCalendar = EVERY_DAY): { days: number; moves: { id: string; from: string; to: string }[] } {
  const at = steps.findIndex((s) => s.id === tickedId);
  const ticked = steps[at];
  if (!ticked?.plannedOn || !isDay(doneDay) || !isDay(today)) return { days: 0, moves: [] };
  const later = steps.slice(at + 1).filter((s) => !s.done && s.plannedOn);
  let days = workingDaysBetween(ticked.plannedOn, doneDay, cal);
  if (days >= 0 || later.length === 0) return { days: 0, moves: [] };
  // No step pulled before today.
  for (const s of later) days = Math.max(days, workingDaysBetween(s.plannedOn!, today, cal));
  if (days >= 0) return { days: 0, moves: [] };
  return { days, moves: later.map((s) => ({ id: s.id, from: s.plannedOn!, to: shiftWorkingDays(s.plannedOn!, days, cal) })) };
}

/** Whose move: the client's delay, ours, or a step done early (filed as rescheduled, never anyone's delay). */
export type ShiftSide = DelaySideName | 'EARLY';
const reasonOfSide = (side: ShiftSide) => (side === 'CLIENT' ? 'CUSTOMER_CHANGE' : side === 'STUDIO' ? 'STUDIO' : 'OTHER');

/**
 * The plan's dates after a late tick (owner, 12 Nov 2026: design end and
 * handover move too): the design stage's end and every later stage not
 * finished move by the same days, recorded as the client's change or our
 * delay, so the plan says whose days they are (project-rules.ts
 * `overallDelay`). Null when there is no design stage or nothing to move.
 */
export function lateTickPlanMove(stages: readonly RuleStage[], days: number, side: ShiftSide, cal: StudioCalendar = EVERY_DAY): StageMovePlan | null {
  // Later for a late tick; earlier (negative days) for one done early (owner, 12 Nov 2026: design end and handover too).
  if (days === 0 || (side !== 'EARLY' && days < 0)) return null;
  const design = stages.find((s) => s.kind === 'DESIGN');
  if (!design) return null;
  const r = planMove(stages, { stageId: design.id, field: 'PLANNED_END', to: shiftWorkingDays(design.plannedEnd, days, cal), reason: reasonOfSide(side), shiftLater: true }, cal);
  return r.ok ? r.plan : null;
}

// ── Unticking a design step (owner, 12 Nov 2026) ──────────────

export const UNTICK_REASON_MAX = 300;

/** An untick needs a short reason (owner, 12 Nov 2026), seen by the team only. */
export function checkUntickReason(raw: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (reason.length < 3) return { ok: false, error: 'Say why you are unticking it, like "Ticked by mistake".' };
  if (reason.length > UNTICK_REASON_MAX) return { ok: false, error: `Keep the reason under ${UNTICK_REASON_MAX} characters.` };
  return { ok: true, reason };
}

/** What a late tick moved, as kept on its `design.ticked` event; null when it moved nothing (on time, on hold, or an older tick). */
export interface TickUndo {
  days: number;
  side: ShiftSide;
  delayId: string | null;
  movedSteps: string[];
  planMoved: boolean;
}

export function readTickUndo(payload: unknown): TickUndo | null {
  if (!payload || typeof payload !== 'object') return null;
  const o = payload as Record<string, unknown>;
  const shift = o.shift && typeof o.shift === 'object' ? (o.shift as Record<string, unknown>) : null;
  const side = o.side === 'CLIENT' || o.side === 'STUDIO' || o.side === 'EARLY' ? o.side : null;
  if (!side) return null;
  const days = shift && typeof shift.days === 'number' ? shift.days : 0;
  return {
    days: Math.round(days),
    side,
    delayId: typeof o.delayId === 'string' ? o.delayId : null,
    movedSteps: shift && Array.isArray(shift.movedSteps) ? shift.movedSteps.filter((x): x is string => typeof x === 'string') : [],
    planMoved: shift?.planMoved === true,
  };
}

/**
 * Unticking puts back what the late tick moved: each step it moved that is
 * still open goes back by the same days. A step ticked since stays where it
 * is (its day is history now).
 */
export function untickStepMoves(steps: readonly StepDay[], undo: Pick<TickUndo, 'days' | 'movedSteps'>, cal: StudioCalendar = EVERY_DAY): { id: string; from: string; to: string }[] {
  if (undo.days === 0) return [];
  const moved = new Set(undo.movedSteps);
  return steps.filter((s) => moved.has(s.id) && !s.done && s.plannedOn).map((s) => ({ id: s.id, from: s.plannedOn!, to: shiftWorkingDays(s.plannedOn!, -undo.days, cal) }));
}

/** The design's end and every later stage back by the late tick's days, filed with the same side so the two moves cancel out. */
export function lateTickPlanUndo(stages: readonly RuleStage[], days: number, side: ShiftSide, cal: StudioCalendar = EVERY_DAY): StageMovePlan | null {
  if (days === 0) return null;
  const design = stages.find((s) => s.kind === 'DESIGN');
  if (!design) return null;
  const r = planMove(stages, { stageId: design.id, field: 'PLANNED_END', to: shiftWorkingDays(design.plannedEnd, -days, cal), reason: reasonOfSide(side), shiftLater: true }, cal);
  return r.ok ? r.plan : null;
}

/** Days a step is late on `today`: past its planned day and still open. 0 when not late. */
export function lateDays(step: { plannedOn: string | null; done: boolean }, today: string, cal: StudioCalendar = EVERY_DAY): number {
  if (step.done || !step.plannedOn) return 0;
  return Math.max(0, workingDaysBetween(step.plannedOn, today, cal));
}

// ── Drawings and the client's answers ─────────────────────────

export const DESIGN_KINDS = {
  LAYOUT_2D: '2D layout',
  FURNITURE: 'Furniture layout',
  RENDER_3D: '3D & renders',
  WORKING: 'Working drawings',
  VALIDATION: 'Validation drawings',
  SITE_PHOTO: 'Site photo',
  CATALOGUE: 'Catalogue to choose from',
  /* Project documents (24 Oct 2026; DESIGN-PROCESS-PLAN.md §3; documents.ts). */
  ELECTRICAL: 'Electrical drawings & quotation',
  MATERIAL_LIST: 'Material list',
  CUT_LIST: 'Factory cut list',
} as const;
export type DesignKind = keyof typeof DESIGN_KINDS;
export const isDesignKind = (v: unknown): v is DesignKind => typeof v === 'string' && v in DESIGN_KINDS;

/**
 * The kinds the client is asked to approve: the layouts, the 3D, and the
 * working drawings (the design process, 24 Oct 2026: working drawings are
 * approved by the client before they are final). Site photos are not.
 */
export const FOR_APPROVAL: readonly DesignKind[] = ['LAYOUT_2D', 'FURNITURE', 'RENDER_3D', 'WORKING', 'VALIDATION', 'ELECTRICAL', 'CATALOGUE'];

/** Which client approval step a drawing's approval ticks (DESIGN-PROCESS-PLAN.md Decision 4). */
export function approvalKindOfDrawing(kind: string | null | undefined): ApprovalKind | null {
  if (kind === 'LAYOUT_2D' || kind === 'FURNITURE') return 'LAYOUT_2D';
  if (kind === 'RENDER_3D') return 'RENDER_3D';
  if (kind === 'WORKING') return 'WORKING';
  if (kind === 'VALIDATION') return 'VALIDATION';
  return null;
}
export const asksApproval = (k: string | null | undefined): boolean => (FOR_APPROVAL as readonly string[]).includes(k ?? '');

export const ROOM_MAX = 60;
export const COMMENT_MAX = 1000;
export const COMMENT_MIN = 3;
/** After this many days without an answer, the studio sees the reminder line. */
export const REMIND_AFTER_DAYS = 3;

export interface DrawingDoc {
  id: string;
  title: string;
  designKind: string | null;
  room: string | null;
  version: number;
  supersedesId: string | null;
  sharedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
}

export interface Answer {
  documentId: string;
  verdict: 'APPROVED' | 'CHANGES';
  comment: string | null;
  at: Date;
}

export type DrawingState = 'draft' | 'waiting' | 'approved' | 'changes' | 'shared';

export interface Drawing {
  /** The newest version's id. */
  id: string;
  title: string;
  kind: DesignKind;
  room: string | null;
  version: number;
  /** Versions shared before this one: the revisions so far. */
  revisions: number;
  state: DrawingState;
  sharedAt: Date | null;
  /** The client's last answer on this version. */
  answer: Answer | null;
  /** The comment that asked for this version: the last answer on the version before. */
  askedFor: string | null;
}

/**
 * Each drawing as one line: the newest live version of its chain, its state
 * and the client's last answer on that version. Drafts show as drafts (the
 * studio's list); a shared drawing for approval waits until the client
 * answers; working drawings and photos are just shared.
 */
export function drawingsOf(docs: readonly DrawingDoc[], answers: readonly Answer[]): Drawing[] {
  const design = docs.filter((d) => isDesignKind(d.designKind) && !d.deletedAt);
  const replaced = new Set(design.map((d) => d.supersedesId).filter((x): x is string => Boolean(x)));
  const byId = new Map(design.map((d) => [d.id, d]));
  const lastAnswer = (id: string): Answer | null =>
    answers.filter((a) => a.documentId === id).reduce<Answer | null>((best, a) => (!best || a.at.getTime() >= best.at.getTime() ? a : best), null);
  return design
    .filter((d) => !replaced.has(d.id))
    .map((d) => {
      const answer = lastAnswer(d.id);
      const before = d.supersedesId ? byId.get(d.supersedesId) : undefined;
      const prior = before ? lastAnswer(before.id) : null;
      const kind = d.designKind as DesignKind;
      const state: DrawingState = !d.sharedAt ? 'draft' : !asksApproval(kind) ? 'shared' : answer ? (answer.verdict === 'APPROVED' ? 'approved' : 'changes') : 'waiting';
      return {
        id: d.id,
        title: d.title,
        kind,
        room: d.room,
        version: d.version,
        revisions: Math.max(0, d.version - 1),
        state,
        sharedAt: d.sharedAt,
        answer,
        askedFor: prior?.verdict === 'CHANGES' ? prior.comment : null,
      };
    })
    .sort((a, b) => (a.room ?? '').localeCompare(b.room ?? '') || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));
}

/** May the client answer this drawing? Only its newest shared version, only one asking approval, and a comment with changes. */
export function checkAnswer(
  doc: { id: string; designKind: string | null; sharedAt: Date | null; deletedAt: Date | null },
  newerExists: boolean,
  verdict: unknown,
  comment: unknown,
): { ok: true; verdict: 'APPROVED' | 'CHANGES'; comment: string | null } | { ok: false; error: string } {
  if (!doc.sharedAt || doc.deletedAt || !asksApproval(doc.designKind)) return { ok: false, error: 'That drawing is not waiting for your answer.' };
  if (newerExists) return { ok: false, error: 'There is a newer version of this drawing. Answer that one.' };
  if (verdict !== 'APPROVED' && verdict !== 'CHANGES') return { ok: false, error: 'Approve it, or say what to change.' };
  const text = typeof comment === 'string' ? comment.replace(/\r\n/g, '\n').trim() : '';
  if (text.length > COMMENT_MAX) return { ok: false, error: `Keep it under ${COMMENT_MAX} characters.` };
  if (verdict === 'CHANGES' && text.length < COMMENT_MIN) return { ok: false, error: 'Say what you would like changed.' };
  return { ok: true, verdict, comment: text || null };
}

/** Days a shared drawing has waited for an answer; 0 when it is not waiting. */
export function waitingDays(d: Pick<Drawing, 'state' | 'sharedAt'>, now: Date): number {
  if (d.state !== 'waiting' || !d.sharedAt) return 0;
  return Math.max(0, Math.floor((now.getTime() - d.sharedAt.getTime()) / 86_400_000));
}

/** The line a designer may copy into their own WhatsApp. We never send it. */
export function reminderText(customerFirst: string, drawing: Pick<Drawing, 'title' | 'room'>, studio: string): string {
  const what = drawing.room ? `the ${drawing.title} for the ${drawing.room}` : `the ${drawing.title}`;
  return `Hi ${customerFirst}, a gentle reminder: ${what} is waiting for your approval in the One Interiors app. Tell us if you would like any changes. — ${studio}`;
}

// ── Site visits and measurements ─────────────────────────────

export const PURPOSE_MAX = 80;
export const VISIT_NOTE_MAX = 500;

export function checkVisit(input: { day: unknown; time: unknown; purpose: unknown }, today: string): { ok: true; day: string; time: string; purpose: string } | { ok: false; error: string } {
  if (!isDay(input.day)) return { ok: false, error: 'Pick the day of the visit.' };
  if (typeof input.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) return { ok: false, error: 'Pick the time of the visit.' };
  if (daysBetween(today, input.day) < -30) return { ok: false, error: 'That day is more than a month ago.' };
  const purpose = typeof input.purpose === 'string' ? input.purpose.replace(/\s+/g, ' ').trim() : '';
  if (purpose.length < 2) return { ok: false, error: 'Say what the visit is for, like "Measurement".' };
  if (purpose.length > PURPOSE_MAX) return { ok: false, error: `Keep it under ${PURPOSE_MAX} characters.` };
  return { ok: true, day: input.day, time: input.time, purpose };
}

const MM_PER_FOOT = 304.8;
/** The tallest room size we take: 100 ft. */
const MAX_MM = 30_480;

/**
 * A length as typed on site, in millimetres: `10.5` (feet), `10'6`, `10' 6"`,
 * `10 ft 6 in`, `3200mm`, `3.2m`. Empty is null (not measured); anything else
 * is NaN.
 */
export function parseLength(raw: unknown): number | null {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : typeof raw === 'number' ? String(raw) : '';
  if (!s) return null;
  let mm: number;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*mm$/))) mm = Number(m[1]);
  else if ((m = s.match(/^(\d+(?:\.\d+)?)\s*m$/))) mm = Number(m[1]) * 1000;
  else if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)?\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)?)?$/))) {
    const feet = Number(m[1]);
    const inches = m[2] ? Number(m[2]) : 0;
    if (inches >= 12) return Number.NaN;
    mm = feet * MM_PER_FOOT + inches * 25.4;
  } else return Number.NaN;
  if (!Number.isFinite(mm) || mm <= 0 || mm > MAX_MM) return Number.NaN;
  return Math.round(mm);
}

/** Millimetres as feet and inches, the way site people say it: 3200 → 10' 6". */
export function formatLength(mm: number | null | undefined): string {
  if (!mm || mm <= 0) return '—';
  const inches = Math.round(mm / 25.4);
  const ft = Math.floor(inches / 12);
  const inch = inches % 12;
  return inch ? `${ft}' ${inch}"` : `${ft}'`;
}

export interface MeasureInput {
  room: unknown;
  length: unknown;
  width: unknown;
  height: unknown;
  note?: unknown;
}

export const MEASURE_ROWS_MAX = 40;

export function checkMeasurements(rows: readonly MeasureInput[]): { ok: true; rows: { room: string; lengthMm: number | null; widthMm: number | null; heightMm: number | null; note: string | null }[] } | { ok: false; error: string } {
  if (rows.length > MEASURE_ROWS_MAX) return { ok: false, error: `Up to ${MEASURE_ROWS_MAX} rooms.` };
  const out = [];
  for (const [i, r] of rows.entries()) {
    const room = typeof r.room === 'string' ? r.room.replace(/\s+/g, ' ').trim() : '';
    const sizes = [r.length, r.width, r.height].map(parseLength);
    if (!room && sizes.every((x) => x === null)) continue; // an empty row
    if (room.length < 2) return { ok: false, error: `Name the room on row ${i + 1}.` };
    if (room.length > ROOM_MAX) return { ok: false, error: `Keep the room name on row ${i + 1} under ${ROOM_MAX} characters.` };
    if (sizes.some((x) => x !== null && Number.isNaN(x))) return { ok: false, error: `Row ${i + 1}: type sizes in feet, like 10.5 or 10'6".` };
    const note = typeof r.note === 'string' ? r.note.trim().slice(0, 200) : '';
    out.push({ room, lengthMm: sizes[0] ?? null, widthMm: sizes[1] ?? null, heightMm: sizes[2] ?? null, note: note || null });
  }
  return { ok: true, rows: out };
}

// ── A designer's load ─────────────────────────────────────────

export interface LoadProject {
  /** Minutes of the designer's own steps still open on this project (in scope, not ticked). */
  leftMin: number;
  /** Of those, the minutes on steps planned up to the last day of the load window, late ones included (`designerMinutesDue`). */
  dueMin: number;
}

/** How far ahead the load looks: the next 30 days. */
export const LOAD_WINDOW_DAYS = 30;

/** The last day of the load window: today and the 29 days after it. */
export const loadWindowEnd = (today: string): string => addDays(today, LOAD_WINDOW_DAYS - 1);

/**
 * A designer's load (owner, 5 Dec 2026: "only calculate the hrs for the task
 * that are due or deadlined for that timeline"). The hours of the designer's
 * open steps planned up to the last day of the next 30 days (already late
 * ones included: they are still to do) are added up and set against the
 * designer's working hours in those 30 days (studio calendar ×
 * DESIGNER_DAY_HOURS). A step waiting on a payment still counts (owner,
 * 5 Dec 2026: "even if the payment is pending it should calculate hrs");
 * steps planned later or with no date do not. `leftHours` is still every open hour.
 */
export function designerLoad(
  projects: readonly LoadProject[],
  today: string,
  cal: StudioCalendar = DEFAULT_CALENDAR,
): { open: number; leftHours: number; loadHours: number; capacityHours: number; pct: number } {
  const from = addDays(today, -1); // workingDaysBetween counts after `from`: today is included
  const windowDays = Math.max(1, workingDaysBetween(from, loadWindowEnd(today), cal));
  let left = 0;
  let due = 0;
  for (const p of projects) {
    left += Math.max(0, p.leftMin);
    due += Math.max(0, p.dueMin);
  }
  const capacityHours = windowDays * DESIGNER_DAY_HOURS;
  return { open: projects.length, leftHours: Math.round(left / 60), loadHours: Math.round(due / 60), capacityHours, pct: Math.round((due * 100) / (capacityHours * 60)) };
}

type LoadStep = { responsible: string | null; effortMin: number | null; inScope: boolean; done: boolean };

/** Older projects' steps carry no effort: the default process's designer hours for the flat size stand in. */
const noEffort = (steps: readonly LoadStep[]) => steps.length > 0 && steps.every((s) => s.effortMin === null);
const fallbackMin = (bhk: number | null, designPct: number) =>
  Math.round(HAUSPIRE_DESIGN.filter((t) => t.responsible === 'DESIGNER').reduce((a, t) => a + scaledEffort(t.effortMin, bhk), 0) * (1 - Math.min(100, Math.max(0, designPct)) / 100));

/**
 * The designer's minutes still open on one project: the effort on each
 * in-scope, unticked designer step. Older projects whose steps carry no
 * effort read the default process's designer hours for the flat size,
 * less the share of design already done.
 */
export function designerMinutesLeft(steps: readonly LoadStep[], bhk: number | null, designPct: number): number {
  if (noEffort(steps)) return fallbackMin(bhk, designPct);
  return steps.reduce((a, s) => a + (s.responsible === 'DESIGNER' && s.inScope && !s.done && s.effortMin ? Math.max(0, s.effortMin) : 0), 0);
}

/**
 * The designer's open minutes on one project that fall due by `lastDay`: steps
 * planned on or before it (late ones too, and those waiting on a payment). Older
 * projects with no effort on their steps: the stand-in hours, shared equally
 * over the open steps, for those dated by `lastDay`.
 */
export function designerMinutesDue(
  steps: readonly (LoadStep & { plannedOn: string | null })[],
  bhk: number | null,
  designPct: number,
  lastDay: string,
): number {
  const dueBy = (s: { plannedOn: string | null }) => s.plannedOn !== null && s.plannedOn <= lastDay;
  if (noEffort(steps)) {
    const open = steps.filter((s) => s.inScope && !s.done);
    if (open.length === 0) return 0;
    return Math.round((fallbackMin(bhk, designPct) * open.filter(dueBy).length) / open.length);
  }
  return steps.reduce((a, s) => a + (s.responsible === 'DESIGNER' && s.inScope && !s.done && s.effortMin && dueBy(s) ? Math.max(0, s.effortMin) : 0), 0);
}

/** Open steps due in the next 7 days (today included) and those already late. A step waiting on a payment is neither. */
export function dueAndLate(steps: readonly { plannedOn: string | null; done: boolean; inScope: boolean; lockedBy?: string | null }[], today: string): { due: number; late: number } {
  let due = 0;
  let late = 0;
  for (const s of steps) {
    if (s.done || !s.inScope || !s.plannedOn || s.lockedBy) continue;
    const d = daysBetween(today, s.plannedOn);
    if (d < 0) late += 1;
    else if (d <= 6) due += 1;
  }
  return { due, late };
}
