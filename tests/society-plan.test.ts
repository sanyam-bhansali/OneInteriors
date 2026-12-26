import { describe, expect, it } from 'vitest';
import {
  CALLS_PER_DAY,
  CALL_DAYS,
  planSociety,
  readCallsPerDay,
  readPlanInput,
  planWeeks,
  readWeek,
  sortPlanned,
  timingOf,
  valueLabel,
  weekStart,
  weekToken,
  wingOrder,
  type PlanSociety,
} from '@/modules/studio-practice/society-plan';

/**
 * The weekly society plan (owner, 26 Dec 2026), run over the societies of
 * the sales head's handwritten Society Weekly Report of that day. Numbers
 * are as written there; the category each lands in is the report's action.
 */

const NOW = new Date('2026-12-26T06:00:00Z');
const m = (y: number, mo: number) => new Date(Date.UTC(y, mo - 1, 1));

function soc(over: Partial<PlanSociety> & { name: string }): PlanSociety {
  return {
    id: over.name,
    ownerId: 'kesiya',
    owner: 'Kesiya',
    wings: [{ name: 'A', possessionOn: m(2027, 1), notCalled: over.notCalled ?? 0 }],
    total: 100,
    notCalled: 0,
    inCalling: 0,
    good: 0,
    booked: 0,
    lost: 0,
    noWing: 0,
    heat: null,
    done: false,
    holdUntil: null,
    holdReason: null,
    actionNote: null,
    valueFrom: null,
    valueTo: null,
    farAway: false,
    ...over,
  };
}

const cat = (s: PlanSociety) => planSociety(s, NOW).category;

describe('categories, against the handwritten report', () => {
  it('Close now: possession near, calling done, Hot', () => {
    expect(cat(soc({ name: 'Millennium Falcon', total: 387, notCalled: 60, good: 78, booked: 1, lost: 120, heat: 'HOT', valueFrom: 8, valueTo: 8 }))).toBe('CLOSE');
    expect(cat(soc({ name: 'Legacy Kairos', wings: [{ name: 'A', possessionOn: m(2026, 11), notCalled: 10 }], total: 300, notCalled: 10, good: 80, booked: 6, lost: 150, heat: 'HOT' }))).toBe('CLOSE');
    expect(cat(soc({ name: 'Pebbles', total: 270, notCalled: 93, good: 56, booked: 1, lost: 60, heat: 'HOT' }))).toBe('CLOSE');
  });

  it('Call now: possession near, most leads not called', () => {
    const hill = soc({
      name: 'Godrej Hill Retreat',
      wings: [
        { name: 'B', possessionOn: m(2026, 12), notCalled: 480 },
        { name: 'C', possessionOn: m(2028, 1), notCalled: 400 },
      ],
      total: 981,
      notCalled: 880,
      heat: 'COLD',
    });
    const p = planSociety(hill, NOW);
    expect(p.category).toBe('CALL');
    expect(p.keyWing?.name).toBe('B');
    expect(p.suggested).toMatch(/Start with B \(480\)/);
    /* C (2028) is not this week's calling. */
    expect(p.suggested).not.toMatch(/C \(400\)/);
    expect(cat(soc({ name: 'Camellia Ph 1', total: 567, notCalled: 285, good: 45, lost: 120, heat: 'HOT' }))).toBe('CALL');
    expect(cat(soc({ name: 'Canary Ph 2', wings: [{ name: 'A', possessionOn: m(2027, 3), notCalled: 395 }], total: 465, notCalled: 395, heat: null }))).toBe('CALL');
  });

  it('Calling 1–4 counts as not reached yet (Godrej Woodsville: 93 in New, 479 in Calling)', () => {
    expect(cat(soc({ name: 'Godrej Woodsville', total: 745, notCalled: 93, inCalling: 479, good: 68, lost: 105, heat: 'WARM' }))).toBe('CALL');
    expect(planSociety(soc({ name: 'VTP Bellissimo', total: 242, inCalling: 193, good: 34 }), NOW).suggested).toBe('Keep calling: 193 in Calling 1–4.');
    /* Millennium Falcon, live: 67 in New and 103 in Calling of 387 (44%): calling done, so Close now. */
    expect(cat(soc({ name: 'Millennium Falcon live', total: 387, notCalled: 67, inCalling: 103, good: 78, booked: 1, lost: 139, heat: 'WARM' }))).toBe('CLOSE');
  });

  it('Re-call: possession here, calling done, cold', () => {
    expect(cat(soc({ name: 'Ganesh Gracia', wings: [{ name: 'A', possessionOn: m(2026, 12), notCalled: 5 }], total: 104, notCalled: 5, inCalling: 10, good: 17, lost: 64, heat: 'COLD' }))).toBe('RECALL');
    expect(cat(soc({ name: 'Lush Residency', wings: [{ name: 'D', possessionOn: m(2026, 12), notCalled: 4 }], total: 260, notCalled: 4, inCalling: 4, good: 15, lost: 213, heat: 'COLD' }))).toBe('RECALL');
  });

  it('Hold: possession 3+ months away comes back 3 months before', () => {
    const meadows = planSociety(soc({ name: 'Godrej Meadows', wings: [{ name: 'A', possessionOn: m(2027, 5), notCalled: 640 }], total: 1109, notCalled: 640, heat: 'COLD' }), NOW);
    expect(meadows.category).toBe('HOLD');
    expect(meadows.holdEnds).toEqual(m(2027, 2));
    expect(meadows.calls).toBe(0);
  });

  it('Hold by hand wins, with its reason (18 Magnitude kept P2)', () => {
    const p = planSociety(soc({ name: '18 Magnitude', wings: [{ name: 'B', possessionOn: m(2027, 3), notCalled: 277 }], total: 277, notCalled: 277, holdUntil: m(2027, 2), holdReason: 'Kept P2' }), NOW);
    expect(p.category).toBe('HOLD');
    expect(p.action).toBe('Held until Feb 2027: Kept P2.');
  });

  it('Data required: no wing has a possession date', () => {
    expect(cat(soc({ name: 'Yashone Eternity', wings: [{ name: 'A', possessionOn: null, notCalled: 0 }], total: 54, lost: 38 }))).toBe('DATA');
  });

  it('Mark done: calling finished and 85%+ Junk or Lost (Sukhwani 209 of 220)', () => {
    expect(cat(soc({ name: 'Sukhwani', wings: [{ name: 'A', possessionOn: m(2026, 12), notCalled: 0 }], total: 220, lost: 209, heat: 'COLD' }))).toBe('MARK_DONE');
    expect(cat(soc({ name: 'Mantra Mirai', wings: [{ name: 'A', possessionOn: m(2025, 6), notCalled: 0 }], total: 173, lost: 151, heat: 'COLD' }))).toBe('MARK_DONE');
  });

  it('marked done stays done; a typed action replaces the suggestion', () => {
    expect(cat(soc({ name: 'Old', done: true }))).toBe('DONE');
    const p = planSociety(soc({ name: 'K-Pune', total: 229, notCalled: 126, actionNote: 'Calling done: mark the society done' }), NOW);
    expect(p.action).toBe('Calling done: mark the society done');
  });

  it('a society with wings but most leads in none gets a data warning', () => {
    const p = planSociety(
      soc({ name: 'Aros', wings: [{ name: 'A', possessionOn: m(2027, 1), notCalled: 0 }, { name: 'B', possessionOn: m(2027, 1), notCalled: 0 }], total: 100, noWing: 80, notCalled: 60 }),
      NOW,
    );
    expect(p.wingData).toBe(true);
  });
});

