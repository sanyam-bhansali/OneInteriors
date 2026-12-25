import { describe, expect, it } from 'vitest';
import { wingFromUnit } from '@/modules/studio-practice/society-rules';

/** Owner, 25 Dec 2026: "auto-assign wings to new leads from their unit". Invented wings, real unit shapes. */
const w = (...names: string[]) => names.map((name) => ({ id: name, name }));

describe('the wing a unit names', () => {
  it('letter-number wings, with the builder sheet’s B-04 spelling', () => {
    const wings = w('B1', 'B2', 'B3', 'B4', 'B5', 'Retail');
    expect(wingFromUnit('B2-2 BHK', wings)).toBe('B2');
    expect(wingFromUnit('B1-Shop', wings)).toBe('B1');
    expect(wingFromUnit('B-04-1 BHK', wings)).toBe('B4');
    expect(wingFromUnit('B-05-3 BHK', wings)).toBe('B5');
    expect(wingFromUnit('Retail-2-Shop', wings)).toBe('Retail');
  });
  it('towers, by name or as T1', () => {
    const wings = w('Tower 1', 'Tower 2', 'Tower 5');
    expect(wingFromUnit('Meadows Tower 5-1 BHK', wings)).toBe('Tower 5');
    expect(wingFromUnit('T1-3 BHK', wings)).toBe('Tower 1');
    expect(wingFromUnit('Godrej Woodsville Tower 2', wings)).toBe('Tower 2');
    expect(wingFromUnit('T12-1004', wings)).toBeNull();
  });
  it('a wing named inside a longer unit text', () => {
    expect(wingFromUnit('Happinest Tathawade Phase 1 Building D', w('Phase 1 Building D', 'Phase 1 Building E'))).toBe('Phase 1 Building D');
    expect(wingFromUnit('Eastern River Residency Wing C', w('C', 'D'))).toBe('C');
    expect(wingFromUnit('Bellacasa Royale Tower B Type B', w('Tower B', 'Tower N2'))).toBe('Tower B');
  });
  it('a single letter only on its own, never inside a flat or building number', () => {
    const wings = w('A', 'B');
    expect(wingFromUnit('A-1001', wings)).toBe('A');
    expect(wingFromUnit('A tower', wings)).toBe('A');
    expect(wingFromUnit('Bldg 1a', wings)).toBeNull();
    expect(wingFromUnit('B1201', wings)).toBeNull();
    expect(wingFromUnit('1004', wings)).toBeNull();
  });
  it('the longer wing wins over one inside it; two different wings is no answer', () => {
    expect(wingFromUnit('A1-C-1003', w('A1-C', 'C'))).toBe('A1-C');
    expect(wingFromUnit('B4-901 / B4-902 / D-607', w('B4', 'D'))).toBeNull();
  });
  it('nothing typed, no wings, or only the Main placeholder: no wing', () => {
    expect(wingFromUnit('', w('A'))).toBeNull();
    expect(wingFromUnit(null, w('A'))).toBeNull();
    expect(wingFromUnit('A-101', [])).toBeNull();
    expect(wingFromUnit('Main-101', w('Main'))).toBeNull();
  });
});
