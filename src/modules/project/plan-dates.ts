/**
 * Changing an execution plan's dates (owner and the execution team, 17 and 24
 * Dec 2026). Pure: days are 'YYYY-MM-DD', counted in the studio's working
 * days; plan-edit.ts writes the result and the Plan tab previews it. Tested in
 * tests/plan-dates.test.ts.
 *
 * Owner, 24 Dec 2026: "it shouldn't move the whole plan … it should add those
 * days into its total amount of days, then reallocate the amount of days to
 * each stage according to their weightage". So a start never slides:
 *
 * - **A new handover date** (`spreadHandover`): execution's start stays; the
 *   working days from then (or today) to the new day are shared out again over
 *   every open step and stage by weight.
 * - **A stage's new end** (`stretchStage`): its start stays; its open steps
 *   share the stage's new days by weight; every later stage moves by the
 *   working days its end moved.
 * - **A step that takes N days** (`shiftAfter`, `pushFromStep`): the step
 *   takes them; only what comes after it moves, by N working days.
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
  /** Its weight in basis points: days are shared by it. Missing = every step alike. */
  weightBp?: number;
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

const isDayText = (to: string) => /^\d{4}-\d{2}-\d{2}$/.test(to) && !Number.isNaN(Date.parse(`${to}T00:00:00Z`));

/**
 * The days from `from` to `to` shared out by weight: each step lands where its
 * running share of the weight falls. `at(c)` is the day a running weight `c`
 * reaches; `total` is the whole weight. Steps without a weight share alike.
 */
function byWeight(list: readonly PlanStepDay[], from: string, to: string, cal: StudioCalendar) {
  const w = (s: PlanStepDay) => (list.some((x) => (x.weightBp ?? 0) > 0) ? Math.max(0, s.weightBp ?? 0) : 1);
  const total = list.reduce((a, s) => a + w(s), 0);
  const span = Math.max(0, workingDaysBetween(from, to, cal));
  const at = (c: number): string => {
    if (total <= 0 || span === 0) return from;
    const x = shiftWorkingDays(from, Math.round((c * span) / total), cal);
    return x > to ? to : x;
  };
  const days = new Map<string, string>();
  let c = 0;
  for (const s of list) {
    c += w(s);
    days.set(s.id, at(c));
  }
  return { w, total, at, days };
}

/** Open, in-scope, dated steps of these stages, in plan order: what a move shares days over. */
const openSteps = (steps: readonly PlanStepDay[], ids: ReadonlySet<string>) => steps.filter((s) => ids.has(s.stageId) && !s.done && s.inScope && s.day);

/** A step's shared day kept inside its stage's dates: never before its start or after its end. */
const inside = (day: string | undefined, r: { start: string; end: string } | undefined): string | undefined =>
  day === undefined || !r ? day : day < r.start ? r.start : day > r.end ? r.end : day;

/**
 * The handover on a new day (owner, 24 Dec 2026): execution's start stays, and
 * the working days from then — or from today, once it has started — to the new
 * day are shared out again over every open step by its weight. Each open stage
 * covers its own steps' share; one already started keeps its start.
 */
