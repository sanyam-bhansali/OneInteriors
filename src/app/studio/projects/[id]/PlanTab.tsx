'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { StudioPlan, PlanStageView, PlanStepView, PlanEditResult } from '@/modules/project/plan-edit';
import {
  dayWords,
  gateWords,
  handoverStage,
  isCustomerDelay,
  moveSentence,
  overallDelay,
  planMove,
  reasonWords,
  type DelayReason,
  type RuleChange,
  type RuleStage,
} from '@/modules/project/project-rules';
import { findReason, storedReason } from '@/modules/project/delay-reasons';
import { daysBetween, istDay, shiftWorkingDays, workingDaysBetween } from '@/modules/project/working-days';
import { pushFromStep } from '@/modules/project/plan-dates';
import { doneLabel, parsePercent } from '@/modules/project/step-rules';
import { isProjectClosureStep } from '@/modules/project/step-template';
import type { ClosureDue } from '@/modules/project/closure-due';
import { formatINR } from '@/lib/money';
import { CustomerSees, OnlyYourTeam } from '../marks';
import { HandoverDialog, planCalendar, planStages, planSteps, Preview, ReasonSelect, WhyLateDialog } from './PlanDates';
import { MilestoneCount, STAR_HINT, StarToggle } from './StarToggle';
import { newClientRef, uploadFile } from '../../site/lib/queue';
import { readyPhoto, type ReadyPhoto } from '../../site/lib/photo';
import {
  addStepAction,
  explainLateStepAction,
  markStageDoneAction,
  moveDateAction,
  moveStepDayAction,
  removeStepAction,
  renameStageAction,
  renameStepAction,
  reweightStepAction,
  scopeStepAction,
  untickStepAction,
} from './plan-actions';

/**
 * The Plan tab (studio workspace Phase 3 and the step tracker, design
 * StudioProject.dc.html; docs/studio-workspace/STEP-TRACKER.md): the
 * project's percentage done, every stage planned against actual or forecast
 * with its own percentage and what the customer sees for it, each stage's
 * steps group by group with their share of the project, and "Move a date"
 * with a reason and a preview of exactly what the customer will read before
 * anything is saved.
 *
 * One obvious action per place: tick a step (with a photo and a sentence,
 * posted to today's site log), mark a stage done. The owner alone changes
 * dates and steps (owner, 17 Dec 2026); the owner or PM stars and unticks.
 * Nothing here is typed by hand for the customer's tracker: statuses and
 * percentages come from project-rules.ts and step-rules.ts, the same rules
 * the customer's app reads.
 */

type Toast = { ok: boolean; text: string } | null;

const muted = 'text-[12.5px] text-[var(--muted)]';
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

export function PlanTab({ plan, customer }: { plan: StudioPlan; customer: string }) {
  const [toast, setToast] = useState<Toast>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [handing, setHanding] = useState(false);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);
  const say = (r: PlanEditResult) => setToast(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
  const current = plan.stages.find((s) => s.state === 'now') ?? null;

  return (
    <section aria-label="Plan" className="flex flex-col gap-4">
      <Overall plan={plan} customer={customer} onMove={plan.canPlan ? () => setMoving(current?.id ?? plan.stages[0]!.id) : null} onHandover={plan.canPlan && plan.executionPlanned && !plan.overall.handedOver ? () => setHanding(true) : null} />

      <div className="card flush">
        <div className="chead">
          <div className="flex flex-col gap-[3px]">
            <h2>Plan</h2>
            <span className="muted sm">
              Hauspire&rsquo;s steps, each worth a share of the project. A stage finishes when its last step in scope is ticked, each with its photo.
            </span>
          </div>
          {/* The client sees the stages and only the starred steps; the rest stays with the team. */}
          <span className="sees">{customer} sees the stages and ★ steps only</span>
        </div>
        <div className="oi-prow oi-prow-h">
          <span>Stage</span>
          <span>Planned</span>
          <span>Actual or forecast</span>
          <span>{customer} sees</span>
        </div>
        <ol className="m-0 flex list-none flex-col p-0">
          {plan.stages.map((s) => (
            <StageRow key={s.id} plan={plan} stage={s} customer={customer} onMove={() => setMoving(s.id)} say={say} />
          ))}
        </ol>
      </div>

      {plan.moves.length ? <Moves plan={plan} customer={customer} /> : null}

      {moving ? <MoveDialog plan={plan} customer={customer} initialStage={moving} onClose={() => setMoving(null)} say={say} /> : null}
      {handing ? <HandoverDialog plan={plan} customer={customer} onClose={() => setHanding(false)} say={say} /> : null}

      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4">
        {toast ? (
          <p
            role="status"
            className="pointer-events-auto m-0 max-w-[560px] rounded-[12px] px-4 py-3 text-[14px] font-medium shadow-lg"
            style={toast.ok ? { background: 'var(--ink)', color: 'var(--paper)' } : { background: 'var(--bad-bg)', color: 'var(--bad)', border: '1px solid var(--bad)' }}
          >
            {toast.text}
          </p>
        ) : null}
      </div>
    </section>
  );
}

// ── The overall line ───────────────────────────────────────────

