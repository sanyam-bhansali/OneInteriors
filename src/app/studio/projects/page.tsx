import Link from 'next/link';
import { mayDeleteProjects } from '@/modules/studio/project-delete';
import type { Metadata } from 'next';
import { formatINR } from '@/lib/money';
import { studioProjects } from '@/modules/studio/workspace';
import { studioUpdateScore } from '@/modules/project/site-log';
import { can, currentMember } from '@/modules/studio/access';
import { ATTENTION_TITLES, clock, shortDay, type AttentionKind, type WorkspaceRow } from '@/modules/studio/workspace-view';
import { LineIcon } from '../ui/icons';
import { lifecycleBoard } from '@/modules/studio/lifecycle-store';
import { asLifeTab, LifecycleTabs } from '../design/LifecycleTabs';
import { KpiRow } from '../ui/KpiRow';
import { projectKpis } from '@/modules/studio/app-kpis';
import { byDesigner, designerChoices, pickDesigner } from '@/modules/studio/designer-filter';
import type { LifecycleBoard } from '@/modules/studio/lifecycle-store';
import { maySeeClosing } from '@/modules/studio/expected-closing';
import './projects.css';
import { requireDoor } from '@/app/studio/door';

export const metadata: Metadata = {
  title: 'Projects',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * The studio's live customer projects, in the owner's handoff look
 * (StudioProjects.dc.html; StudioDesProjects / StudioPMProjects for the
 * designer's "My projects" and the PM's "All sites"): what needs the team
 * today, then a board of every project in the column of the stage it is in.
 *
 * Every card is a customer's project (`HomeProject`) with a customer app
 * behind it: what the studio records shows there. The data and who may see
 * what (money only for those who see money) come from studio/workspace.ts.
 */

const ACCENT: Record<AttentionKind, { bar: string; cls: string }> = {
  'no-update': { bar: 'var(--warn-s)', cls: 'warn-t' },
  'snag-overdue': { bar: 'var(--bad-s)', cls: 'bad-t' },
  payment: { bar: 'var(--acc)', cls: 'acc-t' },
  waiting: { bar: 'var(--ring)', cls: 'muted' },
};

const HANDED_OVER = 'Handed over';

/** The board's columns: each project in the stage under way, in the order the stages run (by stage kind, named as the studio names it). */
function lanesOf(rows: WorkspaceRow[]): { name: string; rows: WorkspaceRow[] }[] {
  const lanes = new Map<string, { name: string; at: number; rows: WorkspaceRow[] }>();
  for (const r of rows)
    r.stages.forEach((s, i) => {
      const l = lanes.get(s.key);
      if (!l) lanes.set(s.key, { name: s.label, at: i, rows: [] });
      else l.at = Math.min(l.at, i);
    });
  const over = { name: HANDED_OVER, at: 99, rows: [] as WorkspaceRow[] };
  for (const r of rows) {
    const now = r.stages.find((s) => s.state === 'now');
    (now ? lanes.get(now.key)! : over).rows.push(r);
  }
  return [...lanes.values(), ...(over.rows.length ? [over] : [])].sort((a, b) => a.at - b.at);
}

export default async function ProjectsPage({ searchParams }: { searchParams?: Promise<{ tab?: string; deleted?: string; designer?: string }> }) {
  /* The door on every navigation, not only a full load (owner, 24 Nov 2026; app/studio/door.ts). */
  await requireDoor('/studio/projects');
  const now = new Date();
  const [data, score, member, fullBoard, sp] = await Promise.all([
    studioProjects(now),
    studioUpdateScore(now).catch(() => null), // score: Phase 2
    currentMember(),
    lifecycleBoard().catch(() => null),
    searchParams ?? Promise.resolve<{ tab?: string; deleted?: string; designer?: string }>({}),
  ]);
  const justDeleted = sp.deleted === '1';
  /* By designer (owner, 1 Nov 2026): the owner, a PM and the design head see every project, so they can narrow it to one designer's. */
  const allCards = fullBoard ? [...fullBoard.design, ...fullBoard.preExecution, ...fullBoard.execution, ...fullBoard.snags, ...fullBoard.completed, ...fullBoard.cancelled] : [];
  const choices = fullBoard?.scope === 'studio' ? designerChoices(allCards) : [];
  const picked = pickDesigner(sp.designer, choices);
  const designerOf = new Map(allCards.map((c) => [c.id, c.designerId]));
  const board: LifecycleBoard | null = fullBoard && picked ? narrow(fullBoard, picked) : fullBoard;
  const keep = picked ? `&designer=${encodeURIComponent(picked)}` : '';
  const rows = (data?.rows ?? []).filter((r) => byDesigner(designerOf.get(r.id) ?? null, picked));
  const lifeTab = sp.tab ? asLifeTab(sp.tab) : undefined;
  const attention = (data?.attention ?? []).filter((a) => byDesigner(designerOf.get(a.projectId) ?? null, picked));
  const live = rows.filter((r) => r.stage !== null);
  const title = member?.role === 'DESIGNER' ? 'My projects' : member?.role === 'PM' ? 'All sites' : 'Projects';
  /* Owner or PM: one obvious way to start a project for a client of their own (OWN-CLIENTS.md). */
  const startButton = data?.canStart ? (
    <Link href="/studio/projects/start" className="btn pri">
      <LineIcon name="plus" size={17} />
      Start a project
    </Link>
  ) : null;
  /* Owner, PM, designer on Max: bring a project already running onto the platform (BRING-IN-PROJECTS.md). */
  const bringInButton =
    member && can(member, 'project.bringIn') ? (
      <Link href="/studio/projects/bring-in" className="btn sec">
        Bring in a running project
      </Link>
    ) : null;
  const lanes = lanesOf(rows);
  /* Expected closing (owner, 13 Nov 2026: "I have to close 35 projects by December end"): owner, design head, PM. */
  const closingLink =
    member && maySeeClosing(member) ? (
      <Link href="/studio/projects/closing" className="btn ghost" data-testid="expected-closing-link">
        Expected closing
      </Link>
    ) : null;
  /* Delete and restore (owner, 27 Oct 2026; studio/project-delete.ts). */
  const deletedLink = mayDeleteProjects(member) ? (
    <Link href="/studio/projects/deleted" className="btn ghost">
      Deleted projects
    </Link>
  ) : null;

  return (
    <div className="content oi-proj">
      <div className="phead">
        <div>
          <h1>
            {title}{' '}
            <span className="mono muted" style={{ fontSize: 18 }}>
              {rows.length}
            </span>
          </h1>
          <p className="muted" style={{ margin: '6px 0 0' }}>
            Each project shows in its customer&rsquo;s app. What your team records here is what they see.
          </p>
          <p className="muted sm" style={{ margin: '4px 0 0' }}>
            {shortDay(now)} · {live.length === 0 ? 'Nothing running yet.' : `${live.length} live`}
            {score && score.pct !== null
              ? ` · Daily site updates: ${score.pct}% of working days, last 30 days${score.streakMissed >= 2 ? ` · ${score.streakMissed} days in a row missed on a site` : ''}`
              : ''}
          </p>
        </div>
        {startButton || bringInButton || deletedLink || closingLink ? (
          <div className="hstack">
            {closingLink}
            {deletedLink}
            {bringInButton}
            {startButton}
          </div>
        ) : null}
      </div>
      {justDeleted ? (
        <p role="status" className="ox-ok" style={{ margin: 0 }}>
          Project deleted. It is in Deleted projects if you need it back.
        </p>
      ) : null}

      {/* The app's numbers first (owner, 1 Nov 2026; studio/app-kpis.ts). */}
      <KpiRow
        label="Projects at a glance"
        items={projectKpis({
          board,
          rows,
          money: data?.seesMoney ?? false,
          tab: lifeTab,
          base: '/studio/projects',
        })}
      />

      {choices.length > 1 ? (
        <nav aria-label="Projects by designer" className="hstack" style={{ flexWrap: 'wrap', gap: 8 }} data-testid="designer-filter">
          <span className="muted sm">Designer:</span>
          <Link
            href={`/studio/projects${sp.tab ? `?tab=${encodeURIComponent(sp.tab)}` : ''}`}
            className={`chip${picked ? '' : ' good'}`}
            aria-current={picked ? undefined : 'true'}
          >
            Everyone
          </Link>
          {choices.map((c) => (
            <Link
              key={c.id}
              href={`/studio/projects?designer=${encodeURIComponent(c.id)}${sp.tab ? `&tab=${encodeURIComponent(sp.tab)}` : ''}`}
              className={`chip${picked === c.id ? ' good' : ''}`}
              aria-current={picked === c.id ? 'true' : undefined}
            >
              {c.name} · {c.projects}
            </Link>
          ))}
        </nav>
      ) : null}

      {/* My Design · My Execution · My Snags (owner and Hauspire's design team, 24 Oct 2026; DESIGN-PROCESS-PLAN.md §2.3): every project by its phase, for everyone who has the board. */}
      {board && rows.length > 0 ? <LifecycleTabs board={board} tab={asLifeTab(sp.tab)} base="/studio/projects" mine={board.scope === 'designer'} keep={keep} /> : null}

      {rows.length === 0 ? (
        <div className="empty">
          <b>A project starts when a customer signs your final quote.</b>
          <p className="m-0 max-w-[62ch] text-[14.5px] leading-relaxed text-[var(--text2)]">
            Signing builds the plan from the quote — the stages, each room&rsquo;s checklist, the payment stages and the materials — and the customer follows it in their app.
            Projects you are on appear here.
          </p>
          {startButton ? (
            <p className="m-0 max-w-[62ch] text-[14.5px] leading-relaxed text-[var(--text2)]">
              A client of your own has accepted your quotation? Start their project from it, and invite them to follow it in the app.{' '}
              <Link href="/studio/projects/start" className="acc-t font-medium">
                Start a project
              </Link>
            </p>
          ) : null}
        </div>
      ) : (
        <>
          <section aria-labelledby="h-attn" className="flex flex-col gap-2.5">
            <h2 id="h-attn" className="m-0 text-[17px] font-semibold">
              Needs attention today
            </h2>
            {attention.length === 0 ? (
              <p className="m-0 muted">Nothing. Every live site has posted today and nothing is overdue.</p>
            ) : (
              <div className="attn">
                {attention.map((a, i) => (
                  <Link key={`${a.kind}-${a.projectId}-${i}`} href={`/studio/projects/${a.projectId}`} style={{ boxShadow: `inset 4px 0 0 ${ACCENT[a.kind].bar}` }}>
                    <span className={`sm ${ACCENT[a.kind].cls}`} style={{ fontWeight: 600 }}>
                      {ATTENTION_TITLES[a.kind]}
                    </span>
                    <b>{a.home}</b>
                    <span className="muted sm">{a.text}</span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <div className="hstack" style={{ justifyContent: 'space-between' }}>
            <h2 className="m-0 text-[17px] font-semibold">By stage</h2>
            <span className="muted sm">Columns are the stages every project goes through.</span>
          </div>

          <div className="board" role="list" aria-label="Projects by stage" style={{ ['--lanes' as string]: lanes.length }}>
            {lanes.map((l) => (
              <section key={l.name} role="listitem" aria-label={l.name}>
                <div className="colh">
                  {l.name}
                  <span className="mono">{l.rows.length}</span>
                </div>
                <div className="lane">
                  {l.rows.map((r) => (
                    <Card key={r.id} r={r} money={data!.seesMoney} />
                  ))}
                  {l.rows.length === 0 ? (
                    <span className="muted sm" style={{ padding: 10 }}>
                      Nothing in this stage
                    </span>
                  ) : null}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Card({ r, money }: { r: WorkspaceRow; money: boolean }) {
  const handedOver = r.stage === null;
  const done = r.stages.filter((s) => s.state === 'done').length;
  const prog = r.stages.length ? Math.round((done / r.stages.length) * 100) : 0;
  /* The client's days are never shown as our delay (owner, 12 Nov 2026): late counts our days only. */
  const ourLate = Math.max(0, r.lateDays - r.customerLateDays);
  const health = r.onHold
    ? { cls: 'warn', text: 'On hold' }
    : ourLate > 0
      ? { cls: 'bad', text: `${ourLate} day${ourLate === 1 ? '' : 's'} late` }
      : { cls: 'good', text: handedOver ? 'Done' : 'On track' };
  const today = handedOver
    ? null
    : !r.started
      ? { cls: '', text: 'Not started' }
      : r.postedToday
        ? { cls: 'good', text: `Posted ${clock(r.postedToday)}` }
        : { cls: 'warn', text: 'Not posted yet' };
  const w = r.waiting[0] ?? null;
  return (
    <Link href={`/studio/projects/${r.id}`} className="pcard">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          alignItems: 'flex-start',
        }}
      >
        {/* The client's name first (owner, 3 Dec 2026: "the client's name should be shown instead of address and source"). */}
        <b style={{ fontSize: 14.5, fontWeight: 600 }} data-testid="project-card-client">{r.clientName}</b>
        <span className={`chip ${r.plan === 'assured' ? 'oi' : ''}`}>{r.plan === 'assured' ? 'Assured' : 'Basic'}</span>
      </div>
      <span className="muted sm">
        {r.home}
        {r.stage ? (
          <>
            {' · '}
            <span className="mono">
              day {r.stage.day} of {r.stage.of}
            </span>
          </>
        ) : null}
      </span>
      <div className="pbar" role="img" aria-label={`${done} of ${r.stages.length} stages done`}>
        <i style={{ width: `${prog}%` }} />
      </div>
      <div className="hstack" style={{ gap: 6 }}>
        <span className={`chip ${health.cls}`}>
          <span className="dot" />
          {health.text}
        </span>
        {today ? <span className={`chip ${today.cls}`}>{today.text}</span> : null}
      </div>
      {r.customerLateDays > 0 ? (
        <span className="muted sm">
          {r.customerLateDays} day{r.customerLateDays === 1 ? '' : 's'} waiting on {r.customer}: not counted as ours
        </span>
      ) : null}
      {r.snags.overdue.length ? (
        <span className="sm bad-t">
          You: {r.snags.overdue.length} snag
          {r.snags.overdue.length === 1 ? '' : 's'} overdue
        </span>
      ) : r.snags.open ? (
        <span className="sm">
          {r.snags.open} snag{r.snags.open === 1 ? '' : 's'} open
        </span>
      ) : null}
      {w ? (
        <span className="muted sm">
          {r.customer}: {w.title}, due {shortDay(w.dueOn)}
          {r.waiting.length > 1 ? ` · ${r.waiting.length - 1} more` : ''}
        </span>
      ) : null}
      {money && r.nextPayment ? (
        <span className="sm" style={r.nextPayment.toRecord ? { color: 'var(--bad)' } : undefined}>
          {r.nextPayment.toRecord ? 'You: record ' : 'Next: '}
          {r.nextPayment.label.toLowerCase()} <span className="mono">{formatINR(r.nextPayment.amountPaise)}</span>
          {!r.nextPayment.toRecord && r.nextPayment.dueOn ? ` · ${shortDay(new Date(`${r.nextPayment.dueOn}T12:00:00Z`))}` : ''}
        </span>
      ) : null}
    </Link>
  );
}

/** The board with only the picked designer's projects (designer-filter.ts). */
function narrow(b: LifecycleBoard, picked: string): LifecycleBoard {
  const keep = <T extends { designerId: string | null }>(l: T[]) => l.filter((c) => byDesigner(c.designerId, picked));
  return {
    ...b,
    design: keep(b.design),
    preExecution: keep(b.preExecution),
    execution: keep(b.execution),
    snags: keep(b.snags),
    completed: keep(b.completed),
    cancelled: keep(b.cancelled),
    closed: keep(b.closed),
    closures: keep(b.closures),
  };
}
