import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_DISCOUNT_BPS, DIRECT_REF_PREFIX, DIRECT_UNIT, WHOLE_HOME, byRoom, checkDirectAmount, checkElectricalLines, directRef, isDirectBill, parseRupees, electricalAmount, electricalOpen, electricalTotals, parseDiscount, parseQty, qtyWords, spreadOverUnpaid, type ElectricalItem } from '@/modules/project/electrical-rules';
import { ELECTRICAL_TERMS } from '@/modules/project/electrical-terms';
import { parseTerms } from '@/modules/studio-quote/document';

/* Owner, 22 Nov 2026: the electrical bill — picked from the admin's rate list, quantity and note by the designer, approved by the client, spread over the unpaid stages, in one PDF with the quotation. */
const ITEMS = new Map<string, ElectricalItem>([
  ['light', { id: 'light', name: 'Light point', unit: 'point', details: '1.5 sq mm FR wire, modular switch', ratePaise: 850_00 }],
  ['wire', { id: 'wire', name: 'Extra wiring', unit: 'metre', details: null, ratePaise: 45_50 }],
]);
const HAUSPIRE = [
  { pct: null }, // booking
  { pct: 5 },
  { pct: 10 },
  { pct: 40 },
  { pct: 40 },
  { pct: 5 },
];

describe('lines from the rate list', () => {
  it('priced from the list, never from the browser; quantity and note from the designer', () => {
    const r = checkElectricalLines([{ itemId: 'light', qty: '12', note: ' Living room,  ceiling ', ratePaise: 1 }, { itemId: 'wire', qty: '2.5' }], ITEMS);
    if (!r.ok) throw new Error(r.error);
    expect(r.lines[0]).toEqual({ room: WHOLE_HOME, itemId: 'light', product: 'Light point', unitLabel: 'point', details: '1.5 sq mm FR wire, modular switch', note: 'Living room, ceiling', qtyMilli: 12_000, ratePaise: 850_00, amountPaise: 10_200_00 });
    expect(r.lines[1]!.amountPaise).toBe(114_00); // 45.50 × 2.5 = 113.75 → ₹114
  });

  it('refuses an item not on the list, or no quantity', () => {
    expect(checkElectricalLines([{ itemId: 'nope', qty: '1' }], ITEMS)).toMatchObject({ ok: false });
    expect(checkElectricalLines([{ itemId: 'light', qty: '0' }], ITEMS)).toMatchObject({ ok: false });
    expect(checkElectricalLines([], ITEMS)).toMatchObject({ ok: false });
  });

  it('GST on the project’s rate, no discount', () => {
    expect(electricalTotals([{ amountPaise: 10_000_00 }], 1800)).toEqual({ workPaise: 10_000_00, discountPaise: 0, gstPaise: 1_800_00, totalPaise: 11_800_00 });
  });

  it('15% off by default, changeable or removable, before GST (owner, 22 Nov 2026)', () => {
    expect(parseDiscount('')).toBe(DEFAULT_DISCOUNT_BPS);
    expect(parseDiscount(undefined)).toBe(1500);
    expect(parseDiscount('0')).toBe(0);
    expect(parseDiscount('12.5%')).toBe(1250);
    expect(parseDiscount('60')).toBeNull();
    expect(parseDiscount('-5')).toBeNull();
    expect(parseDiscount('abc')).toBeNull();
    // ₹10,000 work, 15% off = ₹1,500, GST 18% on ₹8,500 = ₹1,530, total ₹10,030.
    expect(electricalTotals([{ amountPaise: 10_000_00 }], 1800, 1500)).toEqual({ workPaise: 10_000_00, discountPaise: 1_500_00, gstPaise: 1_530_00, totalPaise: 10_030_00 });
    // The discount is whole rupees.
    expect(electricalTotals([{ amountPaise: 333_00 }], 0, 1500).discountPaise).toBe(50_00);
  });

  it('quantities and words', () => {
    expect(parseQty('2.5')).toBe(2500);
    expect(parseQty('-1')).toBeNull();
    expect(electricalAmount(850_00, 1000)).toBe(850_00);
    expect(qtyWords(12_000, 'point')).toBe('12 points');
    expect(qtyWords(1_000, 'point')).toBe('1 point');
    expect(qtyWords(5_000, 'nos')).toBe('5 nos');
    expect(qtyWords(2_000, 'rft')).toBe('2 rft');
    expect(qtyWords(2_000, 'board')).toBe('2 boards');
  });
});