function Overall({ plan, customer, onMove, onHandover }: { plan: StudioPlan; customer: string; onMove: (() => void) | null; onHandover: (() => void) | null }) {
  const o = plan.overall;
  const c = plan.current;
  const stageLine = c ? `${c.name} · ${c.status === 'late' ? `${days(c.lateDays)} late` : 'on track'}` : 'Handed over';
  /* The client's days are not our delay (owner, 12 Nov 2026): "late" is the studio's days only; theirs are explained below. */
  const overallLine = !plan.executionPlanned ? 'Overall · handover after design' : o.studioDays > 0 ? `Overall · ${days(o.studioDays)} late` : o.earlyDays > 0 ? `Overall · ${days(o.earlyDays)} early` : 'Overall · on time';
  return (
    <div className="card oi-overall">
      <div className="flex w-full flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="lbl">Project done</span>
          <span className="mono text-[22px] font-semibold">{plan.progressPct}%</span>
        </div>
        <Bar pct={plan.progressPct} label={`Project ${plan.progressPct}% done`} />
        <span className={muted}>From the steps ticked, each by its share. {customer} sees this percentage go up as steps are ticked.</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap gap-2">

          {plan.onHold ? (
            <Chip tone="warn">On hold · nothing counts as late</Chip>
          ) : (
            <>
              <Chip tone={c?.status === 'late' ? 'bad' : 'good'}>{stageLine}</Chip>
              <Chip tone={o.studioDays > 0 ? 'bad' : 'good'}>{overallLine}</Chip>
            </>
          )}
        </div>
        {!plan.executionPlanned ? (
          /* Owner, 21 Nov 2026: execution is planned, and the handover given, only once design is complete. */
          <p className="m-0 mt-1 text-[13.5px] text-[var(--text2)]">
            Handover is planned once design is complete: execution then runs from that day, for the flat&rsquo;s size and category (2 BHK Essential 45 days, 3 BHK 60, 4 BHK 75; Premium 20% more, Luxe 40% more). Until then execution has no dates and only the design&rsquo;s can be moved.
          </p>
        ) : null}
        {plan.executionPlanned && o.plannedHandover && o.forecastHandover ? (
          <p className="m-0 mt-1 text-[13.5px] text-[var(--text2)]">
            Handover planned <b className="mono font-medium">{dayWords(o.plannedHandover)}</b>
            {o.forecastHandover !== o.plannedHandover ? (
              <>
                , {o.handedOver ? 'done' : 'now expected'} <b className="mono font-medium">{dayWords(o.forecastHandover)}</b>
              </>
            ) : null}
            .
          </p>
        ) : null}
        {o.lateDays > 0 ? (
          <p className={`m-0 ${muted}`}>
            {o.customerDays > 0 ? `Handover moved ${days(o.customerDays).replace('day', 'working day')} for ${customer}'s side (late approvals, changes or decisions): shown in their app, not counted as your delay. ` : ''}
            {o.studioDays > 0 ? `${days(o.studioDays)} count${o.studioDays === 1 ? 's' : ''} against the studio` : 'Nothing counts against the studio'}
            {o.overrunDays > 0 ? `, ${days(o.overrunDays)} of that from the stage under way running past its date — move the date with a reason if it is not yours.` : '.'}
          </p>
        ) : (
          <p className={`m-0 ${muted}`}>Worked out from the plan, the ticks and the moved dates. Nobody types it.</p>
        )}
      </div>
      {onMove || onHandover ? (
        <div className="flex flex-col gap-2">
          {onHandover ? (
            <button type="button" className="btn pri" onClick={onHandover}>
              Change handover date
            </button>
          ) : null}
          {onMove ? (
            <button type="button" className="btn ghost" onClick={onMove}>
              Move a stage date
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Chip({ tone, children }: { tone: 'good' | 'warn' | 'bad'; children: React.ReactNode }) {
  return (
    <span className={`chip ${tone}`}>
      <span className="dot" />
      {children}
    </span>
  );
}

// ── One stage ──────────────────────────────────────────────────

/** What the customer's tracker says for this stage, in the app's own words. */
function customerLine(s: PlanStageView): { text: string; tone: string } {
  if (s.status === 'done') {
    const when = `Done ${dayWords(s.actualEnd!)}`;
    if (s.lateDays > 0) return { text: `${when} · ${days(s.lateDays)} late`, tone: 'var(--bad)' };
    if (s.earlyDays > 0) return { text: `${when} · ${days(s.earlyDays)} early`, tone: 'var(--good)' };
    return { text: `${when} · on time`, tone: 'var(--good)' };
  }
  if (s.status === 'late') return { text: `Now · ${days(s.lateDays)} late, was due ${dayWords(s.plannedEnd)}`, tone: 'var(--bad)' };
  if (s.status === 'on-track') return { text: `Now · on track, due ${dayWords(s.plannedEnd)}`, tone: 'var(--good)' };
  return { text: s.state === 'next' ? 'Next' : 'Later', tone: 'var(--muted)' };
}

/** A thin progress bar: only ever goes up. */
function Bar({ pct, label }: { pct: number; label: string }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} className="pbar block w-full">
      <i style={{ width: `${v}%`, background: v >= 100 ? 'var(--good-s)' : 'var(--ink)' }} />
    </span>
  );
}

function StageRow({
  plan,
  stage: s,
  customer,
  onMove,
  say,
}: {
  plan: StudioPlan;
  stage: PlanStageView;
  customer: string;
  onMove: () => void;
  say: (r: PlanEditResult) => void;
}) {
  const [open, setOpen] = useState(s.state === 'now');
  const [renaming, setRenaming] = useState(false);
  /* My work (owner, 15 Oct 2026) links to a step as #step-<id>: open its stage and bring it into view. */
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id.startsWith('step-') || !s.groups.some((g) => g.steps.some((x) => `step-${x.id}` === id))) return;
    setOpen(true);
    const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'center' }), 50);
    return () => clearTimeout(t);
  }, [s.groups]);
  const [pending, start] = useTransition();
  const line = customerLine(s);
  // What the client sees: never a move that started on the design (they read no design date).
  const moved = s.moveHidden ? null : s.lastMove;
  const hasSteps = s.groups.some((g) => g.steps.length > 0);
  const pct = s.progressPct ?? (s.state === 'done' ? 100 : 0);
  /* Owner, 21 Nov 2026: no execution or handover dates, and nothing to move, until the project exits design. */
  const undated = !plan.executionPlanned && s.kind !== 'DESIGN';

  const mark = (done: boolean) => {
    if (!done && !window.confirm(`Reopen ${s.name}? ${customer} will see it as not done again.`)) return;
    start(async () => say(await markStageDoneAction(plan.projectId, s.id, done)));
  };

  return (
    <li className={`oi-stage${s.state === 'now' ? ' now' : ''}`}>
      <div className="oi-prow">
        <div className="min-w-0">
          {renaming ? (
            <Rename plan={plan} stage={s} onDone={(r) => { setRenaming(false); if (r) say(r); }} />
          ) : (
            <span className="inline-flex flex-wrap items-baseline gap-x-2">
              <span className="text-[14.5px] font-semibold">{s.name}</span>
              {plan.canEdit ? (
                <button type="button" onClick={() => setRenaming(true)} className="text-[12.5px] text-[var(--muted)] underline-offset-2 hover:text-[var(--acc)] hover:underline" aria-label={`Rename ${s.name}`}>
                  Rename
                </button>
              ) : null}
            </span>
          )}
          <span className="mt-1.5 flex items-center gap-2">
            <span className="w-[120px] flex-none">
              <Bar pct={pct} label={`${s.name}: ${pct}% done`} />
            </span>
            <span className="mono text-[13px] font-semibold">{pct}%</span>
          </span>
          <span className={`block ${muted}`}>
            {s.completion.total ? `${s.completion.done} of ${s.completion.total} steps ticked` : 'No step in scope'} · {s.sharePct}% of the project · {s.photos} photo
            {s.photos === 1 ? '' : 's'}
          </span>
          {hasSteps ? (
            <span className="mt-0.5 block">
              <MilestoneCount n={s.milestones} />
            </span>
          ) : null}
        </div>
        {undated ? (
          <>
            <span className="text-[13px] text-[var(--text2)]">Dated when design is complete</span>
            <span className="mono text-[13px] text-[var(--text2)]">—</span>
          </>
        ) : (
          <>
            <span className="mono text-[13px] text-[var(--text2)]">
              <span className="md:hidden">Planned </span>
              {dayWords(s.plannedStart)} – {dayWords(s.plannedEnd)}
              {s.originalEnd !== s.plannedEnd ? <span className={`block ${muted}`}>first {dayWords(s.originalEnd)}</span> : null}
            </span>
            <span className="mono text-[13px] text-[var(--text2)]">
              <span className="md:hidden">{s.actualEnd ? 'Done ' : 'Forecast '}</span>
              {s.actualEnd ? dayWords(s.actualEnd) : dayWords(s.forecastEnd)}
              {!s.actualEnd ? <span className={`block ${muted}`}>forecast</span> : null}
            </span>
          </>
        )}
        <span className="text-[13.5px]">
          <span className="font-medium" style={{ color: undated ? 'var(--muted)' : line.tone }}>
            {undated ? (s.state === 'next' ? 'Next' : 'Later') : line.text}
          </span>
          {moved ? (
            <span className={`block ${muted}`}>
              Moved {dayWords(moved.from)} → {dayWords(moved.to)}: {reasonWords(moved)}
              {isCustomerDelay(moved) ? ` · ${customer}'s, not counted against you` : ''}
            </span>
          ) : null}
        </span>
      </div>

      <div className="oi-stage-acts">
        {hasSteps ? (
          <button type="button" className="btn ghost sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide steps' : s.completion.open ? `Show steps (${s.completion.open} to do)` : 'Show steps'}
          </button>
        ) : null}
        {plan.canPlan && s.state !== 'done' && !undated ? (
          <button type="button" className="btn ghost sm" onClick={onMove}>
            Move a date
          </button>
        ) : null}
        {plan.canTick && s.state !== 'done' && (s.completion.total === 0 || s.completion.complete) ? (
          s.gate.ok ? (
            <button type="button" className="btn pri sm" disabled={pending} onClick={() => mark(true)}>
              {pending ? 'Saving…' : 'Mark done'}
            </button>
          ) : (
            <span className="text-[13px] text-[var(--warn)]">{gateWords(s.gate)}</span>
          )
        ) : null}
        {plan.canTick && s.state === 'done' ? (
          <button type="button" className="btn ghost sm" disabled={pending} onClick={() => mark(false)}>
            Reopen
          </button>
        ) : null}
      </div>

      {open && hasSteps ? <Steps plan={plan} stage={s} customer={customer} say={say} /> : null}
    </li>
  );
}

