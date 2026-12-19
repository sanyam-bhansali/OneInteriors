import { describe, expect, it } from 'vitest';
import {
  DESIGN_ONLY_LINE,
  checkPaidOn,
  clientKey,
  gstInside,
  invoiceBody,
  kindOf,
  numberingOrder,
  readSheetRows,
  shareOut,
  type PastProjectFacts,
  type QuoteLine,
} from '@/modules/studio-past/rules';

const L = (item: string, amountPaise: number): QuoteLine => ({ room: 'Kitchen', item, unit: 'sq ft (width x height)', qty: 10, ratePaise: 258000, amountPaise });

describe('Design Only or Manufacturing (owner, 19 Dec 2026)', () => {
  it('is Design Only up to and including Rs 1,00,000 received, Manufacturing above', () => {
    expect(kindOf(99_999_00)).toBe('DESIGN_ONLY');
    expect(kindOf(1_00_000_00)).toBe('DESIGN_ONLY');
    expect(kindOf(1_00_000_01)).toBe('MANUFACTURING');
  });
});

describe('GST inside the amount received', () => {
  it('takes the taxable value as amount / 1.18, matching the meeting notes', () => {
    expect(gstInside(1_00_000_00)).toEqual({ taxablePaise: 84_745_76, gstPaise: 15_254_24, cgstPaise: 7_627_12, sgstPaise: 7_627_12 });
    const g = gstInside(5_00_000_00);
    expect(g.taxablePaise).toBe(4_23_728_81);
    expect(g.gstPaise).toBe(76_271_19);
  });
  it('puts the odd paisa on SGST and always adds back to the amount', () => {
    for (const a of [1, 333, 25_000_00, 1_30_000_00, 11_15_746_00]) {
      const g = gstInside(a);
      expect(g.taxablePaise + g.cgstPaise + g.sgstPaise).toBe(a);
      expect(g.sgstPaise - g.cgstPaise).toBeGreaterThanOrEqual(0);
      expect(g.sgstPaise - g.cgstPaise).toBeLessThanOrEqual(1);
    }
  });
});

