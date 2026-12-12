import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * The project's Final PDF (owner, 5 Dec 2026: "it should have the full pdf of
 * quotation, electric bill and additional item and then total paid and
 * pending"), apart from the Statement.
 */
describe('Final PDF', () => {
  const page = readFileSync('src/app/studio/projects/[id]/final/page.tsx', 'utf8');

  it('prints the whole quotation, then the electrical bill, the extra work and the totals, in that order', () => {
    const at = (s: string) => page.indexOf(s);
    expect(at('<QuotationDocument')).toBeGreaterThan(0);
    expect(at('<ElectricalBillDoc')).toBeGreaterThan(at('<QuotationDocument'));
    expect(at('<ExtrasAfterSignOff')).toBeGreaterThan(at('<ElectricalBillDoc'));
    expect(at('data-testid="final-totals"')).toBeGreaterThan(at('<ExtrasAfterSignOff'));
  });

  it('ends with total, paid and pending from the payment ledger', () => {
    expect(page).toContain('s.totals.totalPaise');
    expect(page).toContain('s.totals.paidPaise');
    expect(page).toContain('s.totals.remainingPaise');
    expect(page).toContain('>Pending<');
  });

  it('is behind the money door (the statement’s check) and prints the Design Final, else the signed quotation', () => {
    expect(page).toContain('await projectStatement(id)');
    const st = readFileSync('src/modules/project/statement.ts', 'utf8');
    expect(st).toContain('quoteId: [designId, p.signedQuoteId]');
    // Always the Design Final (owner, 5 Dec 2026), even before the design is closed.
    expect(st).toContain("basedOnId: p.signedQuoteId, stage: 'DESIGN'");
  });

  it('has its own button next to the Statement on the Payments tab', () => {
    const tab = readFileSync('src/app/studio/projects/[id]/PaymentsTab.tsx', 'utf8');
    expect(tab).toContain('href={`/studio/projects/${projectId}/final`}');
    expect(tab).toContain('Statement (PDF)');
  });
});
