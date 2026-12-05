import 'server-only';
import { HOLD_REASONS } from '@/modules/studio-hold/rules';

/**
 * The project lifecycle board (owner, 13 Oct 2026; docs/studio-os/PROJECT-LIFECYCLE.md):
 * a designer's three tabs — My Design, My Execution, My Snags — and the
 * same phase information for the owner and the PM (their projects), with
 * "N project closures remaining". Reads only; the moves are in
 * project/lifecycle.ts, the closure in project/closure.ts.
 *
 * Who sees what: `projectsVisibleTo(member)` (a designer only projects they
 * are on), narrowed for a designer to the projects they are THE designer on.
 * Cancelled projects are left out.
 */

import { effectivePriority } from '@/modules/studio-design/template';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { currentMember, memberOnProject, projectsVisibleTo } from './access';
import { siteLabel } from './team-rules';
import { newOnTop } from './board-view';
import { readSignedStages } from '@/modules/portal/payments';
import { GATE_SELECT, gateStagesOf } from '@/modules/studio-design/store';
import { chainLocks, drawingsOf } from '@/modules/studio-design/rules';
import { execGate } from '@/modules/studio-crews/exec-gates';
import { readCrewSettings } from '@/modules/studio-crews/settings';
import { effectivePhase, isPhase, PHASE_LABEL, type Phase } from '@/modules/project/lifecycle-rules';
import { lifecycleCard, type CardBlocker, type CardStep } from '@/modules/project/lifecycle-card';
import { eventsOrLegacy, snagStatus } from '@/modules/project/snag-status';
import { calendarOf, dayFromDb, istDay } from '@/modules/project/working-days';
import { executionSpan, type ExecutionSpan } from '@/modules/project/execution-span';
import { fromDb } from '@/lib/money';
import { progressOf } from '@/modules/project/step-rules';

/** The category's words (BudgetTier LUXURY reads "Luxe"). */
const CATEGORY_WORD: Record<string, string> = { ESSENTIAL: 'Essential', PREMIUM: 'Premium', LUXURY: 'Luxe' };

export interface BoardSnag {
  id: string;
  title: string;
  room: string | null;
  warranty: boolean;
  state: string;
  fixBy: string | null;
}

export interface BoardCard {
  id: string;
  /** 1 to 5 stars, the studio's one priority for the project; null = not set (DESIGN-PROCESS-PLAN.md §2.4). */
  priority: number | null;
  /** Essential, Premium or Luxe (§2.5). */
  category: string | null;
  client: string;
  flat: string;
  designer: string | null;
  /** The designer's member id, for the owner's and heads' "by designer" filter (owner, 1 Nov 2026). */
  designerId: string | null;
  phase: Phase;
  phaseLabel: string;
  current: string;
  next: string | null;
  blocker: CardBlocker | null;
  lateDays: number;
  warrantyEndsOn: string | null;
  provisionalOn: string | null;
  /** Open snags (and, during the warranty, open warranty snags) for My Snags. */
  snags: BoardSnag[];
  /** The fixed final payment, once closed out (money: owner, accounts, PM and designer on it). */
  finalDuePaise: number | null;
  /** Change orders (15 Oct 2026): extra work with the client, approved and not paid, paid and ready to release. */
  extras: { withClient: number; toPay: number; toRelease: number };
  /** On-site carcass, shutters from the factory (owner, 13 Nov 2026; studio/expected-closing.ts). */
  onSiteCarcass: boolean;
  /* For sort and filter on the Design board (owner, 20 Nov 2026; studio/board-view.ts). */
  /** On hold right now. */
  onHold: boolean;
  /** The design stage's planned end, YYYY-MM-DD. */
  designEndsOn: string | null;
  /** The project's start, YYYY-MM-DD. */
  startedOn: string | null;
  /** The project's % complete, by step weights, as on its Plan tab (owner, 20 Nov 2026: sort by % complete). */
  pct: number;
  /** The stage it is at: the open design step, the execution stage, else the phase (owner, 20 Nov 2026: "all stages filter"). */
  stage: string;
  /** Where that stage sits in the plan, to list the stages in order. */
  stageOrder: number;
  /** Execution start, handover and the working days between (owner, 22 Nov 2026); null until the execution is planned. */
  execution: ExecutionSpan | null;
  /** When the project was made (ISO), for newest-converted first. */
  createdAt: string;
  /**
   * A new project still being set up (owner, 27 Nov 2026: "newly converted
   * projects should show on top until assignment and priority setup and should
   * flash that no designer assigned new project"): 'designer' while in design
   * with nobody picked; 'priority' once picked but with no stars set by hand
   * and no step ticked yet; else null. Pinned on top of the Design board.
   */
  setup: 'designer' | 'priority' | null;
  /** How a closed project ended (owner, 2 Dec 2026): not successful, cancelled after booking, else null. */
  outcome: 'NOT_SUCCESSFUL' | 'CANCELLED' | null;
}

