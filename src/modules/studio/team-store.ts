import 'server-only';

/**
 * Settings → Team (PHASE-1-PLAN §3): who is on the studio's team, which
 * sites each of them sees, and the owner's controls — invite, resend,
 * suspend, reinstate, sign out of every device, change sites.
 *
 * Every function here starts by checking `team.manage` through
 * `assertCan`, in this module, so a server action cannot forget it and a
 * project manager who calls one directly is refused. Today `team.manage` is
 * the owner's alone (roles.ts).
 *
 * ## One person, one account, one studio
 *
 * An invite finds or creates the `User` by phone. It never turns an existing
 * customer's account into a studio member: that would put a homeowner's
 * briefs, quotes and project on the same login as a studio's office, and the
 * customer would find themselves signed in to a studio. So a number that
 * already has a customer account is refused, with the reason. So is a number
 * already on another studio's team (`StudioMember.userId` is unique).
 *
 * ## The sales team (owner, 22 Oct 2026)
 *
 * docs/studio-os/SALES-ROLES.md. A salesperson whose sales role has "Manage
 * the sales team" (`team.sales`) opens this screen too, sees the salespeople
 * only, invites salespeople (with a sales role and a reporting line) and
 * resends their invites. Suspending, signing out and sites stay the owner's.
 * Roles and reporting lines are written by sales-team-store.ts.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { revokeAllSessions } from '@/modules/auth/session';
import { hashPassword } from '@/modules/auth/password';
import { studioSignInMode, temporaryPassword } from '@/modules/auth/studio-password-rules';
import { send } from '@/modules/messaging/sender';
import { bucketFor, consume } from '@/modules/rate-limit/store';
import { STUDIO_SIGN_IN } from '@/lib/host';
import { isValidEmail, normaliseEmail, requestMagicLink } from '@/modules/auth/magic-link';
import { cleanName, isValidName } from '@/modules/auth/otp-code';
import { FULL_SOFTWARE_ROLES, isDirector } from './roles';
import { DESK_NAMES, isDesk, parseHomePrefs, type Desk } from './home-prefs';
import { assertCan, currentMember, StudioAccessError, type StudioMemberRef } from './access';
import { rolesOf, salesTeamLead, type SalesRoleRow } from './sales-team-store';
import { FREE_SEATS, type StudioMemberStatusName, type StudioRoleName } from './roles';
import {
  checkInvite,
  isStudioRole,
  lastActive,
  languageName,
  pickSites,
  seatsUsed,
  siteLabel,
} from './team-rules';

/** `password`: a one-time password just made, shown to the owner once and never stored in the clear. */
export type TeamResult = { ok: true; message: string; password?: string } | { ok: false; error: string };

const NOT_ALLOWED = 'Only the studio owner can change the team.';
const PRO_ROLES = 'On Pro you can add salespeople. Designers, project managers, supervisors and accounts come with the Max plan.';
const SOLO_SEAT = 'Free is for one person. Ask One Interiors to move your studio to Pro to add your team.';

/** The signed-in member when they may manage the team; null otherwise. */
async function teamLead(): Promise<StudioMemberRef | null> {
  const member = await currentMember();
  try {
    await assertCan(member, 'team.manage');
    return member;
  } catch (error) {
    if (error instanceof StudioAccessError) return null;
    throw error;
  }
}

/**
 * Who may open the screen: the owner (everything: `full`), or a salesperson
 * whose role manages the sales team (the salespeople only).
 */
async function teamAccess(): Promise<{ lead: StudioMemberRef; full: boolean } | null> {
  const full = await teamLead();
  if (full) return { lead: full, full: true };
  const sales = await salesTeamLead();
  return sales ? { lead: sales, full: false } : null;
}

// ── Reading ────────────────────────────────────────────────────

