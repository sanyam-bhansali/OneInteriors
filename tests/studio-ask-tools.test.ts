import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Ask's lookups (studio-ask/tools.ts) against a stand-in database that
 * records every call: each lookup only reads, only asks about the signed-in
 * owner's studio, never selects a phone number or email, and refuses anyone
 * but the owner before touching the database.
 */

type Call = { model: string; method: string; args: unknown };

const fx = vi.hoisted(() => ({
  calls: [] as Call[],
  /** Rows a model's findMany returns (by model name); everything else is empty. */
  rows: {} as Record<string, unknown[]>,
  fail: false,
}));

vi.mock('@/lib/prisma', () => {
  const answer = (model: string, method: string) => {
    if (fx.fail) throw new Error('database down');
    if (method === 'findMany') return fx.rows[model] ?? [];
    if (method === 'count') return 0;
    if (method === 'groupBy' || method === '$queryRaw') return [];
    if (method === 'aggregate') return { _sum: {} };
    return null;
  };
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_t, method: string) =>
          vi.fn(async (args: unknown) => {
            fx.calls.push({ model: name, method, args });
            return answer(name, method);
          }),
      },
    );
  const prisma = new Proxy(
    {},
    {
      get: (_t, prop: string) =>
        prop.startsWith('$')
          ? vi.fn(async (args: unknown) => {
              fx.calls.push({ model: '$', method: prop, args });
              return answer('$', prop);
            })
          : model(prop),
    },
  );
  return { prisma };
});

vi.mock('@/modules/studio-sales/call-stats-data', () => ({
  callStatsFor: vi.fn(async () => ({
    seesAll: true,
    stats: {
      range: { label: 'Today', fromDay: '2026-12-12', toDay: '2026-12-12' },
      people: [{ memberId: 'm1', name: 'Asha', dials: 40, connects: 12, connectRate: 30, dialled: 35, reached: 11, firstConnects: 3, medianTries: 2, firstCalls: 4, medianMinutesToFirstCall: 9 }],
      total: { memberId: 'total', name: 'Total', dials: 40, connects: 12, connectRate: 30, dialled: 35, reached: 11, firstConnects: 3, medianTries: 2, firstCalls: 4, medianMinutesToFirstCall: 9 },
      daily: [{ day: '2026-12-12', dials: 40, connects: 12 }],
      notCalled: 2,
      steps: { rows: [] },
    },
  })),
}));
vi.mock('@/modules/studio-sales/dashboard', () => ({
  myDashboard: vi.fn(async () => ({
    seesAll: true,
    team: false,
    now: [{ key: 'overdue', label: 'Overdue follow-ups', value: 7, filters: {} }],
    fresh: [],
    range: [{ key: 'added', label: 'Added', value: 120, filters: {} }],
    bookedPaise: 450_000_00,
    conversion: { pct: 3, booked: 4, added: 120 },
    lost: { total: 10, reasons: [] },
    sources: [],
    columns: [{ key: 'added', label: 'Added', filters: {} }],
    people: [{ id: 'm1', name: 'Asha', cells: { added: 60 } }],
  })),
}));
vi.mock('@/modules/project/statement', () => ({ moneyDueList: vi.fn(async () => ({ rows: [], totals: { totalPaise: 0, paidPaise: 0, remainingPaise: 0 }, canOpen: true })) }));

import { runLookup, type AskContext } from '@/modules/studio-ask/tools';
import type { StudioMemberRef } from '@/modules/studio/access';
import { ASK_TOOL_NAMES } from '@/modules/studio-ask/rules';

const owner: StudioMemberRef = { id: 'm-owner', studioId: 'studio-1', userId: 'u1', role: 'OWNER', status: 'ACTIVE' };
const ctx = (member: StudioMemberRef = owner): AskContext => ({ member, now: new Date('2026-12-12T06:00:00Z') });
const WRITES = /^(create|createMany|update|updateMany|upsert|delete|deleteMany|\$executeRaw|\$executeRawUnsafe|\$queryRawUnsafe|\$transaction)$/;

