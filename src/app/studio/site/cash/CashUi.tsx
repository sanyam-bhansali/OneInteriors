'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { myCash } from '@/modules/petty-cash/store';
import { readyPhoto } from '../lib/photo';
import type { Lang } from '@/modules/i18n/site';
import { logExpenseAction, markReceivedAction } from './actions';
import { cashSaid, cashWords, type CashT } from './words';

type Cash = NonNullable<Awaited<ReturnType<typeof myCash>>>;

const inr = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
const dayIn = (lang: Lang) => (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-IN' : `${lang}-IN-u-nu-latn`, { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function CashScreen({ cash, lang }: { cash: Cash; lang: Lang }) {
  const t = cashWords(lang);
  const day = dayIn(lang);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: cashSaid(lang, r.ok ? r.message : r.error) });
      if (r.ok) {
        after?.();
        router.refresh();
      }
    });
  const b = cash.balance;
  const toMark = cash.cash.filter((c) => !c.received);
  return (
    <>
      <section className="st-card" aria-label={t('with')}>
        <span className="muted" style={{ fontSize: 13 }}>
          {t('with')}
        </span>
        <b style={{ fontSize: 28, color: b.pending < 0 ? 'var(--bad)' : undefined }}>{inr(b.pending)}</b>
        <span className="muted" style={{ fontSize: 13 }}>
          {t('sums', { given: inr(b.given), spent: inr(b.spent) })}
          {b.pending < 0 ? ` · ${t('over')}` : ''}
        </span>
      </section>

      {msg ? (
        <p role="status" style={{ margin: 0, color: msg.ok ? 'var(--good)' : 'var(--bad)' }}>
          {msg.text}
        </p>
      ) : null}

      {toMark.length > 0 ? (
        <section className="st-card" aria-label={t('sent')}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('sent')}</h2>
          {toMark.map((c) => (
            <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span>
                <b>{inr(c.amountPaise)}</b> <span className="muted">· {day(c.givenOn)} · {t('by', { name: c.by })}</span>
                {c.note ? <span className="muted" style={{ display: 'block', fontSize: 13 }}>{c.note}</span> : null}
              </span>
              <button type="button" className="st-fill small" disabled={pending} onClick={() => run(() => markReceivedAction(c.id))}>
                {t('mark')}
              </button>
            </div>
          ))}
        </section>
      ) : null}

      <Expense cash={cash} pending={pending} run={run} t={t} />

      {cash.expenses.length > 0 ? (
        <section className="st-card" aria-label={t('mine')}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('mine')}</h2>
          {cash.expenses.map((e) => (
            <div key={e.id} style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span>
                  <b>{inr(e.amountPaise)}</b> · {e.note}
                </span>
                <span className="muted" style={{ fontSize: 13 }}>
                  {day(e.spentOn)}
                </span>
              </div>
              <span className="muted" style={{ fontSize: 13 }}>
                {e.project}
                {e.reviewed?.rejected ? ` · ${t('rejected')}` : e.flags.length && !e.reviewed ? ` · ${t('checking')}` : ''}
              </span>
            </div>
          ))}
        </section>
      ) : null}

      {cash.cash.some((c) => c.received) ? (
        <section className="st-card" aria-label={t('received')}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('received')}</h2>
          {cash.cash
            .filter((c) => c.received)
            .map((c) => (
              <span key={c.id}>
                <b>{inr(c.amountPaise)}</b> <span className="muted">· {day(c.givenOn)} · {t('by', { name: c.by })}</span>
              </span>
            ))}
        </section>
      ) : null}
    </>
  );
}

/** The expense: amount, project (mine first), what for, the day, and the bill photo (needed). */
function Expense({ cash, pending, run, t }: { cash: Cash; pending: boolean; t: CashT; run: (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>, after?: () => void) => void }) {
  const [amount, setAmount] = useState('');
  const [projectId, setProject] = useState(cash.mine.length === 1 ? cash.mine[0]!.id : '');
  const [note, setNote] = useState('');
  const [spentOn, setSpentOn] = useState(cash.today);
  const [bill, setBill] = useState<File | null>(null);
  const [preparing, setPreparing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const reset = () => {
    setAmount('');
    setNote('');
    setBill(null);
    if (fileRef.current) fileRef.current.value = '';
  };
  return (
    <form
      className="st-card"
      aria-label={t('put')}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!bill) return;
        setPreparing(true);
        /* Petty cash only (owner, 6 Dec 2026): the bill photo may come from the gallery and needs no location. Every other site photo stays camera-only (location optional since 10 Dec 2026, until the store apps). */
        let photo: Blob = bill;
        let type = bill.type;
        try {
          const ready = await readyPhoto(bill, true);
          photo = ready.blob;
          type = ready.type;
        } catch {
          /* send as it is */
        } finally {
          setPreparing(false);
        }
        const form = new FormData();
        form.set('amount', amount);
        form.set('projectId', projectId);
        form.set('note', note);
        form.set('spentOn', spentOn);
        form.set('bill', new File([photo], type === 'image/png' ? 'bill.png' : 'bill.jpg', { type }));
        run(() => logExpenseAction(form), reset);
      }}
    >
      <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('put')}</h2>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {t('amount')}
        <input className="st-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="450" required />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {t('project')}
        <select className="st-input" value={projectId} onChange={(e) => setProject(e.target.value)} required>
          <option value="">{t('pick')}</option>
          {cash.mine.length ? (
            <optgroup label={t('mySites')}>
              {cash.mine.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {cash.others.length ? (
            <optgroup label={t('otherSites')}>
              {cash.others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {t('what')}
        <input className="st-input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={t('whatPh')} required />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {t('day')}
        <input className="st-input" type="date" value={spentOn} max={cash.today} onChange={(e) => setSpentOn(e.target.value)} required />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {t('bill')}
        <input ref={fileRef} className="st-input" type="file" accept="image/*" onChange={(e) => setBill(e.target.files?.[0] ?? null)} required />
      </label>
      <button type="submit" className="st-fill" disabled={pending || preparing || !bill}>
        {t(preparing ? 'preparing' : pending ? 'saving' : 'spend')}
      </button>
    </form>
  );
}
