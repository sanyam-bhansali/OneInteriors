import { describe, expect, it } from 'vitest';
import { NOT_SET, UNMATCHED, describeFilters, parseLeadFilters } from '@/modules/studio-sales/lead-filters';
import { societyWhere } from '@/modules/studio-sales/lead-where';

describe('leads in no society (owner, 25 Dec 2026)', () => {
  it('finds leads with no society at all', () => {
    expect(societyWhere(NOT_SET)).toEqual({ societyId: null, OR: [{ society: null }, { society: '' }] });
  });

  it('finds leads whose typed society matches none of the societies', () => {
    expect(societyWhere(UNMATCHED)).toEqual({ societyId: null, NOT: [{ society: null }, { society: '' }] });
  });

  it('reads the link from the Societies page and names the chip', () => {
    const f = parseLeadFilters(new URLSearchParams(`view=list&cf.society=${UNMATCHED}`));
    expect(f.custom).toEqual({ society: [UNMATCHED] });
    expect(describeFilters(f, { field: () => 'Society' }).map((c) => c.label)).toContain('Society: Name matches no society');
  });
});
