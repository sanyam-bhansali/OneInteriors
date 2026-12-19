/**
 * Past projects (owner, 19 Dec 2026): the studio's old projects, brought in
 * from the accounts sheet so every payment gets its own tax invoice. Pure;
 * tests/studio-past-rules.test.ts pins it. Reads and writes are in store.ts.
 *
 * The owner's rules:
 * - A project's value is what was actually received, not the quotation.
 * - Up to and including Rs 1,00,000 received: Design Only, invoiced as design
 *   service charges. Above: Manufacturing, invoiced as the final quotation's
 *   modular lines (non-modular items are not on those quotations).
 * - 18% GST is inside every amount received: taxable value = amount / 1.18,
 *   split CGST 9% and SGST 9%.
 * - One invoice per payment, in the portal's own series (HPLR/26-27/0001:
 *   the studio's prefix and R, apart from the live invoices' HPL series),
 *   dated the day it is actually made, with the day the payment was received
 *   printed on it (owner, 19 Dec 2026: nothing back-dated, for audits). A
 *   payment is numbered only once its day is typed in; from then its day and
 *   amount stay.
 * - A Manufacturing payment's invoice carries every quotation line, each by
 *   that payment's share; the last payment takes what is left of each line,
 *   so a client's invoices add up to their quotation exactly.
 */

export type PastKind = 'DESIGN_ONLY' | 'MANUFACTURING';

/** Rs 1,00,000 in paise: received up to and including it is Design Only (owner, 19 Dec 2026). */
export const DESIGN_ONLY_MAX_PAISE = 1_00_000_00;

/** The GST inside a past payment: 18%. */
export const PAST_GST_BPS = 1800;

/** The portal's invoice prefix: the studio's own and R ("HPL" → "HPLR"), so its numbers never meet the live ones. */
export const pastPrefix = (studioPrefix: string): string => `${studioPrefix}R`;

/** What a Design Only invoice's one line says. */
export const DESIGN_ONLY_LINE = 'Interior design services (service charges)';

export const kindOf = (receivedPaise: number): PastKind => (receivedPaise <= DESIGN_ONLY_MAX_PAISE ? 'DESIGN_ONLY' : 'MANUFACTURING');

export const KIND_LABEL: Record<PastKind, string> = { DESIGN_ONLY: 'Design Only', MANUFACTURING: 'Manufacturing' };

/** One client per name in a studio: lowercased, spaces collapsed. */
export function clientKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The client's name as shown: spaces collapsed, at most 120 characters. */
export function cleanName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 120);
}

// ── GST inside an amount ─────────────────────────────────────

export interface InsideGst {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  gstPaise: number;
}

/** Taxable value and GST inside an amount that already includes 18%: taxable = amount / 1.18, to the paisa. */
export function gstInside(amountPaise: number): InsideGst {
  const amount = Math.round(amountPaise);
  const taxable = Math.round((amount * 10_000) / (10_000 + PAST_GST_BPS));
  return splitGst(taxable, amount - taxable);
}

function splitGst(taxablePaise: number, gstPaise: number): InsideGst {
  const cgst = Math.floor(gstPaise / 2);
  return { taxablePaise, cgstPaise: cgst, sgstPaise: gstPaise - cgst, gstPaise };
}

// ── The quotation's lines ────────────────────────────────────

export interface QuoteLine {
  room: string;
  item: string;
  unit: string;
  qty: number;
  ratePaise: number;
  /** Before GST. */
  amountPaise: number;
}

/** The stored lines (`StudioPastProject.quoteLines`); anything malformed is dropped. */
export function readQuoteLines(raw: unknown): QuoteLine[] {
  if (!Array.isArray(raw)) return [];
  const out: QuoteLine[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const amount = Number(o.amountPaise);
    if (typeof o.item !== 'string' || !o.item.trim() || !Number.isSafeInteger(amount) || amount < 0) continue;
    out.push({
      room: typeof o.room === 'string' ? o.room : '',
      item: o.item,
      unit: typeof o.unit === 'string' ? o.unit : '',
      qty: Number.isFinite(Number(o.qty)) ? Number(o.qty) : 0,
      ratePaise: Number.isSafeInteger(Number(o.ratePaise)) ? Number(o.ratePaise) : 0,
      amountPaise: amount,
    });
  }
  return out;
}

/**
 * Split a whole number of paise across weights, to the paisa, summing exactly
 * (largest remainder; ties to the earlier line).
 */
