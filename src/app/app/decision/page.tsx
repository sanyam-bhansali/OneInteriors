'use client';

/**
 * A decision with a deadline (the owner's v1 screens): what it changes if it
 * waits, and every option's price against the quote. On a real project the
 * choice goes to the studio (and can be changed until the due date); on the
 * example it goes nowhere and says so.
 */

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Chevron, Cta, ExampleTag, Foot, Frame } from '@/components/app/ui';
import { chooseOption, useMyProject } from '@/components/app/useMyProject';
import { voteAction } from '../engage/actions';
import { DECISION, PHOTOS } from '@/modules/app/example-project';
import { dayLabel, optionPrice, pickDecision } from '@/modules/app/project-view';
import { ARCHITECT } from '@/modules/consultation/architect';

const expert = ARCHITECT.name.replace(/^Ar\.\s*/, '').split(' ')[0];

interface DecisionData {
  id: string | null;
  title: string;
  why: string;
  due: string;
  closed: boolean;
  chosen: number | null;
  options: { name: string; note: string; price: string; swatch: string | null }[];
}

const EXAMPLE_DECISION: DecisionData = {
  id: null,
  title: DECISION.title,
  why: DECISION.why,
  due: DECISION.due,
  closed: false,
  chosen: null,
  options: DECISION.options.map((o) => ({ ...o })),
};

export default function AppDecisionPage() {
  return (
    <Suspense fallback={<Frame>{null}</Frame>}>
      <AppDecision />
    </Suspense>
  );
}