describe('shareOut', () => {
  it('sums exactly and follows the weights', () => {
    expect(shareOut(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(shareOut(1000, [3, 1])).toEqual([750, 250]);
    expect(shareOut(5, [])).toEqual([]);
  });
});

describe('one invoice per payment', () => {
  it('a Design Only payment is one line of design service charges', () => {
    const p: PastProjectFacts = { receivedPaise: 50_000_00, quoteLines: [], quoteTotalPaise: null, quoteTaxablePaise: null };
    const b = invoiceBody(p, [{ position: 1, amountPaise: 25_000_00 }, { position: 2, amountPaise: 25_000_00 }], 2);
    expect(b.ok && b.lines).toEqual([{ description: DESIGN_ONLY_LINE, detail: null, amountPaise: gstInside(25_000_00).taxablePaise }]);
    expect(b.ok && b.totalPaise).toBe(25_000_00);
  });

  it('a Manufacturing project needs its quotation, with the same total as received', () => {
    const none: PastProjectFacts = { receivedPaise: 2_00_000_00, quoteLines: [], quoteTotalPaise: null, quoteTaxablePaise: null };
    expect(invoiceBody(none, [{ position: 1, amountPaise: 2_00_000_00 }], 1).ok).toBe(false);
    const differs: PastProjectFacts = { receivedPaise: 2_00_000_00, quoteLines: [L('Base cabinets', 1_69_491_53)], quoteTotalPaise: 2_10_000_00, quoteTaxablePaise: 1_69_491_53 };
    expect(invoiceBody(differs, [{ position: 1, amountPaise: 2_00_000_00 }], 1).ok).toBe(false);
  });

  it('spreads every line by the payment, and all invoices together are the quotation exactly', () => {
    const total = 5_30_000_00;
    const taxable = gstInside(total).taxablePaise;
    const weights = shareOut(taxable, [5, 3, 2, 1]);
    const lines = ['Premium Shutter wardrobe', 'Base cabinets', 'Wall cabinets', 'TV Unit- Base storage'].map((n, i) => L(n, weights[i]!));
    const project: PastProjectFacts = { receivedPaise: total, quoteLines: lines, quoteTotalPaise: total, quoteTaxablePaise: taxable };
    const pays = [
      { position: 1, amountPaise: 50_000_00 },
      { position: 2, amountPaise: 1_30_000_00 },
      { position: 3, amountPaise: 3_50_000_00 },
    ];
    const bodies = pays.map((p) => invoiceBody(project, pays, p.position));
    let sumTaxable = 0;
    const perLine = lines.map(() => 0);
    for (const [k, b] of bodies.entries()) {
      if (!b.ok) throw new Error(b.error);
      expect(b.kind).toBe('MANUFACTURING');
      expect(b.totalPaise).toBe(pays[k]!.amountPaise);
      expect(b.gst.taxablePaise + b.gst.cgstPaise + b.gst.sgstPaise).toBe(pays[k]!.amountPaise);
      expect(b.lines.reduce((a, l) => a + l.amountPaise, 0)).toBe(b.gst.taxablePaise);
      b.lines.forEach((l) => {
        expect(l.amountPaise).toBeGreaterThan(0);
        perLine[lines.findIndex((x) => x.item === l.description)]! += l.amountPaise;
      });
      sumTaxable += b.gst.taxablePaise;
    }
    expect(perLine).toEqual(lines.map((l) => l.amountPaise));
    expect(sumTaxable).toBe(taxable);
    /* The first payment's lines are its share: 50,000 of 5,30,000. */
    const first = bodies[0]!;
    expect(first.ok && first.lines[0]!.detail).toBe('Kitchen · part of 10 sq ft on the quotation');
    expect(first.ok && first.lines[0]!.amountPaise).toBeCloseTo((lines[0]!.amountPaise * 50_000) / 5_30_000, -1);
  });

  it('one payment carries the quotation lines as they are', () => {
    const lines = [L('Base cabinets', 60_000_00), L('Wall cabinets', 40_000_00)];
    const total = 1_18_000_00;
    const b = invoiceBody({ receivedPaise: total, quoteLines: lines, quoteTotalPaise: total, quoteTaxablePaise: 1_00_000_00 }, [{ position: 1, amountPaise: total }], 1);
    expect(b.ok && b.lines.map((l) => l.amountPaise)).toEqual([60_000_00, 40_000_00]);
    expect(b.ok && b.gst.gstPaise).toBe(18_000_00);
    expect(b.ok && b.lines[0]!.detail).toBe('Kitchen · 10 sq ft');
  });

  it('refuses a payment that is not there', () => {
    expect(invoiceBody({ receivedPaise: 1, quoteLines: [], quoteTotalPaise: null, quoteTaxablePaise: null }, [], 1).ok).toBe(false);
  });
});

describe('the day received', () => {
  it('takes a real past day', () => {
    expect(checkPaidOn('2025-03-14', '2026-12-19')).toEqual({ ok: true, day: '2025-03-14' });
    expect(checkPaidOn('', '2026-12-19')).toEqual({ ok: true, day: null });
    expect(checkPaidOn('2025-02-30', '2026-12-19').ok).toBe(false);
    expect(checkPaidOn('2026-12-20', '2026-12-19').ok).toBe(false);
    expect(checkPaidOn('14/03/2025', '2026-12-19').ok).toBe(false);
  });
  it('numbers by day, then client, then place', () => {
    const rows = [
      { paidOn: '2025-05-01', clientKey: 'b', position: 1 },
      { paidOn: '2025-04-02', clientKey: 'z', position: 2 },
      { paidOn: '2025-04-02', clientKey: 'a', position: 3 },
      { paidOn: '2025-04-02', clientKey: 'a', position: 1 },
    ];
    expect(numberingOrder(rows).map((r) => `${r.clientKey}${r.position}`)).toEqual(['a1', 'a3', 'z2', 'b1']);
  });
});

describe('the accounts sheet', () => {
  it('groups payments by client name, in the sheet order, any case and spacing', () => {
    const r = readSheetRows([
      ['From', 'To', 'Amount'],
      ['Asha  Rao', 'Studio', '50000'],
      ['Vikram', 'Studio', 1_20_000],
      ['asha rao', 'Studio', '1,30,000'],
      ['', '', ''],
      ['Nobody', 'Studio', ''],
    ]);
    if (!r.ok) throw new Error(r.error);
    expect(r.summary.clients.map((c) => [c.name, c.paymentsPaise])).toEqual([
      ['Asha Rao', [50_000_00, 1_30_000_00]],
      ['Vikram', [1_20_000_00]],
    ]);
    expect(r.summary.payments).toBe(3);
    expect(r.summary.manufacturing).toBe(2);
    expect(r.skipped).toEqual([6]);
    expect(clientKey(' Asha   RAO ')).toBe('asha rao');
  });
  it('needs a client column and an amount column', () => {
    expect(readSheetRows([['Who', 'How much']]).ok).toBe(false);
    expect(readSheetRows([['Client', 'Amount']]).ok).toBe(false);
  });
});
