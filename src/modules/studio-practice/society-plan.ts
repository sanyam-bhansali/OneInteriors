/**
 * The weekly society plan (owner, 26 Dec 2026: "decide on the categories we
 * divide these societies in, the action item per society, and according to
 * the salesperson how many societies they have and how their week would
 * look"). Built from the Society Weekly Report the sales head writes by hand:
 * every society judged on possession, response and project value, given a
 * category and an action, then each person's week filled up to a day's
 * calling.
 *
 * Pure (CONTRIBUTING §9.5): the page reads the rows, this decides.
 * tests/society-plan.test.ts runs it over the societies of that report.
 *
 * ## Categories, in the order they are tried
 *
 *  1. Done: marked done on the society's page.
 *  2. Hold: held by hand until a month (with a reason), or possession is 3+
 *     months away. A far possession holds until 3 months before it.
 *  3. Data required: no wing has a possession date.
 *  4. Mark done (suggested, never done by itself): calling finished (under
 *     10% still in New or Calling) and 85%+ of the leads Junk or Lost; or
 *     possession over 6 months ago with calling finished and a cold response.
 *  5. Call now: possession near (3 months ahead to 6 months past) and more
 *     than half the leads not reached yet: in New or a calling column
 *     (Calling 1–4 is "no answer so far"; 26 Dec 2026, checked against the
 *     live societies: Godrej Woodsville had 93 in New but 479 in Calling,
 *     and the report said "59 called").
 *  6. Close now: possession near, calling done, response Hot or Warm.
 *  7. Re-call: everything else with a near or past possession (calling
 *     done, response cold or too early to say).
 */

import type { Heat } from './society-rules';

export type Category = 'CLOSE' | 'CALL' | 'RECALL' | 'HOLD' | 'DATA' | 'MARK_DONE' | 'DONE';

export const CATEGORY_ORDER: readonly Category[] = ['CLOSE', 'CALL', 'RECALL', 'HOLD', 'DATA', 'MARK_DONE', 'DONE'];

export const CATEGORY_LABEL: Record<Category, string> = {
  CLOSE: 'Close now',
  CALL: 'Call now',
  RECALL: 'Re-call',
  HOLD: 'Hold',
  DATA: 'Data required',
  MARK_DONE: 'Mark done',
  DONE: 'Done',
};

export const CATEGORY_HINT: Record<Category, string> = {
  CLOSE: 'Best performing: possession near, good response. Follow up every good lead, then a last round on the rest.',
  CALL: 'Possession near and most leads not called yet. Start calling, nearest wing first.',
  RECALL: 'Possession here, calling done, weak response. One round on Junk and the calling columns, then decide.',
  HOLD: 'Possession 3 months or more away, or held by hand. Start calling about 3 months before.',
  DATA: 'No possession date on any wing. Get the wing-wise dates and data first.',
  MARK_DONE: 'Calling finished and almost every lead Junk or Lost. The head marks it done.',
  DONE: 'Marked done.',
};

/** Possession counts as near from 3 months before it to 6 months after (the P1 window). */
export const NEAR_BEFORE_MONTHS = 3;
export const NEAR_AFTER_MONTHS = 6;
/** Calling is not done while more than this share of the leads is still in New or a calling column. */
export const NOT_REACHED_SHARE = 0.5;
/** "Calling finished": under this share still in New or a calling column. */
export const LEFT_TO_CALL_SHARE = 0.1;
/** "Worked out": this share or more of the leads is Junk or Lost. */
export const WORKED_OUT_SHARE = 0.85;
/** A held society comes back this many months before possession. */
export const HOLD_LEAD_MONTHS = 3;
/** Calls a person makes in a day, and days in a calling week (Monday to Saturday). */
export const CALLS_PER_DAY = 60;
export const CALL_DAYS = 6;

const DAY = 86_400_000;
const MONTH_DAYS = 30.44;
const months = (d: Date, now: Date) => (d.getTime() - now.getTime()) / DAY / MONTH_DAYS;

export interface PlanWing {
  name: string;
  possessionOn: Date | null;
  /** Leads of this wing still in New. */
  notCalled: number;
}

