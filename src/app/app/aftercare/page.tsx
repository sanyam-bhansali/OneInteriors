'use client';

/**
 * After the handover (owner, 20 Nov 2026; docs/studio-os/AFTERCARE.md): a
 * Warranty claim and a Service visit, side by side, always open. On submit
 * the server checks the project is 100% paid first ("Please clear your
 * payments first" with the amount), then:
 *
 * - Warranty claim: an area, a line, photos. Decided automatically from the
 *   warranty's coverage list and the photos: covered opens a warranty snag;
 *   not covered says so and offers a service visit.
 * - Service visit: a category with the studio's visiting charge, a 2-hour
 *   slot from 5 days ahead, paid on Razorpay; booked once paid.
 *
 * Same API as the Expo app (/api/app/v1/aftercare).
 */

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLang, useSiteT } from '@/components/app/i18n';
import { CameraIcon, Frame, Tabs } from '@/components/app/ui';
import { useMyProject } from '@/components/app/useMyProject';
import { shrinkImage } from '@/lib/shrink-image';
import { formatINR } from '@/lib/money';
import { AFTERCARE_WORDS, labelIn, localeOf } from '@/modules/app/client-words';
import type { Lang } from '@/modules/i18n/site';

interface View {
  projectId: string;
  studio: string;
  owner: boolean;
  warranty: { open: boolean; message: string | null; endsOn: string | null; areas: { key: string; label: string }[] };
  service: { ready: boolean; free: boolean; freeUntil: string | null; categories: { key: string; label: string; chargePaise: number; listPaise: number | null }[]; days: { date: string; label: string; slots: { start: string; label: string; left: number }[] }[] };
  requests: { id: string; category: string; when: string; chargePaise: number; listPaise: number | null; state: 'held' | 'booked' | 'done' | 'expired' | 'cancelled'; payUrl: string | null; note: string | null; refunded: boolean }[];
  claims: { id: string; at: string; covered: boolean; area: string; snagId: string | null }[];
}

type Note = { ok: boolean; text: string; pending?: number | null } | null;

