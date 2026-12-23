'use client';

import { useState } from 'react';

/**
 * A day's site photos in the Site log tab, with direct access (owner, 23 Dec 2026: "Can't select photos and share or
 * save. Need direct access for sharing"). Tick photos and Share or Save them, or open one full size and share or save
 * it from there. Share hands the files to the phone's or computer's share sheet (WhatsApp, mail, Drive…); where the
 * browser cannot share files, the photos are saved instead. The links are signed and short-lived, so the files are
 * fetched when the button is pressed.
 */

export interface SitePhotoItem {
  url: string | null;
  step: string | null;
  text: string | null;
  time: string;
  fromGallery: boolean;
}

const muted = 'text-[12.5px] text-[var(--muted)]';

const extOf = (type: string) => (type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('heic') ? 'heic' : 'jpg');

async function filesOf(photos: { url: string; name: string }[]): Promise<File[]> {
  return Promise.all(
    photos.map(async (p) => {
      const res = await fetch(p.url);
      if (!res.ok) throw new Error('fetch');
      const blob = await res.blob();
      return new File([blob], `${p.name}.${extOf(blob.type)}`, { type: blob.type || 'image/jpeg' });
    }),
  );
}

function save(files: File[]) {
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }
}

export function SitePhotos({ photos, day }: { photos: SitePhotoItem[]; day: string }) {
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const named = photos.map((p, i) => ({ url: p.url, name: `Site-photo-${day}-${i + 1}` }));
  const usable = (idx: number[]) => idx.map((i) => named[i]!).filter((p): p is { url: string; name: string } => Boolean(p.url));

  const run = async (idx: number[], how: 'share' | 'save') => {
    const list = usable(idx);
    if (!list.length) return;
    setBusy(true);
    setNote(null);
    try {
      const files = await filesOf(list);
      if (how === 'share' && typeof navigator.canShare === 'function' && navigator.canShare({ files })) {
        try {
          await navigator.share({ files });
        } catch (e) {
          if ((e as Error)?.name !== 'AbortError') throw e;
        }
      } else {
        if (how === 'share') setNote('This browser cannot share photos, so they were saved instead.');
        save(files);
      }
    } catch {
      setNote('The photos could not be fetched. Reload the page and try again (the links expire after a few minutes).');
    } finally {
      setBusy(false);
    }
  };

  const toggle = (i: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  const withUrl = photos.map((p, i) => (p.url ? i : -1)).filter((i) => i >= 0);
  const sel = [...picked].sort((a, b) => a - b);
  const btn = 'rounded-[8px] border border-[var(--s-rule-soft)] bg-[var(--surface,#fff)] px-2.5 py-1 text-[12.5px] font-medium disabled:opacity-50';

  return (
    <div className="flex flex-col gap-2">
      {withUrl.length ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="site-photo-bar">
          {sel.length ? (
            <>
              <span className="text-[12.5px] font-medium">{sel.length} selected</span>
              <button type="button" className={btn} disabled={busy} onClick={() => run(sel, 'share')}>
                Share
              </button>
              <button type="button" className={btn} disabled={busy} onClick={() => run(sel, 'save')}>
                Save
              </button>
              <button type="button" className={btn} disabled={busy} onClick={() => setPicked(new Set())}>
                Clear
              </button>
            </>
          ) : (
            <>
              <button type="button" className={btn} disabled={busy} onClick={() => setPicked(new Set(withUrl))}>
                Select all
              </button>
              <button type="button" className={btn} disabled={busy} onClick={() => run(withUrl, 'share')}>
                Share all
              </button>
              <button type="button" className={btn} disabled={busy} onClick={() => run(withUrl, 'save')}>
                Save all
              </button>
            </>
          )}
          {busy ? <span className={muted}>Getting the photos…</span> : null}
        </div>
      ) : null}
      {note ? <p className={`m-0 ${muted}`}>{note}</p> : null}
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5 p-0">
        {photos.map((p, i) => (
          <li key={i} className="flex flex-col gap-1">
            {p.url ? (
              <div className="relative">
                <button type="button" className="block w-full cursor-zoom-in p-0" onClick={() => setOpen(i)} aria-label={`Open photo ${i + 1} full size`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.url}
                    alt={`Site photo ${i + 1}`}
                    className={`aspect-[4/3] w-full rounded-[8px] bg-[var(--fill)] object-cover ${picked.has(i) ? 'outline outline-[3px] outline-offset-[-3px] outline-[var(--acc,#0a7)]' : ''}`}
                  />
                </button>
                <label className="absolute left-1.5 top-1.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/90 shadow" title="Select this photo">
                  <input type="checkbox" checked={picked.has(i)} onChange={() => toggle(i)} aria-label={`Select photo ${i + 1}`} className="h-4 w-4" />
                </label>
              </div>
            ) : (
              <span className="flex aspect-[4/3] w-full items-center justify-center rounded-[8px] bg-[var(--fill)] text-[12px] text-[var(--muted)]">Photo {i + 1}</span>
            )}
            {p.step ? <span className="text-[13px] font-semibold text-[var(--good)]">{p.step}</span> : null}
            <span className="text-[13.5px] leading-snug">{p.text ?? <span className="text-[var(--muted)]">No sentence</span>}</span>
            <span className={muted}>
              {p.time}
              {p.fromGallery ? ' · from gallery' : ''}
            </span>
          </li>
        ))}
      </ul>
      {open !== null && photos[open]?.url ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Photo ${open + 1}`}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/85 p-4"
          onClick={() => setOpen(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photos[open]!.url!} alt={`Site photo ${open + 1}`} className="max-h-[78vh] max-w-full rounded-[8px] object-contain" onClick={(e) => e.stopPropagation()} />
          {photos[open]!.text ? <p className="m-0 max-w-[640px] text-center text-[14px] text-white">{photos[open]!.text}</p> : null}
          <div className="flex flex-wrap justify-center gap-2" onClick={(e) => e.stopPropagation()}>
            <button type="button" className={btn} disabled={busy} onClick={() => run([open], 'share')}>
              Share
            </button>
            <button type="button" className={btn} disabled={busy} onClick={() => run([open], 'save')}>
              Save
            </button>
            {open > 0 && photos[open - 1]?.url ? (
              <button type="button" className={btn} onClick={() => setOpen(open - 1)}>
                ‹ Previous
              </button>
            ) : null}
            {photos[open + 1]?.url ? (
              <button type="button" className={btn} onClick={() => setOpen(open + 1)}>
                Next ›
              </button>
            ) : null}
            <button type="button" className={btn} onClick={() => setOpen(null)}>
              Close
            </button>
          </div>
          {busy ? <span className="text-[12.5px] text-white/80">Getting the photo…</span> : null}
          {note ? <span className="max-w-[640px] text-center text-[12.5px] text-white/80">{note}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
