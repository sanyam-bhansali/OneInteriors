/**
 * Hauspire's execution steps, with their default weights and planned days
 * (owner, 11 Oct 2026; docs/studio-workspace/STEP-TRACKER.md). Every new
 * project's plan starts from this list (portal/quote-to-plan.ts); the studio
 * may rename, re-weight, add, remove or mark steps not in scope afterwards.
 * Pure data, tested in tests/step-template.test.ts.
 *
 * - **Stage kinds** stay the five we read everywhere; the sheet's sections
 *   become step **groups** inside a stage (stored in the item's `room`
 *   column).
 * - **Weights** are basis points (10 000 = 100%) and sum to exactly 10 000.
 * - **Sheet days** are the "Expected date" of each step on the sheet the
 *   template was taken from (start 17 Jul 2026, handover 4 Nov 2026). They
 *   are never shown: step-rules.ts `spreadStepDays` turns them into each
 *   step's planned day inside its own project's stage window.
 * - **Milestones** (owner, 12 Oct 2026; docs/studio-os/CUSTOMER-MILESTONES.md):
 *   2–3 starred steps per stage are what the customer sees under it. The
 *   studio stars or unstars any step on a project's Plan tab; these are the
 *   defaults a new plan starts with (and the migration's backfill, by name).
 */

import type { PlanKind } from '@/modules/portal/tracker';

export interface TemplateStep {
  kind: PlanKind;
  group: string;
  label: string;
  /** Basis points of the whole project. */
  weightBp: number;
  /** The step's expected day on the source sheet, 'YYYY-MM-DD'. */
  sheetDay: string;
  /** Starred by default: one of the stage's milestones the customer sees. */
  milestone: boolean;
}

/**
 * The project closure step (owner, 13 Nov 2026): since the team's list (18 Dec 2026) it is "Final payment
 * closure", after the provisional handover, and it cannot be ticked until the handover payment is in
 * (studio-crews/exec-gates.ts). Its tick box shows the payments still due (closure-due.ts). It does not move
 * the project's lifecycle (the provisional handover does).
 */
export const PROJECT_CLOSURE_STEP = 'Final payment closure';
/** The older name, on projects planned before the team's list (18 Dec 2026). */
const OLD_CLOSURE_STEP = 'project closure';
/** Is this step the project closure? By name, as every template step is matched (lifecycle-rules.ts does the same). */
export const isProjectClosureStep = (label: string): boolean => {
  const l = label.trim().toLowerCase();
  return l === PROJECT_CLOSURE_STEP.toLowerCase() || l === OLD_CLOSURE_STEP;
};

/** The sheet's first day: where every offset counts from. */
export const SHEET_START = '2026-07-17';
/** The sheet's handover. */
export const SHEET_HANDOVER = '2026-11-04';

type Days = readonly [number, number, number];
interface Row extends TemplateStep {
  /** The step's day from the start of execution in the 45-, 60- and 70-day trackers (see below). */
  tracker: Days | null;
}

/** `star`: the client sees it ("Show to client" on the team's sheet). */
const step = (kind: PlanKind, group: string, label: string, pct: number, sheetDay: string, tracker: Days | null, star = false): Row => ({
  kind,
  group,
  label,
  weightBp: Math.round(pct * 100),
  sheetDay,
  milestone: star,
  tracker,
});

const S1 = 'Stage 1';
const S2A = 'Stage 2A';
const S2B = 'Stage 2B';
const S3 = 'Stage 3';
const Y = true;

/**
 * The execution team's list (owner, 18 Dec 2026, their sheet "Stage 1 / 2A /
 * 2B / 3" with "Show to client"): 48 steps, and a site inventory check after
 * the provisional handover (20 Dec 2026). Stage 3 is split over our
 * finishing and handover stages. The sheet gave no weights or days: each
 * stage keeps the share it had (civil 23%, carpentry 47%, finishing 17%,
 * handover 11%), each step takes the weight and days of the step it replaces,
 * and a new step a small share beside its neighbours. In the sheet's order;
 * stage order follows `PLAN_KINDS`.
 */
