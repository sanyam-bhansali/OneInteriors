import { describe, expect, it } from 'vitest';
import { ledger, type LedgerRowInput } from '@/modules/project/payment-ledger';
import { closureStepPlacement, dueAtClosure } from '@/modules/project/closure-due';
import { applyMoneyDueQuery, buildStatement, isElectrical, moneyDue, moneyDueStages, readMoneyDueQuery, type MoneyDueRow } from '@/modules/project/statement-rules';
import { isProjectClosureStep, PROJECT_CLOSURE_STEP, STEP_TEMPLATE, templateFor } from '@/modules/project/step-template';
import { stepsFor } from '@/modules/portal/quote-to-plan';
import { projectSources, type Me, type ProjectFacts } from '@/modules/studio/my-work-rules';
import { mayOpen } from '@/modules/studio/surfaces';

/** Project closure and the statement (owner, 13 Nov 2026). */

const row = (id: string, stageIndex: number, amountPaise: number, o: Partial<LedgerRowInput> = {}): LedgerRowInput => ({
  id,
  stageIndex,
  amountPaise,
  receivedOn: '2026-11-01',
  mode: 'UPI',
  receiptDocumentId: null,
  correctsId: null,
  recordedAt: `2026-11-01T10:00:0${id.length}Z`,
  customerConfirmedAt: '2026-11-02T10:00:00Z',
  disputedAt: null,
  backfilled: false,
  ...o,
});

// 10 lakh signed: 50 / 45 / 5 (the 5% at handover); an approved extra of 20,000 lands on the last stage.
const stages = [
  { label: 'At booking', pct: 50, amountPaise: 50_000_000 },
  { label: 'Carcass', pct: 45, amountPaise: 45_000_000 },
  { label: 'Handover', pct: 5, amountPaise: 5_000_000 },
];
const changes = [{ deltaPaise: 2_000_000, stageIndex: null }];

describe('the project closure step', () => {
  it('is the final payment closure, after the provisional handover, and the template still weighs 100% (team list, 18 Dec 2026)', () => {
    const handover = templateFor('HANDOVER');
    const labels = handover.map((s) => s.label);
    expect(PROJECT_CLOSURE_STEP).toBe('Final payment closure');
    // The site inventory check (20 Dec 2026) sits between them.
    expect(labels.indexOf(PROJECT_CLOSURE_STEP)).toBeGreaterThan(labels.indexOf('Provisional handover'));
    expect(STEP_TEMPLATE.reduce((a, s) => a + s.weightBp, 0)).toBe(10_000);
    expect(templateFor('CARPENTRY').reduce((a, s) => a + s.weightBp, 0)).toBe(4_700);
    expect(isProjectClosureStep(' final payment closure ')).toBe(true);
    // Projects planned on the older list keep theirs.
    expect(isProjectClosureStep(' project closure ')).toBe(true);
    expect(isProjectClosureStep('Provisional handover')).toBe(false);
  });

  it('is in every new plan, inside the handover window', () => {
    const items = stepsFor('HANDOVER', new Date('2026-12-01T00:00:00Z'), new Date('2027-01-30T00:00:00Z'));
    const closure = items.find((i) => i.label === PROJECT_CLOSURE_STEP)!;
    expect(closure).toBeTruthy();
    expect(closure.plannedOn!.toISOString().slice(0, 10) <= '2027-01-30').toBe(true);
    expect(closure.weightBp).toBe(200);
  });

  it('is placed after the last step of a running plan', () => {
    const at = closureStepPlacement(
      [
        { room: 'Execution stage 2B', sortOrder: 21, plannedOn: new Date('2026-11-20T00:00:00Z') },
        { room: 'Execution stage 2A', sortOrder: 3, plannedOn: null },
      ],
      new Date('2026-11-25T00:00:00Z'),
    );
    expect(at).toEqual({ group: 'Execution stage 2B', sortOrder: 22, plannedOn: new Date('2026-11-20T00:00:00Z') });
    expect(closureStepPlacement([], new Date('2026-11-25T00:00:00Z')).sortOrder).toBe(0);
  });

  it('shows in the designer’s tasks with what it is for', () => {
    const me: Me = { role: 'DESIGNER', memberId: 'd1', recordsPayments: false };
    const p: ProjectFacts = {
      id: 'p1',
      place: 'Mehta · Primrose',
      client: 'Mehta',
      designerId: 'd1',
      phase: 'EXECUTION',
      provisionalOn: null,
      designSteps: [],
      execSteps: [{ id: 's1', label: PROJECT_CLOSURE_STEP, plannedOn: '2026-11-20', stage: 'Carpentry' }],
      decisions: [],
      snags: [],
      payments: [],
      site: null,
    };
    const items = projectSources(p, me, '2026-11-13');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'step', title: PROJECT_CLOSURE_STEP });
    expect(items[0]!.detail).toContain('handover payment');
  });

  it('ticking it shows what is still due, the handover payment last', () => {
    // Recorded counts as paid (owner, 22 Nov 2026); an old dispute leaves its money owed.
    const l = ledger(stages, changes, [
      row('a', 0, 50_000_000),
      row('b', 1, 35_000_000, { customerConfirmedAt: null }),
      row('c', 1, 5_000_000, { disputedAt: '2026-11-03T10:00:00Z' }),
    ]);
    const due = dueAtClosure(l, [{ number: 'CO-1', title: 'Extra painting', openPaise: 2_000_000 }])!;
    expect(due.stages).toEqual([
      { label: 'Carcass', openPaise: 10_000_000, last: false },
      { label: 'Handover', openPaise: 7_000_000, last: true },
    ]);
    expect(due.openPaise).toBe(17_000_000);
    expect(due.extras).toHaveLength(1);
    expect(dueAtClosure(null)).toBeNull();
  });
});

