import { describe, expect, it } from 'vitest';
import { asExecFilter, execRows, execTotals, handoversSoon, lateSteps, type ExecProjectInput } from '@/modules/studio/execution-desk-rules';
import { calendarOf } from '@/modules/project/working-days';
import { DESKS, parseHomePrefs } from '@/modules/studio/home-prefs';

const cal = calendarOf({ workingDays: [1, 2, 3, 4, 5, 6], holidays: [] });
const today = '2026-12-24';

const p = (over: Partial<ExecProjectInput> & { id: string }): ExecProjectInput => ({
  client: `Client ${over.id}`,
  flat: 'Tower A',
  stageNow: 'Carpentry',
  pct: 40,
  handoverOn: '2027-01-10',
  committedHandover: '2027-01-10',
  committed: true,
  lateDays: 0,
  onHold: false,
  supervisor: 'Sunil',
  postedToday: null,
  openSteps: [],
  openSnags: 0,
  ...over,
});

describe('the Execution desk', () => {
  it('counts a step late only on a committed plan, never on hold, and never before its day', () => {
    const steps = [
      { id: 's1', label: 'Carcass', stage: 'Carpentry', plannedOn: '2026-12-18' },
      { id: 's2', label: 'Shutters', stage: 'Carpentry', plannedOn: '2026-12-24' },
      { id: 's3', label: 'Undated', stage: 'Carpentry', plannedOn: null },
    ];
    const rows = lateSteps([p({ id: 'a', openSteps: steps }), p({ id: 'b', committed: false, openSteps: steps }), p({ id: 'c', onHold: true, openSteps: steps })], today, cal);
    expect(rows.map((r) => [r.projectId, r.stepId])).toEqual([['a', 's1']]);
    // 18 Dec (Fri) to 24 Dec (Thu), Sundays off: 19, 21, 22, 23, 24 = 5 working days.
    expect(rows[0]!.lateBy).toBe(5);
  });

  it('lists handovers in the next 30 days, soonest first, with how they stand', () => {
    const rows = handoversSoon(
      [
        p({ id: 'late', handoverOn: '2027-01-18', committedHandover: null, lateDays: 4 }),
        p({ id: 'moved', handoverOn: '2027-01-12', committedHandover: '2027-01-06' }),
        p({ id: 'ok', handoverOn: '2026-12-29', committedHandover: '2026-12-29' }),
        p({ id: 'far', handoverOn: '2027-03-01' }),
        p({ id: 'past', handoverOn: '2026-12-20' }),
      ],
      today,
    );
    expect(rows.map((r) => [r.projectId, r.tone, r.note])).toEqual([
      ['ok', 'good', 'On time'],
      ['moved', 'warn', 'Moved'],
      ['late', 'bad', '4 days late'],
    ]);
    expect(rows[1]!.movedFrom).toBe('2027-01-06');
  });

  it('filters and orders the project table', () => {
    const list = [p({ id: 'a', lateDays: 2 }), p({ id: 'b', postedToday: '10:40' }), p({ id: 'c', lateDays: 9 }), p({ id: 'd', onHold: true })];
    expect(execRows(list, 'all').map((r) => r.id)).toEqual(['c', 'a', 'b', 'd']);
    expect(execRows(list, 'late').map((r) => r.id)).toEqual(['c', 'a']);
    expect(execRows(list, 'quiet').map((r) => r.id)).toEqual(['c', 'a']);
    expect(asExecFilter('nonsense')).toBe('all');
  });

  it('adds up the tiles', () => {
    const t = execTotals([p({ id: 'a', lateDays: 2, postedToday: '09:00' }), p({ id: 'b', lateDays: 5, committed: false, handoverOn: '2026-12-30' }), p({ id: 'c', handoverOn: null })], today);
    expect(t).toMatchObject({ inExecution: 3, updatedToday: 1, late: 2, lateDaysTotal: 7, handoversSoon: 2, notCommitted: 1 });
    expect(t.firstHandover).toEqual({ client: 'Client b', on: '2026-12-30' });
  });

  it('keeps the execution desk as a home choice', () => {
    expect(DESKS).toContain('execution');
    expect(parseHomePrefs({ desk: 'execution' }).desk).toBe('execution');
    expect(parseHomePrefs({ desk: 'factory' }).desk).toBe('standard');
  });
});
