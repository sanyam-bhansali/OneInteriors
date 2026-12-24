import { describe, expect, it } from 'vitest';
import { checkReasons, DEFAULT_REASONS, readReasons, storedReason } from '@/modules/project/delay-reasons';
import { shiftAfter, spreadHandover, stepGap, stretchStage, weightForDays, type PlanStepDay } from '@/modules/project/plan-dates';
import { overallDelay, reasonWords, type RuleStage } from '@/modules/project/project-rules';
import { calendarOf, isWorkingDay } from '@/modules/project/working-days';

/**
 * Changing an execution plan's dates, and the studio's delay reasons (owner
 * and the execution team, 17 Dec 2026).
 */

/** Tuesday to Sunday, one holiday. */
const CAL = calendarOf({ workingDays: [2, 3, 4, 5, 6, 7], holidays: ['2026-12-25'] });
const TODAY = '2026-12-17';
const stage = (id: string, kind: RuleStage['kind'], plannedStart: string, plannedEnd: string, actualEnd: string | null = null): RuleStage => ({ id, kind, name: id, plannedStart, plannedEnd, actualEnd });
const STAGES = [
  stage('design', 'DESIGN', '2026-10-01', '2026-11-30', '2026-11-30'),
  stage('civil', 'CIVIL', '2026-12-01', '2026-12-18'),
  stage('carp', 'CARPENTRY', '2026-12-19', '2027-01-10'),
  stage('hand', 'HANDOVER', '2027-01-12', '2027-01-20'),
];
const step = (id: string, stageId: string, day: string | null, done = false, inScope = true): PlanStepDay => ({ id, stageId, day, done, inScope });
const STEPS = [
  step('d', 'design', '2026-11-30', true),
  step('a', 'civil', '2026-12-08', true),
  step('b', 'civil', '2026-12-18'),
  step('c', 'carp', '2026-12-22'),
  step('e', 'carp', '2027-01-10'),
  step('f', 'hand', '2027-01-20'),
];
const dayIn = (plan: { steps: { id: string; day: string }[] }, id: string) => plan.steps.find((s) => s.id === id)?.day;

describe('a new handover date', () => {
  it('lands on the date, in order, on working days, leaving what is done', () => {
    const r = spreadHandover(STAGES, STEPS, '2027-02-14', TODAY, CAL);
    if (!r.ok) throw new Error(r.error);
    const { plan } = r;
    expect(plan.rows[0]).toEqual({ stageId: 'hand', field: 'HANDOVER', from: '2027-01-20', to: '2027-02-14' });
    expect(dayIn(plan, 'f')).toBe('2027-02-14');
    expect(dayIn(plan, 'a')).toBeUndefined();
    expect(plan.stages.some((s) => s.stageId === 'design')).toBe(false);
    const days = ['b', 'c', 'e', 'f'].map((id) => dayIn(plan, id)!);
    expect(days).toEqual([...days].sort());
    expect(days.every((d) => isWorkingDay(d, CAL))).toBe(true);
    for (const s of plan.stages) expect(s.plannedStart <= s.plannedEnd).toBe(true);
    expect(plan.handoverDays).toBeGreaterThan(0);
  });

  it('plans overdue steps again from today, by weight, so the project is on the new plan', () => {
    const late = STAGES.map((s) => (s.id === 'civil' ? { ...s, plannedEnd: '2026-12-13' } : s));
    const steps = STEPS.map((s) => (s.id === 'b' ? { ...s, day: '2026-12-09' } : s));
    const r = spreadHandover(late, steps, '2027-02-14', TODAY, CAL);
    if (!r.ok) throw new Error(r.error);
    expect(dayIn(r.plan, 'b')! >= TODAY).toBe(true);
    expect(dayIn(r.plan, 'b')! < dayIn(r.plan, 'c')!).toBe(true);
    const civil = r.plan.stages.find((s) => s.stageId === 'civil')!;
    expect(civil.plannedStart).toBe('2026-12-01'); // under way: its start stays
    expect(civil.plannedEnd > TODAY).toBe(true);
    const after = late.map((s) => ({ ...s, ...(r.plan.stages.find((x) => x.stageId === s.id) ?? {}) }));
    expect(overallDelay(after, r.plan.rows.map((x) => ({ ...x, reason: 'CUSTOMER_CHANGE' as const, decisionId: null, at: new Date() })), TODAY, CAL)).toMatchObject({ forecastHandover: '2027-02-14', studioDays: 0 });
  });

  it('comes earlier too, never before today', () => {
    const r = spreadHandover(STAGES, STEPS, '2027-01-05', TODAY, CAL);
    if (!r.ok) throw new Error(r.error);
    expect(dayIn(r.plan, 'f')).toBe('2027-01-05');
    expect(r.plan.steps.every((s) => s.day >= TODAY && s.day <= '2027-01-05')).toBe(true);
  });

  it('refuses today or earlier, the same date, and a handover already done', () => {
    expect(spreadHandover(STAGES, STEPS, TODAY, TODAY, CAL).ok).toBe(false);
    expect(spreadHandover(STAGES, STEPS, '2027-01-20', TODAY, CAL).ok).toBe(false);
    expect(spreadHandover(STAGES, STEPS, 'soon', TODAY, CAL).ok).toBe(false);
    const done = STAGES.map((s) => (s.id === 'hand' ? { ...s, actualEnd: '2026-12-16' } : s));
    expect(spreadHandover(done, STEPS, '2027-02-14', TODAY, CAL).ok).toBe(false);
  });
});

