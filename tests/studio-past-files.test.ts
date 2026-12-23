import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readQuotes, readQuotesPdf } from '@/modules/studio-past/quote-pdf';

/** A quotation page laid out as the final quotations PDF is (invented client and figures). */
function page(number: string, client: string, rows: [string, string, string, string, string, string, string][], taxable: string, total: string): string[] {
  return [
    'HAUSPIRE',
    `Quotation: ${number}`,
    'Status: ',
    'Client',
    client,
    '3BHK',
    'Taxable value',
    `INR ${taxable}`,
    'Target project value (incl. GST)',
    `INR ${total}`,
    'No.',
    'Room',
    'Modular furnishing item',
    'Pricing unit',
    'Quantity',
    'Master rate (INR)',
    'Line amount (INR)',
    'Specification / size basis',
    ...rows.flatMap((r, i) => [String(i + 1), ...r.slice(0, 6), `${r[6]} Some specification text.`]),
    'Taxable value',
    `INR ${taxable}`,
    'GST @ 18%',
    'INR 0.00',
    'FINAL PROJECT VALUE',
    `INR ${total}`,
  ];
}

const ROWS: [string, string, string, string, string, string, string][] = [
  ['Bedroom, Study', 'Premium Shutter wardrobe', 'sq ft (width x height)', '16.998422', '2,580.00', '43,855.93', ' 16.998422 sq ft.'],
  ['Kitchen', 'Base cabinets', 'sq ft (width x height)', '11.332283', '2,580.00', '29,237.29', ' 11.332283 sq ft.'],
  ['Bedroom', 'Queen size Bed Hydraulic Storage', 'each', '2', '54,000.00', '108,000.00', ''],
];

/** The lines drawn as a real PDF: one deflated content stream, each line its own text object, brackets escaped. */
function pdfOf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const content = lines.map((l, i) => `BT /F1 9 Tf 40 ${800 - i * 10} Td (${esc(l)}) Tj ET`).join('\n');
  const z = deflateSync(Buffer.from(content, 'latin1'));
  return Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Length ' + z.length + ' /Filter /FlateDecode >>\nstream\n', 'latin1'), z, Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')]);
}

describe('reading the final quotations PDF (owner, 19 Dec 2026)', () => {
  it('reads the number, client, taxable value, total and every line', () => {
    const r = readQuotesPdf(pdfOf(page('HSP-2026-007', 'Test Client', ROWS, '181,093.22', '213,690.00')));
    expect(r.problems).toEqual([]);
    expect(r.quotes).toHaveLength(1);
    const q = r.quotes[0]!;
    expect(q).toMatchObject({ number: 'HSP-2026-007', client: 'Test Client', taxablePaise: 181_093_22, totalPaise: 213_690_00 });
    expect(q.lines.map((l) => [l.room, l.item, l.qty, l.ratePaise, l.amountPaise])).toEqual([
      ['Bedroom, Study', 'Premium Shutter wardrobe', 16.998422, 2_580_00, 43_855_93],
      ['Kitchen', 'Base cabinets', 11.332283, 2_580_00, 29_237_29],
      ['Bedroom', 'Queen size Bed Hydraulic Storage', 2, 54_000_00, 1_08_000_00],
    ]);
  });

  it('reads several quotations in one file', () => {
    const r = readQuotes([...page('A-1', 'One', ROWS.slice(0, 1), '43,855.93', '51,750.00'), ...page('A-2', 'Two', ROWS.slice(1, 2), '29,237.29', '34,500.00')]);
    expect(r.quotes.map((q) => q.number)).toEqual(['A-1', 'A-2']);
  });

  it('reports a quotation whose lines do not add up, and saves none of it', () => {
    const r = readQuotes(page('A-3', 'Three', ROWS, '1,000.00', '1,180.00'));
    expect(r.quotes).toEqual([]);
    expect(r.problems[0]).toMatch(/A-3/);
  });

  it('turns away a file that is not a PDF', () => {
    expect(readQuotesPdf(Buffer.from('hello')).problems).toEqual(['That file is not a PDF.']);
  });
});
