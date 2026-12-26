'use client';

import { startTransition, useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { clearsPossession } from '@/modules/studio-practice/society-rules';
import { CATEGORY_LABEL, HAND_CATEGORIES } from '@/modules/studio-practice/society-plan';
import {
  addSocietyAction,
  assignLeadsAction,
  doneAction,
  editSocietyAction,
  heatAction,
  leadWingAction,
  noteAction,
  ownerAction,
  planAction,
  callsPerDayAction,
  possessionAction,
  priorityAction,
  wingAction,
  type SocietyFormState,
} from './actions';

type Action = (s: SocietyFormState, f: FormData) => Promise<SocietyFormState>;

function Said({ state }: { state: SocietyFormState }) {
  if (!state) return null;
  if (state.error) return <p role="alert" className="soc-err">{state.error}</p>;
  if (state.message) return <p role="status" className="soc-ok">{state.message}</p>;
  return null;
}

/** A form that resets itself after it worked. */
function useForm(action: Action) {
  const [state, run, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return { state, run, pending, ref };
}

export function AddSociety() {
  const [open, setOpen] = useState(false);
  const { state, run, pending, ref } = useForm(addSocietyAction);
  const router = useRouter();
  useEffect(() => {
    if (state?.ok && state.id) router.push(`/studio/clients/societies/${state.id}`);
  }, [state, router]);
  if (!open)
    return (
      <button type="button" className="btn pri" onClick={() => setOpen(true)}>
        Add a society
      </button>
    );
  return (
    <form ref={ref} action={run} className="card soc-form" aria-label="Add a society">
      <div className="soc-grid">
        <label>
          Society name
          <input name="name" required maxLength={120} placeholder="Life Republic, Sector R10" />
        </label>
        <label>
          Locality
          <input name="locality" maxLength={80} placeholder="Hinjewadi" />
        </label>
        <label>
          Builder <span className="muted">(optional)</span>
          <input name="builder" maxLength={80} placeholder="Kolte Patil" />
        </label>
        <label>
          Wings <span className="muted">(commas)</span>
          <input name="wings" maxLength={400} placeholder="A, B, C" />
        </label>
        <label>
          Possession month <span className="muted">(all wings; change each later)</span>
          <input name="possession" type="month" />
        </label>
      </div>
      <div className="hstack" style={{ gap: 8 }}>
        <button type="submit" className="btn pri" disabled={pending}>
          {pending ? 'Adding…' : 'Add'}
        </button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <Said state={state} />
    </form>
  );
}

export function NoteForm({ id }: { id: string }) {
  const { state, run, pending, ref } = useForm(noteAction);
  return (
    <form ref={ref} action={run} className="soc-note-form">
      <input type="hidden" name="id" value={id} />
      <textarea name="body" rows={3} maxLength={4000} required placeholder="Possession news, the society office, an event, anything the team should know" />
      <div className="hstack" style={{ gap: 8 }}>
        <button type="submit" className="btn pri sm" disabled={pending}>
          {pending ? 'Saving…' : 'Add note'}
        </button>
        <Said state={state} />
      </div>
    </form>
  );
}

const monthValue = (d: Date | null) => (d ? d.toISOString().slice(0, 7) : '');

export function WingForm({ id, wing }: { id: string; wing?: { id: string; name: string; flats: number | null; possessionOn: Date | null } }) {
  const { state, run, pending, ref } = useForm(wingAction);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="linkbtn" onClick={() => setOpen(true)}>
        {wing ? 'Change possession / flats' : '+ Add a wing'}
      </button>
    );
  return (
    <form ref={wing ? undefined : ref} action={run} className="soc-wing-form" aria-label={wing ? `Edit wing ${wing.name}` : 'Add a wing'}>
      <input type="hidden" name="id" value={id} />
      {wing ? <input type="hidden" name="wingId" value={wing.id} /> : null}
      <input name="name" required maxLength={40} defaultValue={wing?.name} placeholder="Wing" aria-label="Wing name" />
      <input name="flats" type="number" min={1} max={4999} defaultValue={wing?.flats ?? ''} placeholder="Flats" aria-label="Flats" />
      <input name="possession" type="month" defaultValue={monthValue(wing?.possessionOn ?? null)} aria-label="Possession month" />
      <button type="submit" className="btn pri sm" disabled={pending}>
        Save
      </button>
      <button type="button" className="btn ghost sm" onClick={() => setOpen(false)}>
        Close
      </button>
      <Said state={state} />
    </form>
  );
}

/**
 * Change the owner (owner, 17 Dec 2026): the open leads go with the society,
 * so it says how many, and from whom, before it does it.
 */
export function OwnerForm({ id, current, people, held }: { id: string; current: string | null; people: { id: string; name: string }[]; held: { memberId: string | null; leads: number }[] }) {
  const [state, run, pending] = useActionState(ownerAction, null);
  const [to, setTo] = useState(current ?? '');
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    setTo(current ?? '');
    setAsk(false);
  }, [current, state]);
  const name = (m: string) => people.find((p) => p.id === m)?.name ?? 'someone else';
  const moving = held.filter((h) => h.leads > 0 && (to ? h.memberId !== to : h.memberId !== null));
  const n = moving.reduce((a, h) => a + h.leads, 0);
  const from = moving.map((h) => `${h.leads.toLocaleString('en-IN')} from ${h.memberId ? name(h.memberId) : 'the pool'}`).join(', ');
  return (
    <form action={run} className="hstack soc-inline" aria-label="Change the owner">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="owner" value={to} />
      <select
        value={to}
        onChange={(e) => {
          setTo(e.target.value);
          setAsk(false);
        }}
        aria-label="Owner"
        disabled={pending}
      >
        <option value="">Nobody</option>
        {current && !people.some((p) => p.id === current) ? <option value={current}>Current owner</option> : null}
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {ask ? (
        <>
          <p role="alert" className="soc-small" style={{ flexBasis: '100%' }}>
            {n === 0
              ? `No open leads to move. ${to ? `Make ${name(to)} the owner?` : 'Leave it with nobody?'}`
              : `${n.toLocaleString('en-IN')} open lead${n === 1 ? '' : 's'} will go ${to ? `to ${name(to)}` : 'back to the pool'} (${from}). Converted, Lost and Junk stay as they are.`}
          </p>
          <button type="submit" className="btn sm pri" disabled={pending}>
            {pending ? 'Changing…' : 'Yes, change it'}
          </button>
          <button type="button" className="btn sm ghost" onClick={() => setAsk(false)} disabled={pending}>
            Cancel
          </button>
        </>
      ) : (
        <button type="button" className="btn sm ghost" onClick={() => setAsk(true)} disabled={to === (current ?? '') && n === 0}>
          Change
        </button>
      )}
      <Said state={state} />
    </form>
  );
}

