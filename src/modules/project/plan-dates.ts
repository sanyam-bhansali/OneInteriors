/**
 * Changing an execution plan's dates (owner and the execution team, 17 Dec
 * 2026). Pure: days are 'YYYY-MM-DD', counted in the studio's working days;
 * plan-edit.ts writes the result and the Plan tab previews it. Tested in
 * tests/plan-dates.test.ts.
 *
 * - **A new handover date** (`spreadHandover`): every open step and stage
 *   moves in proportion, from today to the new day. An overdue step is
 *   planned again from today, so the project is on the new plan.
 * - **A step that takes N days** (`shiftAfter`): only what comes after it
 *   moves, by N working days. The steps before it keep their dates.
 * - **A step taken out** (`stepGap`, then `shiftAfter` with minus that): the
 *   days it took come off the plan.
 *
 * A ticked step, a finished stage and the design stage never move.
 */

import type { DateField, RuleStage } from './project-rules';
import { handoverStage } from './project-rules';
import { daysBetween, onWorkingDay, shiftWorkingDays, workingDaysBetween, type StudioCalendar } from './working-days';

/** A step in plan order (stage by stage). */
export interface PlanStepDay {
  id: string;
  stageId: string;
  done: boolean;
  inScope: boolean;
  day: string | null;
}

export interface DatesPlan {
  /** One row per stage date that changes; the first is what the customer's sentence leads with. */
  rows: { stageId: string; field: DateField; from: string; to: string }[];
  stages: { stageId: string; plannedStart: string; plannedEnd: string }[];
  steps: { id: string; day: string }[];
  /** Working days the handover moved (negative = earlier). */
  handoverDays: number;
}

/** A day may be added or a handover moved this far at most. */
export const STEP_DAYS_MAX = 120;

const later = (a: string, b: string) => (a > b ? a : b);

function collect(stages: readonly RuleStage[], steps: readonly PlanStepDay[], move: { start: (s: RuleStage) => string; end: (s: RuleStage) => string; step: (s: PlanStepDay) => string | null }, cal: StudioCalendar): DatesPlan {
  const hand = handoverStage(stages);
  const rows: DatesPlan['rows'] = [];
  const out: DatesPlan['stages'] = [];
  let handoverDays = 0;
  for (const s of stages) {
    if (s.kind === 'DESIGN' || s.actualEnd !== null) continue;
    const start = move.start(s);
    const end = later(move.end(s), start);
    if (start === s.plannedStart && end === s.plannedEnd) continue;
    out.push({ stageId: s.id, plannedStart: start, plannedEnd: end });
    if (start !== s.plannedStart) rows.push({ stageId: s.id, field: 'PLANNED_START', from: s.plannedStart, to: start });
    if (end !== s.plannedEnd) rows.push({ stageId: s.id, field: s === hand ? 'HANDOVER' : 'PLANNED_END', from: s.plannedEnd, to: end });
    if (s === hand) handoverDays = workingDaysBetween(s.plannedEnd, end, cal);
  }
  const moved: DatesPlan['steps'] = [];
  for (const st of steps) {
    if (st.done || !st.day) continue;
    const day = move.step(st);
    if (day && day !== st.day) moved.push({ id: st.id, day });
  }
  return { rows, stages: out, steps: moved, handoverDays };
}

/** The customer reads the handover first when it moved. */
const handoverFirst = (p: DatesPlan): DatesPlan => ({ ...p, rows: [...p.rows.filter((r) => r.field === 'HANDOVER'), ...p.rows.filter((r) => r.field !== 'HANDOVER')] });

/**
 * The handover on a new day, with everything still open spread in proportion
 * between now (or the day execution starts) and that day. Pass every step: the
 * earliest open one, when overdue, is where the old plan is measured from.
 */
