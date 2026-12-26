import { describe, expect, it } from 'vitest';
import { planSociety, planWeeks, readPlanInput, sortPlanned, type PlanSociety } from '@/modules/studio-practice/society-plan';
import { change, positionText, possessionText, reportCsv, weekNumbers, weeklyReport } from '@/modules/studio-practice/society-report';

/** The society weekly report (owner, 26 Dec 2026), written like the head's own "Society weekly report and calling plan". */

const NOW = new Date('2026-12-26T06:00:00Z');
const m = (y: number, mo: number) => new Date(Date.UTC(y, mo - 1, 1));

function soc(over: Partial<PlanSociety> & { name: string }): PlanSociety {
  return {
    id: over.name,
    ownerId: 'kesiya',
    owner: 'Kesiya',
    wings: [{ name: 'A', possessionOn: m(2027, 1), notCalled: 0 }],
    total: 100,
    notCalled: 0,
    inCalling: 0,
    good: 0,
    booked: 0,
    lost: 0,
    noWing: 0,
    heat: 'COLD',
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

const planned = sortPlanned(
  [
    soc({ name: 'Millennium Falcon', total: 387, notCalled: 67, inCalling: 103, good: 78, booked: 1, lost: 139, heat: 'WARM', valueFrom: 8, valueTo: 8 }),
    soc({ name: 'Camellia Ph 1', ownerId: 'nikita', owner: 'Nikita', total: 567, notCalled: 284, inCalling: 102, good: 56, lost: 125, heat: 'WARM' }),
    soc({ name: 'Godrej Meadows', wings: [{ name: 'T1', possessionOn: m(2027, 5), notCalled: 656 }], total: 1109, notCalled: 656 }),
    soc({ name: 'Sukhwani', ownerId: 'dehu', owner: 'Dehu', total: 220, lost: 212 }),
    soc({ name: 'Yashone Eternity', ownerId: 'dehu', owner: 'Dehu', wings: [{ name: 'Main', possessionOn: null, notCalled: 0 }], total: 54, lost: 43 }),
    soc({ name: '27 Grand T2', ownerId: null, owner: null, total: 72, notCalled: 25, inCalling: 30, good: 9, lost: 8 }),
  ].map((s) => planSociety(s, NOW)),
  NOW,
);
const weeks = planWeeks(planned, NOW);
const report = weeklyReport(planned, weeks, NOW);

describe('the report', () => {
  it('groups the societies the way the head does', () => {
    expect(report.sections.map((s) => [s.key, s.societies.map((x) => x.name)])).toEqual([
      ['close', ['Millennium Falcon']],
      ['call', ['Camellia Ph 1', '27 Grand T2']],
      ['hold', ['Godrej Meadows']],
      ['close-out', ['Sukhwani']],
      ['data', ['Yashone Eternity']],
    ]);
  });
  it('opens with the summary: the gap, best performing, owners needed', () => {
    expect(report.summary.join(' ')).toMatch(/Best performing society: Millennium Falcon\. Possession Jan, 78 good leads of 387, 1 booked, about 8 L average value\./);
    expect(report.summary[0]).toBe('The biggest gap is leads not reached in societies whose possession is near: about 611 leads across 3 societies.');
    expect(report.summary.join(' ')).toMatch(/need an owner before calling can start: 27 Grand T2|needs an owner before calling can start: 27 Grand T2/);
  });
  it('the action plan: this week from each person, a hold in its month', () => {
    expect(report.thisWeek.some((i) => i.text.startsWith('Millennium Falcon (Kesiya, Mon'))).toBe(true);
    expect(report.thisWeek.some((i) => i.text.startsWith('Sukhwani (Dehu): Calling finished'))).toBe(true);
    expect(report.monthAfter.label).toBe('February 2027');
    expect(report.monthAfter.items.map((i) => i.societyId)).toEqual(['Godrej Meadows']);
  });
  it('data to collect names what is missing', () => {
    expect(report.dataToCollect.map((d) => d.text)).toContain('Yashone Eternity: possession date for each wing.');
    expect(report.dataToCollect.map((d) => d.text)).toContain('Camellia Ph 1: average project value.');
  });
  it('possession and lead position in words', () => {
    const p = planned.find((s) => s.name === 'Millennium Falcon')!;
    expect(possessionText(p)).toBe('Jan');
    expect(positionText(p)).toBe('387 total; 78 good; 67 new; 103 in calling; 139 junk/lost; 1 booking');
    expect(possessionText(planSociety(soc({ name: 'x', wings: [{ name: 'B', possessionOn: m(2027, 3), notCalled: 0 }, { name: 'C', possessionOn: m(2027, 4), notCalled: 0 }] }), NOW))).toBe('B Mar, C Apr');
  });
});

describe('rebalancing', () => {
  it('moves waiting work to the lightest person, only when it helps, and never piles both on one', () => {
    const big = sortPlanned(
      [
        soc({ name: 'A1', ownerId: 'babli', owner: 'Babli', total: 1000, notCalled: 900 }),
        soc({ name: 'A2', ownerId: 'babli', owner: 'Babli', total: 600, notCalled: 500 }),
        soc({ name: 'A3', ownerId: 'babli', owner: 'Babli', total: 300, notCalled: 250 }),
        soc({ name: 'K1', ownerId: 'khushi', owner: 'Khushi', total: 100, notCalled: 60 }),
        soc({ name: 'D1', ownerId: 'dehu', owner: 'Dehu', total: 100, notCalled: 80 }),
      ].map((s) => planSociety(s, NOW)),
      NOW,
    );
    const r = weeklyReport(big, planWeeks(big, NOW), NOW);
    expect(r.rebalance.length).toBe(2);
    expect(r.rebalance[0]).toMatch(/from Babli to Khushi/);
    expect(r.rebalance[1]).toMatch(/from Babli to Dehu/);
  });
});

describe('the week’s numbers', () => {
  const good = new Set(['eff', 'conv']);
  const lost = new Set(['junk']);
  const r = weekNumbers(
    [
      { kind: 'CONTACTED', societyId: 's1', byId: 'kesiya', reached: true },
      { kind: 'CONTACTED', societyId: 's1', byId: 'kesiya', reached: false },
      { kind: 'STAGE_CHANGED', societyId: 's1', byId: 'kesiya', fromStageId: 'new', toStageId: 'eff' },
      { kind: 'STAGE_CHANGED', societyId: 's1', byId: 'kesiya', fromStageId: 'eff', toStageId: 'conv' },
      { kind: 'STAGE_CHANGED', societyId: 's2', byId: 'dehu', fromStageId: 'c1', toStageId: 'junk' },
    ],
    [{ societyId: 's1', assignedToId: 'kesiya' }],
    good,
    lost,
  );
  it('counts calls, people reached, new good (not good to good), junk and bookings', () => {
    expect(r.total).toEqual({ calls: 2, reached: 1, newGood: 1, lost: 1, booked: 1 });
    expect(r.byPerson.get('dehu')).toEqual({ calls: 0, reached: 0, newGood: 0, lost: 1, booked: 0 });
  });
  it('against the week before', () => {
    expect(change(12, 9)).toBe('+3');
    expect(change(4, 9)).toBe('−5');
    expect(change(4, 4)).toBe('same');
  });
});

describe('the Excel download', () => {
  it('one row per society, then one per person, Excel-safe', () => {
    const csv = reportCsv(planned, weeks, new Map([['Millennium Falcon', { calls: 40, reached: 10, newGood: 2, lost: 3, booked: 0 }]]));
    expect(csv.startsWith('\uFEFFCategory,Society,Owner')).toBe(true);
    expect(csv).toMatch(/Close now,Millennium Falcon,Kesiya,Jan,Warm,387,67,103,78,1,139,1?\d*,8,40,/);
    expect(csv).toMatch(/\r\nPerson,Societies,Calls planned this week/);
  });
});

describe('the plan card', () => {
  it('reads value, hold and far away', () => {
    expect(readPlanInput({ action: '  Call B wing only ', valueFrom: '8', valueTo: '10', holdUntil: '2027-02', holdReason: 'Possession May', farAway: 'on' }, NOW)).toEqual({
      ok: true,
      value: { category: null, categoryReason: null, weeklyCalls: null, weekFirst: false, action: 'Call B wing only', valueFrom: 8, valueTo: 10, holdUntil: m(2027, 2), holdReason: 'Possession May', farAway: true },
    });
    expect(readPlanInput({ valueFrom: '12' }, NOW)).toMatchObject({ ok: true, value: { valueFrom: 12, valueTo: 12, action: null, holdUntil: null, farAway: false } });
  });
  it('refuses in words', () => {
    expect(readPlanInput({ valueFrom: '8.5' }, NOW)).toEqual({ ok: false, error: 'Value in whole lakh, like 8 and 10.' });
    expect(readPlanInput({ valueFrom: '10', valueTo: '8' }, NOW)).toMatchObject({ ok: false });
    expect(readPlanInput({ holdUntil: '2027-02' }, NOW)).toEqual({ ok: false, error: 'Say in a line why it is on hold, so the team knows.' });
    expect(readPlanInput({ holdUntil: '2026-12', holdReason: 'x' }, NOW)).toEqual({ ok: false, error: 'Hold until a month after this one.' });
  });
});

describe('the printed report’s front page', () => {
  it('four headline numbers and the one message', () => {
    expect(report.headlines.map((h) => h.label)).toEqual(['Societies in the plan', 'Leads not reached, possession near', 'Societies with Kesiya', 'Societies to close out']);
    expect(report.headlines[1]!.value).toBe('611');
    expect(report.message).toMatch(/short of calling/);
  });
  it('leads not reached: near first, then later or on hold, biggest first', () => {
    expect(report.notReached.near.map((r) => [r.name, r.leads])).toEqual([
      ['Camellia Ph 1', 386],
      ['Millennium Falcon', 170],
      ['27 Grand T2', 55],
    ]);
    expect(report.notReached.later).toEqual([{ societyId: 'Godrej Meadows', name: 'Godrej Meadows', leads: 656, when: 'May, on hold' }]);
  });
});
