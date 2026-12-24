import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Plan tab's writes (modules/project/plan-edit.ts) against a mocked
 * Prisma and session, through the real access layer (studio/access.ts):
 * a reason is required to move a date, date changes are only ever created,
 * one move writes its rows with one `at` and its note only once, a late
 * decision becomes customer delay, and the owner alone changes dates and
 * steps (17 Dec 2026): the PM stars and unticks, a supervisor ticks, an
 * unassigned PM cannot even see the project. The step tracker: steps move
 * with their stage, only the owner edits them, a ticked
 * step is never removed, and a stage settles on its in-scope steps.
 *
 * Studio s1: owner, PM and supervisor (both assigned to p1, not p2).
 */

type Role = 'OWNER' | 'PM' | 'SUPERVISOR' | 'ACCOUNTS';

const db = vi.hoisted(() => {
  const members: Record<string, { id: string; studioId: string; userId: string; role: Role; status: 'ACTIVE' }> = {
    'u-owner': { id: 'm-owner', studioId: 's1', userId: 'u-owner', role: 'OWNER', status: 'ACTIVE' },
    'u-pm': { id: 'm-pm', studioId: 's1', userId: 'u-pm', role: 'PM', status: 'ACTIVE' },
    'u-sup': { id: 'm-sup', studioId: 's1', userId: 'u-sup', role: 'SUPERVISOR', status: 'ACTIVE' },
    'u-acc': { id: 'm-acc', studioId: 's1', userId: 'u-acc', role: 'ACCOUNTS', status: 'ACTIVE' },
  };
  const assigned = new Set(['p1:m-pm', 'p1:m-sup']);
  const D = (s: string) => new Date(`${s}T00:00:00Z`);
  type Item = {
    id: string;
    label: string;
    room: string;
    doneAt: Date | null;
    inScope: boolean;
    weightBp: number;
    donePhotoId: string | null;
    plannedOn: Date | null;
    sortOrder: number;
    stageId?: string;
  };
  const state = {
    stages: [] as { id: string; kind: string; name: string; plannedStart: Date; plannedEnd: Date; actualEnd: Date | null; items: Item[] }[],
    photos: 0,
    doneStages: [] as string[],
    executionPlannedAt: D('2026-09-01') as Date | null,
    /* Commit plan (owner, 24 Dec 2026): committed unless a test sets the plan as a draft. */
    committedAt: D('2026-09-02') as Date | null,
    delays: [] as Record<string, unknown>[],
  };
  const item = (id: string, label: string, doneAt: Date | null, more: Partial<Item> = {}): Item => ({
    id,
    label,
    room: 'Execution stage 2A',
    doneAt,
    inScope: true,
    weightBp: 1000,
    donePhotoId: null,
    plannedOn: null,
    sortOrder: 0,
    ...more,
  });
  const reset = () => {
    state.stages = [
      { id: 'carp', kind: 'CARPENTRY', name: 'Carpentry', plannedStart: D('2026-10-05'), plannedEnd: D('2026-10-31'), actualEnd: null, items: [
        item('i1', 'Carcass complete with hardware', D('2026-10-08'), { plannedOn: D('2026-10-20'), sortOrder: 0 }),
        item('i2', 'Shutters delivered', null, { plannedOn: D('2026-10-31'), sortOrder: 1 }),
      ] },
      { id: 'finish', kind: 'FINISH', name: 'Painting', plannedStart: D('2026-11-01'), plannedEnd: D('2026-11-20'), actualEnd: null, items: [] },
      { id: 'hand', kind: 'HANDOVER', name: 'Handover', plannedStart: D('2026-11-20'), plannedEnd: D('2026-11-25'), actualEnd: null, items: [] },
    ];
    state.photos = 0;
    state.doneStages = [];
    state.executionPlannedAt = D('2026-09-01');
    state.committedAt = D('2026-09-02');
    state.delays = [];
  };
  reset();
  const calls: { op: string; args: unknown }[] = [];
  const rec = (op: string, fn: (args: never) => unknown) =>
    vi.fn(async (args: never) => {
      calls.push({ op, args });
      return fn(args);
    });
  let n = 0;
  const client: Record<string, unknown> = {
    studioMember: { findUnique: rec('studioMember.findUnique', (a: { where: { userId: string } }) => members[a.where.userId] ?? null) },
    studioProjectMember: {
      findUnique: rec('studioProjectMember.findUnique', (a: { where: { homeProjectId_memberId: { homeProjectId: string; memberId: string } } }) => {
        const k = a.where.homeProjectId_memberId;
        return assigned.has(`${k.homeProjectId}:${k.memberId}`) ? { id: 'spm' } : null;
      }),
    },
    homeProject: {
      findUnique: rec('homeProject.findUnique', (a: { where: { id: string } }) =>
        ['p1', 'p2'].includes(a.where.id) ? { introduction: { studioId: 's1' }, doneStages: state.doneStages, executionPlannedAt: state.executionPlannedAt, planCommittedAt: state.committedAt, stages: state.stages.map((s) => ({ ...s, items: [...s.items].sort((x, y) => x.sortOrder - y.sortOrder) })) } : null,
      ),
      update: rec('homeProject.update', (a: { data: { doneStages?: string[]; planCommittedAt?: Date } }) => {
        if (a.data.doneStages) state.doneStages = a.data.doneStages;
        if (a.data.planCommittedAt) state.committedAt = a.data.planCommittedAt;
        return {};
      }),
    },
    homeProjectStage: {
      findMany: rec('homeProjectStage.findMany', () => state.stages.map(({ items: _items, ...s }) => s)),
      findFirst: rec('homeProjectStage.findFirst', (a: { where: { id: string } }) => state.stages.find((s) => s.id === a.where.id) ?? null),
      update: rec('homeProjectStage.update', (a: { where: { id: string }; data: { actualEnd?: Date | null } }) => {
        const s = state.stages.find((x) => x.id === a.where.id)!;
        Object.assign(s, a.data);
        return {};
      }),
    },
    homeProjectDateChange: { create: rec('homeProjectDateChange.create', () => ({ id: `dc${++n}` })) },
    homeDecision: { findFirst: rec('homeDecision.findFirst', (a: { where: { id: string } }) => (a.where.id === 'd1' ? { id: 'd1' } : null)) },
    homeChecklistItem: {
      findMany: rec('homeChecklistItem.findMany', (a: { where: { stageId?: string; stage?: { projectId: string } } }) =>
        state.stages
          .filter((s) => !a.where.stageId || s.id === a.where.stageId)
          .flatMap((s) => s.items.map((i) => ({ ...i, stageId: s.id })))
          .filter((i) => !a.where.stageId || i.plannedOn !== null),
      ),
      findFirst: rec('homeChecklistItem.findFirst', (a: { where: { id: string } }) => state.stages.flatMap((s) => s.items).find((i) => i.id === a.where.id) ?? null),
      update: rec('homeChecklistItem.update', (a: { where: { id: string }; data: Partial<Item> }) => {
        for (const s of state.stages) for (const i of s.items) if (i.id === a.where.id) Object.assign(i, a.data);
        return {};
      }),
      create: rec('homeChecklistItem.create', (a: { data: Item & { stageId: string } }) => {
        const s = state.stages.find((x) => x.id === a.data.stageId)!;
        const made = { ...a.data, id: `new${++n}`, doneAt: null, donePhotoId: null };
        s.items.push(made);
        return { id: made.id };
      }),
      delete: rec('homeChecklistItem.delete', (a: { where: { id: string } }) => {
        for (const s of state.stages) s.items = s.items.filter((i) => i.id !== a.where.id);
        return {};
      }),
    },
    homeStepDelay: {
      findMany: rec('homeStepDelay.findMany', (a: { where: { stepId: string } }) => state.delays.filter((d) => d.stepId === a.where.stepId)),
      findFirst: rec('homeStepDelay.findFirst', (a: { where: { stepId: string } }) => state.delays.find((d) => d.stepId === a.where.stepId) ?? null),
      create: rec('homeStepDelay.create', (a: { data: Record<string, unknown> }) => {
        const made = { id: `sd${++n}`, ...a.data };
        state.delays.push(made);
        return made;
      }),
    },
    homeSiteLog: { findMany: rec('homeSiteLog.findMany', () => (state.photos ? [{ stageId: 'carp', _count: { photos: state.photos } }] : [])) },
    homeProjectUpdate: { findMany: rec('homeProjectUpdate.findMany', () => []) },
    homeProjectEvent: { create: rec('homeProjectEvent.create', () => ({ id: `ev${++n}` })) },
  };
  client.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(client));
  return { client, calls, state, reset };
});
vi.mock('@/lib/prisma', () => ({ prisma: db.client }));