export interface LifecycleBoard {
  /** A designer's own projects, or the studio's (owner) / the PM's. */
  scope: 'designer' | 'studio';
  design: BoardCard[];
  /** Pre-execution (owner, 12 Nov 2026): shown in the Design tab, after the design projects, under its own heading. */
  preExecution: BoardCard[];
  /** Execution and the closure (the closure sits in My Execution). */
  execution: BoardCard[];
  /** Handed over, snags being closed. */
  snags: BoardCard[];
  /**
   * Completed (owner, 3 Dec 2026: "one more tab named completed in projects"):
   * in warranty, warranty over, or completed not successful.
   */
  completed: BoardCard[];
  /** Cancelled after booking: listed under Completed, apart. */
  cancelled: BoardCard[];
  /** Every closed project (warranty over, not successful, cancelled). */
  closed: BoardCard[];
  /** Past provisional handover, not closed out yet. */
  closures: BoardCard[];
}

const SELECT = {
  /* On hold (owner, 12 Nov 2026): not late, and the blocker says so. */
  holds: { where: { status: 'ON' }, take: 1, select: { reason: true } },
  priority: true,
  category: true,
  createdAt: true,
  onSiteCarcass: true,
  startOn: true,
  executionPlannedAt: true,
  id: true,
  phase: true,
  outcome: true,
  warrantyEndsOn: true,
  provisionalHandoverAt: true,
  designerId: true,
  designer: { select: { user: { select: { name: true } } } },
  ...GATE_SELECT,
  introduction: {
    select: {
      studio: { select: { crewSettings: true, workingDays: true, holidays: { select: { day: true } } } },
      brief: { select: { society: true, locality: true, propertyType: true, contactName: true, user: { select: { name: true } } } },
    },
  },
  stages: {
    orderBy: { sortOrder: 'asc' },
    select: {
      id: true,
      kind: true,
      name: true,
      plannedStart: true,
      plannedEnd: true,
      items: { orderBy: { sortOrder: 'asc' }, select: { id: true, weightBp: true, label: true, doneAt: true, inScope: true, plannedOn: true, responsible: true, gatePayment: true } },
    },
  },
  snags: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      title: true,
      room: true,
      warranty: true,
      createdAt: true,
      status: true,
      fixBy: true,
      fixedAt: true,
      events: { select: { id: true, kind: true, at: true, fixBy: true, assigneeId: true, photoPaths: true, customerText: true, note: true } },
    },
  },
  documents: {
    where: { deletedAt: null, sharedAt: { not: null }, designKind: { not: null } },
    select: { id: true, title: true, designKind: true, room: true, version: true, supersedesId: true, sharedAt: true, deletedAt: true, createdAt: true },
  },
  designReviews: { select: { documentId: true, verdict: true, comment: true, at: true } },
  closures: { orderBy: { version: 'desc' }, take: 1, select: { final: true, finalDuePaise: true } },
  changeOrders: { where: { status: { in: ['SENT_TO_CLIENT', 'APPROVED', 'PAID'] } }, select: { status: true } },
} as const satisfies Prisma.HomeProjectSelect;

type Row = Prisma.HomeProjectGetPayload<{ select: typeof SELECT }>;

const day = (d: Date | null) => (d ? dayFromDb(d) : null);

