import { describe, expect, it } from 'vitest';
import { STUDIO_ACTIONS, can, isPastOnly, projectsVisibleTo, type MemberRole } from '@/modules/studio/roles';
import { PAST_HOME, PASSWORD_PATH, STUDIO_HOME, homeFor, mayOpen } from '@/modules/studio/surfaces';
import { doorFor } from '@/modules/studio/pilot';
import { appsFor } from '@/modules/studio/apps';

/*
 * Owner, 19 Dec 2026: "one more portal for Hauspire with only the Projects tab": the old projects from
 * the accounts sheet, a tax invoice per payment, worked by Hauspire's accounts staff. An accounts member
 * marked "Past projects only" opens that portal and nothing else.
 */
const PAST_ONLY: MemberRole = { role: 'ACCOUNTS', status: 'ACTIVE', pastOnly: true, fullSoftware: true, id: 'a1' };
const ACCOUNTS: MemberRole = { role: 'ACCOUNTS', status: 'ACTIVE', fullSoftware: true, id: 'a2' };
const OWNER: MemberRole = { role: 'OWNER', status: 'ACTIVE', fullSoftware: true, id: 'o1' };
const DIRECTOR: MemberRole = { ...OWNER, director: true, id: 'd1' };

/** Every top-level screen of the studio, and a few deeper ones. */
const OTHER_SCREENS = [
  STUDIO_HOME,
  '/studio',
  '/studio/today',
  '/studio/clients',
  '/studio/clients/pool',
  '/studio/clients/societies',
  '/studio/quotations',
  '/studio/quotations/abc',
  '/studio/products',
  '/studio/projects',
  '/studio/projects/p1',
  '/studio/projects/p1/statement',
  '/studio/projects/p1/invoice/1',
  '/studio/payments',
  '/studio/payments/due',
  '/studio/documents',
  '/studio/design',
  '/studio/site',
  '/studio/vendors',
  '/studio/vendors/pay',
  '/studio/calendar',
  '/studio/calendar/leave',
  '/studio/chats',
  '/studio/updates',
  '/studio/service-visits',
  '/studio/settings',
  '/studio/settings/team',
  '/studio/dashboard',
  '/studio/ask',
  '/studio/setup',
  '/studio/people',
];

describe('a Projects only member', () => {
  it('opens the portal, a project and an invoice, and their password page', () => {
    for (const p of [PAST_HOME, `${PAST_HOME}/x1`, `${PAST_HOME}/x1/invoice/2`, PASSWORD_PATH]) expect(mayOpen(PAST_ONLY, p), p).toBe(true);
  });

  it('opens no other screen of the studio, the home launcher included', () => {
    for (const p of OTHER_SCREENS) expect(mayOpen(PAST_ONLY, p), p).toBe(false);
  });

  it('lands on the portal and is sent back to it from anywhere else', () => {
    expect(homeFor('ACCOUNTS', true, true)).toBe(PAST_HOME);
    for (const p of OTHER_SCREENS) expect(doorFor(PAST_ONLY, p), p).toEqual({ kind: 'home', to: PAST_HOME });
  });

  it('sees one app, named Projects', () => {
    expect(appsFor(PAST_ONLY).map((a) => [a.key, a.name])).toEqual([['past', 'Projects']]);
  });

  it('may take no action but the portal’s, on any project', () => {
    for (const a of STUDIO_ACTIONS) expect(can(PAST_ONLY, a, { assigned: true }), a).toBe(a === 'past.manage');
    expect(projectsVisibleTo({ ...PAST_ONLY, id: 'a1', studioId: 's1' }, 'payments')).toEqual({ id: { in: [] } });
  });

  it('is only ever an accounts member', () => {
    expect(isPastOnly(PAST_ONLY)).toBe(true);
    expect(isPastOnly({ ...OWNER, pastOnly: true })).toBe(false);
    expect(can({ ...OWNER, pastOnly: true }, 'project.read')).toBe(true);
  });

  it('opens nothing while suspended, or in a studio without the full software', () => {
    expect(mayOpen({ ...PAST_ONLY, status: 'SUSPENDED' }, PAST_HOME)).toBe(false);
    expect(can({ ...PAST_ONLY, status: 'SUSPENDED' }, 'past.manage')).toBe(false);
    expect(can({ ...PAST_ONLY, fullSoftware: false }, 'past.manage')).toBe(false);
  });

  it('as staff viewing as them: sees the portal, writes nothing', () => {
    const view = { ...PAST_ONLY, viewOnly: true };
    expect(mayOpen(view, PAST_HOME)).toBe(true);
    expect(can(view, 'past.manage')).toBe(false);
  });
});

describe('who else opens the records portal', () => {
  it('the owner, a director and every accounts member; nobody else', () => {
    for (const m of [OWNER, DIRECTOR, ACCOUNTS]) {
      expect(mayOpen(m, PAST_HOME)).toBe(true);
      expect(can(m, 'past.manage')).toBe(true);
      expect(appsFor(m).some((a) => a.key === 'past')).toBe(true);
    }
    /* Beside the live Projects app (owner, director) it says which one it is; accounts has no live Projects app. */
    expect(appsFor(OWNER).find((a) => a.key === 'past')!.name).toBe('Projects · records');
    expect(appsFor(ACCOUNTS).find((a) => a.key === 'past')!.name).toBe('Projects');
    for (const role of ['PM', 'DESIGNER', 'SALES', 'SUPERVISOR'] as const) {
      const m: MemberRole = { role, status: 'ACTIVE', fullSoftware: true, id: role };
      expect(mayOpen(m, PAST_HOME), role).toBe(false);
      expect(can(m, 'past.manage'), role).toBe(false);
    }
  });

  it('an accounts member without the switch keeps their own screens', () => {
    expect(mayOpen(ACCOUNTS, '/studio/payments')).toBe(true);
    expect(can(ACCOUNTS, 'payment.record')).toBe(true);
    expect(homeFor('ACCOUNTS', true)).toBe(STUDIO_HOME);
  });

  it('is closed on a studio without the full software', () => {
    expect(mayOpen({ ...OWNER, fullSoftware: false }, PAST_HOME)).toBe(false);
  });
});
