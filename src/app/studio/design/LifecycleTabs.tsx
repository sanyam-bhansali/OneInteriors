import Link from 'next/link';
import { formatINR } from '@/lib/money';
import { remainingLine } from '@/modules/project/lifecycle-rules';
import { dayWords } from '@/modules/project/lifecycle-card';
import type { BoardCard, LifecycleBoard } from '@/modules/studio/lifecycle-store';
import { tabCounts, tabSections } from '@/modules/studio/board-view';
import '../projects/projects.css';
import './lifecycle.css';

/**
 * The project lifecycle board (owner, 13 Oct 2026; docs/studio-os/PROJECT-LIFECYCLE.md):
 * My Design, My Execution, My Snags, Completed (owner, 3 Dec 2026). Each card: client, flat, current step,
 * next step, what is blocking it (client or studio side) and late days.
 * My Execution opens with "You have N project closures remaining". Server
 * component; the tab is in the URL (?tab=).
 */

export type LifeTab = 'design' | 'execution' | 'snags' | 'completed';
export const LIFE_TABS: readonly LifeTab[] = ['design', 'execution', 'snags', 'completed'];
export const asLifeTab = (v: string | undefined): LifeTab => (LIFE_TABS.includes(v as LifeTab) ? (v as LifeTab) : 'design');