export interface PlanSociety {
  id: string;
  name: string;
  ownerId: string | null;
  owner: string | null;
  wings: readonly PlanWing[];
  /** Every lead. */
  total: number;
  /** Still in New. */
  notCalled: number;
  /** In a calling column (Calling 1–4). */
  inCalling: number;
  /** Effective Lead to Converted, and Future Requirement. */
  good: number;
  /** Converted and after. */
  booked: number;
  /** Junk and Lost. */
  lost: number;
  /** Leads in no wing. */
  noWing: number;
  heat: Heat | null;
  done: boolean;
  /** Held by hand until this month, or null. */
  holdUntil: Date | null;
  holdReason: string | null;
  /** The action typed by hand, or null (the suggested one is used). */
  actionNote: string | null;
  /** Project value in lakh, from–to, or nulls. */
  valueFrom: number | null;
  valueTo: number | null;
  /** Far from the studio (Moshi, Mundhwa): last in its category. */
  farAway: boolean;
  /** The group set by hand, or null (automatic). Never DONE: marking done has its own button. */
  categoryOverride?: Category | null;
  categoryReason?: string | null;
  /** Calls this week set by hand (0 = skip this week), or null. The loader passes it only for the current week. */
  weeklyCalls?: number | null;
  /** First in its owner's week. */
  weekFirst?: boolean;
}

export type Timing = 'NEAR' | 'LATER' | 'PAST' | 'NONE';

export interface PlannedSociety extends PlanSociety {
  category: Category;
  /** What the rules say, whatever was set by hand. */
  autoCategory: Category;
  categoryByHand: boolean;
  callsByHand: boolean;
  timing: Timing;
  /** The wing whose possession decides the timing, or null. */
  keyWing: PlanWing | null;
  /** When a hold ends (by hand, or 3 months before possession). */
  holdEnds: Date | null;
  /** The suggested action in words. */
  suggested: string;
  /** What to show: the typed action, else the suggestion. */
  action: string;
  /** Calls this society asks for now (0 for a hold, data, done). */
  calls: number;
  /** Most leads in no wing, while the society has wings: a data warning. */
  wingData: boolean;
}

/** Which wing's possession decides, and how near it is. */
export function timingOf(wings: readonly PlanWing[], now: Date): { timing: Timing; wing: PlanWing | null } {
  const dated = wings.filter((w): w is PlanWing & { possessionOn: Date } => w.possessionOn instanceof Date);
  if (dated.length === 0) return { timing: 'NONE', wing: null };
  const near = dated.filter((w) => {
    const m = months(w.possessionOn, now);
    return m <= NEAR_BEFORE_MONTHS && m >= -NEAR_AFTER_MONTHS;
  });
  /* Among near wings, the one with the most leads still to call, then the nearest. */
  if (near.length) {
    const wing = [...near].sort((a, b) => b.notCalled - a.notCalled || Math.abs(months(a.possessionOn, now)) - Math.abs(months(b.possessionOn, now)))[0]!;
    return { timing: 'NEAR', wing };
  }
  const ahead = dated.filter((w) => months(w.possessionOn, now) > NEAR_BEFORE_MONTHS).sort((a, b) => a.possessionOn.getTime() - b.possessionOn.getTime());
  if (ahead.length) return { timing: 'LATER', wing: ahead[0]! };
  const past = [...dated].sort((a, b) => b.possessionOn.getTime() - a.possessionOn.getTime());
  return { timing: 'PAST', wing: past[0]! };
}

const monthName = (d: Date) => d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const startOfMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
function minusMonths(d: Date, n: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1));
}

/** The wings still to call, nearest possession first: "B (480), C (120)". */
export function wingOrder(wings: readonly PlanWing[], now: Date, take = 3): string {
  const isNear = (w: PlanWing) => w.possessionOn !== null && months(w.possessionOn, now) <= NEAR_BEFORE_MONTHS && months(w.possessionOn, now) >= -NEAR_AFTER_MONTHS;
  /* When some wings are near, only those: a wing two years out is not this week's calling. */
  const pool = wings.some((w) => w.notCalled > 0 && isNear(w)) ? wings.filter(isNear) : wings;
  const list = pool
    .filter((w) => w.notCalled > 0)
    .sort((a, b) => {
      const da = a.possessionOn ? Math.abs(months(a.possessionOn, now)) : Infinity;
      const db = b.possessionOn ? Math.abs(months(b.possessionOn, now)) : Infinity;
      return da - db || b.notCalled - a.notCalled;
    })
    .slice(0, take);
  return list.map((w) => `${w.name} (${w.notCalled.toLocaleString('en-IN')})`).join(', ');
}