const session = vi.hoisted(() => ({ user: null as null | { id: string; role: 'STUDIO' } }));
vi.mock('@/modules/auth/session', () => ({
  getCurrentUser: vi.fn(async () => session.user),
  hasRole: (user: { role: string } | null) => !!user,
}));

import { addStep, commitPlan, COMMITTED_ONLY_DELAY, explainLateStep, extendHandoverForClient, noteStep, markStageDone, moveDate, moveHandover, moveStepDay, OWNER_ONLY, removeStep, renameStage, renameStep, reweightStep, scopeStep, untickStep } from '@/modules/project/plan-edit';
import { settleStageAfterTicks } from '@/modules/project/stage-settle';

const as = (userId: string) => {
  session.user = { id: userId, role: 'STUDIO' };
};
const ops = (op: string) => db.calls.filter((c) => c.op === op);
const writes = () => db.calls.filter((c) => /\.(create|update|delete|upsert)/.test(c.op));
const NOT_YOUR_ROLE = { ok: false, error: 'Your role in the studio does not include that. Ask your studio owner.' };
const NOW = new Date('2026-10-11T06:30:00Z');

beforeEach(() => {
  vi.stubEnv('DATABASE_URL', 'postgres://test');
  db.calls.length = 0;
  db.reset();
  session.user = null;
});