/** Every key anywhere in a value (a Prisma `select`/`where`). */
function keysOf(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      keysOf(x, out);
    }
  return out;
}

const mentionsStudio = (c: Call): boolean => {
  if (c.model === '$') {
    const sql = c.args as { values?: unknown[] };
    return (sql.values ?? []).includes('studio-1');
  }
  return JSON.stringify(c.args).includes('"studio-1"');
};

beforeEach(() => {
  fx.calls = [];
  fx.rows = {};
  fx.fail = false;
});

describe('Ask lookups', () => {
  it('refuse anyone but the owner, before any read', async () => {
    for (const member of [{ ...owner, role: 'PM' as const }, { ...owner, director: true }, { ...owner, viewOnly: true }, { ...owner, status: 'SUSPENDED' as const }]) {
      expect(await runLookup(ctx(member), 'leads', {})).toEqual({ error: 'Not allowed.' });
    }
    expect(fx.calls).toEqual([]);
  });

  it('refuse a lookup that is not on the list', async () => {
    expect(await runLookup(ctx(), 'delete_everything', {})).toMatchObject({ error: expect.stringMatching(/No lookup/) });
    expect(await runLookup(ctx(), 'toString', {})).toMatchObject({ error: expect.stringMatching(/No lookup/) });
    expect(fx.calls).toEqual([]);
  });

  it.each(ASK_TOOL_NAMES.map((n) => [n]))('%s only reads, only this studio, never phones or emails', async (name) => {
    /* One running project, so the project lookups go past their first read. */
    fx.rows.homeProject = [{ id: 'p1', phase: 'EXECUTION', designerId: 'm-d', designer: { user: { name: 'Riya' } }, introduction: { brief: { society: 'Green Acres', locality: 'Baner', propertyType: 'FLAT', contactName: 'Mr Rao', user: null } }, holds: [] }];
    fx.rows.homeProjectStage = [{ id: 's1', projectId: 'p1' }];
    const out = await runLookup(ctx(), name, { name: 'Rao', range: 'month' });
    expect(out).not.toHaveProperty('error');
    /* calls and leads read through the Calling tab's and the dashboard's own modules (stood in for here). */
    if (!['calls', 'leads'].includes(name)) expect(fx.calls.length).toBeGreaterThan(0);
    for (const c of fx.calls) {
      expect(c.method).not.toMatch(WRITES);
      const keys = keysOf(c.args);
      for (const k of ['phone', 'email', 'clientPhone', 'clientEmail', 'contactPhone']) expect(keys.has(k), `${c.model}.${c.method} touches ${k}`).toBe(false);
    }
    /* The reads that start a lookup name the studio; follow-up reads are by ids they returned. */
    const byId = new Set(['homeProjectStage', 'homeChecklistItem', 'homeSiteLog']);
    for (const c of fx.calls.filter((x) => !byId.has(x.model) && !(x.model === 'homeProjectPayment' && JSON.stringify(x.args).includes('correctsId')))) {
      expect(mentionsStudio(c), `${c.model}.${c.method} is not scoped to the studio`).toBe(true);
    }
    expect(JSON.stringify(out)).not.toMatch(/@|\+91/);
  });

  it('a project lookup reads through the project rule (the studio via its introduction)', async () => {
    await runLookup(ctx(), 'projects', {});
    const first = fx.calls.find((c) => c.model === 'homeProject')!;
    expect(JSON.stringify(first.args)).toContain('"introduction":{"studioId":"studio-1"}');
  });

  it('calls come from the Calling tab\'s own numbers', async () => {
    const out = (await runLookup(ctx(), 'calls', { range: 'today' })) as { total: { dials: number }; people: { name: string }[] };
    expect(out.total.dials).toBe(40);
    expect(out.people[0]!.name).toBe('Asha');
  });

  it('a failing read comes back as an error to say, not a crash', async () => {
    fx.fail = true;
    expect(await runLookup(ctx(), 'quotations', {})).toMatchObject({ error: expect.stringMatching(/failed/) });
  });
});