function Rename({ plan, stage, onDone }: { plan: StudioPlan; stage: PlanStageView; onDone: (r: PlanEditResult | null) => void }) {
  const [name, setName] = useState(stage.name);
  const [pending, start] = useTransition();
  const save = () => start(async () => onDone(await renameStageAction(plan.projectId, stage.id, name)));
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label htmlFor={`rename-${stage.id}`} className="sr-only">
        New name for {stage.name}
      </label>
      <input
        id={`rename-${stage.id}`}
        autoFocus
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onDone(null)}
        className="min-h-[40px] w-[220px] rounded-[8px] border border-[var(--fill2)] bg-[var(--paper)] px-3 text-[14.5px]"
      />
      <button type="submit" className="btn pri sm" disabled={pending}>
        {pending ? 'Saving…' : 'Save'}
      </button>
      <button type="button" className="btn ghost sm" onClick={() => onDone(null)}>
        Cancel
      </button>
    </form>
  );
}

// ── The steps ──────────────────────────────────────────────────

const field = 'min-h-[40px] rounded-[8px] border border-[var(--fill2)] bg-[var(--paper)] px-3 text-[14.5px]';

/**
 * A stage's steps, group by group. One obvious action per step: "Tick with
 * a photo" while it is open, "Untick" once it is done (owner or PM: a
 * correction), and "Edit" for the owner or PM (name, weight, scope, remove).
 */
function Steps({ plan, stage, customer, say }: { plan: StudioPlan; stage: PlanStageView; customer: string; say: (r: PlanEditResult) => void }) {
  const [ticking, setTicking] = useState<PlanStepView | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [whying, setWhying] = useState<PlanStepView | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Studio OS Phase 2: design steps are ticked on the Design tab (payment gates, files), never with a site photo.
  const design = stage.kind === 'DESIGN';
  const canTick = plan.canTick && plan.canPost && !design;

  const untick = (st: PlanStepView) => {
    if (!window.confirm(`Untick “${st.label}”? ${customer}'s percentage goes back down. The photo stays in the site log.`)) return;
    start(async () => say(await untickStepAction(plan.projectId, st.id)));
  };

  return (
    <div className="oi-steps">
      <p className={`m-0 ${muted}`}>
        <span className="sees">★ {STAR_HINT}</span> {customer} sees each stage&rsquo;s % from every step, and only the starred ones by name.{' '}
        A step is ticked with a photo and a sentence: both go into today&rsquo;s site log. Each % is the step&rsquo;s share of the whole project.
        {plan.canPlan ? ` Weights in scope add up to ${plan.weightTotalPct}%; every share is worked out again so the project always totals 100%.` : ''}
      </p>
      {design ? (
        <p className={`m-0 ${muted}`}>
          Design steps are ticked on the{' '}
          <Link href={`/studio/projects/${plan.projectId}?tab=design`} className="acc-t">
            Design tab
          </Link>
          , with their files and payment gates.
        </p>
      ) : null}
      {stage.groups.map((g) => (
        <div key={g.group} className="flex flex-col">
          <p className="m-0 py-1.5 text-[13px] font-semibold text-[var(--muted)]">{g.group}</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {g.steps.map((st) =>
              editing === st.id ? (
                <StepEditor key={st.id} plan={plan} step={st} stage={stage} customer={customer} onDone={(r) => { setEditing(null); if (r) say(r); }} />
              ) : (
                <StepRow
                  key={st.id}
                  plan={plan}
                  step={st}
                  customer={customer}
                  busy={pending}
                  say={say}
                  onTick={canTick ? () => setTicking(st) : null}
                  onUntick={plan.canEdit ? () => untick(st) : null}
                  onEdit={plan.canPlan ? () => setEditing(st.id) : null}
                  onWhy={plan.canTick && st.lateBy > 0 && !st.late ? () => setWhying(st) : null}
                />
              ),
            )}
          </ul>
          {plan.canPlan ? (
            adding === g.group ? (
              <AddStep plan={plan} stage={stage} group={g.group} customer={customer} onDone={(r) => { setAdding(null); if (r) say(r); }} />
            ) : (
              <button type="button" onClick={() => setAdding(g.group)} className="btn ghost sm mt-1.5 self-start">
                + Add a step to {g.group}
              </button>
            )
          ) : null}
        </div>
      ))}
      {ticking ? <TickDialog plan={plan} step={ticking} customer={customer} onClose={() => setTicking(null)} say={say} /> : null}
      {whying ? <WhyLateDialog plan={plan} step={whying} customer={customer} onClose={() => setWhying(null)} say={say} /> : null}
    </div>
  );
}