export function spreadHandover(stages: readonly RuleStage[], steps: readonly PlanStepDay[], to: string, today: string, cal: StudioCalendar): { ok: true; plan: DatesPlan } | { ok: false; error: string } {
  const hand = handoverStage(stages);
  if (!hand || hand.kind === 'DESIGN') return { ok: false, error: 'This project has no handover on its plan.' };
  if (hand.actualEnd !== null) return { ok: false, error: 'The handover is done already.' };
  if (!isDayText(to)) return { ok: false, error: 'Pick the new handover date.' };
  if (to === hand.plannedEnd) return { ok: false, error: 'That is already the handover date.' };
  if (to <= today) return { ok: false, error: 'Pick a handover date after today.' };
  const first = stages.find((s) => s.kind !== 'DESIGN')!;
  const from = onWorkingDay(later(today, first.plannedStart), cal);
  if (to <= from) return { ok: false, error: 'The handover must come after execution starts.' };
  const open = stages.filter((s) => s.kind !== 'DESIGN' && s.actualEnd === null);
  const list = openSteps(steps, new Set(open.map((s) => s.id)));
  const share = byWeight(list, from, to, cal);
  // Each open stage: from where the weight before its steps falls to where its last step's does.
  const range = new Map<string, { start: string; end: string }>();
  let c = 0;
  for (const s of open) {
    const mine = list.filter((x) => x.stageId === s.id);
    const before = c;
    c += mine.reduce((a, x) => a + share.w(x), 0);
    const end = s === hand ? to : share.at(c);
    const begin = before === 0 ? from : c > before ? share.at(before) : end;
    // A stage starts the working day after the weight before it is used up, never after its own end.
    const next = before > 0 && c > before ? shiftWorkingDays(begin, 1, cal) : begin;
    range.set(s.id, { start: s.plannedStart <= from ? s.plannedStart : next > end ? end : next, end });
  }
  const plan = collect(stages, steps, { start: (s) => range.get(s.id)?.start ?? s.plannedStart, end: (s) => range.get(s.id)?.end ?? s.plannedEnd, step: (s) => inside(share.days.get(s.id), range.get(s.stageId)) ?? s.day }, cal);
  return { ok: true, plan: handoverFirst(plan) };
}

/**
 * A stage's end on a new day (owner, 24 Dec 2026): its start stays, its open
 * steps share its days again by weight (from today, once it has started), and
 * every later stage and step moves by the working days its end moved.
 */
export function stretchStage(stages: readonly RuleStage[], steps: readonly PlanStepDay[], stageId: string, to: string, today: string, cal: StudioCalendar): { ok: true; plan: DatesPlan; days: number } | { ok: false; error: string } {
  const si = stages.findIndex((s) => s.id === stageId);
  const st = stages[si];
  if (!st) return { ok: false, error: 'That stage is not on this plan any more. Reload the page.' };
  if (st.kind === 'DESIGN') return { ok: false, error: 'Move the design’s dates on the Design tab.' };
  if (st.actualEnd !== null) return { ok: false, error: `${st.name} is done, so its dates stay.` };
  if (!isDayText(to)) return { ok: false, error: 'Pick the new end date.' };
  if (to === st.plannedEnd) return { ok: false, error: 'That is already its end date.' };
  if (to < st.plannedStart) return { ok: false, error: `${st.name} cannot end before it starts (${st.plannedStart}).` };
  if (to < today) return { ok: false, error: 'Pick an end date from today on.' };
  const from = onWorkingDay(later(today, st.plannedStart), cal);
  const share = byWeight(openSteps(steps, new Set([st.id])), from > to ? to : from, to, cal);
  const n = to > st.plannedEnd ? workingDaysBetween(st.plannedEnd, to, cal) : -workingDaysBetween(to, st.plannedEnd, cal);
  const move = (day: string): string => (n >= 0 ? shiftWorkingDays(day, n, cal) : day <= today ? day : later(shiftWorkingDays(day, n, cal), today));
  const idx = new Map(stages.map((s, i) => [s.id, i]));
  const plan = collect(
    stages,
    steps,
    {
      start: (s) => (idx.get(s.id)! > si ? move(s.plannedStart) : s.plannedStart),
      end: (s) => (s === st ? to : idx.get(s.id)! > si ? move(s.plannedEnd) : s.plannedEnd),
      step: (s) => (s.stageId === st.id ? (share.days.get(s.id) ?? s.day) : idx.get(s.stageId)! > si ? move(s.day!) : s.day),
    },
    cal,
  );
  return { ok: true, plan: handoverFirst(plan), days: n };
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
  if (!isDayText(to)) return { ok: false, error: 'Pick the new day.' };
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
