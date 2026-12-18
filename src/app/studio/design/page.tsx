import Link from 'next/link';
import { mayDeleteProjects } from '@/modules/studio/project-delete';
import type { Metadata } from 'next';
import { designWorkload, type DesignerRow } from '@/modules/studio-design/store';
import { lifecycleBoard } from '@/modules/studio/lifecycle-store';
import { can, currentMember } from '@/modules/studio/access';
import { seesMoneyDue } from '@/modules/project/statement';
import { asLifeTab, LifecycleTabs } from './LifecycleTabs';
import { KpiRow } from '../ui/KpiRow';
import { designKpis } from '@/modules/studio/app-kpis';
import { byDesigner, designerChoices, pickDesigner, NO_DESIGNER } from '@/modules/studio/designer-filter';
import type { LifecycleBoard } from '@/modules/studio/lifecycle-store';
import { maySeeClosing } from '@/modules/studio/expected-closing';
import { newProjectsForMe } from '@/modules/studio-design/new-projects';
import { NewProjects } from './NewProjects';
import { applyBoardView, BOARD_CATEGORIES, BOARD_SHOWS, BOARD_SORTS, boardViewQuery, isDefaultView, readBoardView, stageChoices } from '@/modules/studio/board-view';
import '../projects/projects.css';

export const metadata: Metadata = { title: 'Design', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Design (Studio OS Phase 2, docs/studio-os/PHASE-2-DESIGN.md §8), now the
 * project lifecycle board (owner, 13 Oct 2026; docs/studio-os/PROJECT-LIFECYCLE.md):
 * three tabs, My Design, My Execution (with "N project closures remaining")
 * and My Snags. A designer sees their own projects; the owner and a PM see
 * theirs, and under Design every designer's load against a month.
 */

const muted = 'text-[12.5px] text-[var(--muted)]';
const dayWords = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '') : '';