function StepRow({
  plan,
  step: st,
  customer,
  busy,
  say,
  onTick,
  onUntick,
  onEdit,
  onWhy,
}: {
  plan: StudioPlan;
  step: PlanStepView;
  customer: string;
  busy: boolean;
  say: (r: PlanEditResult) => void;
  onTick: (() => void) | null;
  onUntick: (() => void) | null;
  onEdit: (() => void) | null;
  onWhy: (() => void) | null;
}) {
  const how = st.hasPhoto ? 'photo in the site log' : st.beforeJoining ? 'Done before joining One Interiors' : st.backfilled ? 'done with its stage, no photo' : st.fromVoice ? 'from a voice note' : null;
  const meta = !st.inScope
    ? `Not in scope · ${customer} does not see it`
    : st.done
      ? `Done ${st.doneOn ? dayWords(st.doneOn) : ''}${how ? ` · ${how}` : ''}`
      : st.plannedOn
        ? `Planned ${dayWords(st.plannedOn)}`
        : 'Open';
  return (
    <li className="oi-ci" id={`step-${st.id}`}>
      <StarToggle projectId={plan.projectId} stepId={st.id} label={st.label} starred={st.milestone} canEdit={plan.canEdit} say={say} />
      <span
        aria-hidden="true"
        className="oi-box"
        style={st.done ? { background: 'var(--good-s)' } : { boxShadow: `inset 0 0 0 1.5px ${st.inScope ? 'var(--ring)' : 'var(--line)'}`, opacity: st.inScope ? 1 : 0.6 }}
      >
        {st.done ? '✓' : ''}
      </span>
      <span className="min-w-0 flex-1 basis-[220px]">
        <span className={`block text-[14px] ${st.done || !st.inScope ? 'text-[var(--muted)]' : ''} ${!st.inScope ? 'line-through' : ''}`}>
          {st.label}
          <span className="sr-only">{st.done ? ' (done)' : st.inScope ? ' (open)' : ' (not in scope)'}</span>
        </span>
        <span className={`block ${muted}`}>
          {meta}
          {st.lateBy > 0 ? ` · ${days(st.lateBy).replace('day', 'working day')} late${st.late ? `: ${st.late.label} (${st.late.side === 'CLIENT' ? `${customer}'s side` : 'our side'})` : ''}` : ''}
        </span>
      </span>
      <span className="tabular-nums w-[52px] flex-none text-right mono text-[13px] text-[var(--text2)]" title="Its share of the whole project">
        {st.inScope ? `${st.effectivePct}%` : '—'}
      </span>
      <span className="flex flex-none flex-wrap items-center gap-1.5">
        {!st.done && st.inScope && onTick ? (
          <button type="button" className="btn sec sm" disabled={busy} onClick={onTick}>
            Tick with a photo
          </button>
        ) : null}
        {onWhy ? (
          <button type="button" className="btn ghost sm" disabled={busy} onClick={onWhy} aria-label={`Say why ${st.label} was late`}>
            Say why
          </button>
        ) : null}
        {st.done && onUntick ? (
          <button type="button" className="btn ghost sm" disabled={busy} onClick={onUntick}>
            Untick
          </button>
        ) : null}
        {onEdit ? (
          <button type="button" className="btn ghost sm" disabled={busy} onClick={onEdit} aria-label={`Edit ${st.label}`}>
            Edit
          </button>
        ) : null}
      </span>
    </li>
  );
}