export function shareOut(totalPaise: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (weights.length === 0) return [];
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? totalPaise : 0));
  const exact = weights.map((w) => (Math.max(0, w) * totalPaise) / sum);
  const out = exact.map((x) => Math.floor(x));
  let left = totalPaise - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && k < order.length; k++, left--) out[order[k]!.i]! += 1;
  return out;
}

// ── One payment's invoice ────────────────────────────────────

export interface PastProjectFacts {
  receivedPaise: number;
  quoteLines: readonly QuoteLine[];
  /** The quotation's total with GST; null when no quotation is matched. */
  quoteTotalPaise: number | null;
  quoteTaxablePaise: number | null;
}

export interface PastPaymentFacts {
  position: number;
  amountPaise: number;
}

export interface PastInvoiceLine {
  description: string;
  /** "Kitchen · 59.23 sq ft"; null for design services. */
  detail: string | null;
  amountPaise: number;
}

export type PastInvoiceBody =
  | { ok: true; kind: PastKind; lines: PastInvoiceLine[]; gst: InsideGst; totalPaise: number }
  | { ok: false; error: string };

/** Why a Manufacturing project cannot be invoiced yet, or null when it can. */
export function manufacturingProblem(p: PastProjectFacts): string | null {
  if (p.quoteLines.length === 0 || p.quoteTotalPaise === null) return 'No final quotation is matched to this client yet. Upload the quotations PDF.';
  if (p.quoteTotalPaise !== p.receivedPaise) return 'The quotation total and the amount received are not the same. Check the sheet or the quotation.';
  const lines = p.quoteLines.reduce((a, l) => a + l.amountPaise, 0);
  if (lines <= 0) return 'The quotation has no line amounts.';
  return null;
}

const qtyText = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(2));

/** "Kitchen · 59.23 sq ft"; on one of several payments, "Kitchen · part of 59.23 sq ft on the quotation", so it never reads as the whole quantity. */
function lineDetail(l: QuoteLine, whole: boolean): string | null {
  const unit = l.unit.replace(/\s*\(.*\)\s*$/, '').trim();
  const qty = l.qty > 0 ? `${qtyText(l.qty)}${unit ? ` ${unit}` : ''}` : '';
  const said = qty && !whole ? `part of ${qty} on the quotation` : qty;
  return [l.room.trim(), said].filter(Boolean).join(' · ') || null;
}

/**
 * One payment's invoice body. Design Only: one line of design service
 * charges. Manufacturing: every quotation line by this payment's share of the
 * quotation's taxable value; the last payment takes each line's remainder.
 */
export function invoiceBody(project: PastProjectFacts, payments: readonly PastPaymentFacts[], position: number): PastInvoiceBody {
  const ordered = [...payments].sort((a, b) => a.position - b.position);
  const me = ordered.find((p) => p.position === position);
  if (!me) return { ok: false, error: 'There is no such payment.' };
  if (me.amountPaise <= 0) return { ok: false, error: 'This payment has no amount.' };
  const kind = kindOf(project.receivedPaise);
  if (kind === 'DESIGN_ONLY') {
    const gst = gstInside(me.amountPaise);
    return { ok: true, kind, lines: [{ description: DESIGN_ONLY_LINE, detail: null, amountPaise: gst.taxablePaise }], gst, totalPaise: me.amountPaise };
  }
  const problem = manufacturingProblem(project);
  if (problem) return { ok: false, error: problem };
  const weights = project.quoteLines.map((l) => l.amountPaise);
  const linesTotal = weights.reduce((a, b) => a + b, 0);
  /* The quotation's lines are its taxable value; when the PDF rounds them a paisa off, the taxable value printed wins. */
  const quoteTaxable = project.quoteTaxablePaise ?? linesTotal;
  const target = linesTotal === quoteTaxable ? weights : shareOut(quoteTaxable, weights);
  const last = ordered[ordered.length - 1]!;
  const sharesOf = (p: PastPaymentFacts) => shareOut(gstInside(p.amountPaise).taxablePaise, target);
  let amounts: number[];
  if (me.position === last.position && ordered.length > 1) {
    const before = ordered.slice(0, -1).map(sharesOf);
    amounts = target.map((t, i) => t - before.reduce((a, s) => a + s[i]!, 0));
  } else if (ordered.length === 1) {
    amounts = target;
  } else {
    amounts = sharesOf(me);
  }
  const taxable = amounts.reduce((a, b) => a + b, 0);
  const gst = splitGst(taxable, me.amountPaise - taxable);
  const lines = project.quoteLines.map((l, i) => ({ description: l.item, detail: lineDetail(l, ordered.length === 1), amountPaise: amounts[i]! })).filter((l) => l.amountPaise !== 0);
  return { ok: true, kind, lines, gst, totalPaise: me.amountPaise };
}