export default async function DesignPage({ searchParams }: { searchParams: Promise<{ tab?: string; deleted?: string; designer?: string; sort?: string; cat?: string; show?: string; stage?: string }> }) {
  const [{ tab: rawTab, deleted, designer, sort, cat, show, stage }, fullBoard, w, member, fresh] = await Promise.all([
    searchParams,
    lifecycleBoard().catch(() => null),
    designWorkload(),
    currentMember(),
    newProjectsForMe().catch(() => null),
  ]);
  /* By designer (owner, 1 Nov 2026): the owner, a PM and the design head narrow the board to one designer's projects. */
  const choices = fullBoard?.scope === 'studio' ? designerChoices([...fullBoard.design, ...fullBoard.preExecution, ...fullBoard.execution, ...fullBoard.snags, ...fullBoard.completed, ...fullBoard.cancelled]) : [];
  const picked = pickDesigner(designer, choices);
  const narrowed: LifecycleBoard | null = fullBoard && picked ? narrowBoard(fullBoard, picked) : fullBoard;
  /* Sort and filter (owner, 20 Nov 2026; studio/board-view.ts): the numbers above stay on every project, the cards follow the view. */
  const view = readBoardView({ sort, cat, show, stage });
  const board: LifecycleBoard | null = narrowed ? applyBoardView(narrowed, view) : null;
  const viewQ = boardViewQuery(view);
  const designers = w ? w.designers.filter((d) => picked === null || (picked === NO_DESIGNER ? d.id === null : d.id === picked)) : null;
  if (!w && !board) {
    return (
      <div className="content oi-proj">
        <p className="m-0 text-[15px] text-[var(--text2)]">This page is for designers, the owner and project managers.</p>
      </div>
    );
  }
  const mine = board ? board.scope === 'designer' : !w?.everyone;
  const tab = asLifeTab(rawTab);
  /* Every stage the projects in this tab are at, before the filter (owner, 20 Nov 2026). */
  const stages = narrowed ? stageChoices(tab === 'design' || tab === 'execution' ? [...narrowed[tab], ...narrowed.preExecution] : narrowed[tab]) : [];
  return (
    <div className="content oi-proj">
      <div className="phead">
        <div>
          <h1>{mine ? 'My projects' : 'Projects by phase'}</h1>
          <p className="muted" style={{ margin: '6px 0 0' }}>
            {mine
              ? 'Your projects from design to warranty: what is now, what is next and what is holding it up. Open one to tick steps, share drawings, close the project or see its snags.'
              : 'Every project from design to warranty, with what is holding each up, and every designer’s load.'}
          </p>
        </div>
        <div className="hstack">
          {/* Every late design step, whose delay and why (DESIGN-PROCESS-PLAN.md Decision 6). */}
          <Link href="/studio/design/delays" className="btn ghost">
            Delays
          </Link>
          {/* Expected closing (owner, 13 Nov 2026): the owner, the design head and a PM. */}
          {member && maySeeClosing(member) ? (
            <Link href="/studio/projects/closing" className="btn ghost" data-testid="expected-closing-link">
              Expected closing
            </Link>
          ) : null}
          {/* Who owes how much (owner, 13 Nov 2026): the design head too. */}
          {member && member.role === 'DESIGNER' && seesMoneyDue(member) ? (
            <Link href="/studio/payments/due" className="btn ghost">
              Money due
            </Link>
          ) : null}
          {/* Delete and restore (the owner only, 29 Oct 2026; studio/project-delete.ts). */}
          {mayDeleteProjects(member) ? (
            <Link href="/studio/projects/deleted" className="btn ghost">
              Deleted projects
            </Link>
          ) : null}
          {/* The design head starts projects too (owner, 27 Oct 2026). */}
          {member && member.role === 'DESIGNER' && can(member, 'project.create') ? (
            <Link href="/studio/projects/start" className="btn pri">
              Start a project
            </Link>
          ) : null}
          {member && can(member, 'project.bringIn') ? (
            <Link href="/studio/projects/bring-in" className="btn sec">
              Bring in a running project
            </Link>
          ) : null}
        </div>
      </div>
      {deleted === '1' ? (
        <p role="status" className="ox-ok" style={{ margin: 0 }}>
          Project deleted. It is in Deleted projects if you need it back.
        </p>
      ) : null}
      {/* New projects first (owner, 13 Nov 2026): converted, no designer yet; Assign designer on each. */}
      {fresh ? <NewProjects data={fresh} /> : null}
      {/* The app's numbers first (owner, 1 Nov 2026; studio/app-kpis.ts). */}
      <KpiRow label="Design at a glance" items={designKpis({ board: narrowed, designers: mine ? null : designers, unassigned: narrowed ? narrowed.design.filter((c) => c.designerId === null).length : 0, tab: rawTab ? tab : undefined })} />
      {board ? (
        <form method="get" action="/studio/design" className="hstack" style={{ flexWrap: 'wrap', gap: 8 }} aria-label="Sort and filter" data-testid="board-view">
          <input type="hidden" name="tab" value={tab} />
          {picked ? <input type="hidden" name="designer" value={picked} /> : null}
          <label className="hstack sm" style={{ gap: 6 }}>
            <span className="muted">Sort</span>
            <select name="sort" defaultValue={view.sort} className="fld" style={{ width: 'auto', minHeight: 32 }}>
              {Object.entries(BOARD_SORTS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="hstack sm" style={{ gap: 6 }}>
            <span className="muted">Category</span>
            <select name="cat" defaultValue={view.cat ?? ''} className="fld" style={{ width: 'auto', minHeight: 32 }}>
              <option value="">All</option>
              {Object.entries(BOARD_CATEGORIES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="hstack sm" style={{ gap: 6 }}>
            <span className="muted">Stage</span>
            <select name="stage" defaultValue={view.stage ?? ''} className="fld" style={{ width: 'auto', minHeight: 32, maxWidth: 260 }}>
              <option value="">All stages</option>
              {stages.map((c) => (
                <option key={c.stage} value={c.stage}>
                  {c.stage} · {c.count}
                </option>
              ))}
              {view.stage && !stages.some((c) => c.stage === view.stage) ? <option value={view.stage}>{view.stage} · 0</option> : null}
            </select>
          </label>
          <label className="hstack sm" style={{ gap: 6 }}>
            <span className="muted">Show</span>
            <select name="show" defaultValue={view.show ?? ''} className="fld" style={{ width: 'auto', minHeight: 32 }}>
              <option value="">Every project</option>
              {Object.entries(BOARD_SHOWS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn sec sm">
            Apply
          </button>
          {!isDefaultView(view) ? (
            <Link href={`/studio/design?tab=${tab}${picked ? `&designer=${encodeURIComponent(picked)}` : ''}`} className="btn ghost sm">
              Clear
            </Link>
          ) : null}
        </form>
      ) : null}
      {choices.length > 1 ? (
        <nav aria-label="Projects by designer" className="hstack" style={{ flexWrap: 'wrap', gap: 8 }} data-testid="designer-filter">
          <span className="muted sm">Designer:</span>
          <Link href={`/studio/design?tab=${tab}${viewQ}`} className={`chip${picked ? '' : ' good'}`} aria-current={picked ? undefined : 'true'}>
            Everyone
          </Link>
          {choices.map((c) => (
            <Link key={c.id} href={`/studio/design?tab=${tab}&designer=${encodeURIComponent(c.id)}${viewQ}`} className={`chip${picked === c.id ? ' good' : ''}`} aria-current={picked === c.id ? 'true' : undefined}>
              {c.name} · {c.projects}
            </Link>
          ))}
        </nav>
      ) : null}
      {board ? <LifecycleTabs board={board} tab={tab} base="/studio/design" mine={mine} keep={`${picked ? `&designer=${encodeURIComponent(picked)}` : ''}${viewQ}`} /> : null}
      {/* The designers' load (Phase 2): owner and PM, under Design. */}
      {w && !mine && tab === 'design' ? (
        <>
          <h2 className="m-0 text-[17px]">Designers</h2>
          {designers!.length === 0 ? (
            <div className="empty">
              <b>No designers yet.</b>
              <span className="muted">Add one in Settings, Team, with the Designer role.</span>
            </div>
          ) : null}
          {designers!.map((d) => (
            <Designer key={d.id ?? 'nobody'} d={d} showLoad={d.id !== null} />
          ))}
        </>
      ) : null}
    </div>
  );
}

function Designer({ d, showLoad }: { d: DesignerRow; showLoad: boolean }) {
  const over = d.load.pct > 100;
  return (
    <section className="card flush" aria-label={d.name}>
      <div className="chead">
        <h2>
          {d.name} <span className={muted}>· {d.projects.length} project{d.projects.length === 1 ? '' : 's'} in design</span>
        </h2>
        {showLoad ? (
          <span className="text-[13px] font-medium" style={{ color: over ? 'var(--bad)' : 'var(--text2)' }} title={`Hours on the designer's open steps planned in the next 30 days, late ones included (${d.load.leftHours} h open in all), against ${d.load.capacityHours} working hours (8 a working day). Steps waiting on a payment count too; steps planned later or with no date do not.`}>
            {d.load.loadHours} of {d.load.capacityHours} h in the next 30 days ({d.load.pct}%){over ? ' · too much' : ''}
          </span>
        ) : null}
      </div>
      {showLoad ? (
        <div className="pbar mx-[18px] mb-3" aria-hidden="true">
          <i style={{ width: `${Math.min(100, d.load.pct)}%`, background: over ? 'var(--bad-s)' : 'var(--ink)' }} />
        </div>
      ) : null}
      {d.projects.length === 0 ? <p className={`m-0 px-[18px] pb-4 ${muted}`}>Nothing in design right now.</p> : null}
      <ul className="m-0 flex list-none flex-col p-0">
        {d.projects.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--fill2)] px-[18px] py-3 text-[14px]">
            <Link href={`/studio/projects/${p.id}?tab=design`} className="min-w-0 flex-1 basis-[220px] font-semibold">
              {p.home}
              <span className={`block font-normal ${muted}`}>
                {p.customer}
                {p.endsOn ? ` · design planned to end ${dayWords(p.endsOn)}` : ''}
              </span>
            </Link>
            <span className="chip mono">{p.pct}%</span>
            <span className="min-w-0 flex-1 basis-[220px] text-[13.5px]">
              {p.next ? (
                <>
                  Next: {p.next.label}
                  {p.next.plannedOn ? <span className={muted}> · {dayWords(p.next.plannedOn)}</span> : null}
                  {p.next.lockedBy ? <span className="text-[12.5px] text-[var(--warn)]"> · waiting for the {p.next.lockedBy}</span> : null}
                </>
              ) : (
                <span className={muted}>Every step ticked</span>
              )}
            </span>
            <span className="text-[12.5px]">
              {p.late ? <span className="chip bad"><span className="dot" />{p.late} late</span> : null}
              {p.late && p.due ? ' · ' : ''}
              {p.due ? <span className="text-[var(--text2)]">{p.due} due this week</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The board with only the picked designer's projects (designer-filter.ts). */
function narrowBoard(b: LifecycleBoard, picked: string): LifecycleBoard {
  const keep = <T extends { designerId: string | null }>(l: T[]) => l.filter((c) => byDesigner(c.designerId, picked));
  return { ...b, design: keep(b.design), preExecution: keep(b.preExecution), execution: keep(b.execution), snags: keep(b.snags), completed: keep(b.completed), cancelled: keep(b.cancelled), closed: keep(b.closed), closures: keep(b.closures) };
}