describe('the statement', () => {
  const l = ledger(stages, [...changes, { deltaPaise: 300_000, stageIndex: null }, { deltaPaise: 150_000, stageIndex: null }], [
    row('a', 0, 50_000_000),
    row('b', 1, 45_000_000),
    row('xp', 2, 1_000_000, { customerConfirmedAt: null }),
  ]);
  const s = buildStatement({
    quoteNumber: '101-D',
    ledger: l,
    orders: [
      { id: 'o1', number: 'CO-1', title: 'Extra painting', status: 'APPROVED', totalPaise: 2_000_000, lines: [{ room: 'Hall', product: 'Painting', amountPaise: 2_000_000 }] },
      { id: 'o2', number: '101-A1', title: 'Extra electrical points', status: 'PAID', totalPaise: 300_000, lines: [] },
      { id: 'o3', number: 'CO-3', title: 'Extra plank', status: 'SENT_TO_CLIENT', totalPaise: 90_000, lines: [] },
    ],
    changes: [
      { label: 'Extra painting', deltaPaise: 2_000_000, changeOrderId: 'o1' },
      { label: 'Extra electrical points', deltaPaise: 300_000, changeOrderId: 'o2' },
      { label: 'Shutter finish: Gloss', deltaPaise: 150_000, changeOrderId: null },
    ],
    payments: [
      { changeOrderId: null, amountPaise: 50_000_000, status: 'confirmed' },
      { changeOrderId: 'o1', amountPaise: 1_000_000, status: 'recorded' },
    ],
  });

  it('goes quotation, electrical, additional items, other changes, then the ledger’s total, paid and remaining', () => {
    expect(s.quotation.number).toBe('101-D');
    expect(s.quotation.signedPaise).toBe(100_000_000);
    expect(s.quotation.stages.map((x) => x.owedPaise)).toEqual([50_000_000, 45_000_000, 7_450_000]);
    expect(s.electrical.map((o) => o.number)).toEqual(['101-A1']);
    expect(s.additional.map((o) => o.number)).toEqual(['CO-1']);
    expect(s.additional[0]).toMatchObject({ amountPaise: 2_000_000, paidPaise: 1_000_000, remainingPaise: 1_000_000, paidLabel: 'Part paid' });
    expect(s.pending.map((o) => o.number)).toEqual(['CO-3']);
    expect(s.otherChanges).toEqual([{ label: 'Shutter finish: Gloss', deltaPaise: 150_000 }]);
    // The Payments tab's figures, exactly.
    expect(s.totals).toEqual({ totalPaise: l.totalPaise, paidPaise: l.paidPaise, remainingPaise: l.balancePaise });
    expect(s.totals.totalPaise).toBe(102_450_000);
    // The ₹10,000 recorded on the handover counts, unconfirmed (owner, 22 Nov 2026).
    expect(s.totals.remainingPaise).toBe(6_450_000);
    // The stages' remaining add up to the remaining.
    expect(s.quotation.stages.reduce((n, x) => n + x.remainingPaise, 0)).toBe(s.totals.remainingPaise);
  });

  it('reads electrical work by its title', () => {
    expect(['Extra electrical points', 'Wiring for the study', '3 extra points', 'Switch board change'].every(isElectrical)).toBe(true);
    expect(['Extra plank', 'Extra painting', 'Loft shutters'].some(isElectrical)).toBe(false);
  });
});

