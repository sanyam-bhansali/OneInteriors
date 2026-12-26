/**
 * The Society Weekly Report and Calling Plan (owner, 26 Dec 2026), written by
 * the app the way the sales head writes it by hand: a summary, the societies
 * grouped by what they need, the action plan (this week, next month, the
 * month after), each salesperson's load and focus, a proposed rebalancing,
 * the data to collect, and the week's numbers against the week before.
 *
 * Pure: `society-plan-data.ts` reads the rows, `society-plan.ts` decides each
 * society, this writes the report. tests/society-report.test.ts.
 */

import { CALL_DAYS, CALLS_PER_DAY, CATEGORY_LABEL, type Category, type PersonWeek, type PlannedSociety, valueLabel } from './society-plan';
import { csvLine } from '@/modules/studio-sales/lead-export-rules';

const n = (x: number) => x.toLocaleString('en-IN');
const DAY = 86_400_000;
/** "Jan", or "Jan 2028" when it is more than 10 months from today (set by `weeklyReport`, so the words stay pure). */
let yearFrom = Date.UTC(2026, 0, 1);
const monthOf = (d: Date) =>
  Math.abs(d.getTime() - yearFrom) > 10 * 30.44 * DAY
    ? d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
    : d.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' });
const monthYear = (d: Date) => d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The report's sections, in its order, with the categories each holds. */
export const REPORT_SECTIONS: readonly { key: string; title: string; categories: readonly Category[]; note: string }[] = [
  { key: 'close', title: 'Hot: follow up and finish calling', categories: ['CLOSE'], note: 'Possession near and a good response.' },
  { key: 'call', title: 'Possession now or soon, calling not done', categories: ['CALL'], note: 'More than half the leads not reached yet (New or Calling 1–4).' },
  { key: 'recall', title: 'Calling done, weak response: call again', categories: ['RECALL'], note: 'One more round, then decide.' },
  { key: 'hold', title: 'Possession 3+ months away, or held', categories: ['HOLD'], note: 'Calling starts about 3 months before possession.' },
  { key: 'close-out', title: 'Close out', categories: ['MARK_DONE'], note: 'Calling finished and almost every lead Junk or Lost.' },
  { key: 'data', title: 'Blocked on data', categories: ['DATA'], note: 'No wing has a possession date.' },
];

/** "Jan", "Dec–Jan", "B Mar, C Apr", "Not known". */
export function possessionText(s: PlannedSociety): string {
  const dated = s.wings.filter((w) => w.possessionOn).sort((a, b) => a.possessionOn!.getTime() - b.possessionOn!.getTime());
  if (dated.length === 0) return 'Not known';
  const months = [...new Set(dated.map((w) => monthOf(w.possessionOn!)))];
  if (months.length === 1) return dated.length === s.wings.length ? months[0]! : `${months[0]} (${dated.length} of ${s.wings.length} wings dated)`;
  if (dated.length <= 3) return dated.map((w) => `${w.name} ${monthOf(w.possessionOn!)}`).join(', ');
  return `${months[0]}–${months.at(-1)}`;
}

/** "387 total; 78 good; 67 new; 103 in calling; 139 junk/lost; 1 booking". */
export function positionText(s: PlannedSociety): string {
  const parts = [`${n(s.total)} total`];
  if (s.good) parts.push(`${n(s.good)} good`);
  if (s.notCalled) parts.push(`${n(s.notCalled)} new`);
  if (s.inCalling) parts.push(`${n(s.inCalling)} in calling`);
  if (s.lost) parts.push(`${n(s.lost)} junk/lost`);
  if (s.booked) parts.push(`${n(s.booked)} booking${s.booked === 1 ? '' : 's'}`);
  return parts.join('; ');
}

export interface ReportSection {
  key: string;
  title: string;
  note: string;
  societies: PlannedSociety[];
}

export interface PlanItem {
  societyId: string;
  text: string;
}

export interface LoadRow {
  memberId: string | null;
  name: string;
  societies: number;
  focus: string[];
  later: string[];
  weeks: number;
  overloaded: boolean;
}

export interface Headline {
  value: string;
  label: string;
  note: string;
}