// ── The day a payment came in ────────────────────────────────

/** "2025-03-14", a real calendar day, not after today (India's calendar) and not before 2015. */
export function checkPaidOn(raw: unknown, todayIst: string): { ok: true; day: string | null } | { ok: false; error: string } {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v) return { ok: true, day: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return { ok: false, error: 'Type the day as a date, like 14 Mar 2025.' };
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return { ok: false, error: 'That day does not exist.' };
  if (v > todayIst) return { ok: false, error: 'That day has not come yet.' };
  if (Number(m[1]) < 2015) return { ok: false, error: 'That day is too far back.' };
  return { ok: true, day: v };
}

/**
 * The order invoices are numbered in: by the day received, then the client,
 * then the payment's place. Numbers continue the current financial year's
 * portal series after whatever it already has (live invoices are apart).
 */
export function numberingOrder<T extends { paidOn: string; clientKey: string; position: number }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.clientKey.localeCompare(b.clientKey) || a.position - b.position);
}

// ── The Accounts tab: every payment, with its GST ─────────────

/** The Indian financial year a received day falls in, as printed: "2025-02-20" → "2024-25". */
export function fyLabel(day: string): string {
  const y = Number(day.slice(0, 4));
  const start = Number(day.slice(5, 7)) >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export interface LedgerRow {
  projectId: string;
  clientName: string;
  kind: PastKind;
  position: number;
  of: number;
  amountPaise: number;
  paidOn: string | null;
  /** "2024-25" from the day received; null until the day is typed. */
  fy: string | null;
  /** The invoice's own figures when it can be made; else the amount ÷ 1.18 (and `problem` says why). */
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  invoiceNumber: string | null;
  /** The day the invoice was made, "YYYY-MM-DD". */
  issuedOn: string | null;
  problem: string | null;
}

export interface LedgerTotal {
  /** "2024-25", or null for payments without a day yet. */
  fy: string | null;
  payments: number;
  invoiced: number;
  amountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
}

/** Every payment of every project, oldest day first (payments without a day last), each with the GST its invoice shows. */
export function ledgerRows(
  projects: readonly (PastProjectFacts & {
    id: string;
    clientName: string;
    payments: readonly (PastPaymentFacts & { paidOn: string | null; invoiceNumber: string | null; issuedOn: string | null })[];
  })[],
): LedgerRow[] {
  const rows: LedgerRow[] = [];
  for (const p of projects) {
    const kind = kindOf(p.receivedPaise);
    for (const pay of p.payments) {
      const body = invoiceBody(p, p.payments, pay.position);
      const gst = body.ok ? body.gst : gstInside(pay.amountPaise);
      rows.push({
        projectId: p.id,
        clientName: p.clientName,
        kind,
        position: pay.position,
        of: p.payments.length,
        amountPaise: pay.amountPaise,
        paidOn: pay.paidOn,
        fy: pay.paidOn ? fyLabel(pay.paidOn) : null,
        taxablePaise: gst.taxablePaise,
        cgstPaise: gst.cgstPaise,
        sgstPaise: gst.sgstPaise,
        invoiceNumber: pay.invoiceNumber,
        issuedOn: pay.issuedOn,
        problem: body.ok ? null : body.error,
      });
    }
  }
  return rows.sort(
    (a, b) =>
      (a.paidOn === null ? 1 : 0) - (b.paidOn === null ? 1 : 0) ||
      (a.paidOn ?? '').localeCompare(b.paidOn ?? '') ||
      a.clientName.localeCompare(b.clientName) ||
      a.position - b.position,
  );
}

/** The totals by financial year received (oldest first; payments without a day last). */
export function ledgerTotals(rows: readonly LedgerRow[]): LedgerTotal[] {
  const by = new Map<string | null, LedgerTotal>();
  for (const r of rows) {
    const t = by.get(r.fy) ?? { fy: r.fy, payments: 0, invoiced: 0, amountPaise: 0, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0 };
    t.payments++;
    if (r.invoiceNumber) t.invoiced++;
    t.amountPaise += r.amountPaise;
    t.taxablePaise += r.taxablePaise;
    t.cgstPaise += r.cgstPaise;
    t.sgstPaise += r.sgstPaise;
    by.set(r.fy, t);
  }
  return [...by.values()].sort((a, b) => (a.fy === null ? 1 : 0) - (b.fy === null ? 1 : 0) || (a.fy ?? '').localeCompare(b.fy ?? ''));
}

const rupees = (p: number) => (p / 100).toFixed(2);
const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The ledger as a CSV for the CA (Excel opens it as is). */
export function ledgerCsv(rows: readonly LedgerRow[]): string {
  const head = ['Received on', 'Financial year', 'Client', 'Kind', 'Payment', 'Amount received', 'Taxable value', 'CGST 9%', 'SGST 9%', 'Invoice no.', 'Invoice date'];
  const lines = rows.map((r) =>
    [
      r.paidOn ?? '',
      r.fy ?? '',
      r.clientName,
      KIND_LABEL[r.kind],
      `${r.position} of ${r.of}`,
      rupees(r.amountPaise),
      rupees(r.taxablePaise),
      rupees(r.cgstPaise),
      rupees(r.sgstPaise),
      r.invoiceNumber ?? '',
      r.issuedOn ?? '',
    ]
      .map(cell)
      .join(','),
  );
  return [head.join(','), ...lines].join('\r\n') + '\r\n';
}

// ── The accounts sheet ───────────────────────────────────────

export interface SheetPayment {
  /** The client as written on their first row. */
  name: string;
  amountPaise: number;
}

export interface SheetClient {
  key: string;
  name: string;
  /** In the sheet's order. */
  paymentsPaise: number[];
  receivedPaise: number;
}

export interface SheetSummary {
  clients: SheetClient[];
  payments: number;
  receivedPaise: number;
  designOnly: number;
  manufacturing: number;
}

/** "25,000", "25000.50", 25000 → paise; null when it is not an amount above zero. */
export function amountPaiseOf(raw: unknown): number | null {
  const v = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[₹,\s]|INR|Rs\.?/gi, ''));
  if (!Number.isFinite(v) || v <= 0 || v > 10_00_00_000) return null;
  return Math.round(v * 100);
}

