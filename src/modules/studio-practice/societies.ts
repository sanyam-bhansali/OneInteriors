import 'server-only';

/**
 * Societies (owner, 11 Nov 2026; Max plan). Reads and writes for the Leads
 * app's Societies tab. The rules (priority, heat, order) are pure, in
 * `society-rules.ts`; this file only fetches and fences.
 *
 * Who sees what (the plan the owner approved):
 * - Owner, PM and a sales role that sees every lead: every society.
 * - A salesperson with team reach: societies owned by them or their team, and
 *   (a sales head, who can give them out) the ones nobody owns.
 * - Anyone else: the societies owned by them.
 *
 * The owner is whoever has the most of its open leads (owner, 17 Dec 2026;
 * `ownerFromLeads`), worked out when the tab is opened; changing the owner by
 * hand gives them the open leads, so the two always agree.
 *
 * Who changes what: anyone who sees a society adds notes and wings. Its
 * owner, or anyone who may assign leads (owner/admin, sales heads), changes
 * the owner, sets priority or heat by hand, and edits its details. Import
 * needs `lead.import`. A studio not on Max sees none of it.
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { can, hasSalesRole, isDirector, refusalFor } from '@/modules/studio/roles';
import { mayAssignTo } from '@/modules/studio/sales-access';
import { fenceFor, myLeadScope, type LeadScope } from '@/modules/studio/lead-scope';
import { bulkAssign, bulkSplit } from '@/modules/studio-sales/bulk';
import { normalisePhone } from './csv';
import { parseSociety, societyTargets } from './society-match';
import { recordMany } from './events';
import { intakeStageId } from './stages';
import { LIVE } from './demo-lead';
import { EMPTY_MIX, stageMixes, type StageMix } from './society-stages';
import type { SocietyImportPayload } from './society-import';
import { weekStart, type PlanInput } from './society-plan';
import { searchWords, type SocietyFilters } from './society-filters';
import {
  compareSocieties,
  effectiveHeat,
  effectivePriority,
  heatFromStages,
  ownerFromLeads,
  parsePossession,
  priorityFor,
  societyKey,
  type AutoHeat,
  type Heat,
  type Priority,
  wingFromUnit,
} from './society-rules';

export interface SocietyAccess {
  scope: LeadScope;
  /** Change owner, overrides and details on every society they see. */
  mayManage: boolean;
  mayImport: boolean;
  mayAdd: boolean;
  /** Add to every studioSociety where. */
  where: Prisma.StudioSocietyWhereInput;
}

/** The signed-in member's society access, or null (not Max, or no leads). */
/** Staff viewing as someone, or a director (owner, 24 Nov 2026: leads read only): reads societies, changes nothing. */
const societyReadOnly = (a: SocietyAccess): boolean => a.scope.member.viewOnly === true || isDirector(a.scope.member);

export async function mySocietyAccess(): Promise<SocietyAccess | null> {
  const scope = await myLeadScope();
  if (!scope) return null;
  const m = scope.member;
  if (m.fullSoftware !== true) return null;
  const mayManage = can(m, 'lead.assign');
  const where: Prisma.StudioSocietyWhereInput = scope.seesAll
    ? { studioId: scope.studioId }
    : scope.reach === 'team' && scope.team
      ? { studioId: scope.studioId, OR: [{ assignedToId: { in: [...scope.team] } }, ...(mayManage ? [{ assignedToId: null }] : [])] }
      : { studioId: scope.studioId, assignedToId: m.id };
  return { scope, mayManage, mayImport: can(m, 'lead.import'), mayAdd: can(m, 'lead.add'), where };
}

const mayChange = (a: SocietyAccess, s: { assignedToId: string | null }) =>
  !societyReadOnly(a) && (a.mayManage || s.assignedToId === a.scope.member.id);

export interface SocietyRow {
  id: string;
  name: string;
  locality: string | null;
  builder: string | null;
  wings: number;
  possessionOn: Date | null;
  dateMissing: boolean;
  priority: Priority;
  priorityByHand: boolean;
  heat: Heat | null;
  heatByHand: boolean;
  calls: AutoHeat;
  /** Its leads stage by stage, and how many are booked (owner, 25 Dec 2026). */
  mix: StageMix;
  assignedToId: string | null;
  assignedTo: string | null;
  leads: number;
  lastNote: { body: string; at: Date } | null;
  /** Marked done (owner, 17 Nov 2026), or null. */
  done: { at: Date; by: string | null } | null;
}

const nameOf = (u: { name: string | null; email: string | null; phone: string | null } | null | undefined) =>
  u?.name?.trim() || u?.email?.split('@')[0] || u?.phone || 'Someone';

/** Each society's leads stage by stage, in two reads. */
async function mixBySociety(studioId: string, ids: readonly string[]): Promise<Map<string, StageMix>> {
  if (ids.length === 0) return new Map();
  const [rows, pipeline] = await Promise.all([
    prisma.studioClient.groupBy({ by: ['societyId', 'stageId'], where: { studioId, ...LIVE, societyId: { in: [...ids] } }, _count: { _all: true } }),
    prisma.studioStage.findMany({ where: { studioId }, select: { id: true, name: true, kind: true, colour: true, sortOrder: true, isIntake: true } }),
  ]);
  return stageMixes(
    rows.map((r) => ({ societyId: r.societyId, stageId: r.stageId, n: r._count._all })),
    pipeline,
  );
}

/** The studio's own lead source for leads from a society sheet. */
export const SOCIETY_SOURCE = 'Society';

export interface SocietyLeadCheck {
  /** Every lead the studio has (the bin left out), as All leads counts them. */
  total: number;
  /** In one of the studio's societies: the societies' lead counts add up to this. */
  inSocieties: number;
  societies: number;
  /** A society name typed on the lead that matches none of the societies. */
  unmatched: number;
  /** No society at all (uploaded with the area not set, digital leads…). */
  blank: number;
}

/**
 * Do the societies hold every lead? (owner, 25 Dec 2026: "is the total
 * number of leads matching?"). For whoever sees every lead; null otherwise,
 * since a person who sees some societies cannot add up the studio.
 */
export async function societyLeadCheck(access: SocietyAccess): Promise<SocietyLeadCheck | null> {
  if (!access.scope.seesAll) return null;
  const base = { studioId: access.scope.studioId };
  const [total, inSocieties, unmatched, societies] = await Promise.all([
    prisma.studioClient.count({ where: { ...base, ...LIVE } }),
    prisma.studioClient.count({ where: { ...base, ...LIVE, societyId: { not: null } } }),
    prisma.studioClient.count({ where: { ...base, ...LIVE, societyId: null, NOT: [{ society: null }, { society: '' }] } }),
    prisma.studioSociety.count({ where: { studioId: access.scope.studioId } }),
  ]);
  return { total, inSocieties, societies, unmatched, blank: Math.max(0, total - inSocieties - unmatched) };
}

