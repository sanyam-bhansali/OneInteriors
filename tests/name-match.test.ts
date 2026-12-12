import { describe, expect, it } from 'vitest';
import { nameMatches } from '@/modules/studio-sales/name-match';

describe('society search (owner, 3 Dec 2026)', () => {
  const names = ['Nyati Equinox', 'Godrej Hill Retreat', 'Godrej Meadows', 'Vtp Sierra Phase1', '27 Grand Residences Tower 1', 'Baner- Pashan link road'];
  const find = (q: string) => names.filter((n) => nameMatches(n, q));
  it('only the matching names stay', () => {
    expect(find('godrej')).toEqual(['Godrej Hill Retreat', 'Godrej Meadows']);
    expect(find('hill godrej')).toEqual(['Godrej Hill Retreat']);
    expect(find('NYATI')).toEqual(['Nyati Equinox']);
    expect(find('phase 1')).toEqual(['Vtp Sierra Phase1']);
    expect(find('baner pashan')).toEqual(['Baner- Pashan link road']);
    expect(find('xyz')).toEqual([]);
  });
  it('nothing typed keeps every name', () => {
    expect(find('  ')).toEqual(names);
  });
});
