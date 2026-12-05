import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import { boardColumns } from '@/modules/studio/lifecycle-store';

/* Pre-execution in the Design tab, after the design projects, under its own heading (owner, 12 Nov 2026). */

const card = (client: string, phase: string, o: Partial<{ priority: number | null; lateDays: number }> = {}) => ({ client, phase, priority: null, lateDays: 0, snags: [], ...o }) as never;

describe('the board columns', () => {
  const cols = boardColumns([
    card('Asha', 'DESIGN'),
    card('Rahul', 'PRE_EXECUTION'),
    card('Meena', 'EXECUTION'),
    card('Kiran', 'PRE_EXECUTION', { priority: 3 }),
    card('Om', 'CLOSURE'),
  ]) as unknown as Record<string, { client: string }[]>;
  const names = (k: string) => cols[k]!.map((c) => c.client);

  it('pre-execution has its own list, stars first', () => {
    expect(names('preExecution')).toEqual(['Kiran', 'Rahul']);
  });
  it('design and execution no longer hold pre-execution projects', () => {
    expect(names('design')).toEqual(['Asha']);
    expect(names('execution')).toEqual(['Om', 'Meena']);
  });
});

/* Completed (owner, 3 Dec 2026: "one more tab named completed in projects"). */
describe('the Completed column', () => {
  const c = (client: string, phase: string, o: Record<string, unknown> = {}) => ({ client, phase, priority: null, lateDays: 0, snags: [], outcome: null, provisionalOn: null, ...o }) as never;
  const cols = boardColumns([
    c('Snag site', 'SNAGS'),
    c('Old', 'WARRANTY', { provisionalOn: '2025-01-10' }),
    c('Recent', 'WARRANTY', { provisionalOn: '2026-10-01' }),
    c('Over', 'CLOSED', { provisionalOn: '2023-05-01' }),
    c('Stopped', 'CLOSED', { outcome: 'NOT_SUCCESSFUL', provisionalOn: '2025-06-01' }),
    c('Gone', 'CLOSED', { outcome: 'CANCELLED' }),
  ]) as unknown as Record<string, { client: string }[]>;
  const names = (k: string) => cols[k]!.map((x) => x.client);

  it('snags hold only projects with snags being closed', () => {
    expect(names('snags')).toEqual(['Snag site']);
  });
  it('completed holds warranty, warranty over and not successful, latest handover first', () => {
    expect(names('completed')).toEqual(['Recent', 'Stopped', 'Old', 'Over']);
  });
  it('cancelled bookings are apart', () => {
    expect(names('cancelled')).toEqual(['Gone']);
  });
});