export interface NotReachedRow {
  societyId: string;
  name: string;
  leads: number;
  /** "In possession", "Jan", "May, on hold", "Not known". */
  when: string;
}

export interface WeeklyReport {
  /** The four numbers across the top, as on the printed report. */
  headlines: Headline[];
  /** The one message, or null. */
  message: string | null;
  /** Leads not reached yet, by society: possession near (call these first), and later or on hold. */
  notReached: { near: NotReachedRow[]; nearTotal: number; later: NotReachedRow[]; laterTotal: number };
  summary: string[];
  heat: { HOT: number; WARM: number; COLD: number; NONE: number };
  sections: ReportSection[];
  thisWeek: PlanItem[];
  /** Calls that do not fit this week: they carry on next week. */
  nextWeek: PlanItem[];
  nextMonth: { label: string; items: PlanItem[] };
  monthAfter: { label: string; items: PlanItem[] };
  load: LoadRow[];
  rebalance: string[];
  dataToCollect: PlanItem[];
}

const startOfMonthUtc = (d: Date, add = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1));

/** The report for these societies (already planned and in the list's order) and these weeks. */
export function weeklyReport(planned: readonly PlannedSociety[], weeks: readonly PersonWeek[], now: Date): WeeklyReport {
  yearFrom = now.getTime();
  const open = planned.filter((s) => s.category !== 'DONE');
  const heat = { HOT: 0, WARM: 0, COLD: 0, NONE: 0 };
  for (const s of open) heat[s.heat ?? 'NONE']++;
  const sections = REPORT_SECTIONS.map((r) => ({ key: r.key, title: r.title, note: r.note, societies: open.filter((s) => r.categories.includes(s.category)) })).filter((r) => r.societies.length > 0);

  /* Summary sentences, the way the head opens the report. */
  const callNow = open.filter((s) => s.category === 'CALL');
  const summary: string[] = [];
  summary.push(`${open.length} societies in the plan: ${heat.HOT} hot, ${heat.WARM} warm, ${heat.COLD} cold${heat.NONE ? `, ${heat.NONE} too early to say` : ''}.`);
  const best = open.filter((s) => s.category === 'CLOSE').sort((a, b) => b.good - a.good)[0];
  if (best) {
    const v = valueLabel(best.valueFrom, best.valueTo);
    summary.push(`Best performing society: ${best.name}. Possession ${possessionText(best)}, ${n(best.good)} good leads of ${n(best.total)}${best.booked ? `, ${n(best.booked)} booked` : ''}${v ? `, about ${v} average value` : ''}.`);
  }
  const blocks = [...callNow].sort((a, b) => b.calls - a.calls).slice(0, 6);
  if (blocks.length) summary.push(`Largest blocks not reached with near possession: ${blocks.map((s) => `${s.name} (${n(s.calls)})`).join(', ')}.`);
  const people = weeks.filter((w) => w.memberId !== null);
  const heavy = [...people].sort((a, b) => b.societies - a.societies)[0];
  const light = people.filter((w) => w !== heavy && w.societies > 0).sort((a, b) => a.societies - b.societies);
  if (heavy && light.length && heavy.societies >= 2 * light[0]!.societies) {
    summary.push(`${heavy.name} owns ${heavy.societies} societies (${heavy.byCategory.CALL} ${heavy.byCategory.CALL === 1 ? 'needs' : 'need'} calling now) while ${light[0]!.name} owns ${light[0]!.societies}. The load needs rebalancing.`);
  }
  const closing = open.filter((s) => s.category === 'MARK_DONE');
  if (closing.length) summary.push(`${closing.length} societ${closing.length === 1 ? 'y' : 'ies'} can be closed after one last check: ${closing.map((s) => s.name).join(', ')}.`);
  const nobody = open.filter((s) => !s.ownerId && ['CLOSE', 'CALL', 'RECALL'].includes(s.category));
  if (nobody.length) summary.push(`${nobody.length} societ${nobody.length === 1 ? 'y needs' : 'ies need'} an owner before calling can start: ${nobody.map((s) => s.name).join(', ')}.`);

  /* The action plan: this week from each person's lines and the close-outs; next month and the one after from the holds. */
  const thisWeek: PlanItem[] = [];
  for (const w of weeks) {
    for (const l of w.lines) thisWeek.push({ societyId: l.societyId, text: `${l.society} (${w.name}, ${l.days}, ${n(l.calls)} calls): ${l.action}` });
  }
  for (const s of closing) thisWeek.push({ societyId: s.id, text: `${s.name}${s.owner ? ` (${s.owner})` : ''}: ${s.action}` });
  const m1 = startOfMonthUtc(now, 1);
  const m2 = startOfMonthUtc(now, 2);
  const holdsIn = (from: Date, to: Date) =>
    open
      .filter((s) => s.category === 'HOLD' && s.holdEnds && s.holdEnds.getTime() >= from.getTime() - DAY && s.holdEnds.getTime() < to.getTime())
      .map((s) => ({ societyId: s.id, text: `${s.name}${s.owner ? ` (${s.owner})` : ''}: start calling, possession ${possessionText(s)}${s.notCalled ? `; ${n(s.notCalled)} new` : ''}.` }));
  const nextWeek: PlanItem[] = [
    ...weeks.flatMap((w) => w.lines.filter((l) => l.needs > l.calls).map((l) => ({ societyId: l.societyId, text: `${l.society} (${w.name}): the other ${n(l.needs - l.calls)} calls.` }))),
    ...weeks.flatMap((w) => w.waiting.map((x) => ({ societyId: x.societyId, text: `${x.society} (${w.name}): ${n(x.calls)} calls, after this week's.` }))),
  ];
  const nextMonth = { label: monthYear(m1), items: holdsIn(startOfMonthUtc(now), m2) };
  const monthAfter = { label: monthYear(m2), items: holdsIn(m2, startOfMonthUtc(now, 3)) };

  /* Load and focus per person. */
  const byId = new Map(open.map((s) => [s.id, s]));
  const load: LoadRow[] = weeks.map((w) => {
    const mine = open.filter((s) => (s.ownerId ?? null) === w.memberId);
    return {
      memberId: w.memberId,
      name: w.name,
      societies: w.societies,
      focus: w.lines.map((l) => l.society),
      later: [
        ...w.waiting.map((x) => x.society),
        ...mine.filter((s) => s.category === 'HOLD').map((s) => `${s.name}${s.holdEnds ? ` (${monthOf(s.holdEnds)})` : ''}`),
        ...mine.filter((s) => s.category === 'MARK_DONE').map((s) => `${s.name} to close`),
        ...mine.filter((s) => s.category === 'DATA').map((s) => `${s.name} waiting on data`),
      ],
      weeks: w.weeks,
      overloaded: w.overloaded,
    };
  });

  /* Rebalancing: from whoever has more than two weeks waiting, to whoever has the least. Suggestions only. */
  const rebalance: string[] = [];
  const named = weeks.filter((w) => w.memberId !== null);
  /* Loads as the suggestions would leave them, so two moves do not land on the same person. */
  const after = new Map(named.map((w) => [w, w.load]));
  const lightest = (not: PersonWeek | null) => [...named].filter((x) => x !== not).sort((a, b) => after.get(a)! - after.get(b)!)[0];
  for (const w of [...named].filter((x) => x.waiting.length > 0 && x.weeks > 1.5).sort((a, b) => b.weeks - a.weeks)) {
    for (const g of w.waiting.slice(-2)) {
      const to = lightest(w);
      /* Only when it helps: the other person still ends up with less than this one had. */
      if (!to || after.get(to)! + g.calls >= after.get(w)!) continue;
      rebalance.push(`Move ${g.society} (about ${n(g.calls)} calls) from ${w.name} to ${to.name}, who would then have ${n(after.get(to)! + g.calls)} calls of work.`);
      after.set(to, after.get(to)! + g.calls);
      after.set(w, after.get(w)! - g.calls);
    }
  }
  for (const s of nobody) {
    const to = lightest(null);
    if (!to) continue;
    rebalance.push(`Give ${s.name} an owner: ${to.name} has the lightest load.`);
    after.set(to, after.get(to)! + s.calls);
  }

  const dataToCollect: PlanItem[] = [
    ...open.filter((s) => s.category === 'DATA').map((s) => ({ societyId: s.id, text: `${s.name}: possession date for each wing.` })),
    ...open.filter((s) => s.wingData).map((s) => ({ societyId: s.id, text: `${s.name}: ${n(s.noWing)} leads have no wing. Put each lead in its wing.` })),
    ...open.filter((s) => s.wings.some((w) => !w.possessionOn) && s.wings.some((w) => w.possessionOn)).map((s) => ({ societyId: s.id, text: `${s.name}: dates missing for ${s.wings.filter((w) => !w.possessionOn).map((w) => w.name).join(', ')}.` })),
    ...open.filter((s) => ['CLOSE', 'CALL', 'RECALL'].includes(s.category) && s.valueFrom === null && s.valueTo === null).map((s) => ({ societyId: s.id, text: `${s.name}: average project value.` })),
  ].filter((x) => byId.has(x.societyId));

  /* Leads not reached yet, near possession first (the printed report's page 3). */
  const notReachedOf = (s: PlannedSociety) => s.notCalled + s.inCalling;
  const whenOf = (s: PlannedSociety): string =>
    s.timing === 'PAST' || (s.keyWing?.possessionOn && s.keyWing.possessionOn.getTime() <= now.getTime())
      ? 'In possession'
      : s.category === 'HOLD'
        ? `${possessionText(s)}, on hold`
        : possessionText(s);
  const near = open
    .filter((s) => s.timing === 'NEAR' && ['CLOSE', 'CALL'].includes(s.category) && notReachedOf(s) > 0)
    .map((s) => ({ societyId: s.id, name: s.name, leads: notReachedOf(s), when: whenOf(s) }))
    .sort((a, b) => b.leads - a.leads);
  const later = open
    .filter((s) => ['HOLD', 'DATA'].includes(s.category) && notReachedOf(s) > 0)
    .map((s) => ({ societyId: s.id, name: s.name, leads: notReachedOf(s), when: s.category === 'DATA' ? 'Not known' : whenOf(s) }))
    .sort((a, b) => b.leads - a.leads);
  const nearTotal = near.reduce((x, r) => x + r.leads, 0);
  const notReached = { near, nearTotal, later, laterTotal: later.reduce((x, r) => x + r.leads, 0) };
  /* The opening line, with the same number as the headline. */
  if (near.length) summary.unshift(`The biggest gap is leads not reached in societies whose possession is near: about ${n(nearTotal)} leads across ${near.length} societ${near.length === 1 ? 'y' : 'ies'}.`);

  const headlines: Headline[] = [
    { value: n(open.length), label: 'Societies in the plan', note: `${heat.HOT} hot, ${heat.WARM} warm, ${heat.COLD} cold${heat.NONE ? `, ${heat.NONE} too early` : ''}.` },
    { value: n(nearTotal), label: 'Leads not reached, possession near', note: `${near.length} societ${near.length === 1 ? 'y' : 'ies'} with possession now or within 3 months.` },
    heavy
      ? { value: n(heavy.societies), label: `Societies with ${heavy.name}`, note: light.length ? `${light[0]!.name} has ${light[0]!.societies}.${heavy.overloaded ? ' Load needs rebalancing.' : ''}` : '' }
      : { value: '0', label: 'Societies with one person', note: '' },
    { value: n(closing.length), label: 'Societies to close out', note: 'One last check at most, then mark done and free up calling time.' },
  ];
  const message = nearTotal > 0 ? 'We are not short of leads, we are short of calling. Call the societies whose possession is closest first.' : null;

  return { headlines, message, notReached, summary, heat, sections, thisWeek, nextWeek, nextMonth, monthAfter, load, rebalance, dataToCollect };
}