describe('moving a stage’s end (owner, 24 Dec 2026)', () => {
  const move = { projectId: 'p1', stageId: 'carp', field: 'PLANNED_END' as const, to: '2026-11-05', reason: '', shiftLater: true, note: 'Complex wardrobe' };
  const day = (d: Date) => d.toISOString().slice(0, 10);

  it('while the plan is set: the start stays, its open steps share the new days, later stages move by the same days, and no delay is written', async () => {
    as('u-owner');
    db.state.committedAt = null;
    const r = await moveDate(move, NOW);
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/Carpentry now ends 5 Nov.*5 working days more.*start stays/) });
    const [carp, finish, hand] = db.state.stages;
    expect([day(carp!.plannedStart), day(carp!.plannedEnd)]).toEqual(['2026-10-05', '2026-11-05']);
    expect(day(carp!.items[0]!.plannedOn!)).toBe('2026-10-20'); // ticked: stays
    expect(day(carp!.items[1]!.plannedOn!)).toBe('2026-11-05');
    expect([day(finish!.plannedStart), day(finish!.plannedEnd)]).toEqual(['2026-11-06', '2026-11-25']);
    expect(day(hand!.plannedEnd)).toBe('2026-11-30');
    expect(ops('homeProjectDateChange.create')).toEqual([]);
    expect(ops('homeProjectEvent.create')).toEqual([]);
  });

  it('a stage keeps its start', async () => {
    as('u-owner');
    db.state.committedAt = null;
    expect(await moveDate({ ...move, field: 'PLANNED_START', to: '2026-10-08' }, NOW)).toEqual({ ok: false, error: expect.stringMatching(/keeps its start/) });
    expect(writes()).toEqual([]);
  });

  it('after commit a stage never moves: only a step is delayed', async () => {
    as('u-owner');
    expect(await moveDate({ ...move, reason: 'labour-short' }, NOW)).toEqual({ ok: false, error: COMMITTED_ONLY_DELAY });
    expect(writes()).toEqual([]);
  });

  it('the owner alone may (17 Dec 2026): never the assigned PM, a supervisor or accounts', async () => {
    db.state.committedAt = null;
    as('u-pm');
    expect(await moveDate(move, NOW)).toEqual({ ok: false, error: OWNER_ONLY });
    as('u-sup');
    expect(await moveDate(move, NOW)).toEqual(NOT_YOUR_ROLE);
    as('u-acc'); // accounts sees the project for its payments, nothing else
    expect(await moveDate(move, NOW)).toEqual(NOT_YOUR_ROLE);
    expect(writes()).toEqual([]);
  });

  it('caps the internal note', async () => {
    as('u-owner');
    db.state.committedAt = null;
    expect((await moveDate({ ...move, note: 'x'.repeat(501) }, NOW)).ok).toBe(false);
  });
});