const ROWS: readonly Row[] = [
  step('DESIGN', 'Design', 'Final design and drawings signed off', 2, SHEET_START, null, Y),

  step('CIVIL', S1, 'Vendor alignment and validation', 1, '2026-07-17', [0, 0, 0]),
  step('CIVIL', S1, 'POP material procurement', 1, '2026-07-19', [1, 1, 1]),
  step('CIVIL', S1, 'POP framing', 4, '2026-07-22', [2, 2, 2], Y),
  step('CIVIL', S1, 'POP wiring', 3, '2026-07-25', [4, 4, 4]),
  step('CIVIL', S1, 'POP sheet completion', 4, '2026-07-27', [5, 6, 6], Y),
  step('CIVIL', S1, 'PVC POP work', 2, '2026-07-28', [6, 7, 8]),
  step('CIVIL', S1, 'POP lights installation', 2, '2026-07-29', [7, 7, 10]),
  step('CIVIL', S1, 'Fabrication work', 2, '2026-08-01', [9, 9, 12]),
  step('CIVIL', S1, 'Civil and plumbing work', 3, '2026-08-03', [10, 10, 13], Y),
  step('CIVIL', S1, 'Quality inspection of POP and civil work', 1, '2026-08-05', [11, 11, 15], Y),

  step('CARPENTRY', S2A, 'Manual work material procurement', 1, '2026-08-06', [11, 11, 15]),
  step('CARPENTRY', S2A, 'Material delivery and floor masking', 2, '2026-08-09', [11, 11, 15], Y),
  step('CARPENTRY', S2A, 'Site discussion and carpentry started', 1, '2026-08-10', [12, 12, 16]),
  step('CARPENTRY', S2A, 'CNC material delivery', 1, '2026-08-20', [14, 15, 20], Y),
  step('CARPENTRY', S2A, 'Manual carpentry completed', 5, '2026-09-01', [15, 16, 22]),
  step('CARPENTRY', S2A, 'Manual work quality inspection', 1, '2026-09-02', [15, 16, 22], Y),
  step('CARPENTRY', S2A, 'Carcass material delivery from factory', 3, '2026-09-04', [15, 17, 23], Y),
  step('CARPENTRY', S2A, 'Hardware stage 1 material delivery (tandems, channels, folding mechanism)', 1, '2026-09-05', [15, 17, 23]),
  step('CARPENTRY', S2A, 'Carcass completed with hardware', 10, '2026-09-15', [16, 18, 25]),
  step('CARPENTRY', S2A, 'Shutter measurement in factory', 1, '2026-09-16', [16, 18, 25]),
  step('CARPENTRY', S2A, 'Hardware stage 2 order (hinges, handles and knobs, push magnets, bed hydraulics, locks)', 1, '2026-09-20', [17, 19, 26]),
  step('CARPENTRY', S2A, 'Site inspection at carcass stage by the designer or project manager', 1, '2026-09-20', [17, 19, 26], Y),
  step('CARPENTRY', S2A, 'Name plate and temple acrylic order', 1, '2026-09-20', [17, 19, 26]),
  step('CARPENTRY', S2A, 'Profile door order', 0.5, '2026-09-22', [17, 19, 26]),
  step('CARPENTRY', S2B, 'Temple acrylic delivery', 0.5, '2026-09-24', [20, 23, 32]),
  step('CARPENTRY', S2B, 'Painting putty started', 2, '2026-09-26', [21, 24, 35], Y),
  // Locked until the material dispatch payment is in (owner, 18 Dec 2026; exec-gates.ts).
  step('CARPENTRY', S2B, 'Dispatch stage payment closure', 1, '2026-09-28', [23, 27, 35], Y),
  step('CARPENTRY', S2B, 'Shutters delivery from factory', 4, '2026-09-30', [24, 28, 35], Y),
  step('CARPENTRY', S2B, 'Hardware stage 2 delivery (hinges, handles and knobs, push magnets, bed hydraulics, locks)', 1, '2026-09-30', [24, 28, 35]),
  step('CARPENTRY', S2B, 'Safety door installation', 2, '2026-10-02', [25, 30, 36]),
  step('CARPENTRY', S2B, 'Shutter installation', 3, '2026-10-04', [26, 32, 37], Y),
  step('CARPENTRY', S2B, 'Handles and knobs installation', 1, '2026-10-05', [26, 32, 37]),
  step('CARPENTRY', S2B, 'Wallpapers, headboards and mirrors order', 0.5, '2026-10-05', [26, 32, 37]),
  step('CARPENTRY', S2B, 'Carpentry cleaning before painting', 1, '2026-10-07', [27, 34, 38]),
  step('CARPENTRY', S2B, 'Quality team inspection', 1, '2026-10-09', [28, 35, 40], Y),
  step('CARPENTRY', S2B, 'Design inspection and snag listing by the designer or project manager', 0.5, '2026-10-10', [28, 35, 40], Y),

  step('FINISH', S3, 'Final painting started', 2, '2026-10-12', [28, 35, 40]),
  step('FINISH', S3, 'Final painting completed', 8, '2026-10-22', [31, 42, 49], Y),
  step('FINISH', S3, 'Cleaning started', 1, '2026-10-23', [32, 43, 50]),
  step('FINISH', S3, 'Cleaning completed', 2, '2026-10-25', [34, 46, 55]),
  step('FINISH', S3, 'Name plate, wallpapers and headboards installation', 4, '2026-10-26', [35, 47, 56], Y),

  step('HANDOVER', S3, 'Quality inspection and snag listing', 1, '2026-10-26', [35, 47, 56]),
  step('HANDOVER', S3, 'Snags closed', 2, '2026-10-28', [38, 51, 60]),
  step('HANDOVER', S3, 'Final inspection with the client by the designer or project manager', 1, '2026-10-30', [40, 55, 63], Y),
  step('HANDOVER', S3, 'Final snags closed', 1, '2026-11-01', [42, 58, 68]),
  // The provisional handover (owner, 13 Oct 2026): its tick moves the project to the project closure (lifecycle-rules.ts).
  step('HANDOVER', S3, 'Provisional handover', 2, '2026-11-02', [43, 59, 69], Y),
  // After the handover, the execution team checks what is left on site (owner, 20 Dec 2026). Not shown to the client.
  step('HANDOVER', S3, 'Site inventory check', 0.5, '2026-11-02', [43, 59, 69]),
  // Locked until the project handover payment is in (owner, 18 Dec 2026); the project closure (PROJECT_CLOSURE_STEP).
  step('HANDOVER', S3, PROJECT_CLOSURE_STEP, 2, '2026-11-03', [44, 59, 69], Y),
  step('HANDOVER', S3, 'Final handover with warranty certificate', 1.5, SHEET_HANDOVER, [45, 60, 70], Y),
];

