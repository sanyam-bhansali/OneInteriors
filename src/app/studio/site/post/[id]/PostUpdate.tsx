'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { Lang } from '@/modules/i18n/site';
import type { PostContext } from '@/modules/project/site-log';
import { BackIcon, CameraIcon, CheckIcon, CloudIcon, EyeIcon } from '../../icons';
import { enqueue, newClientRef, type QueuedCrew } from '../../lib/queue';
import { readyPhoto, wherePhoneIs } from '../../lib/photo';
import { canUseSiteCamera, SiteCamera } from '../../lib/SiteCamera';
import { useOnline, useOutbox } from '../../lib/useOutbox';
import { CREW_ROLES, errorWords, siteWords, type SiteT } from '../../words';
import { TRADE_MAX, TRADE_WORDS, TRADES, type TradeName } from '@/modules/project/site-log-rules';

/**
 * Post today's update, in the brief's order: photos with a typed line under
 * each (and "Anything else"), who is on site, what got done, what the
 * customer will read, Post. Typed, not spoken (owner, 6 Dec 2026: "change
 * audio option to text").
 *
 * What got done is the plan's steps (the step tracker,
 * docs/studio-workspace/STEP-TRACKER.md), grouped by stage and group.
 * Ticking a step opens its own photo slot: one or more photos that show it
 * done (owner, 6 Dec 2026: "on every what is done step allow multiple
 * images") and the sentence the customer reads, typed. The step's first
 * photo carries the tick and the sentence; the rest go with the post. The
 * preview shows "Done: {step}" with that sentence. Post waits until every
 * ticked step has both; the server refuses a tick without them anyway.
 *
 * Forgiving on purpose: a removed photo has Undo, and Post waits five
 * seconds with an Undo before the post is saved. Once saved it is on the
 * phone (IndexedDB) and sends itself — "Waiting to send" → "Sent" — whatever
 * the signal does (lib/queue.ts).
 */

interface Shot {
  key: string;
  url: string;
  blob: Blob;
  type: string;
  takenAt: string;
  fromGallery: boolean;
  lat: number | null;
  lng: number | null;
  room: string | null;
  /** The step this photo shows done; null for a general photo. */
  stepId: string | null;
  /** What the customer reads under it, typed. On a step, the step's first photo holds the step's sentence. */
  typed: string | null;
}

const OTHER = 'other';
const MAX_SHOTS = 12;
/** What the customer reads under a photo. Matches site-log-rules.ts. */
const sentenceOf = (s: Shot): string => s.typed?.trim() || '';

