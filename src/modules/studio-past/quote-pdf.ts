/**
 * The final quotations PDF (owner, 19 Dec 2026: "Hauspire_All_34_Final_Verified_
 * Quotations.pdf"): one quotation per page, each with its number, the client,
 * the taxable value, the total with GST, and its modular lines (room, item,
 * unit, quantity, master rate, line amount, specification). Read straight from
 * the PDF's text: its page streams are deflated and the text drawn in them is
 * read in order. Built for that file's layout; a quotation it cannot read
 * whole is reported, never half saved. Pure; tests/studio-past-files.test.ts.
 */

import { inflateSync } from 'node:zlib';
import type { QuoteLine } from './rules';

export const PDF_MAX_BYTES = 10 * 1024 * 1024;

export interface PdfQuote {
  number: string;
  client: string;
  taxablePaise: number;
  totalPaise: number;
  lines: QuoteLine[];
}

export interface PdfRead {
  quotes: PdfQuote[];
  /** Quotations that could not be read whole, by number (or page). */
  problems: string[];
}

/** A PDF literal string's escapes: \( \) \\ \n \ddd. */
function unescapePdf(s: string): string {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (_, e: string) => {
    if (e === 'n') return '\n';
    if (e === 'r') return '\r';
    if (e === 't') return '\t';
    if (e === 'b') return '\b';
    if (e === 'f') return '\f';
    if (/^[0-7]+$/.test(e)) return String.fromCharCode(parseInt(e, 8));
    if (e.startsWith('\n') || e.startsWith('\r')) return '';
    return e;
  });
}

/** Every text object's strings, one line per text object, in drawing order. */
export function pdfTextLines(file: Buffer): string[] {
  const src = file.toString('latin1');
  const lines: string[] = [];
  const streamRe = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(src))) {
    const start = m.index + m[0].length;
    const end = src.indexOf('endstream', start);
    if (end < 0) break;
    streamRe.lastIndex = end + 'endstream'.length;
    let stop = end;
    while (stop > start && (src[stop - 1] === '\n' || src[stop - 1] === '\r')) stop--;
    let body: string;
    try {
      body = inflateSync(file.subarray(start, stop), { maxOutputLength: 20 * 1024 * 1024 }).toString('latin1');
    } catch {
      continue;
    }
    if (!body.includes('BT')) continue;
    for (const bt of body.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)) {
      const parts = [...bt[1]!.matchAll(/\(((?:\\[\s\S]|[^\\)])*)\)/g)].map((x) => unescapePdf(x[1]!));
      const text = parts.join('');
      if (text.trim()) lines.push(text);
    }
  }
  return lines;
}

const MONEY = /^(?:INR\s*)?-?[\d,]+(?:\.\d{1,2})?$/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;
const paiseOf = (s: string): number => Math.round(Number(s.replace(/INR|,|\s/g, '')) * 100);

/** The quotations in the PDF's text lines. */
export function readQuotes(lines: readonly string[]): PdfRead {
  const t = lines.map((l) => l.trim());
  const quotes: PdfQuote[] = [];
  const problems: string[] = [];
  const starts = t.map((l, i) => (l.startsWith('Quotation:') ? i : -1)).filter((i) => i >= 0);
  starts.forEach((s, k) => {
    const block = t.slice(s, starts[k + 1] ?? t.length);
    const number = block[0]!.slice('Quotation:'.length).trim();
    const label = number || `quotation ${k + 1}`;
    const at = (name: string) => block.findIndex((l) => l.toLowerCase().startsWith(name));
    const clientAt = block.findIndex((l) => l === 'Client');
    const taxAt = at('taxable value');
    const totalAt = at('final project value') >= 0 ? at('final project value') : at('target project value');
    const headAt = at('specification / size basis');
    const client = clientAt >= 0 ? (block[clientAt + 1] ?? '').trim() : '';
    const taxable = taxAt >= 0 && MONEY.test(block[taxAt + 1] ?? '') ? paiseOf(block[taxAt + 1]!) : NaN;
    const total = totalAt >= 0 && MONEY.test(block[totalAt + 1] ?? '') ? paiseOf(block[totalAt + 1]!) : NaN;
    if (!number || !client || !Number.isFinite(taxable) || !Number.isFinite(total) || headAt < 0) {
      problems.push(`${label}: its number, client, taxable value or total could not be read`);
      return;
    }
    const out: QuoteLine[] = [];
    let i = headAt + 1;
    let broken = false;
    while (i < block.length) {
      const l = block[i]!;
      if (l.toLowerCase().startsWith('taxable value') || l.toLowerCase().startsWith('gst @')) break;
      const isRow = l === String(out.length + 1) && NUMBER.test(block[i + 4] ?? '') && MONEY.test(block[i + 5] ?? '') && MONEY.test(block[i + 6] ?? '');
      if (!isRow) {
        /* A specification line (or a wrapped piece of one). */
        if (out.length === 0) {
          broken = true;
          break;
        }
        i++;
        continue;
      }
      out.push({ room: block[i + 1]!, item: block[i + 2]!, unit: block[i + 3]!, qty: Number(block[i + 4]), ratePaise: paiseOf(block[i + 5]!), amountPaise: paiseOf(block[i + 6]!) });
      i += 7;
    }
    if (broken || out.length === 0) {
      problems.push(`${label}: its lines could not be read`);
      return;
    }
    const sum = out.reduce((a, l) => a + l.amountPaise, 0);
    /* The PDF rounds each line to the paisa: a few paise off the taxable value is the rounding, more is a misread. */
    if (Math.abs(sum - taxable) > out.length) {
      problems.push(`${label}: its lines add up to a different amount than its taxable value`);
      return;
    }
    quotes.push({ number, client, taxablePaise: taxable, totalPaise: total, lines: out });
  });
  return { quotes, problems };
}

/** The PDF's quotations, from the file. */
export function readQuotesPdf(file: Buffer): PdfRead {
  if (file.subarray(0, 5).toString('latin1') !== '%PDF-') return { quotes: [], problems: ['That file is not a PDF.'] };
  return readQuotes(pdfTextLines(file));
}
