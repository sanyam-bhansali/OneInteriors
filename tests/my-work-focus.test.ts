import { describe, expect, it } from 'vitest';
import { focusSources, inFocus, type WorkSource } from '@/modules/studio/my-work-rules';
import { parseHomePrefs } from '@/modules/studio/home-prefs';

const today = '2026-12-14';
const src = (key: string, kind: WorkSource['kind'], due = today): WorkSource => ({ key, kind, title: key, place: 'p', due, href: '/x' });

describe('My work focus (owner, 13 Dec 2026)', () => {
  const all = [
    src('pay', 'payment'),
    src('site', 'site'),
    src('snag', 'snag', '2026-12-10'),
    src('design', 'design'),
    src('follow', 'follow-up'),
    src('later', 'step', '2027-01-05'),
  ];

  it('accounts shows payments and counts the rest due now', () => {
    const f = focusSources(all, 'accounts', today, { missed: 40 });
    expect(f.shown.map((s) => s.key)).toEqual(['pay']);
    /* site, snag (missed), design, follow-up, and the 40 unfetched follow-ups; the step next month is not counted */
    expect(f.other).toBe(4 + 40);
    expect(f.hidden).toEqual({});
  });

  it('execution shows site work, steps and snags', () => {
    const f = focusSources(all, 'execution', today);
    expect(f.shown.map((s) => s.key)).toEqual(['site', 'snag', 'later']);
    expect(f.other).toBe(3);
  });

  it('sales keeps the unfetched follow-up counts', () => {
    const f = focusSources(all, 'sales', today, { today: 3 });
    expect(f.shown.map((s) => s.key)).toEqual(['follow']);
    expect(f.hidden).toEqual({ today: 3 });
  });

  it('everything changes nothing', () => {
    const f = focusSources(all, 'all', today, { soon: 2 });
    expect(f.shown).toHaveLength(all.length);
    expect(f.other).toBe(0);
    expect(f.hidden).toEqual({ soon: 2 });
    expect(inFocus('task', 'all')).toBe(true);
  });

  it('a saved focus is read, anything else is everything', () => {
    expect(parseHomePrefs({ focus: 'accounts' }).focus).toBe('accounts');
    expect(parseHomePrefs({ focus: 'money' }).focus).toBe('all');
    expect(parseHomePrefs(null).focus).toBe('all');
  });
});