describe('money due', () => {
  it('lists who owes how much, the most first, with the sums', () => {
    const a = ledger(stages, [], [row('a', 0, 50_000_000)]);
    const b = ledger(stages, [], [row('a', 0, 50_000_000), row('b', 1, 45_000_000)]);
    const out = moneyDue([
      { id: 'b', label: 'B', customer: 'Bhat', ledger: b },
      { id: 'x', label: 'X', customer: 'No plan', ledger: null },
      { id: 'a', label: 'A', customer: 'Apte', ledger: a },
    ]);
    expect(out.rows.map((r) => [r.customer, r.remainingPaise, r.nextStage])).toEqual([
      ['Apte', 50_000_000, 'Carcass'],
      ['Bhat', 5_000_000, 'Handover'],
    ]);
    expect(out.totals).toEqual({ totalPaise: 200_000_000, paidPaise: 145_000_000, remainingPaise: 55_000_000 });
  });
});

describe('money due: filter and sort (owner, 5 Dec 2026)', () => {
  const r = (customer: string, total: number, paid: number, nextStage: string | null, idx: number, due: number): MoneyDueRow => ({
    id: customer, label: `${customer} site`, customer, totalPaise: total, paidPaise: paid, remainingPaise: total - paid, nextStage, nextStageIndex: idx, nextDuePaise: due, extraDuePaise: 0,
  });
  const rows = [
    r('Kunal', 100, 0, 'Booking advance', 0, 10),
    r('Radhika', 100, 40, 'Design closure', 2, 20),
    r('Prasad', 90, 10, 'Design advance', 1, 15),
    r('Omkar', 50, 50, null, 999, 0),
  ];
  it('reads the address, with safe fallbacks', () => {
    expect(readMoneyDueQuery({})).toEqual({ q: '', stages: [], state: null, sort: 'remaining', dir: 'desc' });
    expect(readMoneyDueQuery({ sort: 'customer' }).dir).toBe('asc');
    expect(readMoneyDueQuery({ sort: 'nonsense', dir: 'up', due: 'x' })).toMatchObject({ sort: 'remaining', dir: 'desc', state: null });
    expect(readMoneyDueQuery({ stage: ['Booking advance', 'Design advance'] }).stages).toEqual(['Booking advance', 'Design advance']);
  });
  it('filters by stage and by what is due; totals follow the rows shown', () => {
    const q = readMoneyDueQuery({ stage: 'Design advance' });
    expect(applyMoneyDueQuery(rows, q).rows.map((x) => x.customer)).toEqual(['Prasad']);
    expect(applyMoneyDueQuery(rows, readMoneyDueQuery({ due: 'unpaid' })).rows.map((x) => x.customer)).toEqual(['Kunal']);
    expect(applyMoneyDueQuery(rows, readMoneyDueQuery({ due: 'part' })).rows.map((x) => x.customer).sort()).toEqual(['Prasad', 'Radhika']);
    expect(applyMoneyDueQuery(rows, readMoneyDueQuery({ due: 'paid' })).rows.map((x) => x.customer)).toEqual(['Omkar']);
    const owes = applyMoneyDueQuery(rows, readMoneyDueQuery({ due: 'owes' }));
    expect(owes.rows).toHaveLength(3);
    expect(owes.totals).toEqual({ totalPaise: 290, paidPaise: 50, remainingPaise: 240 });
    expect(applyMoneyDueQuery(rows, readMoneyDueQuery({ q: 'radh site' })).rows.map((x) => x.customer)).toEqual(['Radhika']);
  });
  it('sorts either way on any column', () => {
    const names = (sp: Record<string, string>) => applyMoneyDueQuery(rows, readMoneyDueQuery(sp)).rows.map((x) => x.customer);
    expect(names({ sort: 'customer', dir: 'asc' })).toEqual(['Kunal', 'Omkar', 'Prasad', 'Radhika']);
    expect(names({ sort: 'customer', dir: 'desc' })).toEqual(['Radhika', 'Prasad', 'Omkar', 'Kunal']);
    expect(names({ sort: 'due', dir: 'desc' })).toEqual(['Radhika', 'Prasad', 'Kunal', 'Omkar']);
    expect(names({ sort: 'stage', dir: 'asc' })).toEqual(['Kunal', 'Prasad', 'Radhika', 'Omkar']);
    expect(names({ sort: 'paid', dir: 'asc' })[0]).toBe('Kunal');
  });
  it('offers the stages in payment-plan order, paid in full last', () => {
    expect(moneyDueStages(rows).map((s) => s.value)).toEqual(['Booking advance', 'Design advance', 'Design closure', 'Paid in full']);
  });
});