describe('commit plan and notes (owner, 24 Dec 2026)', () => {
  it('commits once, with the word typed, the owner alone', async () => {
    db.state.committedAt = null;
    as('u-pm');
    expect(await commitPlan('p1', 'COMMIT', NOW)).toEqual({ ok: false, error: OWNER_ONLY });
    as('u-owner');
    expect(await commitPlan('p1', 'yes', NOW)).toEqual({ ok: false, error: expect.stringMatching(/Type COMMIT/) });
    expect(await commitPlan('p1', 'commit', NOW)).toMatchObject({ ok: true, message: expect.stringMatching(/Plan committed, handover 25 Nov/) });
    const u = (ops('homeProject.update')[0]!.args as { data: Record<string, Date> }).data;
    expect(u.planCommittedAt).toEqual(NOW);
    expect(u.planCommittedHandover!.toISOString().slice(0, 10)).toBe('2026-11-25');
    expect(types()).toEqual(['plan.committed']);
    expect(await commitPlan('p1', 'COMMIT', NOW)).toEqual({ ok: false, error: expect.stringMatching(/already/) });
  });

  it('a note on a step: the PM too, never a supervisor; empty clears it', async () => {
    as('u-sup');
    expect(await noteStep('p1', 'i2', 'Order the special hinges')).toEqual(NOT_YOUR_ROLE);
    as('u-pm');
    expect(await noteStep('p1', 'i2', '  Order the special hinges ')).toMatchObject({ ok: true });
    expect((db.state.stages[0]!.items[1] as unknown as { teamNote: string }).teamNote).toBe('Order the special hinges');
    expect(await noteStep('p1', 'i2', '')).toMatchObject({ ok: true, message: expect.stringMatching(/cleared/) });
    expect((db.state.stages[0]!.items[1] as unknown as { teamNote: string | null }).teamNote).toBeNull();
  });
});

const types = () => ops('homeProjectEvent.create').map((c) => (c.args as { data: { type: string } }).data.type);

describe('settling a stage on its steps', () => {
  const actor = { type: 'STUDIO' as const, id: 'u-sup' };

  it('finishes when the last in-scope step is ticked, its photo meeting the photo gate', async () => {
    db.state.stages[0]!.items[0]!.donePhotoId = 'ph1';
    db.state.stages[0]!.items[1]!.doneAt = NOW;
    db.state.stages[0]!.items[1]!.donePhotoId = 'ph2';
    expect(await settleStageAfterTicks(db.client as never, 'p1', 'carp', actor, NOW)).toBe('mark-done');
    expect(db.state.stages[0]!.actualEnd).toEqual(NOW);
    expect(db.state.doneStages).toEqual(['PRODUCTION', 'INSTALL']);
    expect(types()).toEqual(['stage.done']);
  });

  it('ignores a step not in scope', async () => {
    db.state.stages[0]!.items[0]!.donePhotoId = 'ph1';
    db.state.stages[0]!.items[1]!.inScope = false;
    expect(await settleStageAfterTicks(db.client as never, 'p1', 'carp', actor, NOW)).toBe('mark-done');
  });

  it('does not finish without any photo (an older tick, no site photo)', async () => {
    db.state.stages[0]!.items[1]!.doneAt = NOW;
    expect(await settleStageAfterTicks(db.client as never, 'p1', 'carp', actor, NOW)).toBe('keep');
    expect(db.state.stages[0]!.actualEnd).toBeNull();
  });
});