/** Every society this member sees, worked out and sorted (P1 first). */
export async function listSocieties(access: SocietyAccess, filters: SocietyFilters, now = new Date()): Promise<SocietyRow[]> {
  await syncLeadSocieties(access.scope.studioId);
  await syncLeadWings(access.scope.studioId);
  await syncSocietyOwners(access.scope.studioId);
  /* Every word must match the name, the locality or the builder, in any order (24 Dec 2026: "the search bar doesn't
     work properly"; "camelia wakad" found nothing, as the whole text had to sit in one field). */
  const words = searchWords(filters.q);
  const owners = filters.owner.filter((o) => o !== 'none');
  const rows = await prisma.studioSociety.findMany({
    where: {
      AND: [
        access.where,
        ...words.map((w) => ({ OR: [{ name: { contains: w, mode: 'insensitive' as const } }, { locality: { contains: w, mode: 'insensitive' as const } }, { builder: { contains: w, mode: 'insensitive' as const } }] })),
        filters.owner.length ? { OR: [{ assignedToId: { in: owners } }, ...(filters.owner.includes('none') ? [{ assignedToId: null }] : [])] } : {},
        filters.locality.length ? { locality: { in: filters.locality, mode: 'insensitive' } } : {},
        filters.status === 'all' ? {} : filters.status === 'done' ? { doneAt: { not: null } } : { doneAt: null },
      ],
    },
    select: {
      id: true,
      name: true,
      locality: true,
      builder: true,
      assignedToId: true,
      assignedTo: { select: { user: { select: { name: true, email: true, phone: true } } } },
      priorityOverride: true,
      heatOverride: true,
      heatOverrideAt: true,
      doneAt: true,
      doneByName: true,
      wings: { select: { possessionOn: true } },
      notes: { select: { body: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
      _count: { select: { clients: { where: { deletedAt: null } } } },
    },
    take: 2000,
  });
  const mixes = await mixBySociety(access.scope.studioId, rows.map((r) => r.id));
  const out: SocietyRow[] = rows.map((r) => {
    const auto = priorityFor(r.wings, now);
    const p = effectivePriority(auto.priority, r.priorityOverride);
    const mix = mixes.get(r.id) ?? EMPTY_MIX;
    const h = heatFromStages(mix);
    const eh = effectiveHeat(h.heat, r.heatOverride, r.heatOverrideAt, now);
    return {
      id: r.id,
      name: r.name,
      locality: r.locality,
      builder: r.builder,
      wings: r.wings.length,
      possessionOn: auto.possessionOn,
      dateMissing: auto.dateMissing,
      priority: p.priority,
      priorityByHand: p.byHand,
      heat: eh.heat,
      heatByHand: eh.byHand,
      calls: h,
      mix,
      assignedToId: r.assignedToId,
      assignedTo: r.assignedTo ? nameOf(r.assignedTo.user) : null,
      leads: r._count.clients,
      lastNote: r.notes[0] ? { body: r.notes[0].body, at: r.notes[0].createdAt } : null,
      done: r.doneAt ? { at: r.doneAt, by: r.doneByName } : null,
    };
  });
  return out
    .filter((r) => filters.priority.length === 0 || filters.priority.includes(r.priority))
    .filter((r) => filters.heat.length === 0 || filters.heat.includes(r.heat ?? 'NONE'))
    .sort((a, b) => Number(a.done !== null) - Number(b.done !== null) || compareSocieties(a, b, now));
}

/** The people a society can be given to: active members who work leads. */
/**
 * Who the society pickers offer (owner, give out leads, import): people who
 * take leads, and for a sales head whose assigning reaches their team, only
 * their team (sales walkthrough, 19 Nov 2026: the other team was offered and
 * every pick was refused).
 */
export async function societyPeople(access: SocietyAccess): Promise<{ id: string; name: string }[]> {
  const rows = await prisma.studioMember.findMany({
    where: { studioId: access.scope.studioId, status: 'ACTIVE', role: { in: ['OWNER', 'PM', 'SALES'] } },
    select: { id: true, user: { select: { name: true, email: true, phone: true } } },
  });
  return rows
    .filter((r) => mayHandTo(access, r.id))
    .map((r) => ({ id: r.id, name: nameOf(r.user) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether this member may give a society, or its leads, to `memberId` (a team reach: their team only). */
function mayHandTo(access: SocietyAccess, memberId: string): boolean {
  const me = access.scope.member;
  return !hasSalesRole(me) || mayAssignTo(me.sales, memberId);
}

export async function societyLocalities(access: SocietyAccess): Promise<string[]> {
  const rows = await prisma.studioSociety.findMany({ where: { ...access.where, studioId: access.scope.studioId, locality: { not: null } }, select: { locality: true }, distinct: ['locality'] });
  return rows.map((r) => r.locality!).filter(Boolean).sort();
}

/** One society with its wings, notes and the leads this member sees in it. */
export async function getSociety(access: SocietyAccess, id: string, now = new Date()) {
  await syncLeadSocieties(access.scope.studioId);
  await syncLeadWings(access.scope.studioId, id);
  await syncSocietyOwners(access.scope.studioId, id);
  const s = await prisma.studioSociety.findFirst({
    where: { AND: [access.where, { id }] },
    include: {
      assignedTo: { select: { id: true, user: { select: { name: true, email: true, phone: true } } } },
      wings: { orderBy: { name: 'asc' }, include: { _count: { select: { clients: { where: { deletedAt: null } } } } } },
      notes: { orderBy: { createdAt: 'desc' }, take: 200 },
    },
  });
  if (!s) return null;
  const leads = await prisma.studioClient.findMany({
    where: { AND: [access.scope.leads, { studioId: access.scope.studioId, societyId: s.id, deletedAt: null }] },
    select: {
      id: true,
      name: true,
      phone: true,
      wingId: true,
      stage: { select: { name: true, isIntake: true } },
      assignedTo: { select: { user: { select: { name: true, email: true, phone: true } } } },
      events: { where: { kind: 'CONTACTED' }, orderBy: { createdAt: 'desc' }, take: 1, select: { summary: true, createdAt: true } },
    },
    orderBy: { name: 'asc' },
    take: 1000,
  });
  const mixes = await mixBySociety(access.scope.studioId, [s.id]);
  const auto = priorityFor(s.wings, now);
  const p = effectivePriority(auto.priority, s.priorityOverride);
  const h = heatFromStages(mixes.get(s.id) ?? EMPTY_MIX);
  const eh = effectiveHeat(h.heat, s.heatOverride, s.heatOverrideAt, now);
  return {
    id: s.id,
    name: s.name,
    locality: s.locality,
    builder: s.builder,
    sourceSheet: s.sourceSheet,
    sourceImportedAt: s.sourceImportedAt,
    assignedToId: s.assignedToId,
    assignedTo: s.assignedTo ? nameOf(s.assignedTo.user) : null,
    priority: p.priority,
    priorityByHand: p.byHand,
    priorityReason: p.byHand ? s.priorityReason : null,
    autoPriority: auto,
    heat: eh.heat,
    heatByHand: eh.byHand,
    heatReason: eh.byHand ? s.heatReason : null,
    calls: h,
    /* Every lead of the society, even those this member cannot open: the bookings are the society's, not the viewer's. */
    mix: mixes.get(s.id) ?? EMPTY_MIX,
    mayChange: mayChange(access, s),
    /* The weekly plan's fields (owner, 26 Dec 2026). */
    plan: {
      categoryOverride: s.categoryOverride,
      categoryReason: s.categoryReason,
      weeklyCalls: s.weeklyCallsWeek && s.weeklyCallsWeek.getTime() === weekStart(now).getTime() ? s.weeklyCalls : null,
      weekFirst: s.weekFirst,
      actionNote: s.actionNote,
      actionNoteBy: s.actionNoteBy,
      actionNoteAt: s.actionNoteAt,
      holdUntil: s.holdUntil,
      holdReason: s.holdReason,
      valueFrom: s.valueFromLakh,
      valueTo: s.valueToLakh,
      farAway: s.farAway,
    },
    done: s.doneAt ? { at: s.doneAt, by: s.doneByName } : null,
    doneCounts: access.mayManage ? await doneCounts(access.scope.studioId, s.id) : null,
    openLeads: access.mayManage ? await openLeadsHeld(access, s.id) : [],
    wings: s.wings.map((w) => ({ id: w.id, name: w.name, flats: w.flats, possessionOn: w.possessionOn, leads: w._count.clients })),
    notes: s.notes.map((n) => ({ id: n.id, body: n.body, at: n.createdAt, by: n.authorName ?? 'Someone' })),
    leads: leads.map((l) => ({
      id: l.id,
      name: l.name,
      phone: l.phone,
      wingId: l.wingId,
      stage: l.stage.name,
      /* Still in the first column: nobody has touched it. Anywhere else, the stage moved without a call logged here (the old CRM). */
      untouched: l.stage.isIntake,
      owner: l.assignedTo ? nameOf(l.assignedTo.user) : null,
      lastCall: l.events[0] ? { summary: l.events[0].summary, at: l.events[0].createdAt } : null,
    })),
  };
}

export type SocietyDetail = NonNullable<Awaited<ReturnType<typeof getSociety>>>;

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

async function authorName(memberId: string): Promise<string> {
  const row = await prisma.studioMember.findUnique({ where: { id: memberId }, select: { user: { select: { name: true, email: true, phone: true } } } });
  return nameOf(row?.user);
}

/**
 * Link the studio's leads whose typed society matches by key and have no
 * link yet. Returns how many were linked. Runs after a society is created or
 * renamed, and after an import.
 */
export async function linkLeadsByName(studioId: string, society: { id: string; key: string }): Promise<number> {
  const candidates = await prisma.studioClient.findMany({
    where: { studioId, societyId: null, deletedAt: null, society: { not: null } },
    select: { id: true, society: true },
  });
  const ids = candidates.filter((c) => c.society && societyKey(c.society) === society.key).map((c) => c.id);
  if (ids.length === 0) return 0;
  const r = await prisma.studioClient.updateMany({ where: { id: { in: ids }, studioId }, data: { societyId: society.id } });
  return r.count;
}

/**
 * Keep every lead's society link in step with its typed society: a lead
 * typed with a society on the list is linked to it; one whose typed society
 * changed to another on the list moves (and loses its wing); one typed with
 * no society on the list, or none at all, is unlinked. Run when the
 * Societies list is opened, so a lead edited anywhere (the board, the lead
 * page, an import, a merge) is counted right without each of those paths
 * having to know about societies.
 */
export async function syncLeadSocieties(studioId: string): Promise<number> {
  const societies = await prisma.studioSociety.findMany({ where: { studioId }, select: { id: true, name: true, aliases: true } });
  if (societies.length === 0) return 0;
  const leads = await prisma.studioClient.findMany({
    where: { studioId, deletedAt: null, OR: [{ society: { not: null } }, { societyId: { not: null } }] },
    select: { id: true, society: true, societyId: true },
  });
  /* Each distinct spelling is matched once (typos included; society-match.ts). */
  const target = societyTargets([...new Set(leads.map((l) => l.society).filter((s): s is string => !!s))], societies);
  const moves = new Map<string, string[]>();
  for (const l of leads) {
    const want = l.society ? (target.get(l.society) ?? null) : null;
    if (want === l.societyId) continue;
    const k = want ?? '';
    moves.set(k, [...(moves.get(k) ?? []), l.id]);
  }
  let n = 0;
  for (const [target, ids] of moves) {
    for (let i = 0; i < ids.length; i += 1000) {
      const r = await prisma.studioClient.updateMany({ where: { studioId, id: { in: ids.slice(i, i + 1000) } }, data: { societyId: target || null, wingId: null } });
      n += r.count;
    }
  }
  return n;
}

/**
 * Give each lead in a society, but in none of its wings, the wing its unit names (owner, 25 Dec 2026: "auto-assign
 * wings to new leads from their unit"; `wingFromUnit`). Run with `syncLeadSocieties`, when the tab or a society is
 * opened, for the same reason: leads arrive from the form, Meta, sheets and imports, and none of them has to know
 * about wings. A wing set by hand is never changed, and a unit that names no wing, or two, leaves the lead as it is.
 */
export async function syncLeadWings(studioId: string, onlyId?: string): Promise<number> {
  const leads = await prisma.studioClient.findMany({
    where: { studioId, deletedAt: null, wingId: null, societyId: onlyId ?? { not: null } },
    select: { id: true, societyId: true, fields: true },
  });
  const withUnit = leads.filter((l) => typeof (l.fields as Record<string, unknown> | null)?.unit === 'string');
  if (withUnit.length === 0) return 0;
  const wings = await prisma.studioSocietyWing.findMany({
    where: { societyId: { in: [...new Set(withUnit.map((l) => l.societyId!))] } },
    select: { id: true, name: true, societyId: true },
  });
  const bySociety = new Map<string, { id: string; name: string }[]>();
  for (const w of wings) bySociety.set(w.societyId, [...(bySociety.get(w.societyId) ?? []), w]);
  const moves = new Map<string, string[]>();
  for (const l of withUnit) {
    const wingId = wingFromUnit((l.fields as Record<string, unknown>).unit as string, bySociety.get(l.societyId!) ?? []);
    if (wingId) moves.set(wingId, [...(moves.get(wingId) ?? []), l.id]);
  }
  let n = 0;
  for (const [wingId, ids] of moves) {
    for (let i = 0; i < ids.length; i += 1000) {
      const r = await prisma.studioClient.updateMany({ where: { studioId, id: { in: ids.slice(i, i + 1000) }, wingId: null }, data: { wingId } });
      n += r.count;
    }
  }
  return n;
}

/** The leads that decide, and follow, a society's owner: in an open column, not deleted, not the sample. */
const OPEN_LEADS: Prisma.StudioClientWhereInput = { ...LIVE, stage: { kind: 'OPEN' } };

/**
 * Bring every owner in step with the leads (`ownerFromLeads`). Run when the
 * tab or a society is opened, like `syncLeadSocieties` and for the same
 * reason: a lead changes hands in many places (claim, assign, split, import),
 * and none of them has to know about societies. Done societies keep the
 * owner they had: most of their leads are back in the pool.
 */
export async function syncSocietyOwners(studioId: string, onlyId?: string): Promise<number> {
  const societies = await prisma.studioSociety.findMany({
    where: { studioId, ...(onlyId ? { id: onlyId } : {}), doneAt: null },
    select: { id: true, assignedToId: true },
  });
  if (societies.length === 0) return 0;
  const groups = await prisma.studioClient.groupBy({
    by: ['societyId', 'assignedToId'],
    where: { studioId, ...OPEN_LEADS, societyId: onlyId ?? { not: null }, assignedTo: { status: 'ACTIVE', role: { in: ['OWNER', 'PM', 'SALES'] } } },
    _count: { _all: true },
  });
  const held = new Map<string, { memberId: string; leads: number }[]>();
  for (const g of groups) {
    if (!g.societyId || !g.assignedToId) continue;
    held.set(g.societyId, [...(held.get(g.societyId) ?? []), { memberId: g.assignedToId, leads: g._count._all }]);
  }
  const moves = new Map<string, string[]>();
  for (const s of societies) {
    const want = ownerFromLeads(s.assignedToId, held.get(s.id) ?? []);
    if (want && want !== s.assignedToId) moves.set(want, [...(moves.get(want) ?? []), s.id]);
  }
  let n = 0;
  for (const [memberId, ids] of moves) n += (await prisma.studioSociety.updateMany({ where: { studioId, id: { in: ids } }, data: { assignedToId: memberId } })).count;
  return n;
}

/** The open leads of a society this member may give out: changing its owner moves these. */
const ownerMovesWhere = (access: SocietyAccess, societyId: string): Prisma.StudioClientWhereInput => ({
  AND: [fenceFor(access.scope, 'lead.assign'), fenceFor(access.scope, 'lead.bulk'), { studioId: access.scope.studioId, societyId, ...OPEN_LEADS }],
});

/** Those leads, by who has them now (null: the pool), for the question asked before they move. */
async function openLeadsHeld(access: SocietyAccess, societyId: string): Promise<{ memberId: string | null; leads: number }[]> {
  const groups = await prisma.studioClient.groupBy({ by: ['assignedToId'], where: ownerMovesWhere(access, societyId), _count: { _all: true } });
  return groups.map((g) => ({ memberId: g.assignedToId, leads: g._count._all }));
}

export async function createSociety(
  access: SocietyAccess,
  input: { name: unknown; locality?: unknown; builder?: unknown; wings?: unknown; possession?: Date | null },
): Promise<Result<{ id: string; linked: number }>> {
  if (societyReadOnly(access) || !access.mayAdd) return { ok: false, error: refusalFor(access.scope, 'You can’t add societies.') };
  const name = clean(input.name, 120);
  if (!name) return { ok: false, error: 'Give the society a name.' };
  const key = societyKey(name);
  if (!key) return { ok: false, error: 'Give the society a name with letters or numbers in it.' };
  const studioId = access.scope.studioId;
  const exists = await prisma.studioSociety.findUnique({ where: { studioId_key: { studioId, key } }, select: { id: true } });
  if (exists) return { ok: false, error: 'That society is already on the list.' };
  const wingNames = [...new Set(clean(input.wings, 400).split(/[,;\n]/).map((w) => w.trim()).filter(Boolean))].slice(0, 60);
  const s = await prisma.studioSociety.create({
    data: {
      studioId,
      name,
      key,
      locality: clean(input.locality, 80) || null,
      builder: clean(input.builder, 80) || null,
      /* A salesperson who adds one owns it; an admin gives it out after. */
      assignedToId: access.scope.member.id,
      wings: { create: (wingNames.length ? wingNames : ['Main']).map((w) => ({ name: w.slice(0, 40), possessionOn: input.possession ?? null })) },
    },
    select: { id: true, key: true },
  });
  const linked = await linkLeadsByName(studioId, s);
  return { ok: true, id: s.id, linked };
}

const NOT_YOURS = 'That society isn’t on your list.';

async function loadForChange(access: SocietyAccess, id: string) {
  return prisma.studioSociety.findFirst({ where: { AND: [access.where, { id, studioId: access.scope.studioId }] }, select: { id: true, key: true, assignedToId: true } });
}

export async function updateSociety(
  access: SocietyAccess,
  id: string,
  input: { name?: unknown; locality?: unknown; builder?: unknown },
): Promise<Result<{ linked: number }>> {
  const found = await loadForChange(access, id);
  if (!found) return { ok: false, error: NOT_YOURS };
  if (!mayChange(access, found)) return { ok: false, error: refusalFor(access.scope, 'Only the society’s owner or an admin can change this.') };
  const name = clean(input.name, 120);
  if (!name) return { ok: false, error: 'Give the society a name.' };
  const key = societyKey(name);
  const clash = await prisma.studioSociety.findFirst({ where: { studioId: access.scope.studioId, key, NOT: { id } }, select: { id: true } });
  if (clash) return { ok: false, error: 'Another society already has that name.' };
  /* The old name stays a spelling of it, so leads typed the old way still link (renaming "Vtp Seirra" to "VTP Sierra"). */
  const before = await prisma.studioSociety.findFirst({ where: { id, studioId: access.scope.studioId }, select: { name: true, aliases: true } });
  const oldKey = before ? parseSociety(before.name).key : '';
  const aliases = [...new Set([...(before?.aliases ?? []), ...(oldKey && oldKey !== parseSociety(name).key ? [oldKey] : [])])];
  await prisma.studioSociety.updateMany({
    where: { id, studioId: access.scope.studioId },
    data: { name, key, aliases, locality: clean(input.locality, 80) || null, builder: clean(input.builder, 80) || null },
  });
  const linked = key !== found.key ? await linkLeadsByName(access.scope.studioId, { id, key }) : 0;
  return { ok: true, linked };
}

/**
 * Change the owner, and give them the society's open leads (owner, 17 Dec
 * 2026: "if owner is changed the leads should go to him or her"), whoever had
 * them, the pool's included. Nobody: they go back to the pool. Converted, Lost
 * and Junk leads stay with whoever worked them. Through the Leads app's own
 * bulk assign, so the same rights apply, each lead's history says so and the
 * person is told. Leads first: if they cannot move, the owner does not change.
 */
export async function setSocietyOwner(access: SocietyAccess, id: string, memberId: string | null): Promise<Result<{ message: string }>> {
  const found = await loadForChange(access, id);
  if (!found) return { ok: false, error: NOT_YOURS };
  if (societyReadOnly(access) || !access.mayManage) return { ok: false, error: refusalFor(access.scope, 'Only an admin or a sales head can change who owns a society.') };
  if (memberId) {
    const ok = await prisma.studioMember.findFirst({ where: { id: memberId, studioId: access.scope.studioId, status: 'ACTIVE' }, select: { id: true } });
    if (!ok || !mayHandTo(access, memberId)) return { ok: false, error: 'Pick someone in your team.' };
  }
  const studioId = access.scope.studioId;
  const rows = await prisma.studioClient.findMany({
    where: { AND: [ownerMovesWhere(access, id), memberId ? { OR: [{ assignedToId: null }, { assignedToId: { not: memberId } }] } : { assignedToId: { not: null } }] },
    select: { id: true },
    take: 30000,
  });
  if (rows.length > 0) {
    const r = await bulkAssign({ ids: rows.map((x) => x.id) }, memberId);
    if (!r.ok) return r;
  }
  await prisma.studioSociety.updateMany({ where: { id, studioId }, data: { assignedToId: memberId } });
  const n = `${rows.length.toLocaleString('en-IN')} open lead${rows.length === 1 ? '' : 's'}`;
  const moved = rows.length === 0 ? 'No open leads to move.' : memberId ? `${n} moved too.` : `${n} back in the pool.`;
  /* Leads outside this head's team do not move; when they are the most, the owner follows them. */
  await syncSocietyOwners(studioId, id);
  const after = await prisma.studioSociety.findFirst({ where: { id, studioId }, select: { assignedToId: true } });
  if (after?.assignedToId !== memberId) return { ok: true, message: `${moved} Most of this society’s leads are with someone outside your team, so the owner stays with them.` };
  return { ok: true, message: `Owner changed. ${moved}` };
}

export async function setSocietyPriority(access: SocietyAccess, id: string, priority: Priority | null, reason: unknown): Promise<Result> {
  const found = await loadForChange(access, id);
  if (!found) return { ok: false, error: NOT_YOURS };
  if (!mayChange(access, found)) return { ok: false, error: refusalFor(access.scope, 'Only the society’s owner or an admin can set this.') };
  const why = clean(reason, 200);
  if (priority && !why) return { ok: false, error: 'Say in a line why, so the team knows.' };
  await prisma.studioSociety.updateMany({ where: { id, studioId: access.scope.studioId }, data: { priorityOverride: priority, priorityReason: priority ? why : null } });
  return { ok: true };
}

export async function setSocietyHeat(access: SocietyAccess, id: string, heat: Heat | null, reason: unknown): Promise<Result> {
  const found = await loadForChange(access, id);
  if (!found) return { ok: false, error: NOT_YOURS };
  if (!mayChange(access, found)) return { ok: false, error: refusalFor(access.scope, 'Only the society’s owner or an admin can set this.') };
  const why = clean(reason, 200);
  if (heat && !why) return { ok: false, error: 'Say in a line why, so the team knows.' };
  await prisma.studioSociety.updateMany({
    where: { id, studioId: access.scope.studioId },
    data: { heatOverride: heat, heatReason: heat ? why : null, heatOverrideAt: heat ? new Date() : null },
  });
  return { ok: true };
}

/** The weekly plan's fields on a society (owner, 26 Dec 2026; society-plan.ts `readPlanInput`). The owner or a head. */
export async function setSocietyPlan(access: SocietyAccess, id: string, input: PlanInput): Promise<Result> {
  const found = await loadForChange(access, id);
  if (!found) return { ok: false, error: NOT_YOURS };
  if (!mayChange(access, found)) return { ok: false, error: refusalFor(access.scope, 'Only the society’s owner or a sales head can change its plan.') };
  const before = await prisma.studioSociety.findFirst({ where: { id, studioId: access.scope.studioId }, select: { actionNote: true } });
  const actionChanged = (before?.actionNote ?? null) !== input.action;
  await prisma.studioSociety.updateMany({
    where: { id, studioId: access.scope.studioId },
    data: {
      actionNote: input.action,
      ...(actionChanged ? { actionNoteBy: input.action ? await authorName(access.scope.member.id) : null, actionNoteAt: input.action ? new Date() : null } : {}),
      holdUntil: input.holdUntil,
      holdReason: input.holdReason,
      valueFromLakh: input.valueFrom,
      valueToLakh: input.valueTo,
      farAway: input.farAway,
      categoryOverride: input.category,
      categoryReason: input.categoryReason,
      weeklyCalls: input.weeklyCalls,
      weeklyCallsWeek: input.weeklyCalls === null ? null : weekStart(new Date()),
      weekFirst: input.weekFirst,
    },
  });
  return { ok: true };
}

/** A person's calls a day in the weekly plan (owner, 26 Dec 2026). Admins and sales heads, for people they may give leads to. */
export async function setCallsPerDay(access: SocietyAccess, memberId: string, perDay: number | null): Promise<Result> {
  if (societyReadOnly(access) || !access.mayManage) return { ok: false, error: refusalFor(access.scope, 'Only an admin or a sales head can change someone’s calls a day.') };
  if (typeof memberId !== 'string' || !memberId || !mayHandTo(access, memberId)) return { ok: false, error: 'Pick someone in your team.' };
  const r = await prisma.studioMember.updateMany({ where: { id: memberId, studioId: access.scope.studioId }, data: { callsPerDay: perDay } });
  return r.count ? { ok: true } : { ok: false, error: 'Pick someone in your team.' };
}

export async function addSocietyNote(access: SocietyAccess, id: string, body: unknown): Promise<Result> {
  if (societyReadOnly(access)) return { ok: false, error: refusalFor(access.scope, 'You are viewing as someone else.') };
  const found = await loadForChange(access, id);
  if (!found) return { ok: false, error: NOT_YOURS };
  const text = clean(body, 4000);
  if (!text) return { ok: false, error: 'Write the note first.' };
  const me = access.scope.member.id;
  await prisma.studioSocietyNote.create({ data: { societyId: id, authorId: me, authorName: await authorName(me), body: text } });
  await prisma.studioSociety.updateMany({ where: { id, studioId: access.scope.studioId }, data: { updatedAt: new Date() } });
  return { ok: true };
}

/** Add a wing, or change one (name, flats, possession). */
export async function saveWing(
  access: SocietyAccess,
  societyId: string,
  input: { wingId?: string | null; name: unknown; flats?: unknown; possession: Date | null },
): Promise<Result> {
  if (societyReadOnly(access)) return { ok: false, error: refusalFor(access.scope, 'You are viewing as someone else.') };
  const found = await loadForChange(access, societyId);
  if (!found) return { ok: false, error: NOT_YOURS };
  const name = clean(input.name, 40);
  if (!name) return { ok: false, error: 'Name the wing, e.g. A or Tower 3.' };
  const flatsN = Number(input.flats);
  const flats = Number.isInteger(flatsN) && flatsN > 0 && flatsN < 5000 ? flatsN : null;
  const clash = await prisma.studioSocietyWing.findFirst({ where: { societyId, name, ...(input.wingId ? { NOT: { id: input.wingId } } : {}) }, select: { id: true } });
  if (clash) return { ok: false, error: 'This society already has a wing with that name.' };
  if (input.wingId) {
    const r = await prisma.studioSocietyWing.updateMany({ where: { id: input.wingId, societyId }, data: { name, flats, possessionOn: input.possession } });
    if (r.count === 0) return { ok: false, error: 'That wing isn’t in this society.' };
  } else {
    await prisma.studioSocietyWing.create({ data: { societyId, name, flats, possessionOn: input.possession } });
  }
  /* A changed possession date puts a hand-set priority back to automatic (the plan). */
  await prisma.studioSociety.updateMany({ where: { id: societyId, studioId: access.scope.studioId }, data: { priorityOverride: null, priorityReason: null } });
  return { ok: true };
}

/**
 * One possession month for every wing (owner, 17 Nov 2026: "there is no
 * option to change possession date"). Each wing can still differ by editing
 * it in the Wings table. Like a wing's date, it puts a hand-set priority back
 * to automatic.
 */
export async function setSocietyPossession(access: SocietyAccess, societyId: string, possession: Date | null): Promise<Result> {
  if (societyReadOnly(access)) return { ok: false, error: refusalFor(access.scope, 'You are viewing as someone else.') };
  const found = await loadForChange(access, societyId);
  if (!found) return { ok: false, error: NOT_YOURS };
  const wings = await prisma.studioSocietyWing.count({ where: { societyId } });
  if (wings === 0) await prisma.studioSocietyWing.create({ data: { societyId, name: 'Main', possessionOn: possession } });
  else await prisma.studioSocietyWing.updateMany({ where: { societyId }, data: { possessionOn: possession } });
  await prisma.studioSociety.updateMany({ where: { id: societyId, studioId: access.scope.studioId }, data: { priorityOverride: null, priorityReason: null } });
  return { ok: true };
}

/** Put a lead (one this member may edit) in a wing of this society, or no wing. */
export async function setLeadWing(access: SocietyAccess, societyId: string, clientId: string, wingId: string | null): Promise<Result> {
  if (societyReadOnly(access) || !can(access.scope.member, 'lead.edit', { assigned: true })) return { ok: false, error: refusalFor(access.scope, 'You can’t change this lead.') };
  const found = await loadForChange(access, societyId);
  if (!found) return { ok: false, error: NOT_YOURS };
  if (wingId) {
    const w = await prisma.studioSocietyWing.findFirst({ where: { id: wingId, societyId }, select: { id: true } });
    if (!w) return { ok: false, error: 'That wing isn’t in this society.' };
  }
  const r = await prisma.studioClient.updateMany({
    where: { AND: [access.scope.leads, { id: clientId, studioId: access.scope.studioId, societyId, deletedAt: null }] },
    data: { wingId },
  });
  return r.count ? { ok: true } : { ok: false, error: 'That lead isn’t yours to change.' };
}

/** The society names this studio has, for the lead form's suggestions. */
export async function societyNames(studioId: string): Promise<string[]> {
  const rows = await prisma.studioSociety.findMany({ where: { studioId }, select: { name: true }, orderBy: { name: 'asc' }, take: 2000 });
  return rows.map((r) => r.name);
}

/**
 * A lead's society link from its typed society: the studio's society with
 * the same key, or none. Used when a lead is added or its society edited.
 */
export async function societyIdFor(studioId: string, typed: string | null | undefined): Promise<string | null> {
  const key = typed ? societyKey(typed) : '';
  if (!key) return null;
  const s = await prisma.studioSociety.findUnique({ where: { studioId_key: { studioId, key } }, select: { id: true } });
  return s?.id ?? null;
}

export type SocietyAssignMode = 'one' | 'split' | 'first';

/**
 * Give a society's leads out (owner, 11 Nov 2026), three ways:
 * - `one`: every lead to one person;
 * - `split`: dealt out equally between two or more people;
 * - `first`: the first N (100, 200, 300, or any number) to one person.
 * `only` = 'unassigned' takes only leads nobody has yet; 'all' takes every
 * lead in the society. The society's owner then follows its leads
 * (`syncSocietyOwners`). The order is wing, then the order they came in (the
 * sheet's order), so "the first 100" is the top of the sheet. Goes through
 * the Leads app's own bulk assign and split, so the same rights apply, each
 * lead's history says who gave it, and the person is told.
 */
export async function assignSocietyLeads(
  access: SocietyAccess,
  societyId: string,
  input: { mode: SocietyAssignMode; memberIds: string[]; count?: number | null; only: 'unassigned' | 'all' },
): Promise<Result<{ message: string }>> {
  if (societyReadOnly(access) || !access.mayManage) return { ok: false, error: refusalFor(access.scope, 'Only an admin or a sales head can give leads out.') };
  const found = await loadForChange(access, societyId);
  if (!found) return { ok: false, error: NOT_YOURS };
  const people = [...new Set(input.memberIds.filter((m) => typeof m === 'string' && m))];
  if (input.mode === 'split' ? people.length < 2 : people.length !== 1) {
    return { ok: false, error: input.mode === 'split' ? 'Pick at least two people to split between.' : 'Pick who gets them.' };
  }
  const count = input.mode === 'first' ? Math.floor(Number(input.count)) : null;
  if (input.mode === 'first' && !(count && count > 0 && count <= 30000)) return { ok: false, error: 'How many? Pick 100, 200, 300 or type a number.' };
  const rows = await prisma.studioClient.findMany({
    where: {
      AND: [access.scope.leads, { studioId: access.scope.studioId, societyId, deletedAt: null }, input.only === 'unassigned' ? { assignedToId: null } : {}],
    },
    select: { id: true, wing: { select: { name: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 30000,
  });
  const ordered = rows
    .map((r, i) => ({ id: r.id, wing: r.wing?.name ?? '￿', i }))
    .sort((a, b) => a.wing.localeCompare(b.wing, 'en', { numeric: true }) || a.i - b.i)
    .map((r) => r.id);
  const ids = count ? ordered.slice(0, count) : ordered;
  if (ids.length === 0) return { ok: false, error: input.only === 'unassigned' ? 'Every lead in this society already has someone.' : 'This society has no leads you can give out.' };
  const r = input.mode === 'split' ? await bulkSplit({ ids }, people) : await bulkAssign({ ids }, people[0]!);
  if (!r.ok) return r;
  if (input.mode === 'one' && input.only === 'all') {
    await prisma.studioSociety.updateMany({ where: { id: societyId, studioId: access.scope.studioId }, data: { assignedToId: people[0]! } });
  }
  await syncSocietyOwners(access.scope.studioId, societyId);
  return { ok: true, message: r.message };
}

/**
 * The leads marking a society done sends back to the pool: given to someone,
 * in an open New or Calling column. The `where` form of
 * `returnsToPoolWhenDone` (society-rules.ts); the two are tested together.
 */
export const BACK_TO_POOL_STAGE: Prisma.StudioStageWhereInput = { kind: 'OPEN', OR: [{ isIntake: true }, { isCallStep: true }] };

function doneLeadsWhere(studioId: string, societyId: string): Prisma.StudioClientWhereInput {
  return { studioId, societyId, deletedAt: null, assignedToId: { not: null }, stage: BACK_TO_POOL_STAGE };
}

/** How many leads a done would send back, and how many stay with their salesperson. */
export async function doneCounts(studioId: string, societyId: string): Promise<{ back: number; stay: number }> {
  const [back, assigned] = await Promise.all([
    prisma.studioClient.count({ where: { ...doneLeadsWhere(studioId, societyId), ...LIVE } }),
    prisma.studioClient.count({ where: { studioId, societyId, assignedToId: { not: null }, ...LIVE } }),
  ]);
  return { back, stay: assigned - back };
}

/**
 * Mark a society done (owner, 17 Nov 2026): possession was long ago. Its New
 * and Calling 1–4 leads go back to the pool, whoever had them; Effective Lead
 * and later stay with their salesperson. Goes through the Leads app's own bulk
 * "back to the pool", so each lead's history says so. A note on the society
 * records it. Admins and sales heads only, as giving leads out is.
 */
export async function markSocietyDone(access: SocietyAccess, id: string): Promise<Result<{ message: string }>> {
  if (societyReadOnly(access) || !access.mayManage) return { ok: false, error: refusalFor(access.scope, 'Only an admin or a sales head can mark a society done.') };
  const found = await loadForChange(access, id);
  if (!found) return { ok: false, error: NOT_YOURS };
  const studioId = access.scope.studioId;
  const rows = await prisma.studioClient.findMany({ where: doneLeadsWhere(studioId, id), select: { id: true }, take: 30000 });
  let back = 0;
  if (rows.length > 0) {
    const r = await bulkAssign({ ids: rows.map((x) => x.id) }, null);
    if (!r.ok) return r;
    back = await prisma.studioClient.count({ where: { studioId, id: { in: rows.map((x) => x.id) }, assignedToId: null, ...LIVE } });
  }
  const me = access.scope.member.id;
  const by = await authorName(me);
  await prisma.studioSociety.updateMany({ where: { id, studioId }, data: { doneAt: new Date(), doneByName: by } });
  const what = back === 0 ? 'No New or Calling leads to send back.' : `${back.toLocaleString('en-IN')} New and Calling lead${back === 1 ? '' : 's'} back in the pool.`;
  await prisma.studioSocietyNote.create({ data: { societyId: id, authorId: me, authorName: by, body: `Marked done: possession is long over. ${what} Effective Lead and later stay with their salesperson.` } });
  return { ok: true, message: `Marked done. ${what}` };
}

/** Undo a done. Leads already sent back stay in the pool. */
export async function markSocietyNotDone(access: SocietyAccess, id: string): Promise<Result> {
  if (societyReadOnly(access) || !access.mayManage) return { ok: false, error: refusalFor(access.scope, 'Only an admin or a sales head can change this.') };
  const found = await loadForChange(access, id);
  if (!found) return { ok: false, error: NOT_YOURS };
  const me = access.scope.member.id;
  await prisma.studioSociety.updateMany({ where: { id, studioId: access.scope.studioId }, data: { doneAt: null, doneByName: null } });
  await prisma.studioSocietyNote.create({ data: { societyId: id, authorId: me, authorName: await authorName(me), body: 'Back on the list (no longer done). Leads sent to the pool stay there.' } });
  return { ok: true };
}

export interface SocietyImportResult {
  societiesNew: number;
  societiesSeen: number;
  wings: number;
  leadsNew: number;
  leadsLinked: number;
  /** Phones already on a lead someone else works, or deleted: left as they are. */
  leadsLeft: number;
  /** What happened to the new leads' owner, in a sentence; null when nothing to say. */
  assigned: string | null;
}

/**
 * Write an agreed society sheet (society-import.ts `planSocietyImport`):
 * societies and wings are created or updated (a possession month in the
 * sheet replaces the wing's; a blank leaves it), owners become leads given
 * to the society's owner, and a phone that is already a lead this person
 * works is linked to the society and wing instead of added twice.
 */
export async function importSocietySheet(access: SocietyAccess, payload: SocietyImportPayload): Promise<Result<SocietyImportResult>> {
  const me = access.scope.member;
  if (societyReadOnly(access) || !access.mayImport) return { ok: false, error: refusalFor(access.scope, 'Your role does not include importing leads.') };
  const studioId = access.scope.studioId;
  const groups = Array.isArray(payload?.societies) ? payload.societies.slice(0, 200) : [];
  const owners = groups.reduce((n, g) => n + (Array.isArray(g.owners) ? g.owners.length : 0), 0);
  if (groups.length === 0) return { ok: false, error: 'Nothing to import.' };
  if (owners > 5000) return { ok: false, error: 'That is more than five thousand owners. Split the sheet.' };
  let ownerId: string | null = me.id;
  if (payload.ownerId && payload.ownerId !== me.id) {
    if (!access.mayManage) return { ok: false, error: 'Only an admin or a sales head can give societies to someone else.' };
    const ok = await prisma.studioMember.findFirst({ where: { id: payload.ownerId, studioId, status: 'ACTIVE' }, select: { id: true } });
    if (!ok) return { ok: false, error: 'Pick someone in your team.' };
    ownerId = ok.id;
  }
  /* Who gets the new leads (owner, 11 Nov 2026): someone who gives leads out
     picks a salesperson or nobody yet; anyone else's import is their own. */
  const leadsTo = access.mayManage ? (payload.leadsTo === undefined ? ownerId : payload.leadsTo || null) : me.id;
  const newIds: string[] = [];
  const stageId = await intakeStageId();
  if (!stageId) return { ok: false, error: 'Your pipeline has no intake column. Settings → Pipeline.' };
  const sheet = clean(payload.sheet, 120) || 'a society sheet';
  const now = new Date();
  const out: SocietyImportResult = { societiesNew: 0, societiesSeen: 0, wings: 0, leadsNew: 0, leadsLinked: 0, leadsLeft: 0, assigned: null };
  const by = { id: me.id, name: await authorName(me.id) };
  /* A lead from a society sheet has the studio's "Society" source (owner, 25 Dec 2026), made once if the studio has none. */
  const societySource = await prisma.studioLeadSource.upsert({ where: { studioId_name: { studioId, name: SOCIETY_SOURCE } }, update: {}, create: { studioId, name: SOCIETY_SOURCE }, select: { id: true } });

  try {
    for (const g of groups) {
      const name = clean(g.name, 120);
      const key = societyKey(name);
      if (!key) continue;
      let society = await prisma.studioSociety.findUnique({ where: { studioId_key: { studioId, key } }, select: { id: true, name: true, assignedToId: true } });
      if (society) {
        out.societiesSeen++;
        await prisma.studioSociety.updateMany({ where: { id: society.id, studioId }, data: { sourceSheet: sheet, sourceImportedAt: now } });
      } else {
        society = await prisma.studioSociety.create({
          data: { studioId, name, key, locality: clean(g.locality, 80) || null, assignedToId: ownerId, sourceSheet: sheet, sourceImportedAt: now },
          select: { id: true, name: true, assignedToId: true },
        });
        out.societiesNew++;
      }
      const wingIds = new Map<string, string>();
      for (const w of (Array.isArray(g.wings) ? g.wings : []).slice(0, 100)) {
        const wn = clean(w.name, 40) || 'Main';
        const pos = w.possession ? parsePossession(w.possession) : null;
        const row = await prisma.studioSocietyWing.upsert({
          where: { societyId_name: { societyId: society.id, name: wn } },
          create: { societyId: society.id, name: wn, possessionOn: pos },
          update: pos ? { possessionOn: pos } : {},
          select: { id: true },
        });
        wingIds.set(wn, row.id);
        out.wings++;
      }

      const list = (Array.isArray(g.owners) ? g.owners : []).map((o) => ({
        name: clean(o.name, 120) || 'Flat owner',
        phone: o.phone ? normalisePhone(String(o.phone)) : null,
        flat: clean(o.flat, 20) || null,
        wingId: wingIds.get(clean(o.wing, 40) || 'Main') ?? null,
      }));
      const phones = list.map((o) => o.phone).filter((p): p is string => !!p);
      const existing = new Map<string, { id: string; deletedAt: Date | null }>();
      for (let i = 0; i < phones.length; i += 1000) {
        const rows = await prisma.studioClient.findMany({ where: { studioId, phone: { in: phones.slice(i, i + 1000) } }, select: { id: true, phone: true, deletedAt: true } });
        for (const r of rows) if (r.phone) existing.set(r.phone, { id: r.id, deletedAt: r.deletedAt });
      }
      const mine = new Set<string>();
      const existingIds = [...existing.values()].filter((e) => !e.deletedAt).map((e) => e.id);
      for (let i = 0; i < existingIds.length; i += 1000) {
        const rows = await prisma.studioClient.findMany({ where: { AND: [access.scope.leads, { id: { in: existingIds.slice(i, i + 1000) } }] }, select: { id: true } });
        for (const r of rows) mine.add(r.id);
      }
      const fresh: typeof list = [];
      for (const o of list) {
        const e = o.phone ? existing.get(o.phone) : undefined;
        if (!e) {
          fresh.push(o);
        } else if (!e.deletedAt && mine.has(e.id)) {
          await prisma.studioClient.update({ where: { id: e.id }, data: { society: society.name, societyId: society.id, wingId: o.wingId } });
          out.leadsLinked++;
        } else {
          out.leadsLeft++;
        }
      }
      for (let i = 0; i < fresh.length; i += 500) {
        const made = await prisma.studioClient.createManyAndReturn({
          data: fresh.slice(i, i + 500).map((o) => ({
            studioId,
            stageId,
            name: o.name,
            phone: o.phone,
            society: society.name,
            societyId: society.id,
            wingId: o.wingId,
            notes: o.flat ? `Flat ${o.flat}` : null,
            source: 'OTHER' as const,
            leadSourceId: societySource.id,
            sourceNote: `Imported from ${sheet}`,
            /* Given out after, through the bulk assign (history line + the person is told). */
            assignedToId: access.mayManage ? null : me.id,
          })),
          skipDuplicates: true,
          select: { id: true },
        });
        out.leadsNew += made.length;
        newIds.push(...made.map((m) => m.id));
        await recordMany(
          made.map((m) => ({ studioId, clientId: m.id, kind: 'CREATED' as const, summary: `Imported from the society sheet ${sheet}` })),
          { by },
        );
      }
    }
    if (access.mayManage && leadsTo && newIds.length) {
      const r = await bulkAssign({ ids: newIds }, leadsTo);
      out.assigned = r.ok ? r.message : `The leads are in, but not given out: ${r.error} Give them out on the society page.`;
    } else if (access.mayManage && newIds.length) {
      out.assigned = 'Nobody has the new leads yet. Give them out on each society’s page.';
    }
    return { ok: true, ...out };
  } catch (error) {
    console.error('importSocietySheet', error);
    return { ok: false, error: 'The import stopped part-way. What was saved is kept; try the rest again.' };
  }
}