describe('a step that takes days', () => {
  it('moves only what comes after it, in working days', () => {
    // After 'c' (index 3), five working days: the 25th off and Mondays off.
    const plan = shiftAfter(STAGES, STEPS, 'carp', 3, 5, TODAY, CAL);
    expect(plan.steps.map((s) => s.id)).toEqual(['e', 'f']);
    expect(plan.stages.map((s) => s.stageId)).toEqual(['carp', 'hand']);
    expect(plan.stages[0]!.plannedStart).toBe('2026-12-19');
    expect(plan.handoverDays).toBe(5);
    expect(plan.rows[0]!.field).toBe('HANDOVER');
  });

  it('a step taken out gives back exactly the days it took, never before today', () => {
    expect(stepGap(STAGES, STEPS, 'c', CAL)).toBe(3); // 18 Dec to 22 Dec: the 19th, 20th, 22nd
    const out = shiftAfter(STAGES, STEPS, 'carp', 3, -3, TODAY, CAL);
    expect(out.handoverDays).toBe(-3);
    // Putting it back returns the same handover.
    const back = STAGES.map((s) => ({ ...s, ...(out.stages.find((x) => x.stageId === s.id) ?? {}) }));
    const days = STEPS.map((s) => ({ ...s, day: dayIn(out, s.id) ?? s.day }));
    const again = shiftAfter(back, days, 'carp', 3, 3, TODAY, CAL);
    expect(again.stages.find((s) => s.stageId === 'hand')!.plannedEnd).toBe('2027-01-20');
    expect(shiftAfter(STAGES, STEPS, 'civil', 1, -60, TODAY, CAL).steps.every((s) => s.day >= TODAY)).toBe(true);
  });

  it('a step on the same day as the one before it takes none', () => {
    const steps = [...STEPS.slice(0, 4), step('c2', 'carp', '2026-12-22'), ...STEPS.slice(4)];
    expect(stepGap(STAGES, steps, 'c2', CAL)).toBe(0);
  });

  it('its weight comes from its days', () => {
    expect(weightForDays(0, 10_000, STAGES, CAL)).toBe(0);
    expect(weightForDays(4, 10_000, STAGES, CAL)).toBeGreaterThan(weightForDays(1, 10_000, STAGES, CAL));
  });
});

