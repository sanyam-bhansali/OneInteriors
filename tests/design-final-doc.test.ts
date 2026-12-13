import { describe, expect, it } from 'vitest';
import { designFinalDoc } from '@/modules/portal/customer-project-view';
import { signedQuoteDocKey } from '@/modules/portal/documents';

/* The design final quotation in the client's Locker (owner, 13 Dec 2026). */
describe('designFinalDoc', () => {
  const closed = new Date('2026-11-12T14:39:46Z');

  it('files the design final once design is closed, opening the client quote page on the app host', () => {
    const [d] = designFinalDoc({ designFinalQuoteId: 'q9', designClosedAt: closed, documents: [] });
    expect(d).toMatchObject({ id: 'design-final-q9', kind: 'QUOTATION', title: 'Design final quotation', meta: 'Design final · 12 Nov', decisionId: null });
    expect(d!.url).toMatch(/\/app\/choose\/quote\/q9$/);
  });

  it('shows nothing before design closes or without a design final', () => {
    expect(designFinalDoc({ designFinalQuoteId: 'q9', designClosedAt: null, documents: [] })).toEqual([]);
    expect(designFinalDoc({ designFinalQuoteId: null, designClosedAt: closed, documents: [] })).toEqual([]);
  });

  it('is not listed twice when a document already points at it', () => {
    expect(designFinalDoc({ designFinalQuoteId: 'q9', designClosedAt: closed, documents: [{ storageKey: signedQuoteDocKey('q9', 'QUOTATION') }] })).toEqual([]);
  });
});