/** Decide one society: its category, timing, suggested action and the calls it asks for. */
export function planSociety(s: PlanSociety, now: Date): PlannedSociety {
  const { timing, wing } = timingOf(s.wings, now);
  const leftToCall = s.notCalled + s.inCalling;
  const share = (n: number) => (s.total > 0 ? n / s.total : 0);
  const callingDone = share(leftToCall) <= NOT_REACHED_SHARE;
  const finished = share(leftToCall) < LEFT_TO_CALL_SHARE;
  const workedOut = s.total > 0 && finished && share(s.lost) >= WORKED_OUT_SHARE;
  const inWings = s.wings.length > 1;
  /* Most leads in no wing while the society has wings: say so (a data warning, not a category). */
  const wingData = inWings && share(s.noWing) > 0.5;
  const heldByHand = s.holdUntil !== null && s.holdUntil.getTime() > now.getTime();
  const laterHold = timing === 'LATER' && wing?.possessionOn ? minusMonths(startOfMonth(wing.possessionOn), HOLD_LEAD_MONTHS) : null;

  let auto: Category;
  if (s.done) auto = 'DONE';
  else if (heldByHand) auto = 'HOLD';
  else if (workedOut) auto = 'MARK_DONE';
  else if (timing === 'LATER') auto = 'HOLD';
  else if (timing === 'NONE') auto = 'DATA';
  else if (timing === 'PAST' && finished && s.heat !== 'HOT' && s.heat !== 'WARM') auto = 'MARK_DONE';
  else if (!callingDone) auto = 'CALL';
  else if (s.heat === 'HOT' || s.heat === 'WARM') auto = 'CLOSE';
  else auto = 'RECALL';
  /* Set by hand wins (owner, 26 Dec 2026: "if the system guesses wrong, a person could intervene"), except over a society marked done. */
  const byHand = !s.done && !!s.categoryOverride && s.categoryOverride !== 'DONE';
  const category: Category = byHand ? s.categoryOverride! : auto;

  const holdEnds = heldByHand ? s.holdUntil : category === 'HOLD' ? laterHold : null;
  const openGood = Math.max(0, s.good - s.booked);
  let suggested: string;
  let calls = 0;
  switch (category) {
    case 'CLOSE':
      calls = openGood + s.notCalled;
      suggested = `Follow up the ${openGood.toLocaleString('en-IN')} good lead${openGood === 1 ? '' : 's'}${s.notCalled ? `, then a last round on the ${s.notCalled.toLocaleString('en-IN')} not called` : ''}.`;
      break;
    case 'CALL': {
      calls = leftToCall || s.total;
      const order = inWings ? wingOrder(s.wings, now) : '';
      suggested = `${s.notCalled ? `Start calling: ${s.notCalled.toLocaleString('en-IN')} not called` : 'Keep calling'}${s.inCalling ? `${s.notCalled ? ', ' : ': '}${s.inCalling.toLocaleString('en-IN')} in Calling 1–4` : ''}${order ? `. Start with ${order}` : ''}.`;
      break;
    }
    case 'RECALL':
      calls = s.inCalling + s.lost;
      suggested = `One more round on ${s.lost ? `the ${s.lost.toLocaleString('en-IN')} in Junk and Lost` : 'the leads called'}${s.inCalling ? ` and the ${s.inCalling.toLocaleString('en-IN')} in the calling columns` : ''}, then decide.`;
      break;
    case 'HOLD':
      suggested = byHand && !heldByHand
        ? `On hold${s.categoryReason ? `: ${s.categoryReason}` : ''}.`
        : heldByHand
        ? `Held until ${monthName(s.holdUntil!)}${s.holdReason ? `: ${s.holdReason}` : ''}.`
        : `Possession ${wing?.possessionOn ? monthName(wing.possessionOn) : 'later'}. Start calling in ${holdEnds ? monthName(holdEnds) : 'time'}.`;
      break;
    case 'DATA':
      suggested = byHand ? `Data needed${s.categoryReason ? `: ${s.categoryReason}` : ''}.` : 'No wing has a possession date. Get the wing-wise dates and data.';
      break;
    case 'MARK_DONE':
      suggested = byHand
        ? `Close out${s.categoryReason ? `: ${s.categoryReason}` : ''}. Then mark the society done.`
        : `Calling finished, ${s.lost.toLocaleString('en-IN')} of ${s.total.toLocaleString('en-IN')} Junk or Lost. Mark the society done.`;
      break;
    default:
      suggested = 'Marked done.';
  }
  /* Calls this week set by hand win too (0 = skip this week). */
  const callsByHand = typeof s.weeklyCalls === 'number' && s.weeklyCalls >= 0;
  if (callsByHand) calls = s.weeklyCalls!;
  return {
    ...s,
    category,
    autoCategory: auto,
    categoryByHand: byHand,
    callsByHand,
    timing,
    keyWing: wing,
    holdEnds,
    suggested,
    action: s.actionNote?.trim() || suggested,
    calls,
    wingData,
  };
}