function AppDecision() {
  const router = useRouter();
  const id = useSearchParams().get('id');
  const mine = useMyProject();
  const [pick, setPick] = useState<number | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [redoOpen, setRedoOpen] = useState(false);
  const [redoNote, setRedoNote] = useState('');

  if (mine.state === 'loading') return <Frame>{null}</Frame>;
  const real = mine.state === 'real';
  const found = real ? pickDecision(mine.project.decisions, id) : null;

  if (real && !found) {
    return (
      <Frame>
        <main className="oa-body" style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 64px)' }}>
          <h1 className="oa-title">Nothing to decide right now.</h1>
          <p className="oa-sub">When the studio needs a choice from you, it appears here with its deadline, and on your phone.</p>
        </main>
        <Foot>
          <Cta href="/app/home">Back to your home</Cta>
        </Foot>
      </Frame>
    );
  }

  const d: DecisionData = found
    ? {
        id: found.id,
        title: found.title,
        why: found.why,
        due: dayLabel(found.dueOn),
        closed: found.state === 'overdue' || found.daysLeft < 0,
        chosen: found.chosenIndex,
        options: found.options.map((o) => ({ name: o.name, note: o.note, price: optionPrice(o), swatch: o.swatch })),
      }
    : EXAMPLE_DECISION;
  const selected = pick ?? d.chosen ?? 0;
  const chosen = d.options[selected]!;
  const studio = real ? mine.project.studio : 'the studio';
  // Family vote; the owner chooses (v79 "Family vote").
  const family = real && mine.project.role === 'family';
  const votes = (real && found ? mine.project.decisions.find((x) => x.id === found.id)?.votes : null) ?? [];

  /* "None of these: show me other options" (the v1 screens' Redo; owner, 1 Nov 2026). The owner only, before picking. */
  const redo = found?.redo ?? null;
  const askOther = async () => {
    if (!d.id) return;
    setBusy(true);
    const res = await fetch(`/api/app/v1/decisions/${encodeURIComponent(d.id)}/redo`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ note: redoNote }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!res?.ok) return setStatus({ ok: false, text: body?.error ?? 'That did not go through. Try again.' });
    setRedoOpen(false);
    setStatus({ ok: true, text: `Sent. ${studio} will show you other options.` });
    mine.reload();
  };

  const vote = async () => {
    if (!d.id) return;
    setBusy(true);
    const r = await voteAction(d.id, selected, '');
    setBusy(false);
    if (!r.ok) return setStatus({ ok: false, text: r.error });
    setStatus({ ok: true, text: `Your vote for ${chosen.name.toLowerCase()} is in. The owner decides.` });
    mine.reload();
  };

  const confirm = async () => {
    if (!d.id) {
      setStatus({ ok: true, text: `Example · in your project, ${chosen.name.toLowerCase()} goes to the studio with the date` });
      return;
    }
    setBusy(true);
    const err = await chooseOption(d.id, selected);
    setBusy(false);
    if (err) return setStatus({ ok: false, text: err });
    setStatus({ ok: true, text: `${chosen.name} confirmed. ${studio} is told.` });
    mine.reload();
  };

  return (
    <Frame>
      {real ? null : <ExampleTag />}
      <section className="oa-decision-hero">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={PHOTOS.kitchen} alt="" />
        <button type="button" className="oa-round-back" aria-label="Back" onClick={() => router.push('/app/home')}>
          <Chevron />
        </button>
        <span className="oa-meta" style={{ left: 22, bottom: 16, color: '#fff' }}>
          {d.closed ? `Closed ${d.due}` : `Your decision, due ${d.due}`}
        </span>
      </section>
      <main className="oa-body">
        <h1 className="oa-title">{d.title}</h1>
        <p className="oa-sub" style={{ margin: 0 }}>
          {d.why}
        </p>
        <div role="radiogroup" aria-label="Options" style={{ borderTop: '1px solid var(--line)' }}>
          {d.options.map((o, i) => (
            <button
              key={o.name}
              type="button"
              role="radio"
              aria-checked={i === selected}
              className="oa-option"
              disabled={d.closed}
              onClick={() => {
                setPick(i);
                setStatus(null);
              }}
            >
              <span className="oa-swatch" style={{ background: o.swatch ?? 'var(--surface)' }} aria-hidden />
              <span className="min-w-0 flex-1">
                <b style={{ display: 'block', fontSize: 18, fontWeight: 600 }}>{o.name}</b>
                <span style={{ fontSize: 14, color: 'var(--ink-2)' }}>{o.note}</span>
              </span>
              <span style={{ font: '500 13px var(--mono)', color: o.price === 'In quote' ? 'var(--ok)' : 'var(--ink)' }}>{o.price}</span>
            </button>
          ))}
        </div>
        {votes.length ? (
          <section className="oa-votes" aria-label="Family vote">
            <span className="oa-label" style={{ margin: 0 }}>
              Family vote · {votes.length} voted
            </span>
            {votes.map((v, i) => (
              <p key={i}>
                <span className="oa-avatar small" aria-hidden>
                  {v.name.charAt(0).toUpperCase()}
                </span>
                <span>
                  {v.mine ? 'You' : v.name} voted {d.options[v.optionIndex]?.name ?? 'an option'}
                  {v.note ? `: “${v.note}”` : ''}
                </span>
              </p>
            ))}
            {!family ? <p className="oa-note">Your vote decides.</p> : null}
          </section>
        ) : null}
        {real && !family && d.id && d.chosen === null && !d.closed ? (
          redo && !redoOpen ? (
            <p className="oa-note" style={{ margin: 0 }}>
              You asked for other options{redo.note ? `: “${redo.note}”` : ''}. {studio} will post them here.{' '}
              <button type="button" className="oa-inline-link" onClick={() => setRedoOpen(true)}>
                Change what you asked
              </button>
            </p>
          ) : redoOpen ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label className="oa-label" htmlFor="redo-note">
                What would you like instead?
              </label>
              <textarea id="redo-note" className="oa-input" rows={3} maxLength={1000} value={redoNote} onChange={(e) => setRedoNote(e.target.value)} />
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="oa-cta" style={{ width: 'auto', paddingInline: 18 }} disabled={busy || redoNote.trim().length < 3} onClick={() => void askOther()}>
                  Ask for other options
                </button>
                <button type="button" className="oa-cta outline" style={{ width: 'auto', paddingInline: 18 }} onClick={() => setRedoOpen(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="oa-inline-link" style={{ alignSelf: 'flex-start' }} onClick={() => setRedoOpen(true)}>
              None of these? Ask for other options
            </button>
          )
        ) : null}
        <p className="oa-note" style={{ margin: 0 }}>
          Not sure?{' '}
          {/* Expert calls come with Assured; on Basic the studio answers, in Chats (16 Dec 2026: the link led to a locked page). */}
          {mine.state === 'real' && mine.project.plan !== 'assured' ? (
            <>
              <Link href="/app/chats" style={{ color: 'var(--accent-ink)', textDecoration: 'underline' }}>
                Ask {mine.project.studio}
              </Link>{' '}
              before {d.due}.
            </>
          ) : (
            <>
              <Link href="/app/geio?from=decision&ask=expert" style={{ color: 'var(--accent-ink)', textDecoration: 'underline' }}>
                Ask {expert}
              </Link>{' '}
              before {d.due}. Our expert earns nothing from any option.
            </>
          )}
        </p>
        {status ? (
          <p className={status.ok ? 'oa-toast' : 'oa-note'} role="status" style={status.ok ? undefined : { color: 'var(--accent-ink)' }}>
            {status.text}
          </p>
        ) : null}
      </main>
      <Foot>
        {family ? (
          <Cta onClick={vote} disabled={busy || d.closed || d.chosen !== null}>
            {d.chosen !== null ? 'Decided' : d.closed ? 'This decision has closed' : `Vote for ${chosen.name.charAt(0).toLowerCase() + chosen.name.slice(1)}`}
          </Cta>
        ) : (
          <Cta onClick={confirm} disabled={busy || d.closed}>
            {d.closed ? 'This decision has closed' : `Confirm ${chosen.name.charAt(0).toLowerCase() + chosen.name.slice(1)}`}
          </Cta>
        )}
      </Foot>
    </Frame>
  );
}
