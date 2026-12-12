import { describe, expect, it } from 'vitest';
import { gstInsideSplit } from '@/modules/studio-quote/pricing';
import { seesGstInside } from '@/modules/studio-quote/gst-inside';

describe('GST inside the total (accounts view)', () => {
  it('splits ₹25,000 as the owner wrote it: 21,186 + 3,813.48 + 0.52', () => {
    expect(gstInsideSplit(2_500_000)).toEqual({ valuePaise: 2_118_600, gstPaise: 381_348, roundOffPaise: 52 });
  });

  it('always adds back to the total, with a round off under a rupee', () => {
    for (const rupees of [1, 999, 10_000, 118_000, 333_333, 1_234_567, 4_999_999]) {
      const total = rupees * 100;
      const s = gstInsideSplit(total);
      expect(s.valuePaise + s.gstPaise + s.roundOffPaise).toBe(total);
      expect(s.valuePaise % 100).toBe(0);
      expect(Math.abs(s.roundOffPaise)).toBeLessThan(100);
    }
  });

  it('is nothing on a zero total', () => {
    expect(gstInsideSplit(0)).toEqual({ valuePaise: 0, gstPaise: 0, roundOffPaise: 0 });
  });

  it('shows only to the one member it was asked for', () => {
    expect(seesGstInside({ id: 'cmvjvyj4x000dib04yggxm6f5' })).toBe(true);
    expect(seesGstInside({ id: 'someone-else' })).toBe(false);
    expect(seesGstInside(null)).toBe(false);
  });
});