function cardOf(p: Row, now: Date, seesMoney: boolean): BoardCard {
  const today = istDay(now);
  const warrantyEndsOn = day(p.warrantyEndsOn);
  const phase = isPhase(p.phase) ? effectivePhase(p.phase, warrantyEndsOn, now) : 'DESIGN';
  const gates = gateStagesOf(p);
  const payments = readSignedStages(p.paymentPhases) ?? [];
  const rules = readCrewSettings(p.introduction.studio.crewSettings).execGates;
  const designStage = p.stages.find((s) => s.kind === 'DESIGN');
  const designItems = designStage?.items ?? [];
  const designLocks = chainLocks(designItems.map((i) => ({ gatePayment: i.gatePayment, done: i.doneAt !== null, inScope: i.inScope })), gates);
  const designSteps: CardStep[] = designItems.map((i, k) => ({
    label: i.label,
    done: i.doneAt !== null,
    inScope: i.inScope,
    plannedOn: day(i.plannedOn),
    responsible: i.responsible,
    lockedBy: designLocks[k] ?? null,
  }));
  const execSteps: CardStep[] = p.stages
    .filter((s) => s.kind !== 'DESIGN')
    .flatMap((s) =>
      s.items.map((i) => {
        const g = i.doneAt ? ({ open: true } as const) : execGate({ label: i.label, gatePayment: i.gatePayment }, rules, payments, gates);
        return { label: i.label, done: i.doneAt !== null, inScope: i.inScope, plannedOn: day(i.plannedOn), responsible: null, lockedBy: g.open ? null : g.payment, stage: s.name };
      }),
    );
  const snags = p.snags.map((s) => ({ s, st: snagStatus(eventsOrLegacy(s.events, s), now) }));
  const open = snags.filter((x) => x.st.open);
  const answers = p.designReviews.map((r) => ({ documentId: r.documentId, verdict: r.verdict === 'APPROVED' ? ('APPROVED' as const) : ('CHANGES' as const), comment: r.comment, at: r.at }));
  const drawingsWaiting = drawingsOf(p.documents, answers).filter((d) => d.state === 'waiting').length;
  const view = lifecycleCard({
    phase,
    today,
    designSteps,
    execSteps,
    drawingsWaiting,
    openSnags: open.length,
    snagsWithClient: open.filter((x) => x.st.state === 'fixed').length,
    warrantyOpen: open.filter((x) => x.s.warranty).length,
    closureSaved: p.closures.length > 0,
    warrantyEndsOn,
  });
  const b = p.introduction.brief;
  const shown = phase === 'WARRANTY' || phase === 'CLOSED' ? open.filter((x) => x.s.warranty) : open;
  return {
    id: p.id,
    /* Stars set by someone, else from the category (27 Oct 2026). */
    priority: effectivePriority(p.priority, p.category),
    category: p.category ? CATEGORY_WORD[p.category] : null,
    client: b.contactName?.trim() || b.user?.name?.trim() || 'Client',
    flat: siteLabel(b),
    designer: p.designer?.user.name ?? null,
    designerId: p.designerId ?? null,
    phase,
    phaseLabel: PHASE_LABEL[phase],
    ...view,
    ...(p.holds?.length ? { lateDays: 0, blocker: { side: 'client' as const, text: `On hold: ${(HOLD_REASONS as Record<string, string>)[p.holds[0]!.reason]?.toLowerCase() ?? 'client side'}` } } : {}),
    warrantyEndsOn,
    provisionalOn: p.provisionalHandoverAt ? istDay(p.provisionalHandoverAt) : null,
    snags: shown.map(({ s, st }) => ({ id: s.id, title: s.title, room: s.room, warranty: s.warranty, state: st.state, fixBy: s.fixBy ? istDay(s.fixBy) : null })),
    finalDuePaise: seesMoney && p.closures[0]?.final ? fromDb(p.closures[0].finalDuePaise) : null,
    extras: {
      withClient: p.changeOrders.filter((c) => c.status === 'SENT_TO_CLIENT').length,
      toPay: p.changeOrders.filter((c) => c.status === 'APPROVED').length,
      toRelease: p.changeOrders.filter((c) => c.status === 'PAID').length,
    },
    onSiteCarcass: p.onSiteCarcass,
    onHold: (p.holds?.length ?? 0) > 0,
    designEndsOn: designStage?.plannedEnd ? istDay(designStage.plannedEnd) : null,
    startedOn: p.startOn ? istDay(p.startOn) : null,
    pct: pctOf(phase, p.stages),
    createdAt: p.createdAt.toISOString(),
    outcome: p.outcome ?? null,
    setup: setupOf(phase, p.designerId ?? null, p.priority ?? null, pctOf(phase, p.stages)),
    ...stageOf(phase, p.stages),
    /* The Execution tab's dates (owner, 22 Nov 2026): start, handover, working days. */
    execution: executionSpan(
      p.stages.map((s) => ({ kind: s.kind, plannedStart: istDay(s.plannedStart), plannedEnd: istDay(s.plannedEnd) })),
      { planned: p.executionPlannedAt !== null, handedOverOn: p.provisionalHandoverAt ? istDay(p.provisionalHandoverAt) : null },
      calendarOf(p.introduction.studio),
    ),
  };
}

