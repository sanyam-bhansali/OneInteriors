import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { formatINR } from '@/lib/money';
import { pastProject } from '@/modules/studio-past/store';
import { KIND_LABEL, gstInside } from '@/modules/studio-past/rules';
import { PAST_HOME } from '@/modules/studio/surfaces';
import { requireDoor } from '../../door';
import { PaidOnInput } from '../PastControls';
import '../../office-ui.css';

export const metadata: Metadata = { title: 'Project', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/** One past project (owner, 19 Dec 2026): its payments, the day each came in, and each one's invoice. */
export default async function PastProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireDoor(`${PAST_HOME}/${id}`);
  const found = await pastProject(id);
  if (!found) notFound();
  const { project: p, write } = found;

  return (
    <main className="content ox-page">
      <div className="phead">
        <div>
          <h1>{p.clientName}</h1>
          <p className="muted">
            {KIND_LABEL[p.kind]} · {formatINR(p.receivedPaise)} received in {p.payments.length} payment{p.payments.length === 1 ? '' : 's'}
            {p.quoteNumber ? ` · Quotation ${p.quoteNumber}` : ''}
          </p>
        </div>
        <div className="hstack">
          <Link href={PAST_HOME} className="btn ghost">
            All projects
          </Link>
        </div>
      </div>

      {p.problem ? (
        <div className="card bad-t" role="status">
          {p.problem}
        </div>
      ) : null}

      <div className="card p-0 tscroll">
        <table className="tbl" aria-label="Payments" data-testid="past-payments">
          <thead>
            <tr>
              <th>#</th>
              <th className="text-right">Amount</th>
              <th className="text-right">Taxable value</th>
              <th className="text-right">GST 18%</th>
              <th>Day received</th>
              <th>Invoice</th>
            </tr>
          </thead>
          <tbody>
            {p.payments.map((x) => {
              const g = gstInside(x.amountPaise);
              return (
                <tr key={x.id}>
                  <td>{x.position}</td>
                  <td className="mono text-right">{formatINR(x.amountPaise, { paise: true })}</td>
                  <td className="mono text-right">{formatINR(g.taxablePaise, { paise: true })}</td>
                  <td className="mono text-right">{formatINR(g.gstPaise, { paise: true })}</td>
                  <td>{write ? <PaidOnInput paymentId={x.id} day={x.paidOn} locked={Boolean(x.invoiceNumber)} /> : (x.paidOn ?? '—')}</td>
                  <td className="sm">
                    {x.invoiceNumber ? (
                      <Link href={`${PAST_HOME}/${p.id}/invoice/${x.position}`} className="acc-t font-semibold">
                        {x.invoiceNumber}
                      </Link>
                    ) : x.paidOn ? (
                      <span className="muted">Ready to number</span>
                    ) : (
                      <span className="muted">Type the day first</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted sm">
        The taxable value here is the amount ÷ 1.18. On a Manufacturing project with several payments the last invoice takes what is left of each quotation line, so it can differ from this by a paisa or two.
      </p>
    </main>
  );
}