/** The owner: the step's name, its day, its weight, whether it is in scope; remove it if it was never ticked. Saves together. */
function StepEditor({ plan, step, stage, customer, onDone }: { plan: StudioPlan; step: PlanStepView; stage: PlanStageView; customer: string; onDone: (r: PlanEditResult | null) => void }) {
  const [label, setLabel] = useState(step.label);
  const [weight, setWeight] = useState(String(step.weightPct));
  const [inScope, setInScope] = useState(step.inScope);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const typed = parsePercent(weight);
  const movable = !step.done && stage.kind !== 'DESIGN' && plan.executionPlanned;
  const [on, setOn] = useState(step.plannedOn ?? '');
  const [why, setWhy] = useState('');
  const [note, setNote] = useState('');
  /* Later pushes every step after it, the stage's end and the handover (owner, 18 Dec 2026). */
  const push = movable && on && /^\d{4}-\d{2}-\d{2}$/.test(on) ? pushFromStep(planStages(plan), planSteps(plan), step.id, on, istDay(new Date()), planCalendar(plan)) : null;
  const handMove = push?.plan.rows.find((r) => r.field === 'HANDOVER') ?? null;

  const save = () =>
    start(async () => {
      setError(null);
      const said: string[] = [];
      const run = async (r: PlanEditResult) => {
        if (!r.ok) throw new Error(r.error);
        if (r.message !== 'No change.') said.push(r.message);
      };
      try {
        if (label.trim() !== step.label) await run(await renameStepAction(plan.projectId, step.id, label));
        if (typed === null) throw new Error('Type a percentage from 0 to 100, like 4 or 0.5.');
        if (typed !== step.weightBp) await run(await reweightStepAction(plan.projectId, step.id, weight));
        // Its own day first: taking it out of scope may move the plan.
        if (movable && on && on !== step.plannedOn) await run(await moveStepDayAction(plan.projectId, step.id, on, { reason: why, note }));
        if (inScope !== step.inScope) await run(await scopeStepAction(plan.projectId, step.id, inScope));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'That did not save. Try again.');
        return;
      }
      onDone(said.length ? { ok: true, message: said.join(' ') } : null);
    });

  const remove = () => {
    if (!window.confirm(`Remove “${step.label}” from the plan?${step.milestone ? ` ${customer} stops seeing it.` : ''} Its weight is shared across the other steps${movable ? ', and the working days it takes come off the plan' : ''}.`)) return;
    start(async () => {
      const r = await removeStepAction(plan.projectId, step.id);
      if (r.ok) onDone(r);
      else setError(r.error);
    });
  };

  return (
    <li className="rounded-[10px] border border-[var(--acc)] bg-[var(--paper)] p-3">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-[var(--text2)]">
          Step name{step.milestone ? ` (starred: ${customer} sees this)` : ''}
          <input value={label} maxLength={120} autoFocus onChange={(e) => setLabel(e.target.value)} className={`${field} font-normal text-[var(--ink)]`} />
        </label>
        {movable ? (
          <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-[var(--text2)]">
            Planned day
            <span className="flex flex-wrap items-center gap-2 font-normal">
              <input type="date" value={on} min={stage.plannedStart} onChange={(e) => setOn(e.target.value)} className={`${field} text-[var(--ink)]`} />
              <span className={muted}>
                {push
                  ? `${push.days} working day${push.days === 1 ? '' : 's'} later: the ${push.plan.steps.length - 1} step${push.plan.steps.length === 2 ? '' : 's'} after it move too${handMove ? `, and the handover from ${dayWords(handMove.from)} to ${dayWords(handMove.to)}` : ''}.`
                  : on && step.plannedOn && on < step.plannedOn
                    ? 'Earlier: only this step moves.'
                    : `Later pushes every step after it. ${stage.name} runs ${dayWords(stage.plannedStart)} – ${dayWords(stage.plannedEnd)}.`}
              </span>
            </span>
          </label>
        ) : null}
        {push ? (
          <>
            <div className="flex flex-col gap-1 text-[12.5px] font-semibold text-[var(--text2)]">
              <label htmlFor={`move-why-${step.id}`}>Why is it moving later?</label>
              <ReasonSelect id={`move-why-${step.id}`} reasons={plan.reasons} customer={customer} value={why} onChange={setWhy} />
            </div>
            <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-[var(--text2)]">
              Note, only your team sees it (optional)
              <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Carpenter on leave till Monday" className={`${field} font-normal text-[var(--ink)]`} />
            </label>
          </>
        ) : null}
        <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-[var(--text2)]">
          Weight, % of the project
          <span className="flex flex-wrap items-center gap-2 font-normal">
            <input value={weight} inputMode="decimal" onChange={(e) => setWeight(e.target.value)} className={`${field} w-[90px] text-[var(--ink)]`} aria-invalid={typed === null} />
            <span className={muted}>
              {typed === null ? 'Type a number from 0 to 100, like 4 or 0.5.' : `Counts for ${step.effectivePct}% now. In-scope weights add up to ${plan.weightTotalPct}%; shares are worked out so the project totals 100%.`}
            </span>
          </span>
        </label>
        <label className="flex min-h-[40px] cursor-pointer items-center gap-2.5 text-[14px]">
          <input type="checkbox" checked={inScope} disabled={step.done && step.inScope} onChange={(e) => setInScope(e.target.checked)} className="h-5 w-5 accent-[var(--acc)]" />
          In scope for this home
          {step.done && step.inScope ? <span className={muted}>· ticked, so it stays in scope (untick it first)</span> : null}
        </label>
        {!inScope && step.inScope ? <p className={`m-0 ${muted}`}>Not in scope: its weight is shared across the other steps{step.milestone ? `, and ${customer} stops seeing it` : ''}{movable ? ', and the working days it takes come off the plan' : ''}.</p> : null}
        {error ? (
          <p role="alert" className="m-0 text-[13.5px] font-medium text-[var(--bad)]">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="btn pri sm" disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="btn ghost sm" disabled={pending} onClick={() => onDone(null)}>
            Cancel
          </button>
          {!step.done ? (
            <button type="button" className="ml-auto min-h-[40px] px-2 text-[13px] text-[var(--bad)] underline-offset-2 hover:underline" disabled={pending} onClick={remove}>
              Remove step
            </button>
          ) : null}
        </div>
      </form>
    </li>
  );
}

/** A new step: where it goes, the working days it takes, and why it is needed (owner, 17 Dec 2026). */
function AddStep({ plan, stage, group, customer, onDone }: { plan: StudioPlan; stage: PlanStageView; group: string; customer: string; onDone: (r: PlanEditResult | null) => void }) {
  const steps = stage.groups.find((g) => g.group === group)?.steps ?? [];
  /* Only execution that is dated and still open can be given days; elsewhere a step is added alongside. */
  const timed = stage.kind !== 'DESIGN' && plan.executionPlanned && stage.actualEnd === null;
  const [label, setLabel] = useState('');
  const [after, setAfter] = useState(steps[steps.length - 1]?.id ?? '');
  const [daysText, setDays] = useState(timed ? '1' : '0');
  const [why, setWhy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const n = /^\d{1,3}$/.test(daysText.trim()) ? Number(daysText) : null;
  const hand = handoverStage(plan.stages);
  const save = () =>
    start(async () => {
      const r = await addStepAction(plan.projectId, { stageId: stage.id, group, label, days: daysText, afterStepId: after || null, reason: why, note });
      if (r.ok) onDone(r);
      else setError(r.error);
    });
  const lab = 'flex flex-col gap-1 text-[12.5px] text-[var(--text2)]';
  return (
    <form
      className="mt-2 flex flex-col gap-3 rounded-[10px] border border-[var(--acc)] bg-[var(--paper)] p-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <p className="m-0 text-[13px] font-semibold">New step in {group}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className={`${lab} min-w-[220px] flex-1`}>
          Name
          <input value={label} maxLength={120} autoFocus onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Onsite CNC carpentry" className={`${field} text-[var(--ink)]`} />
        </label>
        <label className={`${lab} min-w-[200px] flex-1`}>
          Comes after
          <select value={after} onChange={(e) => setAfter(e.target.value)} className={`${field} w-full text-[var(--ink)]`}>
            <option value="">First in {group}</option>
            {steps.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {timed ? (
          <label className={lab}>
            Working days
            <input value={daysText} inputMode="numeric" onChange={(e) => setDays(e.target.value)} className={`${field} w-[100px] text-[var(--ink)]`} aria-invalid={n === null} />
          </label>
        ) : null}
      </div>
      {timed && n !== null && n > 0 ? (
        <>
          <div className="flex flex-col gap-1 text-[12.5px] text-[var(--text2)]">
            <label htmlFor={`add-why-${stage.id}`}>Why is it needed?</label>
            <ReasonSelect id={`add-why-${stage.id}`} reasons={plan.reasons} customer={customer} value={why} onChange={setWhy} />
          </div>
          <label className={lab}>
            Note, only your team sees it (optional)
            <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className={`${field} text-[var(--ink)]`} />
          </label>
          {hand ? (
            <p className={`m-0 ${muted}`}>
              The steps before it keep their dates. What comes after moves {n} working day{n === 1 ? '' : 's'}, and the handover from {dayWords(hand.plannedEnd)} to{' '}
              <b>{dayWords(shiftWorkingDays(hand.plannedEnd, n, planCalendar(plan)))}</b>. Its share of the project is worked out from the days.
            </p>
          ) : null}
        </>
      ) : timed ? (
        <p className={`m-0 ${muted}`}>{n === null ? 'Type a whole number of days.' : 'Done alongside the step before it: no date moves.'}</p>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 text-[13.5px] font-medium text-[var(--bad)]">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button type="submit" className="btn pri sm" disabled={pending}>
          {pending ? 'Adding…' : 'Add step'}
        </button>
        <button type="button" className="btn ghost sm" disabled={pending} onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Why the post route refused a tick, in plain words. */
function tickError(code: unknown): string {
  switch (code) {
    case 'sign_in':
      return 'You were signed out. Sign in again, then tick it.';
    case 'not_your_role':
    case 'not_yours':
      return 'Your role cannot post to this site log. Ask your studio owner.';
    case 'tick_photo':
      return 'Each tick needs its own photo with a sentence under it.';
    case 'items':
      return 'That step is not open on this plan any more. Reload the page.';
    case 'storage':
      return 'Photos cannot be stored right now. Try again in a minute.';
    case 'busy':
      return 'Someone posted to this site at the same moment. Try again.';
    case 'locked':
      return 'This step opens once its payment is recorded by accounts. Nothing was ticked.';
    case 'snags_open':
      return 'Snags are still open on this project. Close them on the Snags tab first. Nothing was ticked.';
    default:
      return 'That did not post, and nothing was ticked. Try again.';
  }
}

/** The site log takes up to 12 photos per post (site-log-rules MAX_PHOTOS). */
const MAX_TICK_PHOTOS = 12;

/**
 * "Tick with a photo": photos that show the step done and one sentence
 * for the customer, previewed exactly as they will read it, then posted to
 * today's site log (an update, or added to today's if there is one) through
 * the same route site mode uses, which ticks the step.
 */
function TickDialog({ plan, step, customer, onClose, say }: { plan: StudioPlan; step: PlanStepView; customer: string; onClose: () => void; say: (r: PlanEditResult) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  /** Owner, 10 Dec 2026: several photos per tick. The first carries the sentence; the rest go into the same post. */
  const [photos, setPhotos] = useState<{ url: string; ready: ReadyPhoto }[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'photo' | 'posting' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef<string[]>([]);
  /* Ticked after its day: whose delay it was (owner, 17 Dec 2026). Not asked on hold: nothing counts as late then. */
  const [why, setWhy] = useState('');
  const lateBy = step.plannedOn && !plan.onHold ? Math.max(0, workingDaysBetween(step.plannedOn, plan.today, planCalendar(plan))) : 0;

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    const made = urls.current;
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const close = () => {
    ref.current?.close();
    onClose();
  };

  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    setBusy('photo');
    const room = MAX_TICK_PHOTOS - photos.length;
    if (files.length > room) setError(`Up to ${MAX_TICK_PHOTOS} photos in one tick. The first ${Math.max(0, room)} were added.`);
    for (const file of Array.from(files).slice(0, Math.max(0, room))) {
      try {
        // From a laptop it is a picked file, never a camera capture: the customer sees "from gallery".
        const ready = await readyPhoto(file, true);
        const url = URL.createObjectURL(ready.blob);
        urls.current.push(url);
        setPhotos((list) => [...list, { url, ready }].slice(0, MAX_TICK_PHOTOS));
      } catch {
        setError('A photo could not be read. Pick another one.');
      }
    }
    setBusy(null);
  };

  const remove = (url: string) => setPhotos((list) => list.filter((p) => p.url !== url));

  const sentence = text.replace(/\s+/g, ' ').trim();
  const post = async () => {
    if (!photos.length) return setError('Add the photo that shows it done.');
    if (sentence.length < 3) return setError(`Write one sentence for ${customer} about what was done.`);
    if (lateBy > 0 && !why) return setError('Pick why this step is late. It decides whose delay it is.');
    setError(null);
    setBusy('posting');
    try {
      const paths: string[] = [];
      for (const p of photos) paths.push(await uploadFile(plan.projectId, 'site', p.ready.blob, p.ready.type));
      const res = await fetch('/api/studio/site/post', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          projectId: plan.projectId,
          clientRef: newClientRef(),
          kind: 'UPDATE',
          postedAt: new Date().toISOString(),
          photos: photos.map((p, i) => ({ path: paths[i], takenAt: p.ready.takenAt, fromGallery: p.ready.fromGallery, lat: null, lng: null, text: i === 0 ? sentence : null })),
          voice: null,
          crew: [],
          ticks: [{ itemId: step.id, source: 'TICK', photoIndex: 0 }],
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; post?: { ticked?: number } };
      if (!res.ok || !json.ok) {
        setError(tickError(json.error));
        setBusy(null);
        return;
      }
      let lateWords = '';
      if (json.post?.ticked && lateBy > 0) {
        const r = await explainLateStepAction(plan.projectId, step.id, { reason: why, note: '' });
        lateWords = r.ok ? ` ${r.message}` : ' Its late reason did not save: press Say why beside the step.';
      }
      const stillDue = isProjectClosureStep(step.label) && plan.closureDue && plan.closureDue.openPaise > 0 ? ` Still due from ${customer}: ${formatINR(plan.closureDue.openPaise)}. Ask for it today.` : '';
      say(
        json.post?.ticked
          ? { ok: true, message: `Ticked: ${step.label}. ${photos.length === 1 ? 'The photo' : `The ${photos.length} photos`} and your sentence are in today's site log, and ${customer} sees them now.${lateWords}${stillDue}` }
          : { ok: false, error: `${photos.length === 1 ? 'The photo is' : 'The photos are'} in today's site log, but “${step.label}” was already ticked.` },
      );
      close();
      router.refresh();
    } catch {
      setError('That did not post: check the connection and try again. Nothing was ticked.');
      setBusy(null);
    }
  };

  const label = 'mb-1.5 block text-[13px] font-semibold text-[var(--text2)]';
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (busy !== 'posting') close();
      }}
      aria-labelledby="tick-title"
      className="m-auto w-[min(560px,calc(100vw-24px))] max-h-[calc(100vh-24px)] overflow-y-auto rounded-[16px] border bg-[var(--paper)] p-0 text-[var(--ink)] shadow-2xl backdrop:bg-[rgba(var(--sh),0.38)]"
    >
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="tick-title" className="m-0 text-[19px] font-semibold">
              Add photo and what was done
            </h2>
            <p className={`m-0 mt-1 ${muted}`}>
              {step.label} · {step.effectivePct}% of the project
            </p>
          </div>
          <button type="button" onClick={close} disabled={busy === 'posting'} className="btn ghost sm" aria-label="Close without ticking">
            Close
          </button>
        </div>

        {isProjectClosureStep(step.label) ? <ClosureDueBox due={plan.closureDue} customer={customer} projectId={plan.projectId} /> : null}

        <div>
          <span className={label}>1 · Photos that show it done (up to {MAX_TICK_PHOTOS})</span>
          {photos.length ? (
            <div className="flex flex-wrap items-start gap-3">
              {photos.map((p, i) => (
                <div key={p.url} className="flex flex-col items-start gap-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={`Photo ${i + 1} for ${step.label}`} className="h-[90px] w-[120px] flex-none rounded-[10px] bg-[var(--fill)] object-cover" />
                  <button type="button" className="btn ghost sm" disabled={busy !== null} onClick={() => remove(p.url)} aria-label={`Remove photo ${i + 1}`}>
                    Remove
                  </button>
                </div>
              ))}
              {photos.length < MAX_TICK_PHOTOS ? (
                <button type="button" className="btn ghost sm" disabled={busy !== null} onClick={() => input.current?.click()}>
                  {busy === 'photo' ? 'Getting photos ready…' : 'Add more photos'}
                </button>
              ) : null}
            </div>
          ) : (
            <button type="button" className="btn pri lg" disabled={busy !== null} onClick={() => input.current?.click()}>
              {busy === 'photo' ? 'Getting photos ready…' : 'Choose photos'}
            </button>
          )}
          <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void pick(e.target.files).then(() => (e.target.value = ''))} />
        </div>

        <div>
          <label htmlFor="tick-text" className={label}>
            2 · One sentence for {customer}
          </label>
          <textarea
            id="tick-text"
            rows={2}
            maxLength={300}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. POP framing is up in the living room and both bedrooms."
            className="w-full resize-y rounded-[8px] border border-[var(--fill2)] bg-[var(--paper)] px-3 py-2 text-[14.5px]"
          />
          <span className={muted}>{300 - text.length} characters left</span>
        </div>

        {lateBy > 0 ? (
          <div>
            <label htmlFor="tick-why" className={label}>
              3 · Why is it late? <span className="font-normal text-[var(--muted)]">Planned {dayWords(step.plannedOn!)}, {days(lateBy).replace('day', 'working day')} late. Only your team sees this.</span>
            </label>
            <ReasonSelect id="tick-why" reasons={plan.reasons} customer={customer} value={why} onChange={setWhy} />
          </div>
        ) : null}

        <div className="oi-sees flex flex-col gap-2 p-4">
          <p className="m-0 text-[12px] font-semibold uppercase tracking-[0.06em] oi-im">{customer} will read, in the site feed</p>
          {photos.length ? (
            <div className={`grid gap-1.5 ${photos.length > 1 ? 'grid-cols-2' : ''}`}>
              {photos.map((p) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p.url} src={p.url} alt="" className={`w-full rounded-[8px] object-cover ${photos.length > 1 ? 'h-[110px]' : 'max-h-[180px]'}`} />
              ))}
            </div>
          ) : null}
          <p className="m-0 text-[15.5px] font-semibold leading-snug">{doneLabel(step.label)}</p>
          <p className="m-0 text-[15px] leading-snug">{sentence || 'Your sentence shows here.'}</p>
          <p className="m-0 text-[12.5px] oi-im">Today, with the time you post it · from gallery</p>
        </div>

        {error ? (
          <p role="alert" className="m-0 text-[14px] font-medium text-[var(--bad)]">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn pri lg" disabled={busy !== null} onClick={() => void post()}>
            {busy === 'posting' ? 'Posting…' : 'Tick and post'}
          </button>
          <button type="button" className="btn ghost lg" disabled={busy === 'posting'} onClick={close}>
            Cancel
          </button>
        </div>
      </div>
    </dialog>
  );
}

/**
 * The project closure (owner, 13 Nov 2026: "at this stage you also close the 5% … I give you the keys today, you
 * give me the money"): what is still due, so the team asks for it. Late extras are raised from Extra work and paid
 * in full first. It never stops the tick.
 */
function ClosureDueBox({ due, customer, projectId }: { due: ClosureDue | null; customer: string; projectId: string }) {
  if (!due) {
    return <p className={`m-0 rounded-[10px] bg-[var(--soft)] p-3 ${muted}`}>Collect the handover payment and any late extras before you hand over the keys.</p>;
  }
  const clear = due.openPaise === 0;
  return (
    <div className={`flex flex-col gap-2 rounded-[10px] p-3 text-[14px] ${clear ? 'bg-[var(--soft)]' : 'bg-[var(--warn-bg)]'}`} role="status" data-testid="closure-due">
      <p className="m-0 font-semibold">{clear ? `${customer} has paid everything due.` : `Still due from ${customer}: ${formatINR(due.openPaise)}`}</p>
      {due.stages.length ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {due.stages.map((s) => (
            <li key={s.label} className="flex flex-wrap justify-between gap-2">
              <span>
                {s.label}
                {s.last ? ' (handover payment)' : ''}
              </span>
              <span className="mono">{formatINR(s.openPaise)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {due.extras.length ? (
        <p className={`m-0 ${muted}`}>
          Includes extra work not paid yet: {due.extras.map((e) => `${e.number} ${e.title} (${formatINR(e.openPaise)})`).join(', ')}. Extras are paid in full before the work.
        </p>
      ) : null}
      <p className={`m-0 ${muted}`}>
        Ask for it before you hand over the keys. Ticking does not wait for it.{' '}
        <Link href={`/studio/projects/${projectId}?tab=payments`} className="acc-t">
          Payments
        </Link>
      </p>
    </div>
  );
}

// ── Moved dates ────────────────────────────────────────────────

function Moves({ plan, customer }: { plan: StudioPlan; customer: string }) {
  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="m-0 text-[17px] font-semibold">Moved dates</h2>
        <CustomerSees name={customer} />
      </div>
      <p className={`m-0 mt-1 ${muted}`}>Kept for good: a move is never edited or deleted. Move it again to change it.</p>
      <ul className="m-0 mt-3 flex list-none flex-col p-0">
        {plan.moves.map((m) => (
          <li key={m.at} className="grid gap-1 border-t border-[var(--fill2)] py-3 text-[14px] sm:grid-cols-[110px_minmax(0,1fr)] sm:gap-3">
            <span className="mono text-[12.5px] text-[var(--muted)]">{dayWords(istDay(new Date(m.at)))}</span>
            <span className="flex flex-col gap-1.5">
              <span>
                {m.words}
                {m.customer ? <span className={`ml-1.5 ${muted}`}>· {customer}&rsquo;s delay, not counted against you</span> : null}
              </span>
              {m.note || (m.reasonLabel && !m.customer) ? (
                <OnlyYourTeam>
                  <span className="text-[13px] text-[var(--text2)]">{[m.customer ? null : m.reasonLabel, m.note].filter(Boolean).join(' · ')}</span>
                </OnlyYourTeam>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Move a date ────────────────────────────────────────────────

/** "Waiting on their decision", beside the studio's own reasons. */
const DECISION = 'DECISION';

function MoveDialog({
  plan,
  customer,
  initialStage,
  onClose,
  say,
}: {
  plan: StudioPlan;
  customer: string;
  initialStage: string;
  onClose: () => void;
  say: (r: PlanEditResult) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // During design only the design's dates move: execution and the handover are planned when design is complete (owner, 21 Nov 2026).
  const open = plan.stages.filter((s) => s.state !== 'done' && (plan.executionPlanned || s.kind === 'DESIGN'));
  const [stageId, setStageId] = useState(open.some((s) => s.id === initialStage) ? initialStage : (open[0]?.id ?? initialStage));
  const stage = plan.stages.find((s) => s.id === stageId)!;
  const [field, setField] = useState<'PLANNED_START' | 'PLANNED_END'>('PLANNED_END');
  const [to, setTo] = useState(stage.plannedEnd);
  const [choice, setChoice] = useState('');
  const waiting = plan.decisions.filter((d) => !d.picked);
  const [decisionId, setDecisionId] = useState(waiting[0]?.id ?? '');
  const [note, setNote] = useState('');
  const [shiftLater, setShiftLater] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const pickStage = (id: string) => {
    const s = plan.stages.find((x) => x.id === id)!;
    setStageId(id);
    setTo(field === 'PLANNED_START' ? s.plannedStart : s.plannedEnd);
    setConfirming(false);
  };
  const pickField = (f: 'PLANNED_START' | 'PLANNED_END') => {
    setField(f);
    setTo(f === 'PLANNED_START' ? stage.plannedStart : stage.plannedEnd);
    setConfirming(false);
  };

  const cal = useMemo(() => planCalendar(plan), [plan]);
  const picked = findReason(plan.reasons, choice);
  const reason: DelayReason | null = choice === DECISION ? 'CUSTOMER_CHANGE' : picked ? storedReason(picked) : null;
  const reasonLabel = picked?.label ?? null;
  const linked = choice === DECISION && decisionId ? decisionId : null;
  const rules = planStages(plan);
  const result = planMove(rules, { stageId, field, to, reason: reason ?? 'OTHER', shiftLater: field === 'PLANNED_END' && shiftLater }, cal);

  const preview = (() => {
    if (!result.ok || !reason) return null;
    const rows = result.plan.rows;
    const lead = rows[0]!;
    const hand = rows.find((r, i) => i > 0 && r.field === 'HANDOVER');
    const sentence = moveSentence({ stageName: stage.name, field: lead.field, from: lead.from, to: lead.to, reason, reasonLabel, decisionId: linked, handoverTo: hand?.to ?? null });
    const next = new Map(result.plan.stages.map((s) => [s.stageId, s]));
    const after: RuleStage[] = rules.map((r) => {
      const n = next.get(r.id);
      return n ? { ...r, plannedStart: n.plannedStart, plannedEnd: n.plannedEnd } : r;
    });
    const at = new Date();
    const changes: RuleChange[] = [...plan.changes, ...rows.map((r) => ({ ...r, reason, reasonLabel, decisionId: linked, at }))];
    return { sentence, overall: overallDelay(after, changes, plan.today, cal, plan.executionPlannedAt ? new Date(plan.executionPlannedAt) : null), later: result.plan.stages.length - 1 };
  })();

  const shift = daysBetween(field === 'PLANNED_START' ? stage.plannedStart : stage.plannedEnd, to);

  const close = () => {
    ref.current?.close();
    onClose();
  };

  const review = () => {
    setError(null);
    if (!choice) return setError('Pick why the date is moving. It decides whose delay it is.');
    if (choice === DECISION && !decisionId) return setError('Pick which decision is late.');
    if (!result.ok) return setError(result.error);
    setConfirming(true);
  };

  const save = () =>
    start(async () => {
      const r = await moveDateAction({
        projectId: plan.projectId,
        stageId,
        field,
        to,
        reason: choice === DECISION ? 'CUSTOMER_CHANGE' : choice,
        decisionId: linked,
        note,
        shiftLater: field === 'PLANNED_END' && shiftLater,
      });
      if (r.ok) {
        say(r);
        close();
      } else {
        setConfirming(false);
        setError(r.error);
      }
    });

  const label = 'mb-1.5 block text-[13px] font-semibold text-[var(--text2)]';
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-labelledby="move-title"
      className="m-auto w-[min(640px,calc(100vw-24px))] max-h-[calc(100vh-24px)] overflow-y-auto rounded-[16px] border bg-[var(--paper)] p-0 text-[var(--ink)] shadow-2xl backdrop:bg-[rgba(var(--sh),0.38)]"
    >
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 id="move-title" className="m-0 text-[19px] font-semibold">
            Move a date
          </h2>
          <button type="button" onClick={close} className="btn ghost sm" aria-label="Close without moving">
            Close
          </button>
        </div>

        {confirming && preview ? (
          <div className="flex flex-col gap-4">
            <p className="m-0 text-[16px] leading-relaxed">
              Move {stage.name}&rsquo;s {field === 'PLANNED_START' ? 'start' : 'end'} from{' '}
              <b>{dayWords(field === 'PLANNED_START' ? stage.plannedStart : stage.plannedEnd)}</b> to <b>{dayWords(to)}</b>
              {preview.later > 0 ? `, and ${preview.later} later stage${preview.later === 1 ? '' : 's'} with it` : ''}?
            </p>
            <Preview customer={customer} sentence={preview.sentence} overall={preview.overall} />
            <p className={`m-0 ${muted}`}>{customer}&rsquo;s app changes straight away. The old date stays in the history; nothing is overwritten.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn pri lg" disabled={pending} onClick={save} autoFocus>
                {pending ? 'Moving…' : 'Yes, move it'}
              </button>
              <button type="button" className="btn ghost lg" disabled={pending} onClick={() => setConfirming(false)}>
                Go back
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="move-stage" className={label}>
                  Stage
                </label>
                <select
                  id="move-stage"
                  value={stageId}
                  onChange={(e) => pickStage(e.target.value)}
                  className="min-h-[44px] w-full rounded-[8px] border border-[var(--fill2)] bg-[var(--paper)] px-3 text-[15px]"
                >
                  {open.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <fieldset className="m-0 border-0 p-0">
                <legend className={label}>Which date</legend>
                <div className="flex gap-2">
                  {(['PLANNED_END', 'PLANNED_START'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={field === f}
                      onClick={() => pickField(f)}
                      className="min-h-[44px] flex-1 rounded-[8px] border px-3 text-[14.5px] font-medium"
                      style={field === f ? { borderColor: 'var(--acc)', background: 'var(--acc-soft)', color: 'var(--acc)' } : { borderColor: 'var(--fill2)' }}
                    >
                      {f === 'PLANNED_END' ? (stage.kind === 'HANDOVER' ? 'Handover day' : 'Ends') : 'Starts'}
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>

            <div>
              <label htmlFor="move-to" className={label}>
                New date{' '}
                <span className="font-normal text-[var(--muted)]">
                  (now {dayWords(field === 'PLANNED_START' ? stage.plannedStart : stage.plannedEnd)}
                  {shift !== 0 ? `, ${shift > 0 ? `${days(shift)} later` : `${days(-shift)} earlier`}` : ''})
                </span>
              </label>
              <input
                id="move-to"
                type="date"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setError(null);
                }}
                className="min-h-[44px] w-full rounded-[8px] border border-[var(--fill2)] bg-[var(--paper)] px-3 text-[15px] sm:w-[240px]"
              />
            </div>

            <div>
              <label htmlFor="move-why" className={label}>
                Why is it moving?
              </label>
              <ReasonSelect
                id="move-why"
                reasons={plan.reasons}
                customer={customer}
                value={choice}
                onChange={(v) => {
                  setChoice(v);
                  setError(null);
                }}
                extra={waiting.length ? { value: DECISION, label: `Waiting on ${customer}'s decision` } : null}
              />
              {choice === DECISION ? (
                <div className="mt-3">
                  <label htmlFor="move-decision" className={label}>
                    Which decision
                  </label>
                  <select
                    id="move-decision"
                    value={decisionId}
                    onChange={(e) => setDecisionId(e.target.value)}
                    className="min-h-[44px] w-full rounded-[8px] border border-[var(--fill2)] bg-[var(--paper)] px-3 text-[15px]"
                  >
                    {waiting.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} · due {dayWords(d.dueOn)}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>

            {field === 'PLANNED_END' && open.findIndex((s) => s.id === stageId) < open.length - 1 ? (
              <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-[14.5px]">
                <input type="checkbox" checked={shiftLater} onChange={(e) => setShiftLater(e.target.checked)} className="h-5 w-5 accent-[var(--acc)]" />
                Move the later stages by the same number of days
              </label>
            ) : null}

            <OnlyYourTeam title="Only your team · a note on why (optional)">
              <label htmlFor="move-note" className="sr-only">
                A note for your team
              </label>
              <textarea
                id="move-note"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Laminate batch held at the depot. Never shown to the customer."
                className="w-full resize-y rounded-[8px] border border-[var(--fill2)] bg-[var(--paper)] px-3 py-2 text-[13.5px]"
              />
            </OnlyYourTeam>

            {preview ? (
              <Preview customer={customer} sentence={preview.sentence} overall={preview.overall} />
            ) : (
              <p className={`m-0 rounded-[10px] border border-dashed border-[var(--fill2)] p-3 ${muted}`}>
                {result.ok ? `Pick why it is moving to see exactly what ${customer} will read.` : result.error}
              </p>
            )}

            {error ? (
              <p role="alert" className="m-0 text-[14px] font-medium text-[var(--bad)]">
                {error}
              </p>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn pri lg" onClick={review}>
                Review the move
              </button>
              <button type="button" className="btn ghost lg" onClick={close}>
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
