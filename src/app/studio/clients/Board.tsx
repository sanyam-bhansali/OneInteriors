'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useActionState, useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { LineIcon } from '../ui/icons';
import { SOCIETY_LIST_ID, SocietyNames } from './societies/SocietyNames';
import { formatINRCompact } from '@/lib/money';
// Values from the PURE module. `clients.ts` carries `server-only`, and a label
// map is a value rather than a type — importing it from there pulls Prisma into
// the browser bundle and the build stops. CONTRIBUTING §9.5.
import {
  SOURCE_LABELS,
  LOST_LABELS,
  BOARD_KINDS,
  colourOf,
  BIN_DAYS,
  QUIET_AFTER_DAYS,
  type ClientSourceName,
  type LostReasonName,
} from '@/modules/studio-practice/vocabulary';
import { groupBy } from '@/modules/studio-practice/field-values';
import type { ClientRow } from '@/modules/studio-practice/clients';
import type { StageRow } from '@/modules/studio-practice/stages';
import type { FieldRow } from '@/modules/studio-practice/fields';
import {
  addClientAction,
  updateClientAction,
  setStageAction,
  assignAction,
  logContactAction,
  binAction,
  removeDemoLeadAction,
} from './actions';
import { IDLE } from '../form-state';
import { moreCardsAction } from './list-actions';
import { DragBoard, DragHandle, DropColumn, useCardDrag } from './Dnd';



/* The design's field and buttons (studio-ui.css, clients.css). */
const input = 'fld';
const primary = 'btn pri';
const quiet = 'btn sec sm';

function overdue(date: Date | null, today: Date): boolean {
  return date !== null && date <= today;
}

function dueLabel(date: Date | null, today: Date): string | null {
  if (!date) return null;
  const days = Math.round((date.getTime() - today.getTime()) / 86_400_000);
  if (days < -1) return `${Math.abs(days)}d late`;
  if (days === -1) return 'Yesterday';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days <= 7) return `In ${days}d`;
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/**
 * Has this one gone quiet?
 *
 * The same line the server counts on — one constant, so the badge on a card
 * and the number in the team list can never disagree. Never contacted
 * counts — an imported list is entirely that, and those are exactly the rows
 * somebody needs to start on.
 */
function quiet7(at: Date | null): boolean {
  if (at === null) return true;
  return Date.now() - at.getTime() > QUIET_AFTER_DAYS * 86_400_000;
}

/**
 * How long since anybody spoke to them.
 *
 * "Never" and "a long time ago" read differently on purpose: one is an
 * imported row waiting to be started, the other is somebody being dropped.
 */