describe('timing and order', () => {
  it('the near wing with most to call decides; else the next one ahead; else the last past', () => {
    expect(timingOf([{ name: 'A', possessionOn: m(2027, 6), notCalled: 1 }], NOW).timing).toBe('LATER');
    expect(timingOf([{ name: 'A', possessionOn: m(2025, 1), notCalled: 1 }], NOW).timing).toBe('PAST');
    expect(timingOf([], NOW).timing).toBe('NONE');
  });
  it('wings to call: the near ones only, when there are any; else nearest first', () => {
    expect(wingOrder([{ name: 'C', possessionOn: m(2027, 4), notCalled: 100 }, { name: 'B', possessionOn: m(2027, 1), notCalled: 50 }, { name: 'D', possessionOn: null, notCalled: 9 }], NOW)).toBe('B (50)');
    expect(wingOrder([{ name: 'C', possessionOn: m(2027, 6), notCalled: 100 }, { name: 'B', possessionOn: m(2027, 5), notCalled: 50 }, { name: 'D', possessionOn: null, notCalled: 9 }], NOW)).toBe('B (50), C (100), D (9)');
  });
  it('far away goes last; then nearer possession, then the higher value', () => {
    const near = planSociety(soc({ name: 'Near', notCalled: 80 }), NOW);
    const far = planSociety(soc({ name: 'Moshi', notCalled: 80, farAway: true }), NOW);
    const rich = planSociety(soc({ name: 'ANP', notCalled: 80, valueFrom: 25, valueTo: 30 }), NOW);
    expect(sortPlanned([far, near, rich], NOW).map((s) => s.name)).toEqual(['ANP', 'Near', 'Moshi']);
  });
  it('value as written', () => {
    expect(valueLabel(8, 10)).toBe('8–10 L');
    expect(valueLabel(12, null)).toBe('12 L');
    expect(valueLabel(null, null)).toBeNull();
  });
});

