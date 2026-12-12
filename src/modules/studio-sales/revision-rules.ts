/**
 * Quotation revisions and the sales final (Studio OS Phase 1,
 * docs/studio-os/PHASE-1-SALES.md §3). Pure, and tested
 * (tests/studio-sales-revisions.test.ts).
 *
 * - Each time a quotation is SENT, a frozen, numbered revision is kept:
 *   R1, R2, R3… Drafts in between are not revisions. Sending the same thing
 *   twice does not make a new number.
 * - Any two revisions can be compared (studio-quote/revision.ts, the same
 *   comparison as "what changed since we sent it").
 * - One revision is marked the sales final. Marking a later one moves the
 *   mark, and the lead's timeline says so. Once the booking is recorded the
 *   mark stays where it is.
 */

import type { ComparableLine } from '@/modules/studio-quote/revision';

/** A line as it was sent. Paise as plain numbers: Json cannot hold a BigInt. */
export interface RevisionLine {
  room: string;
  product: string;
  code: 'MODULAR' | 'ONSITE';
  unit: 'AREA' | 'SQFT' | 'RFT' | 'UNIT';
  details: string | null;
  widthMm: number | null;
  heightMm: number | null;
  qtyMilli: number | null;
  ratePaise: number;
  amountPaise: number;
  /** The note for the client printed under the line (15 Oct 2026). Absent on revisions kept before notes existed. */
  note?: string | null;
  /** A decor element, tagged by hand (owner, 12 Dec 2026). Absent (= no) on revisions kept before the tag existed. */
  decor?: boolean;
}

/** The terms a revision was priced on. */
export interface RevisionTerms {
  feeBps: number;
  discountBps: number;
  onSpotPaise: number;
  onSpotLabel: string | null;
  bookingAdvancePaise: number;
  gstBps: number;
  phases: { label: string; pct: number }[] | null;
}

/** The total's parts, for the comparison table. */
export interface RevisionTotals {
  workPaise: number;
  feePaise: number;
  discountPaise: number;
  onSpotPaise: number;
  gstPaise: number;
  totalPaise: number;
}

export const revisionLabel = (n: number): string => `R${n}`;

/** The next number after the ones this quotation already has. */
export function nextRevisionNumber(existing: readonly number[]): number {
  return existing.reduce((max, n) => Math.max(max, n), 0) + 1;
}

/** One string for "what was sent", so sending the same thing twice is seen as the same. */
export function contentKey(lines: readonly RevisionLine[], terms: RevisionTerms): string {
  return JSON.stringify({
    /* The note prints on the client's PDF, so a changed note is a changed
       quotation; a line without one keys as before notes existed. */
    l: lines.map((l) => [l.room, l.product, l.code, l.unit, l.details ?? '', l.widthMm, l.heightMm, l.qtyMilli, l.ratePaise, l.amountPaise, ...(l.note ? [l.note] : []), ...(l.decor ? ['decor'] : [])]),
    t: [terms.feeBps, terms.discountBps, terms.onSpotPaise, terms.onSpotLabel ?? '', terms.bookingAdvancePaise, terms.gstBps, terms.phases ?? null],
  });
}

/** A send makes a new revision unless what is being sent is exactly the last one. */
export function needsNewRevision(last: { lines: readonly RevisionLine[]; terms: RevisionTerms } | null, current: { lines: readonly RevisionLine[]; terms: RevisionTerms }): boolean {
  return last === null || contentKey(last.lines, last.terms) !== contentKey(current.lines, current.terms);
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A stored revision's lines, read defensively: a row that does not parse is left out. */
export const SALES_NOTES_MIN = 10;
export const SALES_NOTES_MAX = 3000;

/**
 * Sales' notes for the design team, required to mark the sales final (the
 * design meeting, 24 Oct 2026; DESIGN-PROCESS-PLAN.md §4.2): what the client
 * wants, the budget, what was promised. Empty keeps the notes already there
 * (changing the payment stages of the same sales final).
 */
export function checkSalesNotes(raw: unknown, existing: string | null, min: number = SALES_NOTES_MIN): { ok: true; notes: string } | { ok: false; error: string } {
  const text = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n').trim() : '';
  const notes = text || (existing ?? '').trim();
  if (notes.length < Math.max(1, min)) return { ok: false, error: 'Write the notes for the design team: what the client wants, the budget, what was promised.' };
  if (notes.length > SALES_NOTES_MAX) return { ok: false, error: `Keep the notes under ${SALES_NOTES_MAX} characters.` };
  return { ok: true, notes };
}

/** The voice note's file extension from its recorded type; null for a type we do not keep. */
export function voiceExtOf(type: unknown): 'webm' | 'm4a' | 'ogg' | null {
  const t = typeof type === 'string' ? type.split(';')[0]!.trim().toLowerCase() : '';
  return t === 'audio/webm' ? 'webm' : t === 'audio/mp4' || t === 'audio/x-m4a' ? 'm4a' : t === 'audio/ogg' ? 'ogg' : null;
}

export function readRevisionLines(raw: unknown): RevisionLine[] {
  if (!Array.isArray(raw)) return [];
  const out: RevisionLine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.room !== 'string' || typeof r.product !== 'string') continue;
    const amount = num(r.amountPaise);
    if (amount === null) continue;
    out.push({
      room: r.room,
      product: r.product,
      code: r.code === 'ONSITE' ? 'ONSITE' : 'MODULAR',
      unit: r.unit === 'SQFT' || r.unit === 'RFT' || r.unit === 'UNIT' ? r.unit : 'AREA',
      details: typeof r.details === 'string' ? r.details : null,
      widthMm: num(r.widthMm),
      heightMm: num(r.heightMm),
      qtyMilli: num(r.qtyMilli),
      ratePaise: num(r.ratePaise) ?? 0,
      amountPaise: amount,
      ...(typeof r.note === 'string' && r.note.trim() ? { note: r.note } : {}),
      ...(r.decor === true ? { decor: true } : {}),
    });
  }
  return out;
}