function contactLabel(at: Date | null): string {
  if (!at) return 'Not contacted yet';
  const days = Math.floor((Date.now() - at.getTime()) / 86_400_000);
  if (days <= 0) return 'Spoke today';
  if (days === 1) return 'Spoke yesterday';
  if (days < 7) return `Spoke ${days}d ago`;
  if (days < 28) return `Spoke ${Math.floor(days / 7)}w ago`;
  return `Spoke ${at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
}

/** A stage's colour, as a chip. */
function StageTag({ name, colour }: { name: string; colour: string }) {
  const c = colourOf(colour);
  return (
    <span className="s-tag" style={{ background: c.wash, color: c.ink }}>
      {name}
    </span>
  );
}

/**
 * The studio's own fields, as form inputs.
 *
 * Every one is named `custom.<key>` — the prefix is what stops a studio that
 * defines a field called "name" from silently overwriting the client's name
 * when the form posts. See `custom()` in `actions.ts`.
 */
function CustomFields({
  fields,
  values,
}: {
  fields: FieldRow[];
  values?: Record<string, string>;
}) {
  if (fields.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-3">
      {fields.map((f) => (
        <label key={f.id} className="flex min-w-[9rem] flex-1 flex-col gap-1.5">
          <span className="lbl">{f.label}</span>
          {f.type === 'SELECT' ? (
            <select name={`custom.${f.key}`} defaultValue={values?.[f.key] ?? ''} className={input}>
              <option value="">—</option>
              {f.options.map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          ) : (
            <input
              name={`custom.${f.key}`}
              defaultValue={values?.[f.key] ?? ''}
              type={f.type === 'DATE' ? 'date' : 'text'}
              inputMode={f.type === 'NUMBER' ? 'decimal' : undefined}
              className={`${input} ${f.type === 'NUMBER' ? 'mono text-right' : ''}`}
            />
          )}
        </label>
      ))}
    </div>
  );
}

/**
 * Who has this one, and a way to change it.
 *
 * ## Why "Take it" is its own button
 *
 * Assigning something to yourself is the single most common assignment in a
 * small studio, and making it a two-step — open a menu, find your own name in
 * a list of three — is enough friction that people skip it, which leaves the
 * pool full and the counts meaningless.
 *
 * ## Why this is hidden in a one-person studio
 *
 * A sole practitioner assigning every client to themselves is a chore that
 * produces no information. So when there is nobody to assign TO, the whole
 * control disappears rather than sitting there saying "Unassigned" on two
 * hundred cards.
 */
function Assign({
  clientId,
  assignedToId,
  assignedToName,
  members,
  meId,
}: {
  clientId: string;
  assignedToId: string | null;
  assignedToName: string | null;
  members: { id: string; name: string }[];
  meId: string | null;
}) {
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (members.length < 2) return null;

  const run = (memberId: string | null) =>
    start(async () => {
      const result = await assignAction([clientId], memberId);
      setError('ok' in result && !result.ok ? result.error : null);
    });

  return (
    <>
      {assignedToId === null ? (
        <>
          <span className="s-tag !bg-[var(--s-accent-wash)] !text-[var(--s-accent-deep)]">
            Nobody
          </span>
          {meId ? (
            <button type="button" disabled={busy} onClick={() => run(meId)} className={quiet}>
              Take it
            </button>
          ) : null}
        </>
      ) : (
        <span className="s-tag">{assignedToName}</span>
      )}

      <select
        aria-label="Who is working on this"
        value={assignedToId ?? ''}
        disabled={busy}
        onChange={(e) => run(e.target.value === '' ? null : e.target.value)}
        className={`${input} max-w-[8.5rem] py-1 text-[12.5px]`}
      >
        <option value="">Nobody</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>{m.name}</option>
        ))}
      </select>

      {error ? (
        <span role="alert" className="text-[12px] text-[var(--s-bad)]">{error}</span>
      ) : null}
    </>
  );
}

/**
 * Delete one, with thirty days to change your mind.
 *
 * Two clicks, and the second one says the name. The message the module sends
 * back when a client carries quotations or projects is shown as-is, because it
 * names who is blocking and that is the only useful thing to know.
 */
function Bin({ id, name }: { id: string; name: string }) {
  const [asking, setAsking] = useState(false);
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className="mt-2.5 self-start text-[12.5px] text-[var(--s-ink-3)] underline hover:text-[var(--s-bad)]"
      >
        Delete
      </button>
    );
  }

  return (
    <div className="mt-2.5 flex flex-col gap-2 border-t border-[var(--s-rule-soft)] pt-2.5">
      <p className="m-0 text-[12.5px] text-[var(--s-ink-2)]">
        Delete {name}? You have {BIN_DAYS} days to get them back.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            start(async () => {
              const result = await binAction([id]);
              setError('ok' in result && !result.ok ? result.error : null);
              if ('ok' in result && result.ok) setAsking(false);
            })
          }
          className={quiet}
        >
          {busy ? 'Deleting…' : 'Yes, delete'}
        </button>
        <button type="button" onClick={() => { setAsking(false); setError(null); }} className={quiet}>
          Keep
        </button>
      </div>
      {error ? (
        <p role="alert" className="m-0 text-[12.5px] text-[var(--s-bad)]">{error}</p>
      ) : null}
    </div>
  );
}

/**
 * One client, as a card.
 *
 * The card carries what you need on the phone: name, number, what you owe them
 * next and when. The stage moves with one click on the arrow — dragging is the
 * obvious gesture and the wrong one here, because this gets used on a phone at
 * a site where a drag is a scroll.
 *
 * "One click along" now means one click along THE STUDIO'S list, in their
 * order, which is why the next stage arrives as a prop rather than being
 * computed from a constant.
 */
function Card({
  client,
  today,
  stages,
  fields,
  next,
  members,
  meId,
  draggable,
  seesAll,
}: {
  /** Owner or PM: assign and delete from the card. A salesperson does neither. */
  seesAll: boolean;
  client: ClientRow;
  today: Date;
  stages: StageRow[];
  fields: FieldRow[];
  next: StageRow | null;
  members: { id: string; name: string }[];
  meId: string | null;
  /**
   * Off while a move is in flight for this card.
   *
   * Dragging a card that is already being written produces two moves racing
   * each other, and the loser silently wins on the next refresh.
   */
  draggable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(updateClientAction, IDLE);
  const [moving, startMove] = useTransition();
  const [moveError, setMoveError] = useState<string | null>(null);
  const [calling, startCall] = useTransition();

  useEffect(() => {
    if ('ok' in state && state.ok) setOpen(false);
  }, [state]);

  const late = overdue(client.nextActionOn, today);
  const shown = fields.filter((f) => client.fields[f.key]);

  /* Listeners on the card AND on the handle; the ARIA attributes on the
     handle alone. See the docblock in Dnd.tsx — pulling the card is the
     gesture people actually try, and the controls on it still click. */
  const { cardRef, cardProps, handleProps, handleRef, isDragging } = useCardDrag(
    client.id,
    client.stageId,
    /* Not while it is open. An expanded card is a form, and a form is mostly
       whitespace between controls — every press on that whitespace would
       otherwise be a press on a draggable card. Nobody reorganises a board
       and fills in a field in the same gesture. */
    !draggable || open,
  );

  return (
    <li
      ref={cardRef}
      {...cardProps}
      /* Faded in place rather than removed. Pulling the node out reflows
         every card below it the instant a drag starts, so the column jumps
         under the cursor.

         `touch-manipulation` rather than `touch-none`: the board scrolls
         sideways and the page scrolls down, and a card that swallowed both
         would trap a phone. The 200ms hold is what separates a swipe from a
         pick-up — see CardTouchSensor. */
      className={`s-card touch-manipulation p-3 ${draggable && !open ? 'cursor-grab active:cursor-grabbing' : ''} ${
        late ? '!border-[var(--s-accent)]' : ''
      } ${isDragging ? 'opacity-40' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-1.5">
          <span className="mt-0.5 flex-none">
            <DragHandle
              label={`Move ${client.name} to another column`}
              disabled={!draggable}
              handleRef={handleRef}
              {...handleProps}
            />
          </span>
          <div className="min-w-0">
            {/* The name opens the lead page (Studio OS Phase 1): calls, files, quotations, booking. */}
            <Link
              href={`/studio/clients/${client.id}`}
              onPointerDown={(e) => e.stopPropagation()}
              className="m-0 block truncate text-[14.5px] font-semibold text-[var(--s-ink)] no-underline hover:underline"
            >
              {client.name}
            </Link>
            {client.phone ? (
              <a
                href={`tel:${client.phone}`}
                className="s-num text-[12.5px] text-[var(--s-accent)] no-underline"
              >
                {client.phone}
              </a>
            ) : null}
          </div>
        </div>
        {client.quotedPaise ? (
          <span className="s-num flex-none text-[13px] font-semibold">
            {formatINRCompact(client.quotedPaise)}
          </span>
        ) : null}
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {/* First in the row, because everything else on this card is a claim
            about a person and this says there is no person. The name carries
            "Sample" too — a badge is a rendering decision and could be lost in
            a redesign, where the name survives into a CSV export. */}
        {client.isDemo ? <span className="s-tag s-tag-demo">Sample</span> : null}
        <span
          className={`s-tag ${
            client.fromMarketplace ? '!bg-[var(--s-accent-wash)] !text-[var(--s-accent-deep)]' : ''
          }`}
        >
          {client.leadSourceName ?? SOURCE_LABELS[client.source]}
        </span>
        {client.config ? <span className="s-tag">{client.config}</span> : null}
        {client.society ? <span className="s-tag">{client.society}</span> : null}
        {/* Whatever the studio decided was worth capturing. */}
        {shown.map((f) => (
          <span key={f.id} className="s-tag" title={f.label}>
            {client.fields[f.key]}
          </span>
        ))}
      </div>

      {client.nextAction ? (
        <p className="m-0 mt-2 text-[13px] leading-snug text-[var(--s-ink-2)]">
          {client.nextAction}
          {client.nextActionOn ? (
            <span
              className={`ml-1.5 ${late ? 'font-semibold text-[var(--s-accent)]' : 'text-[var(--s-ink-3)]'}`}
            >
              · {dueLabel(client.nextActionOn, today)}
            </span>
          ) : null}
        </p>
      ) : (
        <p className="m-0 mt-2 text-[12.5px] italic text-[var(--s-ink-3)]">No follow-up set</p>
      )}

      {/* Last contact sits under the follow-up because the two answer
          different questions: what is owed, and whether anybody is actually
          doing it. A card can have a tidy follow-up note and not have been
          touched in a month. */}
      <p
        className={`m-0 mt-1 text-[12px] ${
          quiet7(client.lastContactedAt) ? 'font-medium text-[var(--s-accent)]' : 'text-[var(--s-ink-3)]'
        }`}
      >
        {contactLabel(client.lastContactedAt)}
      </p>

      <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--s-rule-soft)] pt-2.5">
        {seesAll ? <Assign
          clientId={client.id}
          assignedToId={client.assignedToId}
          assignedToName={client.assignedToName}
          members={members}
          meId={meId}
        /> : null}
        <button type="button" onClick={() => setOpen(!open)} className={quiet}>
          {open ? 'Close' : 'Update'}
        </button>
        <button
          type="button"
          disabled={calling}
          title="Records that somebody spoke to them today"
          onClick={() => startCall(async () => { await logContactAction(client.id); })}
          className={quiet}
        >
          Spoke to them
        </button>
        {next ? (
          <button
            type="button"
            disabled={moving}
            onClick={() =>
              startMove(async () => {
                const result = await setStageAction(client.id, next.id);
                setMoveError(result && 'ok' in result && !result.ok ? result.error : null);
              })
            }
            className={quiet}
          >
            → {next.name}
          </button>
        ) : null}
      </div>

      {moveError ? (
        <p role="alert" className="m-0 mt-2 text-[12.5px] text-[var(--s-bad)]">{moveError}</p>
      ) : null}

      {open ? (
        <form action={action} className="mt-2.5 flex flex-col gap-2">
          <input type="hidden" name="id" value={client.id} />

          <label className="flex flex-col gap-1">
            <span className="s-label">Column</span>
            <select name="stageId" defaultValue={client.stageId} className={input}>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="s-label">If lost, why</span>
            <select name="lostReason" defaultValue={client.lostReason ?? ''} className={input}>
              <option value="">—</option>
              {(Object.keys(LOST_LABELS) as LostReasonName[]).map((r) => (
                <option key={r} value={r}>{LOST_LABELS[r]}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="s-label">Next thing to do</span>
            <input name="nextAction" defaultValue={client.nextAction ?? ''} className={input} />
          </label>

          <label className="flex flex-col gap-1">
            <span className="s-label">On</span>
            <input
              type="date"
              name="nextActionOn"
              defaultValue={
                client.nextActionOn ? client.nextActionOn.toISOString().slice(0, 10) : ''
              }
              className={input}
            />
          </label>

          <CustomFields fields={fields} values={client.fields} />

          <button type="submit" disabled={pending} className={primary}>
            {pending ? 'Saving…' : 'Save'}
          </button>

          {'ok' in state && !state.ok ? (
            <p role="alert" className="m-0 text-[12.5px] text-[var(--s-bad)]">
              {state.error}
            </p>
          ) : null}
        </form>
      ) : null}

      {/* Delete lives inside the opened card, never in the always-visible
          footer. This gets used one-handed on a phone, and a delete button
          sitting next to "→ next stage" is a delete button pressed by
          accident. It is reversible for thirty days, but a card that vanishes
          mid-scroll is still alarming. */}
      {open && seesAll ? <Bin id={client.id} name={client.name} /> : null}
    </li>
  );
}

/**
 * Adding a client.
 *
 * ## Why this is a sheet and not a popover
 *
 * It was an absolutely positioned panel hanging off the header button. Three
 * things were wrong with that and all three read to the person using it as
 * "I cannot add a client":
 *
 *   1. It is anchored inside the page header. Any ancestor that clips, any
 *      narrow window where the header wraps, and the panel is off-screen or
 *      cut in half with the Add button below the fold.
 *   2. It never closed. On success the form sat there still full of the name
 *      you had just typed, with no confirmation — so the natural read is that
 *      nothing happened, and the natural next move is to press Add again.
 *   3. On an empty list the header was the ONLY way in. If it failed you, the
 *      page had no other door.
 *
 * A fixed sheet with its own backdrop cannot be clipped by anything, closes
 * itself when the row is written, and is reachable from the empty state too.
 */
function AddClient({ label, fields, sources = [], startOpen = false }: { label: string; fields: FieldRow[]; sources?: { id: string; name: string }[]; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [state, action, pending] = useActionState(addClientAction, IDLE);
  const router = useRouter();

  /* Opened by ?add=1: take the flag off the address, so the refresh after adding does not open it again. */
  useEffect(() => {
    if (!startOpen) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('add')) return;
    url.searchParams.delete('add');
    router.replace(`${url.pathname}${url.search}`, { scroll: false });
  }, [startOpen, router]);

  // Close when the row is actually written — not when the form is submitted.
  useEffect(() => {
    if ('ok' in state && state.ok) setOpen(false);
  }, [state]);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={primary}>
        {label.startsWith('+ ') ? (
          <>
            <LineIcon name="plus" size={17} />
            {label.slice(2)}
          </>
        ) : (
          label
        )}
      </button>
    );
  }

  return (
    <div className="overlay" style={{ overflowY: 'auto', padding: '48px 16px' }}>
      <button type="button" aria-label="Cancel" onClick={() => setOpen(false)} className="scrim" />
      {/* Sent by hand, not `action=`: React empties a form after its action, so the duplicate warning wiped what was typed (16 Dec 2026). */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => action(data));
        }}
        className="cl-sheet"
        style={{ width: 'min(32rem, 100%)', padding: 20, gap: 14, maxHeight: 'none', overflow: 'visible' }}>
        <p style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Add a client</p>

        <label className="flex flex-col gap-1.5">
          <span className="lbl">Name</span>
          <input name="name" required autoFocus placeholder="Mrs Kothari" className={input} />
        </label>

        <div className="flex flex-wrap gap-3">
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="lbl">Phone</span>
            <input name="phone" inputMode="tel" className={input} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="lbl">Config</span>
            <input name="config" placeholder="3 BHK" className={input} style={{ width: '6.5rem' }} />
          </label>
        </div>

        <div className="flex flex-wrap gap-3">
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="lbl">Society or area</span>
            <input name="society" placeholder="Kalyani Nagar" className={input} list={SOCIETY_LIST_ID} autoComplete="off" />
            <SocietyNames />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="lbl">Where from</span>
            <select name="source" defaultValue="WALK_IN" className={input}>
              {(Object.keys(SOURCE_LABELS) as ClientSourceName[])
                // Ours is not a choice anyone makes by hand — a One Interiors
                // client arrives through the introduction, and offering it here
                // would let a walk-in be mislabelled as one of ours, which
                // corrupts the one report that says whether we are worth paying.
                .filter((s) => s !== 'ONE_INTERIORS')
                .map((s) => (
                  <option key={s} value={s}>{SOURCE_LABELS[s]}</option>
                ))}
              {/* The studio's own names (Settings, Lead sources). */}
              {sources.map((o) => (
                <option key={o.id} value={`own:${o.id}`}>{o.name}</option>
              ))}
            </select>
          </label>
        </div>

        <CustomFields fields={fields} />

        <div className="flex flex-wrap gap-3">
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="lbl">Next thing to do</span>
            <input name="nextAction" placeholder="Call back with a rough number" className={input} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="lbl">On</span>
            <input type="date" name="nextActionOn" className={input} />
          </label>
        </div>

        <div className="hstack">
          <button type="submit" disabled={pending} className={primary}>
            {pending ? 'Adding…' : 'Add'}
          </button>
          <button type="button" onClick={() => setOpen(false)} className={quiet}>
            Cancel
          </button>
        </div>

        {'ok' in state && !state.ok ? (
          <div role="alert" className="flex flex-col gap-2">
            <p className="cl-err">{state.error}</p>

            {/* The override, beside the reason and only after it.
                A "add anyway" checkbox sitting on the form before anybody has
                been warned is a checkbox everybody ticks out of habit, which
                is the same as having no duplicate check at all. It appears
                once, attached to the specific refusal it overrules. */}
            {'askAgain' in state ? (
              <label className="flex items-center gap-2 text-[12.5px] text-[var(--s-ink-2)]">
                <input
                  type="checkbox"
                  name={state.askAgain.field}
                  value="1"
                  className="h-3.5 w-3.5 accent-[var(--s-accent)]"
                />
                {state.askAgain.label}
              </label>
            ) : null}
          </div>
        ) : null}
      </form>
    </div>
  );
}

