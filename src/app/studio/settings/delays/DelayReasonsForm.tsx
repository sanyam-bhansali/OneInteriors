'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { REASON_LABEL_MAX, REASONS_MAX, type ReasonSide, type StudioReason } from '@/modules/project/delay-reasons';
import { Message, useRun } from '../../calendar/leave/run';
import { resetDelayReasonsAction, saveDelayReasonsAction } from './actions';

const muted = 'text-[12.5px] text-[var(--muted)]';

/** The studio's delay reasons: the words, and whose delay each one is. */
export function DelayReasonsForm({ initial, custom }: { initial: StudioReason[]; custom: boolean }) {
  const router = useRouter();
  const { pending, message, run } = useRun();
  const [rows, setRows] = useState(initial);
  const set = (i: number, change: Partial<StudioReason>) => setRows((list) => list.map((r, k) => (k === i ? { ...r, ...change } : r)));
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial);

  const group = (side: ReasonSide, title: string, help: string) => (
    <section className="card flex flex-col gap-2 p-4" aria-label={title}>
      <div>
        <h2 className="m-0 text-[15px]">{title}</h2>
        <p className={`m-0 ${muted}`}>{help}</p>
      </div>
      {rows.map((r, i) =>
        r.side === side ? (
          <div key={r.id} className="flex flex-wrap items-center gap-2">
            <input className="fld min-w-[14rem] flex-1" value={r.label} maxLength={REASON_LABEL_MAX} aria-label={`${title}: reason`} onChange={(e) => set(i, { label: e.target.value })} />
            <button type="button" className="btn ghost sm" disabled={pending} onClick={() => set(i, { side: side === 'CLIENT' ? 'STUDIO' : 'CLIENT' })}>
              {side === 'CLIENT' ? 'Make it ours' : "Make it the client's"}
            </button>
            <button type="button" className="btn ghost sm" disabled={pending} onClick={() => setRows((list) => list.filter((_, k) => k !== i))} aria-label={`Take off ${r.label || 'this reason'}`}>
              Take off
            </button>
          </div>
        ) : null,
      )}
      {rows.length < REASONS_MAX ? (
        <div>
          <button type="button" className="btn ghost sm" disabled={pending} onClick={() => setRows((list) => [...list, { id: `r-${Date.now().toString(36)}`, label: '', side }])}>
            + Add a reason
          </button>
        </div>
      ) : null}
    </section>
  );

  return (
    <div className="flex flex-col gap-4">
      <p className={`m-0 ${muted}`}>The team picks one of these when a date moves, a step is added, or a step is ticked late. The side is fixed, so nobody has to judge it on the day.</p>
      <Message m={message} />
      {group('CLIENT', "Client's side", 'The client reads these words in their app when a date moves. Not counted against you.')}
      {group('STUDIO', 'Our side', 'Only your team reads these words. The client reads a general line, and it counts as your delay.')}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn pri" disabled={pending || !dirty} onClick={() => run(() => saveDelayReasonsAction(rows), () => router.refresh())}>
          {pending ? 'Saving…' : 'Save reasons'}
        </button>
        {custom ? (
          <button
            type="button"
            className="btn ghost"
            disabled={pending}
            onClick={() => {
              if (window.confirm('Go back to the standard reasons? Your own list is replaced.')) run(() => resetDelayReasonsAction(), () => router.refresh());
            }}
          >
            Back to the standard list
          </button>
        ) : null}
      </div>
    </div>
  );
}
