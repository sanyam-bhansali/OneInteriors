import { describe, expect, it } from 'vitest';
import { enteredPreExecution, siteStartOf } from '@/modules/studio-design/pre-execution-rules';
import { messageFor } from '@/modules/notify/messages';
import { tabCounts, tabSections } from '@/modules/studio/board-view';

/* Pre-execution on the Execution tab, and an alert to both teams (the execution meeting, 17 Dec 2026). */

describe('entering pre-execution', () => {
  const now = new Date('2026-12-18T06:30:00.000Z');
  it('is this write when the phase moved at its own time', () => {
    expect(enteredPreExecution({ phase: 'PRE_EXECUTION', phaseAt: now }, now)).toBe(true);
  });
  it('is not a later tick on a project already in pre-execution', () => {
    expect(enteredPreExecution({ phase: 'PRE_EXECUTION', phaseAt: new Date('2026-12-17T06:30:00.000Z') }, now)).toBe(false);
  });
  it('is not a move straight on to execution, or a project still in design', () => {
    expect(enteredPreExecution({ phase: 'EXECUTION', phaseAt: now }, now)).toBe(false);
    expect(enteredPreExecution({ phase: 'DESIGN', phaseAt: null }, now)).toBe(false);
  });
});

describe('the day site work starts', () => {
  it('is the first stage after design, not the day design ended', () => {
    expect(siteStartOf([{ kind: 'DESIGN', plannedStart: '2026-11-01' }, { kind: 'CIVIL', plannedStart: '2027-01-05' }, { kind: 'CARPENTRY', plannedStart: '2027-01-20' }])).toBe('2027-01-05');
  });
  it('is unknown until execution is planned', () => {
    expect(siteStartOf([{ kind: 'DESIGN', plannedStart: '2026-11-01' }])).toBeNull();
  });
});

describe('the alert', () => {
  const m = messageFor({ kind: 'pre-execution', projectId: 'p1', client: 'Asha Rao', siteStartsOn: '2027-01-05' });
  it('names the client and the planned site start, and opens Design on the studio side', () => {
    expect(m.title).toBe('Asha Rao is in pre-execution');
    expect(m.body).toContain('Site work is planned from 5 Jan.');
    expect(m.url).toBe('/studio/projects/p1?tab=design');
  });
  it('leaves the date out when there is none', () => {
    expect(messageFor({ kind: 'pre-execution', projectId: 'p1', client: 'Asha Rao', siteStartsOn: null }).body).not.toContain('planned from');
  });
});

describe('the lifecycle tabs', () => {
  const board = { design: ['d1', 'd2'], preExecution: ['p1'], execution: ['e1'], snags: ['s1'], completed: ['c1', 'c2'] };
  it('lists pre-execution under both Design and Execution', () => {
    expect(tabSections(board, 'design')).toEqual({ cards: ['d1', 'd2'], pre: ['p1'] });
    expect(tabSections(board, 'execution')).toEqual({ cards: ['e1'], pre: ['p1'] });
    expect(tabSections(board, 'snags')).toEqual({ cards: ['s1'], pre: [] });
  });
  it('counts them on both tabs', () => {
    expect(tabCounts(board)).toEqual({ design: 3, execution: 2, snags: 1, completed: 2 });
  });
});