/**
 * The strip above the board, while the sample is on it.
 *
 * Three jobs, in this order: say it is not real, say what to do with it, and
 * get out of the way. It does not explain the board — the walkthrough does
 * that, and two panels explaining the same screen is one too many.
 *
 * "It is not counted in anything" is on screen rather than only in the schema
 * because it is the studio's first question the moment they notice a lead they
 * did not add, and the answer is the reason the sample is allowed to exist.
 */
function DemoStrip() {
  const [busy, start] = useTransition();
  const [gone, setGone] = useState(false);

  // Optimistic: the row is removed the moment they press, because waiting for
  // a round trip to watch an example disappear is a strange thing to ask.
  if (gone) return null;

  return (
    <div className="s-card flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <p className="m-0 max-w-[62ch] text-[14px] leading-snug">
        <span className="font-semibold">There is a sample lead on your board.</span>{' '}
        <span className="text-[var(--s-ink-2)]">
          Drag it, open it, change the date — it behaves exactly like a real one. It is not counted
          in any of your figures.
        </span>
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setGone(true);
          start(async () => {
            const result = await removeDemoLeadAction();
            // Put it back if the delete failed, rather than leaving them
            // looking at a board that will have the sample again on reload.
            // `State` is a union carrying an idle member, so the narrowing has
            // to test for the key before reading it — see form-state.ts.
            if ('ok' in result && !result.ok) setGone(false);
          });
        }}
        className={`${quiet} ml-auto`}
      >
        {busy ? 'Removing…' : 'Remove the sample'}
      </button>
    </div>
  );
}