/** The value as "8–10 L", "12 L", or null. */
export function valueLabel(from: number | null, to: number | null): string | null {
  if (from === null && to === null) return null;
  if (from !== null && to !== null && from !== to) return `${from}–${to} L`;
  return `${from ?? to} L`;
}

/** Middle of the value range, for ordering (0 when unknown). */
const valueMid = (s: { valueFrom: number | null; valueTo: number | null }) => ((s.valueFrom ?? s.valueTo ?? 0) + (s.valueTo ?? s.valueFrom ?? 0)) / 2;

/**
 * The order within a category: near before far away, the nearest key
 * possession first, then the higher value, then the bigger job (more calls).
 */
export function comparePlanned(a: PlannedSociety, b: PlannedSociety, now: Date): number {
  if (a.farAway !== b.farAway) return a.farAway ? 1 : -1;
  const da = a.keyWing?.possessionOn ? Math.abs(months(a.keyWing.possessionOn, now)) : Infinity;
  const db = b.keyWing?.possessionOn ? Math.abs(months(b.keyWing.possessionOn, now)) : Infinity;
  if (da !== db) return da - db;
  const v = valueMid(b) - valueMid(a);
  if (v !== 0) return v;
  return b.calls - a.calls || a.name.localeCompare(b.name);
}

export function sortPlanned(list: readonly PlannedSociety[], now: Date): PlannedSociety[] {
  return [...list].sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || comparePlanned(a, b, now));
}

/** Categories whose calls fill a week, most urgent first. */
const WEEK_ORDER: readonly Category[] = ['CLOSE', 'CALL', 'RECALL'];

export interface WeekLine {
  societyId: string;
  society: string;
  category: Category;
  /** Calls given to this society this week. */
  calls: number;
  /** All it asks for; more than `calls` means it carries on next week. */
  needs: number;
  /** "Mon", "Mon–Tue"… the days these calls take, in the order they come. */
  days: string;
  action: string;
  /** Its calls or its place were set by hand. */
  byHand?: boolean;
}