/**
 * The sheet's rows (a header row, then a client and an amount on each) into
 * clients, each with their payments in the sheet's order. The client column
 * is headed From, Client or Name; the amount column, Amount or Received.
 */
export function readSheetRows(rows: readonly (readonly unknown[])[]): { ok: true; summary: SheetSummary; skipped: number[] } | { ok: false; error: string } {
  const header = (rows[0] ?? []).map((c) => String(c ?? '').trim().toLowerCase());
  const nameCol = header.findIndex((h) => ['from', 'client', 'client name', 'name'].includes(h));
  const amountCol = header.findIndex((h) => ['amount', 'received', 'amount received', 'total received'].includes(h));
  if (nameCol < 0 || amountCol < 0) return { ok: false, error: 'The first row needs a client column (From, Client or Name) and an Amount column.' };
  const byKey = new Map<string, SheetClient>();
  const skipped: number[] = [];
  rows.slice(1).forEach((row, i) => {
    const name = cleanName(String(row[nameCol] ?? ''));
    const amount = amountPaiseOf(row[amountCol]);
    if (!name && amount === null) return;
    if (!name || amount === null) {
      skipped.push(i + 2);
      return;
    }
    const key = clientKey(name);
    const c = byKey.get(key) ?? { key, name, paymentsPaise: [], receivedPaise: 0 };
    c.paymentsPaise.push(amount);
    c.receivedPaise += amount;
    byKey.set(key, c);
  });
  const clients = [...byKey.values()];
  if (clients.length === 0) return { ok: false, error: 'The sheet has no payments in it.' };
  return {
    ok: true,
    skipped,
    summary: {
      clients,
      payments: clients.reduce((a, c) => a + c.paymentsPaise.length, 0),
      receivedPaise: clients.reduce((a, c) => a + c.receivedPaise, 0),
      designOnly: clients.filter((c) => kindOf(c.receivedPaise) === 'DESIGN_ONLY').length,
      manufacturing: clients.filter((c) => kindOf(c.receivedPaise) === 'MANUFACTURING').length,
    },
  };
}
