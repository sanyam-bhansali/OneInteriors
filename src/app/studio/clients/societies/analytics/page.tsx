import type { Metadata } from 'next';
import Link from 'next/link';
import '../../clients.css';
import '../societies.css';
import { mySocietyAccess } from '@/modules/studio-practice/societies';
import { societyPlan } from '@/modules/studio-practice/society-plan-data';
import { CATEGORY_HINT, CATEGORY_LABEL, CATEGORY_ORDER, readWeek, valueLabel, weekLabel, weekToken, type Category } from '@/modules/studio-practice/society-plan';
import { change, positionText, possessionText, type WeekNumbers } from '@/modules/studio-practice/society-report';
import { HeatChip } from '../Chips';
import { CallsPerDayForm } from '../SocietyForms';

export const metadata: Metadata = {
  title: 'Society weekly report',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const WEEK = 7 * 86_400_000;
const n = (x: number) => x.toLocaleString('en-IN');

/**
 * Society weekly report and calling plan (owner, 26 Dec 2026): the report the
 * sales head writes on Fridays, written from the live leads. Every society in
 * a category with its action, the week's numbers against the week before,
 * each salesperson's week, and the data to collect. Everyone sees the
 * societies they see on the Societies tab.
 */
export default async function SocietyReportPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const access = await mySocietyAccess();
  if (!access) {
    return (
      <main className="content cl-page">
        <div className="empty">
          <b>Societies are part of the Max plan.</b>
        </div>
      </main>
    );
  }
  const now = new Date();
  const start = readWeek((await searchParams).week, now);
  const plan = await societyPlan(access, start, now);
  const { report, thisWeek, lastWeek } = plan;
  const prev = weekToken(new Date(start.getTime() - WEEK));
  const next = start.getTime() + WEEK <= now.getTime() ? weekToken(new Date(start.getTime() + WEEK)) : null;
  const counts = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, plan.planned.filter((s) => s.category === c).length])) as Record<Category, number>;
  const who = (id: string) => plan.people.get(id) ?? 'Someone';
  const personRows = [...new Set([...thisWeek.byPerson.keys(), ...lastWeek.byPerson.keys()])].filter(Boolean).sort((a, b) => (thisWeek.byPerson.get(b)?.calls ?? 0) - (thisWeek.byPerson.get(a)?.calls ?? 0));

  return (
    <main className="content cl-page soc-page soc-report" style={{ maxWidth: 1240 }}>
      <p style={{ margin: 0 }} className="soc-noprint">
        <Link href="/studio/clients/societies" className="linkbtn">
          ← All societies
        </Link>
      </p>
      <div className="phead">
        <div>
          <h1>Society weekly report and calling plan</h1>
          <p className="muted">
            Week of {weekLabel(start)}. Societies judged on possession, then response, then project value. Each person&apos;s week is filled at their calls a day (60 unless a head changed it), 6 days. Anything the rules get wrong can be changed by hand: press Change on a society, or the calls a day under a person.
          </p>
        </div>
        <div className="hstack soc-noprint" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Link href={`?week=${prev}`} className="btn ghost sm" aria-label="The week before">
            ← Week before
          </Link>
          {next ? (
            <Link href={`?week=${next}`} className="btn ghost sm" aria-label="The week after">
              Week after →
            </Link>
          ) : null}
          <a href={`/api/studio/societies/report?week=${weekToken(start)}`} className="btn sec sm" download>
            Download (Excel)
          </a>
        </div>
      </div>

      {/* The categories, as chips that jump to each group. */}
      <nav className="soc-cats" aria-label="Categories">
        {CATEGORY_ORDER.filter((c) => c !== 'DONE').map((c) => (
          <a key={c} href={`#cat-${c}`} className={`soc-cat soc-cat-${c.toLowerCase()}`} title={CATEGORY_HINT[c]}>
            <b>{counts[c]}</b> {CATEGORY_LABEL[c]}
          </a>
        ))}
      </nav>

      {/* The four numbers and the one message, as on the printed report. */}
      <div className="soc-heads">
        {report.headlines.map((h) => (
          <div key={h.label} className="card soc-head">
            <b className="soc-head-n">{h.value}</b>
            <span className="soc-head-l">{h.label}</span>
            {h.note ? <span className="muted soc-small">{h.note}</span> : null}
          </div>
        ))}
      </div>
      {report.message ? <p className="soc-message">{report.message}</p> : null}

      <section className="card">
        <h2 className="soc-h2">Summary</h2>
        <ul className="soc-list">
          {report.summary.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>

      {report.notReached.near.length || report.notReached.later.length ? (
        <section className="card">
          <h2 className="soc-h2">Leads not reached yet, by society</h2>
          <p className="muted soc-small">In New or Calling 1–4. Possession timing on the right.</p>
          <NotReached title="Possession now or within 3 months: call these first" total={report.notReached.nearTotal} rows={report.notReached.near} />
          <NotReached title="Possession later, on hold or not known" total={report.notReached.laterTotal} rows={report.notReached.later} muted />
        </section>
      ) : null}

      <section className="card">
        <h2 className="soc-h2">This week against the week before</h2>
        <WeekTable rows={[{ name: 'All societies', now: thisWeek.total, before: lastWeek.total }, ...personRows.map((id) => ({ name: who(id), now: thisWeek.byPerson.get(id), before: lastWeek.byPerson.get(id) }))]} />
        <p className="muted soc-small">Calls and people reached are calls logged in the app. New good: moved into Effective Lead or later. Junk/lost: moved into Junk or Lost. Booked: converted this week.</p>
      </section>

      {report.sections.map((sec) => (
        <section key={sec.key} id={`cat-${sec.societies[0]!.category}`} className="card flush" style={{ overflow: 'hidden' }}>
          <div style={{ padding: '14px 16px 6px' }}>
            <h2 className="soc-h2">
              {sec.title} <span className="mono muted">{sec.societies.length}</span>
            </h2>
            <p className="muted soc-small">{sec.note}</p>
          </div>
          <div className="tscroll">
            <table className="tbl soc-tbl soc-plan-tbl">
              <thead>
                <tr>
                  <th>Society</th>
                  <th>Possession</th>
                  <th>Response</th>
                  <th>Lead position</th>
                  <th>Value</th>
                  <th>Owner</th>
                  <th className="num">Calls this week</th>
                  {sec.key === 'hold' ? <th>When to call</th> : null}
                  <th>Next step</th>
                </tr>
              </thead>
              <tbody>
                {sec.societies.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <Link href={`/studio/clients/societies/${s.id}`} className="soc-name">
                        {s.name}
                      </Link>
                      {s.farAway ? <div className="sub">Far away</div> : null}
                      {s.wingData ? <div className="sub soc-warn">{n(s.noWing)} leads in no wing</div> : null}
                    </td>
                    <td>{possessionText(s)}</td>
                    <td>
                      <HeatChip h={s.heat} />
                    </td>
                    <td className="soc-small">{positionText(s)}</td>
                    <td>{valueLabel(s.valueFrom, s.valueTo) ?? <span className="muted">Not known</span>}</td>
                    <td>{s.owner ?? <span className="chip xs warn">Nobody</span>}</td>
                    <td className="num mono">{n(thisWeek.bySociety.get(s.id)?.calls ?? 0)}</td>
                    {sec.key === 'hold' ? <td>{s.holdEnds ? monthYear(s.holdEnds) : '—'}</td> : null}
                    <td className="soc-small">
                      {s.action}
                      {s.categoryByHand ? (
                        <div className="sub soc-hand">
                          Group set by hand{s.categoryReason ? `: ${s.categoryReason}` : ''}. Rules say {CATEGORY_LABEL[s.autoCategory]}.
                        </div>
                      ) : null}
                      {s.callsByHand ? <div className="sub soc-hand">{s.calls === 0 ? 'Skipped this week, by hand' : `${n(s.calls)} calls this week, by hand`}</div> : null}
                      {s.actionNote ? <div className="sub soc-hand">Next step set by hand</div> : null}
                      <Link href={`/studio/clients/societies/${s.id}?plan=1#plan`} className="linkbtn soc-noprint">
                        Change
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <section className="card">
        <h2 className="soc-h2">Action plan</h2>
        <h3 className="soc-h3">This week: {weekLabel(start)}</h3>
        <PlanList items={report.thisWeek} empty="Nothing to call this week." />
        {report.nextWeek.length ? (
          <>
            <h3 className="soc-h3">Next week</h3>
            <PlanList items={report.nextWeek} empty="" />
          </>
        ) : null}
        <h3 className="soc-h3">{report.nextMonth.label}</h3>
        <PlanList items={report.nextMonth.items} empty="No holds end next month." />
        <h3 className="soc-h3">{report.monthAfter.label}</h3>
        <PlanList items={report.monthAfter.items} empty="No holds end that month." />
      </section>

      <section className="card flush" style={{ overflow: 'hidden' }}>
        <div style={{ padding: '14px 16px 6px' }}>
          <h2 className="soc-h2">Salesperson-wise load and focus</h2>
        </div>
        <div className="tscroll">
          <table className="tbl soc-tbl">
            <thead>
              <tr>
                <th>Owner</th>
                <th className="num">Societies</th>
                <th className="num">Weeks of calling</th>
                <th>Focus first (this week)</th>
                <th>Can wait or close</th>
              </tr>
            </thead>
            <tbody>
              {report.load.map((r) => (
                <tr key={r.memberId ?? 'nobody'}>
                  <td>
                    <b>{r.name}</b>
                    {r.overloaded ? <div className="sub soc-warn">Overloaded</div> : null}
                  </td>
                  <td className="num mono">{r.societies}</td>
                  <td className="num mono">{r.weeks.toFixed(1)}</td>
                  <td className="soc-small">{r.focus.join(', ') || '—'}</td>
                  <td className="soc-small">{r.later.join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {report.rebalance.length ? (
        <section className="card">
          <h2 className="soc-h2">Proposed rebalancing</h2>
          <p className="muted soc-small">Suggestions only. Nobody&apos;s leads move until a head changes a society&apos;s owner.</p>
          <ul className="soc-list">
            {report.rebalance.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card">
        <h2 className="soc-h2">Each person&apos;s week</h2>
        <div className="soc-weeks">
          {plan.weeks.map((w) => (
            <div key={w.memberId ?? 'nobody'} className="soc-week">
              <b>{w.name}</b>
              {w.memberId && access.mayManage && !access.scope.member.viewOnly ? <CallsPerDayForm memberId={w.memberId} perDay={w.perDay} /> : <span className="muted soc-small">{w.perDay} calls a day</span>}
              <span className="muted soc-small">
                {n(Math.min(w.load, w.capacity))} of {n(w.capacity)} calls planned{w.load > w.capacity ? `; ${n(w.load - w.capacity)} more waiting` : ''}
              </span>
              {w.lines.length ? (
                <ol>
                  {w.lines.map((l) => (
                    <li key={l.societyId}>
                      <b>{l.days}</b> · {l.society}: {n(l.calls)} calls{l.needs > l.calls ? ` (of ${n(l.needs)})` : ''}
                      {l.byHand ? <span className="soc-hand"> · by hand</span> : null}
                    </li>
                  ))}
                </ol>
              ) : (
                <span className="muted soc-small">Nothing to call this week.</span>
              )}
              {w.comingBack.length ? <span className="muted soc-small">Coming back soon: {w.comingBack.map((c) => c.society).join(', ')}</span> : null}
            </div>
          ))}
        </div>
      </section>

      {report.dataToCollect.length ? (
        <section className="card">
          <h2 className="soc-h2">Data to collect</h2>
          <PlanList items={report.dataToCollect} empty="" />
          <p className="muted soc-small">Update possession dates and wings in the society&apos;s own fields, not in notes. The plan is worked out from the fields.</p>
        </section>
      ) : null}
    </main>
  );
}

const monthYear = (d: Date) => d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function NotReached({ title, total, rows, muted = false }: { title: string; total: number; rows: { societyId: string; name: string; leads: number; when: string }[]; muted?: boolean }) {
  if (rows.length === 0) return null;
  const top = Math.max(...rows.map((r) => r.leads));
  return (
    <div className="soc-nr">
      <div className="soc-nr-h">
        <b>{title}</b>
        <span className="mono">{n(total)} leads</span>
      </div>
      <ul>
        {rows.slice(0, 12).map((r) => (
          <li key={r.societyId}>
            <Link href={`/studio/clients/societies/${r.societyId}`}>{r.name}</Link>
            <span className={`soc-bar${muted ? ' muted' : ''}`} style={{ width: `${Math.max(4, Math.round((r.leads / top) * 100))}%` }} aria-hidden />
            <span className="mono">{n(r.leads)}</span>
            <span className="muted soc-small">{r.when}</span>
          </li>
        ))}
      </ul>
      {rows.length > 12 ? <p className="muted soc-small">and {rows.length - 12} more</p> : null}
    </div>
  );
}

function WeekTable({ rows }: { rows: { name: string; now: WeekNumbers | undefined; before: WeekNumbers | undefined }[] }) {
  const cols: { k: keyof WeekNumbers; label: string }[] = [
    { k: 'calls', label: 'Calls' },
    { k: 'reached', label: 'People reached' },
    { k: 'newGood', label: 'New good' },
    { k: 'booked', label: 'Booked' },
    { k: 'lost', label: 'Junk/lost' },
  ];
  return (
    <div className="tscroll">
      <table className="tbl soc-tbl">
        <thead>
          <tr>
            <th />
            {cols.map((c) => (
              <th key={c.k} className="num">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td>
                <b>{r.name}</b>
              </td>
              {cols.map((c) => (
                <td key={c.k} className="num mono">
                  {n(r.now?.[c.k] ?? 0)} <span className="muted sm">{change(r.now?.[c.k] ?? 0, r.before?.[c.k] ?? 0)}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PlanList({ items, empty }: { items: { societyId: string; text: string }[]; empty: string }) {
  if (items.length === 0) return empty ? <p className="muted soc-small">{empty}</p> : null;
  return (
    <ul className="soc-list soc-checks">
      {items.map((i, k) => (
        <li key={`${i.societyId}-${k}`}>
          <Link href={`/studio/clients/societies/${i.societyId}`}>{i.text}</Link>
        </li>
      ))}
    </ul>
  );
}