export function readRevisionTerms(raw: unknown): RevisionTerms {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const phases = Array.isArray(r.phases)
    ? (r.phases as unknown[]).flatMap((p) => {
        const o = p && typeof p === 'object' ? (p as Record<string, unknown>) : null;
        return o && typeof o.label === 'string' && typeof o.pct === 'number' ? [{ label: o.label, pct: o.pct }] : [];
      })
    : null;
  return {
    feeBps: num(r.feeBps) ?? 0,
    discountBps: num(r.discountBps) ?? 0,
    onSpotPaise: num(r.onSpotPaise) ?? 0,
    onSpotLabel: typeof r.onSpotLabel === 'string' ? r.onSpotLabel : null,
    bookingAdvancePaise: num(r.bookingAdvancePaise) ?? 0,
    gstBps: num(r.gstBps) ?? 0,
    phases: phases && phases.length > 0 ? phases : null,
  };
}

export function readRevisionTotals(raw: unknown): RevisionTotals {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    workPaise: num(r.workPaise) ?? 0,
    feePaise: num(r.feePaise) ?? 0,
    discountPaise: num(r.discountPaise) ?? 0,
    onSpotPaise: num(r.onSpotPaise) ?? 0,
    gstPaise: num(r.gstPaise) ?? 0,
    totalPaise: num(r.totalPaise) ?? 0,
  };
}

/** For `compareToIssued`: the room, product and amount of each line. */
export const comparable = (lines: readonly RevisionLine[]): ComparableLine[] =>
  lines.map((l) => ({ room: l.room, product: l.product, amountPaise: l.amountPaise }));

// ── The sales final ────────────────────────────────────────────

export interface SalesFinalFacts {
  /** The revision exists on this quotation. */
  revisionFound: boolean;
  /** SALES or DESIGN; a Design Final is after booking, not a sales final. */
  quoteStage: 'SALES' | 'DESIGN';
  /** A One Interiors client signs their final quote in the app instead. */
  fromOneInteriors: boolean;
  /** The booking advance is recorded against this quotation (project not cancelled). */
  booked: boolean;
  /** The revision already carries the mark (re-marking only changes the schedule). */
  alreadyMarked: boolean;
}

export const SALES_FINAL_ERRORS = {
  notFound: 'That revision is not on this quotation. Send the quotation first; each send is a revision.',
  design: 'This is the Design Final. The sales final is marked on the quotation the client booked on.',
  booked: 'The booking is recorded on the current sales final, so it stays. Refund the booking first to change it.',
  oneInteriors: 'This client came through One Interiors: they read and sign this quotation in the app, so there is no sales final to mark.',
} as const;

/** Why this revision cannot be marked the sales final, or null when it can. */
export function salesFinalRefusal(f: SalesFinalFacts): string | null {
  if (!f.revisionFound) return SALES_FINAL_ERRORS.notFound;
  if (f.quoteStage === 'DESIGN') return SALES_FINAL_ERRORS.design;
  if (f.fromOneInteriors) return SALES_FINAL_ERRORS.oneInteriors;
  if (f.booked) return SALES_FINAL_ERRORS.booked;
  return null;
}

/** The timeline line for marking (or moving) the sales final. */
export function salesFinalSummary(quoteNumber: string, n: number, previous: number | null): string {
  if (previous === null || previous === n) return `Marked ${revisionLabel(n)} of quotation ${quoteNumber} as the sales final`;
  return `Sales final moved from ${revisionLabel(previous)} to ${revisionLabel(n)} of quotation ${quoteNumber}`;
}

/** Whether the quotation's lines today are still what was sent in this revision. */
export function sameLinesAs(revision: readonly RevisionLine[], current: readonly RevisionLine[]): boolean {
  return contentKey(revision, ZERO_TERMS) === contentKey(current, ZERO_TERMS);
}

const ZERO_TERMS: RevisionTerms = { feeBps: 0, discountBps: 0, onSpotPaise: 0, onSpotLabel: null, bookingAdvancePaise: 0, gstBps: 0, phases: null };

/**
 * Why this quotation cannot go to the client yet, or null (sales walkthrough,
 * 19 Nov 2026): a draft built from a lead with no rates on its lines totals
 * ₹0, was marked sent, and then could never be the sales final ("There is no
 * total to split yet").
 */
export function sendRefusal(m: { lineCount: number; totalPaise: number }): string | null {
  if (m.lineCount === 0) return 'There is nothing on this quotation to send. Add its lines first.';
  if (!(m.totalPaise > 0)) return 'This quotation totals ₹0. Put a rate on its lines before you send it.';
  return null;
}

/** The revision the sales-final picker starts on: the latest one sent (the highest number), or null. */
export function latestRevision(revisions: readonly { n: number }[]): number | null {
  return revisions.reduce<number | null>((best, r) => (best === null || r.n > best ? r.n : best), null);
}