/** "2027-12-16" or a timestamp as "16 Dec 2027", in the chosen language. */
const dateIn = (lang: Lang, at: string, year = true) =>
  new Date(at.length === 10 ? `${at}T00:00:00+05:30` : at).toLocaleDateString(localeOf(lang), { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata', ...(year ? { year: 'numeric' } : {}) });

async function post(path: string, form: FormData): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  try {
    const res = await fetch(path, { method: 'POST', credentials: 'same-origin', body: form });
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    return { ok: res.ok, body };
  } catch {
    return { ok: false, body: { offline: true } };
  }
}

export default function Aftercare() {
  const lang = useLang();
  const t = useSiteT(AFTERCARE_WORDS);
  const mine = useMyProject();
  const projectId = mine.state === 'real' ? mine.project.id : null;
  const [view, setView] = useState<View | null>(null);
  const [closed, setClosed] = useState<{ said: string | null; offline: boolean } | null>(null);
  const [tab, setTab] = useState<'warranty' | 'service'>('warranty');
  const [note, setNote] = useState<Note>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (note) noteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [note]);

  const load = useCallback(async () => {
    if (!projectId) return;
    try {
      const res = await fetch(`/api/app/v1/aftercare?projectId=${encodeURIComponent(projectId)}`, { credentials: 'same-origin' });
      const body = (await res.json().catch(() => null)) as (View & { error?: string }) | null;
      if (res.ok && body) setView(body);
      else setClosed({ said: body?.error ?? null, offline: false });
    } catch {
      setClosed({ said: null, offline: true });
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const visit = new URLSearchParams(window.location.search).get('visit');
    if (visit === 'booked') {
      setTab('service');
      setNote({ ok: true, text: t('paidBooked') });
    } else if (visit === 'not-paid') {
      setTab('service');
      setNote({ ok: false, text: t('notPaid') });
    }
  }, [t]);

  if (mine.state === 'loading') return <Frame>{null}</Frame>;

  return (
    <Frame>
      <header className="oa-page-head">
        <span className="oa-meta">{t('meta')}</span>
        <h1>{t('h1')}</h1>
      </header>
      <main className="oa-body">
        {mine.state !== 'real' ? (
          <p className="oa-note">{t('before')}</p>
        ) : closed ? (
          <p className="oa-note">{closed.offline ? t('offline') : (closed.said ?? t('notOpen'))}</p>
        ) : !view ? null : (
          <>
            <div className="oa-chips">
              <button type="button" className="oa-chip" aria-pressed={tab === 'warranty'} onClick={() => setTab('warranty')}>
                {t('tab.warranty')}
              </button>
              <button type="button" className="oa-chip" aria-pressed={tab === 'service'} onClick={() => setTab('service')}>
                {t('tab.service')}
              </button>
            </div>
            {note ? (
              <div ref={noteRef} className={note.ok ? 'oa-toast' : 'oa-note'} role="status" style={note.ok ? undefined : { color: 'var(--accent-ink)' }}>
                {note.text}
                {note.pending !== undefined ? (
                  <>
                    {' '}
                    <Link href="/app/project" style={{ textDecoration: 'underline' }}>
                      {t('seePayments')}
                    </Link>
                  </>
                ) : null}
              </div>
            ) : null}
            {tab === 'warranty' ? (
              <WarrantyClaim
                view={view}
                onResult={(n, toService) => {
                  setNote(n);
                  if (toService) setTab('service');
                  void load();
                }}
              />
            ) : (
              <ServiceVisit
                view={view}
                onResult={(n) => {
                  setNote(n);
                  void load();
                }}
              />
            )}
            {view.requests.length > 0 ? (
              <section aria-label={t('visits')} style={{ display: 'grid', gap: 8 }}>
                <p className="oa-meta" style={{ margin: 0 }}>
                  {t('visits')}
                </p>
                {view.requests.map((r) => (
                  <div key={r.id} className="oa-card" style={{ padding: 14 }}>
                    <b style={{ fontSize: 16 }}>{labelIn(lang, r.category)}</b>
                    <p style={{ margin: '4px 0 0', font: '400 13px var(--mono)', color: 'var(--ink-2)' }}>
                      {r.when} · <Price paise={r.chargePaise} list={r.listPaise} /> · {t(`state.${r.state}`)}
                      {r.refunded ? ` · ${t('refunded')}` : ''}
                    </p>
                    {r.note ? <p style={{ margin: '6px 0 0', fontSize: 14.5, lineHeight: 1.45 }}>{r.note}</p> : null}
                    {r.payUrl ? (
                      <a className="oa-cta" style={{ marginTop: 10 }} href={r.payUrl}>
                        {t('pay', { amount: formatINR(r.chargePaise) })}
                      </a>
                    ) : null}
                  </div>
                ))}
              </section>
            ) : null}
            {view.claims.length > 0 ? (
              <section aria-label={t('claims')} style={{ display: 'grid', gap: 8 }}>
                <p className="oa-meta" style={{ margin: 0 }}>
                  {t('claims')}
                </p>
                {view.claims.map((c) => (
                  <div key={c.id} className="oa-card" style={{ padding: 14 }}>
                    <b style={{ fontSize: 16 }}>{labelIn(lang, c.area)}</b>
                    <p style={{ margin: '4px 0 0', font: '400 13px var(--mono)', color: 'var(--ink-2)' }}>
                      {dateIn(lang, c.at)} · {t(c.covered ? 'covered' : 'notCovered')}
                    </p>
                  </div>
                ))}
              </section>
            ) : null}
          </>
        )}
      </main>
      <Tabs />
    </Frame>
  );
}

/** The price; in the free month, the studio's charge struck out beside "Free". */
function Price({ paise, list }: { paise: number; list: number | null }) {
  const t = useSiteT(AFTERCARE_WORDS);
  if (paise > 0) return <>{formatINR(paise)}</>;
  return (
    <>
      {list ? (
        <s aria-label={t('was', { amount: formatINR(list) })} style={{ opacity: 0.6, marginRight: 4 }}>
          {formatINR(list)}
        </s>
      ) : null}
      {t('free')}
    </>
  );
}

function WarrantyClaim({ view, onResult }: { view: View; onResult: (n: Note, toService: boolean) => void }) {
  const lang = useLang();
  const t = useSiteT(AFTERCARE_WORDS);
  const [area, setArea] = useState('');
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<{ file: File; preview: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const add = async (files: FileList | null) => {
    if (!files) return;
    const next = [...photos];
    for (const f of Array.from(files).slice(0, 4 - photos.length)) {
      try {
        const file = await shrinkImage(f);
        next.push({ file, preview: URL.createObjectURL(file) });
      } catch {
        /* an unreadable photo is skipped */
      }
    }
    setPhotos(next);
  };

  const send = async () => {
    setBusy(true);
    const form = new FormData();
    form.append('projectId', view.projectId);
    form.append('area', area);
    form.append('description', text);
    for (const p of photos) form.append('photos', p.file);
    const r = await post('/api/app/v1/aftercare/warranty', form);
    setBusy(false);
    const b = r.body;
    if (!r.ok) return onResult({ ok: false, text: b.offline ? t('offline') : String(b.error ?? t('failed')), ...(b.gate === 'payments' ? { pending: (b.pendingPaise as number | null) ?? null } : {}) }, false);
    if (b.covered) {
      setArea('');
      setText('');
      setPhotos([]);
      return onResult({ ok: true, text: String(b.message) }, false);
    }
    return onResult({ ok: false, text: String(b.message) }, true);
  };

  return (
    <div className="oa-card">
      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>
        {view.warranty.open
          ? `${view.warranty.endsOn ? `${t('w.until', { day: dateIn(lang, view.warranty.endsOn) })} ` : ''}${t('w.open')}`
          : labelIn(lang, view.warranty.message ?? '')}
      </p>
      <p className="oa-label" style={{ marginTop: 14 }}>
        {t('w.area')}
      </p>
      <div style={{ display: 'grid', gap: 6 }}>
        {view.warranty.areas.map((a) => (
          <label key={a.key} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 15 }}>
            <input type="radio" name="area" value={a.key} checked={area === a.key} onChange={() => setArea(a.key)} />
            {labelIn(lang, a.label)}
          </label>
        ))}
      </div>
      <label className="oa-label" htmlFor="claim-text">
        {t('w.wrong')}
      </label>
      <textarea id="claim-text" className="oa-input" rows={3} maxLength={500} placeholder={t('w.ph')} value={text} onChange={(e) => setText(e.target.value)} />
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = '';
        }}
      />
      {photos.length ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginTop: 10 }}>
          {photos.map((p, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={p.preview} src={p.preview} alt={t('w.photo', { n: i + 1 })} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 8 }} />
          ))}
        </div>
      ) : null}
      {photos.length < 4 ? (
        <button type="button" className="oa-cta light" style={{ marginTop: 10, boxShadow: 'inset 0 0 0 1px var(--line)' }} onClick={() => input.current?.click()}>
          <CameraIcon />
          {t(photos.length ? 'w.addMore' : 'w.add')}
        </button>
      ) : null}
      <button type="button" className="oa-cta" style={{ marginTop: 10 }} disabled={busy || !area || text.trim().length < 5 || photos.length === 0} onClick={() => void send()}>
        {t(busy ? 'w.checking' : 'w.send')}
      </button>
    </div>
  );
}