export function LifecycleTabs({ board, tab, base, mine, keep = '' }: { board: LifecycleBoard; tab: LifeTab; base: string; mine: boolean; /** Kept on the tab links, "&designer=…" (owner, 1 Nov 2026). */ keep?: string }) {
  const label: Record<LifeTab, string> = mine
    ? { design: 'My Design', execution: 'My Execution', snags: 'My Snags', completed: 'Completed' }
    : { design: 'Design', execution: 'Execution', snags: 'Snags', completed: 'Completed' };
  /* Pre-execution sits after the design projects (owner, 12 Nov 2026) and after the site projects
     (the execution meeting, 17 Dec 2026), under its own heading on both tabs. */
  const counts: Record<LifeTab, number> = tabCounts(board);
  const { cards, pre } = tab === 'completed' ? { cards: [], pre: [] } : tabSections(board, tab);
  return (
    <div className="oi-life">
      <nav role="tablist" aria-label="Projects by phase" className="ptabs">
        {LIFE_TABS.map((t) => (
          <Link key={t} role="tab" aria-selected={t === tab} href={`${base}?tab=${t}${keep}`}>
            {label[t]}
            <span className="mono">{counts[t]}</span>
          </Link>
        ))}
      </nav>

      {tab === 'execution' && board.closures.length > 0 ? (
        <section className="remind" role="status" aria-label="Project closures remaining" data-testid="closures-remaining">
          <b>{remainingLine(board.closures.length)}</b>
          <span className="sm">Past provisional handover and not closed out. Work out the final payment on each.</span>
          <ul>
            {board.closures.map((c) => (
              <li key={c.id}>
                <Link href={`/studio/projects/${c.id}?tab=closure`}>
                  {c.client} · {c.flat}
                </Link>
                {c.provisionalOn ? <span className="sm"> · handed over {dayWords(c.provisionalOn)}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Change orders (15 Oct 2026): extra work paid and ready to go to the factory. */}
      {tab === 'execution' && board.execution.some((c) => c.extras.toRelease > 0) ? (
        <section className="remind" role="status" aria-label="Extra work to release" data-testid="extras-to-release">
          <b>
            {board.execution.reduce((n, c) => n + c.extras.toRelease, 0)} extra work order{board.execution.reduce((n, c) => n + c.extras.toRelease, 0) === 1 ? '' : 's'} paid and ready to release
          </b>
          <ul>
            {board.execution
              .filter((c) => c.extras.toRelease > 0)
              .map((c) => (
                <li key={c.id}>
                  <Link href={`/studio/projects/${c.id}?tab=extras`}>
                    {c.client} · {c.flat}
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      {tab === 'completed' ? (
        <Completed board={board} showDesigner={!mine} />
      ) : cards.length === 0 && pre.length === 0 ? (
        <div className="empty">
          <b>{tab === 'design' ? 'Nothing in design.' : tab === 'execution' ? 'Nothing on site.' : 'No snags to close.'}</b>
          <span className="muted">
            {tab === 'design'
              ? 'Projects move to execution when the design and pre-execution are done.'
              : tab === 'execution'
                ? 'A project shows here from pre-execution, and stays until it is closed out.'
                : 'A project comes here once it is closed out, and stays through its warranty.'}
          </span>
        </div>
      ) : (
        <>
          {cards.length > 0 ? (
            <div className="lgrid">
              {cards.map((c) => (
                <ProjectCard key={c.id} c={c} tab={tab} showDesigner={!mine} />
              ))}
            </div>
          ) : null}
          {pre.length > 0 ? (
            <section aria-label="Pre-execution" data-testid="pre-execution" className="flex flex-col gap-2">
              <h2 className="m-0 mt-2 border-t border-[var(--line)] pt-3 text-[14px] font-semibold">
                Pre-execution <span className="mono muted">{pre.length}</span>
              </h2>
              {tab === 'execution' ? (
                <p className="muted sm m-0" data-testid="pre-execution-note">
                  Design is done and these are getting ready for site. Their steps are ticked under Design, and the client still sees design.
                </p>
              ) : null}
              <div className="lgrid">
                {pre.map((c) => (
                  <ProjectCard key={c.id} c={c} tab={tab} showDesigner={!mine} />
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Completed (owner, 3 Dec 2026): in warranty, warranty over, not successful; cancelled bookings apart, below. */
function Completed({ board, showDesigner }: { board: LifecycleBoard; showDesigner: boolean }) {
  const { completed, cancelled } = board;
  const inWarranty = completed.filter((c) => c.phase === 'WARRANTY').length;
  if (completed.length === 0 && cancelled.length === 0) {
    return (
      <div className="empty">
        <b>Nothing completed yet.</b>
        <span className="muted">A project comes here once its snags are closed and the handover is signed off, and stays through its warranty.</span>
      </div>
    );
  }
  return (
    <>
      {completed.length > 0 ? (
        <>
          <p className="muted sm m-0" data-testid="completed-summary">
            {completed.length} completed · {inWarranty} in warranty
            {completed.length - inWarranty > 0 ? ` · ${completed.length - inWarranty} closed` : ''}
          </p>
          <div className="lgrid">
            {completed.map((c) => (
              <CompletedCard key={c.id} c={c} showDesigner={showDesigner} />
            ))}
          </div>
        </>
      ) : null}
      {cancelled.length > 0 ? (
        <section aria-label="Cancelled after booking" data-testid="cancelled" className="flex flex-col gap-2">
          <h2 className="m-0 mt-2 border-t border-[var(--line)] pt-3 text-[14px] font-semibold">
            Cancelled after booking <span className="mono muted">{cancelled.length}</span>
          </h2>
          <div className="lgrid">
            {cancelled.map((c) => (
              <CompletedCard key={c.id} c={c} showDesigner={showDesigner} />
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}

const ENDED: Record<string, string> = { NOT_SUCCESSFUL: 'Completed, not successful', CANCELLED: 'Cancelled' };

function CompletedCard({ c, showDesigner }: { c: BoardCard; showDesigner: boolean }) {
  const label = c.phase === 'WARRANTY' ? 'In warranty' : c.outcome ? ENDED[c.outcome] : 'Warranty over';
  const tone = c.phase === 'WARRANTY' ? 'good' : c.outcome === 'CANCELLED' ? 'bad' : c.outcome ? 'warn' : '';
  return (
    <Link href={`/studio/projects/${c.id}${c.snags.length ? '?tab=snags' : ''}`} className="card lcard" data-testid="completed-card" data-phase={c.phase}>
      <div className="lhead">
        <span className="min-w-0">
          <b>{c.client}</b>
          <span className="muted sm">
            {c.category ? `${c.category} · ` : ''}
            {c.flat}
            {showDesigner && c.designer ? ` · ${c.designer}` : ''}
          </span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <span className={`chip ${tone}`}>{label}</span>
          {c.snags.length ? (
            <span className="chip warn">
              {c.snags.length} warranty snag{c.snags.length === 1 ? '' : 's'} open
            </span>
          ) : null}
        </span>
      </div>
      <dl className="lrows">
        {c.provisionalOn && c.outcome !== 'CANCELLED' ? (
          <>
            <dt>Handed over</dt>
            <dd className="mono">{dayWords(c.provisionalOn)}</dd>
          </>
        ) : null}
        {c.warrantyEndsOn && !c.outcome ? (
          <>
            <dt>Warranty</dt>
            <dd className="mono">
              {c.phase === 'WARRANTY' ? 'until ' : 'ended '}
              {dayWords(c.warrantyEndsOn)}
            </dd>
          </>
        ) : null}
        {c.finalDuePaise !== null ? (
          <>
            <dt>Final</dt>
            <dd className="mono">{formatINR(c.finalDuePaise)}</dd>
          </>
        ) : null}
      </dl>
    </Link>
  );
}

function ProjectCard({ c, tab, showDesigner }: { c: BoardCard; tab: LifeTab; showDesigner: boolean }) {
  /* A pre-execution project opens on Design, where its steps are ticked, from either tab. */
  const href = `/studio/projects/${c.id}?tab=${c.phase === 'CLOSURE' ? 'closure' : tab === 'design' || c.phase === 'PRE_EXECUTION' ? 'design' : tab === 'snags' ? 'snags' : 'plan'}`;
  const comingToSite = c.phase === 'PRE_EXECUTION';
  const tone = c.phase === 'CLOSURE' ? 'warn' : c.phase === 'WARRANTY' ? 'good' : c.phase === 'SNAGS' ? 'bad' : 'oi';
  return (
    <Link href={href} className={`card lcard${c.setup ? ' lnew' : ''}`} data-testid="life-card" data-phase={c.phase}>
      {/* Flashing until set up (owner, 27 Nov 2026: "should flash that no designer assigned new project"). */}
      {c.setup ? (
        <span className="newflash" role="status" data-testid="life-card-new">
          {c.setup === 'designer' ? 'New project · No designer assigned' : 'New project · Set its priority'}
        </span>
      ) : null}
      <div className="lhead">
        <span className="min-w-0">
          <b>{c.client}</b>
          {c.priority ? (
            <span className="ml-1 text-[var(--warn)]" title={`Priority ${c.priority} of 5`} aria-label={`Priority ${c.priority} of 5`}>
              {'★'.repeat(c.priority)}
            </span>
          ) : null}
          <span className="muted sm">
            {c.category ? `${c.category} · ` : ''}
            {c.flat}
            {showDesigner && c.designer ? ` · ${c.designer}` : ''}
          </span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <span className={`chip ${tone}`}>{c.phaseLabel}</span>
          {/* % complete (owner, 20 Nov 2026: sort by it on the Design board). */}
          <span className="chip mono" data-testid="life-card-pct">{c.pct}%</span>
          {/* On-site carcass (owner, 13 Nov 2026): carcass built on site, only shutters from the factory. */}
          {c.onSiteCarcass ? (
            <span className="chip warn" title="Carcass built on site, only shutters from the factory" data-testid="life-card-carcass">
              On-site carcass
            </span>
          ) : null}
          {c.lateDays > 0 ? (
            <span className="chip bad">
              <span className="dot" />
              {c.lateDays} day{c.lateDays === 1 ? '' : 's'} late
            </span>
          ) : null}
        </span>
      </div>
      <dl className="lrows">
        {/* Owner, 22 Nov 2026: "execution start date and handover date and working days taken for completing this project". */}
        {tab === 'execution' && c.execution ? (
          <>
            <dt>{comingToSite ? 'Site starts' : 'Started'}</dt>
            <dd className="mono" data-testid="life-card-exec-start">
              {dayWords(c.execution.startOn)}
            </dd>
            <dt>{c.execution.handedOver ? 'Handed over' : 'Handover'}</dt>
            <dd className="mono" data-testid="life-card-handover">
              {dayWords(c.execution.handoverOn)}
            </dd>
            <dt>Working days</dt>
            <dd data-testid="life-card-exec-days">
              <span className="mono">{c.execution.workingDays}</span>
              <span className="muted"> {c.execution.handedOver ? 'taken' : 'planned'}, weekly off and holidays not counted</span>
            </dd>
          </>
        ) : null}
        <dt>Now</dt>
        <dd>{c.current}</dd>
        {c.next ? (
          <>
            <dt>Next</dt>
            <dd className="muted">{c.next}</dd>
          </>
        ) : null}
        {c.extras.withClient + c.extras.toPay + c.extras.toRelease > 0 ? (
          <>
            <dt>Extra work</dt>
            <dd data-testid="life-card-extras">
              {[
                c.extras.withClient ? `${c.extras.withClient} with the client` : null,
                c.extras.toPay ? `${c.extras.toPay} approved, to be paid` : null,
                c.extras.toRelease ? `${c.extras.toRelease} ready to release` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </dd>
          </>
        ) : null}
        <dt>Blocking</dt>
        <dd>
          {c.blocker ? (
            <>
              <span className={`who ${c.blocker.side === 'client' ? 'warn-t' : 'acc-t'}`}>{c.blocker.side === 'client' ? 'Client' : 'Studio'}</span>
              {c.blocker.text}
            </>
          ) : (
            <span className="muted">Nothing</span>
          )}
        </dd>
        {c.finalDuePaise !== null ? (
          <>
            <dt>Final</dt>
            <dd className="mono">{formatINR(c.finalDuePaise)}</dd>
          </>
        ) : null}
      </dl>
      {tab === 'snags' && c.snags.length ? (
        <ul className="snl" aria-label="Open snags">
          {c.snags.slice(0, 6).map((s) => (
            <li key={s.id}>
              <span className="min-w-0">
                {s.warranty ? <span className="chip warn mr-1.5">Warranty</span> : null}
                {s.title}
                {s.room ? <span className="muted"> · {s.room}</span> : null}
              </span>
              <span className="muted sm">{s.state === 'fixed' ? 'fixed, client to confirm' : s.state}</span>
            </li>
          ))}
          {c.snags.length > 6 ? <li className="muted sm">and {c.snags.length - 6} more</li> : null}
        </ul>
      ) : null}
    </Link>
  );
}
