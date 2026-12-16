import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getQuote, totalsFor } from '@/modules/studio-quote/quotes';
import { quoteDocContext } from '@/modules/studio-quote/document-data';
import { docHead } from '@/modules/studio-quote/document';
import { roomsOfLines } from '@/modules/studio-quote/rooms';
import { projectStatement } from '@/modules/project/statement';
import { extrasOnQuote } from '@/modules/project/change-orders';
import { approvedElectrical } from '@/modules/project/electrical-bill';
import { nameWord } from '@/modules/studio-design/documents';
import { QuotationDocument } from '../../../quotations/doc/QuotationDocument';
import { ElectricalBillDoc } from '../../../quotations/doc/ElectricalBillDoc';
import { ExtrasAfterSignOff } from '../ExtrasAfterSignOff';
import { PrintStatement } from '../statement/PrintStatement';
import { formatBalanceINR, formatINR } from '@/lib/money';
import '../../../quotations/doc/quote-doc.css';

export const metadata: Metadata = { title: 'Final PDF', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * The project's Final PDF (owner, 5 Dec 2026: "it should have the full pdf of
 * quotation, electric bill and additional item and then total paid and
 * pending"; the Statement stays as it is). The whole quotation document as the
 * client received it (its Design Final, else the signed one), then the
 * approved electrical bills, then the extra work after sign-off, and last the
 * project's total, paid and pending from the payment ledger, the same figures
 * as the Payments tab and the Statement.
 */

const inr = (paise: number) => formatINR(paise);

export default async function FinalPdfPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const view = await projectStatement(id);
  if (!view || !view.quoteId) notFound();
  const quote = await getQuote(view.quoteId);
  if (!quote) notFound();

  const [ctx, extras, electrical] = await Promise.all([quoteDocContext(quote), extrasOnQuote(quote.id).catch(() => []), approvedElectrical(id).catch(() => [])]);
  const totals = totalsFor(quote);
  const s = view.statement;
  const sum = (orders: typeof s.electrical, k: 'amountPaise' | 'paidPaise') => orders.reduce((n, o) => n + o[k], 0);
  const rows = [
    { label: `Quotation${quote.number ? ` ${quote.number}` : ''}`, amount: s.quotation.signedPaise },
    ...(s.electrical.length ? [{ label: 'Electrical bill', amount: sum(s.electrical, 'amountPaise') }] : []),
    ...(s.additional.length ? [{ label: 'Additional items', amount: sum(s.additional, 'amountPaise') }] : []),
    ...s.otherChanges.map((c) => ({ label: c.label, amount: c.deltaPaise })),
  ];
  const filename = `Final_${nameWord(view.client, 'Client')}_${nameWord(view.studio, 'Studio')}_${view.on}`;
  const day = new Date(`${view.on}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <>
      <PrintStatement filename={filename} backHref={`/studio/projects/${id}?tab=payments`} />
      <QuotationDocument
        studio={ctx.studio}
        brandPages={ctx.brandPages}
        head={docHead(quote, ctx.branding?.city ?? null)}
        lines={quote.lines}
        roomOrder={roomsOfLines(quote.lines)}
        totals={totals}
        feeBps={quote.feeBps}
        discountBps={quote.discountBps}
        gstBps={quote.gstBps}
        onSpotLabel={quote.onSpotLabel}
        schedule={ctx.schedule}
        salesTotalPaise={ctx.salesTotalPaise}
        spec={ctx.spec}
        terms={ctx.terms}
        welcomeNote={quote.welcomeNote}
        customerNotes={quote.customerNotes}
        showMark={ctx.showMark}
        markText={ctx.markText}
        validDays={ctx.validDays}
        extra={
          <>
            <ElectricalBillDoc bills={electrical} quotationPaise={totals.totalPaise} />
            <ExtrasAfterSignOff extras={extras} />
            <div className="qd-keep" data-testid="final-totals" style={{ marginTop: '6mm' }}>
              <div className="qd-roomhdr">Total, paid and pending · as on {day}</div>
              <table className="qd-tbl">
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td>{r.label}</td>
                      <td style={{ textAlign: 'right' }}>{r.amount < 0 ? `− ${inr(-r.amount)}` : inr(r.amount)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td style={{ fontWeight: 700 }}>Total</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{inr(s.totals.totalPaise)}</td>
                  </tr>
                  <tr>
                    <td>Paid</td>
                    <td style={{ textAlign: 'right' }}>{inr(s.totals.paidPaise)}</td>
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 700 }}>Pending</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatBalanceINR(s.totals.totalPaise, s.totals.paidPaise, s.totals.remainingPaise)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        }
      />
    </>
  );
}
