/**
 * The Money desk (owner, 23 Dec 2026: Anshu Ashis, accounts director): one
 * home with what money needs doing today. Pure; money-desk.ts reads the
 * projects and tests/money-desk.test.ts pins this.
 *
 * Every figure is the payment ledger's (project/payment-ledger.ts), the same
 * as each project's Payments tab and the Money due list:
 *
 * - Payments due: each project's next stage with money open. Its due day is
 *   the one set on the Payments tab, else the day of the first step that
 *   waits for that payment. Overdue once that day has gone by.
 * - Paid, not invoiced: a stage with money recorded in the last 60 days and
 *   no invoice number yet. Opening its invoice gives it the next number.
 * - Sites waiting on a payment: a step locked by a payment whose planned day
 *   has come, so the site is waiting on the client.
 * - Collected by month: payments recorded (not ones from before the project
 *   came onto One Interiors), by the day they arrived.
 */

import type { Ledger } from '@/modules/project/payment-ledger';
import { addDays } from '@/modules/project/working-days';

export type DueBucket = 'overdue' | 'week' | 'month' | 'later';

export interface DeskLock {
  stageIndex: number;
  /** The payment the step waits for, as the plan names it. */
  payment: string;
  step: string;
  plannedOn: string | null;
}

export interface DeskProjectInput {
  id: string;
  client: string;
  flat: string;
  ledger: Ledger | null;
  /** Due days set on the Payments tab, by stage index. */
  dueOn: Map<number, string>;
  /** Open execution steps locked by a payment. */
  locks: DeskLock[];
  /** Stage indexes that already have an invoice number. */
  invoiced: Set<number>;
  phase: string;
  /** The provisional handover day, for a project in closure. */
  handedOverOn: string | null;
}

export interface DueRow {
  projectId: string;
  client: string;
  flat: string;
  stage: string;
  stageIndex: number;
  amountPaise: number;
  dueOn: string | null;
  /** Days past the due day; 0 or less is not late. */
  lateDays: number;
  bucket: DueBucket;
}

export interface UninvoicedRow {
  projectId: string;
  client: string;
  stage: string;
  stageIndex: number;
  paidPaise: number;
  paidOn: string;
}

export interface WaitingRow {
  projectId: string;
  client: string;
  step: string;
  payment: string;
  openPaise: number;
  waitingDays: number;
}

export interface ClosureRow {
  projectId: string;
  client: string;
  flat: string;
  handedOverOn: string | null;
  finalPaise: number;
}

export interface MonthTotal {
  /** "2026-12". */
  month: string;
  label: string;
  paise: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Whole days from `from` to `to` (both "YYYY-MM-DD"). */
export function daysFrom(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function bucketOf(dueOn: string | null, today: string): DueBucket {
  if (dueOn === null) return 'later';
  if (dueOn < today) return 'overdue';
  if (dueOn <= addDays(today, 7)) return 'week';
  if (dueOn <= addDays(today, 30)) return 'month';
  return 'later';
}

/** Each project's next stage with money open, the most late first, then the soonest due. */
export function duePayments(projects: readonly DeskProjectInput[], today: string): DueRow[] {
  const rows: DueRow[] = [];
  for (const p of projects) {
    const next = p.ledger?.stages.find((s) => s.openPaise > 0);
    if (!next) continue;
    const gated = p.locks
      .filter((l) => l.stageIndex === next.index && l.plannedOn !== null)
      .map((l) => l.plannedOn!)
      .sort()[0];
    const dueOn = p.dueOn.get(next.index) ?? gated ?? null;
    rows.push({
      projectId: p.id,
      client: p.client,
      flat: p.flat,
      stage: next.label,
      stageIndex: next.index,
      amountPaise: next.openPaise,
      dueOn,
      lateDays: dueOn ? daysFrom(dueOn, today) : 0,
      bucket: bucketOf(dueOn, today),
    });
  }
  return rows.sort((a, b) => b.lateDays - a.lateDays || (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999') || a.client.localeCompare(b.client));
}

/** Stages paid into in the last `days` days that have no invoice number yet, the latest first. */
export function paidNotInvoiced(projects: readonly DeskProjectInput[], today: string, days = 60): UninvoicedRow[] {
  const since = addDays(today, -days);
  const out: UninvoicedRow[] = [];
  for (const p of projects) {
    if (!p.ledger) continue;
    for (const s of p.ledger.stages) {
      if (s.paidPaise <= 0 || p.invoiced.has(s.index)) continue;
      const recent = p.ledger.rows.filter((r) => r.counts && r.status !== 'earlier' && r.stageIndex === s.index && r.receivedOn >= since).map((r) => r.receivedOn).sort();
      const paidOn = recent[recent.length - 1];
      if (paidOn) out.push({ projectId: p.id, client: p.client, stage: s.label, stageIndex: s.index, paidPaise: s.paidPaise, paidOn });
    }
  }
  return out.sort((a, b) => b.paidOn.localeCompare(a.paidOn));
}

/** Sites where a step's day has come but its payment is not in: the longest waiting first, one row per project. */
export function waitingOnPayment(projects: readonly DeskProjectInput[], today: string): WaitingRow[] {
  const out: WaitingRow[] = [];
  for (const p of projects) {
    const due = p.locks.filter((l) => l.plannedOn !== null && l.plannedOn <= today).sort((a, b) => a.plannedOn!.localeCompare(b.plannedOn!));
    const first = due[0];
    if (!first) continue;
    const stage = p.ledger?.stages.find((s) => s.index === first.stageIndex);
    out.push({ projectId: p.id, client: p.client, step: first.step, payment: first.payment, openPaise: stage?.openPaise ?? 0, waitingDays: daysFrom(first.plannedOn!, today) });
  }
  return out.sort((a, b) => b.waitingDays - a.waitingDays || a.client.localeCompare(b.client));
}

/** Projects handed over and in closure that still owe money: the final payment is what is left. */
export function closurePayments(projects: readonly DeskProjectInput[]): ClosureRow[] {
  return projects
    .filter((p) => p.phase === 'CLOSURE' && p.ledger !== null && p.ledger.balancePaise > 0)
    .map((p) => ({ projectId: p.id, client: p.client, flat: p.flat, handedOverOn: p.handedOverOn, finalPaise: p.ledger!.balancePaise }))
    .sort((a, b) => (a.handedOverOn ?? '9999').localeCompare(b.handedOverOn ?? '9999'));
}

/** Money recorded in each of the last `n` months, this month last. */
export function collectedByMonth(projects: readonly DeskProjectInput[], today: string, n = 6): MonthTotal[] {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const months: MonthTotal[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    months.push({ month: key, label: MONTHS[d.getUTCMonth()]!, paise: 0 });
  }
  const byKey = new Map(months.map((x) => [x.month, x]));
  for (const p of projects)
    for (const r of p.ledger?.rows ?? []) {
      if (!r.counts || r.status === 'earlier') continue;
      const slot = byKey.get(r.receivedOn.slice(0, 7));
      if (slot) slot.paise += r.amountPaise;
    }
  return months;
}

export const sumPaise = (rows: readonly { amountPaise: number }[]): number => rows.reduce((n, r) => n + r.amountPaise, 0);