describe('reallocation by weight (owner, 24 Dec 2026)', () => {
  const W = (id: string, stageId: string, day: string, weightBp: number): PlanStepDay => ({ id, stageId, day, done: false, inScope: true, weightBp });
  const stages = [stage('civil', 'CIVIL', '2027-01-05', '2027-01-16'), stage('carp', 'CARPENTRY', '2027-01-19', '2027-02-09'), stage('hand', 'HANDOVER', '2027-02-10', '2027-02-16')];
  const steps = [W('c1', 'civil', '2027-01-10', 1000), W('c2', 'civil', '2027-01-16', 1000), W('k1', 'carp', '2027-01-22', 1000), W('k2', 'carp', '2027-02-09', 3000), W('h1', 'hand', '2027-02-16', 4000)];
  const today = '2026-12-20';

  it('a new handover keeps execution’s start and shares the days by weight', () => {
    const r = spreadHandover(stages, steps, '2027-03-02', today, CAL);
    if (!r.ok) throw new Error(r.error);
    const civil = r.plan.stages.find((s) => s.stageId === 'civil');
    expect(civil?.plannedStart ?? '2027-01-05').toBe('2027-01-05');
    const span = (a: string, b: string) => Math.abs(new Date(b).getTime() - new Date(a).getTime());
    // k2 weighs three times k1: it gets about three times the days after k1.
    const at = (id: string) => dayIn(r.plan, id) ?? steps.find((s) => s.id === id)!.day!;
    const k1 = at('k1'), k2 = at('k2'), c2 = at('c2');
    expect(span(k1, k2) / span(c2, k1)).toBeGreaterThan(2);
    expect(dayIn(r.plan, 'h1')).toBe('2027-03-02');
  });

  it('a stage’s new end keeps its start, shares its own days by weight, and moves what follows by the same working days', () => {
    const r = stretchStage(stages, steps, 'carp', '2027-02-16', today, CAL);
    if (!r.ok) throw new Error(r.error);
    const carp = r.plan.stages.find((s) => s.stageId === 'carp')!;
    expect(carp.plannedStart).toBe('2027-01-19');
    expect(carp.plannedEnd).toBe('2027-02-16');
    expect(dayIn(r.plan, 'k2')).toBe('2027-02-16');
    // k1 is a quarter of the stage's weight: it lands about a quarter of the way in, not 6 days later than before.
    expect(dayIn(r.plan, 'k1')! < '2027-01-27').toBe(true);
    expect(r.days).toBe(6);
    const hand = r.plan.stages.find((s) => s.stageId === 'hand')!;
    expect(hand.plannedStart).toBe('2027-02-17');
    expect(dayIn(r.plan, 'h1')).toBe('2027-02-23');
    expect(r.plan.stages.some((s) => s.stageId === 'civil')).toBe(false);
    expect(dayIn(r.plan, 'c1')).toBeUndefined();
  });

  it('refuses a done stage, a day before it starts, and the same day', () => {
    expect(stretchStage(stages, steps, 'carp', '2027-02-09', today, CAL).ok).toBe(false);
    expect(stretchStage(stages, steps, 'carp', '2027-01-10', today, CAL).ok).toBe(false);
    expect(stretchStage(stages.map((s) => (s.id === 'carp' ? { ...s, actualEnd: '2027-02-01' } : s)), steps, 'carp', '2027-02-20', today, CAL).ok).toBe(false);
  });
});

describe('the delay reasons', () => {
  it('the standard list is sound, with 20 reasons on two sides', () => {
    expect(DEFAULT_REASONS).toHaveLength(20);
    expect(checkReasons(DEFAULT_REASONS).ok).toBe(true);
    expect(readReasons(null)).toEqual(DEFAULT_REASONS);
    expect(readReasons([{ label: 'x' }])).toEqual(DEFAULT_REASONS);
  });

  it('a saved list needs words, a side, and no repeats', () => {
    expect(checkReasons([])).toMatchObject({ ok: false });
    expect(checkReasons([{ label: 'Rain', side: 'WEATHER' }])).toMatchObject({ ok: false, error: expect.stringMatching(/whose delay/) });
    expect(checkReasons([{ label: 'Heavy rain', side: 'STUDIO' }, { label: ' heavy  RAIN', side: 'CLIENT' }])).toMatchObject({ ok: false, error: expect.stringMatching(/twice/) });
    expect(checkReasons([{ label: ' Heavy  rain ', side: 'STUDIO' }])).toEqual({ ok: true, reasons: [{ id: 'heavy-rain', label: 'Heavy rain', side: 'STUDIO' }] });
  });

  it("the client reads their own side's words; never the studio's", () => {
    const [client, ours] = [DEFAULT_REASONS.find((r) => r.id === 'complex-carpentry')!, DEFAULT_REASONS.find((r) => r.id === 'labour-short')!];
    expect(reasonWords({ reason: storedReason(client), reasonLabel: client.label, decisionId: null })).toBe('Complex onsite carpentry');
    expect(reasonWords({ reason: storedReason(ours), reasonLabel: ours.label, decisionId: null })).not.toMatch(/labour/i);
    // A row from before this list reads as it did.
    expect(reasonWords({ reason: 'CUSTOMER_CHANGE', decisionId: null })).toBeTruthy();
  });
});