export interface PersonWeek {
  memberId: string | null;
  name: string;
  societies: number;
  byCategory: Record<Category, number>;
  /** Calls the open categories ask for in all. */
  load: number;
  /** Calls a day for this person (set by the head, else 60). */
  perDay: number;
  capacity: number;
  /** Weeks of calling the load takes at this capacity. */
  weeks: number;
  /** More than two weeks of calling waiting. */
  overloaded: boolean;
  lines: WeekLine[];
  /** Societies with calls waiting that do not fit this week. */
  waiting: { societyId: string; society: string; category: Category; calls: number }[];
  /** Holds that end within the next 4 weeks. */
  comingBack: { societyId: string; society: string; on: Date }[];
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayRange(fromCall: number, toCall: number, perDay: number): string {
  const first = Math.min(DAY_NAMES.length - 1, Math.floor(fromCall / perDay));
  const last = Math.min(DAY_NAMES.length - 1, Math.floor(Math.max(fromCall, toCall - 1) / perDay));
  return first === last ? DAY_NAMES[first]! : `${DAY_NAMES[first]}–${DAY_NAMES[last]}`;
}

/**
 * Each person's week: their societies, most urgent first (Close now, Call
 * now, Re-call; within each, the list's order), filled up to a day's calls
 * times six days. Societies with no owner come as "Nobody".
 */
export function planWeeks(planned: readonly PlannedSociety[], now: Date, perDay = CALLS_PER_DAY, perDayOf: ReadonlyMap<string, number> = new Map()): PersonWeek[] {
  const groups = new Map<string, PlannedSociety[]>();
  for (const s of planned) {
    const k = s.ownerId ?? '';
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const soon = now.getTime() + 28 * DAY;
  const out: PersonWeek[] = [];
  for (const [k, list] of groups) {
    /* Calls a day set by the head for this person (owner, 26 Dec 2026), else the studio's. */
    const day = (k && perDayOf.get(k)) || perDay;
    const capacity = day * CALL_DAYS;
    const byCategory = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, 0])) as Record<Category, number>;
    for (const s of list) byCategory[s.category]++;
    /* Close now, Call now, Re-call, and anything with calls set by hand; "first in the week" before all of them. */
    const rank = (s: PlannedSociety) => (WEEK_ORDER.includes(s.category) ? WEEK_ORDER.indexOf(s.category) : WEEK_ORDER.length);
    const work = sortPlanned(list.filter((s) => (WEEK_ORDER.includes(s.category) || s.callsByHand) && s.calls > 0), now).sort(
      (a, b) => Number(!!b.weekFirst) - Number(!!a.weekFirst) || rank(a) - rank(b),
    );
    let used = 0;
    const lines: WeekLine[] = [];
    const waiting: PersonWeek['waiting'] = [];
    for (const s of work) {
      const left = capacity - used;
      if (left <= 0) {
        waiting.push({ societyId: s.id, society: s.name, category: s.category, calls: s.calls });
        continue;
      }
      const calls = Math.min(left, s.calls);
      lines.push({ societyId: s.id, society: s.name, category: s.category, calls, needs: s.calls, days: dayRange(used, used + calls, day), action: s.action, byHand: s.callsByHand || !!s.weekFirst });
      used += calls;
    }
    const load = work.reduce((n, s) => n + s.calls, 0);
    const weeks = capacity > 0 ? load / capacity : 0;
    out.push({
      memberId: k || null,
      name: list[0]!.owner ?? 'Nobody',
      societies: list.filter((s) => s.category !== 'DONE').length,
      byCategory,
      load,
      perDay: day,
      capacity,
      weeks,
      overloaded: weeks > 2,
      lines,
      waiting,
      comingBack: list
        .filter((s) => s.category === 'HOLD' && s.holdEnds && s.holdEnds.getTime() <= soon)
        .map((s) => ({ societyId: s.id, society: s.name, on: s.holdEnds! })),
    });
  }
  return out.sort((a, b) => Number(a.memberId === null) - Number(b.memberId === null) || b.load - a.load || a.name.localeCompare(b.name));
}

/** Monday 00:00 IST of the week holding `d`, as a UTC instant. */
export function weekStart(d: Date): Date {
  const ist = new Date(d.getTime() + 5.5 * 3_600_000);
  const day = (ist.getUTCDay() + 6) % 7;
  const monday = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - day);
  return new Date(monday - 5.5 * 3_600_000);
}

/** "22–28 Dec 2026" for the week starting `start`. */
export function weekLabel(start: Date): string {
  const end = new Date(start.getTime() + 6 * DAY);
  const f = (d: Date, withMonth: boolean) => d.toLocaleDateString('en-IN', { day: 'numeric', ...(withMonth ? { month: 'short' } : {}), timeZone: 'Asia/Kolkata' });
  const sameMonth = f(start, true).split(' ')[1] === f(end, true).split(' ')[1];
  return `${sameMonth ? f(start, false) : f(start, true)}–${f(end, true)} ${end.toLocaleDateString('en-IN', { year: 'numeric', timeZone: 'Asia/Kolkata' })}`;
}

/** A week token from the address ("2026-12-21"), or this week. */
export function readWeek(raw: string | null | undefined, now: Date): Date {
  const m = typeof raw === 'string' ? raw.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 6));
    if (!Number.isNaN(d.getTime()) && d.getTime() <= now.getTime() + 7 * DAY) return weekStart(d);
  }
  return weekStart(now);
}