/** In the sheet's order. Stage order follows `PLAN_KINDS`. */
export const STEP_TEMPLATE: readonly TemplateStep[] = ROWS.map(({ tracker: _t, ...t }) => t);

/**
 * The default stars, by stage kind and step name: the "Show to client" column.
 * The studio stars or unstars any step on a project's Plan tab.
 */
export const TEMPLATE_MILESTONES: Readonly<Record<PlanKind, readonly string[]>> = {
  DESIGN: ROWS.filter((r) => r.kind === 'DESIGN' && r.milestone).map((r) => r.label),
  CIVIL: ROWS.filter((r) => r.kind === 'CIVIL' && r.milestone).map((r) => r.label),
  CARPENTRY: ROWS.filter((r) => r.kind === 'CARPENTRY' && r.milestone).map((r) => r.label),
  FINISH: ROWS.filter((r) => r.kind === 'FINISH' && r.milestone).map((r) => r.label),
  HANDOVER: ROWS.filter((r) => r.kind === 'HANDOVER' && r.milestone).map((r) => r.label),
};

const dayNo = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

/**
 * How long each execution stage lasts on the sheet, in calendar days (owner,
 * 21 Nov 2026: "Execution timeline is not proper"; execution follows Hauspire's
 * sheet after design ends, ~110 days, instead of what was left of the
 * project's days after design). A stage runs from its first step's day to the
 * next stage's first step's day; handover ends on the sheet's handover.
 * Civil 20, carpentry 67, finishing 14, handover 9.
 */
export function executionSheetDays(): { kind: Exclude<PlanKind, 'DESIGN'>; days: number }[] {
  const kinds = ['CIVIL', 'CARPENTRY', 'FINISH', 'HANDOVER'] as const;
  const firstDay = (k: PlanKind) => STEP_TEMPLATE.filter((s) => s.kind === k).reduce((a, s) => (s.sheetDay < a ? s.sheetDay : a), '9999-12-31');
  return kinds.map((kind, i) => {
    const next = i + 1 < kinds.length ? firstDay(kinds[i + 1]!) : SHEET_HANDOVER;
    return { kind, days: Math.max(1, dayNo(next) - dayNo(firstDay(kind))) };
  });
}

/** Execution's whole length on the sheet, in days (110): the stages' shares, not a project's length. */
export const EXECUTION_DAYS = executionSheetDays().reduce((a, s) => a + s.days, 0);

/**
 * How long execution takes (owner, 21 Nov 2026): "2 Bhk - 45 Days, 3 Bhk 60
 * Days, 4 Bhk 75 Days Essential increase premium by 20 % and luxe by 40%".
 * Essential is the base. 1 BHK (not given) is 30, 15 less as each size
 * steps; bigger than 4 BHK is a 4 BHK's. A flat of unknown size is a 2 BHK
 * and a project with no category Premium, as the design days are
 * (studio-design/template.ts).
 */
export const EXECUTION_DAYS_BY_BHK: Readonly<Record<1 | 2 | 3 | 4, number>> = { 1: 30, 2: 45, 3: 60, 4: 75 };
export const EXECUTION_CATEGORY_FACTOR: Readonly<Record<string, number>> = { ESSENTIAL: 1, PREMIUM: 1.2, LUXURY: 1.4 };

