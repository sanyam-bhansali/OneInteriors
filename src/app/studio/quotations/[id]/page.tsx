import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getQuote, projectIdOfQuote, STAGE_LABELS, STATUS_LABELS } from '@/modules/studio-quote/quotes';
import { myProducts, myBranding, myPlan, myTier } from '@/modules/studio-quote/store';
import { showsOurMark, MARK_TEXT } from '@/modules/studio-quote/mark';
import { signedQuoteLogoUrl } from '@/modules/storage/studio-logo';
import { quotingStudioId } from '@/modules/studio/lead-scope';
import { QuoteBuilder } from './QuoteBuilder';
import { StatusBar } from './StatusBar';
import { currentMember } from '@/modules/studio/access';
import { projectForQuote } from '@/modules/project/own-project';
import { quoteSalesView } from '@/modules/studio-sales/revisions';
import { can, quoteReadOnly } from '@/modules/studio/roles';
import { mayOpen } from '@/modules/studio/surfaces';
import { Revisions } from './Revisions';
/* The client's digital sign-off (15 Oct 2026): "Signed by … on …" per revision. */
import { signaturesOfQuote } from '@/modules/project/signoffs';
import { planReaderFor } from '@/modules/studio-quote/from-plan';
import { quoteDocContext } from '@/modules/studio-quote/document-data';
import { LineIcon } from '../../ui/icons';
import '../quotes.css';
import { salesFinalSnapshot } from '@/modules/studio-quote/quotes';
import type { QuoteUnitName, WorkCodeName } from '@/modules/studio-quote/pricing';
import { CategoryPick } from './CategoryPick';
import { PhotoCheck } from './PhotoCheck';
import { missingPhotosOnQuote } from '@/modules/items/server';
import { photosRequired } from '@/modules/items/rules';
import { seesGstInside } from '@/modules/studio-quote/gst-inside';

