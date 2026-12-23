/**
 * The electrical bill (owner, 22 Nov 2026): "like our quotation builder but
 * very easy". The designer picks items from the electrical rate list (unit,
 * description and rate set by the owner or the design head), sets the
 * quantity and a note; nothing is priced in the browser. Sent to the client,
 * who approves it in the app; then its total is spread over the payment
 * stages not yet paid, by their percentages ("Spread over unpaid stages"),
 * and joins the project value. Pure; tested in tests/electrical-bill.test.ts.
 */

import { splitAcross } from '@/lib/money';

export const ELECTRICAL = 'ELECTRICAL';
export const ELECTRICAL_TITLE = 'Electrical bill';
export const LINES_MAX = 150;
export const NOTE_MAX = 200;
/** Quantities are in thousandths, as on every quote line. */
export const QTY_SCALE = 1000;
export const UNIT_WORDS = ['point', 'board', 'rft', 'metre', 'nos', 'set', 'box', 'coil', 'lot'] as const;

export interface ElectricalItem {
  id: string;
  name: string;
  unit: string;
  details: string | null;
  ratePaise: number;
}

/** Each line sits in a room, as on the quotation (owner, 22 Nov 2026: "items segregated according to rooms"). */
export const WHOLE_HOME = 'Whole home';
export const ROOM_MAX = 60;

export interface ElectricalLine {
  room: string;
  itemId: string;
  product: string;
  unitLabel: string;
  details: string | null;
  note: string | null;
  qtyMilli: number;
  ratePaise: number;
  amountPaise: number;
}

/** "2.5" → 2500 (thousandths); null when not a positive quantity under 100 000. */
export function parseQty(raw: unknown): number | null {
  const s = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return null;
  const q = Math.round(Number(s) * QTY_SCALE);
  return q > 0 && q <= 100_000 * QTY_SCALE ? q : null;
}

/** A line's amount: rate × quantity, in whole rupees (as quote lines are). */
export const electricalAmount = (ratePaise: number, qtyMilli: number): number => Math.round((ratePaise * qtyMilli) / QTY_SCALE / 100) * 100;

/** The bill's lines, priced from the rate list. Every line needs an item from the list and a quantity. */
export function checkElectricalLines(raw: unknown, items: ReadonlyMap<string, ElectricalItem>): { ok: true; lines: ElectricalLine[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: 'Add at least one item from the electrical rate list.' };
  if (raw.length > LINES_MAX) return { ok: false, error: `Up to ${LINES_MAX} lines on one electrical bill.` };
  const lines: ElectricalLine[] = [];
  for (const [i, r] of raw.entries()) {
    const o = r && typeof r === 'object' ? (r as Record<string, unknown>) : {};
    const item = typeof o.itemId === 'string' ? items.get(o.itemId) : undefined;
    if (!item) return { ok: false, error: `Line ${i + 1}: pick an item from the electrical rate list.` };
    const qtyMilli = parseQty(o.qty);
    if (qtyMilli === null) return { ok: false, error: `Line ${i + 1} (${item.name}): write how many ${item.unit}s, like 12.` };
    const note = typeof o.note === 'string' ? o.note.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX) || null : null;
    const room = typeof o.room === 'string' ? o.room.replace(/\s+/g, ' ').trim().slice(0, ROOM_MAX) || WHOLE_HOME : WHOLE_HOME;
    lines.push({ room, itemId: item.id, product: item.name, unitLabel: item.unit, details: item.details, note, qtyMilli, ratePaise: item.ratePaise, amountPaise: electricalAmount(item.ratePaise, qtyMilli) });
  }
  return { ok: true, lines };
}

/**
 * A direct final amount (owner, 19 Dec 2026: "a direct final amount section if the quotation was made
 * earlier"): for a project whose electrical quotation was agreed before the bill maker, outside the
 * rate list. Staff type a short description, the earlier quotation's reference if any, and the amount
 * before GST; the bill is that one line, no discount, GST at the project's rate, and goes to the client
 * to approve like any other. Marked by its unit, so the bill reads "1 lump sum" everywhere it shows.
 */
export const DIRECT_UNIT = 'lump sum';
export const DIRECT_TEXT_MAX = 120;
export const DIRECT_REF_MAX = 60;
export const DIRECT_DEFAULT_TEXT = 'Electrical work as per earlier quotation';
export const DIRECT_REF_PREFIX = 'Earlier quotation ref: ';
/** Up to ₹1 crore, whole rupees. */
export const DIRECT_MAX_PAISE = 1_00_00_000 * 100;

/** "1,25,000" → 1 25 000 rupees in paise; null when not a whole-rupee amount above zero. */
export function parseRupees(raw: unknown): number | null {
  const s = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.replace(/[₹,\s]/g, '').replace(/\.0{1,2}$/, '') : '';
  if (!/^\d+$/.test(s)) return null;
  const p = Number(s) * 100;
  return p > 0 && p <= DIRECT_MAX_PAISE ? p : null;
}