export function OverrideForm({
  id,
  kind,
  current,
}: {
  id: string;
  kind: 'priority' | 'heat';
  /** The hand-set value now, or null when automatic. */
  current: string | null;
}) {
  const [state, run, pending] = useActionState(kind === 'priority' ? priorityAction : heatAction, null);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="linkbtn" onClick={() => setOpen(true)}>
        {current ? 'Change or go back to automatic' : 'Set by hand'}
      </button>
    );
  const options = kind === 'priority' ? ['P1', 'P2', 'P3'] : ['HOT', 'WARM', 'COLD'];
  const label = (o: string) => (kind === 'priority' ? o : o[0] + o.slice(1).toLowerCase());
  return (
    <form action={run} className="soc-override">
      <input type="hidden" name="id" value={id} />
      <select name={kind} defaultValue={current ?? ''} aria-label={kind === 'priority' ? 'Priority' : 'Response'}>
        <option value="">Automatic</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {label(o)}
          </option>
        ))}
      </select>
      <input name="reason" maxLength={200} placeholder="Why, in a line (e.g. builder delayed to June)" aria-label="Reason" />
      <button type="submit" className="btn pri sm" disabled={pending}>
        Save
      </button>
      <Said state={state} />
    </form>
  );
}

export function EditSociety({ id, name, locality, builder }: { id: string; name: string; locality: string | null; builder: string | null }) {
  const [state, run, pending] = useActionState(editSocietyAction, null);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="btn ghost sm" onClick={() => setOpen(true)}>
        Edit details
      </button>
    );
  return (
    <form action={run} className="card soc-form" aria-label="Edit society">
      <input type="hidden" name="id" value={id} />
      <div className="soc-grid">
        <label>
          Society name
          <input name="name" required maxLength={120} defaultValue={name} />
        </label>
        <label>
          Locality
          <input name="locality" maxLength={80} defaultValue={locality ?? ''} />
        </label>
        <label>
          Builder
          <input name="builder" maxLength={80} defaultValue={builder ?? ''} />
        </label>
      </div>
      <div className="hstack" style={{ gap: 8 }}>
        <button type="submit" className="btn pri sm" disabled={pending}>
          Save
        </button>
        <button type="button" className="btn ghost sm" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <Said state={state} />
    </form>
  );
}

/**
 * Give the society's leads out (owner, 11 Nov 2026): all to one person,
 * split equally between two or more, or the first 100 / 200 / 300 to one.
 */