describe('unticking a step', () => {
  it('owner or PM only: a correction; never a supervisor or accounts', async () => {
    as('u-sup');
    expect(await untickStep('p1', 'i1', NOW)).toEqual(NOT_YOUR_ROLE);
    as('u-acc');
    expect(await untickStep('p1', 'i1', NOW)).toEqual(NOT_YOUR_ROLE);
    expect(writes()).toEqual([]);
  });

  it('reopens a finished stage, clears the step’s photo link and keeps the photo', async () => {
    as('u-pm');
    db.state.stages[0]!.actualEnd = new Date('2026-10-10T00:00:00Z');
    db.state.stages[0]!.items[0]!.donePhotoId = 'ph1';
    db.state.stages[0]!.items[1]!.doneAt = new Date('2026-10-10T00:00:00Z');
    db.state.doneStages = ['DESIGN', 'PRODUCTION', 'INSTALL'];
    const r = await untickStep('p1', 'i1', NOW);
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/photo stays in the site log.*open again/) });
    expect(db.state.stages[0]!.items[0]).toMatchObject({ doneAt: null, donePhotoId: null });
    expect(db.state.stages[0]!.actualEnd).toBeNull();
    expect(db.state.doneStages).toEqual(['DESIGN']);
    expect(types()).toEqual(['checklist.unticked', 'stage.reopened']);
    expect(db.calls.some((c) => /^homeSiteLogPhoto\./.test(c.op))).toBe(false);
  });

  it('refuses a step of another project', async () => {
    as('u-pm');
    expect(await untickStep('p1', 'nope', NOW)).toEqual({ ok: false, error: expect.stringMatching(/not on this plan/) });
  });
});

