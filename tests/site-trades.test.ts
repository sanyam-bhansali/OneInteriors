import { describe, expect, it } from 'vitest';
import { readTrades, TRADE_MAX } from '@/modules/project/site-log-rules';

/**
 * Who is on site, by trade (owner, 6 Dec 2026: "keep option of 0 carpenter
 * and alert"): a ticked trade may say 0 came today; nothing below 0 or above
 * the cap, nothing unknown, each trade once.
 */
describe('trade counts on a post', () => {
  it('keeps a ticked trade at 0', () => {
    expect(readTrades([{ trade: 'CARPENTER', count: 0 }])).toEqual([{ trade: 'CARPENTER', count: 0 }]);
  });

  it('refuses negative, too many, fractions, missing counts, unknown trades and repeats', () => {
    expect(
      readTrades([
        { trade: 'CARPENTER', count: -1 },
        { trade: 'CARPENTER', count: TRADE_MAX + 1 },
        { trade: 'CARPENTER', count: 1.5 },
        { trade: 'CARPENTER' },
        { trade: 'ASTRONAUT', count: 2 },
      ]),
    ).toEqual([]);
    expect(readTrades([{ trade: 'CARPENTER', count: 2 }, { trade: 'CARPENTER', count: 0 }])).toEqual([{ trade: 'CARPENTER', count: 2 }]);
  });
});
