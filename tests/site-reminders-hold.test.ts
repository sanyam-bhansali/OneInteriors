import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The reminders cron reads each project's holds and messages nobody about a paused site. */

vi.mock('server-only', () => ({}));
const m = vi.hoisted(() => ({ findMany: vi.fn(), send: vi.fn(), notify: vi.fn(), notifyOps: vi.fn(), record: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { homeProject: { findMany: m.findMany } } }));
vi.mock('@/modules/messaging/sender', () => ({ send: m.send }));
vi.mock('@/modules/notify/service', () => ({ notify: m.notify, notifyOps: m.notifyOps }));
vi.mock('@/modules/project/events', () => ({ recordEventOnce: m.record, dedupeKey: (...p: string[]) => p.join('|') }));

import { runSiteReminders } from '@/modules/project/site-reminders';

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const NOW = new Date('2026-10-14T21:30:00+05:30'); // a Wednesday

const project = (id: string, holds: unknown[]) => ({
  id,
  plan: 'ASSURED',
  startOn: day('2026-10-01'),
  doneStages: [],
  stages: [
    { kind: 'DESIGN', actualEnd: day('2026-10-10') },
    { kind: 'CIVIL', actualEnd: null },
  ],
  siteLogs: [],
  holds,
  team: [{ member: { role: 'SUPERVISOR', status: 'ACTIVE', user: { id: 'u-sup', name: 'Sunil', phone: '+910000000001' } } }],
  introduction: {
    brief: { society: 'Ivy Towers', locality: 'Baner', propertyType: null },
    studio: { id: 's1', tradeName: 'Studio', workingDays: [1, 2, 3, 4, 5, 6], holidays: [], members: [{ user: { id: 'u-own', name: 'Asha', phone: '+910000000002' } }] },
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.record.mockResolvedValue(true);
  m.send.mockResolvedValue(undefined);
  m.notify.mockResolvedValue(undefined);
  m.notifyOps.mockResolvedValue(undefined);
});

describe('runSiteReminders and holds', () => {
  it('messages everyone about a site with no post, and nobody about one on hold', async () => {
    m.findMany.mockResolvedValue([project('running', []), project('held', [{ status: 'ON', startedOn: day('2026-10-12'), endedOn: null }])]);
    const run = await runSiteReminders(NOW);
    expect(run.sent).toEqual({ supervisor: 1, flag: 1, owner: 1, ops: 1 });
    expect(m.record.mock.calls.map((c) => (c[1] as { projectId: string }).projectId)).toEqual(['running', 'running', 'running', 'running']);
  });

  it('counts only the days since the hold was taken off and before it began', async () => {
    m.findMany.mockResolvedValue([project('p', [{ status: 'ENDED', startedOn: day('2026-10-12'), endedOn: day('2026-10-14') }])]);
    const run = await runSiteReminders(NOW);
    expect(run.sent).toEqual({ supervisor: 1, flag: 1, owner: 0, ops: 1 });
    expect(m.notify.mock.calls[0]![1]).toMatchObject({ kind: 'site-missed', days: 1 });
  });

  it('asks the database for the holds that count', async () => {
    m.findMany.mockResolvedValue([]);
    await runSiteReminders(NOW);
    expect((m.findMany.mock.calls[0]![0] as { select: { holds: unknown } }).select.holds).toEqual({ where: { status: { in: ['ON', 'ENDED'] } }, select: { status: true, startedOn: true, endedOn: true } });
  });
});