export interface TeamPerson {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  role: StudioRoleName;
  status: StudioMemberStatusName;
  /** Site labels; "Everything" / "Payments on all projects" are the page's words. */
  sites: { id: string; label: string }[];
  lastActive: string | null;
  language: string;
  isYou: boolean;
  /** Sales roles (owner, 22 Oct 2026): a salesperson's sales role, and who they report to (null: the owner). */
  salesRoleId: string | null;
  salesRoleName: string | null;
  reportsToId: string | null;
  /** A designer marked design head (DESIGN-PROCESS-PLAN.md §2.6). */
  designHead: boolean;
  /** An owner who is a director (owner, 24 Nov 2026): projects first, leads and quotations read only. */
  director: boolean;
  /** An accounts member who opens only Past projects (owner, 19 Dec 2026). */
  pastOnly: boolean;
  /** Their home desk (owner, 23 Dec 2026). */
  desk: Desk;
}

export interface TeamView {
  people: TeamPerson[];
  /** The owner's whole screen; false for someone who manages the sales team only (salespeople, invites). */
  full: boolean;
  /** The studio's sales roles, for the Roles tab and every role picker. */
  roles: SalesRoleRow[];
  /** The studio's customer projects, for the site chips. */
  sites: { id: string; label: string }[];
  seatsUsed: number;
  freeSeats: number;
}

const SITE_SELECT = {
  id: true,
  introduction: { select: { brief: { select: { society: true, locality: true, propertyType: true } } } },
} as const;

/** The Team page, or null when the signed-in person may not manage the team. */
export async function teamView(now = new Date()): Promise<TeamView | null> {
  const access = await teamAccess();
  if (!access) return null;
  const { lead, full } = access;

  const [all, projects, roles] = await Promise.all([
    prisma.studioMember.findMany({
      where: { studioId: lead.studioId },
      orderBy: [{ createdAt: 'asc' }],
      select: {
        id: true,
        role: true,
        status: true,
        lastSeenAt: true,
        salesRoleId: true,
        reportsToId: true,
        designHead: true,
        director: true,
        pastOnly: true,
        homePrefs: true,
        salesRole: { select: { name: true } },
        user: { select: { name: true, phone: true, email: true, locale: true } },
        projects: { select: { homeProjectId: true } },
      },
    }),
    full
      ? prisma.homeProject.findMany({
          where: { introduction: { studioId: lead.studioId } },
          orderBy: { startOn: 'desc' },
          select: SITE_SELECT,
        })
      : Promise.resolve([]),
    rolesOf(lead.studioId),
  ]);
  /* Someone managing the sales team sees the salespeople, and themselves. */
  const members = full ? all : all.filter((m) => m.role === 'SALES' || m.id === lead.id);

  const sites = projects.map((p) => ({ id: p.id, label: siteLabel(p.introduction.brief) }));
  const labels = new Map(sites.map((s) => [s.id, s.label]));
  const order: Record<StudioRoleName, number> = { OWNER: 0, PM: 1, SALES: 2, DESIGNER: 3, SUPERVISOR: 4, ACCOUNTS: 5 };

  const people = members
    .map((m) => ({
      id: m.id,
      name: m.user.name || m.user.email || m.user.phone || 'Someone',
      phone: m.user.phone,
      email: m.user.email,
      role: m.role,
      status: m.status,
      sites: m.projects.map((p) => ({ id: p.homeProjectId, label: labels.get(p.homeProjectId) ?? 'A home' })),
      lastActive: lastActive(m.lastSeenAt, now),
      language: languageName(m.user.locale),
      isYou: m.id === lead.id,
      salesRoleId: m.role === 'SALES' ? m.salesRoleId : null,
      salesRoleName: m.role === 'SALES' ? (m.salesRole?.name ?? null) : null,
      reportsToId: m.role === 'SALES' ? m.reportsToId : null,
      designHead: m.role === 'DESIGNER' && m.designHead,
      director: m.role === 'OWNER' && m.director,
      pastOnly: m.role === 'ACCOUNTS' && m.pastOnly,
      desk: parseHomePrefs(m.homePrefs).desk,
    }))
    .sort((a, b) => order[a.role] - order[b.role]);

  return { people, full, roles, sites, seatsUsed: seatsUsed(all), freeSeats: FREE_SEATS };
}

