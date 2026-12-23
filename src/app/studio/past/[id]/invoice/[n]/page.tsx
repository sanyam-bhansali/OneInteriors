import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { formatINR } from '@/lib/money';
import { amountInWords } from '@/modules/project/invoice-rules';
import { pastInvoice } from '@/modules/studio-past/store';
import { KIND_LABEL } from '@/modules/studio-past/rules';
import { nameWord } from '@/modules/studio-design/documents';
import { PAST_HOME } from '@/modules/studio/surfaces';
import { requireDoor } from '../../../../door';
import { PrintStatement } from '../../../../projects/[id]/statement/PrintStatement';
import { DocFooter, DocHeader, SignBlock, longDay } from '../../../../projects/[id]/MoneyDoc';

export const metadata: Metadata = { title: 'Invoice', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const money = (p: number) => formatINR(p, { paise: true, symbol: false });

/**
 * One past payment's tax invoice (owner, 19 Dec 2026), in the live invoice's
 * layout: dated the day it was made, with the day the payment was received
 * beside it (nothing back-dated), numbered in the studio's series.
 * Design Only: design service charges. Manufacturing: the final quotation's
 * modular lines, by this payment's share. Print or save as a PDF.
 */
export default async function PastInvoicePage({ params }: { params: Promise<{ id: string; n: string }> }) {
  const { id, n } = await params;
  await requireDoor(`${PAST_HOME}/${id}/invoice/${n}`);
  const position = /^\d{1,3}$/.test(n) ? Number(n) : -1;
  const inv = await pastInvoice(id, position);
  if (!inv) notFound();
  const g = inv.body.gst;
  const filename = `Invoice_${inv.number.replace(/\//g, '-')}_${nameWord(inv.clientName, 'Client')}`;

  return (
    <main className="mdoc-wrap px-4 py-6" style={{ background: '#ebe9ee' }}>
      <PrintStatement filename={filename} backHref={`${PAST_HOME}/${id}`} />
      <div className="mdoc">
        <article className="mdoc-page" data-testid="past-invoice">
          <DocHeader
            issuer={inv.issuer}
            title="TAX INVOICE"
            meta={[
              { label: 'Invoice no.', value: <b>{inv.number}</b> },
              { label: 'Invoice date', value: longDay(inv.issuedOn) },
              { label: 'Payment received', value: longDay(inv.paidOn) },
              ...(inv.quoteNumber ? [{ label: 'Quotation', value: inv.quoteNumber }] : []),
              { label: 'Place of supply', value: inv.issuer.state },
            ]}
          />

          <div className="mdoc-parties">
            <div className="mdoc-box">
              <h3>Bill to</h3>
              <b>{inv.clientName}</b>
              <br />
              Client GSTIN: —
            </div>
            <div className="mdoc-box">
              <h3>Project</h3>
              <b>{KIND_LABEL[inv.kind]}</b>
              <br />
              Payment {inv.position} of {inv.of}, received {longDay(inv.paidOn)}
            </div>
          </div>

          <table className="mdoc-items">
            <thead>
              <tr>
                <th style={{ width: 38 }}>#</th>
                <th>Description</th>
                <th className="r" style={{ width: 130 }}>
                  Amount (₹)
                </th>
              </tr>
            </thead>
            <tbody>
              {inv.body.lines.map((l, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>
                    <b>{l.description}</b>
                    {l.detail ? (
                      <>
                        <br />
                        <span className="m">{l.detail}</span>
                      </>
                    ) : null}
                  </td>
                  <td className="r">{money(l.amountPaise)}</td>
                </tr>
              ))}
              <tr className="mdoc-sub">
                <td />
                <td>Taxable value</td>
                <td className="r">{money(g.taxablePaise)}</td>
              </tr>
              <tr className="mdoc-sub">
                <td />
                <td>CGST @ 9%</td>
                <td className="r">{money(g.cgstPaise)}</td>
              </tr>
              <tr className="mdoc-sub">
                <td />
                <td>SGST @ 9%</td>
                <td className="r">{money(g.sgstPaise)}</td>
              </tr>
              <tr className="mdoc-grand">
                <td />
                <td>Total</td>
                <td className="r">₹{money(inv.body.totalPaise)}</td>
              </tr>
            </tbody>
          </table>
          <p className="mdoc-words">
            Amount in words: <b>{amountInWords(inv.body.totalPaise)}</b>
          </p>

          <div className="mdoc-status mdoc-keep">
            <div>
              <span>This payment</span>
              <b className="paid">
                {formatINR(inv.body.totalPaise)} · received {longDay(inv.paidOn)}
              </b>
            </div>
            <div>
              <span>Received to date</span>
              <b>{formatINR(inv.paidToDatePaise)}</b>
            </div>
            <div>
              <span>Project value</span>
              <b>{formatINR(inv.receivedPaise)}</b>
            </div>
          </div>

          <div className="mdoc-notes">
            <p>
              This is a computer-generated tax invoice, issued on {longDay(inv.issuedOn)} for a payment received on {longDay(inv.paidOn)}.
            </p>
          </div>

          <SignBlock issuer={inv.issuer} />
          <DocFooter issuer={inv.issuer} right={`Invoice ${inv.number}`} />
        </article>
      </div>
    </main>
  );
}