export function spreadHandover(stages: readonly RuleStage[], steps: readonly PlanStepDay[], to: string, today: string, cal: StudioCalendar): { ok: true; plan: DatesPlan } | { ok: false; error: string } {
  const hand = handoverStage(stages);
  if (!hand || hand.kind === 'DESIGN') return { ok: false, error: 'This project has no handover on its plan.' };
  if (hand.actualEnd !== null) return { ok: false, error: 'The handover is done already.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || Number.isNaN(Date.parse(`${to}T00:00:00Z`))) return { ok: false, error: 'Pick the new handover date.' };
  if (to === hand.plannedEnd) return { ok: false, error: 'That is already the handover date.' };
  if (to <= today) return { ok: false, error: 'Pick a handover date after today.' };
  const first = stages.find((s) => s.kind !== 'DESIGN')!;
  const from = onWorkingDay(later(today, first.plannedStart), cal);
  if (to <= from) return { ok: false, error: 'The handover must come after execution starts.' };
  // Where the old plan stands: the earliest thing still open, when that is already overdue.
  const open = stages.filter((s) => s.kind !== 'DESIGN' && s.actualEnd === null);
  const openIds = new Set(open.map((s) => s.id));
  const overdue = [...open.map((s) => s.plannedEnd), ...steps.filter((s) => openIds.has(s.stageId) && !s.done && s.inScope && s.day).map((s) => s.day!)];
  const was = overdue.reduce((a, d) => (d < a ? d : a), from);
  const span = workingDaysBetween(was, hand.plannedEnd, cal);
  const room = workingDaysBetween(from, to, cal);
  const at = (day: string): string => {
    if (day <= was) return from;
    if (span <= 0) return to;
    if (day >= hand.plannedEnd) return to;
    const x = shiftWorkingDays(from, Math.round((workingDaysBetween(was, day, cal) * room) / span), cal);
    return x > to ? to : x;
  };
  const plan = collect(stages, steps, { start: (s) => (s.plannedStart <= from && s === open[0] ? s.plannedStart : at(s.plannedStart)), end: (s) => (s === hand ? to : at(s.plannedEnd)), step: (s) => at(s.day!) }, cal);
  return { ok: true, plan: handoverFirst(plan) };
}

/**
 * Everything after a place in the plan, moved by `n` working days: the open
 * steps after `index` in `steps`, the end of that stage, and every later stage.
 * Moving earlier never takes a day before today.
 */
export function shiftAfter(stages: readonly RuleStage[], steps: readonly PlanStepDay[], stageId: string, index: number, n: number, today: string, cal: StudioCalendar): DatesPlan {
  const si = stages.findIndex((s) => s.id === stageId);
  const move = (day: string): string => {
    if (n >= 0) return shiftWorkingDays(day, n, cal);
    return day <= today ? day : later(shiftWorkingDays(day, n, cal), today);
  };
  const place = new Map(steps.map((s, i) => [s.id, i]));
  const plan =
    n === 0 || si < 0
      ? { rows: [], stages: [], steps: [], handoverDays: 0 }
      : collect(
          stages,
          steps,
          {
            start: (s) => (stages.indexOf(s) > si ? move(s.plannedStart) : s.plannedStart),
            end: (s) => (stages.indexOf(s) >= si ? move(s.plannedEnd) : s.plannedEnd),
            step: (s) => (place.get(s.id)! > index ? move(s.day!) : s.day),
          },
          cal,
        );
  return handoverFirst(plan);
}

/**
 * The working days a step takes on the plan: from the latest day before it to
 * its own. 0 for a step done alongside others, so taking it out saves nothing.
 */
export function stepGap(stages: readonly RuleStage[], steps: readonly PlanStepDay[], stepId: string, cal: StudioCalendar): number {
  const i = steps.findIndex((s) => s.id === stepId);
  const st = steps[i];
  if (!st?.day) return 0;
  const exec = stages.find((s) => s.kind !== 'DESIGN');
  const design = new Set(stages.filter((s) => s.kind === 'DESIGN').map((s) => s.id));
  const before = steps.slice(0, i).filter((s) => s.inScope && s.day && !design.has(s.stageId)).reduce((a, s) => later(a, s.day!), exec?.plannedStart ?? st.day);
  return daysBetween(before, st.day) <= 0 ? 0 : workingDaysBetween(before, st.day, cal);
}

/** A step's weight from the days it takes: the same share of the in-scope weight as its days are of execution's. */
export function weightForDays(days: number, totalWeightBp: number, stages: readonly RuleStage[], cal: StudioCalendar): number {
  const exec = stages.filter((s) => s.kind !== 'DESIGN');
  const hand = handoverStage(stages);
  if (days <= 0 || exec.length === 0 || !hand) return 0;
  const span = Math.max(1, workingDaysBetween(exec[0]!.plannedStart, hand.plannedEnd, cal));
  return Math.min(10_000, Math.max(1, Math.round((totalWeightBp * days) / span)));
}

/**
 * A step's own new day (owner, 18 Dec 2026): everything after it moves by the
 * same working days (as `shiftAfter`), the stage's end and the handover too.
 * Later pushes; earlier pulls, never to a day before today and never before
 * its stage starts.
 */
export function checkStepDay(stage: Pick<RuleStage, 'name' | 'plannedStart' | 'plannedEnd'>, from: string | null, to: string): { ok: true } | { ok: false; error: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || Number.isNaN(Date.parse(`${to}T00:00:00Z`))) return { ok: false, error: 'Pick the new day.' };
  if (to < stage.plannedStart) return { ok: false, error: `${stage.name} starts ${stage.plannedStart}. Pick a day from then on.` };
  if (!from && to > stage.plannedEnd) return { ok: false, error: `Keep the day inside ${stage.name}.` };
  return { ok: true };
}

/** A step on a new day: it goes to `to` and everything after it moves by the same working days (negative = earlier). Null when no working day changes. */
export function pushFromStep(stages: readonly RuleStage[], steps: readonly PlanStepDay[], stepId: string, to: string, today: string, cal: StudioCalendar): { days: number; plan: DatesPlan } | null {
  const i = steps.findIndex((s) => s.id === stepId);
  const st = steps[i];
  if (!st?.day || to === st.day) return null;
  const days = to > st.day ? workingDaysBetween(st.day, to, cal) : -workingDaysBetween(to, st.day, cal);
  if (days === 0) return null;
  const plan = shiftAfter(stages, steps, st.stageId, i, days, today, cal);
  return { days, plan: { ...plan, steps: [{ id: st.id, day: to }, ...plan.steps] } };
}