// ── Writing ────────────────────────────────────────────────────

/** A member of the lead's own studio, or null — an id from a form proves nothing. */
async function teammate(lead: StudioMemberRef, memberId: string) {
  return prisma.studioMember.findFirst({
    /* A director (owner, 24 Nov 2026) manages the team but never another owner: no password, suspension or sign-out of them. */
    where: { id: memberId, studioId: lead.studioId, ...(isDirector(lead) ? { NOT: { role: 'OWNER', id: { not: lead.id } } } : {}) },
    select: { id: true, userId: true, role: true, status: true, lastSeenAt: true, director: true, user: { select: { name: true, phone: true, email: true } } },
  });
}

/**
 * Make an owner a director, or a director a full owner again (owner, 24 Nov
 * 2026: Anshu Ashis and Chandraveer Kumar). Only a full owner, never on
 * themselves, and a studio keeps at least one active full owner.
 */
export async function setDirector(memberId: string, on: boolean): Promise<TeamResult> {
  const lead = await teamLead();
  if (!lead || lead.role !== 'OWNER' || isDirector(lead)) return { ok: false, error: 'Only the owner makes someone a director.' };
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  if (m.id === lead.id) return { ok: false, error: 'You cannot change your own access.' };
  if (m.role !== 'OWNER') return { ok: false, error: 'Add them as a director, or make them an owner first.' };
  await prisma.studioMember.update({ where: { id: m.id }, data: { director: on } });
  await audit(lead, 'studio.member.director', m.id, { director: m.director }, { director: on });
  return { ok: true, message: on ? `${m.user.name || 'They'}: projects first, leads and quotations read only.` : `${m.user.name || 'They'} ${m.user.name ? 'is' : 'are'} a full owner again.` };
}

/**
 * A person's home desk (owner, 23 Dec 2026): only a full owner sets it, for
 * an owner, director or accounts member. It changes what their home shows
 * first, never what they may open.
 */
export async function setDesk(memberId: string, desk: unknown): Promise<TeamResult> {
  const lead = await teamLead();
  if (!lead || lead.role !== 'OWNER' || isDirector(lead)) return { ok: false, error: 'Only the owner sets someone’s desk.' };
  if (!isDesk(desk)) return { ok: false, error: 'Pick a desk.' };
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  if (desk === 'money' && m.role !== 'OWNER' && m.role !== 'ACCOUNTS') return { ok: false, error: 'The Money desk is for an owner, a director or accounts.' };
  if (desk === 'execution' && m.role !== 'OWNER' && m.role !== 'PM') return { ok: false, error: 'The Execution desk is for an owner, a director or a project manager.' };
  const row = await prisma.studioMember.findUnique({ where: { id: m.id }, select: { homePrefs: true } });
  const before = parseHomePrefs(row?.homePrefs ?? null);
  const next: Desk = desk;
  await prisma.studioMember.update({ where: { id: m.id }, data: { homePrefs: { ...before, desk: next } as unknown as Prisma.InputJsonValue } });
  await audit(lead, 'studio.member.desk', m.id, { desk: before.desk }, { desk: next });
  return { ok: true, message: `${m.user.name || 'They'}: ${DESK_NAMES[next].toLowerCase()} on their home.` };
}

/** The ids that are this studio's customer projects; refuses the lot if any is not. */
async function ownSites(studioId: string, ids: string[]): Promise<string[] | null> {
  if (ids.length === 0) return [];
  const found = await prisma.homeProject.findMany({
    where: { id: { in: ids }, introduction: { studioId } },
    select: { id: true },
  });
  return found.length === ids.length ? found.map((f) => f.id) : null;
}