export const WEEK_CAPACITY_TEXT = `${CALLS_PER_DAY} calls a day, ${CALL_DAYS} days`;

// ── The week's numbers ─────────────────────────────────────────

export interface WeekEvent {
  kind: 'CONTACTED' | 'STAGE_CHANGED';
  societyId: string;
  byId: string | null;
  /** For a call: reached somebody. For a move: the stage it went to. */
  reached?: boolean;
  fromStageId?: string | null;
  toStageId?: string | null;
}

export interface WeekNumbers {
  calls: number;
  reached: number;
  /** Moved into a good stage from one that was not. */
  newGood: number;
  /** Moved into Junk or Lost. */
  lost: number;
  /** Booked (bookedAt in the week). */
  booked: number;
}

export const NO_NUMBERS: WeekNumbers = { calls: 0, reached: 0, newGood: 0, lost: 0, booked: 0 };

/** The week's numbers, by society and by person, from its events and bookings. */
export function weekNumbers(
  events: readonly WeekEvent[],
  bookings: readonly { societyId: string; assignedToId: string | null }[],
  goodIds: ReadonlySet<string>,
  lostIds: ReadonlySet<string>,
): { total: WeekNumbers; bySociety: Map<string, WeekNumbers>; byPerson: Map<string, WeekNumbers> } {
  const total = { ...NO_NUMBERS };
  const bySociety = new Map<string, WeekNumbers>();
  const byPerson = new Map<string, WeekNumbers>();
  const add = (k: keyof WeekNumbers, societyId: string, person: string | null) => {
    total[k]++;
    const s = bySociety.get(societyId) ?? { ...NO_NUMBERS };
    s[k]++;
    bySociety.set(societyId, s);
    const key = person ?? '';
    const p = byPerson.get(key) ?? { ...NO_NUMBERS };
    p[k]++;
    byPerson.set(key, p);
  };
  for (const e of events) {
    if (e.kind === 'CONTACTED') {
      add('calls', e.societyId, e.byId);
      if (e.reached) add('reached', e.societyId, e.byId);
    } else if (e.toStageId) {
      if (goodIds.has(e.toStageId) && !(e.fromStageId && goodIds.has(e.fromStageId))) add('newGood', e.societyId, e.byId);
      if (lostIds.has(e.toStageId) && !(e.fromStageId && lostIds.has(e.fromStageId))) add('lost', e.societyId, e.byId);
    }
  }
  for (const b of bookings) add('booked', b.societyId, b.assignedToId);
  return { total, bySociety, byPerson };
}

