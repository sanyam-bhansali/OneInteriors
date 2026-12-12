import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { broughtInLine, checkPayments, isEndState, splitCollected, stepChoices } from '@/modules/studio-bring-in/rules';
import { groupOf, moneyBook, type MoneyBookInput } from '@/modules/project/money-book';

/**
 * Onboarding every past project for the money records (owner, 2 Dec 2026):
 * value-only projects, no mobile, closed not successful or cancelled, and
 * the money book that adds them up.
 */

const STAGES = [
  { label: 'Booking advance', amountPaise: 2_500_000 },
  { label: 'Design sign-off', amountPaise: 47_500_000 },
  { label: 'Handover', amountPaise: 50_000_000 },
];

describe('splitCollected: one past total laid on the stages in order', () => {
  it('fills each stage before the next', () => {
    const r = splitCollected(STAGES, 60_000_000, '2026-03-01', 'Collected per the project records');
    expect(r.payments.map((p) => [p.stageIndex, p.amountPaise])).toEqual([
      [0, 2_500_000],
      [1, 47_500_000],
      [2, 10_000_000],
    ]);
    expect(r.extraPaise).toBe(0);
    expect(r.payments.every((p) => p.mode === null && p.receivedOn === '2026-03-01')).toBe(true);
  });

  it('keeps anything above the value out, as extra', () => {
    const r = splitCollected(STAGES, 100_071_800, '2026-03-01', 'x');
    expect(r.payments.reduce((n, p) => n + Number(p.amountPaise), 0)).toBe(100_000_000);
    expect(r.extraPaise).toBe(71_800);
  });

  it('writes nothing for nothing collected', () => {
    expect(splitCollected(STAGES, 0, '2026-03-01', 'x').payments).toEqual([]);
  });
});

describe('checkPayments: a past total may come without its mode, only when allowed', () => {
  const raw = splitCollected(STAGES, 2_500_000, '2026-03-01', 'Collected per the project records').payments;
  it('refuses a missing mode by default (the page asks for it)', () => {
    expect(checkPayments(raw, STAGES, '2026-12-02').ok).toBe(false);
  });
  it('takes it from the records', () => {
    const r = checkPayments(raw, STAGES, '2026-12-02', { modeOptional: true });
    expect(r.ok && r.value[0]!.mode).toBe(null);
  });
  it('still refuses a mode that is not one', () => {
    const bad = [{ ...raw[0]!, mode: 'BARTER' }];
    expect(checkPayments(bad, STAGES, '2026-12-02', { modeOptional: true }).ok).toBe(false);
  });
});

describe('end states', () => {
  it('are the two closings, and pick no step', () => {
    expect(isEndState('NOT_SUCCESSFUL')).toBe(true);
    expect(isEndState('CANCELLED')).toBe(true);
    expect(isEndState('WARRANTY')).toBe(false);
    expect(stepChoices([{ kind: 'DESIGN', name: 'Design', plannedStart: new Date(), plannedEnd: new Date(), items: [{ label: 'Brief', room: 'All', inScope: true, plannedOn: null }] }], 'CANCELLED')).toEqual([]);
  });
  it('the project line names the records', () => {
    expect(broughtInLine('records:Project 12')).toBe('Brought in from the project records (Project 12), final value only');
    expect(broughtInLine('2312')).toContain('Hauspire quotation app');
  });
});

describe('money book', () => {
  const row = (over: Partial<MoneyBookInput>): MoneyBookInput => ({
    id: Math.random().toString(36).slice(2),
    label: 'Flat',
    customer: 'A',
    group: 'COMPLETED',
    bookedOn: '2025-03-04',
    valuePaise: 0,
    collectedPaise: 0,
    ...over,
  });

  it('files projects by phase and outcome', () => {
    expect(groupOf('DESIGN', null)).toBe('DESIGN');
    expect(groupOf('PRE_EXECUTION', null)).toBe('EXECUTION');
    expect(groupOf('SNAGS', null)).toBe('SNAGS');
    expect(groupOf('WARRANTY', null)).toBe('COMPLETED');
    expect(groupOf('CLOSED', 'NOT_SUCCESSFUL')).toBe('NOT_SUCCESSFUL');
    expect(groupOf('CLOSED', 'CANCELLED')).toBe('CANCELLED');
  });

  it('adds up value, collected, pending and lost', () => {
    const b = moneyBook([
      row({ customer: 'Paid', valuePaise: 1_000_00, collectedPaise: 1_000_00 }),
      row({ customer: 'Owes', group: 'SNAGS', valuePaise: 2_000_00, collectedPaise: 1_500_00, bookedOn: '2026-01-10' }),
      row({ customer: 'Stopped', group: 'NOT_SUCCESSFUL', valuePaise: 3_000_00, collectedPaise: 1_000_00 }),
      row({ customer: 'Cancelled', group: 'CANCELLED', valuePaise: 25_000_00, collectedPaise: 20_000_00 }),
      row({ customer: 'Over', valuePaise: 100_00, collectedPaise: 107_18 }),
    ]);
    expect(b.all).toEqual({ projects: 5, valuePaise: 31_100_00, collectedPaise: 23_607_18, pendingPaise: 7_500_00 });
    /* Not successful still owes (no service until paid); a cancelled booking's balance is lost. */
    expect(b.pendingPaise).toBe(2_500_00);
    expect(b.lostPaise).toBe(5_000_00);
    expect(b.extraPaise).toBe(7_18);
    expect(b.pending.map((p) => p.customer)).toEqual(['Stopped', 'Owes']);
    expect(b.byMonth.map((m) => m.month)).toEqual(['2025-03', '2026-01']);
    expect(b.byGroup.map((g) => g.group)).toEqual(['SNAGS', 'COMPLETED', 'NOT_SUCCESSFUL', 'CANCELLED']);
  });

  it('has no rate without value', () => {
    expect(moneyBook([]).collectionRate).toBe(null);
  });
});

describe('wiring', () => {
  it('aftercare refuses only a cancelled booking; not successful goes through the payment gate', () => {
    const src = readFileSync('src/modules/aftercare/store.ts', 'utf8');
    expect(src).toContain("if (p.outcome === 'CANCELLED') return { ok: false, error: AFTERCARE_ERRORS.ended }");
  });
  it('a client raising a snag meets the payment gate first', () => {
    const src = readFileSync('src/modules/project/snag-flow.ts', 'utf8');
    expect(src).toContain('const gate = paymentGate(customerLedger(project));');
    expect(src).toMatch(/if \(gate\.pendingPaise !== null && !gate\.cleared\) return/);
  });
  it('money due leaves lost money out', () => {
    expect(readFileSync('src/modules/project/statement.ts', 'utf8')).toContain('!p.lost &&');
  });
  it('a value-only project may take the studio’s own payment stages (running execution projects, 5 Dec 2026)', () => {
    const src = readFileSync('src/modules/studio-bring-in/bring-in.ts', 'utf8');
    expect(src).toContain("choice.stages === 'studio' ? templateOrDefault(studio.paymentTemplate) : VALUE_SCHEDULE");
  });
  it('a project without a mobile gets no invite row', () => {
    expect(readFileSync('src/modules/project/own-project.ts', 'utf8')).toMatch(/if \(phone\) \{\r?\n\s+const invite = await tx\.homeProjectInvite\.create/);
  });
});
