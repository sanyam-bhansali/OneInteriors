'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { PlanEditResult, PlanStepView, StudioPlan } from '@/modules/project/plan-edit';
import { findReason, storedReason, type StudioReason } from '@/modules/project/delay-reasons';
import { spreadHandover, stretchStage, type PlanStepDay } from '@/modules/project/plan-dates';
import { dayWords, handoverStage, moveSentence, overallDelay, type RuleChange, type RuleStage } from '@/modules/project/project-rules';
import { calendarOf, shiftWorkingDays, workingDaysBetween } from '@/modules/project/working-days';
import { OnlyYourTeam } from '../marks';
import { commitPlanAction, explainLateStepAction, moveDateAction, moveHandoverAction } from './plan-actions';

/**
 * The Plan tab's dates and delay reasons (owner, 17 Dec 2026): the reason
 * dropdown, "Change the handover date", and "Say why" on a step ticked late.
 */

const muted = 'text-[12.5px] text-[var(--muted)]';
const label = 'mb-1.5 block text-[13px] font-semibold text-[var(--text2)]';
const box = 'min-h-[44px] w-full rounded-[8px] border border-[var(--fill2)] bg-[var(--paper)] px-3 text-[15px] text-[var(--ink)]';
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

export const planStages = (plan: StudioPlan): RuleStage[] =>
  plan.stages.map((s) => ({ id: s.id, kind: s.kind, name: s.name, plannedStart: s.plannedStart, plannedEnd: s.plannedEnd, actualEnd: s.actualEnd }));

/** Every step in plan order, as the date rules read it. */
export const planSteps = (plan: StudioPlan): PlanStepDay[] =>
  plan.stages.flatMap((s) => s.groups.flatMap((g) => g.steps.map((st) => ({ id: st.id, stageId: s.id, done: st.done, inScope: st.inScope, day: st.plannedOn, weightBp: st.weightBp }))));

export const planCalendar = (plan: StudioPlan) => calendarOf({ workingDays: plan.calendar.workingDays, holidays: plan.calendar.holidays });