export const weekToken = (start: Date): string => new Date(start.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

export interface PlanInput {
  category: Category | null;
  categoryReason: string | null;
  /** Calls for this week only, or null (automatic). */
  weeklyCalls: number | null;
  weekFirst: boolean;
  action: string | null;
  holdUntil: Date | null;
  holdReason: string | null;
  valueFrom: number | null;
  valueTo: number | null;
  farAway: boolean;
}

/**
 * The plan card on a society's page, checked (owner, 26 Dec 2026): the action
 * in a line or two, a hold until a month (with why), the value in whole lakh
 * from–to ("8" and "10"), and far away. Words for every refusal.
 */
export function readPlanInput(
  raw: { action?: unknown; holdUntil?: unknown; holdReason?: unknown; valueFrom?: unknown; valueTo?: unknown; farAway?: unknown; category?: unknown; categoryReason?: unknown; weeklyCalls?: unknown; weekFirst?: unknown },
  now: Date,
): { ok: true; value: PlanInput } | { ok: false; error: string } {
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
  const action = text(raw.action, 300) || null;
  const month = text(raw.holdUntil, 7);
  let holdUntil: Date | null = null;
  if (month) {
    const m = month.match(/^(\d{4})-(\d{2})$/);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return { ok: false, error: 'Pick the month to hold until.' };
    holdUntil = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
    if (holdUntil.getTime() <= Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) return { ok: false, error: 'Hold until a month after this one.' };
  }
  const holdReason = holdUntil ? text(raw.holdReason, 200) : '';
  if (holdUntil && !holdReason) return { ok: false, error: 'Say in a line why it is on hold, so the team knows.' };
  const lakh = (v: unknown): number | null | 'bad' => {
    const s = text(v, 6);
    if (!s) return null;
    const x = Number(s);
    return Number.isInteger(x) && x > 0 && x <= 500 ? x : 'bad';
  };
  const from = lakh(raw.valueFrom);
  const to = lakh(raw.valueTo);
  if (from === 'bad' || to === 'bad') return { ok: false, error: 'Value in whole lakh, like 8 and 10.' };
  if (from !== null && to !== null && to < from) return { ok: false, error: 'The second value should be the bigger one.' };
  const cat = text(raw.category, 12);
  const category = HAND_CATEGORIES.includes(cat as Category) ? (cat as Category) : null;
  if (cat && !category) return { ok: false, error: 'Pick one of the groups, or Automatic.' };
  const categoryReason = category ? text(raw.categoryReason, 200) : '';
  if (category && !categoryReason) return { ok: false, error: 'Say in a line why it belongs in that group, so the team knows.' };
  const callsText = text(raw.weeklyCalls, 5);
  let weeklyCalls: number | null = null;
  if (callsText) {
    const x = Number(callsText);
    if (!Number.isInteger(x) || x < 0 || x > 5000) return { ok: false, error: 'Calls this week as a whole number, like 150 (0 skips this week).' };
    weeklyCalls = x;
  }
  const on = (v: unknown) => v === true || v === 'on' || v === '1';
  return {
    ok: true,
    value: {
      category,
      categoryReason: categoryReason || null,
      weeklyCalls,
      weekFirst: on(raw.weekFirst),
      action,
      holdUntil,
      holdReason: holdReason || null,
      valueFrom: from ?? to,
      valueTo: to ?? from,
      farAway: on(raw.farAway),
    },
  };
}

/** The groups a person may put a society in by hand (Done has its own button). */
export const HAND_CATEGORIES: readonly Category[] = ['CLOSE', 'CALL', 'RECALL', 'HOLD', 'DATA', 'MARK_DONE'];

/** Calls a day for one person, as typed by a head: a whole number from 1 to 300, or null (back to the studio's 60). */
export function readCallsPerDay(raw: unknown): { ok: true; value: number | null } | { ok: false; error: string } {
  const t = typeof raw === 'string' ? raw.trim() : '';
  if (!t) return { ok: true, value: null };
  const x = Number(t);
  if (!Number.isInteger(x) || x < 1 || x > 300) return { ok: false, error: 'Calls a day as a whole number from 1 to 300.' };
  return { ok: true, value: x };
}