export function AddClientButton({ fields, sources }: { fields: FieldRow[]; sources?: { id: string; name: string }[] }) {
  return <AddClient label="+ Add a client" fields={fields} sources={sources} />;
}

/** "+ Add lead" in the leads header (the AxLeads look). */
export function AddLeadButton({ fields, sources, startOpen = false }: { fields: FieldRow[]; sources?: { id: string; name: string }[]; startOpen?: boolean }) {
  /* `startOpen`: Home's "Add a lead" lands here with ?add=1 and the form already open (sales walkthrough, 19 Nov 2026). */
  return <AddClient label="+ Add a client" fields={fields} sources={sources} startOpen={startOpen} />;
}

/** The same form, reached from the empty state. See the note on `AddClient`. */
export function AddFirstClientButton({ fields, sources }: { fields: FieldRow[]; sources?: { id: string; name: string }[] }) {
  return <AddClient label="Add the first one" fields={fields} sources={sources} />;
}

/**
 * The board.
 *
 * ## The columns are the studio's, not ours
 *
 * They come from `studio_stages` in the studio's order, with the studio's
 * names and colours, and there may be three of them or eleven. That is the
 * whole point of the pipeline being a table — a studio whose process is
 * "New → Calling 1 → Calling 2 → Effective lead → Floor plan pending →
 * Quotation pending → Quotation shared" can now write it down, and the
 * software counts, sorts and moves along THAT list.
 *
 * Columns scroll sideways rather than shrinking, because eleven columns in a
 * responsive grid is eleven unreadable columns.
 *
 * ## Grouping
 *
 * A studio can mark any of its own text, list or date fields as groupable in
 * Settings → Fields, and then group the list by it — which for a studio
 * working one tower at a time is the difference between a list of 200 names
 * and a list of nine buildings.
 */