function signInLink(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${STUDIO_SIGN_IN}`;
}

async function sendInvite(lead: StudioMemberRef, to: string, name: string, baseUrl: string) {
  const studio = await prisma.studio.findUnique({ where: { id: lead.studioId }, select: { tradeName: true } });
  return send(to, { kind: 'invite', name: name.split(' ')[0] || name, studioName: studio?.tradeName ?? 'Your studio', link: signInLink(baseUrl) });
}

function sentLine(delivered: boolean, via: string): string {
  return delivered
    ? `Invite sent on ${via === 'sms' ? 'SMS' : 'WhatsApp'}.`
    : 'Added, but the invite message could not be sent yet. Tell them to sign in at /studio/sign-in with this number.';
}

/**
 * Add someone. Creates the `User` (role STUDIO) when the number is new, the
 * `StudioMember` as INVITED, and their site rows; then sends the invite.
 * The seat is used only once they sign in.
 */
export async function inviteMember(
  raw: { name?: unknown; phone?: unknown; email?: unknown; role?: unknown; sites?: unknown; salesRoleId?: unknown; reportsToId?: unknown; director?: unknown; pastOnly?: unknown },
  baseUrl: string,
): Promise<TeamResult> {
  const access = await teamAccess();
  if (!access) return { ok: false, error: NOT_ALLOWED };
  const { lead } = access;
  if (lead.solo === true) return { ok: false, error: SOLO_SEAT };

  /* A director joins with their email (owner, 24 Nov 2026): no mobile number needed. */
  if (raw.director === true && typeof raw.email === 'string' && raw.email.trim() !== '') return inviteByEmail(lead, raw, baseUrl, 'director');
  /* The records portal (owner, 19 Dec 2026): an accounts member who opens only Projects (the old projects' invoices), by email. */
  if (raw.pastOnly === true && typeof raw.email === 'string' && raw.email.trim() !== '') return inviteByEmail(lead, raw, baseUrl, 'past');

  const check = checkInvite(raw);
  if (!check.ok) return check;
  const { name, phone, role, sites } = check.invite;
  /* An owner or a director (owner, 24 Nov 2026) is added only by a full owner. */
  const director = role === 'OWNER' && raw.director === true;
  if (role === 'OWNER' && (lead.role !== 'OWNER' || isDirector(lead))) return { ok: false, error: 'Only the owner adds an owner or a director.' };
  if (lead.fullSoftware === false && FULL_SOFTWARE_ROLES.includes(role)) return { ok: false, error: PRO_ROLES };
  /* Sales roles (owner, 22 Oct 2026): managing the sales team adds salespeople only. */
  if (!access.full && role !== 'SALES') return { ok: false, error: 'You can add salespeople. Ask the studio owner to add anyone else.' };

  const siteIds = await ownSites(lead.studioId, sites);
  if (!siteIds) return { ok: false, error: 'One of those sites is not your studio’s.' };

  /* A salesperson is invited with a sales role (required) and who they report to (optional: the owner). Both from this studio. */
  let salesRoleId: string | null = null;
  let reportsToId: string | null = null;
  if (role === 'SALES') {
    const roleId = typeof raw.salesRoleId === 'string' ? raw.salesRoleId : '';
    const salesRole = roleId ? await prisma.studioSalesRole.findFirst({ where: { id: roleId, studioId: lead.studioId }, select: { id: true } }) : null;
    if (!salesRole) return { ok: false, error: 'Pick their sales role.' };
    salesRoleId = salesRole.id;
    const bossId = typeof raw.reportsToId === 'string' ? raw.reportsToId : '';
    if (bossId) {
      const boss = await prisma.studioMember.findFirst({ where: { id: bossId, studioId: lead.studioId, role: 'SALES' }, select: { id: true } });
      if (!boss) return { ok: false, error: 'They can report to a salesperson on your team, or to the owner.' };
      reportsToId = boss.id;
    }
  }

  const existing = await prisma.user.findUnique({
    where: { phone },
    select: { id: true, role: true, deletedAt: true, studioMember: { select: { studioId: true } } },
  });
  if (existing) {
    if (existing.deletedAt) return { ok: false, error: 'That number belonged to an account that was closed. Contact One Interiors to reuse it.' };
    if (existing.role === 'CUSTOMER') {
      return {
        ok: false,
        error:
          'That number already has a One Interiors customer account. One person has one account, so it cannot also join a studio team. Ask them for another number, or contact One Interiors.',
      };
    }
    if (existing.role === 'OPS' || existing.role === 'ADMIN') return { ok: false, error: 'That number belongs to the One Interiors team.' };
    if (existing.studioMember) {
      return {
        ok: false,
        error:
          existing.studioMember.studioId === lead.studioId
            ? 'That number is already on your team.'
            : 'That number is already on another studio’s team. One person can be on one studio’s team.',
      };
    }
  }

  const now = new Date();
  let oneTime: string | null = studioSignInMode() === 'password' ? temporaryPassword() : null;
  try {
    await prisma.$transaction(async (tx) => {
      const userId = existing?.id ?? (await tx.user.create({ data: { phone, name, role: 'STUDIO' }, select: { id: true } })).id;
      /* Password sign-in (owner, 27 Oct 2026): a new person gets a one-time
         password now, unless their login already has a password of its own. */
      if (oneTime) {
        const has = await tx.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
        if (has?.passwordHash) oneTime = null;
        else await tx.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(oneTime), passwordSetAt: now, passwordTemporary: true, failedSignIns: 0, lockedOutAt: null } });
      }
      const member = await tx.studioMember.create({
        data: {
          studioId: lead.studioId,
          userId,
          role,
          status: 'INVITED',
          // Kept in step until the contract migration drops it (PHASE-1-FOUNDATION).
          isOwner: role === 'OWNER',
          director,
          invitedById: lead.id,
          invitedAt: now,
          salesRoleId,
          reportsToId,
        },
        select: { id: true },
      });
      if (siteIds.length) {
        await tx.studioProjectMember.createMany({
          data: siteIds.map((homeProjectId) => ({ homeProjectId, memberId: member.id })),
          skipDuplicates: true,
        });
      }
      await tx.auditLog.create({
        data: {
          actorId: lead.userId,
          action: 'studio.member.invite',
          entityType: 'StudioMember',
          entityId: member.id,
          after: { role, sites: siteIds.length, salesRoleId, reportsToId },
        },
      });
    });
  } catch (error) {
    // Two owners adding the same number at once: the unique phone or member catches it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return { ok: false, error: 'That number was just added. Refresh the page.' };
    }
    throw error;
  }

  if (studioSignInMode() === 'password') {
    return oneTime
      ? { ok: true, password: oneTime, message: `Added. Give ${name.split(' ')[0] || name} this one-time password with their mobile number; they choose their own when they first sign in.` }
      : { ok: true, message: 'Added. They sign in with their mobile number and the password they already have.' };
  }
  const sent = await sendInvite(lead, phone, name, baseUrl);
  return { ok: true, message: sentLine(sent.delivered, sent.via) };
}

/**
 * A director added by email (owner, 24 Nov 2026: "Director should join with
 * email"). Their login is the email: we send them a welcome with a sign-in
 * link (seven days), and afterwards they sign in at studio.oneinteriors.in
 * with Email, which mails a fresh link. Following the link proves the
 * mailbox, so their membership turns ACTIVE then (magic-link.ts). Only a full
 * owner; the same one-person-one-account rules as a mobile number.
 */
/* The same for an accounts member who opens only Projects (owner, 19 Dec 2026; modules/studio-past). */
async function inviteByEmail(lead: StudioMemberRef, raw: { name?: unknown; email?: unknown }, baseUrl: string, kind: 'director' | 'past'): Promise<TeamResult> {
  if (lead.role !== 'OWNER' || isDirector(lead)) return { ok: false, error: kind === 'director' ? 'Only the owner adds an owner or a director.' : 'Only the owner adds someone who opens Projects only.' };
  const name = typeof raw.name === 'string' ? raw.name : '';
  if (!isValidName(name)) return { ok: false, error: 'Add their name.' };
  const email = normaliseEmail(String(raw.email ?? '').slice(0, 200));
  if (!isValidEmail(email)) return { ok: false, error: 'That does not look like an email address.' };
  const clean = cleanName(name);

  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true, deletedAt: true, studioMember: { select: { studioId: true } } } });
  if (existing) {
    if (existing.deletedAt) return { ok: false, error: 'That email belonged to an account that was closed. Contact One Interiors to reuse it.' };
    if (existing.role === 'CUSTOMER') return { ok: false, error: 'That email already has a One Interiors customer account. One person has one account. Ask them for another email, or contact One Interiors.' };
    if (existing.role === 'OPS' || existing.role === 'ADMIN') return { ok: false, error: 'That email belongs to the One Interiors team.' };
    if (existing.studioMember) {
      return { ok: false, error: existing.studioMember.studioId === lead.studioId ? 'That email is already on your team.' : 'That email is already on another studio’s team. One person can be on one studio’s team.' };
    }
  }

  const now = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      const userId = existing?.id ?? (await tx.user.create({ data: { email, name: clean, role: 'STUDIO' }, select: { id: true } })).id;
      const member = await tx.studioMember.create({
        data:
          kind === 'director'
            ? { studioId: lead.studioId, userId, role: 'OWNER', status: 'INVITED', isOwner: true, director: true, invitedById: lead.id, invitedAt: now }
            : { studioId: lead.studioId, userId, role: 'ACCOUNTS', status: 'INVITED', isOwner: false, pastOnly: true, invitedById: lead.id, invitedAt: now },
        select: { id: true },
      });
      const after = kind === 'director' ? { role: 'OWNER', director: true, by: 'email' } : { role: 'ACCOUNTS', pastOnly: true, by: 'email' };
      await tx.auditLog.create({ data: { actorId: lead.userId, action: 'studio.member.invite', entityType: 'StudioMember', entityId: member.id, after } });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { ok: false, error: 'That email was just added. Refresh the page.' };
    throw error;
  }

  const sent = await sendDirectorEmail(lead, email, clean, baseUrl);
  const first = clean.split(' ')[0] || clean;
  const as = kind === 'director' ? 'a director' : 'Projects only';
  return sent
    ? { ok: true, message: `Added as ${as}. ${first} gets an email with a link to sign in; after that they sign in with Email at ${STUDIO_SIGN_IN}.` }
    : { ok: true, message: `Added as ${as}, but the email could not be sent just now. Press Resend on their row, or ask ${first} to sign in with Email at ${STUDIO_SIGN_IN}.` };
}

/** The director's welcome: a seven-day sign-in link to the studio. */
async function sendDirectorEmail(lead: StudioMemberRef, email: string, name: string, baseUrl: string): Promise<boolean> {
  const studio = await prisma.studio.findUnique({ where: { id: lead.studioId }, select: { tradeName: true } });
  const r = await requestMagicLink(email, { baseUrl, next: '/studio/home', purpose: 'team-invite', invite: { contactName: name, studioName: studio?.tradeName ?? 'your studio' } }).catch(() => null);
  return r !== null && r.ok;
}

/**
 * Make someone a one-time password (owner, 27 Oct 2026: password sign-in
 * until WhatsApp codes are live). For a first sign-in, a forgotten password,
 * or a lock after five wrong tries. They are signed out everywhere and
 * choose their own password when they next sign in. The owner sees it once;
 * only its hash is kept. Not for the owner's own login: theirs is changed
 * from the profile menu.
 */
export async function setTemporaryPassword(memberId: string): Promise<TeamResult> {
  const lead = await teamLead();
  if (!lead) return { ok: false, error: NOT_ALLOWED };
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  if (m.id === lead.id) return { ok: false, error: 'Change your own password from your profile menu: Change password.' };
  if (m.status === 'SUSPENDED') return { ok: false, error: 'Reinstate them first.' };
  const plain = temporaryPassword();
  await prisma.user.update({
    where: { id: m.userId },
    data: { passwordHash: await hashPassword(plain), passwordSetAt: new Date(), passwordTemporary: true, failedSignIns: 0, lockedOutAt: null },
  });
  await revokeAllSessions(m.userId);
  await audit(lead, 'studio.member.password_set', m.id, null, { temporary: true });
  const first = (m.user.name ?? '').split(' ')[0] || 'them';
  return { ok: true, password: plain, message: `Give ${first} this one-time password with their mobile number. They choose their own when they sign in; any old password stops working now.` };
}

/** Send the invite again, to someone who has not signed in yet. Three an hour per person. */
export async function resendInvite(memberId: string, baseUrl: string): Promise<TeamResult> {
  const access = await teamAccess();
  if (!access) return { ok: false, error: NOT_ALLOWED };
  const { lead } = access;
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  if (!access.full && m.role !== 'SALES') return { ok: false, error: 'That person is not on your team.' };
  if (m.status !== 'INVITED' || (!m.user.phone && !m.user.email)) return { ok: false, error: 'They have already signed in.' };
  const verdict = await consume(bucketFor('team-invite', m.id), { max: 3, windowMs: 60 * 60_000 });
  if (!verdict.allowed) return { ok: false, error: 'Sent three times this hour already. Try again later.' };
  /* A director added by email (owner, 24 Nov 2026): the welcome email again. */
  if (!m.user.phone && m.user.email) {
    return (await sendDirectorEmail(lead, m.user.email, m.user.name ?? '', baseUrl)) ? { ok: true, message: 'Sent the sign-in email again.' } : { ok: false, error: 'The email could not be sent just now. Try again in a minute.' };
  }
  if (!m.user.phone) return { ok: false, error: 'They have already signed in.' };
  const sent = await sendInvite(lead, m.user.phone, m.user.name ?? '', baseUrl);
  return sent.delivered ? { ok: true, message: sentLine(true, sent.via) } : { ok: false, error: sentLine(false, sent.via) };
}

/**
 * Suspend: they can do nothing (`can()` refuses anyone not ACTIVE), and every
 * session they hold ends now. Not yourself, and never the last active owner
 * — a studio with no owner has nobody who can undo it.
 */
export async function suspendMember(memberId: string): Promise<TeamResult> {
  const lead = await teamLead();
  if (!lead) return { ok: false, error: NOT_ALLOWED };
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  if (m.id === lead.id) return { ok: false, error: 'You cannot suspend yourself.' };
  if (m.status === 'SUSPENDED') return { ok: true, message: 'Already suspended.' };
  if (m.role === 'OWNER' && m.status === 'ACTIVE') {
    const owners = await prisma.studioMember.count({ where: { studioId: lead.studioId, role: 'OWNER', status: 'ACTIVE' } });
    if (owners <= 1) return { ok: false, error: 'A studio needs at least one active owner.' };
  }
  await prisma.studioMember.update({ where: { id: m.id }, data: { status: 'SUSPENDED' } });
  await revokeAllSessions(m.userId);
  await audit(lead, 'studio.member.suspend', m.id, { status: m.status }, { status: 'SUSPENDED' });
  return { ok: true, message: `${m.user.name ?? 'They'} can no longer sign in, and is signed out everywhere.` };
}

/** Undo a suspension. Someone who never signed in goes back to INVITED, not ACTIVE: a seat is a sign-in. */
export async function reinstateMember(memberId: string): Promise<TeamResult> {
  const lead = await teamLead();
  if (!lead) return { ok: false, error: NOT_ALLOWED };
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  if (m.status !== 'SUSPENDED') return { ok: true, message: 'They are not suspended.' };
  const status = m.lastSeenAt ? 'ACTIVE' : 'INVITED';
  await prisma.studioMember.update({ where: { id: m.id }, data: { status } });
  await audit(lead, 'studio.member.reinstate', m.id, { status: 'SUSPENDED' }, { status });
  return { ok: true, message: `${m.user.name ?? 'They'} can sign in again.` };
}

/** End every session they hold — a lost phone, a shared one. They can sign in again with their number. */
export async function signOutEverywhere(memberId: string): Promise<TeamResult> {
  const lead = await teamLead();
  if (!lead) return { ok: false, error: NOT_ALLOWED };
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  await revokeAllSessions(m.userId);
  await audit(lead, 'studio.member.signout', m.id, null, null);
  return { ok: true, message: `${m.user.name ?? 'They'} is signed out of every device.` };
}

/** Which sites a project manager or supervisor sees. Owners and accounts see across the studio and have none. */
export async function setMemberSites(memberId: string, rawSites: unknown): Promise<TeamResult> {
  const lead = await teamLead();
  if (!lead) return { ok: false, error: NOT_ALLOWED };
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  if (!isStudioRole(m.role) || !pickSites(m.role)) return { ok: false, error: 'This role sees every project; there are no sites to pick.' };
  const wanted = Array.isArray(rawSites) ? [...new Set(rawSites.filter((s): s is string => typeof s === 'string'))].slice(0, 200) : [];
  const siteIds = await ownSites(lead.studioId, wanted);
  if (!siteIds) return { ok: false, error: 'One of those sites is not your studio’s.' };
  await prisma.$transaction([
    prisma.studioProjectMember.deleteMany({ where: { memberId: m.id, homeProjectId: { notIn: siteIds } } }),
    prisma.studioProjectMember.createMany({ data: siteIds.map((homeProjectId) => ({ homeProjectId, memberId: m.id })), skipDuplicates: true }),
  ]);
  await audit(lead, 'studio.member.sites', m.id, null, { sites: siteIds.length });
  return { ok: true, message: 'Sites saved.' };
}

/**
 * Marks (or clears) a designer as design head: they see and work every
 * project and every designer's load (DESIGN-PROCESS-PLAN.md §2.6). Owner's
 * whole team screen only; only a designer.
 */
export async function setDesignHead(memberId: string, on: boolean): Promise<TeamResult> {
  const access = await teamAccess();
  if (!access?.full) return { ok: false, error: NOT_ALLOWED };
  const { lead } = access;
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  if (m.role !== 'DESIGNER') return { ok: false, error: 'Only a designer can be the design head.' };
  await prisma.studioMember.update({ where: { id: m.id }, data: { designHead: on } });
  await audit(lead, 'studio.member.design_head', m.id, null, { designHead: on });
  return { ok: true, message: on ? `${m.user.name || 'They'} ${m.user.name ? 'is' : 'are'} the design head now: every project and every designer's load.` : 'Not the design head any more.' };
}

