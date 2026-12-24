import Link from 'next/link';
import { formatINR } from '@/lib/money';
import type { ExecutionDesk as Desk } from '@/modules/studio/execution-desk';
import { asExecFilter, execRows, type ExecFilter } from '@/modules/studio/execution-desk-rules';
import { daysFrom } from '@/modules/studio/money-desk-rules';
import { dayWords } from '@/modules/project/project-rules';
import type { StudioApp } from '@/modules/studio/apps';
import { AppIcon } from '../ui/icons';
import './money-desk.css';
import './execution-desk.css';

/**
 * The Execution desk (owner, 24 Dec 2026; mock-up approved the same day):
 * Chandraveer's home — the projects in execution, what is late, the plans
 * still to commit, the handovers coming, and the crews. Each row opens where
 * the work is done. For the computer; a phone opens site mode.
 */

const TABS: { key: ExecFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'late', label: 'Late' },
  { key: 'quiet', label: 'No update today' },
];

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const plan = (id: string) => `/studio/projects/${id}?tab=plan`;

export function ExecutionDesk({
  desk,
  greeting,
  dateLine,
  tab,
  apps,
}: {
  desk: Desk;
  greeting: string;
  dateLine: string;
  tab: string | undefined;
  apps: Pick<StudioApp, 'key' | 'name' | 'href' | 'icon' | 'bg' | 'fg'>[];
}) {
  const t = desk.totals;
  const shownTab = asExecFilter(tab);
  const counts: Record<ExecFilter, number> = {
    all: desk.projects.length,
    late: execRows(desk.projects, 'late').length,
    quiet: execRows(desk.projects, 'quiet').length,
  };
  const rows = execRows(desk.projects, shownTab);
  const waiting = desk.waiting;

  return (
    <div className="md" data-testid="execution-desk">
      <div className="md-head">
        <div>
          <span className="muted sm">{dateLine}</span>
          <h1>
            {greeting} <span className="md-chip">Execution desk</span>
          </h1>
        </div>
        <Link href="/studio/home?desk=all" className="sm acc-t">
          Show everything ›
        </Link>
      </div>

      <div className="md-tiles">
        <div className="md-tile">
          <span>In execution</span>
          <b className="mono">{t.inExecution}</b>
          <small>
            project{t.inExecution === 1 ? '' : 's'} · {t.updatedToday} with today&apos;s update
          </small>
        </div>
        <div className={`md-tile${t.late ? ' bad' : ''}`}>
          <span>Running late</span>
          <b className="mono">{t.late}</b>
          <small>{t.late ? `project${t.late === 1 ? '' : 's'} · ${days(t.lateDaysTotal)} in all` : 'Every project on time'}</small>
        </div>
        <div className="md-tile">
          <span>Handovers in the next 30 days</span>
          <b className="mono">{t.handoversSoon}</b>
          <small>{t.firstHandover ? `first: ${t.firstHandover.client}, ${dayWords(t.firstHandover.on)}` : 'None in the next 30 days'}</small>
        </div>
        <div className={`md-tile${t.notCommitted ? ' warn' : ''}`}>
          <span>Plans not committed</span>
          <b className="mono">{t.notCommitted}</b>
          <small>{t.notCommitted ? 'still “Setting the plan”' : 'Every plan is committed'}</small>
        </div>
      </div>

      <div className="md-grid">
        <div className="md-col">
          <section className="card" aria-labelledby="ed-projects">
            <div className="md-row">
              <h2 id="ed-projects">Projects in execution</h2>
              <nav className="md-seg" aria-label="Show">
                {TABS.map((x) => (
                  <Link key={x.key} href={`/studio/home?exec=${x.key}`} aria-current={x.key === shownTab ? 'true' : undefined} scroll={false}>
                    {x.label} <span className="mono">{counts[x.key]}</span>
                  </Link>
                ))}
              </nav>
            </div>
            {rows.length === 0 ? (
              <p className="muted m-0">{shownTab === 'late' ? 'Nothing running late.' : shownTab === 'quiet' ? 'Every site has posted today.' : 'No project in execution.'}</p>
            ) : (
              <div className="md-table" role="table" aria-label="Projects in execution">
                <div className="md-tr ed-tr md-th" role="row">
                  <span role="columnheader">Client</span>
                  <span role="columnheader">Stage now</span>
                  <span role="columnheader">Execution</span>
                  <span role="columnheader">Handover</span>
                  <span role="columnheader">Delay</span>
                  <span role="columnheader">Site today</span>
                </div>
                {rows.slice(0, 20).map((p) => (
                  <Link key={p.id} href={plan(p.id)} className="md-tr ed-tr ed-link" role="row">
                    <span role="cell">
                      <b>{p.client}</b>
                      <small>{p.flat}</small>
                    </span>
                    <span role="cell">{p.stageNow ?? 'All stages done'}</span>
                    <span role="cell" className={`ed-prog${p.lateDays > 0 ? ' late' : ''}`}>
                      <i style={{ ['--p' as string]: `${p.pct}%` }} />
                      <span className="mono sm">{p.pct}%</span>
                    </span>
                    <span role="cell">{p.handoverOn ? dayWords(p.handoverOn) : <span className="muted">Not dated</span>}</span>
                    <span role="cell">
                      {p.onHold ? (
                        <span className="md-pill warn">On hold</span>
                      ) : !p.committed ? (
                        <span className="md-pill">Setting the plan</span>
                      ) : p.lateDays > 0 ? (
                        <span className="md-pill bad">{days(p.lateDays)}</span>
                      ) : (
                        <span className="md-pill good">On time</span>
                      )}
                    </span>
                    <span role="cell" className="ed-sup">
                      <i className={p.postedToday ? 'ok' : 'no'} aria-hidden />
                      <span>
                        {p.postedToday ? `Update ${p.postedToday}` : 'No update yet'}
                        <small>{p.supervisor ?? 'No supervisor'}</small>
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            )}
            <small className="muted">
              Each row opens the project&apos;s Execution plan. Delay is our working days late; the client&apos;s days are left out, as on Projects.{' '}
              <Link href="/studio/projects" className="acc-t">
                All projects ›
              </Link>
            </small>
          </section>

          {waiting ? (
            <section className="card" aria-labelledby="ed-wait">
              <div className="md-row">
                <h2 id="ed-wait">
                  Sites waiting on a payment <Count n={waiting.length} />
                </h2>
                <small className="muted">Anshu sees these too</small>
              </div>
              {waiting.length === 0 ? <p className="muted m-0">No site is held up by a payment.</p> : null}
              {waiting.slice(0, 8).map((w) => (
                <div key={w.projectId} className="md-item">
                  <span>
                    <b>
                      {w.client} · {w.step}
                    </b>
                    <small>
                      Needs {w.payment}
                      {w.openPaise > 0 ? ` ${formatINR(w.openPaise)}` : ''} · {w.waitingDays > 0 ? `waiting ${days(w.waitingDays)}` : 'due today'}
                    </small>
                  </span>
                  <Link href={plan(w.projectId)} className="btn sec sm">
                    Open plan
                  </Link>
                </div>
              ))}
              {waiting.length ? <small className="muted">The step stays locked until the payment is recorded.</small> : null}
            </section>
          ) : null}

          {desk.crews ? (
            <section className="card" aria-labelledby="ed-crews">
              <div className="md-row">
                <h2 id="ed-crews">
                  Crews: work orders past due <Count n={desk.crews.pastDue.length} />
                </h2>
                <Link href="/studio/vendors" className="sm acc-t">
                  {desk.crews.open} open ›
                </Link>
              </div>
              {desk.crews.pastDue.length === 0 ? (
                <p className="muted m-0">No work order is past its due day.</p>
              ) : (
                <div className="md-table" role="table" aria-label="Work orders past due">
                  <div className="md-tr ed-cr md-th" role="row">
                    <span role="columnheader">Crew</span>
                    <span role="columnheader">Project</span>
                    <span role="columnheader">Due</span>
                    <span role="columnheader" className="r">
                      {desk.crews.pastDue.some((c) => c.balancePaise !== null) ? 'Still to pay' : ''}
                    </span>
                  </div>
                  {desk.crews.pastDue.slice(0, 8).map((c) => (
                    <Link key={c.id} href={`/studio/projects/${c.projectId}?tab=crews`} className="md-tr ed-cr ed-link" role="row">
                      <span role="cell">
                        <b>{c.crewName}</b>
                        <small>{c.trades || 'Crew'}</small>
                      </span>
                      <span role="cell">{c.projectName}</span>
                      <span role="cell">
                        <span className="md-pill bad">{days(Math.max(1, daysFrom(c.dueOn, desk.today)))} late</span>
                      </span>
                      <span role="cell" className="r mono">
                        {c.balancePaise !== null ? formatINR(c.balancePaise) : ''}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
              <small className="muted">Each row opens the project&apos;s Crews tab.</small>
            </section>
          ) : null}
        </div>

        <div className="md-side">
          <section className="card" aria-labelledby="ed-commit">
            <h2 id="ed-commit">
              Plans to commit <Count n={desk.toCommit.length} />
            </h2>
            {desk.toCommit.length === 0 ? <p className="muted m-0">Every plan in execution is committed.</p> : null}
            {desk.toCommit.slice(0, 5).map((p) => (
              <div key={p.id} className="md-item">
                <span>
                  <b>
                    {p.client} · {p.flat}
                  </b>
                  <small>Setting the plan{p.handoverOn ? ` · handover ${dayWords(p.handoverOn)}` : ''}</small>
                </span>
                <Link href={plan(p.id)} className="btn pri sm">
                  Commit plan
                </Link>
              </div>
            ))}
            {desk.toCommit.length > 5 ? (
              <small className="muted">
                {desk.toCommit.length - 5} more. Until a plan is committed, moving its dates is not counted as a delay.
              </small>
            ) : null}
          </section>

          <section className="card" aria-labelledby="ed-late">
            <h2 id="ed-late">
              Steps late, no reason yet <Count n={desk.lateSteps.length} bad />
            </h2>
            {desk.lateSteps.length === 0 ? <p className="muted m-0">No step on a committed plan is past its day.</p> : null}
            {desk.lateSteps.slice(0, 6).map((s) => (
              <div key={s.stepId} className="md-item">
                <span>
                  <b>
                    {s.step} · {s.client}
                  </b>
                  <small>
                    {s.stage} · planned {dayWords(s.plannedOn)} · {days(s.lateBy)} late
                  </small>
                </span>
                <Link href={plan(s.projectId)} className="btn sec sm">
                  Say why
                </Link>
              </div>
            ))}
            {desk.lateSteps.length > 6 ? <small className="muted">{desk.lateSteps.length - 6} more on the projects&apos; plans.</small> : null}
          </section>

          <section className="card" aria-labelledby="ed-hand">
            <h2 id="ed-hand">
              Handovers coming up <Count n={desk.handovers.length} plain />
            </h2>
            {desk.handovers.length === 0 ? <p className="muted m-0">No handover in the next 30 days.</p> : null}
            {desk.handovers.slice(0, 6).map((h) => (
              <Link key={h.projectId} href={plan(h.projectId)} className="md-item">
                <span>
                  <b>
                    {h.client} · {dayWords(h.handoverOn)}
                  </b>
                  <small>
                    {h.stage ?? 'Handover'} · {h.stepsLeft} step{h.stepsLeft === 1 ? '' : 's'} left
                    {h.openSnags ? ` · ${h.openSnags} open snag${h.openSnags === 1 ? '' : 's'}` : ''}
                    {h.movedFrom ? ` · committed ${dayWords(h.movedFrom)}` : ''}
                  </small>
                </span>
                <span className={`md-pill ${h.tone}`}>{h.note}</span>
              </Link>
            ))}
          </section>
        </div>
      </div>

      <div className="card md-glance">
        Studio at a glance: {t.inExecution} in execution · {desk.glance.preExecution} in pre-execution · {desk.glance.snags} in snags · {desk.glance.openSnags} open snag
        {desk.glance.openSnags === 1 ? '' : 's'} on running sites · {desk.glance.onHold} on hold
      </div>

      <nav className="md-apps" aria-label="Your apps">
        {apps.map((a) => (
          <Link key={a.key} href={a.href} className="md-app">
            <span className="tico" style={{ background: a.bg, color: a.fg }}>
              <AppIcon name={a.icon} />
            </span>
            {a.name}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function Count({ n, bad, plain }: { n: number; bad?: boolean; plain?: boolean }) {
  return n > 0 ? <span className={`md-count${bad ? ' bad' : plain ? ' plain' : ''}`}>{n}</span> : null;
}
