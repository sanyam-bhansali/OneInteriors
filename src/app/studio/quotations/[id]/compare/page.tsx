import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { formatINR } from '@/lib/money';
import { getQuote, quotesToCompare, STAGE_LABELS, termsOf, totalsFor } from '@/modules/studio-quote/quotes';
import { computeTotals } from '@/modules/studio-quote/pricing';
import { quoteDocContext } from '@/modules/studio-quote/document-data';
import { docHead, docRooms, quoteFileName, todayDmy } from '@/modules/studio-quote/document';
import { DocFrame, DocOpening, DocSummary, LineNote, TermsSheet } from '../../doc/QuotationDocument';
import '../../doc/quote-doc.css';
import { changeSentence, deltaText, designMix, finalCounts, finalRooms, withKnownDetails, type FinalKind, type FinalLineInput } from '@/modules/studio-quote/final-doc';
import { DesignMixPie } from './DesignMixPie';
import { discountedPaise, roomsOfLines } from '@/modules/studio-quote/rooms';
import { PrintButton } from '../print/PrintButton';
import { revisionPair } from '@/modules/studio-sales/revisions';
import { revisionLabel, type RevisionTotals } from '@/modules/studio-sales/revision-rules';
import '../../quotes.css';

export const metadata: Metadata = {
  title: 'Compare quotations',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const TAG: Record<FinalKind, string> = { ADDED: 'New', REMOVED: 'Removed', CHANGED: 'Changed', UNCHANGED: '' };
const ROW_CLASS: Record<FinalKind, string | undefined> = { ADDED: 'qd-added', REMOVED: 'qd-removed', CHANGED: 'qd-changed', UNCHANGED: undefined };

const n = (paise: number) => formatINR(paise, { symbol: false });
/** A line's figure after its quotation's modular discount: MO-01 only, as the builder works it (rooms.ts). */
const discOf = (paise: number, shortCode: string, bps: number) => discountedPaise(paise, shortCode === 'MO-01' ? 'MODULAR' : 'ONSITE', bps);
type CmpRow = { kind: FinalKind; wasPaise: number; nowPaise: number; code: string; codeWas: string | null };
/** A room's discounted sub-total on one side. */
const roomDisc = (rows: readonly CmpRow[], side: 'was' | 'now', bps: number) =>
  rows.reduce((t, x) => t + (side === 'was' ? (x.kind === 'ADDED' ? 0 : discOf(x.wasPaise, x.codeWas ?? x.code, bps)) : x.kind === 'REMOVED' ? 0 : discOf(x.nowPaise, x.code, bps)), 0);
function DiffCell({ paise }: { paise: number }) {
  return <td className={`r ${paise > 0 ? 'qd-up' : paise < 0 ? 'qd-down' : 'qd-same'}`}>{diff(paise)}</td>;
}
const diff = (paise: number) => (paise === 0 ? '—' : `${paise > 0 ? '+' : '−'} ${formatINR(Math.abs(paise), { symbol: false })}`);

/**
 * Original against revised: the Sales Final a client agreed to, and the
 * Design Final the work is built against — Hauspire's "Final (Original vs
 * Revised)". Every line of both, room by room, with its work code, details,
 * note and size before → after, what was added or removed, and
 * what it does to the total. Printable, because it is the page a client
 * signs the difference on.
 *
 * `?with=<id>` compares against any other quotation of this studio instead.
 *
 * `?a=1&b=3` (Studio OS Phase 1) compares two sent revisions of this one
 * quotation — R1 against R3 — with the same table and the same list.
 */
export default async function ComparePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ with?: string; a?: string; b?: string }>;
}) {
  const [{ id }, { with: withId, a, b }] = await Promise.all([params, searchParams]);

  let title: string;
  let left: string;
  let right: string;
  let wasLines: FinalLineInput[];
  let nowLines: FinalLineInput[];
  let was: Pick<RevisionTotals, 'workPaise' | 'feePaise' | 'discountPaise' | 'onSpotPaise' | 'gstPaise' | 'totalPaise'>;
  let now: typeof was;
  /* Each side's modular discount, for its Discounted column (owner, 24 Nov 2026). */
  let wasBps = 0;
  let nowBps = 0;

  if (a !== undefined && b !== undefined) {
    const revs = await revisionPair(id, Number(a), Number(b));
    if (!revs) notFound();
    left = revisionLabel(revs.a.n);
    right = revisionLabel(revs.b.n);
    title = `${revs.clientName} — ${revs.number} ${left} vs ${right}`;
    wasLines = revs.a.lines;
    nowLines = revs.b.lines;
    was = revs.a.totals;
    now = revs.b.totals;
    wasBps = revs.a.discountBps;
    nowBps = revs.b.discountBps;
  } else {
    const pair = await quotesToCompare(id, withId);
    if (!pair) notFound();
    const { base, current } = pair;
    /* Sales Final and Design Final, not the quotation numbers (owner, 14 Nov 2026); the numbers when both are one stage. */
    left = base.stage !== current.stage ? STAGE_LABELS[base.stage] : base.number;
    right = base.stage !== current.stage ? STAGE_LABELS[current.stage] : current.number;
    title = `${current.clientName} — ${STAGE_LABELS[base.stage]} vs ${STAGE_LABELS[current.stage]}`;
    wasLines = base.lines;
    nowLines = current.lines;
    was = totalsFor(base);
    now = totalsFor(current);
    wasBps = base.discountBps;
    nowBps = current.discountBps;
  }


  /* The same opening pages and styling as the quotation PDF (owner, 13 Oct
     2026): the studio's brand pages, or the drawn cover, then this page's
     own content, Original against Revised. */
  const current = await getQuote(id);
  const ctx = current ? await quoteDocContext(current) : null;
  const head = current ? docHead(current, ctx?.branding?.city ?? null) : null;

  /* Every line of both sides, room by room, with its work code, details,
     note and size before → after (owner's team, 15 Oct 2026). A frozen side
     without details shows the quotation's own for the same room and
     product, so nothing that is known prints blank. */
  const known = current?.lines ?? [];
  const rooms = finalRooms(withKnownDetails(wasLines, known), withKnownDetails(nowLines, known), roomsOfLines(nowLines));
  const counts = finalCounts(rooms);
  /* The design final's make-up (owner, 12 Dec 2026): discounted figures, as the page's own totals. */
  const mix = designMix(rooms, (row, side) => (side === 'was' ? discOf(row.wasPaise, row.codeWas ?? row.code, wasBps) : discOf(row.nowPaise, row.code, nowBps)));
  const sentences = rooms.flatMap((r) => r.rows.map((row) => changeSentence(r.room, row)).filter((t): t is string => t !== null));
  const studioName = ctx?.studio?.tradeName || ctx?.branding?.legalName || '';

  return (
    <>
      <PrintButton
        filename={current ? quoteFileName(current.clientName, studioName, `${current.number} ${left} vs ${right}`, todayDmy(), true) : `${title} ${left} vs ${right} ${todayDmy()}`}
      />
      <DocFrame accentHex={ctx?.studio?.accentHex ?? null}>
        {head ? <DocOpening studio={ctx?.studio ?? null} brandPages={ctx?.brandPages ?? []} head={head} final /> : null}

        <section className="qd-sheet qd-quote" aria-label="Original vs Revised">
          {head ? (
            <div className="qd-head">
              <div>
                <p className="qd-field">
                  <b>Client Name:</b> <span>{head.clientName}</span>
                </p>
                <p className="qd-field">
                  <b>Client Mobile:</b> <span>{head.clientPhone ?? ''}</span>
                </p>
                <p className="qd-field">
                  <b>Configuration:</b> <span>{head.config ?? ''}</span>
                </p>
              </div>
              <div>
                <p className="qd-field">
                  <b>Quotation No:</b> <span>{head.number}</span>
                </p>
                <p className="qd-field">
                  <b>Compared:</b> <span>{title}</span>
                </p>
                <p className="qd-field">
                  <b>Location:</b> <span>{head.location ?? ''}</span>
                </p>
              </div>
            </div>
          ) : null}

          <p className="qd-note">
            {counts.added + counts.changed + counts.removed === 0
              ? 'No line has changed.'
              : `${counts.added} new, ${counts.changed} changed, ${counts.removed} removed · total ${deltaText(now.totalPaise - was.totalPaise)}.`}
          </p>

          {sentences.length > 0 ? (
            <div className="qd-keep">
              <p className="qd-bandline">What changed</p>
              <ul className="qd-changes">
                {sentences.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {rooms.map((r) => (
            <table key={r.room} className="qd-tbl qd-room qd-final">
              <colgroup>
                <col style={{ width: '4%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '6%' }} />
                <col style={{ width: '19%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '9.4%' }} />
                <col style={{ width: '9.4%' }} />
                <col style={{ width: '9.4%' }} />
                <col style={{ width: '9.4%' }} />
                <col style={{ width: '9.4%' }} />
              </colgroup>
              <thead>
                <tr className="qd-band">
                  <th colSpan={10}>{r.room}</th>
                </tr>
                {/* Original and discounted for each side, as in the builder (owner, 24 Nov 2026); the discounted figures in green like the quotation PDF (owner, 24 Nov 2026: "the discounted price should be in green"). */}
                <tr className="qd-cols">
                  <th rowSpan={2}>S.No.</th>
                  <th rowSpan={2}>Product</th>
                  <th rowSpan={2}>Work Code</th>
                  <th rowSpan={2}>Details</th>
                  <th rowSpan={2}>Size / Units</th>
                  <th colSpan={2} style={{ textAlign: 'center' }}>{left} (₹)</th>
                  <th colSpan={2} style={{ textAlign: 'center' }}>{right} (₹)</th>
                  <th className="r" rowSpan={2}>Difference (₹)</th>
                </tr>
                <tr className="qd-cols">
                  <th className="r">Original</th>
                  <th className="r">Discounted</th>
                  <th className="r">Original</th>
                  <th className="r">Discounted</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((row) => (
                  <tr key={row.n} className={ROW_CLASS[row.kind]}>
                    <td>{row.n}</td>
                    <td className="qd-product">
                      {row.product}
                      {row.kind !== 'UNCHANGED' || row.decor ? <br /> : null}
                      {row.kind !== 'UNCHANGED' ? <span className={`qd-tag qd-tag-${row.kind.toLowerCase()}`}>{TAG[row.kind]}</span> : null}
                      {/* Decor element (owner, 12 Dec 2026): tagged by hand, beside New / Removed / Changed. */}
                      {row.decor ? <span className="qd-tag qd-tag-decor">Decor</span> : null}
                    </td>
                    <td>
                      {row.codeWas ? (
                        <>
                          <span className="qd-was">{row.codeWas}</span>
                          <span className="qd-arrow">→</span>
                          <span className="qd-now">{row.code}</span>
                        </>
                      ) : (
                        row.code
                      )}
                    </td>
                    <td className="qd-details">
                      {row.details}
                      {row.detailsWas !== null ? <span className="qd-detwas">{row.detailsWas || '(no details)'}</span> : null}
                      <LineNote text={row.note} />
                    </td>
                    <td>
                      {row.kind === 'CHANGED' && row.sizeChanged ? (
                        <>
                          <span className="qd-was qd-sz">{row.sizeWas || '—'}</span>
                          <span className="qd-now qd-sz">
                            <span className="qd-arrow">→</span>
                            {row.sizeNow || '—'}
                          </span>
                        </>
                      ) : (
                        row.sizeNow || row.sizeWas
                      )}
                    </td>
                    <td className="r">{row.kind === 'ADDED' ? '—' : n(row.wasPaise)}</td>
                    <td className="r qd-disc">{row.kind === 'ADDED' ? '—' : n(discOf(row.wasPaise, row.codeWas ?? row.code, wasBps))}</td>
                    <td className="r">{row.kind === 'REMOVED' ? '—' : n(row.nowPaise)}</td>
                    <td className="r qd-disc">{row.kind === 'REMOVED' ? '—' : n(discOf(row.nowPaise, row.code, nowBps))}</td>
                    <DiffCell paise={(row.kind === 'REMOVED' ? 0 : discOf(row.nowPaise, row.code, nowBps)) - (row.kind === 'ADDED' ? 0 : discOf(row.wasPaise, row.codeWas ?? row.code, wasBps))} />
                  </tr>
                ))}
                <tr className="qd-sub">
                  <td colSpan={5}>{r.room} (Sub-total)</td>
                  <td className="r">{n(r.wasPaise)}</td>
                  <td className="r qd-disc">{n(roomDisc(r.rows, 'was', wasBps))}</td>
                  <td className="r">{n(r.nowPaise)}</td>
                  <td className="r qd-disc">{n(roomDisc(r.rows, 'now', nowBps))}</td>
                  <td className="r">{diff(roomDisc(r.rows, 'now', nowBps) - roomDisc(r.rows, 'was', wasBps))}</td>
                </tr>
              </tbody>
            </table>
          ))}

          {/* The closing summary of the revised side, then the terms, as the
              old app's Final PDF ended (`PrintFinal`: QuoteSummary of the
              final lines, then Terms; 22 Oct 2026). Priced on this
              quotation's own terms. */}
          {current && ctx ? (
            <DocSummary
              rooms={docRooms(nowLines, roomsOfLines(nowLines), current.discountBps)}
              studio={ctx.studio}
              totals={computeTotals(
                nowLines.map((l) => ({ ...l, ratePaise: 0, amountPaise: l.amountPaise })),
                termsOf(current),
              )}
              feeBps={current.feeBps}
              discountBps={current.discountBps}
              gstBps={current.gstBps}
              onSpotLabel={current.onSpotLabel}
              schedule={ctx.schedule}
              salesTotalPaise={ctx.salesTotalPaise}
              spec={ctx.spec}
              beside={<DesignMixPie mix={mix} />}
              compare={{
                initialLabel: left,
                initialPaise: was.totalPaise,
                initialPricePaise: was.workPaise + was.feePaise + was.gstPaise,
                finalLabel: right,
                finalPaise: now.totalPaise,
                finalPricePaise: now.workPaise + now.feePaise + now.gstPaise,
              }}
            />
          ) : null}

          {ctx?.studio ? (
            <footer className="qd-foot">
              <p>
                {ctx.studio.name}
                {ctx.studio.gstin ? ` · GSTIN ${ctx.studio.gstin}` : ''}
              </p>
              {ctx.showMark ? <p className="qd-mark">{ctx.markText}</p> : null}
            </footer>
          ) : null}
        </section>
        {ctx?.terms?.trim() ? <TermsSheet studio={ctx.studio} terms={ctx.terms} /> : null}
      </DocFrame>
    </>
  );
}
