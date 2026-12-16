import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { formatINR } from '@/lib/money';
import { moneyDueList } from '@/modules/project/statement';
import {
  MONEY_DUE_STATES,
  MONEY_DUE_STATE_LABELS,
  applyMoneyDueQuery,
  moneyDueStages,
  readMoneyDueQuery,
  type MoneyDueQuery,
  type MoneyDueSort,
} from '@/modules/project/statement-rules';
import { MoneyDueFilters } from './MoneyDueFilters';
import '../../office-ui.css';
import '../../clients/clients.css';

export const metadata: Metadata = { title: 'Money due', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Money due (owner, 13 Nov 2026: "analytics here: who owes how much"): every
 * running project with its total, paid and remaining, the most owed first.
 * For the owner, accounts and the design head. The figures are the payment
 * ledger's, the same as each project's Payments tab
 * (project/statement-rules.ts `moneyDue`).
 */
export default async function MoneyDuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const view = await moneyDueList();
  if (!view) notFound();
  const sp = await searchParams;
  /* Filter and sort (owner, 5 Dec 2026: "filter it according to stage, due etc and also sort ascending descending"). */
  const mq = readMoneyDueQuery(sp);
  const shown = applyMoneyDueQuery(view.rows, mq);
  const t = shown.totals;
  const query = toQuery(mq);
  return (
    <main className="content ox-page">
      <div className="phead">
        <div>
          <h1>Money due</h1>
          <p className="muted" style={{ maxWidth: '72ch' }}>
            Who owes how much. Paid is what your team recorded. Remaining is the total less paid. Due now is what is still open on the stage to ask for next, with approved extra work not yet paid. Click a column to sort; click again to flip it.
          </p>
        </div>
        <div className="hstack">
          <Link href="/studio/payments/money" className="btn ghost">
            Money book
          </Link>
          <Link href="/studio/payments" className="btn ghost">
            Payments
          </Link>
        </div>
      </div>

      {view.rows.length > 0 ? (
        <MoneyDueFilters
          query={query}
          q={mq.q}
          stages={mq.stages}
          stageOptions={moneyDueStages(view.rows)}
          state={mq.state ?? ''}
          stateOptions={MONEY_DUE_STATES.map((s) => ({ value: s, label: MONEY_DUE_STATE_LABELS[s] }))}
        />
      ) : null}

      {view.rows.length === 0 ? (
        <div className="empty">
          <b>Nothing due</b>
          <span className="muted sm">A project shows here once it has a signed payment plan.</span>
        </div>
      ) : shown.rows.length === 0 ? (
        <div className="empty">
          <b>No project matches these filters</b>
          <Link href="/studio/payments/due" className="sm acc-t">
            Clear filters
          </Link>
        </div>
      ) : (
        <div className="card p-0 tscroll">
          <table className="tbl" aria-label="Money due by project" data-testid="money-due">
            <thead>
              <tr>
                <SortTh q={mq} col="customer" label="Project" />
                <SortTh q={mq} col="total" label="Total" right />
                <SortTh q={mq} col="paid" label="Paid" right />
                <SortTh q={mq} col="remaining" label="Remaining" right />
                <SortTh q={mq} col="due" label="Due now" right />
                <SortTh q={mq} col="stage" label="Ask for next" />
              </tr>
            </thead>
            <tbody>
              {shown.rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    {view.canOpen ? (
                      <Link href={`/studio/projects/${r.id}?tab=payments`} className="acc-t font-semibold">
                        {r.customer}
                      </Link>
                    ) : (
                      <b>{r.customer}</b>
                    )}
                    <span className="muted sm"> · {r.label}</span>
                    {' '}
                    <Link href={`/studio/projects/${r.id}/statement`} className="sm acc-t">
                      Statement
                    </Link>
                  </td>
                  <td className="mono text-right">{formatINR(r.totalPaise)}</td>
                  <td className="mono text-right">{formatINR(r.paidPaise)}</td>
                  <td className="mono text-right font-semibold">{formatINR(r.remainingPaise)}</td>
                  <td className="mono text-right">{r.nextDuePaise > 0 ? formatINR(r.nextDuePaise) : '—'}</td>
                  <td className="sm">
                    {r.nextStage ?? (r.remainingPaise > 0 ? '—' : 'Paid in full')}
                    {r.extraDuePaise > 0 ? <span className="muted"> + extra work {formatINR(r.extraDuePaise)}</span> : null}
                  </td>
                </tr>
              ))}
              <tr>
                <td>
                  <b>{shown.rows.length === 1 ? '1 project' : `${shown.rows.length} projects`}</b>
                  {shown.rows.length < view.rows.length ? <span className="muted sm"> of {view.rows.length}</span> : null}
                </td>
                <td className="mono text-right font-semibold">{formatINR(t.totalPaise)}</td>
                <td className="mono text-right font-semibold">{formatINR(t.paidPaise)}</td>
                <td className="mono text-right font-semibold">{formatINR(t.remainingPaise)}</td>
                <td className="mono text-right font-semibold">{formatINR(shown.rows.reduce((n, r) => n + r.nextDuePaise, 0))}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

/** The address for the current filters and sort (defaults left out). */
function toQuery(q: MoneyDueQuery, sort?: { sort: MoneyDueSort; dir: 'asc' | 'desc' }): string {
  const p = new URLSearchParams();
  if (q.q) p.set('q', q.q);
  for (const s of q.stages) p.append('stage', s);
  if (q.state) p.set('due', q.state);
  const s = sort ?? { sort: q.sort, dir: q.dir };
  if (s.sort !== 'remaining' || s.dir !== 'desc') {
    p.set('sort', s.sort);
    p.set('dir', s.dir);
  }
  return p.toString();
}

/** A column header that sorts by it; clicking the sorted column flips the direction. */
function SortTh({ q, col, label, right }: { q: MoneyDueQuery; col: MoneyDueSort; label: string; right?: boolean }) {
  const on = q.sort === col;
  const first: 'asc' | 'desc' = col === 'customer' || col === 'stage' ? 'asc' : 'desc';
  const dir: 'asc' | 'desc' = on ? (q.dir === 'asc' ? 'desc' : 'asc') : first;
  const href = `/studio/payments/due${toQuery(q, { sort: col, dir }) ? `?${toQuery(q, { sort: col, dir })}` : ''}`;
  return (
    <th className={right ? 'text-right' : undefined} aria-sort={on ? (q.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <Link href={href} className={on ? 'font-semibold' : undefined} style={{ color: 'inherit' }} title={`Sort by ${label.toLowerCase()}, ${dir === 'asc' ? 'low to high' : 'high to low'}`}>
        {label}
        <span aria-hidden style={{ opacity: on ? 1 : 0.35 }}> {on ? (q.dir === 'asc' ? '↑' : '↓') : '↕'}</span>
      </Link>
    </th>
  );
}