describe('spread over the stages not yet paid ("Spread over unpaid stages")', () => {
  it('booking, design advance and closure paid: the rest by 40 / 40 / 5', () => {
    const parts = spreadOverUnpaid(17_000_00, HAUSPIRE, new Set([0, 1, 2]));
    expect(parts.map((p) => p.stageIndex)).toEqual([3, 4, 5]);
    expect(parts.reduce((a, p) => a + p.deltaPaise, 0)).toBe(17_000_00);
    expect(parts.map((p) => p.deltaPaise)).toEqual([8_000_00, 8_000_00, 1_000_00]);
  });

  it('never on a paid stage, never on the fixed booking', () => {
    const parts = spreadOverUnpaid(10_000_00, HAUSPIRE, new Set([0]));
    expect(parts.some((p) => p.stageIndex === 0)).toBe(false);
    expect(parts.reduce((a, p) => a + p.deltaPaise, 0)).toBe(10_000_00);
  });

  it('everything paid: it all lands on the last stage', () => {
    expect(spreadOverUnpaid(5_000_00, HAUSPIRE, new Set([0, 1, 2, 3, 4, 5]))).toEqual([{ stageIndex: 5, deltaPaise: 5_000_00 }]);
  });

  it('paise totals still add up exactly', () => {
    const parts = spreadOverUnpaid(1_000_33, HAUSPIRE, new Set([0, 1, 2]));
    expect(parts.reduce((a, p) => a + p.deltaPaise, 0)).toBe(1_000_33);
  });
});

describe('wiring', () => {
  it('the client’s approval spreads an electrical bill; other extra work keeps its last-stage rule', () => {
    const co = readFileSync('src/modules/project/change-orders.ts', 'utf8');
    expect(co).toContain('if (approve && stages && o.kind === ELECTRICAL) {');
    expect(co).toContain('spreadOverUnpaid(totalPaise, stages, new Set(paid.map((r) => r.stageIndex)))');
    // Not in the Extra work tab, its counts, the extras to collect, or the extras summary.
    expect(co.match(/kind: \{ not: ELECTRICAL \}/g)?.length).toBe(4);
  });

  it('the project tab, the value and the one PDF', () => {
    const page = readFileSync('src/app/studio/projects/[id]/page.tsx', 'utf8');
    expect(page).toContain("{ key: 'electrical', label: 'Electrical bill' }");
    expect(page).toContain('formatINR(w.contractPaise! + electricalPaise)');
    const print = readFileSync('src/app/studio/quotations/[id]/print/page.tsx', 'utf8');
    expect(print).toContain('<ElectricalBillDoc bills={electrical} quotationPaise={totals.totalPaise} />');
  });

  it('only the owner or the design head keeps the rate list', () => {
    const store = readFileSync('src/modules/project/electrical-bill.ts', 'utf8');
    expect(store).toContain("m.role === 'OWNER' || (m.role === 'DESIGNER' && m.designHead === true)");
  });
});

describe('room by room, like the quotation (owner, 22 Nov 2026)', () => {
  it('each line keeps its room; none given is "Whole home"', () => {
    const r = checkElectricalLines(
      [
        { room: '  Master   bedroom ', itemId: 'light', qty: '2', note: '' },
        { itemId: 'light', qty: '1', note: '' },
      ],
      ITEMS,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.lines.map((l) => l.room)).toEqual(['Master bedroom', WHOLE_HOME]);
  });

  it('groups lines by room in first-seen order, with sub-totals', () => {
    const g = byRoom([
      { room: 'Kitchen', amountPaise: 100 },
      { room: 'Hall', amountPaise: 50 },
      { room: 'Kitchen', amountPaise: 25 },
    ]);
    expect(g.map((x) => [x.room, x.lines.length, x.subPaise])).toEqual([
      ['Kitchen', 2, 125],
      ['Hall', 1, 50],
    ]);
  });

  it('the builder, the bill and both PDFs show rooms', () => {
    const panel = readFileSync('src/app/studio/projects/[id]/ElectricalPanel.tsx', 'utf8');
    expect(panel).toContain('<tr className="hband">');
    expect(panel).toContain('— Sub-total');
    expect(panel).toContain('+ add item');
    expect(readFileSync('src/app/studio/projects/[id]/electrical/[billId]/page.tsx', 'utf8')).toContain('byRoom(bill.lines)');
    expect(readFileSync('src/app/studio/quotations/doc/ElectricalBillDoc.tsx', 'utf8')).toContain('byRoom(b.lines)');
    expect(readFileSync('src/modules/project/electrical-bill.ts', 'utf8')).toContain('room: l.room,');
  });
});

