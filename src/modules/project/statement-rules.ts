/**
 * The project statement and the studio's money-due list (owner, 13 Nov 2026:
 * "first the quotation, after it ends the electrical one, then the
 * additional items in their format, then the total, paid and remaining. And
 * analytics here: who owes how much"). Pure, and tested
 * (tests/closure-statement.test.ts).
 *
 * Every total is the payment ledger's (payment-ledger.ts `ledger`), the same
 * figures as the Payments tab: Total = `totalPaise`, Paid = `paidPaise`
 * (what the team recorded; clients no longer confirm, owner 22 Nov 2026),
 * Remaining = `balancePaise` (total less paid). The sections only break the
 * total down:
 *
 * - **Quotation**: the stages as signed, with what is paid on each.
 * - **Electrical**: approved extra work whose title reads as electrical
 *   (wiring, points, switches). There is no separate electrical quotation in
 *   the data: the electrical quotation is a drawing set (documents.ts
 *   ELECTRICAL), and electrical work priced after sign-off is a change order.
 * - **Additional items**: every other approved change order (extra work and
 *   additional scope), each with its lines, amount and what is paid on it.
 * - **Other changes**: decisions and the closure's lines (`HomeQuoteChange`
 *   rows with no change order).
 * - Extra work sent but not approved yet is listed apart and is NOT in the
 *   total, as it is not in the ledger.
 */

import { countsAsPaid, type Ledger, type RowStatus } from './payment-ledger';

export const ELECTRICAL_WORDS = /electric|wiring|\bpoints?\b|switch|socket|\bmcb\b|db box/i;

/** An approved change order reads as electrical work by its title. */
export const isElectrical = (title: string): boolean => ELECTRICAL_WORDS.test(title);

/** Change orders whose price is in the ledger (approved: a `HomeQuoteChange` landed on the last stage). */
export const IN_TOTAL_STATUSES = ['APPROVED', 'PAID', 'RELEASED'] as const;
/** Sent, not answered yet: shown apart, not in the total. */
export const PENDING_STATUSES = ['SENT_TO_CLIENT'] as const;

export interface StatementOrderInput {
  id: string;
  /** "CO-3", or the additional-scope quotation's number ("101-A1"). */
  number: string;
  title: string;
  status: string;
  /** The order's own total (GST included). */
  totalPaise: number;
  lines: { room: string | null; product: string; amountPaise: number }[];
}

export interface StatementChangeInput {
  label: string;
  deltaPaise: number;
  changeOrderId: string | null;
}

export interface StatementPaymentInput {
  changeOrderId: string | null;
  amountPaise: number;
  status: RowStatus;
}

export interface StatementOrder {
  id: string;
  number: string;
  title: string;
  lines: { room: string | null; product: string; amountPaise: number }[];
  /** In the ledger (the price that landed on the last stage), else the order's own total. */
  amountPaise: number;
  /** What the team recorded against it. */
  paidPaise: number;
  /** Amount less paid. */
  remainingPaise: number;
  paidLabel: string;
}

export interface Statement {
  quotation: {
    number: string | null;
    signedPaise: number;
    stages: { label: string; pct: number | null; signedPaise: number; owedPaise: number; paidPaise: number; remainingPaise: number }[];
  };
  electrical: StatementOrder[];
  additional: StatementOrder[];
  /** Sent to the client, not approved: not in the total. */
  pending: StatementOrder[];
  otherChanges: { label: string; deltaPaise: number }[];
  totals: { totalPaise: number; paidPaise: number; remainingPaise: number };
}

function paidLabel(amount: number, paid: number): string {
  if (amount <= 0) return '—';
  if (paid >= amount) return 'Paid';
  if (paid > 0) return 'Part paid';
  return 'Not paid';
}