/** The studio's delay reasons, grouped by whose delay each is. */
export function ReasonSelect({
  id,
  reasons,
  customer,
  value,
  onChange,
  extra,
}: {
  id: string;
  reasons: readonly StudioReason[];
  customer: string;
  value: string;
  onChange: (v: string) => void;
  extra?: { value: string; label: string } | null;
}) {
  const client = reasons.filter((r) => r.side === 'CLIENT');
  const ours = reasons.filter((r) => r.side === 'STUDIO');
  const picked = value === extra?.value ? 'CLIENT' : findReason(reasons, value)?.side;
  return (
    <div className="flex flex-col gap-1">
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={box}>
        <option value="">Pick a reason</option>
        <optgroup label={`${customer}'s side`}>
          {extra ? <option value={extra.value}>{extra.label}</option> : null}
          {client.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Our side">
          {ours.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </optgroup>
      </select>
      {picked ? <span className={muted}>{picked === 'CLIENT' ? `${customer}'s side: not counted against you.` : 'Our side: counts as your delay.'}</span> : null}
    </div>
  );
}

export function Preview({ customer, sentence, overall }: { customer: string; sentence: string; overall: ReturnType<typeof overallDelay> }) {
  const line = overall.lateDays > 0 ? `Overall · ${days(overall.lateDays)} late` : overall.earlyDays > 0 ? `Overall · ${days(overall.earlyDays)} early` : 'Overall · on time';
  return (
    <div className="oi-sees flex flex-col gap-2 p-4">
      <p className="m-0 text-[12px] font-semibold uppercase tracking-[0.06em] oi-im">{customer} will read</p>
      <p className="m-0 text-[15.5px] leading-snug">{sentence}</p>
      <p className="m-0 text-[13.5px] oi-im">
        {line}
        {overall.customerDays > 0 ? ` · ${days(overall.customerDays)} from ${customer}'s side, labelled as such` : ''}
      </p>
    </div>
  );
}

/** A dialog that opens itself and closes on Escape, unless it is saving. */
export function Sheet({ title, onClose, busy, children }: { title: string; onClose: () => void; busy: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto w-[min(560px,calc(100vw-24px))] max-h-[calc(100vh-24px)] overflow-y-auto rounded-[16px] border bg-[var(--paper)] p-0 text-[var(--ink)] shadow-2xl backdrop:bg-[rgba(var(--sh),0.38)]"
    >
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 className="m-0 text-[19px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} disabled={busy} className="btn ghost sm" aria-label="Close without saving">
            Close
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function Note({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <OnlyYourTeam title="Only your team · a note on why (optional)">
      <label htmlFor={id} className="sr-only">
        A note for your team
      </label>
      <textarea
        id={id}
        rows={2}
        maxLength={500}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full resize-y rounded-[8px] border border-[var(--fill2)] bg-[var(--paper)] px-3 py-2 text-[13.5px]"
      />
    </OnlyYourTeam>
  );
}

/** One new handover date; every step and stage still open is spread to end on it. */
export function HandoverDialog({ plan, customer, onClose, say }: { plan: StudioPlan; customer: string; onClose: () => void; say: (r: PlanEditResult) => void }) {
  const rules = useMemo(() => planStages(plan), [plan]);
  const cal = useMemo(() => planCalendar(plan), [plan]);
  const hand = handoverStage(rules)!;
  const [to, setTo] = useState(hand.plannedEnd);
  const [why, setWhy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const reason = findReason(plan.reasons, why);
  const steps = useMemo(() => planSteps(plan), [plan]);
  const result = spreadHandover(rules, steps, to, plan.today, cal);
  const committed = plan.committedAt !== null;
  /* Owner, 24 Dec 2026: while the plan is set, no reason is needed; after commit it always says why, Hauspire's side or the client's. */
  const base = hand.plannedEnd > plan.today ? hand.plannedEnd : plan.today;
  const addDays = to > base ? workingDaysBetween(base, to, cal) : 0;
  const draftStages = result.ok ? rules.filter((r) => result.plan.stages.some((x) => x.stageId === r.id)).map((r) => ({ ...r, ...result.plan.stages.find((x) => x.stageId === r.id)! })) : [];
  const preview = (() => {
    if (!result.ok || !reason || !committed) return null;
    const next = new Map(result.plan.stages.map((s) => [s.stageId, s]));
    const after = rules.map((r) => ({ ...r, ...(next.get(r.id) ?? {}) }));
    const stored = storedReason(reason);
    const at = new Date();
    const changes: RuleChange[] = [...plan.changes, ...result.plan.rows.map((r) => ({ ...r, reason: stored, reasonLabel: reason.label, decisionId: null, at }))];
    return {
      sentence: moveSentence({ stageName: hand.name, field: 'HANDOVER', from: hand.plannedEnd, to, reason: stored, reasonLabel: reason.label, decisionId: null }),
      overall: overallDelay(after, changes, plan.today, cal, plan.executionPlannedAt ? new Date(plan.executionPlannedAt) : null),
      stages: after.filter((s) => next.has(s.id)),
    };
  })();

  const save = () =>
    start(async () => {
      setError(null);
      if (!result.ok) return setError(result.error);
      if (committed && !reason) return setError('Pick why the handover moves: Hauspire’s side or the client’s.');
      const r = await moveHandoverAction(plan.projectId, { to, reason: reason?.id ?? '', note });
      if (!r.ok) return setError(r.error);
      say(r);
      onClose();
    });

  return (
    <Sheet title="Change the handover date" onClose={onClose} busy={pending}>
      <p className={`m-0 ${muted}`}>
        Execution keeps its start. The working days up to the new date are shared again over every open step by its weight, so each stage gets its share. Ticked steps keep their days.
        {committed ? ` Extra work ${customer} approves and pays for moves the handover by its days on its own; use this for anything else.` : ''}
      </p>
      <div>
        <label htmlFor="hand-days" className={label}>
          Add working days <span className="font-normal text-[var(--muted)]">(or pick the date below)</span>
        </label>
        <input
          id="hand-days"
          type="number"
          min={0}
          max={365}
          inputMode="numeric"
          value={addDays || ''}
          onChange={(e) => {
            const n = Math.max(0, Math.min(365, Math.floor(Number(e.target.value) || 0)));
            setTo(n > 0 ? shiftWorkingDays(base, n, cal) : hand.plannedEnd);
          }}
          className={`${box} sm:w-[140px]`}
        />
      </div>
      <div>
        <label htmlFor="hand-to" className={label}>
          New handover date <span className="font-normal text-[var(--muted)]">(now {dayWords(hand.plannedEnd)})</span>
        </label>
        <input id="hand-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`${box} sm:w-[240px]`} />
      </div>
      <div>
        <label htmlFor="hand-why" className={label}>
          Why is it moving?{committed ? '' : <span className="font-normal text-[var(--muted)]"> (optional while you set the plan)</span>}
        </label>
        <ReasonSelect id="hand-why" reasons={plan.reasons} customer={customer} value={why} onChange={setWhy} />
      </div>
      <Note id="hand-note" value={note} onChange={setNote} />
      {preview ? (
        <>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13.5px] text-[var(--text2)]">
            {preview.stages.map((s) => (
              <li key={s.id}>
                {s.name}: {dayWords(s.plannedStart)} – {dayWords(s.plannedEnd)}
              </li>
            ))}
          </ul>
          <Preview customer={customer} sentence={preview.sentence} overall={preview.overall} />
        </>
      ) : !committed && draftStages.length ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13.5px] text-[var(--text2)]">
          {draftStages.map((s) => (
            <li key={s.id}>
              {s.name}: {dayWords(s.plannedStart)} – {dayWords(s.plannedEnd)}
            </li>
          ))}
        </ul>
      ) : to !== hand.plannedEnd && !result.ok ? (
        <p className="m-0 text-[13.5px] text-[var(--bad)]">{result.error}</p>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 text-[14px] font-medium text-[var(--bad)]">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn pri lg" disabled={pending} onClick={save}>
          {pending ? 'Saving…' : 'Change the date'}
        </button>
        <button type="button" className="btn ghost lg" disabled={pending} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

/**
 * A stage's new end while the plan is being set (owner, 24 Dec 2026): its
 * start stays, its steps share the new days by weight, and everything after
 * it moves by the same working days. A reason is optional.
 */
export function StageEndDialog({ plan, customer, stageId, onClose, say }: { plan: StudioPlan; customer: string; stageId: string; onClose: () => void; say: (r: PlanEditResult) => void }) {
  const rules = useMemo(() => planStages(plan), [plan]);
  const steps = useMemo(() => planSteps(plan), [plan]);
  const cal = useMemo(() => planCalendar(plan), [plan]);
  const open = rules.filter((r) => r.kind !== 'DESIGN' && r.actualEnd === null);
  const [id, setId] = useState(open.some((r) => r.id === stageId) ? stageId : (open[0]?.id ?? ''));
  const stage = rules.find((r) => r.id === id) ?? null;
  const [to, setTo] = useState(stage?.plannedEnd ?? '');
  const [why, setWhy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const result = stage && to ? stretchStage(rules, steps, stage.id, to, plan.today, cal) : null;
  const moved = result?.ok ? rules.filter((r) => result.plan.stages.some((x) => x.stageId === r.id)).map((r) => ({ ...r, ...result.plan.stages.find((x) => x.stageId === r.id)! })) : [];
  const save = () =>
    start(async () => {
      setError(null);
      if (!stage || !result) return setError('Pick the stage and its new end.');
      if (!result.ok) return setError(result.error);
      const r = await moveDateAction({ projectId: plan.projectId, stageId: stage.id, field: 'PLANNED_END', to, reason: why, decisionId: null, note, shiftLater: true });
      if (!r.ok) return setError(r.error);
      say(r);
      onClose();
    });
  return (
    <Sheet title="Move a stage’s end" onClose={onClose} busy={pending}>
      <p className={`m-0 ${muted}`}>The stage keeps its start. Its steps share the new days by their weight, and every stage after it moves by the same working days.</p>
      <div>
        <label htmlFor="end-stage" className={label}>
          Stage
        </label>
        <select
          id="end-stage"
          value={id}
          onChange={(e) => {
            setId(e.target.value);
            setTo(rules.find((r) => r.id === e.target.value)?.plannedEnd ?? '');
          }}
          className={box}
        >
          {open.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </div>
      {stage ? (
        <div>
          <label htmlFor="end-to" className={label}>
            New end <span className="font-normal text-[var(--muted)]">(now {dayWords(stage.plannedEnd)}, starts {dayWords(stage.plannedStart)})</span>
          </label>
          <input id="end-to" type="date" value={to} min={stage.plannedStart} onChange={(e) => setTo(e.target.value)} className={`${box} sm:w-[240px]`} />
        </div>
      ) : null}
      <div>
        <label htmlFor="end-why" className={label}>
          Why? <span className="font-normal text-[var(--muted)]">(optional while you set the plan)</span>
        </label>
        <ReasonSelect id="end-why" reasons={plan.reasons} customer={customer} value={why} onChange={setWhy} />
      </div>
      <Note id="end-note" value={note} onChange={setNote} />
      {result?.ok ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13.5px] text-[var(--text2)]">
          {moved.map((s) => (
            <li key={s.id}>
              {s.name}: {dayWords(s.plannedStart)} – {dayWords(s.plannedEnd)}
            </li>
          ))}
          <li className={muted}>{Math.abs(result.days)} working day{Math.abs(result.days) === 1 ? '' : 's'} {result.days > 0 ? 'more' : 'less'} for {stage?.name}.</li>
        </ul>
      ) : result && stage && to !== stage.plannedEnd ? (
        <p className="m-0 text-[13.5px] text-[var(--bad)]">{result.error}</p>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 text-[14px] font-medium text-[var(--bad)]">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn pri lg" disabled={pending} onClick={save}>
          {pending ? 'Saving…' : 'Move the end'}
        </button>
        <button type="button" className="btn ghost lg" disabled={pending} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

/** Commit plan (owner, 24 Dec 2026): typed, so it is never a stray click. */
export function CommitDialog({ plan, customer, onClose, say }: { plan: StudioPlan; customer: string; onClose: () => void; say: (r: PlanEditResult) => void }) {
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ready = typed.trim().toUpperCase() === 'COMMIT';
  const save = () =>
    start(async () => {
      setError(null);
      const r = await commitPlanAction(plan.projectId, typed);
      if (!r.ok) return setError(r.error);
      say(r);
      onClose();
    });
  return (
    <Sheet title="Commit the execution plan" onClose={onClose} busy={pending}>
      <ul className={`m-0 flex list-disc flex-col gap-1 pl-5 text-[14px] text-[var(--text2)]`}>
        <li>
          {customer} sees the plan and its handover, <b>{plan.handoverOn ? dayWords(plan.handoverOn) : '—'}</b>.
        </li>
        <li>From then on only a step can be delayed, always with a reason: Hauspire&rsquo;s side or {customer}&rsquo;s.</li>
        <li>Stages no longer move, and no step is added. Total delay counts from this handover date.</li>
      </ul>
      <div>
        <label htmlFor="commit-word" className={label}>
          Type COMMIT to confirm
        </label>
        <input id="commit-word" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} className={`${box} sm:w-[240px]`} />
      </div>
      {error ? (
        <p role="alert" className="m-0 text-[14px] font-medium text-[var(--bad)]">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn pri lg" disabled={pending || !ready} onClick={save}>
          {pending ? 'Committing…' : 'Commit plan'}
        </button>
        <button type="button" className="btn ghost lg" disabled={pending} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

/** A step already ticked late: why, and whose delay it was. */
export function WhyLateDialog({ plan, step, customer, onClose, say }: { plan: StudioPlan; step: PlanStepView; customer: string; onClose: () => void; say: (r: PlanEditResult) => void }) {
  const [why, setWhy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      if (!why) return setError('Pick why it was late. It decides whose delay it is.');
      const r = await explainLateStepAction(plan.projectId, step.id, { reason: why, note });
      if (!r.ok) return setError(r.error);
      say(r);
      onClose();
    });
  return (
    <Sheet title="Why was it late?" onClose={onClose} busy={pending}>
      <p className={`m-0 ${muted}`}>
        {step.label}: planned {step.plannedOn ? dayWords(step.plannedOn) : ''}, done {step.doneOn ? dayWords(step.doneOn) : ''}, {days(step.lateBy).replace('day', 'working day')} late. This is kept for your team; no date moves.
      </p>
      <div>
        <label htmlFor="late-why" className={label}>
          Reason
        </label>
        <ReasonSelect id="late-why" reasons={plan.reasons} customer={customer} value={why} onChange={setWhy} />
      </div>
      <Note id="late-note" value={note} onChange={setNote} />
      {error ? (
        <p role="alert" className="m-0 text-[14px] font-medium text-[var(--bad)]">
          {error}
        </p>
      ) : null}
      <div>
        <button type="button" className="btn pri lg" disabled={pending} onClick={save}>
          {pending ? 'Saving…' : 'Save the reason'}
        </button>
      </div>
    </Sheet>
  );
}
