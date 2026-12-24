import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * 24 Dec 2026: a supervisor's phone sat on "Sending…" for days. One photo
 * upload never answered, so the queue never moved on. Every request now has
 * a time limit, and the post after it still goes.
 */

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const post = (clientRef: string, postedAt: string, size = 10) => ({
  clientRef,
  projectId: 'p1',
  home: 'Home',
  kind: 'UPDATE' as const,
  reason: null,
  postedAt,
  photos: [{ key: 'k', blob: new Blob([new Uint8Array(size)], { type: 'image/jpeg' }), type: 'image/jpeg', takenAt: postedAt, fromGallery: false, lat: null, lng: null, voice: null }],
  voice: null,
  crew: [],
  ticks: [],
});

describe('the site outbox', () => {
  it('gives a file a minute plus 40 seconds a megabyte', async () => {
    const { uploadLimitMs } = await import('@/app/studio/site/lib/queue');
    expect(uploadLimitMs(0)).toBe(60_000);
    expect(uploadLimitMs(500_000)).toBe(100_000);
    expect(uploadLimitMs(3 * 1_048_576)).toBe(180_000);
  });

  it('stops waiting on an upload that never answers, and sends the next post', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url === '/api/studio/site/upload') return Promise.resolve(ok({ ok: true, path: `p/${Math.random()}`, url: 'https://storage/put' }));
      if (url === 'https://storage/put') {
        // The old post's photo (11 bytes) always hangs until it is cut off; the new one goes up.
        if ((init.body as Blob).size === 11)
          return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
        return Promise.resolve(new Response(null, { status: 200 }));
      }
      if (url === '/api/studio/site/post') return Promise.resolve(ok({ ok: true, post: { kind: 'UPDATE', photos: 1, crew: 0, ticked: 0, stage: null, customerFirst: 'A' } }));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const q = await import('@/app/studio/site/lib/queue');
    await q.enqueue(post('old', '2026-12-18T08:11:00Z', 11));
    await q.enqueue(post('new', '2026-12-20T06:40:00Z'));
    const run = q.flush();
    await vi.advanceTimersByTimeAsync(101_000);
    await run;
    const byRef = new Map((await q.listPosts()).map((p) => [p.clientRef, p]));
    expect(byRef.get('old')).toMatchObject({ status: 'waiting', error: 'timeout' });
    expect(byRef.get('new')).toMatchObject({ status: 'sent' });
  });
});