/** The statement, from the ledger and the change orders, quote changes and payment rows of one project. */
export function buildStatement(input: {
  quoteNumber: string | null;
  ledger: Ledger;
  orders: readonly StatementOrderInput[];
  changes: readonly StatementChangeInput[];
  payments: readonly StatementPaymentInput[];
}): Statement {
  const l = input.ledger;
  const order = (o: StatementOrderInput, inLedger: boolean): StatementOrder => {
    const landed = input.changes.filter((c) => c.changeOrderId === o.id).reduce((n, c) => n + c.deltaPaise, 0);
    const amountPaise = inLedger && input.changes.some((c) => c.changeOrderId === o.id) ? landed : o.totalPaise;
    const mine = input.payments.filter((p) => p.changeOrderId === o.id);
    const paidPaise = mine.filter((p) => countsAsPaid(p.status)).reduce((n, p) => n + p.amountPaise, 0);
    return {
      id: o.id,
      number: o.number,
      title: o.title,
      lines: o.lines,
      amountPaise,
      paidPaise,
      remainingPaise: Math.max(0, amountPaise - paidPaise),
      paidLabel: inLedger ? paidLabel(amountPaise, paidPaise) : 'Waiting for the client to approve',
    };
  };
  const inTotal = input.orders.filter((o) => (IN_TOTAL_STATUSES as readonly string[]).includes(o.status)).map((o) => order(o, true));
  return {
    quotation: {
      number: input.quoteNumber,
      signedPaise: l.signedPaise,
      /* Owed now = signed plus what landed on the stage (decisions, extra work, the closure on the last one): the Payments tab's figure. */
      stages: l.stages.map((s) => ({ label: s.label, pct: s.pct, signedPaise: s.signedPaise, owedPaise: s.amountPaise, paidPaise: s.paidPaise, remainingPaise: Math.max(0, s.amountPaise - s.paidPaise) })),
    },
    electrical: inTotal.filter((o) => isElectrical(o.title)),
    additional: inTotal.filter((o) => !isElectrical(o.title)),
    pending: input.orders.filter((o) => (PENDING_STATUSES as readonly string[]).includes(o.status)).map((o) => order(o, false)),
    otherChanges: input.changes.filter((c) => !c.changeOrderId && c.deltaPaise !== 0).map((c) => ({ label: c.label, deltaPaise: c.deltaPaise })),
    totals: { totalPaise: l.totalPaise, paidPaise: l.paidPaise, remainingPaise: l.balancePaise },
  };
}

// ── Money due, studio-wide ────────────────────────────────────

export interface MoneyDueInput {
  id: string;
  label: string;
  customer: string;
  ledger: Ledger | null;
  /** Approved extra work not yet paid, with the stage its price landed on: due now, whatever the stage (16 Dec 2026). */
  extras?: readonly { openPaise: number; stageIndex: number }[];
}

export interface MoneyDueRow {
  id: string;
  label: string;
  customer: string;
  totalPaise: number;
  paidPaise: number;
  remainingPaise: number;
  /** The first stage with money still open: what to ask for next. */
  nextStage: string | null;
  /** What is still open on that stage, and approved extra work that waits on a later one: what to ask for now (owner, 5 Dec 2026). 0 when paid in full. */
  nextDuePaise: number;
  /** The extra work inside `nextDuePaise` that is not in the stage's own figure; 0 = none. */
  extraDuePaise: number;
  /** That stage's place in the payment plan (0 = first); a project paid in full sorts after every stage. */
  nextStageIndex: number;
}

/** Who owes how much: every project with a signed payment plan, the most owed first. Totals are the sums of the rows. */
export function moneyDue(projects: readonly MoneyDueInput[]): { rows: MoneyDueRow[]; totals: { totalPaise: number; paidPaise: number; remainingPaise: number } } {
  const rows: MoneyDueRow[] = projects
    .filter((p): p is MoneyDueInput & { ledger: Ledger } => p.ledger !== null)
    .map((p) => {
      const at = p.ledger.stages.findIndex((s) => s.openPaise > 0);
      const next = p.ledger.stages[at];
      /* Extra work is paid 100% in advance, but its price sits on a later stage: without this it was asked for only at the handover. */
      const later = p.ledger.stages.filter((s) => s !== next).reduce((n, s) => n + s.openPaise, 0);
      const extraDuePaise = Math.min(later, (p.extras ?? []).filter((e) => e.stageIndex !== next?.index).reduce((n, e) => n + Math.max(0, e.openPaise), 0));
      return {
        id: p.id,
        label: p.label,
        customer: p.customer,
        totalPaise: p.ledger.totalPaise,
        paidPaise: p.ledger.paidPaise,
        remainingPaise: p.ledger.balancePaise,
        nextStage: next?.label ?? null,
        nextDuePaise: (next?.openPaise ?? 0) + extraDuePaise,
        extraDuePaise,
        nextStageIndex: at === -1 ? 999 : at,
      };
    })
    .sort((a, b) => b.remainingPaise - a.remainingPaise || a.label.localeCompare(b.label));
  const sum = (k: 'totalPaise' | 'paidPaise' | 'remainingPaise') => rows.reduce((n, r) => n + r[k], 0);
  return { rows, totals: { totalPaise: sum('totalPaise'), paidPaise: sum('paidPaise'), remainingPaise: sum('remainingPaise') } };
}

// ── Money due: filter and sort (owner, 5 Dec 2026) ────────────

/**
 * Owner, 5 Dec 2026: "we need filter here, we should be able to filter it
 * according to stage, due etc and also sort ascending descending". Read from
 * the page address so a view can be shared and survives a reload.
 */
