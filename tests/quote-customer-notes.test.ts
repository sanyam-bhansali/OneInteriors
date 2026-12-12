import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CUSTOMER_NOTES_MAX, cleanCustomerNotes } from '@/modules/studio-quote/quotes';

const read = (p: string) => readFileSync(p, 'utf8');

describe('notes for the customer on a quotation', () => {
  it('keeps the words, folds extra blank lines and spaces, and stores nothing for empty', () => {
    expect(cleanCustomerNotes('  Appliances   not included.\r\n\r\n\r\n\r\nSite   visit before production.  ')).toBe('Appliances not included.\n\nSite visit before production.');
    expect(cleanCustomerNotes('   \n  ')).toBeNull();
    expect(cleanCustomerNotes(undefined)).toBeNull();
    expect(cleanCustomerNotes(42)).toBeNull();
    expect(cleanCustomerNotes('x'.repeat(CUSTOMER_NOTES_MAX + 100))).toHaveLength(CUSTOMER_NOTES_MAX);
  });

  it('prints below the payment stages and before the material specification and terms', () => {
    const doc = read('src/app/studio/quotations/doc/QuotationDocument.tsx');
    const stages = doc.indexOf('Payment Stages{gstOn');
    const notes = doc.indexOf('data-testid="customer-notes"');
    const spec = doc.indexOf('Material Specification</div>');
    expect(stages).toBeGreaterThan(0);
    expect(notes).toBeGreaterThan(stages);
    expect(spec).toBeGreaterThan(notes);
  });

  it('reaches every quotation PDF and carries into a Design Final', () => {
    for (const p of ['src/app/studio/quotations/[id]/print/page.tsx', 'src/app/studio/quotations/[id]/QuotePanels.tsx', 'src/app/studio/projects/[id]/final/page.tsx']) {
      expect(read(p), p).toMatch(/customerNotes=\{quote\.customerNotes\}/);
    }
    expect(read('src/modules/studio-quote/quotes.ts')).toMatch(/customerNotes: source\.customerNotes/);
  });
});