export function AssignLeads({ id, people, total, unassigned }: { id: string; people: { id: string; name: string }[]; total: number; unassigned: number }) {
  const [state, run, pending] = useActionState(assignLeadsAction, null);
  const [mode, setMode] = useState<'one' | 'split' | 'first'>('one');
  const [chosen, setOnly] = useState<'unassigned' | 'all'>(unassigned > 0 ? 'unassigned' : 'all');
  /* Once everything is given out there is nothing "unassigned" to pick. */
  const only = unassigned === 0 ? 'all' : chosen;
  const [count, setCount] = useState('100');
  const [picked, setPicked] = useState<string[]>([]);
  const pool = only === 'unassigned' ? unassigned : total;
  const firstN = count === 'other' ? null : Number(count);
  const each = picked.length >= 2 ? Math.floor(pool / picked.length) : null;
  if (total === 0) return null;
  return (
    <form action={run} className="card soc-assign" aria-label="Give out leads">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="mode" value={mode} />
      <h2 className="soc-h2">Give out leads</h2>
      <div className="soc-seg" role="radiogroup" aria-label="How">
        {(
          [
            ['one', 'All to one person'],
            ['split', 'Split equally'],
            ['first', 'First 100 / 200 / 300'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={mode === k} className={mode === k ? 'on' : undefined} onClick={() => setMode(k)}>
            {label}
          </button>
        ))}
      </div>
      <div className="soc-assign-row">
        <label>
          Which leads
          <select name="only" value={only} onChange={(e) => setOnly(e.target.value as 'unassigned' | 'all')}>
            <option value="unassigned" disabled={unassigned === 0}>
              Only the {unassigned} nobody has yet
            </option>
            <option value="all">All {total} in this society</option>
          </select>
        </label>

        {mode === 'one' ? (
          <label>
            Give them to
            <select name="oneTo" required defaultValue="">
              <option value="" disabled>
                Pick a person
              </option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {mode === 'first' ? (
          <>
            <label>
              How many
              <select name="count" value={count} onChange={(e) => setCount(e.target.value)}>
                <option value="100">First 100</option>
                <option value="200">First 200</option>
                <option value="300">First 300</option>
                <option value="other">Another number</option>
              </select>
            </label>
            {count === 'other' ? (
              <label>
                Number
                <input name="countOther" type="number" min={1} max={30000} required placeholder="50" />
              </label>
            ) : null}
            <label>
              Give them to
              <select name="firstTo" required defaultValue="">
                <option value="" disabled>
                  Pick a person
                </option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
      </div>

      {mode === 'split' ? (
        <fieldset className="soc-people">
          <legend>Split between (pick two, three or more)</legend>
          {people.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                name="people"
                value={p.id}
                checked={picked.includes(p.id)}
                onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.id] : x.filter((i) => i !== p.id)))}
              />{' '}
              {p.name}
            </label>
          ))}
        </fieldset>
      ) : null}

      <p className="muted soc-small">
        {mode === 'one'
          ? `${pool} lead${pool === 1 ? '' : 's'} go to one person. The owner is whoever then has the most open leads.`
          : mode === 'split'
            ? each !== null
              ? `${pool} leads split between ${picked.length} people: about ${each} each, taken in turn so each gets a share of every wing.`
              : 'Tick at least two people.'
            : `The first ${firstN ? Math.min(firstN, pool) : 'N'} of ${pool}, in wing and sheet order, go to one person.`}{' '}
        They are told, and each lead’s history says who gave it.
      </p>
      <div className="hstack" style={{ gap: 8 }}>
        <button type="submit" className="btn pri" disabled={pending || pool === 0 || (mode === 'split' && picked.length < 2)}>
          {pending ? 'Giving out…' : 'Give out'}
        </button>
        <Said state={state} />
      </div>
    </form>
  );
}

