import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { formatINR } from '@/lib/money';
import { pastLedger } from '@/modules/studio-past/store';
import { KIND_LABEL, ledgerTotals, type LedgerRow } from '@/modules/studio-past/rules';
import { PAST_ACCOUNTS, PAST_HOME } from '@/modules/studio/surfaces';
import { longDay } from '../../projects/[id]/MoneyDoc';
import { requireDoor } from '../../door';
import '../../office-ui.css';

export const metadata: Metadata = { title: 'Accounts · Projects', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const SHOW = [
  { key: 'all', label: 'All payments' },
  { key: 'invoiced', label: 'Invoiced' },
  { key: 'ready', label: 'Ready to number' },
  { key: 'noday', label: 'No day yet' },
] as const;
type Show = (typeof SHOW)[number]['key'];

const shows = (r: LedgerRow, show: Show) =>
  show === 'all' ? true : show === 'invoiced' ? r.invoiceNumber !== null : show === 'ready' ? r.invoiceNumber === null && r.paidOn !== null && r.problem === null : r.paidOn === null;

/**
 * The records portal's Accounts tab (owner, 19 Dec 2026): every payment of
 * every old project, the day it came in, its taxable value and GST (the
 * invoice's own figures), and its invoice; totals by financial year; a CSV
 * for the CA. Reads only the portal's own tables.
 */
export default async function PastAccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireDoor(PAST_ACCOUNTS);
  const ledger = await pastLedger();
  if (!ledger) notFound();
  const sp = await searchParams;
  const totals = ledgerTotals(ledger.rows);
  const fy = typeof sp.fy === 'string' && totals.some((t) => t.fy === sp.fy) ? sp.fy : null;
  const show: Show = SHOW.find((s) => s.key === sp.show)?.key ?? 'all';
  const rows = ledger.rows.filter((r) => (fy ? r.fy === fy : true) && shows(r, show));
  const sum = (k: 'amountPaise' | 'taxablePaise' | 'cgstPaise' | 'sgstPaise') => rows.reduce((a, r) => a + r[k], 0);
  const href = (next: { fy?: string | null; show?: Show }) => {
    const q = new URLSearchParams();
    const f = next.fy === undefined ? fy : next.fy;
    const s = next.show ?? show;
    if (f) q.set('fy', f);
    if (s !== 'all') q.set('show', s);
    const qs = q.toString();
    return qs ? `${PAST_ACCOUNTS}?${qs}` : PAST_ACCOUNTS;
  };

  return (
    <main className="content ox-page">
      <div className="phead">
        <div>
          <h1>Accounts</h1>
          <p className="muted" style={{ maxWidth: '72ch' }}>
            Every payment from the projects, by the day it came in. The taxable value and GST are the invoice&rsquo;s own figures (18% inside the amount: CGST 9% and SGST 9%). Financial years run April to March, by the day the payment was received.
          </p>
        </div>
        <a className="btn ghost" href={`${PAST_ACCOUNTS}/export`} data-testid="past-accounts-csv">
          Download for the CA (CSV)
        </a>
      </div>

      <div className="card p-0 tscroll">
        <table className="tbl" aria-label="Totals by financial year" data-testid="past-fy-totals">
          <thead>
            <tr>
              <th>Financial year</th>
              <th className="text-right">Payments</th>
              <th className="text-right">Invoiced</th>
              <th className="text-right">Received</th>
              <th className="text-right">Taxable value</th>
              <th className="text-right">CGST</th>
              <th className="text-right">SGST</th>
            </tr>
          </thead>
          <tbody>
            {totals.map((t) => (
              <tr key={t.fy ?? 'none'}>
                <td>
                  {t.fy ? (
                    <Link href={href({ fy: t.fy === fy ? null : t.fy })} className={t.fy === fy ? 'font-semibold' : 'acc-t'}>
                      FY {t.fy}
                    </Link>
                  ) : (
                    <Link href={href({ fy: null, show: 'noday' })} className="acc-t">
                      No day yet
                    </Link>
                  )}
                </td>
                <td className="mono text-right">{t.payments}</td>
                <td className="mono text-right">{t.invoiced}</td>
                <td className="mono text-right">{formatINR(t.amountPaise, { paise: true })}</td>
                <td className="mono text-right">{formatINR(t.taxablePaise, { paise: true })}</td>
                <td className="mono text-right">{formatINR(t.cgstPaise, { paise: true })}</td>
                <td className="mono text-right">{formatINR(t.sgstPaise, { paise: true })}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td>All years</td>
              <td className="mono text-right">{ledger.rows.length}</td>
              <td className="mono text-right">{totals.reduce((a, t) => a + t.invoiced, 0)}</td>
              <td className="mono text-right">{formatINR(totals.reduce((a, t) => a + t.amountPaise, 0), { paise: true })}</td>
              <td className="mono text-right">{formatINR(totals.reduce((a, t) => a + t.taxablePaise, 0), { paise: true })}</td>
              <td className="mono text-right">{formatINR(totals.reduce((a, t) => a + t.cgstPaise, 0), { paise: true })}</td>
              <td className="mono text-right">{formatINR(totals.reduce((a, t) => a + t.sgstPaise, 0), { paise: true })}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="hstack" style={{ flexWrap: 'wrap', gap: 8 }} role="group" aria-label="Which payments">
        {SHOW.map((s) => (
          <Link key={s.key} href={href({ show: s.key })} className={s.key === show ? 'btn pri sm' : 'btn ghost sm'} aria-current={s.key === show ? 'true' : undefined}>
            {s.label}
          </Link>
        ))}
        {fy ? (
          <Link href={href({ fy: null })} className="sm acc-t">
            FY {fy} only · show every year
          </Link>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <div className="empty">
          <b>No payments here</b>
          <span className="muted sm">{ledger.rows.length === 0 ? 'Upload the payments sheet on the Projects tab.' : 'Try another filter.'}</span>
        </div>
      ) : (
        <div className="card p-0 tscroll">
          <table className="tbl" aria-label="Payments" data-testid="past-ledger">
            <thead>
              <tr>
                <th>Received on</th>
                <th>Client</th>
                <th>Kind</th>
                <th>Payment</th>
                <th className="text-right">Amount</th>
                <th className="text-right">Taxable value</th>
                <th className="text-right">CGST</th>
                <th className="text-right">SGST</th>
                <th>Invoice</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.projectId}-${r.position}`}>
                  <td className="sm">{r.paidOn ? longDay(r.paidOn) : <span className="muted">No day yet</span>}</td>
                  <td>
                    <Link href={`${PAST_HOME}/${r.projectId}`} className="acc-t">
                      {r.clientName}
                    </Link>
                  </td>
                  <td className="sm">{KIND_LABEL[r.kind]}</td>
                  <td className="sm">
                    {r.position} of {r.of}
                  </td>
                  <td className="mono text-right">{formatINR(r.amountPaise, { paise: true })}</td>
                  <td className="mono text-right">{formatINR(r.taxablePaise, { paise: true })}</td>
                  <td className="mono text-right">{formatINR(r.cgstPaise, { paise: true })}</td>
                  <td className="mono text-right">{formatINR(r.sgstPaise, { paise: true })}</td>
                  <td className="sm">
                    {r.invoiceNumber ? (
                      <Link href={`${PAST_HOME}/${r.projectId}/invoice/${r.position}`} className="acc-t mono">
                        {r.invoiceNumber}
                      </Link>
                    ) : r.problem ? (
                      <span className="bad-t" title={r.problem}>
                        Needs a quotation
                      </span>
                    ) : r.paidOn ? (
                      <span className="muted">Ready to number</span>
                    ) : (
                      <span className="muted">Type the day first</span>
                    )}
                    {r.issuedOn ? <span className="muted"> · made {longDay(r.issuedOn)}</span> : null}
                  </td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td colSpan={4}>
                  {rows.length} {rows.length === 1 ? 'payment' : 'payments'}
                </td>
                <td className="mono text-right">{formatINR(sum('amountPaise'), { paise: true })}</td>
                <td className="mono text-right">{formatINR(sum('taxablePaise'), { paise: true })}</td>
                <td className="mono text-right">{formatINR(sum('cgstPaise'), { paise: true })}</td>
                <td className="mono text-right">{formatINR(sum('sgstPaise'), { paise: true })}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