const SINCE = ['08:00', '09:00', '10:00', '11:00', '12:00', '14:00'];
const UNDO_MS = 5000;

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export function PostUpdate({ context: c, lang }: { context: PostContext; lang: Lang }) {
  const t = siteWords(lang);
  const online = useOnline();
  const [shots, setShots] = useState<Shot[]>([]);
  /** "Anything else": the note not about any one photo, typed. */
  const [other, setOther] = useState('');
  const [busyPhoto, setBusyPhoto] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<false | 'bad'>(false);
  const [removed, setRemoved] = useState<{ shot: Shot; at: number } | null>(null);
  const [crew, setCrew] = useState<Set<string>>(new Set());
  /** Who came, by trade: 0 = not ticked (owner, 5 Dec 2026). */
  const [trades, setTrades] = useState<Partial<Record<TradeName, number>>>({});
  const [newcomers, setNewcomers] = useState<{ name: string; role: string; save: boolean }[]>([]);
  const [since, setSince] = useState<string | null>(null);
  const [manual, setManual] = useState<Record<string, boolean>>({});
  const [countdown, setCountdown] = useState<number | null>(null);
  const [sentRef, setSentRef] = useState<string | null>(null);
  const where = useRef<{ lat: number; lng: number } | null>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  /** The in-app camera is open (low-memory phones lost photos in the phone's camera app, 18 Dec 2026). */
  const [inAppCamera, setInAppCamera] = useState(false);
  /** Which step the next picked photo is for (null = a general photo). */
  const target = useRef<string | null>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => {
    void wherePhoneIs().then((p) => (where.current = p));
    const made = urls.current;
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  /* ---------------------------------------------------------- photos */

  /** Photos into the post (up to 12 in all): general ones, or more photos of a ticked step. */
  const addFiles = async (files: FileList | null, viaGallery: boolean) => {
    const stepId = target.current;
    target.current = null;
    if (!files?.length) return;
    setBusyPhoto(stepId ?? OTHER);
    setPhotoError(false);
    /* Owner, 10 Dec 2026: location is not required until the store apps are out. Saved with the photo when the phone gives it. */
    const pos = where.current ?? (await wherePhoneIs());
    if (pos) where.current = pos;
    for (const file of Array.from(files).slice(0, MAX_SHOTS)) {
      try {
        const ready = await readyPhoto(file, viaGallery);
        const url = URL.createObjectURL(ready.blob);
        urls.current.push(url);
        const key = newClientRef();
        const shot: Shot = { key, url, ...ready, lat: pos?.lat ?? null, lng: pos?.lng ?? null, room: null, stepId, typed: null };
        setShots((list) => [...list, shot].slice(0, MAX_SHOTS));
      } catch {
        setPhotoError('bad');
      }
    }
    setBusyPhoto(null);
  };

  const pickPhoto = (stepId: string | null) => {
    target.current = stepId;
    if (canUseSiteCamera()) setInAppCamera(true);
    else cameraInput.current?.click();
  };
  /** A photo from the in-app camera: one at a time, then back to the form. */
  const onInAppShot = (file: File) => {
    setInAppCamera(false);
    const dt = new DataTransfer();
    dt.items.add(file);
    void addFiles(dt.files, false);
  };
  const phoneCamera = () => {
    setInAppCamera(false);
    cameraInput.current?.click();
  };
  const closeCamera = () => {
    setInAppCamera(false);
    target.current = null;
  };

  const removeShot = (key: string) => {
    const shot = shots.find((s) => s.key === key);
    if (!shot) return;
    setShots((list) => {
      const rest = list.filter((s) => s.key !== key);
      // The step's sentence lives on its first photo: when that one goes, the next photo of the step keeps it.
      if (!shot.stepId || !shot.typed) return rest;
      const next = rest.find((s) => s.stepId === shot.stepId);
      return next && !next.typed ? rest.map((s) => (s.key === next.key ? { ...s, typed: shot.typed } : s)) : rest;
    });
    setRemoved({ shot, at: Date.now() });
  };
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), 6000);
    return () => clearTimeout(timer);
  }, [removed]);

  const setRoom = (key: string, room: string | null) => setShots((list) => list.map((s) => (s.key === key ? { ...s, room } : s)));

  const setTyped = (key: string, typed: string) => setShots((list) => list.map((s) => (s.key === key ? { ...s, typed } : s)));

  /* ---------------------------------------------------------- ticks */

  const isOn = (id: string) => manual[id] === true;
  const openItems = c.items.filter((i) => !i.done);
  const doneItems = c.items.filter((i) => i.done);
  const onItems = c.canTick ? openItems.filter((i) => isOn(i.id)) : [];
  /** A step's photos, in the order taken; the first carries the tick and the sentence. */
  const photosOf = (id: string) => shots.filter((s) => s.stepId === id);
  const stepShot = (id: string) => photosOf(id)[0] ?? null;
  /* A ticked step needs a photo and a typed sentence. */
  const stepReady = (id: string) => {
    const s = stepShot(id);
    return !!s && sentenceOf(s).length > 0;
  };
  const missing = onItems.filter((i) => !stepReady(i.id));
  const generalShots = shots.filter((s) => !s.stepId);
  const stepShots = onItems.flatMap((i) => photosOf(i.id));
  /** What is posted, in order: the general photos, then each ticked step's photos. */
  const posted = [...generalShots, ...stepShots];
  const ticks = onItems
    .filter((i) => stepShot(i.id))
    .map((i) => ({ itemId: i.id, source: 'TICK' as const, photoIndex: posted.indexOf(stepShot(i.id)!) }));

  /* ---------------------------------------------------------- post */

  const sentences = [...generalShots.map((s) => sentenceOf(s)), other.trim()].filter((s) => s.length > 0);
  const hasSomething = posted.length > 0 || other.trim().length > 0;
  const canPost = hasSomething && missing.length === 0 && busyPhoto === null;

  const save = async () => {
    const clientRef = newClientRef();
    const arrivedAt = since ? new Date(`${istToday()}T${since}:00+05:30`).toISOString() : null;
    const people: QueuedCrew[] = [
      ...[...crew].map((id) => ({ crewMemberId: id, arrivedAt })),
      ...newcomers.map((n) => ({ crewMemberId: null, name: n.name, role: n.role, arrivedAt, save: n.save })),
    ];
    const note = other.trim();
    await enqueue({
      clientRef,
      projectId: c.projectId,
      home: c.home,
      kind: 'UPDATE',
      reason: null,
      postedAt: new Date().toISOString(),
      photos: posted.map((s) => ({
        key: s.key,
        blob: s.blob,
        type: s.type,
        takenAt: s.takenAt,
        fromGallery: s.fromGallery,
        lat: s.lat,
        lng: s.lng,
        voice: null,
        // Typed: what the customer reads.
        text: s.typed?.trim() ? s.typed.trim() : null,
      })),
      voice: note ? { customerText: note } : null,
      crew: people,
      // A ticked trade may be 0 (owner, 6 Dec 2026: "keep option of 0 carpenter").
      trades: TRADES.filter((k) => trades[k] !== undefined).map((k) => ({ trade: k, count: trades[k]! })),
      ticks,
    });
    setSentRef(clientRef);
  };
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  /* Leaving, locking the phone or closing the app during the five seconds posts it at once: it was lost before (16 Dec 2026). */
  const waiting = useRef(false);
  useEffect(() => {
    waiting.current = countdown !== null;
  }, [countdown]);
  useEffect(() => {
    const flush = () => {
      if (!waiting.current) return;
      waiting.current = false;
      setCountdown(null);
      void saveRef.current();
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hidden);
      flush();
    };
  }, []);

  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      waiting.current = false;
      setCountdown(null);
      void saveRef.current();
      return;
    }
    const timer = setTimeout(() => setCountdown((n) => (n === null ? null : n - 1)), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  if (sentRef) return <Posted clientRef={sentRef} c={c} t={t} local={{ photos: posted.length, crew: crew.size + newcomers.length, ticked: ticks.length }} />;

  const langName = t(`lang.${c.customerLang}`);
  const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const locale = lang === 'en' ? 'en-IN' : `${lang}-IN`;
  const dateLine = new Date().toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  /* The steps, in plan order, under "Stage · Group" headings. */
  const groups: { head: string; items: PostContext['items'] }[] = [];
  for (const it of openItems) {
    const head = `${it.stage} · ${it.group}`;
    const last = groups[groups.length - 1];
    if (last && last.head === head) last.items.push(it);
    else groups.push({ head, items: [it] });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100dvh' }}>
      <div className="st-backhead">
        <Link href="/studio/site" aria-label={t('post.back')}>
          <BackIcon />
        </Link>
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h1>{t('post.h1')}</h1>
          <span className="sub">
            {c.home} · {dateLine}
          </span>
        </div>
      </div>

      <div className="st-page" style={{ flex: 1, paddingTop: 8, gap: 12 }}>
        {c.today ? (
          <p className="st-info">
            {t('post.adding', { time: new Date(c.today.postedAt).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }), customer: c.customerFirst })}
          </p>
        ) : null}

        {/* 1 · Photos */}
        <section aria-labelledby="h-photos" className="st-sec">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <h2 id="h-photos">{t('s1.h')}</h2>
            <span className="hint">{t('s1.sub')}</span>
          </div>

          {generalShots.map((s, i) => (
            <div key={s.key} className="st-photo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.url} alt={t('photo.n', { n: i + 1 })} />
              <div className="body">
                <div className="st-meta" style={{ justifyContent: 'space-between' }}>
                  <span className="room">
                    {s.room ?? t('photo.n', { n: i + 1 })} · <span className="mono">{time(s.takenAt)}</span>
                  </span>
                  <button type="button" onClick={() => removeShot(s.key)} className="st-link" style={{ minHeight: 32, fontSize: 13 }}>
                    {t('photo.remove')}
                  </button>
                </div>
                {s.fromGallery ? <span className="st-warn">{t('photo.galleryTag')}</span> : null}
                {c.rooms.length ? (
                  <div role="group" aria-label={t('photo.room')} className="st-scroll">
                    {c.rooms.map((room) => (
                      <button key={room} type="button" aria-pressed={s.room === room} onClick={() => setRoom(s.key, s.room === room ? null : room)} className="st-chip sm" style={{ minHeight: 34, fontSize: 13, background: s.room === room ? undefined : 'var(--paper)' }}>
                        {room}
                      </button>
                    ))}
                  </div>
                ) : null}
                <textarea rows={2} maxLength={300} value={s.typed ?? ''} onChange={(e) => setTyped(s.key, e.target.value)} placeholder={t('photo.textPh')} aria-label={t('photo.text', { customer: c.customerFirst })} className="st-textarea" />
              </div>
            </div>
          ))}

          {removed ? (
            <div role="status" className="st-toast">
              <span>{t('photo.removed')}</span>
              <button
                type="button"
                onClick={() => {
                  setShots((list) => [...list, removed.shot].slice(0, MAX_SHOTS));
                  setRemoved(null);
                }}
              >
                {t('undo')}
              </button>
            </div>
          ) : null}

          {generalShots.length === 0 ? <span className="hint">{t('photo.corner')}</span> : null}
          <div style={{ display: 'grid', gap: 8 }}>
            <button type="button" onClick={() => pickPhoto(null)} disabled={busyPhoto !== null || shots.length >= MAX_SHOTS} className="st-big" style={{ minHeight: 52, fontSize: 15, borderRadius: 14 }}>
              <CameraIcon size={20} />
              {busyPhoto === OTHER ? t('photo.working') : generalShots.length === 0 ? t('photo.first') : t('photo.another')}
            </button>
          </div>
          {photoError ? <p className="st-bad-t" style={{ margin: 0, fontSize: 14 }}>{t('photo.bad')}</p> : null}
          {inAppCamera ? <SiteCamera lang={lang} onShot={onInAppShot} onPhoneCamera={phoneCamera} onClose={closeCamera} /> : null}
          <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void addFiles(e.target.files, false).then(() => (e.target.value = ''))} />

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, fontWeight: 500, color: 'var(--muted)' }}>
            {t('other.label', { customer: c.customerFirst })}
            <textarea rows={2} maxLength={300} value={other} onChange={(e) => setOther(e.target.value)} placeholder={t('other.ph')} className="st-textarea" />
          </label>
        </section>

        {/* 2 · Crew */}
        <section aria-labelledby="h-crew" className="st-sec">
          <h2 id="h-crew">{t('s2.h')}</h2>
          <TradeCounts projectId={c.projectId} lang={lang} value={trades} onChange={setTrades} t={t} />
          {c.crew.length === 0 && newcomers.length === 0 ? <span className="hint">{t('crew.none')}</span> : null}
          <div role="group" aria-labelledby="h-crew" className="st-chips">
            {c.crew.map((m) => {
              const on = crew.has(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setCrew((set) => {
                      const next = new Set(set);
                      if (on) next.delete(m.id);
                      else next.add(m.id);
                      return next;
                    })
                  }
                  className="st-chip"
                >
                  {on ? <CheckIcon /> : null}
                  {m.name} · {m.role}
                </button>
              );
            })}
            {newcomers.map((n, i) => (
              <button key={`new-${i}`} type="button" aria-pressed onClick={() => setNewcomers((list) => list.filter((_, j) => j !== i))} className="st-chip">
                <CheckIcon />
                {n.name} · {t(`role.${n.role as (typeof CREW_ROLES)[number]}`)}
              </button>
            ))}
            <AddCrew t={t} canSave={c.canSaveCrew} onAdd={(n) => setNewcomers((list) => [...list, n])} />
          </div>
          {crew.size + newcomers.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="hint" style={{ fontSize: 14 }}>
                {t('crew.since')}
              </span>
              <div role="radiogroup" aria-label={t('crew.since')} className="st-chips">
                {SINCE.map((hhmm) => (
                  <button key={hhmm} type="button" role="radio" aria-checked={since === hhmm} onClick={() => setSince(since === hhmm ? null : hhmm)} className="st-chip sm mono">
                    {Number(hhmm.slice(0, 2)) > 12 ? `${Number(hhmm.slice(0, 2)) - 12} pm` : `${Number(hhmm.slice(0, 2))} ${hhmm === '12:00' ? 'pm' : 'am'}`}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </section>

        {/* 3 · What got done: each ticked step gets its own photo and sentence */}
        <section aria-labelledby="h-done" className="st-sec" style={{ gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <h2 id="h-done">{t('s3.h')}</h2>
            {openItems.length && c.canTick ? <span className="hint">{t('s3.sub')}</span> : null}
          </div>
          {openItems.length === 0 ? <span className="hint">{t('s3.none')}</span> : null}
          {c.canTick
            ? groups.map((g) => (
                <div key={g.head} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <span className="st-group">{g.head}</span>
                  {g.items.map((item) => {
                    const on = isOn(item.id);
                    const photos = on ? photosOf(item.id) : [];
                    return (
                      <div key={item.id} className={`st-step${on ? ' on' : ''}`}>
                        <button type="button" role="checkbox" aria-checked={on} onClick={() => setManual((m) => ({ ...m, [item.id]: !on }))} className="st-tick">
                          <span aria-hidden="true" className="box">
                            {on ? <CheckIcon size={16} /> : null}
                          </span>
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                            <span style={{ fontSize: 15, fontWeight: 500 }}>{item.label}</span>
                          </span>
                        </button>
                        {on ? (
                          <StepSlot
                            photos={photos}
                            busy={busyPhoto === item.id}
                            // No photo past the post's 12.
                            blocked={(busyPhoto !== null && busyPhoto !== item.id) || shots.length >= MAX_SHOTS}
                            onCamera={() => pickPhoto(item.id)}
                            onRemove={removeShot}
                            onTyped={(v) => photos[0] && setTyped(photos[0].key, v)}
                            t={t}
                            c={c}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ))
            : null}
          {c.snagsOpen > 0 && c.canTick ? <span className="hint">{c.snagsOpen === 1 ? t('tick.snags1') : t('tick.snags', { n: c.snagsOpen })}</span> : null}
          {doneItems.length ? (
            <span className="hint">
              {t('tick.earlier')}: {doneItems.length}
            </span>
          ) : null}
        </section>

        {/* 4 · Preview */}
        <section aria-labelledby="h-reads" className="st-sec" style={{ gap: 8 }}>
          <span id="h-reads" className="st-reads">
            <EyeIcon size={15} />
            {t('s4.h', { customer: c.customerFirst, lang: langName })}
          </span>
          {sentences.length || onItems.length ? (
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {sentences.map((s, i) => (
                <li key={`s-${i}`} style={{ fontSize: 15, lineHeight: 1.45 }}>
                  {s}
                </li>
              ))}
              {onItems.map((item) => {
                const shot = stepShot(item.id);
                const said = shot ? sentenceOf(shot) : '';
                return (
                  <li key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 15, fontWeight: 600 }}>
                      {t('step.done', { step: item.label })}
                      {shot ? <span className="st-line" style={{ fontWeight: 400 }}> · {time(shot.takenAt)}</span> : null}
                    </span>
                    <span style={{ fontSize: 15, lineHeight: 1.45, color: said ? undefined : 'var(--muted)' }}>{said || t('step.need1')}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="st-line" style={{ margin: 0, fontSize: 15 }}>
              {t('s4.empty')}
            </p>
          )}
          <span className="hint">{t('s4.note')}</span>
        </section>
      </div>

      <div className="st-bottom">
        {countdown !== null ? (
          <div className="row">
            <span role="status" className="st-info" style={{ flex: 1, minHeight: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600 }}>
              {t('post.posting', { s: countdown })}
            </span>
            <button type="button" onClick={() => setCountdown(null)} className="st-fill" style={{ minHeight: 60, padding: '0 20px' }}>
              {t('undo')}
            </button>
          </div>
        ) : (
          <button type="button" disabled={!canPost} onClick={() => setCountdown(UNDO_MS / 1000)} className="st-big pill">
            {!online ? <CloudIcon /> : null}
            {missing.length ? t('step.need', { n: missing.length }) : !hasSomething ? t('post.needPhoto') : t('post.btn')}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Under a ticked step: its photos (one or more, owner 6 Dec 2026), the
 * sentence the customer reads, typed, and the customer's "Done: {step}"
 * line in the preview below.
 */
function StepSlot({
  photos,
  busy,
  blocked,
  onCamera,
  onRemove,
  onTyped,
  t,
  c,
}: {
  photos: Shot[];
  busy: boolean;
  blocked: boolean;
  onCamera: () => void;
  onRemove: (key: string) => void;
  onTyped: (v: string) => void;
  t: SiteT;
  c: PostContext;
}) {
  const first = photos[0];
  return (
    <div className="st-slot">
      {first ? null : (
        <span className="hint" style={{ fontSize: 14, color: 'var(--text2)' }}>
          {t('step.photo')}
        </span>
      )}
      {photos.map((shot, i) => (
        <div key={shot.key} className="st-photo" style={{ background: 'transparent', padding: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shot.url} alt={t('photo.n', { n: i + 1 })} />
          <div className="body">
            {shot.fromGallery ? <span className="st-warn">{t('photo.galleryTag')}</span> : null}
            <div className="st-meta">
              <button type="button" onClick={() => onRemove(shot.key)} className="st-redo" style={{ background: 'var(--fill)' }}>
                {t('photo.remove')}
              </button>
            </div>
          </div>
        </div>
      ))}
      <button type="button" onClick={onCamera} disabled={busy || blocked} className={first ? 'st-fill' : 'st-big'} style={first ? { minHeight: 44 } : { minHeight: 52, fontSize: 15, borderRadius: 14 }}>
        <CameraIcon size={first ? 18 : 20} />
        {busy ? t('photo.working') : first ? t('step.more') : t('step.take')}
      </button>
      {first ? (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, fontWeight: 500, color: 'var(--muted)' }}>
          {t('step.sentence', { customer: c.customerFirst })}
          <textarea rows={2} maxLength={300} value={first.typed ?? ''} onChange={(e) => onTyped(e.target.value)} placeholder={t('step.sentencePh')} className="st-textarea" />
        </label>
      ) : null}
    </div>
  );
}

/**
 * Who came, by trade (owner, 5 Dec 2026): a tick and how many for each trade,
 * and "Too few — alert office" on a ticked trade, sent at once to the office
 * and the project's team (/api/studio/site/alert), not with the post.
 */
function TradeCounts({
  projectId,
  lang,
  value,
  onChange,
  t,
}: {
  projectId: string;
  lang: string;
  value: Partial<Record<TradeName, number>>;
  onChange: (next: Partial<Record<TradeName, number>>) => void;
  t: SiteT;
}) {
  const [alerts, setAlerts] = useState<Partial<Record<TradeName, 'sending' | 'sent' | 'failed'>>>({});
  const word = (k: TradeName) => TRADE_WORDS[k][lang === 'hi' ? 'hi' : lang === 'mr' ? 'mr' : 'en'];
  const set = (k: TradeName, n: number) => onChange({ ...value, [k]: Math.max(0, Math.min(TRADE_MAX, n)) });
  const alert = async (k: TradeName) => {
    setAlerts((a) => ({ ...a, [k]: 'sending' }));
    try {
      const res = await fetch('/api/studio/site/alert', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId, trade: k, present: value[k] ?? 0 }),
      });
      const json = (await res.json()) as { ok?: boolean };
      setAlerts((a) => ({ ...a, [k]: json.ok ? 'sent' : 'failed' }));
    } catch {
      setAlerts((a) => ({ ...a, [k]: 'failed' }));
    }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span className="hint">{t('trade.hint')}</span>
      {TRADES.map((k) => {
        const n = value[k] ?? 0;
        // Ticked = counted, and the count may be 0: "0 carpenters today" with its alert (owner, 6 Dec 2026).
        const on = value[k] !== undefined;
        const a = alerts[k];
        return (
          <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 0', borderTop: '1px solid var(--fill)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, minHeight: 44, fontSize: 16 }}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(e) => {
                    if (e.target.checked) set(k, 1);
                    else {
                      const next = { ...value };
                      delete next[k];
                      onChange(next);
                    }
                  }}
                  style={{ width: 22, height: 22 }}
                />
                {word(k)}
              </label>
              {on ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button type="button" aria-label={`${t('trade.less')} · ${word(k)}`} onClick={() => set(k, n - 1)} disabled={n === 0} className="st-chip sm" style={{ minWidth: 44, justifyContent: 'center' }}>
                    −
                  </button>
                  <span aria-live="polite" style={{ minWidth: 26, textAlign: 'center', fontSize: 18, fontWeight: 600 }}>
                    {n}
                  </span>
                  <button type="button" aria-label={`${t('trade.more')} · ${word(k)}`} onClick={() => set(k, n + 1)} className="st-chip sm" style={{ minWidth: 44, justifyContent: 'center' }}>
                    +
                  </button>
                </div>
              ) : null}
            </div>
            {on ? (
              <button
                type="button"
                disabled={a === 'sending' || a === 'sent'}
                onClick={() => void alert(k)}
                className="st-fill"
                style={{ minHeight: 44, fontSize: 14, color: a === 'sent' ? 'var(--good)' : 'var(--bad)' }}
              >
                {a === 'sending' ? t('trade.alerting') : a === 'sent' ? t('trade.alerted') : a === 'failed' ? t('trade.alertFail') : `${t('trade.alert')} · ${word(k)}`}
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** "+ Add someone": a name, a tap on what they do. Saved to the crew list only by those who manage it. */
function AddCrew({ t, canSave, onAdd }: { t: SiteT; canSave: boolean; onAdd: (n: { name: string; role: string; save: boolean }) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<string>(CREW_ROLES[0]);
  const [keep, setKeep] = useState(true);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="st-chip add">
        {t('crew.add')}
      </button>
    );
  }
  return (
    <div className="st-said-box" style={{ width: '100%', gap: 10 }}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14, color: 'var(--muted)' }}>
        {t('crew.name')}
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" className="st-input" />
      </label>
      <div role="radiogroup" aria-label={t('crew.role')} className="st-chips">
        {CREW_ROLES.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={role === r} onClick={() => setRole(r)} className="st-chip sm" style={role === r ? undefined : { background: 'var(--paper)' }}>
            {t(`role.${r}`)}
          </button>
        ))}
      </div>
      {canSave ? (
        <label style={{ display: 'flex', minHeight: 44, alignItems: 'center', gap: 10, fontSize: 15 }}>
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} style={{ width: 24, height: 24, accentColor: 'var(--acc)' }} />
          {t('crew.keep')}
        </label>
      ) : null}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
        <button
          type="button"
          disabled={name.trim().length < 2}
          onClick={() => {
            onAdd({ name: name.trim(), role, save: canSave && keep });
            setName('');
            setOpen(false);
          }}
          className="st-big"
          style={{ minHeight: 52, fontSize: 16, borderRadius: 14 }}
        >
          {t('crew.save')}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="st-link">
          {t('cancel')}
        </button>
      </div>
    </div>
  );
}

/** After Post: saved on the phone → sent, and what changed in the customer's app. */
function Posted({ clientRef, c, t, local }: { clientRef: string; c: PostContext; t: SiteT; local: { photos: number; crew: number; ticked: number } }) {
  const posts = useOutbox();
  const p = posts.find((x) => x.clientRef === clientRef);
  const sent = p?.status === 'sent';
  const failed = p?.status === 'failed';
  const r = p?.result;
  return (
    <div className="st-page" style={{ padding: '40px 20px', gap: 22 }}>
      <span aria-hidden="true" className="st-done-mark" style={{ background: sent ? 'var(--good-s)' : failed ? 'var(--bad-s)' : 'var(--warn-s)' }}>
        {sent ? <CheckIcon size={30} /> : <CloudIcon size={30} />}
      </span>
      <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h2 className="st-h2big">{sent ? t('done.sent.h', { customer: c.customerFirst }) : t('done.saved.h')}</h2>
        <p className="st-line" style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
          {failed
            ? t('queue.failed', { error: errorWords(t, p?.error ?? undefined) })
            : sent
              ? `${t('done.line', { photos: r?.photos ?? local.photos, crew: r?.crew ?? local.crew, ticked: r?.ticked ?? local.ticked })}${r?.stage ? ` · ${r.stage}` : ''}.`
              : `${p?.status === 'sending' ? t('queue.sending') : t('queue.waiting')}. ${t('done.saved.p', { customer: c.customerFirst })}`}
        </p>
      </div>
      <div className="st-sec" style={{ gap: 10 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{t('done.where', { customer: c.customerFirst })}</span>
        <span style={{ fontSize: 15 }}>{t('done.where2')}</span>
        <span className="hint">{t('done.fix')}</span>
      </div>
      <Link href="/studio/site" className="st-big pill">
        {t('post.back')}
      </Link>
    </div>
  );
}