describe('editing steps', () => {
  it('the owner alone; never the PM or a supervisor', async () => {
    as('u-pm');
    expect(await renameStep('p1', 'i2', 'Shutters fixed')).toEqual({ ok: false, error: OWNER_ONLY });
    expect(await moveStepDay('p1', 'i2', '2026-10-30', {}, NOW)).toEqual({ ok: false, error: OWNER_ONLY });
    expect(await moveHandover('p1', { to: '2026-12-05', reason: 'labour-short' }, NOW)).toEqual({ ok: false, error: OWNER_ONLY });
    as('u-sup');
    expect(await renameStep('p1', 'i2', 'Shutters fixed')).toEqual(NOT_YOUR_ROLE);
    expect(await reweightStep('p1', 'i2', 500)).toEqual(NOT_YOUR_ROLE);
    expect(await scopeStep('p1', 'i2', false, NOW)).toEqual(NOT_YOUR_ROLE);
    expect(await addStep('p1', { stageId: 'carp', group: 'Execution stage 2A', label: 'Loft', days: 0, afterStepId: null }, NOW)).toEqual(NOT_YOUR_ROLE);
    expect(await removeStep('p1', 'i2', NOW)).toEqual(NOT_YOUR_ROLE);
    expect(writes()).toEqual([]);
  });

  it('renames and re-weights, each with its event', async () => {
    as('u-owner');
    expect(await renameStep('p1', 'i2', '  Shutters   fixed ')).toEqual({ ok: true, message: expect.stringMatching(/Renamed to “Shutters fixed”/) });
    expect(db.state.stages[0]!.items[1]!.label).toBe('Shutters fixed');
    expect((await renameStep('p1', 'i2', 'x')).ok).toBe(false);
    expect(await reweightStep('p1', 'i2', 450)).toEqual({ ok: true, message: expect.stringMatching(/4.5%/) });
    expect(db.state.stages[0]!.items[1]!.weightBp).toBe(450);
    expect((await reweightStep('p1', 'i2', 10_001)).ok).toBe(false);
    expect(types()).toEqual(['step.renamed', 'step.reweighted']);
  });

  it('marks a step not in scope, which finishes a stage whose other steps are ticked', async () => {
    as('u-owner');
    db.state.stages[0]!.items[0]!.donePhotoId = 'ph1';
    const r = await scopeStep('p1', 'i2', false, NOW);
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/not in scope.*stage now shows done/) });
    expect(db.state.stages[0]!.items[1]!.inScope).toBe(false);
    expect(db.state.stages[0]!.actualEnd).toEqual(NOW);
    expect(types()).toEqual(['step.scoped', 'date.moved', 'stage.done']);
  });

  it('never takes a ticked step out of scope, and never the last step in scope', async () => {
    as('u-owner');
    expect(await scopeStep('p1', 'i1', false, NOW)).toEqual({ ok: false, error: expect.stringMatching(/ticked/) });
    db.state.stages[0]!.items[0]!.inScope = false;
    db.state.stages[0]!.items[0]!.doneAt = null;
    expect(await scopeStep('p1', 'i2', false, NOW)).toEqual({ ok: false, error: expect.stringMatching(/at least one step/) });
  });

  const loft = { stageId: 'carp', group: 'Execution stage 2A', label: 'Loft shutters fixed', days: 3, afterStepId: 'i1', reason: 'complex-carpentry' };
  const dayOf = (id: string) => db.state.stages.flatMap((s) => s.items).find((i) => i.id === id)!.plannedOn!.toISOString().slice(0, 10);

  it('adds a step where it was put, by its days, while the plan is set: only what comes after it moves', async () => {
    as('u-owner');
    db.state.committedAt = null;
    const r = await addStep('p1', loft, NOW);
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/Added “Loft shutters fixed”.*3 working days.*Handover moves from 25 Nov.* to 28 Nov/) });
    const made = db.state.stages[0]!.items.find((i) => i.label === 'Loft shutters fixed')!;
    expect(made).toMatchObject({ room: 'Execution stage 2A', inScope: true, sortOrder: 1 });
    expect(made.weightBp).toBeGreaterThan(0);
    expect(made.plannedOn!.toISOString().slice(0, 10)).toBe('2026-10-23'); // i1 on the 20th, then 3 days
    expect([dayOf('i1'), dayOf('i2')]).toEqual(['2026-10-20', '2026-11-03']);
    expect(db.state.stages[0]!.items.find((i) => i.id === 'i2')!.sortOrder).toBe(2);
    // Setting the plan is no delay: nothing written for the customer.
    expect(ops('homeProjectDateChange.create')).toEqual([]);
    expect(types()).toEqual(['step.added']);
  });

  it('no step is added once the plan is committed; while set, a reason is optional', async () => {
    as('u-owner');
    expect(await addStep('p1', loft, NOW)).toEqual({ ok: false, error: expect.stringMatching(/committed, so no step is added/) });
    expect(writes()).toEqual([]);
    db.state.committedAt = null;
    expect(await addStep('p1', { ...loft, reason: '' }, NOW)).toMatchObject({ ok: true });
    expect(dayOf('i2')).toBe('2026-11-03');
  });

  it('a new handover date spreads the open steps and leaves the ticked ones; after commit always with a reason, either side', async () => {
    as('u-owner');
    expect(await moveHandover('p1', { to: '2026-12-25', reason: 'nope' }, NOW)).toEqual({ ok: false, error: expect.stringMatching(/pick why the handover moves/) });
    expect(await moveHandover('p1', { to: '2026-12-25', reason: 'no-power', note: 'Extra loft approved' }, NOW)).toMatchObject({ ok: true });
    expect(db.state.stages[2]!.items).toEqual([]);
    expect(dayOf('i1')).toBe('2026-10-20');
    expect(dayOf('i2') > '2026-10-31').toBe(true);
    expect(db.state.stages[0]!.plannedStart.toISOString().slice(0, 10)).toBe('2026-10-05'); // execution keeps its start
    const rows = ops('homeProjectDateChange.create').map((c) => (c.args as { data: Record<string, unknown> }).data);
    expect(rows[0]).toMatchObject({ field: 'HANDOVER', reason: 'CUSTOMER_CHANGE', note: 'Extra loft approved' });
    db.calls.length = 0;
    db.state.committedAt = null;
    expect(await moveHandover('p1', { to: '2026-12-28', reason: '' }, NOW)).toMatchObject({ ok: true });
    expect(ops('homeProjectDateChange.create')).toEqual([]);
    db.state.executionPlannedAt = null;
    expect(await moveHandover('p1', { to: '2026-12-26', reason: 'labour-short' }, NOW)).toEqual({ ok: false, error: expect.stringMatching(/exits design/) });
  });

  it('our side may move the handover after commit too, counted as our delay', async () => {
    as('u-owner');
    expect(await moveHandover('p1', { to: '2026-12-25', reason: 'labour-short', note: 'Two men short' }, NOW)).toMatchObject({ ok: true });
    const rows = ops('homeProjectDateChange.create').map((c) => (c.args as { data: Record<string, unknown> }).data);
    expect(rows[0]).toMatchObject({ field: 'HANDOVER', reason: 'STUDIO', reasonLabel: 'Labour not available', note: 'Two men short' });
  });

  it('the client’s paid extra work adds its days to the handover; execution keeps its start and the open steps share them by weight, even before commit', async () => {
    db.state.committedAt = null;
    const actor = { type: 'STUDIO' as const, id: 'u-acc' };
    const moved = await extendHandoverForClient(db.client as never, { projectId: 'p1', days: 5, note: 'Additional scope 1: 5 days for the work.', byId: 'u-acc', actor, now: NOW, ref: { changeOrderId: 'co1' } });
    expect(moved).toBe(5);
    const [carp, , hand] = db.state.stages;
    const day = (d: Date) => d.toISOString().slice(0, 10);
    expect(day(carp!.plannedStart)).toBe('2026-10-05');
    expect(day(hand!.plannedEnd) > '2026-11-25').toBe(true);
    expect(dayOf('i1')).toBe('2026-10-20'); // ticked: stays
    const rows = ops('homeProjectDateChange.create').map((c) => (c.args as { data: Record<string, unknown> }).data);
    expect(rows[0]).toMatchObject({ field: 'HANDOVER', reason: 'CUSTOMER_CHANGE', note: 'Additional scope 1: 5 days for the work.' });
    expect((ops('homeProjectEvent.create')[0]!.args as { data: { payload: Record<string, unknown> } }).data.payload).toMatchObject({ customer: true, changeOrderId: 'co1' });
    db.state.executionPlannedAt = null;
    expect(await extendHandoverForClient(db.client as never, { projectId: 'p1', days: 5, note: 'x', byId: 'u-acc', actor, now: NOW, ref: {} })).toBeNull();
  });

  it('moving a step earlier pulls what comes after it, with no reason needed (owner, 18 Dec 2026)', async () => {
    as('u-owner');
    const handWas = db.state.stages[2]!.plannedEnd.toISOString().slice(0, 10);
    expect(await moveStepDay('p1', 'i2', '2026-10-28', { note: 'Shutters came early' }, NOW)).toMatchObject({ ok: true, message: expect.stringMatching(/earlier/) });
    expect(dayOf('i2')).toBe('2026-10-28');
    expect(db.state.stages[2]!.plannedEnd.toISOString().slice(0, 10) < handWas).toBe(true);
    const rows = ops('homeProjectDateChange.create').map((c) => (c.args as { data: Record<string, unknown> }).data);
    expect(rows[0]).toMatchObject({ field: 'HANDOVER', reason: 'OTHER', reasonLabel: 'Work ahead of plan', note: 'Shutters came early' });
    expect(types()).toEqual(expect.arrayContaining(['step.moved', 'date.moved']));
    expect(await moveStepDay('p1', 'i1', '2026-10-28', {}, NOW)).toEqual({ ok: false, error: expect.stringMatching(/ticked/) });
  });

  it('moving a step later pushes what comes after it, with a reason and a note (owner, 18 Dec 2026)', async () => {
    as('u-owner');
    const handWas = db.state.stages[2]!.plannedEnd.toISOString().slice(0, 10);
    expect(await moveStepDay('p1', 'i2', '2026-11-04', {}, NOW)).toEqual({ ok: false, error: expect.stringMatching(/Pick why/) });
    expect(await moveStepDay('p1', 'i2', '2026-11-04', { reason: 'labour-short', note: 'Carpenter on leave' }, NOW)).toMatchObject({ ok: true, message: expect.stringMatching(/later/) });
    expect(dayOf('i2')).toBe('2026-11-04');
    expect(db.state.stages[2]!.plannedEnd.toISOString().slice(0, 10) > handWas).toBe(true);
    const rows = ops('homeProjectDateChange.create').map((c) => (c.args as { data: Record<string, unknown> }).data);
    expect(rows[0]).toMatchObject({ field: 'HANDOVER', reason: 'STUDIO', reasonLabel: 'Labour not available', note: 'Carpenter on leave' });
    expect(types()).toEqual(expect.arrayContaining(['step.moved', 'date.moved']));
  });

  it('a removed step takes its days off the plan', async () => {
    as('u-owner');
    await removeStep('p1', 'i2', NOW);
    // From the 20th to the 31st: 11 days come off every later date.
    expect(db.state.stages[2]!.plannedEnd.toISOString().slice(0, 10)).toBe('2026-11-14');
    expect((ops('homeProjectDateChange.create')[0]!.args as { data: Record<string, unknown> }).data).toMatchObject({ field: 'HANDOVER', reason: 'OTHER', reasonLabel: 'Work taken out of the plan' });
  });

  it('why a step was late: anyone who ticks says it, once, and no date moves', async () => {
    const i = db.state.stages[0]!.items[1]!;
    i.doneAt = new Date('2026-11-04T06:00:00Z');
    as('u-sup');
    expect(await explainLateStep('p1', 'i2', { reason: '' }, NOW)).toEqual({ ok: false, error: expect.stringMatching(/Pick why/) });
    expect(await explainLateStep('p1', 'i2', { reason: 'no-power' }, NOW)).toEqual({ ok: true, message: "4 working days late: No electricity on site, the client's side." });
    expect(db.state.delays).toMatchObject([{ stepId: 'i2', side: 'CLIENT', reason: 'no-power', label: 'No electricity on site' }]);
    expect(await explainLateStep('p1', 'i2', { reason: 'rework' }, NOW)).toMatchObject({ ok: true, message: expect.stringMatching(/already/) });
    expect(db.state.delays).toHaveLength(1);
    expect(await explainLateStep('p1', 'i1', { reason: 'rework' }, NOW)).toMatchObject({ ok: true, message: expect.stringMatching(/on time/) });
    expect(ops('homeProjectStage.update')).toEqual([]);
    // Unticking voids it, so the Delays list leaves it out.
    as('u-owner');
    await untickStep('p1', 'i2', NOW);
    expect(types()).toContain('design.delay_voided');
  });

  it('removes an open step, never a ticked one', async () => {
    as('u-owner');
    expect(await removeStep('p1', 'i1', NOW)).toEqual({ ok: false, error: expect.stringMatching(/ticked, so it stays/) });
    expect(await removeStep('p1', 'i2', NOW)).toMatchObject({ ok: true });
    expect(db.state.stages[0]!.items.map((i) => i.id)).toEqual(['i1']);
    expect(types()).toContain('step.removed');
  });
});

describe('stages done', () => {
  it('marking a stage done by hand needs a photo and nothing left open', async () => {

    as('u-sup');
    expect(await markStageDone('p1', 'finish', true, NOW)).toEqual({ ok: false, error: expect.stringMatching(/site photo/) });
    expect(await markStageDone('p1', 'carp', true, NOW)).toEqual({ ok: false, error: expect.stringMatching(/1 step is still open/) });
    expect(ops('homeProjectStage.update')).toEqual([]);
  });
});

describe('renaming a stage', () => {
  it('owner or PM; never a supervisor; a name is required', async () => {
    as('u-sup');
    expect(await renameStage('p1', 'carp', 'Woodwork')).toEqual(NOT_YOUR_ROLE);
    as('u-owner');
    expect((await renameStage('p1', 'carp', ' ')).ok).toBe(false);
    expect(await renameStage('p1', 'carp', 'Woodwork')).toEqual({ ok: true, message: 'Renamed to Woodwork. The customer sees the new name.' });
    expect(ops('homeProjectEvent.create').map((c) => (c.args as { data: { type: string } }).data.type)).toEqual(['stage.renamed']);
  });
});