export function executionDaysFor(bhk: number | null | undefined, category: string | null | undefined): number {
  const size = (bhk ? Math.min(4, Math.max(1, Math.round(bhk))) : 2) as 1 | 2 | 3 | 4;
  const factor = EXECUTION_CATEGORY_FACTOR[category ?? 'PREMIUM'] ?? EXECUTION_CATEGORY_FACTOR.PREMIUM!;
  return Math.round(EXECUTION_DAYS_BY_BHK[size] * factor);
}

/*
 * Hauspire's client execution trackers (owner, 21 Nov 2026: 57 of them, "analyze
 * to properly update it"). They are planned on three templates, 45, 60 and 70
 * days; the 110-day sheet above was a one-off. Each step's day from the start
 * of execution in each, the median across the trackers (the 43/58/68-day ones
 * are the same templates starting framing a day or two earlier):
 *
 *   stages      45-day   60-day   70-day
 *   civil       0–11     0–11     0–15
 *   carpentry   11–28    11–35    15–40
 *   finishing   28–35    35–47    40–56
 *   handover    35–45    47–60    56–70
 */
export const TRACKER_LENGTHS = [45, 60, 70] as const;
type ExecKind = Exclude<PlanKind, 'DESIGN'>;
const EXEC_KINDS: readonly ExecKind[] = ['CIVIL', 'CARPENTRY', 'FINISH', 'HANDOVER'];
/** The day each stage starts in each tracker. */
const TRACKER_STAGE_FROM: Readonly<Record<ExecKind, readonly [number, number, number]>> = {
  CIVIL: [0, 0, 0],
  CARPENTRY: [11, 11, 15],
  FINISH: [28, 35, 40],
  HANDOVER: [35, 47, 56],
};
/** Each step's day from the start of execution in the 45-, 60- and 70-day trackers, by the step's name here. */
const TRACKER_STEP_DAYS: Readonly<Record<string, Days>> = Object.fromEntries(ROWS.filter((r) => r.tracker).map((r) => [r.label.toLowerCase(), r.tracker!]));

/** The tracker a project's execution length is planned on (the nearest), and how much it is stretched. */
function trackerFor(total: number): { i: 0 | 1 | 2; f: number } {
  const t = Math.max(EXEC_KINDS.length, Math.round(total));
  let i: 0 | 1 | 2 = 0;
  TRACKER_LENGTHS.forEach((L, k) => {
    if (Math.abs(L - t) < Math.abs(TRACKER_LENGTHS[i] - t)) i = k as 0 | 1 | 2;
  });
  return { i, f: t / TRACKER_LENGTHS[i] };
}

/** Each stage's first day from the start of execution, for this length (whole days, each stage at least one day). */
function stageStarts(total: number): number[] {
  const t = Math.max(EXEC_KINDS.length, Math.round(total));
  const { i, f } = trackerFor(t);
  const starts = EXEC_KINDS.map((k) => Math.round(TRACKER_STAGE_FROM[k][i] * f));
  for (let k = 1; k < starts.length; k++) if (starts[k]! <= starts[k - 1]!) starts[k] = starts[k - 1]! + 1;
  for (let k = starts.length - 1; k >= 1; k--) if (starts[k]! > t - (starts.length - k)) starts[k] = t - (starts.length - k);
  return starts;
}

/**
 * Each execution stage's days for a project's execution length, as Hauspire's
 * trackers split it: the nearest tracker (45, 60 or 70 days) stretched to the
 * length, in whole days that add up to exactly `total`, each at least one.
 */
export function executionStageDays(total: number): { kind: ExecKind; days: number }[] {
  const t = Math.max(EXEC_KINDS.length, Math.round(total));
  const starts = stageStarts(t);
  return EXEC_KINDS.map((kind, k) => ({ kind, days: (k + 1 < starts.length ? starts[k + 1]! : t) - starts[k]! }));
}

/**
 * A step's day inside its stage (0 = the stage's first day) for this execution
 * length, from the trackers; null for a step the trackers do not have (one the
 * studio added), which the caller places itself.
 */
export function executionStepOffset(kind: ExecKind, label: string, total: number): number | null {
  const d = TRACKER_STEP_DAYS[label.trim().toLowerCase()];
  if (!d) return null;
  const t = Math.max(EXEC_KINDS.length, Math.round(total));
  const { i, f } = trackerFor(t);
  const k = EXEC_KINDS.indexOf(kind);
  const starts = stageStarts(t);
  const from = starts[k]!;
  const to = k + 1 < starts.length ? starts[k + 1]! : t;
  return Math.min(to - from, Math.max(0, Math.round(d[i] * f) - from));
}

/** The template's steps of one stage kind, in order. */
export function templateFor(kind: PlanKind): TemplateStep[] {
  return STEP_TEMPLATE.filter((s) => s.kind === kind);
}