export const metadata: Metadata = {
  title: 'Quotation',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * The builder.
 *
 * Almost everything below the heading is one client component, and that is
 * the shape of the rewrite: the lines, the total, the room breakdown and the
 * document preview are all derived from a single piece of state that moves as
 * a designer types. A server component cannot do that without a round trip per
 * keystroke, and the round trip is what made the old builder feel like filing
 * a form rather than pricing a job.
 *
 * What stays on the server is what should: the query, the branding, the tier
 * that decides our mark, and the signed logo link.
 */
export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [quote, products, branding, tier, plan] = await Promise.all([
    getQuote(id),
    myProducts(),
    myBranding(),
    myTier().catch(() => null),
    myPlan().catch(() => null),
  ]);

  if (!quote) notFound();

  const [member, photoStudioId] = await Promise.all([currentMember(), quotingStudioId()]);
  /* Everything below needs only the quotation, so it is read at once (speed, owner 24 Nov 2026); the side panels
     (logo, photos, signatures, the way back to the project, the frozen sales final) degrade to empty on their own. */
  const [logoUrl, project, sales, planReader, docCtx, backFound, noPhotos, signatures, salesFinal] = await Promise.all([
    /* The studio's logo for anyone who may quote for it, sales included (owner, 13 Oct 2026). */
    signedQuoteLogoUrl(branding?.logoPath ?? null, photoStudioId).catch(() => null),
    // A project running on this quotation, or whether one can start from it (own client, sent or won).
    projectForQuote(member, quote.id),
    // Revisions sent and the sales final (Studio OS Phase 1).
    quoteSalesView(quote.id),
    // Floor plan → first quotation: "Read rooms" on this draft (12 Oct 2026).
    planReaderFor(quote.clientId),
    // The PDF preview tab: brand pages, payment stages, material specification, terms (13 Oct 2026).
    quoteDocContext(quote),
    /* "Back to project" (owner, 13 Nov 2026): a quotation that belongs to a project leads back to it. */
    photoStudioId && !quote.scopeForProjectId ? projectIdOfQuote(quote, photoStudioId).catch(() => null) : Promise.resolve(null),
    /* Every line needs a photo before it is sent (owner, 10 Nov 2026): what is missing, worked out on the server like the refusal itself. */
    photoStudioId && quote.lines.length > 0 && photosRequired() ? missingPhotosOnQuote(quote.id, photoStudioId).catch(() => []) : Promise.resolve([]),
    photoStudioId ? signaturesOfQuote(quote.id, photoStudioId).catch(() => new Map<number, string>()) : Promise.resolve(new Map<number, string>()),
    /* A Design Final compares with the sales final as frozen (DESIGN-PROCESS-PLAN.md §4.1). */
    quote.stage === 'DESIGN' && quote.basedOnId ? salesFinalSnapshot(quote.basedOnId) : Promise.resolve(null),
  ]);
  const backProjectId = quote.scopeForProjectId ?? project.projectId ?? backFound;
  /* Owner and PM may add a typed line to the product list; a salesperson asks. */
  const mayAddProducts = member !== null && (member.role === 'OWNER' || member.role === 'PM') && !quoteReadOnly(member);
  const mayBook = member !== null && can(member, 'booking.record');

  const TONE = { DRAFT: '', ISSUED: 'warn', ACCEPTED: 'good', DECLINED: 'bad' } as const;

  /* Booked: a live project runs on it, and the server refuses writes (write-rules.ts). */
  /* A sales rep reads, never changes (owner, 22 Nov 2026); the server refuses their writes too (quoteScope). */
  const viewOnly = member !== null && quoteReadOnly(member);
  const locked = Boolean(sales?.projectId ?? project.projectId) || viewOnly;
  const lastRev = sales?.revisions[sales.revisions.length - 1] ?? null;
  /* The printable Original vs Final: the Sales Final for a Design Final, else the last two revisions sent. */
  const finalHref = quote.basedOnId
    ? `/studio/quotations/${quote.id}/compare`
    : sales && sales.revisions.length >= 2
      ? `/studio/quotations/${quote.id}/compare?a=${sales.revisions[sales.revisions.length - 2]!.n}&b=${lastRev!.n}`
      : null;

  return (
    <main className="hpage qpage">
      {/* The quotation's own strip: back to the list, the number and the
          client, where it is, and what can happen to it next. */}
      <div className="phead hphead">
        <div style={{ minWidth: 0 }}>
          <span className="hstack" style={{ gap: 14 }}>
            {/* Only for whoever opens the list: a designer goes back to the project (owner, 24 Nov 2026). */}
            {member === null || mayOpen(member, '/studio/quotations') ? (
              <Link href="/studio/quotations" className="sm muted qback">
                <LineIcon name="back" size={15} />
                Quotations
              </Link>
            ) : null}
            {backProjectId ? (
              <Link href={`/studio/projects/${backProjectId}`} className="sm acc-t qback" data-testid="back-to-project">
                <LineIcon name="back" size={15} />
                Back to project
              </Link>
            ) : null}
          </span>
          <h1 style={{ marginTop: 4 }}>
            <span className="mono" style={{ letterSpacing: '-.02em' }}>
              {quote.number}
            </span>{' '}
            · {quote.clientName}
          </h1>
          <div className="hstack muted sm qmeta">
            <span className={`chip ${TONE[quote.status]}`}>
              <span className="dot" />
              {STATUS_LABELS[quote.status]}
            </span>
            <span className="chip">{STAGE_LABELS[quote.stage]}</span>
            {/* Mandatory on every quotation (owner, 13 Nov 2026), One Interiors' too; additional scope takes the project's. */}
            <CategoryPick quoteId={quote.id} initial={quote.category} canEdit={!quote.scopeForProjectId && !viewOnly} />
            {quote.fromMarketplace ? <span className="chip oi">One Interiors</span> : null}
            {quote.issuedOn ? (
              <span>
                Sent{' '}
                {quote.issuedOn.toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </span>
            ) : null}
          </div>
        </div>
        {quote.scopeForProjectId ? (
          /* Additional scope (owner, 12 Nov 2026): built here, sent from the project with the days it needs. */
          <div className="hstack" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <span className="sm muted">Additional scope: add only the new items, then send it from the project with the days it needs.</span>
            <Link href={`/studio/projects/${quote.scopeForProjectId}`} className="btn pri">
              Back to the project
            </Link>
          </div>
        ) : (
        <StatusBar
          quoteId={quote.id}
          status={quote.status}
          canPrint={quote.lines.length > 0}
          basedOnId={quote.basedOnId}
          deletable={!viewOnly && quote.status === 'DRAFT' && !quote.issuedOn && !quote.fromMarketplace}
          viewOnly={viewOnly}
          design={quote.stage === 'DESIGN'}
        />
        )}
      </div>

      {viewOnly ? (
        <div className="qnote hnoteline" data-testid="sales-view-only">
          <p>
            {member?.role === 'OWNER'
              ? 'View only. Directors see every quotation and change none. Ask the owner or the sales head for changes.'
              : 'View only. Sales reps don’t change quotations: attach the client’s floor plan on the lead and the quotation is built from it. Ask your sales head or the quotation team for changes.'}
          </p>
        </div>
      ) : null}

      {project.projectId ? (
        <div className="qnote good hnoteline">
          <p>A project is running on this quotation.</p>
          <Link href={`/studio/projects/${project.projectId}`} className="btn sec sm">
            Open the project
          </Link>
        </div>
      ) : project.canStart && !quote.clientId ? (
        // A quotation on a lead is booked from its sales final (Record booking), so only unlinked ones keep the older "Start project".
        <div className="qnote hnoteline">
          <p>Has {quote.clientName.split(/\s+/)[0]} accepted this quotation? Start the project from it.</p>
          <Link href={`/studio/projects/start?quote=${quote.id}`} className="btn acc sm">
            Start project
          </Link>
        </div>
      ) : null}
      {!branding ? (
        <div className="qnote warn hnoteline">
          <p>
            <Link href="/studio/settings" className="acc-t" style={{ fontWeight: 600 }}>
              Add your studio details
            </Link>{' '}
            before you send this — the document needs your registered name on it.
          </p>
        </div>
      ) : null}

      {/* Photos are One Interiors' to add (owner, 14 Nov 2026): the studio sees no warning unless the rule is switched back on. */}
      {noPhotos.length > 0 && !locked && photosRequired() ? <PhotoCheck missing={noPhotos} required canLink={mayAddProducts} /> : null}

        <QuoteBuilder
          quote={quote}
          products={products}
          branding={
            branding
              ? {
                  legalName: branding.legalName,
                  documentName: branding.documentName,
                  addressLine: branding.addressLine,
                  city: branding.city,
                  pincode: branding.pincode,
                  gstin: branding.gstin,
                  phone: branding.phone,
                  email: branding.email,
                  accentHex: branding.accentHex,
                }
              : null
          }
          /* Their wish and their entitlement, resolved on the server. The
             browser is told whether the line prints, never what tier they are
             on — see modules/studio-quote/mark.ts. */
          showMark={showsOurMark({ tier, plan, hideRequested: branding?.hideOurMark ?? false })}
          markText={MARK_TEXT}
          logoUrl={logoUrl}
          planReader={planReader}
          studioDiscountBps={branding?.discountBps ?? 0}
          mayAddProducts={mayAddProducts}
          gstInside={seesGstInside(member)}
          locked={locked}
          sentLabel={lastRev ? lastRev.label : null}
          finalHref={finalHref}
          salesFinalLines={salesFinal ? salesFinal.lines.map((l) => ({ room: l.room, product: l.product, code: l.code as WorkCodeName, unit: l.unit as QuoteUnitName, widthMm: l.widthMm, heightMm: l.heightMm, qtyMilli: l.qtyMilli, amountPaise: l.amountPaise, details: l.details })) : null}
          doc={{
            studio: docCtx.studio,
            brandPages: docCtx.brandPages,
            schedule: docCtx.schedule,
            salesTotalPaise: docCtx.salesTotalPaise,
            spec: docCtx.spec,
            terms: docCtx.terms,
            validDays: docCtx.validDays,
          }}
          extras={
            /* Keyed on the revision count so the compare and sales-final pickers start on the newest revision after a send. */
            sales ? (
              <>
                {signatures.size > 0 ? (
                  <section className="card" data-testid="quote-signatures" style={{ padding: 16 }}>
                    <b>Client sign-off</b>
                    <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
                      {[...signatures.entries()]
                        .sort((a, b) => b[0] - a[0])
                        .map(([n, line]) => (
                          <li key={n} className="good-t sm">
                            R{n}: {line}
                          </li>
                        ))}
                    </ul>
                    {lastRev && !signatures.has(lastRev.n) ? <p className="m-0 mt-1 muted sm">R{lastRev.n}, sent after, is not signed yet. Ask for a new sign-off from the project.</p> : null}
                  </section>
                ) : null}
                <Revisions key={sales.revisions.length} view={sales} leadHref={quote.clientId ? `/studio/clients/${quote.clientId}` : null} mayBook={mayBook} />
              </>
            ) : null
          }
        />
    </main>
  );
}