function ServiceVisit({ view, onResult }: { view: View; onResult: (n: Note) => void }) {
  const lang = useLang();
  const t = useSiteT(AFTERCARE_WORDS);
  const [category, setCategory] = useState('');
  const [text, setText] = useState('');
  const [day, setDay] = useState(view.service.days[0]?.date ?? '');
  const [start, setStart] = useState('');
  const [busy, setBusy] = useState(false);
  const picked = view.service.categories.find((c) => c.key === category);
  const slots = view.service.days.find((d) => d.date === day)?.slots ?? [];

  const book = async () => {
    setBusy(true);
    const form = new FormData();
    form.append('projectId', view.projectId);
    form.append('category', category);
    form.append('description', text);
    form.append('day', day);
    form.append('start', start);
    const r = await post('/api/app/v1/aftercare/service', form);
    setBusy(false);
    const b = r.body;
    if (!r.ok) return onResult({ ok: false, text: b.offline ? t('offline') : String(b.error ?? t('failed')), ...(b.gate === 'payments' ? { pending: (b.pendingPaise as number | null) ?? null } : {}) });
    if (b.payUrl) {
      window.location.href = String(b.payUrl);
      return;
    }
    setCategory('');
    setText('');
    setStart('');
    onResult({ ok: true, text: t('s.booked', { when: String(b.when) }) });
  };

  if (view.service.categories.length === 0) {
    return <p className="oa-note">{t('s.none', { studio: view.studio })}</p>;
  }
  return (
    <div className="oa-card">
      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>
        {view.service.free
          ? view.service.freeUntil
            ? t('s.freeUntil', { day: dateIn(lang, view.service.freeUntil, false) })
            : t('s.free')
          : t('s.paid')}
      </p>
      <p className="oa-label" style={{ marginTop: 14 }}>
        {t('s.kind')}
      </p>
      <div className="oa-chips" style={{ flexWrap: 'wrap' }}>
        {view.service.categories.map((c) => (
          <button key={c.key} type="button" className="oa-chip" aria-pressed={category === c.key} onClick={() => setCategory(c.key)}>
            {labelIn(lang, c.label)} <small><Price paise={c.chargePaise} list={c.listPaise} /></small>
          </button>
        ))}
      </div>
      <label className="oa-label" htmlFor="svc-text">
        {t('s.what')}
      </label>
      <textarea id="svc-text" className="oa-input" rows={3} maxLength={500} placeholder={t('s.ph')} value={text} onChange={(e) => setText(e.target.value)} />
      <p className="oa-label">{t('s.day')}</p>
      <div className="oa-chips" style={{ flexWrap: 'wrap' }}>
        {view.service.days.map((d) => (
          <button
            key={d.date}
            type="button"
            className="oa-chip"
            aria-pressed={day === d.date}
            onClick={() => {
              setDay(d.date);
              setStart('');
            }}
          >
            {d.label}
          </button>
        ))}
      </div>
      <p className="oa-label">{t('s.time')}</p>
      <div className="oa-chips" style={{ flexWrap: 'wrap' }}>
        {slots.map((s) => (
          <button key={s.start} type="button" className="oa-chip" aria-pressed={start === s.start} disabled={s.left === 0} onClick={() => setStart(s.start)}>
            {s.label} {s.left === 0 ? <small>{t('s.full')}</small> : null}
          </button>
        ))}
      </div>
      {!view.service.ready ? <p className="oa-note">{t('s.notReady')}</p> : null}
      <button
        type="button"
        className="oa-cta"
        style={{ marginTop: 12 }}
        disabled={busy || !picked || !start || text.trim().length < 5 || !view.service.ready}
        onClick={() => void book()}
      >
        {busy ? t('s.booking') : view.service.free ? t('s.bookFree') : picked ? t('s.payBookAmount', { amount: formatINR(picked.chargePaise) }) : t('s.payBook')}
      </button>
    </div>
  );
}