/**
 * Past projects only (owner, 19 Dec 2026; modules/studio-past): an accounts
 * member who opens the Past projects portal and nothing else (surfaces.ts
 * `mayOpen`, roles.ts `can`). Owner's whole team screen only; only accounts.
 */
export async function setPastOnly(memberId: string, on: boolean): Promise<TeamResult> {
  const access = await teamAccess();
  if (!access?.full) return { ok: false, error: NOT_ALLOWED };
  const { lead } = access;
  const m = await teammate(lead, memberId);
  if (!m) return { ok: false, error: 'That person is not on your team.' };
  if (m.role !== 'ACCOUNTS') return { ok: false, error: 'Only an accounts member can be Projects only.' };
  await prisma.studioMember.update({ where: { id: m.id }, data: { pastOnly: on } });
  await audit(lead, 'studio.member.past_only', m.id, null, { pastOnly: on });
  return { ok: true, message: on ? 'Projects only now: they open the old projects and nothing else.' : 'Back to the full accounts screens.' };
}

async function audit(lead: StudioMemberRef, action: string, entityId: string, before: object | null, after: object | null) {
  await prisma.auditLog
    .create({
      data: {
        actorId: lead.userId,
        action,
        entityType: 'StudioMember',
        entityId,
        ...(before ? { before } : {}),
        ...(after ? { after } : {}),
      },
    })
    .catch((error: unknown) => console.error('[team] audit write failed', action, error));
}