export function Board({
  clients,
  stages,
  fields,
  members,
  meId,
  seesAll = true,
  columns,
  closedCount,
  query,
  poolCount = 0,
}: {
  /** Owner or PM (Studio OS Phase 1). A salesperson sees only their own leads and no pool controls. */
  seesAll?: boolean;
  /** The first 50 cards of each column (leads at scale), already filtered by the server. */
  clients: ClientRow[];
  stages: StageRow[];
  fields: FieldRow[];
  /** Everyone who can be given work. One name means the controls stay hidden. */
  members: { id: string; name: string }[];
  /** The signed-in person's membership row, for "Take it". */
  meId: string | null;
  /** Per column: how many leads match, and how many are due, counted in SQL. */
  columns: { stageId: string; count: number; due: number }[];
  /** Finished and lost leads matching the filters. */
  closedCount: number;
  /** The filters as a query string, for "Show more" and the list links. */
  query: string;
  /** Open leads nobody has (owner, PM), counted in SQL. */
  poolCount?: number;
}) {
  const today = useMemo(() => {
    const d = new Date();
    d.setHours(23, 59, 59, 999);
    return d;
  }, []);

  const groupable = fields.filter((f) => f.groupBy);
  const [grouping, setGrouping] = useState('');

  /**
   * Cards loaded by "Show more", per column (leads at scale). The board
   * draws the first 50 of each column; more arrive 50 at a time, with the
   * same filters, from the server.
   */
  const [extra, setExtra] = useState<Record<string, ClientRow[]>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const [, startMore] = useTransition();
  useEffect(() => setExtra({}), [clients]);
  const all = useMemo(() => {
    const seen = new Set(clients.map((c) => c.id));
    return [...clients, ...Object.values(extra).flat().filter((c) => !seen.has(c.id))];
  }, [clients, extra]);
  const countOf = new Map(columns.map((c) => [c.stageId, c]));

  function showMore(stageId: string, loaded: number) {
    setLoading(stageId);
    startMore(async () => {
      const more = await moreCardsAction(query, stageId, loaded);
      setExtra((e) => ({ ...e, [stageId]: [...(e[stageId] ?? []), ...more] }));
      setLoading(null);
    });
  }

  /**
   * Where a dragged card has been put, before the server agrees.
   *
   * Keyed by client id. Without this the card snaps back to its old column
   * for the length of a round trip and then jumps to the new one, which
   * reads as the drag having failed.
   *
   * Cleared per-card rather than wholesale: two people moving two cards at
   * once must not clear each other's optimism, and `revalidatePath` will
   * deliver the real rows shortly either way.
   */
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [inFlight, setInFlight] = useState<Record<string, true>>({});
  const [dragError, setDragError] = useState<string | null>(null);
  const [, startDrag] = useTransition();

  const stageOf = (c: ClientRow) => moved[c.id] ?? c.stageId;

  function moveCard(clientId: string, stageId: string) {
    setDragError(null);
    setMoved((m) => ({ ...m, [clientId]: stageId }));
    setInFlight((f) => ({ ...f, [clientId]: true }));

    startDrag(async () => {
      const result = await setStageAction(clientId, stageId);

      setInFlight((f) => {
        const next = { ...f };
        delete next[clientId];
        return next;
      });

      /* The override is dropped either way: on failure it puts the card
         back; on success the revalidated rows carry the new stage. */
      setMoved((m) => {
        const next = { ...m };
        delete next[clientId];
        return next;
      });

      if ('error' in result) setDragError(result.error);
    });
  }

  const params = new URLSearchParams(query);
  const stageFilter = params.get('stage') ?? '';
  const board = stages.filter((s) => BOARD_KINDS.includes(s.kind)).filter((s) => !stageFilter || s.id === stageFilter);
  const closedStages = stages.filter((s) => !BOARD_KINDS.includes(s.kind));
  const closedIds = new Set(closedStages.map((s) => s.id));
  const closed = all.filter((c) => closedIds.has(stageOf(c)) && (!stageFilter || stageOf(c) === stageFilter));

  /** The next column along, in the studio's order. Null at the end. */
  const nextAfter = (stageId: string): StageRow | null => {
    const i = stages.findIndex((s) => s.id === stageId);
    return i >= 0 && i < stages.length - 1 ? (stages[i + 1] ?? null) : null;
  };

  const open = all.filter((c) => !closedIds.has(stageOf(c)));
  const groups = grouping.length > 0 ? groupBy(open, grouping) : [{ label: '', rows: open }];
  const listHref = (extraParams: Record<string, string>) => {
    const p = new URLSearchParams(query);
    for (const [k, v] of Object.entries(extraParams)) p.set(k, v);
    p.set('view', 'list');
    return `/studio/clients?${p.toString()}`;
  };

  return (
    <div className="flex flex-col gap-6">
      {all.some((c) => c.isDemo) ? <DemoStrip /> : null}

      {/* The pool is a filter on the list, not a second screen: share them
          out there, many at a time (leads at scale). */}
      {seesAll && members.length > 1 && poolCount > 0 && params.get('owner') !== 'pool' ? (
        <div className="s-card flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <p className="m-0 text-[14px]">
            <span className="s-num font-semibold">{poolCount.toLocaleString('en-IN')}</span>{' '}
            {poolCount === 1 ? 'open lead has' : 'open leads have'} nobody working on them.
          </p>
          <Link href="/studio/clients?view=list&owner=pool&kind=open&sort=oldest" className={`${quiet} ml-auto no-underline`}>
            Share them out
          </Link>
        </div>
      ) : null}

      {groupable.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="s-label">Group by</span>
          <select value={grouping} onChange={(e) => setGrouping(e.target.value)} className={`${input} py-1.5`}>
            <option value="">No grouping</option>
            {groupable.map((f) => (
              <option key={f.id} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
          {grouping ? <span className="text-[12.5px] text-[var(--s-ink-3)]">Grouping the cards shown; use Show more to bring in the rest.</span> : null}
        </div>
      ) : null}

      {dragError ? (
        <p role="alert" className="m-0 text-[13px] text-[var(--s-bad)]">
          {dragError}
        </p>
      ) : null}

      <DragBoard onMove={moveCard} labelFor={(id) => all.find((c) => c.id === id)?.name ?? 'this lead'}>
        {groups.map((group) => (
          <section key={group.label || 'all'} className="flex flex-col gap-2">
            {group.label ? (
              <h2 className="m-0 flex items-baseline gap-2 text-[15px] font-semibold">
                {group.label}
                <span className="s-num s-label">{group.rows.length}</span>
              </h2>
            ) : null}

            <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2">
              {board.map((stage) => {
                const items = group.rows.filter((c) => stageOf(c) === stage.id);
                const loaded = all.filter((c) => c.stageId === stage.id).length;
                const counts = countOf.get(stage.id);
                const total = group.label ? items.length : Math.max(counts?.count ?? 0, items.length);
                const due = group.label ? items.filter((c) => overdue(c.nextActionOn, today)).length : (counts?.due ?? 0);
                const c = colourOf(stage.colour);

                return (
                  <DropColumn
                    key={stage.id}
                    /* Namespaced by group: every group draws the same columns. */
                    dropId={`${group.label || 'all'}::${stage.id}`}
                    stageId={stage.id}
                    stageName={stage.name}
                    className="flex w-[17.5rem] flex-none snap-start flex-col gap-2 rounded-[12px] bg-[var(--s-surface-2)] p-2.5"
                  >
                    <div className="flex items-baseline justify-between gap-2 px-1">
                      <h3 className="m-0 flex items-center gap-2 text-[13.5px] font-semibold">
                        <span aria-hidden className="inline-block h-2 w-2 flex-none rounded-full" style={{ background: c.dot }} />
                        <span className="truncate">{stage.name}</span>
                      </h3>
                      <span className="s-num s-label flex-none">
                        {due > 0 ? `${due.toLocaleString('en-IN')} due · ` : ''}
                        {total.toLocaleString('en-IN')}
                      </span>
                    </div>

                    {items.length === 0 ? (
                      <p className="m-0 px-1 py-3 text-[12.5px] italic text-[var(--s-ink-3)]">Nothing here.</p>
                    ) : (
                      <ul className="m-0 flex list-none flex-col gap-2 p-0">
                        {items.map((client) => (
                          <Card
                            key={client.id}
                            client={client}
                            today={today}
                            stages={stages}
                            fields={fields}
                            next={nextAfter(client.stageId)}
                            members={members}
                            meId={meId}
                            draggable={!inFlight[client.id]}
                            seesAll={seesAll}
                          />
                        ))}
                      </ul>
                    )}

                    {!group.label && (counts?.count ?? 0) > loaded ? (
                      <div className="flex flex-col gap-1 px-1">
                        <button type="button" disabled={loading === stage.id} onClick={() => showMore(stage.id, loaded)} className={quiet}>
                          {loading === stage.id ? 'Loading…' : `Show ${Math.min(50, (counts?.count ?? 0) - loaded)} more`}
                        </button>
                        <Link href={listHref({ stage: stage.id })} className="text-center text-[12px] text-[var(--s-ink-3)]">
                          All {(counts?.count ?? 0).toLocaleString('en-IN')} as a list
                        </Link>
                      </div>
                    ) : null}
                  </DropColumn>
                );
              })}
            </div>
          </section>
        ))}
      </DragBoard>

      {closedCount > 0 ? (
        <details>
          <summary className="mb-3 cursor-pointer select-none text-[13.5px] font-medium text-[var(--s-ink-2)]">
            Finished and gone ({closedCount.toLocaleString('en-IN')})
          </summary>
          <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0 md:grid-cols-2 xl:grid-cols-3">
            {closed.map((c) => (
              <li key={c.id} className="s-card flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3">
                <Link href={`/studio/clients/${c.id}`} className="text-[14px] font-medium text-[var(--s-ink)] no-underline hover:underline">
                  {c.name}
                </Link>
                <span className="s-label">{c.leadSourceName ?? SOURCE_LABELS[c.source]}</span>
                <span className="ml-auto flex items-center gap-2">
                  <StageTag name={c.stageName} colour={c.stageColour} />
                  {c.stageKind === 'LOST' && c.lostReason ? <span className="text-[12.5px] text-[var(--s-ink-3)]">{LOST_LABELS[c.lostReason]}</span> : null}
                </span>
              </li>
            ))}
          </ul>
          {closedCount > closed.length ? (
            <p className="m-0 mt-3 text-[13px]">
              <Link href={listHref({ kind: 'closed' })} className="text-[var(--s-accent)]">
                See all {closedCount.toLocaleString('en-IN')} in the list
              </Link>
            </p>
          ) : null}
        </details>
      ) : null}
    </div>
  );
}
