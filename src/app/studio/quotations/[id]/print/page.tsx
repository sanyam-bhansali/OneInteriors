import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getQuote, totalsFor } from '@/modules/studio-quote/quotes';
import { quoteDocContext } from '@/modules/studio-quote/document-data';
import { docHead, quoteFileName, todayDmy } from '@/modules/studio-quote/document';
import { roomsOfLines } from '@/modules/studio-quote/rooms';
import { PrintButton } from './PrintButton';
import { QuotationDocument } from '../../doc/QuotationDocument';
import '../../doc/quote-doc.css';
/* Change orders (15 Oct 2026): the approved extra work after sign-off, as its own section. */
import { extrasOnQuote } from '@/modules/project/change-orders';
import { ExtrasAfterSignOff } from '../../../projects/[id]/ExtrasAfterSignOff';
import { approvedElectrical, projectOfQuote } from '@/modules/project/electrical-bill';
import { ElectricalBillDoc } from '../../doc/ElectricalBillDoc';
import Link from 'next/link';
import { quotingStudioId } from '@/modules/studio/lead-scope';
import { claimPrint } from '@/modules/studio/plan-usage';
import { currentMember } from '@/modules/studio/access';
import { seesGstInside } from '@/modules/studio-quote/gst-inside';

export const metadata: Metadata = {
  title: 'Quotation',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * The document, as the client receives it — in the one format every studio
 * uses (the owner's sample of 13 Oct 2026, `doc/QuotationDocument.tsx`): the
 * studio's brand pages (or a cover drawn from its details), the header grid,
 * one table per room with Amount and Discounted, the summary by room with a
 * donut, the totals, the payment stages with their end deliverables, the
 * material specification, and the terms on their own pages.
 *
 * ## The rule this page exists to keep
 *
 * **Nothing of ours appears on it.** Not our name, not our logo, not our words,
 * not our terms. The studio's registered name, their GSTIN and address, their
 * opening note and their terms are the only prose on the page. A quotation is
 * a document a studio is legally answerable for, and putting our sentences on
 * it would be committing them to promises they never read.
 *
 * ## The one qualification, added deliberately
 *
 * A single attribution line sits in the footer ("Prepared with One
 * Interiors"): beneath their GSTIN, never in the header, never inside the
 * terms, never at the weight of their own name. Studios on Premium can remove
 * it; see `modules/studio-quote/mark.ts`.
 *
 * ## Why print rather than a generated PDF
 *
 * The browser's own print-to-PDF, styled with `@media print`. A server-side
 * renderer means headless Chrome or LibreOffice on the deployment — neither
 * exists on Vercel's serverless runtime. The studio gets a real PDF,
 * selectable and sharp, from the button they already know; the print styles
 * hide the studio app's header so nothing but the paper prints.
 */
export default async function PrintPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ gst?: string }> }) {
  const [{ id }, { gst }] = await Promise.all([params, searchParams]);
  const quote = await getQuote(id);
  if (!quote) notFound();
  /* The accounts copy (owner, 12 Dec 2026): ?gst=inside, honoured only for the one member who has the tick (gst-inside.ts). */
  const gstInside = gst === 'inside' && seesGstInside(await currentMember());

  /* Free prints a set number of new quotations a month (owner, 24 Nov 2026;
     studio/plan-usage.ts). A quotation printed before always prints again. */
  const studioId = await quotingStudioId();
  const room = studioId ? await claimPrint(quote.id, studioId) : { ok: true as const };
  if (!room.ok) {
    return (
      <main className="mx-auto max-w-xl p-8" data-testid="print-limit">
        <h1 className="m-0 mb-3 text-[20px] font-semibold">This month&apos;s quotations are printed</h1>
        <p className="m-0 mb-4 text-[14.5px] leading-relaxed">{room.error}</p>
        <Link href={`/studio/quotations/${quote.id}`} className="btn sec sm">
          Back to the quotation
        </Link>
      </main>
    );
  }

  const [ctx, extras, projectId] = await Promise.all([quoteDocContext(quote), extrasOnQuote(quote.id).catch(() => []), projectOfQuote(quote.id).catch(() => null)]);
  /* The approved electrical bill joins the quotation in one PDF (owner, 22 Nov 2026). */
  const electrical = projectId ? await approvedElectrical(projectId).catch(() => []) : [];
  const totals = totalsFor(quote);
  const studioName = ctx.studio?.tradeName || ctx.branding?.legalName || '';

  return (
    <>
      <PrintButton filename={quoteFileName(quote.clientName, studioName, quote.number, todayDmy())} />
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
        gstInside={gstInside}
        extra={
          <>
            <ElectricalBillDoc bills={electrical} quotationPaise={totals.totalPaise} />
            <ExtrasAfterSignOff extras={extras} />
            {/* No 2D floor plan on the quotation PDF (owner, 22 Nov 2026). */}
          </>
        }
      />
    </>
  );
}