/** % complete (owner, 20 Nov 2026): the design's % in design and pre-execution (as on its Design tab; design weighs ~2% of the whole), the project's after. */
/** See BoardCard `setup`: a project in design with no designer, or with no stars by hand and nothing ticked yet. */
export function setupOf(phase: Phase, designerId: string | null, priority: number | null, pct: number): BoardCard['setup'] {
  if (phase !== 'DESIGN') return null;
  if (designerId === null) return 'designer';
  return priority === null && pct === 0 ? 'priority' : null;
}

function pctOf(phase: Phase, stages: Row['stages']): number {
  const progress = progressOf(stages.flatMap((s) => s.items.map((i) => ({ id: i.id, stageId: s.id, weightBp: i.weightBp, inScope: i.inScope, done: i.doneAt !== null }))));
  if (phase === 'DESIGN' || phase === 'PRE_EXECUTION') {
    const d = stages.find((s) => s.kind === 'DESIGN');
    const st = d ? progress.stages.get(d.id) : undefined;
    if (st?.pct !== null && st?.pct !== undefined) return st.pct;
  }
  return progress.pct;
}

/** The stage a project is at (owner, 20 Nov 2026): its first open design step in design and pre-execution, its execution stage on site, else the phase. */
function stageOf(phase: Phase, stages: Row['stages']): { stage: string; stageOrder: number } {
  if (phase === 'DESIGN' || phase === 'PRE_EXECUTION') {
    const items = stages.find((s) => s.kind === 'DESIGN')?.items ?? [];
    const k = items.findIndex((i) => i.inScope && !i.doneAt);
    if (k >= 0) return { stage: items[k]!.label, stageOrder: k };
  }
  if (phase === 'EXECUTION') {
    const k = stages.findIndex((s) => s.kind !== 'DESIGN' && s.items.some((i) => i.inScope && !i.doneAt));
    if (k >= 0) return { stage: stages[k]!.name, stageOrder: 100 + k };
  }
  return { stage: PHASE_LABEL[phase], stageOrder: 1000 };
}

/**
 * The board for the signed-in member: a designer's own projects (as the
 * designer), else every project they may read (owner: the studio; PM: theirs).
 * Null for a member who reads no projects (accounts, sales, supervisor).
 */
export async function lifecycleBoard(now = new Date()): Promise<LifecycleBoard | null> {
  const member = await currentMember();
  if (!member || !['OWNER', 'PM', 'DESIGNER'].includes(member.role)) return null;
  const where: Prisma.HomeProjectWhereInput = {
    ...projectsVisibleTo(member),
    cancelledAt: null,
    ...(member.role === 'DESIGNER' && !member.designHead ? { designerId: member.id } : {}),
  };
  const rows = await prisma.homeProject.findMany({ where, orderBy: { startOn: 'desc' }, take: 300, select: SELECT });
  // Money on the board: the owner, and the PM or designer on the project (all of these rows are theirs).
  const cards = rows.map((r) => cardOf(r, now, true));
  return { scope: member.role === 'DESIGNER' && !member.designHead ? 'designer' : 'studio', ...boardColumns(cards) };
}

