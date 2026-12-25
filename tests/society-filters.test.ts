import { describe, expect, it } from 'vitest';
import { NO_SOCIETY_FILTERS, filtersCookieValue, openingFilters, parseSocietyFilters, searchWords, societyFiltersQuery } from '@/modules/studio-practice/society-filters';
import { ownerFromLeads } from '@/modules/studio-practice/society-rules';

/** Societies, owner 17 Dec 2026: several choices in a filter, kept after opening a society, and the owner follows the leads. */

describe('several choices in each filter', () => {
  const f = { q: 'kohinoor', priority: ['P1' as const, 'P2' as const], heat: ['HOT' as const, 'NONE' as const], owner: ['none', 'm1'], locality: ['Baner, Pune', 'Wakad'], status: 'all' as const };
  it('goes into the address and comes back the same, commas in a name included', () => {
    expect(parseSocietyFilters(new URLSearchParams(societyFiltersQuery(f)))).toEqual(f);
  });
  it('drops what it does not know, and repeats', () => {
    expect(parseSocietyFilters(new URLSearchParams('priority=P9&priority=P1&priority=P1&heat=BOILING&status=maybe'))).toEqual({ ...NO_SOCIETY_FILTERS, priority: ['P1'] });
  });
  it('an old link with one choice still works', () => {
    expect(parseSocietyFilters(new URLSearchParams('priority=P2&owner=m1'))).toEqual({ ...NO_SOCIETY_FILTERS, priority: ['P2'], owner: ['m1'] });
  });
});

describe('the list opens as it was left', () => {
  const raw = decodeURIComponent(filtersCookieValue('m1', 'priority=P1&priority=P2')!);
  it('a plain link uses the kept filters', () => expect(openingFilters(new URLSearchParams(), 'm1', raw).priority).toEqual(['P1', 'P2']));
  it('filters in the address win', () => expect(openingFilters(new URLSearchParams('heat=HOT'), 'm1', raw)).toEqual({ ...NO_SOCIETY_FILTERS, heat: ['HOT'] }));
  it('not for somebody else on the same browser', () => expect(openingFilters(new URLSearchParams(), 'm2', raw)).toEqual(NO_SOCIETY_FILTERS));
  it('nothing kept, or nonsense', () => {
    expect(filtersCookieValue('m1', '')).toBeNull();
    expect(openingFilters(new URLSearchParams(), 'm1', undefined)).toEqual(NO_SOCIETY_FILTERS);
    expect(openingFilters(new URLSearchParams(), 'm1', 'junk')).toEqual(NO_SOCIETY_FILTERS);
  });
});

describe('the owner is whoever has the most open leads', () => {
  it('follows the leads', () => expect(ownerFromLeads('a', [{ memberId: 'a', leads: 2 }, { memberId: 'b', leads: 5 }])).toBe('b'));
  it('a tie keeps the owner it has', () => expect(ownerFromLeads('b', [{ memberId: 'a', leads: 3 }, { memberId: 'b', leads: 3 }])).toBe('b'));
  it('a tie with no owner among them is the same every time', () => expect(ownerFromLeads(null, [{ memberId: 'b', leads: 3 }, { memberId: 'a', leads: 3 }])).toBe('a'));
  it('no open lead given to anyone: the owner it has stays', () => {
    expect(ownerFromLeads('a', [])).toBe('a');
    expect(ownerFromLeads(null, [])).toBeNull();
  });
});

/** 24 Dec 2026: "the search bar doesn't work properly". */
describe('the search words', () => {
  it('splits on spaces, in any case, so a name and its locality can be typed together', () => {
    expect(searchWords('  Camelia   WAKAD ')).toEqual(['camelia', 'wakad']);
  });
  it('nothing typed searches nothing; repeats and too many words are dropped', () => {
    expect(searchWords('   ')).toEqual([]);
    expect(searchWords('a a b c d e f g')).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});
