import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));

const { rawSocietyFence } = await import('@/modules/studio-sales/leads-list');
const { wingWhere } = await import('@/modules/studio-sales/lead-where');

/* 26 Dec 2026: with a society picked, the Wing list must offer only that society's wings. */
describe('the other filter lists follow the picked society', () => {
  it('adds nothing when no society is picked', () => {
    expect(rawSocietyFence({}).sql).toBe('');
    expect(rawSocietyFence({ custom: { wing: ['A'] } }).sql).toBe('');
  });

  it('keeps leads of the picked societies, by record name or as typed', () => {
    const q = rawSocietyFence({ custom: { society: ['Millennium Falcon', 'Anp Universe'] } });
    expect(q.sql).toContain('s.name = ?');
    expect(q.sql).toContain('c.society = ?');
    expect(q.sql.match(/ OR \(/g)?.length).toBeGreaterThanOrEqual(2);
    expect(q.values).toEqual(['Millennium Falcon', 'Millennium Falcon', 'Anp Universe', 'Anp Universe']);
  });

  it('handles "Not set" and "matches no society"', () => {
    expect(rawSocietyFence({ custom: { society: ['__none'] } }).sql).toContain(`COALESCE(c.society, '') = ''`);
    expect(rawSocietyFence({ custom: { society: ['__unmatched'] } }).sql).toContain(`COALESCE(c.society, '') <> ''`);
  });
});

/* 26 Dec 2026: the Wing filter reads the society wing the lead is in (the unit split filled those), else the wing typed. */
describe('the Wing filter uses the society wings', () => {
  it('a wing name matches the society wing, or the typed wing on a lead with none', () => {
    expect(wingWhere('B2')).toEqual({ OR: [{ wing: { name: 'B2' } }, { wingId: null, fields: { path: ['wing'], equals: 'B2' } }] });
  });
  it('"Not set" is no society wing and nothing typed', () => {
    const w = wingWhere('__none') as { wingId: unknown; OR: unknown[] };
    expect(w.wingId).toBeNull();
    expect(w.OR).toHaveLength(2);
  });
});