export function checkDirectAmount(raw: unknown): { ok: true; line: Omit<ElectricalLine, 'itemId'> & { itemId: null } } | { ok: false; error: string } {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const text = typeof o.description === 'string' ? o.description.replace(/\s+/g, ' ').trim().slice(0, DIRECT_TEXT_MAX) : '';
  if (text.length < 3) return { ok: false, error: 'Write what the amount is for, like "Electrical work as per earlier quotation".' };
  const ref = typeof o.reference === 'string' ? o.reference.replace(/\s+/g, ' ').trim().slice(0, DIRECT_REF_MAX) : '';
  const amountPaise = parseRupees(o.amount);
  if (amountPaise === null) return { ok: false, error: 'Write the final amount before GST in whole rupees, like 1,25,000.' };
  return {
    ok: true,
    line: { room: WHOLE_HOME, itemId: null, product: text, unitLabel: DIRECT_UNIT, details: null, note: ref ? DIRECT_REF_PREFIX + ref : null, qtyMilli: QTY_SCALE, ratePaise: amountPaise, amountPaise },
  };
}

/** A bill made from a direct final amount: its one line carries the direct unit. */
export const isDirectBill = (lines: readonly { unitLabel: string | null }[]): boolean => lines.length === 1 && lines[0]!.unitLabel === DIRECT_UNIT;

/** The earlier quotation's reference back from a direct line's note. */
export const directRef = (note: string | null): string => (note?.startsWith(DIRECT_REF_PREFIX) ? note.slice(DIRECT_REF_PREFIX.length) : (note ?? ''));

/**
 * The discount on an electrical bill (owner, 22 Nov 2026: Hauspire's bills
 * take 15% off; "default 15, option to remove or change"): 15% unless the
 * designer changes it, 0 to 50%.
 */
export const DEFAULT_DISCOUNT_BPS = 1500;
export const MAX_DISCOUNT_BPS = 5000;
export function parseDiscount(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_DISCOUNT_BPS;
  const s = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.replace('%', '').trim() : '';
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const bps = Math.round(Number(s) * 100);
  return bps <= MAX_DISCOUNT_BPS ? bps : null;
}

/** Work, the discount (whole rupees), GST on what is left (the project's rate), and the total. */
export function electricalTotals(
  lines: readonly Pick<ElectricalLine, 'amountPaise'>[],
  gstBps: number,
  discountBps = 0,
): { workPaise: number; discountPaise: number; gstPaise: number; totalPaise: number } {
  const workPaise = lines.reduce((a, l) => a + l.amountPaise, 0);
  const discountPaise = Math.round((workPaise * Math.max(0, discountBps)) / 10_000 / 100) * 100;
  const gstPaise = Math.round(((workPaise - discountPaise) * Math.max(0, gstBps)) / 10_000);
  return { workPaise, discountPaise, gstPaise, totalPaise: workPaise - discountPaise + gstPaise };
}

/**
 * Where an approved bill's total lands: over the stages not yet paid, by their
 * percentages (a stage with no percentage, the booking, takes none). With no
 * unpaid percentage stage left, it all lands on the last stage. Whole rupees
 * when the total is whole rupees; the parts add up exactly.
 */
export function spreadOverUnpaid(totalPaise: number, stages: readonly { pct: number | null }[], paidStageIndexes: ReadonlySet<number>): { stageIndex: number; deltaPaise: number }[] {
  if (totalPaise <= 0 || stages.length === 0) return [];
  const open = stages.map((s, i) => ({ i, pct: s.pct ?? 0 })).filter((s) => s.pct > 0 && !paidStageIndexes.has(s.i));
  if (open.length === 0) return [{ stageIndex: stages.length - 1, deltaPaise: totalPaise }];
  const parts =
    totalPaise % 100 === 0
      ? splitAcross(totalPaise / 100, open.map((s) => s.pct)).map((r) => r * 100)
      : splitAcross(totalPaise, open.map((s) => s.pct));
  return open.map((s, k) => ({ stageIndex: s.i, deltaPaise: parts[k]! })).filter((x) => x.deltaPaise !== 0);
}

/**
 * When an electrical bill can be made, changed and sent (owner, 22 Nov 2026: "they can change electrical bill
 * whenever needed after the project is created"): in every phase, design included — not only after sign-off
 * like extra work. Only a closed-out project, whose final payment is fixed, refuses it.
 */
export function electricalOpen(closedOut: boolean): { ok: true } | { ok: false; error: string } {
  return closedOut ? { ok: false, error: 'This project is closed out: its final payment is fixed, so the electrical bill cannot change.' } : { ok: true };
}

/** Lines grouped by room, rooms in the order they first appear; each with its sub-total. */
export function byRoom<T extends { room: string; amountPaise: number }>(lines: readonly T[]): { room: string; lines: T[]; subPaise: number }[] {
  const groups = new Map<string, { room: string; lines: T[]; subPaise: number }>();
  for (const l of lines) {
    const g = groups.get(l.room) ?? { room: l.room, lines: [], subPaise: 0 };
    g.lines.push(l);
    g.subPaise += l.amountPaise;
    groups.set(l.room, g);
  }
  return [...groups.values()];
}

/** "12 points", "2.5 metres". */
export function qtyWords(qtyMilli: number, unit: string): string {
  const q = (qtyMilli / QTY_SCALE).toFixed(3).replace(/\.?0+$/, '');
  return `${q} ${unit}${q === '1' || /s$/.test(unit) || ['nos', 'rft', 'sqft', 'kg'].includes(unit) ? '' : 's'}`;
}
