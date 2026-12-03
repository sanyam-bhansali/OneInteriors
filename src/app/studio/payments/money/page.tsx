import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { formatINR } from '@/lib/money';
import { moneyBookFor } from '@/modules/project/money-book-data';
import { GROUP_LABEL, type MoneyLine } from '@/modules/project/money-book';
import '../../office-ui.css';
import { requireDoor } from '@/app/studio/door';

export const metadata: Metadata = { title: 'Money book', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m: string) => (/^\d{4}-\d{2}$/.test(m) ? `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` : 'No date');
const pct = (n: number | null) => (n === null ? '–' : `${(n * 100).toFixed(1)}%`);

/**
 * The money book (owner, 2 Dec 2026): how much the studio has made, what is
 * still to collect, what is lost, by stage and by booking month. Every figure
 * comes from the projects' payment ledgers (project/money-book.ts says how);
 * a payment recorded on a project moves it here at once.
 */
export default async function MoneyBookPage() {
  await requireDoor('/studio/payments/money');
  const book = await moneyBookFor();
  if (!book) notFound();
  const tiles: { label: string; value: string; note: string }[] = [
    { label: 'Total project value', value: formatINR(book.all.valuePaise), note: `${book.all.projects} projects` },
    { label: 'Collected', value: formatINR(book.all.collectedPaise), note: `${pct(book.collectionRate)} of the value` },
    { label: 'Pending', value: formatINR(book.pendingPaise), note: `${book.pending.length} projects still owe` },
    { label: 'Lost', value: formatINR(book.lostPaise), note: 'Owed on closed-not-successful and cancelled projects' },
  ];
  return (
    <main className="content ox-page">
      <div className="phead">
        <div>
          <h1>Money book</h1>
          <p className="muted" style={{ maxWidth: '72ch' }}>
            What every project is worth, what has come in and what is still owed. Pending is what to chase; lost is owed on projects that ended without a handover.
            {book.extraPaise > 0 ? ` ${formatINR(book.extraPaise)} was collected above project values and is counted in Collected.` : ''}
          </p>
        </div>
        <div className="hstack">
          <Link href="/studio/payments/due" className="btn ghost">
            Money due
          </Link>
          <Link href="/studio/payments" className="btn ghost">
            Payments
          </Link>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }} data-testid="money-tiles">
        {tiles.map((t) => (
          <div key={t.label} className="card" style={{ display: 'grid', gap: 4 }}>
            <span className="muted sm">{t.label}</span>
            <b style={{ fontSize: '1.4rem', fontVariantNumeric: 'tabular-nums' }}>{t.value}</b>
            <span className="muted sm">{t.note}</span>
          </div>
        ))}
      </div>

      <h2 className="sm" style={{ margin: '8px 0 0' }}>By stage</h2>
      <div className="card p-0 tscroll">
        <Lines label="Stage" rows={book.byGroup.map((g) => ({ key: g.group, name: GROUP_LABEL[g.group], line: g.line }))} total={book.all} />
      </div>

      <h2 className="sm" style={{ margin: '8px 0 0' }}>Still owed, most first</h2>
      {book.pending.length === 0 ? (
        <div className="empty">
          <b>Nothing pending</b>
          <span className="muted sm">Every running and completed project is paid in full.</span>
        </div>
      ) : (
        <div className="card p-0 tscroll">
          <table className="tbl" aria-label="Projects still owing" data-testid="money-pending">
            <thead>
              <tr>
                <th>Client</th>
                <th>Stage</th>
                <th>Booked</th>
                <th className="text-right">Value</th>
                <th className="text-right">Collected</th>
                <th className="text-right">Pending</th>
              </tr>
            </thead>
            <tbody>
              {book.pending.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/studio/projects/${r.id}?tab=payments`} className="acc-t font-semibold">
                      {r.customer}
                    </Link>
                    <div className="muted sm">{r.label}</div>
                  </td>
                  <td>{GROUP_LABEL[r.group]}</td>
                  <td>{monthName(r.bookedOn.slice(0, 7))}</td>
                  <td className="text-right tabular-nums">{formatINR(r.valuePaise)}</td>
                  <td className="text-right tabular-nums">{formatINR(r.collectedPaise)}</td>
                  <td className="text-right tabular-nums font-semibold">{formatINR(r.pendingPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="sm" style={{ margin: '8px 0 0' }}>By booking month</h2>
      <div className="card p-0 tscroll">
        <Lines label="Month" rows={[...book.byMonth].reverse().map((m) => ({ key: m.month, name: monthName(m.month), line: m.line }))} total={book.all} />
      </div>
    </main>
  );
}

function Lines({ label, rows, total }: { label: string; rows: { key: string; name: string; line: MoneyLine }[]; total: MoneyLine }) {
  return (
    <table className="tbl" aria-label={`Money by ${label.toLowerCase()}`}>
      <thead>
        <tr>
          <th>{label}</th>
          <th className="text-right">Projects</th>
          <th className="text-right">Value</th>
          <th className="text-right">Collected</th>
          <th className="text-right">Owed</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{r.name}</td>
            <td className="text-right tabular-nums">{r.line.projects}</td>
            <td className="text-right tabular-nums">{formatINR(r.line.valuePaise)}</td>
            <td className="text-right tabular-nums">{formatINR(r.line.collectedPaise)}</td>
            <td className="text-right tabular-nums">{formatINR(r.line.pendingPaise)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th>All</th>
          <th className="text-right tabular-nums">{total.projects}</th>
          <th className="text-right tabular-nums">{formatINR(total.valuePaise)}</th>
          <th className="text-right tabular-nums">{formatINR(total.collectedPaise)}</th>
          <th className="text-right tabular-nums">{formatINR(total.pendingPaise)}</th>
        </tr>
      </tfoot>
    </table>
  );
}