/** Change possession for every wing at once (owner, 17 Nov 2026). */
export function PossessionForm({ id, current, wings }: { id: string; current: string; wings: number }) {
  const [state, run, pending] = useActionState(possessionAction, null);
  const [open, setOpen] = useState(false);
  /* An empty month clears every wing: ask first (owner, 19 Nov 2026). */
  const [askClear, setAskClear] = useState(false);
  if (!open)
    return (
      <button type="button" className="linkbtn" onClick={() => setOpen(true)}>
        Change possession
      </button>
    );
  return (
    <form
      action={run}
      className="soc-override"
      aria-label="Change possession"
      onSubmit={(e) => {
        const month = new FormData(e.currentTarget).get('possession');
        if (clearsPossession(month, askClear)) {
          e.preventDefault();
          setAskClear(true);
        }
      }}
    >
      <input type="hidden" name="id" value={id} />
      <input name="possession" type="month" defaultValue={current} aria-label="Possession month" onChange={() => setAskClear(false)} />
      {askClear ? (
        <>
          <span role="alert">{wings > 1 ? 'Clear possession for every wing?' : 'Clear the possession date?'}</span>
          <button type="submit" className="btn pri sm" disabled={pending}>
            {pending ? 'Saving…' : 'Yes, clear it'}
          </button>
          <button type="button" className="btn ghost sm" onClick={() => setAskClear(false)}>
            No
          </button>
        </>
      ) : (
        <>
          <button type="submit" className="btn pri sm" disabled={pending}>
            {pending ? 'Saving…' : wings > 1 ? 'Save for all wings' : 'Save'}
          </button>
          <button type="button" className="btn ghost sm" onClick={() => setOpen(false)}>
            Close
          </button>
        </>
      )}
      <Said state={state} />
    </form>
  );
}

/**
 * Mark the society done (owner, 17 Nov 2026): possession was long ago. Says
 * first what will happen to the leads, then asks once more before doing it.
 */
