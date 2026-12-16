import { describe, expect, it } from 'vitest';
import { storyFrames } from '@/modules/app/story';

describe('the photos of "Your home’s story"', () => {
  const log = (day: string, postedAt: string, urls: string[], corrections: { postedAt: string; photos: { url: string; takenAt: string }[] }[] = []) => ({
    day,
    postedAt,
    photos: urls.map((url) => ({ url, takenAt: postedAt })),
    corrections,
  });

  it('plays the daily site log and the older notes together, oldest first', () => {
    const frames = storyFrames({
      updates: [{ at: '2026-11-02T06:00:00Z', photos: ['note.jpg'] }],
      siteLogs: [
        log('2026-11-05', '2026-11-05T12:00:00Z', ['b.jpg', 'c.jpg'], [{ postedAt: '2026-11-05T14:00:00Z', photos: [{ url: 'd.jpg', takenAt: '2026-11-05T14:00:00Z' }] }]),
        log('2026-11-01', '2026-11-01T12:00:00Z', ['a.jpg']),
      ],
    });
    expect(frames.map((f) => f.src)).toEqual(['a.jpg', 'note.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
    expect(frames[0]!.day).toBe('2026-11-01');
  });

  it('counts an older note on its day in India', () => {
    expect(storyFrames({ updates: [{ at: '2026-11-01T20:00:00Z', photos: ['x.jpg'] }] })[0]!.day).toBe('2026-11-02');
  });

  it('is empty with no photos', () => {
    expect(storyFrames({ updates: [{ at: '2026-11-01T20:00:00Z', photos: [] }], siteLogs: [] })).toEqual([]);
  });
});