describe('who opens the statement and money due', () => {
  const m = (role: 'OWNER' | 'ACCOUNTS' | 'DESIGNER' | 'SUPERVISOR', designHead = false) => ({ role, status: 'ACTIVE' as const, designHead });
  it('the statement: owner, accounts, designer; money due: owner, accounts, the design head', () => {
    expect(mayOpen(m('OWNER'), '/studio/projects/p1/statement')).toBe(true);
    expect(mayOpen(m('ACCOUNTS'), '/studio/projects/p1/statement')).toBe(true);
    expect(mayOpen(m('DESIGNER'), '/studio/projects/p1/statement')).toBe(true);
    expect(mayOpen(m('SUPERVISOR'), '/studio/projects/p1/statement')).toBe(false);
    expect(mayOpen(m('ACCOUNTS'), '/studio/payments/due')).toBe(true);
    expect(mayOpen(m('DESIGNER', true), '/studio/payments/due')).toBe(true);
    expect(mayOpen(m('DESIGNER'), '/studio/payments/due')).toBe(false);
  });
  it('the Final PDF and an electrical bill PDF open for whoever opens the statement (owner, 5 Dec 2026: the door sent them home)', () => {
    for (const p of ['/studio/projects/p1/final', '/studio/projects/p1/electrical/cmxaj0t4a0001ig08smq2l456']) {
      expect(mayOpen(m('OWNER'), p), p).toBe(true);
      expect(mayOpen(m('ACCOUNTS'), p), p).toBe(true);
      expect(mayOpen(m('DESIGNER'), p), p).toBe(true);
      expect(mayOpen(m('DESIGNER', true), p), p).toBe(true);
      expect(mayOpen(m('SUPERVISOR'), p), p).toBe(false);
    }
    expect(mayOpen(m('DESIGNER'), '/studio/projects/p1/electrical')).toBe(false);
  });
});