describe('the week, per person', () => {
  const planned = [
    planSociety(soc({ name: 'Millennium Falcon', total: 387, notCalled: 60, good: 78, booked: 1, lost: 120, heat: 'HOT' }), NOW),
    planSociety(soc({ name: 'Infinity Avana', wings: [{ name: 'A', possessionOn: m(2027, 3), notCalled: 313 }], total: 359, notCalled: 313 }), NOW),
    planSociety(soc({ name: 'Sky World', total: 101, notCalled: 95 }), NOW),
    planSociety(soc({ name: 'Pebbles', ownerId: 'khushi', owner: 'Khushi', total: 270, notCalled: 93, good: 56, booked: 1, heat: 'HOT' }), NOW),
    planSociety(soc({ name: 'Mahindra Happiest', ownerId: null, owner: null, wings: [{ name: 'A', possessionOn: null, notCalled: 771 }], total: 920, notCalled: 771 }), NOW),
  ];
  const weeks = planWeeks(planned, NOW);
  const kesiya = weeks.find((w) => w.memberId === 'kesiya')!;

  it('fills up to 60 a day for 6 days, Close now first', () => {
    expect(kesiya.capacity).toBe(CALLS_PER_DAY * CALL_DAYS);
    expect(kesiya.lines[0]).toMatchObject({ society: 'Millennium Falcon', category: 'CLOSE', calls: 137, days: 'Mon–Wed' });
    expect(kesiya.lines.reduce((n, l) => n + l.calls, 0)).toBe(360);
  });
  it('what does not fit waits, and too much work is flagged', () => {
    expect(kesiya.load).toBe(137 + 313 + 95);
    expect(kesiya.lines.at(-1)).toMatchObject({ calls: 360 - 137 - kesiya.lines[1]!.calls });
    expect(kesiya.waiting.length + kesiya.lines.length).toBe(3);
    expect(kesiya.overloaded).toBe(false);
  });
  it('the busiest person first, nobody last', () => {
    expect(weeks[0]!.memberId).toBe('kesiya');
    expect(weeks.at(-1)!.name).toBe('Nobody');
  });
});

describe('weeks', () => {
  it('a week starts Monday 00:00 in India', () => {
    expect(weekToken(weekStart(NOW))).toBe('2026-12-21');
    expect(weekToken(readWeek('2026-12-17', NOW))).toBe('2026-12-14');
    expect(weekToken(readWeek('nonsense', NOW))).toBe('2026-12-21');
  });
});

describe('set by hand, where the rules guess wrong (owner, 26 Dec 2026)', () => {
  const hill = soc({ name: 'Godrej Hill Retreat', total: 700, notCalled: 614 });
  it('a group set by hand wins, and the rules\' own group is kept', () => {
    const p = planSociety({ ...hill, categoryOverride: 'HOLD', categoryReason: 'Builder delayed possession' }, NOW);
    expect(p.category).toBe('HOLD');
    expect(p.autoCategory).toBe('CALL');
    expect(p.categoryByHand).toBe(true);
    expect(p.suggested).toBe('On hold: Builder delayed possession.');
  });
  it('never over a society marked done', () => {
    const p = planSociety({ ...hill, done: true, categoryOverride: 'CALL', categoryReason: 'x' }, NOW);
    expect(p.category).toBe('DONE');
    expect(p.categoryByHand).toBe(false);
  });
  it('calls this week by hand, 0 skips the week', () => {
    expect(planSociety({ ...hill, weeklyCalls: 150 }, NOW).calls).toBe(150);
    const skip = planSociety({ ...hill, weeklyCalls: 0 }, NOW);
    expect(skip.calls).toBe(0);
    const weeks = planWeeks([skip], NOW);
    expect(weeks[0]?.lines ?? []).toHaveLength(0);
  });
  it('first in the week, calls a day per person, and held societies with calls by hand count in the load', () => {
    const a = planSociety(soc({ name: 'Hot one', total: 300, notCalled: 10, good: 90, heat: 'HOT' }), NOW);
    const b = planSociety({ ...hill, weekFirst: true }, NOW);
    const c = planSociety({ ...soc({ name: 'Meadows', wings: [{ name: 'A', possessionOn: m(2027, 6), notCalled: 600 }], total: 600, notCalled: 600 }), weeklyCalls: 40 }, NOW);
    expect(c.category).toBe('HOLD');
    const [w] = planWeeks([a, b, c], NOW, 60, new Map([[a.ownerId!, 40]]));
    expect(w!.perDay).toBe(40);
    expect(w!.capacity).toBe(240);
    expect(w!.lines[0]).toMatchObject({ society: 'Godrej Hill Retreat', byHand: true });
    expect(w!.load).toBeGreaterThan(w!.capacity);
    expect(w!.load).toBe(b.calls + a.calls + 40);
  });
  it('the plan card: group needs a reason; calls a whole number', () => {
    expect(readPlanInput({ category: 'HOLD' }, NOW)).toEqual({ ok: false, error: 'Say in a line why it belongs in that group, so the team knows.' });
    expect(readPlanInput({ category: 'NOPE' }, NOW)).toMatchObject({ ok: false });
    expect(readPlanInput({ weeklyCalls: '12.5' }, NOW)).toMatchObject({ ok: false });
    expect(readPlanInput({ category: 'CLOSE', categoryReason: 'Two site visits booked', weeklyCalls: '0', weekFirst: 'on' }, NOW)).toMatchObject({
      ok: true,
      value: { category: 'CLOSE', categoryReason: 'Two site visits booked', weeklyCalls: 0, weekFirst: true },
    });
    expect(readCallsPerDay('')).toEqual({ ok: true, value: null });
    expect(readCallsPerDay('45')).toEqual({ ok: true, value: 45 });
    expect(readCallsPerDay('0')).toMatchObject({ ok: false });
  });
});