/** The studio-wide "closures remaining" for the owner's Today / home (the PM: their projects). Null for other roles. */
export async function closuresRemainingFor(): Promise<{ count: number; projects: { id: string; client: string; flat: string; since: string | null }[] } | null> {
  const member = await currentMember();
  if (!member || !['OWNER', 'PM', 'DESIGNER'].includes(member.role)) return null;
  const rows = await prisma.homeProject.findMany({
    where: { ...projectsVisibleTo(member), cancelledAt: null, phase: 'CLOSURE', ...(member.role === 'DESIGNER' && !member.designHead ? { designerId: member.id } : {}) },
    orderBy: { provisionalHandoverAt: 'asc' },
    take: 100,
    select: { id: true, provisionalHandoverAt: true, introduction: { select: { brief: { select: { society: true, locality: true, propertyType: true, contactName: true, user: { select: { name: true } } } } } } },
  });
  return {
    count: rows.length,
    projects: rows.map((r) => ({
      id: r.id,
      client: r.introduction.brief.contactName?.trim() || r.introduction.brief.user?.name?.trim() || 'Client',
      flat: siteLabel(r.introduction.brief),
      since: r.provisionalHandoverAt ? istDay(r.provisionalHandoverAt) : null,
    })),
  };
}

/** One project's phase for its workspace header (anyone who may see the project). */
export async function projectPhaseFor(projectId: string, now = new Date()): Promise<{ phase: Phase; label: string; warrantyEndsOn: string | null; provisionalOn: string | null; closedOutOn: string | null; signedOffOn: string | null } | null> {
  const check = await memberOnProject(projectId);
  if (!check.ok) return null;
  const p = await prisma.homeProject.findUnique({
    where: { id: projectId },
    select: { phase: true, warrantyEndsOn: true, provisionalHandoverAt: true, closedOutAt: true, handoverSignedAt: true },
  });
  if (!p || !isPhase(p.phase)) return null;
  const warrantyEndsOn = day(p.warrantyEndsOn);
  const phase = effectivePhase(p.phase, warrantyEndsOn, now);
  return {
    phase,
    label: PHASE_LABEL[phase],
    warrantyEndsOn,
    provisionalOn: p.provisionalHandoverAt ? istDay(p.provisionalHandoverAt) : null,
    closedOutOn: p.closedOutAt ? istDay(p.closedOutAt) : null,
    signedOffOn: p.handoverSignedAt ? istDay(p.handoverSignedAt) : null,
  };
}

/**
 * The board's columns from its cards: design, then pre-execution (shown in
 * the Design tab under its own heading, owner 12 Nov 2026), execution with
 * the closure, snags, completed (warranty, closed) and cancelled. Stars first, then most late.
 */
export function boardColumns<C extends Pick<BoardCard, 'phase' | 'priority' | 'lateDays' | 'client' | 'snags'> & Partial<Pick<BoardCard, 'setup' | 'createdAt' | 'outcome' | 'provisionalOn'>>>(cards: readonly C[]) {
  /* Stars first (the design meeting, 24 Oct 2026; DESIGN-PROCESS-PLAN.md §2.4), then the latest. */
  const byLate = (a: C, b: C) => (b.priority ?? 0) - (a.priority ?? 0) || b.lateDays - a.lateDays || a.client.localeCompare(b.client);
  return {
    /* New projects still being set up first, newest first (owner, 27 Nov 2026). */
    design: newOnTop(cards.filter((c) => c.phase === 'DESIGN').sort(byLate)),
    preExecution: cards.filter((c) => c.phase === 'PRE_EXECUTION').sort(byLate),
    execution: cards.filter((c) => c.phase === 'EXECUTION' || c.phase === 'CLOSURE').sort((a, b) => Number(b.phase === 'CLOSURE') - Number(a.phase === 'CLOSURE') || byLate(a, b)),
    snags: cards.filter((c) => c.phase === 'SNAGS').sort((a, b) => b.snags.length - a.snags.length),
    /* Completed: open warranty snags first, then the latest handover (owner, 3 Dec 2026). */
    completed: cards
      .filter((c) => c.phase === 'WARRANTY' || (c.phase === 'CLOSED' && c.outcome !== 'CANCELLED'))
      .sort((a, b) => b.snags.length - a.snags.length || (b.provisionalOn ?? '').localeCompare(a.provisionalOn ?? '') || a.client.localeCompare(b.client)),
    cancelled: cards.filter((c) => c.phase === 'CLOSED' && c.outcome === 'CANCELLED').sort((a, b) => a.client.localeCompare(b.client)),
    closed: cards.filter((c) => c.phase === 'CLOSED'),
    closures: cards.filter((c) => c.phase === 'CLOSURE'),
  };
}