export function DoneSociety({ id, done, counts }: { id: string; done: { at: string; by: string | null } | null; counts: { back: number; stay: number } }) {
  const [state, run, pending] = useActionState(doneAction, null);
  const [sure, setSure] = useState(false);
  if (done)
    return (
      <form action={run} className="card soc-done" aria-label="Society done">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="undo" value="1" />
        <h2 className="soc-h2">
          <span className="chip xs">Done</span> Possession is long over
        </h2>
        <p className="muted soc-small">
          Marked done on {done.at}
          {done.by ? ` by ${done.by}` : ''}. It sits at the bottom of the list, under Done.
        </p>
        <div className="hstack" style={{ gap: 8 }}>
          <button type="submit" className="btn ghost sm" disabled={pending}>
            {pending ? 'Saving…' : 'Not done after all'}
          </button>
          <Said state={state} />
        </div>
      </form>
    );
  return (
    <form action={run} className="card soc-done" aria-label="Mark society done">
      <input type="hidden" name="id" value={id} />
      <h2 className="soc-h2">Possession done long ago?</h2>
      <p className="muted soc-small">
        Marking it done sends {counts.back.toLocaleString('en-IN')} lead{counts.back === 1 ? '' : 's'} in New and Calling 1–4 back to the pool, whoever has them. {counts.stay.toLocaleString('en-IN')} lead
        {counts.stay === 1 ? '' : 's'} in Effective Lead and later (and Junk, Lost, Converted) stay as they are.
      </p>
      <div className="hstack" style={{ gap: 8 }}>
        {sure ? (
          <>
            <button type="submit" className="btn pri sm" disabled={pending}>
              {pending ? 'Marking done…' : `Yes, mark done${counts.back ? ` and return ${counts.back}` : ''}`}
            </button>
            <button type="button" className="btn ghost sm" disabled={pending} onClick={() => setSure(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="btn sec sm" onClick={() => setSure(true)}>
            Mark society done
          </button>
        )}
        <Said state={state} />
      </div>
    </form>
  );
}

export function LeadWing({ societyId, clientId, wingId, wings }: { societyId: string; clientId: string; wingId: string | null; wings: { id: string; name: string }[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <select
        defaultValue={wingId ?? ''}
        disabled={pending}
        aria-label="Wing"
        onChange={(e) => {
          const v = e.target.value || null;
          start(async () => {
            const r = await leadWingAction(societyId, clientId, v);
            setError(r.error ?? null);
          });
        }}
      >
        <option value="">No wing</option>
        {wings.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
      {error ? <span className="soc-err"> {error}</span> : null}
    </>
  );
}

/**
 * The weekly plan card (owner, 26 Dec 2026): the next step typed by hand
 * (empty: the suggested one shows on the weekly report), a hold until a
 * month with why, the project value in lakh, and far away.
 */
export function PlanForm({
  id,
  plan,
  startOpen = false,
}: {
  id: string;
  plan: {
    categoryOverride: string | null;
    categoryReason: string | null;
    weeklyCalls: number | null;
    weekFirst: boolean;
    actionNote: string | null;
    holdUntil: string | null;
    holdReason: string | null;
    valueFrom: number | null;
    valueTo: number | null;
    farAway: boolean;
  };
  /** Opened from the weekly report's "Change" link. */
  startOpen?: boolean;
}) {
  const [state, run, pending] = useActionState(planAction, null);
  const [open, setOpen] = useState(startOpen);
  /* Kept in state: a form action resets plain inputs after every save, so a refusal ("say why it is on hold") would wipe what was typed. */
  const [f, setF] = useState({
    category: plan.categoryOverride ?? '',
    categoryReason: plan.categoryReason ?? '',
    weeklyCalls: plan.weeklyCalls === null ? '' : String(plan.weeklyCalls),
    weekFirst: plan.weekFirst,
    action: plan.actionNote ?? '',
    valueFrom: plan.valueFrom === null ? '' : String(plan.valueFrom),
    valueTo: plan.valueTo === null ? '' : String(plan.valueTo),
    holdUntil: plan.holdUntil ?? '',
    holdReason: plan.holdReason ?? '',
    farAway: plan.farAway,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  if (!open)
    return (
      <button type="button" className="linkbtn" onClick={() => setOpen(true)}>
        Change the plan
      </button>
    );
  return (
    <form
      className="soc-form"
      aria-label="Change the plan"
      /* Submitted by hand, not through action=, so React does not reset the
         form afterwards: a reset puts a dropdown back on its first option
         even when its value is kept in state. */
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => run(data));
      }}
    >
      <input type="hidden" name="id" value={id} />
      <div className="soc-grid">
        <label>
          Group
          <select name="category" value={f.category} onChange={set('category')} aria-label="Group">
            <option value="">Automatic (the rules decide)</option>
            {HAND_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Why this group {f.category ? '' : <span className="muted">(only when set by hand)</span>}
          <input name="categoryReason" maxLength={200} value={f.categoryReason} onChange={set('categoryReason')} placeholder="Possession moved to May" disabled={!f.category} />
        </label>
        <label>
          Calls this week <span className="muted">(empty: automatic; 0 skips this week)</span>
          <input name="weeklyCalls" inputMode="numeric" maxLength={5} value={f.weeklyCalls} onChange={set('weeklyCalls')} placeholder="150" />
        </label>
        <label className="hstack" style={{ gap: 8, flexDirection: 'row', alignItems: 'center' }}>
          <input type="checkbox" name="weekFirst" checked={f.weekFirst} onChange={(e) => setF((x) => ({ ...x, weekFirst: e.target.checked }))} /> First in the owner&apos;s week
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          Next step <span className="muted">(empty: the suggested one)</span>
          <input name="action" maxLength={300} value={f.action} onChange={set('action')} placeholder="Call B wing only; check junk first" />
        </label>
        <label>
          Value from, in lakh
          <input name="valueFrom" inputMode="numeric" maxLength={3} value={f.valueFrom} onChange={set('valueFrom')} placeholder="8" />
        </label>
        <label>
          Value to, in lakh
          <input name="valueTo" inputMode="numeric" maxLength={3} value={f.valueTo} onChange={set('valueTo')} placeholder="10" />
        </label>
        <label>
          Hold until <span className="muted">(optional)</span>
          <input name="holdUntil" type="month" value={f.holdUntil} onChange={set('holdUntil')} aria-label="Hold until" />
        </label>
        <label>
          Why on hold
          <input name="holdReason" maxLength={200} value={f.holdReason} onChange={set('holdReason')} placeholder="Possession moved to May" />
        </label>
        <label className="hstack" style={{ gap: 8, flexDirection: 'row', alignItems: 'center' }}>
          <input type="checkbox" name="farAway" checked={f.farAway} onChange={(e) => setF((x) => ({ ...x, farAway: e.target.checked }))} /> Far away (last in its group)
        </label>
      </div>
      <div className="hstack" style={{ gap: 8 }}>
        <button type="submit" className="btn pri sm" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn ghost sm" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <Said state={state} />
    </form>
  );
}

/** A person's calls a day in the weekly plan, from the report (owner, 26 Dec 2026). Heads only. */
export function CallsPerDayForm({ memberId, perDay }: { memberId: string; perDay: number }) {
  const [state, run, pending] = useActionState(callsPerDayAction, null);
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(String(perDay));
  if (!open)
    return (
      <button type="button" className="linkbtn soc-small" onClick={() => setOpen(true)}>
        {perDay} calls a day · Change
      </button>
    );
  return (
    <form action={run} className="hstack soc-inline" aria-label="Calls a day">
      <input type="hidden" name="memberId" value={memberId} />
      <input name="perDay" inputMode="numeric" maxLength={3} value={v} onChange={(e) => setV(e.target.value)} aria-label="Calls a day" style={{ width: 70 }} />
      <button type="submit" className="btn sm pri" disabled={pending}>
        Save
      </button>
      <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>
        Close
      </button>
      <Said state={state} />
    </form>
  );
}
