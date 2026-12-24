import { describe, expect, it } from 'vitest';
import { ledger, type LedgerRowInput } from '@/modules/project/payment-ledger';
import { bucketOf, closurePayments, collectedByMonth, duePayments, paidNotInvoiced, waitingOnPayment, type DeskProjectInput } from '@/modules/studio/money-desk-rules';
import { DEFAULT_HOME_PREFS, fitHomePrefs, parseHomePrefs } from '@/modules/studio/home-prefs';

const TODAY = '2026-12-24';
const row = (id: string, stageIndex: number, amountPaise: number, receivedOn: string, extra: Partial<LedgerRowInput> = {}): LedgerRowInput => ({
  id,
  stageIndex,
  amountPaise,
  receivedOn,
  mode: 'UPI',
  receiptDocumentId: null,
  correctsId: null,
  recordedAt: `${receivedOn}T10:00:00Z`,
  customerConfirmedAt: null,
  disputedAt: null,
  backfilled: false,
  ...extra,
});
const stages = [
  { label: 'Booking (10%)', pct: 10, amountPaise: 100_000_00 },
  { label: 'Material procurement (40%)', pct: 40, amountPaise: 400_000_00 },
  { label: 'Handover (50%)', pct: 50, amountPaise: 500_000_00 },
];
const project = (over: Partial<DeskProjectInput> & { rows?: LedgerRowInput[] } = {}): DeskProjectInput => ({
  id: 'p1',
  client: 'Mr. A',
  flat: 'Sample Heights',
  ledger: ledger(stages, [], over.rows ?? [row('r1', 0, 100_000_00, '2026-12-10')]),
  dueOn: new Map(),
  locks: [],
  invoiced: new Set(),
  phase: 'EXECUTION',
  handedOverOn: null,
  ...over,
});

describe('Money desk (owner, 23 Dec 2026)', () => {
  it('a payment is due on the day set on the Payments tab, else the first step that waits for it', () => {
    const set = duePayments([project({ dueOn: new Map([[1, '2026-12-12']]) })], TODAY)[0]!;
    expect(set).toMatchObject({ stage: 'Material procurement (40%)', amountPaise: 400_000_00, dueOn: '2026-12-12', lateDays: 12, bucket: 'overdue' });
    const gated = duePayments([project({ locks: [{ stageIndex: 1, payment: 'Material procurement (40%)', step: 'Material delivery', plannedOn: '2026-12-28' }] })], TODAY)[0]!;
    expect(gated).toMatchObject({ dueOn: '2026-12-28', bucket: 'week', lateDays: -4 });
    expect(duePayments([project()], TODAY)[0]).toMatchObject({ dueOn: null, bucket: 'later' });
  });

  it('buckets: overdue, this week, the next 30 days, later', () => {
    expect([bucketOf('2026-12-23', TODAY), bucketOf('2026-12-31', TODAY), bucketOf('2027-01-20', TODAY), bucketOf('2027-03-01', TODAY)]).toEqual(['overdue', 'week', 'month', 'later']);
  });

  it('a project paid in full has nothing due', () => {
    expect(duePayments([project({ rows: [row('a', 0, 100_000_00, '2026-10-01'), row('b', 1, 400_000_00, '2026-11-01'), row('c', 2, 500_000_00, '2026-12-01')] })], TODAY)).toEqual([]);
  });

  it('paid, not invoiced: recent money on a stage with no invoice number; old money from before joining is not chased', () => {
    expect(paidNotInvoiced([project()], TODAY)).toEqual([{ projectId: 'p1', client: 'Mr. A', stage: 'Booking (10%)', stageIndex: 0, paidPaise: 100_000_00, paidOn: '2026-12-10' }]);
    expect(paidNotInvoiced([project({ invoiced: new Set([0]) })], TODAY)).toEqual([]);
    expect(paidNotInvoiced([project({ rows: [row('r1', 0, 100_000_00, '2026-12-10', { backfilled: true })] })], TODAY)).toEqual([]);
    expect(paidNotInvoiced([project({ rows: [row('r1', 0, 100_000_00, '2026-09-01')] })], TODAY)).toEqual([]);
  });

  it('a site waits on a payment once its locked step’s day has come', () => {
    const locks = [
      { stageIndex: 1, payment: 'Material procurement (40%)', step: 'Material delivery', plannedOn: '2026-12-20' },
      { stageIndex: 1, payment: 'Material procurement (40%)', step: 'Carcass', plannedOn: '2026-12-30' },
    ];
    expect(waitingOnPayment([project({ locks })], TODAY)).toEqual([{ projectId: 'p1', client: 'Mr. A', step: 'Material delivery', payment: 'Material procurement (40%)', openPaise: 400_000_00, waitingDays: 4 }]);
    expect(waitingOnPayment([project({ locks: [locks[1]!] })], TODAY)).toEqual([]);
  });

  it('final payments: projects in closure that still owe', () => {
    expect(closurePayments([project({ phase: 'CLOSURE', handedOverOn: '2026-12-19' }), project({ id: 'p2' })])).toEqual([{ projectId: 'p1', client: 'Mr. A', flat: 'Sample Heights', handedOverOn: '2026-12-19', finalPaise: 900_000_00 }]);
  });

  it('collected by month: six months, recorded money only, a disputed or earlier row left out', () => {
    const rows = [row('a', 0, 100_000_00, '2026-12-10'), row('b', 1, 50_000_00, '2026-11-02'), row('c', 1, 20_000_00, '2026-11-03', { disputedAt: '2026-11-04T00:00:00Z' }), row('d', 1, 70_000_00, '2026-08-01', { backfilled: true })];
    const m = collectedByMonth([project({ rows })], TODAY);
    expect(m.map((x) => x.label)).toEqual(['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    expect(m.map((x) => x.paise)).toEqual([0, 0, 0, 0, 50_000_00, 100_000_00]);
  });

  it('the desk is kept in the home settings, the usual home by default', () => {
    expect(DEFAULT_HOME_PREFS.desk).toBe('standard');
    expect(parseHomePrefs({ desk: 'money' }).desk).toBe('money');
    expect(parseHomePrefs({ desk: 'factory' }).desk).toBe('standard');
    expect(fitHomePrefs({ ...DEFAULT_HOME_PREFS, desk: 'money' }, []).desk).toBe('money');
  });
});