/** "+12" / "−3" / "same", against last week. */
export function change(now: number, before: number): string {
  if (now === before) return 'same';
  return now > before ? `+${n(now - before)}` : `−${n(before - now)}`;
}

// ── The Excel download ─────────────────────────────────────────

/**
 * The report as CSV for Excel: one row per society (category, possession,
 * numbers, value, owner, the week's calls, the action), a blank line, then
 * one row per person (societies, calls planned, weeks of calling). A BOM so
 * Excel reads the ₹ and the dashes.
 */
export function reportCsv(planned: readonly PlannedSociety[], weeks: readonly PersonWeek[], callsBySociety: ReadonlyMap<string, WeekNumbers>): string {
  const head = ['Category', 'Society', 'Owner', 'Possession', 'Response', 'Total leads', 'New', 'In calling', 'Good', 'Booked', 'Junk/lost', 'No wing', 'Value (lakh)', 'Calls this week', 'Next step'];
  const lines = [csvLine(head)];
  for (const s of planned) {
    lines.push(
      csvLine([
        CATEGORY_LABEL[s.category],
        s.name,
        s.owner ?? 'Nobody',
        possessionText(s),
        s.heat ? s.heat[0] + s.heat.slice(1).toLowerCase() : 'Too early',
        s.total,
        s.notCalled,
        s.inCalling,
        s.good,
        s.booked,
        s.lost,
        s.noWing,
        valueLabel(s.valueFrom, s.valueTo)?.replace(' L', '') ?? '',
        callsBySociety.get(s.id)?.calls ?? 0,
        s.action,
      ]),
    );
  }
  lines.push('\r\n', csvLine(['Person', 'Societies', 'Calls planned this week', 'Calls waiting', 'Weeks of calling', 'This week']));
  for (const w of weeks) {
    lines.push(csvLine([w.name, w.societies, Math.min(w.load, w.capacity), Math.max(0, w.load - w.capacity), Number(w.weeks.toFixed(1)), w.lines.map((l) => `${l.days} ${l.society} (${l.calls})`).join('; ')]));
  }
  return `\uFEFF${lines.join('')}`;
}