describe('a PDF of each electrical bill (owner, 22 Nov 2026)', () => {
  it('every bill has Generate PDF, opening its own document page', () => {
    const panel = readFileSync('src/app/studio/projects/[id]/ElectricalPanel.tsx', 'utf8');
    expect(panel).toContain('href={`/studio/projects/${projectId}/electrical/${b.id}`}');
    const page = readFileSync('src/app/studio/projects/[id]/electrical/[billId]/page.tsx', 'utf8');
    expect(page).toContain('title="ELECTRICAL BILL"');
    expect(page).toContain('Discount ({bill.discountBps / 100}%)');
    expect(page).toContain('<SignBlock issuer={view.issuer} />');
  });
  it('ends with the studio’s electrical terms, on their own page (owner, 16 Dec 2026)', () => {
    const page = readFileSync('src/app/studio/projects/[id]/electrical/[billId]/page.tsx', 'utf8');
    expect(page).toContain('electricalTerms(id)');
    expect(page).toContain('<TermsBody blocks={parseTerms(terms)} />');
    expect(readFileSync('src/app/studio/projects/[id]/money-doc.css', 'utf8')).toContain('.mdoc-terms { break-before: page;');
  });
  it('prints Hauspire’s own electrical terms, and only for Hauspire', () => {
    expect(Object.keys(ELECTRICAL_TERMS)).toEqual(['hauspire-luxury-design-studio']);
    const blocks = parseTerms(ELECTRICAL_TERMS['hauspire-luxury-design-studio']);
    expect(blocks.flatMap((b) => (b.kind === 'heading' ? [b.text] : []))).toEqual(['Note', 'Material used', 'Client\'s scope']);
    expect(blocks.filter((b) => b.kind === 'bullet')).toHaveLength(6);
    expect(blocks.some((b) => b.kind === 'text')).toBe(false);
  });
});

describe('open whenever needed after the project is created (owner, 22 Nov 2026)', () => {
  it('any phase, design included; only a closed-out project refuses', () => {
    expect(electricalOpen(false)).toEqual({ ok: true });
    expect(electricalOpen(true).ok).toBe(false);
  });

  it('saving, the panel and sending use it, not the extra-work gate', () => {
    const bill = readFileSync('src/modules/project/electrical-bill.ts', 'utf8');
    expect(bill).not.toContain('extrasOpen');
    expect(bill.match(/electricalOpen\(project\.closedOutAt !== null\)/g)?.length).toBe(2);
    const orders = readFileSync('src/modules/project/change-orders.ts', 'utf8').replace(/\r\n/g, '\n');
    expect(orders).toContain('o.kind === ELECTRICAL\n      ? electricalOpen(project.closedOutAt !== null)');
  });
});

/* Owner, 19 Dec 2026: "a direct final amount section if the quotation was made earlier". */
describe('direct final amount', () => {
  it('one line: the description, the earlier reference, the amount before GST', () => {
    const r = checkDirectAmount({ description: '  Electrical work  as per earlier quotation ', reference: ' EQ-12 ', amount: '1,25,000' });
    if (!r.ok) throw new Error(r.error);
    expect(r.line).toEqual({ room: WHOLE_HOME, itemId: null, product: 'Electrical work as per earlier quotation', unitLabel: DIRECT_UNIT, details: null, note: `${DIRECT_REF_PREFIX}EQ-12`, qtyMilli: 1000, ratePaise: 1_25_000_00, amountPaise: 1_25_000_00 });
    expect(qtyWords(r.line.qtyMilli, r.line.unitLabel)).toBe('1 lump sum');
  });

  it('GST on top at the project rate, no discount, as on any bill', () => {
    const r = checkDirectAmount({ description: 'Electrical work', amount: '100000' });
    if (!r.ok) throw new Error(r.error);
    expect(electricalTotals([r.line], 1800, 0)).toEqual({ workPaise: 1_00_000_00, discountPaise: 0, gstPaise: 18_000_00, totalPaise: 1_18_000_00 });
  });

  it('no reference is fine; no description or no amount is refused', () => {
    const r = checkDirectAmount({ description: 'Electrical work', reference: '', amount: '5000' });
    expect(r.ok && r.line.note).toBe(null);
    expect(checkDirectAmount({ description: ' ', amount: '5000' })).toMatchObject({ ok: false });
    expect(checkDirectAmount({ description: 'Electrical work', amount: '' })).toMatchObject({ ok: false });
    expect(checkDirectAmount({ description: 'Electrical work', amount: '0' })).toMatchObject({ ok: false });
  });

  it('whole rupees only, up to a crore', () => {
    expect(parseRupees('₹ 1,25,000')).toBe(1_25_000_00);
    expect(parseRupees('5000.00')).toBe(5000_00);
    expect(parseRupees('5000.50')).toBe(null);
    expect(parseRupees('-5')).toBe(null);
    expect(parseRupees('1,00,00,001')).toBe(null);
  });

  it('a direct bill is told apart from a rate-list bill, and its reference read back', () => {
    expect(isDirectBill([{ unitLabel: DIRECT_UNIT }])).toBe(true);
    expect(isDirectBill([{ unitLabel: 'point' }])).toBe(false);
    expect(isDirectBill([{ unitLabel: DIRECT_UNIT }, { unitLabel: DIRECT_UNIT }])).toBe(false);
    expect(directRef(`${DIRECT_REF_PREFIX}EQ-12`)).toBe('EQ-12');
    expect(directRef(null)).toBe('');
  });
});
