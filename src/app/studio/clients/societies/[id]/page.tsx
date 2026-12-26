import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import '../../clients.css';
import '../societies.css';
import { getSociety, mySocietyAccess, societyPeople } from '@/modules/studio-practice/societies';
import { PRIORITY_LABEL, HEAT_LABEL, monthLabel } from '@/modules/studio-practice/society-rules';
import { CATEGORY_LABEL, valueLabel, type Category } from '@/modules/studio-practice/society-plan';
import { HeatChip, PriorityChip } from '../Chips';
import { StageMixCard } from '../StageMix';
import { AssignLeads, DoneSociety, EditSociety, PossessionForm, LeadWing, NoteForm, OverrideForm, OwnerForm, PlanForm, WingForm } from '../SocietyForms';

export const metadata: Metadata = {
  title: 'Society',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const when = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** One society: its wings, notes and leads (owner, 11 Nov 2026; Max plan). */
export default async function SocietyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ plan?: string }> }) {
  const { id } = await params;
  const openPlan = (await searchParams).plan === '1';
  const access = await mySocietyAccess();
  if (!access) notFound();
  const s = await getSociety(access, id);
  if (!s) notFound();
  const people = access.mayManage ? await societyPeople(access) : [];
  const noWing = s.leads.filter((l) => !l.wingId).length;

  return (
    <main className="content cl-page soc-page">
      <p style={{ margin: 0 }}>
        <Link href="/studio/clients/societies" className="linkbtn">
          ← All societies
        </Link>
      </p>
      <div className="phead">
        <div>
          <h1>{s.name}</h1>
          <p className="muted">
            {[s.locality, s.builder, `${s.wings.length} wing${s.wings.length === 1 ? '' : 's'}`, `${s.leads.length} lead${s.leads.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
            {s.sourceSheet ? ` · from ${s.sourceSheet}${s.sourceImportedAt ? `, ${when(s.sourceImportedAt)}` : ''}` : ''}
          </p>
        </div>
        {s.mayChange ? <EditSociety id={s.id} name={s.name} locality={s.locality} builder={s.builder} /> : null}
      </div>

      <div className="soc-facts">
        <section className="card">
          <span className="soc-k">Priority</span>
          <div className="hstack" style={{ gap: 8 }}>
            <PriorityChip p={s.priority} byHand={s.priorityByHand} />
            <b>{PRIORITY_LABEL[s.priority]}</b>
          </div>
          <p className="muted soc-small">
            {s.priorityByHand
              ? `Set by hand: ${s.priorityReason}. Automatic would be ${s.autoPriority.priority}.`
              : s.autoPriority.dateMissing
                ? 'No wing has a possession date yet. Add one below.'
                : `From possession in ${monthLabel(s.autoPriority.possessionOn!)}.`}
          </p>
          {!access.scope.member.viewOnly ? (
            <PossessionForm id={s.id} wings={s.wings.length} current={s.autoPriority.possessionOn ? s.autoPriority.possessionOn.toISOString().slice(0, 7) : ''} />
          ) : null}
          {s.mayChange ? <OverrideForm id={s.id} kind="priority" current={s.priorityByHand ? s.priority : null} /> : null}
        </section>
        <section className="card">
          <span className="soc-k">Response</span>
          <div className="hstack" style={{ gap: 8 }}>
            <HeatChip h={s.heat} byHand={s.heatByHand} />
            <b>{s.heat ? HEAT_LABEL[s.heat] : 'Too early to say'}</b>
          </div>
          <p className="muted soc-small">
            {s.heatByHand
              ? `Set by hand: ${s.heatReason}. Goes back to the calls after 30 days.`
              : `${s.calls.reached} lead${s.calls.reached === 1 ? '' : 's'} called, ${s.calls.good} good (Effective Lead to Converted, Future Requirement), ${s.calls.bad} junk or lost. Hot from 25% good, Warm from 10%.`}
          </p>
          {s.mayChange ? <OverrideForm id={s.id} kind="heat" current={s.heatByHand ? s.heat : null} /> : null}
        </section>
        <section className="card">
          <span className="soc-k">Owner</span>
          <b>{s.assignedTo ?? 'Nobody yet'}</b>
          {access.mayManage && !access.scope.member.viewOnly ? <OwnerForm id={s.id} current={s.assignedToId} people={people} held={s.openLeads} /> : null}
          <p className="muted soc-small">Whoever has the most of its open leads.</p>
        </section>
      </div>

      <StageMixCard mix={s.mix} />

      {/* The weekly plan (owner, 26 Dec 2026): next step, hold, value, far away. */}
      <section className="card" id="plan" style={{ scrollMarginTop: 80 }}>
        <div className="hstack" style={{ justifyContent: 'space-between' }}>
          <h2 className="soc-h2">Weekly plan</h2>
          <Link href="/studio/clients/societies/analytics" className="linkbtn">
            Weekly report →
          </Link>
        </div>
        <p className="soc-small" style={{ margin: 0 }}>
          <b>Next step:</b> {s.plan.actionNote ?? <span className="muted">the suggested one, on the weekly report</span>}
          {s.plan.actionNote && s.plan.actionNoteBy ? <span className="muted"> · {s.plan.actionNoteBy}{s.plan.actionNoteAt ? `, ${when(s.plan.actionNoteAt)}` : ''}</span> : null}
        </p>
        {s.plan.categoryOverride && CATEGORY_LABEL[s.plan.categoryOverride as Category] ? (
          <p className="soc-small" style={{ margin: 0 }}>
            <b>Group, set by hand:</b> {CATEGORY_LABEL[s.plan.categoryOverride as Category]}
            {s.plan.categoryReason ? `: ${s.plan.categoryReason}` : ''}
          </p>
        ) : null}
        {s.plan.weeklyCalls !== null || s.plan.weekFirst ? (
          <p className="soc-small" style={{ margin: 0 }}>
            <b>This week, set by hand:</b> {s.plan.weeklyCalls !== null ? (s.plan.weeklyCalls === 0 ? 'skip this week' : `${s.plan.weeklyCalls} calls`) : ''}
            {s.plan.weeklyCalls !== null && s.plan.weekFirst ? ', ' : ''}
            {s.plan.weekFirst ? 'first in the owner’s week' : ''}
          </p>
        ) : null}
        <p className="soc-small muted" style={{ margin: 0 }}>
          Value: {valueLabel(s.plan.valueFrom, s.plan.valueTo) ?? 'not known'}
          {s.plan.holdUntil && s.plan.holdUntil.getTime() > Date.now() ? ` · On hold until ${monthLabel(s.plan.holdUntil)}${s.plan.holdReason ? `: ${s.plan.holdReason}` : ''}` : ''}
          {s.plan.farAway ? ' · Far away' : ''}
        </p>
        {s.mayChange ? (
          <PlanForm
            id={s.id}
            startOpen={openPlan}
            plan={{
              categoryOverride: s.plan.categoryOverride,
              categoryReason: s.plan.categoryReason,
              weeklyCalls: s.plan.weeklyCalls,
              weekFirst: s.plan.weekFirst,
              actionNote: s.plan.actionNote,
              holdUntil: s.plan.holdUntil ? s.plan.holdUntil.toISOString().slice(0, 7) : null,
              holdReason: s.plan.holdReason,
              valueFrom: s.plan.valueFrom,
              valueTo: s.plan.valueTo,
              farAway: s.plan.farAway,
            }}
          />
        ) : null}
      </section>

      <section className="card">
        <div className="hstack" style={{ justifyContent: 'space-between' }}>
          <h2 className="soc-h2">Wings</h2>
          <WingForm id={s.id} />
        </div>
        <table className="tbl soc-wings">
          <thead>
            <tr>
              <th>Wing</th>
              <th>Possession</th>
              <th className="num">Flats</th>
              <th className="num">Leads</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {s.wings.map((w) => (
              <tr key={w.id}>
                <td>
                  <b>{w.name}</b>
                </td>
                <td>{w.possessionOn ? monthLabel(w.possessionOn) : <span className="chip xs warn">Date missing</span>}</td>
                <td className="num mono">{w.flats ?? '—'}</td>
                <td className="num mono">{w.leads}</td>
                <td>
                  <WingForm id={s.id} wing={w} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {access.mayManage && !access.scope.member.viewOnly && s.doneCounts ? (
        <DoneSociety id={s.id} done={s.done ? { at: when(s.done.at), by: s.done.by } : null} counts={s.doneCounts} />
      ) : s.done ? (
        <p className="muted soc-small" style={{ margin: 0 }}>
          <span className="chip xs">Done</span> Marked done on {when(s.done.at)}: possession is long over.
        </p>
      ) : null}

      {access.mayManage && !access.scope.member.viewOnly ? (
        <AssignLeads id={s.id} people={people} total={s.leads.length} unassigned={s.leads.filter((l) => !l.owner).length} />
      ) : null}

      <div className="soc-two">
        <section className="card">
          <h2 className="soc-h2">
            Leads <span className="mono muted">{s.leads.length}</span>
          </h2>
          {noWing ? <p className="muted soc-small">{noWing} without a wing. Pick one so the wing counts stay right.</p> : null}
          {s.leads.length === 0 ? (
            <p className="muted">No leads linked yet. Leads whose society is typed with this name are linked automatically, and an import adds the owners on a sheet.</p>
          ) : (
            <div className="tscroll">
              <table className="tbl soc-leads">
                <thead>
                  <tr>
                    <th>Lead</th>
                    <th>Wing</th>
                    <th>Stage</th>
                    <th>Last call</th>
                  </tr>
                </thead>
                <tbody>
                  {s.leads.map((l) => (
                    <tr key={l.id}>
                      <td>
                        <Link href={`/studio/clients/${l.id}`}>{l.name}</Link>
                        <div className="sub">{l.owner ?? 'Unassigned'}</div>
                      </td>
                      <td>
                        <LeadWing societyId={s.id} clientId={l.id} wingId={l.wingId} wings={s.wings.map((w) => ({ id: w.id, name: w.name }))} />
                      </td>
                      <td>{l.stage}</td>
                      <td>
                        {l.lastCall ? (
                          <span className="soc-clip" title={l.lastCall.summary}>
                            {when(l.lastCall.at)} · {l.lastCall.summary}
                          </span>
                        ) : l.untouched ? (
                          <span className="muted">Not called</span>
                        ) : (
                          /* 25 Dec 2026: a Junk lead showed "Not called". Its stage moved, so somebody called; it just isn't logged here. */
                          <span className="muted" title="The stage was moved without a call logged in this app, for example in the old CRM.">
                            No call logged here
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <h2 className="soc-h2">Notes</h2>
          <NoteForm id={s.id} />
          {s.notes.length === 0 ? <p className="muted">No notes yet.</p> : null}
          <ol className="soc-notes">
            {s.notes.map((n) => (
              <li key={n.id}>
                <span className="muted soc-small">
                  {when(n.at)} · {n.by}
                </span>
                <p>{n.body}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </main>
  );
}
