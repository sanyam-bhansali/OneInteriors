/**
 * The money book (owner, 2 Dec 2026: "track and analyse how much money we
 * have made, how much we have lost, how much payment is pending"). Pure;
 * tests/money-book.test.ts. The reads are in money-book-data.ts.
 *
 * Every project the studio has (deleted ones aside) with a signed payment
 * plan, from its ledger (payment-ledger.ts): value = the whole job as it
 * stands (signed plus changes), collected = what counts as paid, pending =
 * value less collected, never below zero (an over-collection is extra, shown
 * on its own).
 *
 * - **Made**: collected, on every project.
 * - **Pending**: what is still owed on projects that are running or done.
 *   This is the list to chase.
 * - **Lost**: what is still owed on a booking cancelled
 *   (HomeProject.outcome CANCELLED). Nobody chases it. A project closed not
 *   successful is completed and still owes: no service until it pays.
 */

export type MoneyGroup = 'DESIGN' | 'EXECUTION' | 'SNAGS' | 'COMPLETED' | 'NOT_SUCCESSFUL' | 'CANCELLED';

export const GROUP_LABEL: Record<MoneyGroup, string> = {
  DESIGN: 'Design',
  EXECUTION: 'Execution',
  SNAGS: 'Snags',
  COMPLETED: 'Completed',
  NOT_SUCCESSFUL: 'Closed, not successful',
  CANCELLED: 'Cancelled',
};

export const GROUP_ORDER: MoneyGroup[] = ['DESIGN', 'EXECUTION', 'SNAGS', 'COMPLETED', 'NOT_SUCCESSFUL', 'CANCELLED'];

/** Where a project's money is filed, from its stored phase and how it ended. */
export function groupOf(phase: string, outcome: string | null): MoneyGroup {
  if (outcome === 'NOT_SUCCESSFUL') return 'NOT_SUCCESSFUL';
  if (outcome === 'CANCELLED') return 'CANCELLED';
  if (phase === 'DESIGN') return 'DESIGN';
  if (phase === 'PRE_EXECUTION' || phase === 'EXECUTION') return 'EXECUTION';
  if (phase === 'CLOSURE' || phase === 'SNAGS') return 'SNAGS';
  return 'COMPLETED';
}

export interface MoneyBookInput {
  id: string;
  label: string;
  customer: string;
  group: MoneyGroup;
  /** 'YYYY-MM-DD': when it was booked (the quotation's date, else the day the project started). */
  bookedOn: string;
  valuePaise: number;
  collectedPaise: number;
}

export interface MoneyLine {
  projects: number;
  valuePaise: number;
  collectedPaise: number;
  pendingPaise: number;
}

export interface PendingRow {
  id: string;
  label: string;
  customer: string;
  group: MoneyGroup;
  bookedOn: string;
  valuePaise: number;
  collectedPaise: number;
  pendingPaise: number;
}

export interface MoneyBook {
  all: MoneyLine;
  /** Collected ÷ value, 0–1; null with no value. */
  collectionRate: number | null;
  /** Still owed on running and done projects: the amount to chase. */
  pendingPaise: number;
  /** Still owed on projects closed not successful or cancelled. */
  lostPaise: number;
  /** Collected above the value, summed. */
  extraPaise: number;
  byGroup: { group: MoneyGroup; line: MoneyLine }[];
  /** Projects still owing, most first (lost ones excluded). */
  pending: PendingRow[];
  /** Booked and collected by booking month ('YYYY-MM'), oldest first. */
  byMonth: { month: string; line: MoneyLine }[];
}

const empty = (): MoneyLine => ({ projects: 0, valuePaise: 0, collectedPaise: 0, pendingPaise: 0 });
const add = (l: MoneyLine, value: number, collected: number, pending: number) => {
  l.projects += 1;
  l.valuePaise += value;
  l.collectedPaise += collected;
  l.pendingPaise += pending;
};

/** Owed and not chased: a booking cancelled. A project closed not successful still owes (owner, 3 Dec 2026: no service until it is paid). */
export const isLostGroup = (g: MoneyGroup): boolean => g === 'CANCELLED';

export function moneyBook(rows: readonly MoneyBookInput[]): MoneyBook {
  const all = empty();
  const groups = new Map<MoneyGroup, MoneyLine>(GROUP_ORDER.map((g) => [g, empty()]));
  const months = new Map<string, MoneyLine>();
  const pending: PendingRow[] = [];
  let lost = 0;
  let extra = 0;
  for (const r of rows) {
    const value = Math.max(0, Math.round(r.valuePaise));
    const collected = Math.max(0, Math.round(r.collectedPaise));
    const owed = Math.max(0, value - collected);
    extra += Math.max(0, collected - value);
    add(all, value, collected, owed);
    add(groups.get(r.group)!, value, collected, owed);
    const month = r.bookedOn.slice(0, 7);
    if (!months.has(month)) months.set(month, empty());
    add(months.get(month)!, value, collected, owed);
    if (isLostGroup(r.group)) lost += owed;
    else if (owed > 0) pending.push({ id: r.id, label: r.label, customer: r.customer, group: r.group, bookedOn: r.bookedOn, valuePaise: value, collectedPaise: collected, pendingPaise: owed });
  }
  pending.sort((a, b) => b.pendingPaise - a.pendingPaise || a.customer.localeCompare(b.customer));
  return {
    all,
    collectionRate: all.valuePaise > 0 ? all.collectedPaise / all.valuePaise : null,
    pendingPaise: all.pendingPaise - lost,
    lostPaise: lost,
    extraPaise: extra,
    byGroup: GROUP_ORDER.map((g) => ({ group: g, line: groups.get(g)! })).filter((x) => x.line.projects > 0),
    pending,
    byMonth: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, line]) => ({ month, line })),
  };
}