export const MONEY_DUE_STATES = ['owes', 'unpaid', 'part', 'paid'] as const;
export type MoneyDueState = (typeof MONEY_DUE_STATES)[number];
export const MONEY_DUE_STATE_LABELS: Record<MoneyDueState, string> = {
  owes: 'Owes money',
  unpaid: 'Nothing paid yet',
  part: 'Part paid',
  paid: 'Paid in full',
};
export const MONEY_DUE_SORTS = ['customer', 'total', 'paid', 'remaining', 'due', 'stage'] as const;
export type MoneyDueSort = (typeof MONEY_DUE_SORTS)[number];

export interface MoneyDueQuery {
  q: string;
  /** "Ask for next" stage labels; empty = every stage. NOT_DUE_STAGE = paid in full. */
  stages: string[];
  state: MoneyDueState | null;
  sort: MoneyDueSort;
  dir: 'asc' | 'desc';
}

/** The "stage" of a project with nothing left to ask for. */
export const NOT_DUE_STAGE = 'Paid in full';

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? '') : (v ?? '')).trim();
const many = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.trim()).filter(Boolean).slice(0, 30);

/** Reads the address. Unknown values fall back: most remaining first, as before. */
export function readMoneyDueQuery(sp: Params): MoneyDueQuery {
  const sort = one(sp.sort) as MoneyDueSort;
  const state = one(sp.due) as MoneyDueState;
  const dir = one(sp.dir);
  const s: MoneyDueSort = (MONEY_DUE_SORTS as readonly string[]).includes(sort) ? sort : 'remaining';
  return {
    q: one(sp.q).slice(0, 80),
    stages: many(sp.stage),
    state: (MONEY_DUE_STATES as readonly string[]).includes(state) ? state : null,
    sort: s,
    dir: dir === 'asc' || dir === 'desc' ? dir : s === 'customer' || s === 'stage' ? 'asc' : 'desc',
  };
}

const stageOf = (r: MoneyDueRow): string => r.nextStage ?? (r.remainingPaise > 0 ? '—' : NOT_DUE_STAGE);

function stateOf(r: MoneyDueRow): MoneyDueState {
  if (r.remainingPaise <= 0) return 'paid';
  return r.paidPaise <= 0 ? 'unpaid' : 'part';
}

/** The stages to offer in the filter, in payment-plan order (booking first, paid in full last), with counts. */
export function moneyDueStages(rows: readonly MoneyDueRow[]): { value: string; n: number }[] {
  const n = new Map<string, { n: number; at: number }>();
  for (const r of rows) {
    const k = stageOf(r);
    const was = n.get(k);
    n.set(k, { n: (was?.n ?? 0) + 1, at: Math.min(was?.at ?? 999, r.nextStageIndex) });
  }
  return [...n.entries()].sort((a, b) => a[1].at - b[1].at || a[0].localeCompare(b[0])).map(([value, v]) => ({ value, n: v.n }));
}

/** Filters and sorts; the totals are the shown rows' sums. */
export function applyMoneyDueQuery(rows: readonly MoneyDueRow[], q: MoneyDueQuery): { rows: MoneyDueRow[]; totals: { totalPaise: number; paidPaise: number; remainingPaise: number } } {
  const words = q.q.toLowerCase().split(/\s+/).filter(Boolean);
  const stages = new Set(q.stages);
  const shown = rows.filter((r) => {
    if (stages.size && !stages.has(stageOf(r))) return false;
    if (q.state === 'owes' ? r.remainingPaise <= 0 : q.state && stateOf(r) !== q.state) return false;
    if (words.length) {
      const hay = `${r.customer} ${r.label}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  const key: Record<MoneyDueSort, (r: MoneyDueRow) => number | string> = {
    customer: (r) => r.customer.toLowerCase(),
    total: (r) => r.totalPaise,
    paid: (r) => r.paidPaise,
    remaining: (r) => r.remainingPaise,
    due: (r) => r.nextDuePaise,
    stage: (r) => r.nextStageIndex,
  };
  const k = key[q.sort];
  const sign = q.dir === 'asc' ? 1 : -1;
  const sorted = [...shown].sort((a, b) => {
    const x = k(a);
    const y = k(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return c * sign || a.customer.localeCompare(b.customer);
  });
  const sum = (f: 'totalPaise' | 'paidPaise' | 'remainingPaise') => sorted.reduce((t, r) => t + r[f], 0);
  return { rows: sorted, totals: { totalPaise: sum('totalPaise'), paidPaise: sum('paidPaise'), remainingPaise: sum('remainingPaise') } };
}
