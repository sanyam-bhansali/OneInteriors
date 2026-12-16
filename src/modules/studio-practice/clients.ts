import 'server-only';

/**
 * A studio's own clients.
 *
 * Same rule as everywhere in this folder: **every query is scoped by the studio
 * id from the session, and nothing here takes one as an argument.** These rows
 * are named people with phone numbers, for projects that in most cases have
 * nothing to do with us. We hold them as a processor.
 */

import { DEMO_LEAD, LISTED, LIVE } from './demo-lead';
import { prisma } from '@/lib/prisma';
import type { Prisma } from '@prisma/client';
import { fromDb, type Paise } from '@/lib/money';
import { myStudioId } from '@/modules/studio-quote/store';
import { actingMember, fenceFor, myLeadScope, refusalForMe, scopeFor, type LeadScope } from '@/modules/studio/lead-scope';
import { can, hasSalesRole, refusalFor } from '@/modules/studio/roles';
import { mayAssignTo, reachOf } from '@/modules/studio/sales-access';
import { notify } from '@/modules/notify/service';
import { getCurrentUser } from '@/modules/auth/session';

const getCurrentUserId = async (): Promise<string | null> => (await getCurrentUser())?.id ?? null;
import { myStages, intakeStageId } from './stages';
import { myFields } from './fields';
import { cleanValues, problemSentence, readValues, type FieldValues } from './field-values';
import { IMPORT_SOURCE, IMPORT_NOTE, type ImportRow } from './csv';
import { leadPhone, typedPhoneError } from './capture-fields';

export type { ImportRow, ColumnKey, ImportPlan } from './csv';
export { parseCsv, guessMapping, planImport, COLUMN_LABELS } from './csv';

// The vocabulary is pure and lives next door so client components can import
// it without dragging Prisma into the browser bundle — CONTRIBUTING §9.5.
export { SOURCE_LABELS, LOST_LABELS, BOARD_KINDS, CLOSED_KINDS, BIN_DAYS } from './vocabulary';
import { mainLostStage } from './vocabulary';
export type { ClientSourceName, LostReasonName, StageKindName } from './vocabulary';

import { BOARD_KINDS, BIN_DAYS, LOST_LABELS as LOST_LABELS_FOR_CHECK } from './vocabulary';
import type { ClientSourceName, LostReasonName, StageKindName } from './vocabulary';
import { record, recordMany } from './events';
import { istDay } from '@/modules/project/working-days';
import { displayName } from './team';
import {
  assignedSummary,
  contactSummary,
  createdSummary,
  followupDue,
  OUTCOME_FOLLOWUP,
  lostSummary,
  stageSummary,
  type CallOutcomeId,
} from './event-copy';
import { reactionLine, type CallReactionId } from './call-log';
import { allowedCallMoves } from './call-step-rules';
import { queueConversions } from '@/modules/studio-sales/conversions';
import { wonMoveRefusal } from '@/modules/studio-sales/convert-rules';
import { phoneSearchDigits } from '@/modules/studio/phone-search';
import { leadRoom } from '@/modules/studio/plan-usage';

export interface ClientRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  society: string | null;
  /** The property's address; read on the lead's own page only. */
  address?: string | null;
  locality: string | null;
  config: string | null;
  carpetSqft: number | null;
  source: ClientSourceName;
  sourceNote: string | null;
  /** The studio's own column. Never one of ours — see `stages.ts`. */
  stageId: string;
  stageName: string;
  stageKind: StageKindName;
  stageColour: string;
  lostReason: LostReasonName | null;
  nextAction: string | null;
  nextActionOn: Date | null;
  fromMarketplace: boolean;
  notes: string | null;
  quoteCount: number;
  quotedPaise: Paise | null;
  /** Null means the pool — nobody has taken this one. */
  assignedToId: string | null;
  /** Which pool an unassigned lead sits in: a head's team pool, or null for the studio pool (sales roles, 22 Oct 2026). */
  poolTeamId: string | null;
  assignedToName: string | null;
  lastContactedAt: Date | null;
  /** Whatever the studio defined in Settings → Fields, keyed by the field key. */
  fields: FieldValues;
  updatedAt: Date;
  /** When it came in (the list's "Added" column, and its newest-first page). */
  createdAt: Date;
  /** The sample we put on an empty board. Listed, never counted — demo-lead.ts. */
  isDemo: boolean;
  /** Studio OS Phase 1: what they said they would spend. */
  budgetPaise: number | null;
  meetingAt: Date | null;
  meetingNote: string | null;
  /** One of the studio's own source names (source is then OTHER). */
  leadSourceId: string | null;
  leadSourceName: string | null;
  /** The booking advance was recorded: the project hangs off this introduction. */
  bookedIntroductionId: string | null;
  bookedAt: Date | null;
}

/** The Phase 1 columns of a client row, read the same way everywhere. */
function salesColumns(row: {
  budgetPaise: bigint | null;
  meetingAt: Date | null;
  meetingNote: string | null;
  leadSourceId: string | null;
  leadSource?: { name: string } | null;
  bookedIntroductionId: string | null;
  bookedAt: Date | null;
}) {
  return {
    budgetPaise: row.budgetPaise === null ? null : fromDb(row.budgetPaise),
    meetingAt: row.meetingAt,
    meetingNote: row.meetingNote,
    leadSourceId: row.leadSourceId,
    leadSourceName: row.leadSource?.name ?? null,
    bookedIntroductionId: row.bookedIntroductionId,
    bookedAt: row.bookedAt,
  };
}

export async function myClients(): Promise<ClientRow[]> {
  const scope = await myLeadScope();
  const studioId = scope?.studioId ?? null;
  if (!studioId) return [];

  try {
    /* An empty board gets a sample, once.
       Same shape as `starterRowsFor` on the catalogue: create-on-first-read,
       keyed on a zero count, so there is no migration step and no moment
       where a studio has an account but not the thing the screen is about.
       `seedDemoLead` is a no-op for any studio that has ever had a client,
       including one who added a real lead and then binned it — a board that
       re-seeds itself after somebody clears it is a board arguing with its
       owner. */
    if (scope?.seesAll) await seedDemoLead(studioId);

    // `LISTED`, not `LIVE`: the board shows the sample, the counts do not.
    // `deletedAt: null` on every read of this table, without exception.
    // A deleted client reappearing on the board is worse than one that
    // never deleted — see the note on the column in schema.prisma.
    return await clientRows(
      studioId,
      { AND: [scope?.leads ?? { id: { in: [] } }, { studioId, ...LISTED }] },
      [{ nextActionOn: { sort: 'asc', nulls: 'last' } }, { updatedAt: 'desc' }],
      400,
    );
  } catch (error) {
    console.error('[studio-practice] myClients failed', error);
    return [];
  }
}

/**
 * Put the sample on an empty board (once, ever) — for the board read in
 * `studio-sales/leads-list.ts`, which pages the board in SQL.
 */
export async function seedSampleIfEmpty(): Promise<void> {
  const scope = await myLeadScope();
  if (scope?.seesAll) await seedDemoLead(scope.studioId);
}

/**
 * Board / list rows for a `where` the caller has already scoped (leads at
 * scale: `studio-sales/leads-list.ts` passes its filters and page). The
 * studio id is required again so the quoted totals are read under the same
 * tenant.
 */
export async function clientRows(
  studioId: string,
  where: Prisma.StudioClientWhereInput,
  orderBy: Prisma.StudioClientOrderByWithRelationInput[],
  take: number,
  skip = 0,
): Promise<ClientRow[]> {
  {
    const rows = await prisma.studioClient.findMany({
      where: { AND: [where, { studioId, deletedAt: null }] },
      orderBy,
      include: {
        stage: { select: { id: true, name: true, kind: true, colour: true } },
        assignedTo: { select: { id: true, user: { select: { name: true, email: true } } } },
        leadSource: { select: { name: true } },
      },
      take: Math.min(Math.max(1, take), 400),
      skip: Math.max(0, skip),
    });

    /**
     * What has been quoted, per client — as one grouped aggregate.
     *
     * This used to ride along on the query above as
     * `quotes: { select: { lines: { select: { amountPaise } } } }`, and the
     * sum was done in JavaScript. That pulls every line of every quotation of
     * all four hundred clients into the process to produce four hundred
     * numbers, so the board got slower as a studio wrote more quotations —
     * the cost grew with their success rather than with their client count.
     *
     * Postgres does the arithmetic now, over an indexed `clientId` (added in
     * `20260923060000_quote_client_index` for exactly this). Still summed
     * from the lines rather than stored: a quotation edited this morning has
     * to show through on the board this morning.
     */
    const { totals: quotedByClient, counts: countsByClient } = await quotedPerClient(
      studioId,
      rows.map((r) => r.id),
    );

    return rows.map((row) => {
      const quoted = quotedByClient.get(row.id) ?? 0;

      return {
        id: row.id,
        name: row.name,
        phone: row.phone,
        email: row.email,
        society: row.society,
        locality: row.locality,
        config: row.config,
        carpetSqft: row.carpetSqft,
        source: row.source as ClientSourceName,
        sourceNote: row.sourceNote,
        stageId: row.stage.id,
        stageName: row.stage.name,
        stageKind: row.stage.kind as StageKindName,
        stageColour: row.stage.colour,
        lostReason: row.lostReason as LostReasonName | null,
        nextAction: row.nextAction,
        nextActionOn: row.nextActionOn,
        fromMarketplace: row.briefId !== null || row.introductionId !== null,
        notes: row.notes,
        quoteCount: countsByClient.get(row.id) ?? 0,
        quotedPaise: (countsByClient.get(row.id) ?? 0) > 0 ? quoted : null,
        isDemo: row.isDemo,
        assignedToId: row.assignedToId,
        poolTeamId: row.poolTeamId,
        assignedToName: row.assignedTo ? personName(row.assignedTo.user) : null,
        lastContactedAt: row.lastContactedAt,
        fields: readValues(row.fields),
        updatedAt: row.updatedAt,
        createdAt: row.createdAt,
        ...salesColumns(row),
      };
    });
  }
}

/**
 * The same display-name rule as `team.ts`.
 *
 * Duplicated rather than imported because importing `team.ts` here would make
 * two modules that both read clients import each other. Four lines is cheaper
 * than a circular dependency.
 */
function personName(user: { name: string | null; email: string | null }): string {
  if (user.name && user.name.trim().length > 0) return user.name.trim();
  if (user.email) return user.email.split('@')[0] ?? user.email;
  return 'Someone';
}

export type Result = { ok: true } | { ok: false; error: string };
export type CreateResult = { ok: true; id: string } | { ok: false; error: string };

/**
 * What a failed write says.
 *
 * "That did not save." is the right thing for a studio owner to read — the
 * cause is never anything they can act on. It is the wrong thing for whoever
 * has to fix it, and for a while it was the only thing anyone got: a client
 * that would not save, a log line nobody was watching, and no way to tell a
 * missing column from a dropped connection from a constraint.
 *
 * So in development the reason comes back with it. In production it does not,
 * because a Postgres error string can carry column names and values.
 */
function saveFailed(where: string, error: unknown): { ok: false; error: string } {
  console.error(`[studio-practice] ${where} failed`, error);
  const detail = error instanceof Error ? error.message.split('\n')[0] : String(error);
  return {
    ok: false,
    error:
      process.env.NODE_ENV === 'production'
        ? 'That did not save.'
        : `That did not save — ${detail}`,
  };
}

export interface NewClientInput {
  name: string;
  phone?: string;
  society?: string;
  config?: string;
  source: ClientSourceName;
  sourceNote?: string;
  nextAction?: string;
  nextActionOn?: string;
  /** Whatever the studio defined in Settings → Fields, keyed by field key. */
  custom?: Record<string, string>;
  /** One of the studio's own source names (Studio OS Phase 1); source becomes OTHER. */
  leadSourceId?: string;
  /**
   * Add it anyway, despite a matching phone number.
   *
   * The three-state convention again: absent means "check", true means "the
   * person has seen the match and says they are different people". Never
   * defaulted to true — a duplicate check nobody can fail is decoration.
   */
  force?: boolean;
}

/** A client who already has this phone number. */
export interface DuplicateOf {
  id: string;
  name: string;
  stageName: string;
  /** Null when nobody has taken them. */
  assignedToName: string | null;
  /** True when they are sitting in the bin, which changes the advice. */
  deleted: boolean;
}

export type AddResult =
  | { ok: true; id: string }
  | { ok: false; error: string }
  /**
   * Not an error. A question.
   *
   * Two people in one family really do share a number, and a builder's office
   * number reaches four flats. So this hands back WHO it matched and lets the
   * person decide, rather than refusing — AxLeads answers the same case with
   * a 409 carrying `duplicateOfId` and a `?force=true` escape.
   */
  | { ok: false; duplicate: DuplicateOf };

/**
 * Put the sample on an empty board. Once, ever.
 *
 * ## Why create-on-read and not a migration
 *
 * Same reasoning as `starterRowsFor` on the catalogue: a studio approved
 * before this shipped would otherwise never get one, and a migration that
 * writes a row into every existing studio's CRM is a migration writing into
 * somebody's live data. Creating it the first time the board is opened means
 * there is no moment where a studio has an account but not the thing the
 * screen is about.
 *
 * ## Why the guard counts ALL clients, including binned ones
 *
 * `LISTED` would let a studio who added a real lead, binned it, and came back
 * find a sample waiting. `deletedAt` is deliberately not in this count: a
 * board that re-seeds itself after somebody has cleared it is a board arguing
 * with its owner, and the second sample would arrive with no explanation for
 * why it had returned.
 *
 * Every failure is swallowed. A studio whose sample could not be created gets
 * the empty state that existed before this feature, which is a good screen —
 * losing the board because we could not write a demo row would be absurd.
 */
async function seedDemoLead(studioId: string): Promise<void> {
  try {
    const existing = await prisma.studioClient.count({
      // COUNTS-EVERYTHING: the one count in the tree that must not use LIVE.
      // It asks "has this studio ever had a client", so it deliberately sees
      // binned rows and the sample itself. With LIVE, a studio who added a
      // real lead and binned it would come back to a second sample arriving
      // with no explanation for why it had returned.
      where: { studioId },
    });
    if (existing > 0) return;

    const stageId = await intakeStageId();
    // No columns yet means the stage seeder has not run. It will on the next
    // read; the sample can wait a beat rather than inventing a stage.
    if (!stageId) return;

    const followUp = new Date();
    followUp.setDate(followUp.getDate() + DEMO_LEAD.followUpInDays);
    followUp.setHours(12, 0, 0, 0);

    await prisma.studioClient.create({
      data: {
        studioId,
        stageId,
        isDemo: true,
        name: DEMO_LEAD.name,
        society: DEMO_LEAD.society,
        locality: DEMO_LEAD.locality,
        city: DEMO_LEAD.city,
        config: DEMO_LEAD.config,
        carpetSqft: DEMO_LEAD.carpetSqft,
        nextAction: DEMO_LEAD.nextAction,
        nextActionOn: followUp,
        notes: DEMO_LEAD.notes,
        // OTHER, not a marketplace source. `fromMarketplace` draws a badge
        // saying we sent them this lead, and we did not send them anybody.
        source: 'OTHER',
      },
    });
  } catch {
    /* The board is complete without it. */
  }
}

/**
 * Remove the sample.
 *
 * A hard delete, not the soft one every other client gets. The bin exists so a
 * studio can recover work they binned by accident; a row we invented is not
 * work, and leaving it in the bin for thirty days would put our example in
 * the one screen whose entire job is to hold *their* lost clients.
 *
 * Scoped to `isDemo: true` so this can never reach a real row, whatever it is
 * handed.
 */
export async function removeDemoLead(): Promise<Result> {
  const studioId = await myStudioId();
  if (!studioId) return { ok: false, error: 'No studio on this account.' };

  try {
    await prisma.studioClient.deleteMany({ where: { studioId, isDemo: true } });
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not remove the sample. Try again.' };
  }
}

export async function addClient(input: NewClientInput): Promise<AddResult> {
  const scope = await myLeadScope();
  const studioId = scope?.studioId ?? null;
  if (!scope || !studioId) return { ok: false, error: 'No studio on this account.' };
  if (!can(scope.member, 'lead.add')) return { ok: false, error: refusalFor(scope, 'Your role in the studio does not include adding leads.') };

  const name = input.name.trim();
  if (name.length < 2) return { ok: false, error: 'Who is it?' };

  // A follow-up date with no action is a reminder to do nothing; an action with
  // no date never surfaces on the list. Both or neither.
  const action = input.nextAction?.trim() || null;
  const on = input.nextActionOn?.trim() || null;
  if (action && !on) return { ok: false, error: 'When will you do that?' };
  if (on && !action) return { ok: false, error: 'What will you do on that day?' };

  /**
   * Has this number been added before?
   *
   * The import path has skipped duplicate phones since the day it shipped and
   * the Add form has never checked at all — so the reliable way to get two
   * cards for one person was to type the second one by hand, which is also the
   * likeliest way. Two people ringing the same lead from two cards is how a
   * studio looks disorganised to the one customer they were trying to win.
   *
   * Matched on the normalised ten digits, which is the whole reason
   * `normalisePhone` strips prefixes: a list where half carry +91 has no
   * duplicates in it as far as any `WHERE phone =` is concerned.
   *
   * Includes BINNED clients deliberately. Somebody re-adding a person they
   * deleted last week wants to restore that card and its history, not start
   * a second one — and the answer says which it is.
   */
  const typedPhone = input.phone?.trim() ?? '';
  const phoneError = typedPhoneError(typedPhone);
  if (phoneError) return { ok: false, error: phoneError };
  if (typedPhone.length > 0 && input.force !== true) {
    const digits = leadPhone(typedPhone);
    if (digits) {
      const match = await prisma.studioClient.findFirst({
        where: { studioId, phone: digits, isDemo: false },
        orderBy: { deletedAt: 'asc' },
        select: {
          id: true,
          name: true,
          deletedAt: true,
          stage: { select: { name: true } },
          assignedTo: { select: { user: { select: { name: true, email: true } } } },
        },
      });

      if (match) {
        return {
          ok: false,
          duplicate: {
            id: match.id,
            name: match.name,
            stageName: match.stage.name,
            assignedToName: match.assignedTo ? personName(match.assignedTo.user) : null,
            deleted: match.deletedAt !== null,
          },
        };
      }
    }
  }

  /* Free's open-lead limit (owner, 24 Nov 2026; studio/plan-usage.ts). */
  const room = await leadRoom(studioId);
  if (!room.ok) return room;

  // Where a new client lands is the studio's choice, not ours. `myStages()`
  // seeds the six defaults on first read, so this is never null for a studio
  // that has a session — but it can be for one whose database read failed,
  // and landing a client nowhere is worse than not landing it.
  const stageId = await intakeStageId();
  if (!stageId) {
    return { ok: false, error: 'Your pipeline has no intake column. Settings → Pipeline.' };
  }

  const { values, problems } = cleanValues(await myFields(), input.custom ?? {});
  if (problems.length > 0) return { ok: false, error: problemSentence(problems) };

  const ownSource = input.leadSourceId
    ? await prisma.studioLeadSource.findFirst({ where: { id: input.leadSourceId, studioId }, select: { id: true } })
    : null;

  try {
    const row = await prisma.studioClient.create({
      data: {
        studioId,
        stageId,
        name,
        /* The normalised ten digits, not what they typed. A card saved as
           "+91 98765 43210" is invisible to the duplicate check that looks
           for "9876543210", so the next person to type it gets a second
           card — the exact bug this block was added to prevent. */
        phone: typedPhone.length > 0 ? (leadPhone(typedPhone) ?? typedPhone) : null,
        society: input.society?.trim() || null,
        config: input.config?.trim() || null,
        // A studio cannot mark its own walk-in as one of ours. That flag is set
        // by the introduction path and nowhere else, or the one report that
        // says whether the roster is worth paying for stops meaning anything.
        source: input.source === 'ONE_INTERIORS' ? 'OTHER' : input.source,
        sourceNote: input.sourceNote?.trim() || null,
        ...(ownSource ? { source: 'OTHER' as const, leadSourceId: ownSource.id } : {}),
        nextAction: action,
        nextActionOn: on ? new Date(on) : null,
        fields: values,
        /* Owner and PM add to the pool and assign (owner, 12 Oct). A
           salesperson's own walk-in is theirs: in the pool they could not
           see it at all. */
        assignedToId: scope.seesAll ? null : scope.member.id,
      },
      select: { id: true },
    });

    await record({
      studioId,
      clientId: row.id,
      kind: 'CREATED',
      summary: createdSummary('typed', input.source === 'ONE_INTERIORS' ? 'OTHER' : input.source),
      meta: { source: input.source },
    });

    return { ok: true, id: row.id };
  } catch (error) {
    return saveFailed('addClient', error);
  }
}

export interface UpdateClientInput {
  id: string;
  stageId?: string;
  lostReason?: LostReasonName | null;
  nextAction?: string | null;
  nextActionOn?: string | null;
  notes?: string | null;
  custom?: Record<string, string>;
}

export async function updateClient(input: UpdateClientInput): Promise<Result> {
  const scope = await myLeadScope();
  const studioId = scope?.studioId ?? null;
  if (!scope || !studioId) return { ok: false, error: 'No studio on this account.' };
  /* Sales roles (owner, 22 Oct 2026): what they see AND their `lead.edit` reach. */
  const fence = fenceFor(scope, 'lead.edit');

  // The MEANING of the column decides the behaviour, never its name — a
  // studio that renamed "Lost" to "Went cold" still has to say why.
  let kind: StageKindName | null = null;
  if (input.stageId) {
    const stage = (await myStages()).find((s) => s.id === input.stageId);
    if (!stage) return { ok: false, error: 'That column is not yours.' };
    kind = stage.kind;

    if (kind === 'LOST' && !input.lostReason) {
      return {
        ok: false,
        error:
          'Why did it go? One word is enough, and in a month it is the only thing worth having.',
      };
    }
  }

  const closing = kind === 'LOST' || kind === 'DONE';

  let values: FieldValues | null = null;
  if (input.custom) {
    const cleaned = cleanValues(await myFields(), input.custom);
    if (cleaned.problems.length > 0) return { ok: false, error: problemSentence(cleaned.problems) };
    values = cleaned.values;
  }

  try {
    /* Where it was, read before we move it. The timeline says "Moved from
       Enquiry to Quoted", and after the update there is nothing left to ask.
       Only fetched when a stage move is actually happening. */
    const before = input.stageId
      ? await prisma.studioClient.findFirst({
          where: { AND: [fence, { id: input.id, studioId, deletedAt: null }] },
          select: { stageId: true, bookedAt: true, stage: { select: { name: true, kind: true } } },
        })
      : null;
    /* Converted only through Convert (owner, 13 Nov 2026; studio-sales/convert-rules.ts). */
    const wonRefused = before ? wonMoveRefusal({ toKind: kind, fromKind: before.stage.kind, converted: before.bookedAt !== null }) : null;
    if (wonRefused) return { ok: false, error: wonRefused };

    // `updateMany` scoped by studioId: an id from a form is not proof of
    // ownership, and this simply matches nothing when it is not theirs.
    const { count } = await prisma.studioClient.updateMany({
      where: { AND: [fence, { id: input.id, studioId, deletedAt: null }] },
      data: {
        ...(input.stageId ? { stageId: input.stageId } : {}),
        ...(values ? { fields: values } : {}),
        ...(kind
          ? {
              lostReason: kind === 'LOST' ? (input.lostReason ?? null) : null,
              // A closed client carries no follow-up. Leaving one behind keeps
              // it on the list for ever, which is how people learn to ignore
              // the list.
              ...(closing ? { nextAction: null, nextActionOn: null } : {}),
            }
          : {}),
        ...(!closing && input.nextAction !== undefined ? { nextAction: input.nextAction } : {}),
        ...(!closing && input.nextActionOn !== undefined
          ? { nextActionOn: input.nextActionOn ? new Date(input.nextActionOn) : null }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });

    if (count === 0) return { ok: false, error: refusalFor(scope, 'That client is not yours.') };

    /* Only the stage move and the loss are worth a line. An edited follow-up
       date or a retyped notes box is housekeeping, and a timeline padded with
       housekeeping is one nobody reads — which costs us the entries that do
       matter. AxLeads logs every field edit and its detail pages are mostly
       noise as a result. */
    if (input.stageId && kind) {
      const to = (await myStages()).find((s) => s.id === input.stageId);
      if (to) {
        await record({
          studioId,
          clientId: input.id,
          kind: kind === 'LOST' ? 'LOST' : 'STAGE_CHANGED',
          summary:
            kind === 'LOST'
              ? lostSummary(input.lostReason ?? null, input.notes)
              : stageSummary(before?.stage.name ?? null, to.name),
          meta: { fromStageId: before?.stageId ?? null, toStageId: to.id, kind },
        });
        /* Meta conversion feedback (22 Oct 2026): queued, sent after the
           response, only for a Meta lead-ad lead and only when switched on. */
        if (before?.stageId !== to.id) await queueConversions(studioId, [{ clientId: input.id, toStageId: to.id }]);
      }
    }

    return { ok: true };
  } catch (error) {
    return saveFailed('updateClient', error);
  }
}

/**
 * Mark one lead lost, with a reason, into the studio's first lost column
 * (AxLeads, 12 Oct 2026: the "Wrong number" outcome offers it). The same
 * path as moving the card, so the timeline line and the cleared follow-up
 * are the same.
 */
export async function markLost(id: string, reason: string): Promise<Result> {
  if (!Object.prototype.hasOwnProperty.call(LOST_LABELS_FOR_CHECK, reason)) return { ok: false, error: 'Pick a reason.' };
  const lost = mainLostStage(await myStages());
  if (!lost) return { ok: false, error: 'Your pipeline has no lost column. Settings → Pipeline.' };
  return updateClient({ id, stageId: lost.id, lostReason: reason as LostReasonName });
}

/** Who is waiting on this studio today. For the dashboard. */
export async function clientsDueCount(): Promise<number> {
  const studioId = await myStudioId();
  if (!studioId) return 0;

  try {
    return await prisma.studioClient.count({
      where: {
        studioId,
        // `LIVE`, not `deletedAt: null` — the sample lead ships with a
        // follow-up date, and counting it would have the morning screen
        // report somebody waiting on a call who does not exist.
        ...LIVE,
        // The kind, not the name. A studio that renamed every column still
        // gets a truthful count.
        stage: { kind: { in: BOARD_KINDS } },
        nextActionOn: { lte: endOfToday() },
      },
    });
  } catch {
    return 0;
  }
}

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

// ── Assignment, contact and the bin ────────────────────────────

/**
 * Hand clients to somebody, or return them to the pool.
 *
 * Takes a list rather than one id because the case that matters is two hundred
 * imported rows being split between three people. `null` returns them to the
 * pool, which is how you undo a bad bulk assignment without knowing who had
 * them before.
 *
 * The member is checked against this studio first: a membership id arriving
 * from a form proves nothing, and without the check one studio could assign
 * its clients to another studio's staff.
 */
export async function assignClients(ids: string[], memberId: string | null, opts: { toPool?: string | null } = {}): Promise<Result> {
  /* Sales roles and teams (owner, 22 Oct 2026): `lead.assign` (owner, PM, a
     sales role with "Give leads to people"), only leads within its reach,
     only to people within it (team: their team). Was `myStudioId()`. */
  const scope = await scopeFor('lead.assign');
  const studioId = scope?.studioId ?? null;
  if (!scope || !studioId) return { ok: false, error: await refusalForMe('Your role does not include giving leads to people.') };
  if (ids.length === 0) return { ok: false, error: 'Nothing selected.' };
  const me = scope.member;

  if (memberId) {
    const member = await prisma.studioMember.findFirst({
      where: { id: memberId, studioId },
      select: { id: true },
    });
    if (!member) return { ok: false, error: 'That person is not in this studio.' };
    if (hasSalesRole(me) && !mayAssignTo(me.sales, memberId)) return { ok: false, error: 'You can give leads only to people in your team.' };
  }

  /* Which pool a lead goes to when it is given back (or moved to a pool). */
  const pool = await poolTarget(scope, memberId, opts.toPool ?? null);
  if (!pool.ok) return pool;

  try {
    /* Read the ids back before the write. `updateMany` returns a count and a
       count cannot say WHICH rows it touched — the same problem AxLeads hits
       on its bulk claim — and a timeline row against a lead that was not
       actually updated is a lie in a permanent record. */
    const fence = fenceFor(scope, 'lead.assign');
    const targets = await prisma.studioClient.findMany({
      where: { AND: [fence, { id: { in: ids }, studioId, deletedAt: null }] },
      select: { id: true },
    });
    if (targets.length === 0) return { ok: false, error: 'None of those are yours.' };

    const { count } = await prisma.studioClient.updateMany({
      where: { AND: [fence, { id: { in: targets.map((t) => t.id) }, studioId, deletedAt: null }] },
      data: { assignedToId: memberId, ...(pool.set ? { poolTeamId: pool.poolTeamId } : {}) },
    });
    if (count === 0) return { ok: false, error: 'None of those are yours.' };

    /* One row per lead, not one per action. Each lead's own history has to
       show what happened to IT; the record of the bulk action itself is a
       different thing. */
    const toName = memberId
      ? ((await prisma.studioMember.findUnique({
          where: { id: memberId },
          select: { user: { select: { name: true, email: true } } },
        })) ?? null)
      : null;

    await recordMany(
      targets.map((t) => ({
        studioId,
        clientId: t.id,
        kind: 'ASSIGNED' as const,
        summary: assignedSummary(
          toName ? displayName(toName.user?.name ?? null, toName.user?.email ?? null) : null,
        ),
        meta: { toMemberId: memberId },
      })),
    );

    /* The person told, in their inbox (and by email when they have one):
       Studio OS Phase 1. Not when somebody takes a lead themselves. */
    if (memberId) {
      const [to, me, first] = await Promise.all([
        prisma.studioMember.findFirst({ where: { id: memberId, studioId }, select: { userId: true } }),
        getCurrentUserId(),
        prisma.studioClient.findFirst({ where: { id: targets[0]!.id, studioId }, select: { id: true, name: true } }),
      ]);
      if (to && to.userId !== me && first) {
        const by = me ? await prisma.user.findUnique({ where: { id: me }, select: { name: true } }) : null;
        void notify(to.userId, { kind: 'lead-assigned', clientId: first.id, count: targets.length, name: first.name, by: by?.name ?? null });
      }
    }

    return { ok: true };
  } catch (error) {
    return saveFailed('assignClients', error);
  }
}

/**
 * Where a lead given back to the pool goes (sales roles and teams, owner
 * 22 Oct 2026). `toPool` is `studio` or a head's member id, picked on the
 * pool screen; without it, a lead given BACK keeps its pool, except that a
 * person whose reach is their team puts it in their own team pool (so it
 * stays theirs to hand out). Giving a lead to a person leaves its pool as it
 * was, so giving it back returns it there.
 */
export async function poolTarget(
  scope: LeadScope,
  memberId: string | null,
  toPool: string | null,
): Promise<{ ok: true; set: boolean; poolTeamId: string | null } | { ok: false; error: string }> {
  const me = scope.member;
  const all = !hasSalesRole(me) || reachOf(me.sales, 'leads.assign') === 'all';
  if (toPool) {
    if (memberId) return { ok: false, error: 'Pick a person or a pool, not both.' };
    if (toPool === 'studio') return all ? { ok: true, set: true, poolTeamId: null } : { ok: false, error: 'Only someone who gives leads across the studio can use the studio pool.' };
    const head = await prisma.studioMember.findFirst({ where: { id: toPool, studioId: scope.studioId, role: 'SALES', status: 'ACTIVE' }, select: { id: true } });
    if (!head) return { ok: false, error: 'That team is not in your studio.' };
    if (!all && hasSalesRole(me) && !me.sales.subtree.includes(head.id)) return { ok: false, error: 'You can move leads only into your own team’s pools.' };
    return { ok: true, set: true, poolTeamId: head.id };
  }
  if (memberId === null && !all && hasSalesRole(me)) {
    /* Team reach: back into a pool they hand out from. */
    return { ok: true, set: true, poolTeamId: me.id };
  }
  return { ok: true, set: false, poolTeamId: null };
}

/**
 * Record that somebody actually spoke to this client.
 *
 * One button, and it is the only thing that writes `lastContactedAt`. Every
 * other edit leaves it alone on purpose — if changing a follow-up date counted
 * as contact, the quiet list would empty itself every time somebody tidied up
 * the board, and it would stop meaning anything within a week.
 */
export async function logContact(
  id: string,
  /**
   * What the contact produced. Optional, so the one-tap "I rang them" on the
   * board keeps working exactly as it did.
   *
   * When it IS given, the timeline gets a line worth reading — "Called — no
   * answer" rather than a bare timestamp. That distinction is the whole
   * difference between a log and a record: a stack of "contacted" entries
   * tells a studio how busy they were, not what is happening.
   */
  outcome?: CallOutcomeId,
  note?: string | null,
  /** When to call next, if the person chose (leads at scale, AxLeads). */
  dueAt?: Date | null,
  /** A picked-up call's reactions and length (AxLeads' Log call sheet, 13 Oct 2026). */
  picked?: { reactions: CallReactionId[]; minutes: number | null } | null,
  /**
   * The move the call sheet suggested and the person left ticked (calling
   * steps, owner 21 Oct 2026): "Move to Calling 2", a close after the last
   * step, or "Don't retry". Checked here against the same rule
   * (`call-step-rules.ts allowedCallMoves`) for where the lead is NOW, so a
   * stale sheet or a hand-made request moves nothing. Logged and moved in
   * one transaction: either both happen or neither.
   */
  opts?: { moveToStageId?: string | null },
): Promise<Result> {
  const scope = await myLeadScope();
  const studioId = scope?.studioId ?? null;
  if (!scope || !studioId) return { ok: false, error: 'No studio on this account.' };
  /* Sales roles (owner, 22 Oct 2026): logging a call is `lead.call` (calls.log) on this lead. */
  const fence = fenceFor(scope, 'lead.call');

  try {
    const now = new Date();

    if (opts?.moveToStageId) {
      if (!outcome) return { ok: false, error: 'Pick what happened on the call first.' };
      return await logContactAndMove(studioId, fence, id, outcome, note, dueAt, picked ?? null, opts.moveToStageId, now, refusalFor(scope, 'That client is not yours.'));
    }

    /**
     * The outcome decides the next move, and writes it.
     *
     * "Log a call" that only stamps a date is a diary. The reason to ask what
     * happened is that the answer says what to do next — somebody who asked
     * for a quotation needs a quotation, and a studio should not have to
     * remember that separately from recording the call.
     *
     * Only when an outcome was actually given. The board's one-tap button
     * passes none, and inventing work from "somebody pressed a button" is how
     * a follow-up list fills with things nobody intends to do.
     *
     * `not_interested` maps to null on purpose — see OUTCOME_FOLLOWUP.
     */
    const implied = outcome ? OUTCOME_FOLLOWUP[outcome] : null;
    const followup = implied && implied !== 'clear' ? implied : null;
    /* The person may pick the time instead (AxLeads: Later today / Tomorrow /
       a date and time) — only when the outcome sets a follow-up at all, and
       never in the past. */
    const due = outcome ? (followup && dueAt && dueAt.getTime() > now.getTime() ? dueAt : followupDue(outcome, now)) : null;

    const { count } = await prisma.studioClient.updateMany({
      where: { AND: [fence, { id, studioId, deletedAt: null }] },
      data: {
        lastContactedAt: now,
        /* Both or neither, which is the rule addClient already enforces: an
           action with no date never surfaces on "waiting on you", and a date
           with no action is a reminder to do nothing. */
        ...(followup && due
          ? { nextAction: followup.action, nextActionOn: due }
          : implied === 'clear'
            ? /* They have said no. A task saying otherwise is a promise to
                 annoy them, so it goes — both columns, because one without
                 the other is the state addClient refuses. */
              { nextAction: null, nextActionOn: null }
            : {}),
      },
    });
    if (count === 0) return { ok: false, error: refusalFor(scope, 'That client is not yours.') };

    await record({
      studioId,
      clientId: id,
      kind: 'CONTACTED',
      /* The task is named in the same line as the call, so the timeline reads
         as cause and effect rather than two entries a second apart. */
      summary:
        pickedSummary(outcome ?? 'spoke', note, picked) +
        (followup && due
          ? ` · ${followup.action} by ${dueWord(due, now)}`
          : implied === 'clear'
            ? ' · follow-up cleared'
            : ''),
      meta: outcome
        ? {
            outcome,
            nextAction: followup?.action ?? null,
            ...(picked ? { pickedUp: true, reactions: picked.reactions, minutes: picked.minutes } : {}),
          }
        : undefined,
    });

    return { ok: true };
  } catch (error) {
    return saveFailed('logContact', error);
  }
}

/**
 * A logged call and the stage move that came with it, together (calling
 * steps, owner 21 Oct 2026). The lead is read under the member's calling
 * fence (what they see AND their `lead.call` reach; the move rides on the
 * call, so a call they may log may move the lead the call sheet offers); the
 * move must be one the rule offers for its current column and this outcome;
 * the update is conditional on the lead still being in that column, so two
 * people logging the same lead at once cannot skip it two steps.
 */
async function logContactAndMove(
  studioId: string,
  fence: Prisma.StudioClientWhereInput,
  id: string,
  outcome: CallOutcomeId,
  note: string | null | undefined,
  dueAt: Date | null | undefined,
  picked: { reactions: CallReactionId[]; minutes: number | null } | null,
  moveToStageId: string,
  now: Date,
  /** What a refused caller is told (a director: roles.ts `refusalFor`). */
  notYours: string,
): Promise<Result> {
  const lead = await prisma.studioClient.findFirst({
    where: { AND: [fence, { id, studioId, deletedAt: null }] },
    select: { stageId: true, bookedAt: true, stage: { select: { name: true, kind: true } } },
  });
  if (!lead) return { ok: false, error: notYours };

  const stages = await myStages();
  const allowed = allowedCallMoves(stages, lead.stageId, outcome).find((m) => m.id === moveToStageId);
  const to = stages.find((s) => s.id === moveToStageId);
  if (!allowed || !to) return { ok: false, error: 'That move is not offered for this lead any more. Nothing was saved; refresh and log the call again.' };
  const wonRefused = wonMoveRefusal({ toKind: to.kind, fromKind: lead.stage.kind, converted: lead.bookedAt !== null });
  if (wonRefused) return { ok: false, error: wonRefused };

  const closing = to.kind === 'LOST' || to.kind === 'DONE';
  const implied = OUTCOME_FOLLOWUP[outcome];
  const followup = !closing && implied && implied !== 'clear' ? implied : null;
  const due = followup ? (dueAt && dueAt.getTime() > now.getTime() ? dueAt : followupDue(outcome, now)) : null;
  const by = (await actingMember()) ?? undefined;

  const moved = await prisma.$transaction(async (tx) => {
    const { count } = await tx.studioClient.updateMany({
      where: { AND: [fence, { id, studioId, deletedAt: null, stageId: lead.stageId }] },
      data: {
        lastContactedAt: now,
        stageId: to.id,
        lostReason: to.kind === 'LOST' ? allowed.lostReason : null,
        ...(followup && due
          ? { nextAction: followup.action, nextActionOn: due }
          : closing || implied === 'clear'
            ? { nextAction: null, nextActionOn: null }
            : {}),
      },
    });
    if (count === 0) return false;

    await record({
      db: tx,
      by,
      studioId,
      clientId: id,
      kind: 'CONTACTED',
      summary: pickedSummary(outcome, note, picked) + (followup && due ? ` · ${followup.action} by ${dueWord(due, now)}` : closing || implied === 'clear' ? ' · follow-up cleared' : ''),
      meta: {
        outcome,
        nextAction: followup?.action ?? null,
        ...(picked ? { pickedUp: true, reactions: picked.reactions, minutes: picked.minutes } : {}),
      },
    });
    await record({
      db: tx,
      by,
      studioId,
      clientId: id,
      kind: to.kind === 'LOST' ? 'LOST' : 'STAGE_CHANGED',
      summary: to.kind === 'LOST' ? lostSummary(allowed.lostReason, null) : stageSummary(lead.stage.name, to.name),
      meta: { fromStageId: lead.stageId, toStageId: to.id, kind: to.kind, afterCall: outcome },
    });
    return true;
  });

  if (moved) await queueConversions(studioId, [{ clientId: id, toStageId: to.id }]);
  return moved ? { ok: true } : { ok: false, error: 'Someone moved this lead just now. Nothing was saved; refresh and log the call again.' };
}

/** The timeline line: "Spoke to them · Interested, Wants a site visit · 6 min — the note". */
function pickedSummary(outcome: CallOutcomeId, note: string | null | undefined, picked: { reactions: CallReactionId[]; minutes: number | null } | null | undefined): string {
  if (!picked) return contactSummary(outcome, note);
  const line = reactionLine(picked.reactions, picked.minutes);
  const base = contactSummary(outcome, null);
  const tidy = note?.trim();
  return `${base}${line ? ` · ${line}` : ''}${tidy ? ` — ${tidy}` : ''}`;
}

/**
 * How many calls have been logged on this lead (the Log call sheet's
 * "attempt N"). Read through the same lead scope as the lead itself, so a
 * salesperson can only count calls on a lead they may open; 0 otherwise.
 */
export async function callAttempts(id: string): Promise<number> {
  const scope = await myLeadScope();
  const studioId = scope?.studioId ?? null;
  if (!studioId) return 0;
  try {
    const lead = await prisma.studioClient.findFirst({ where: { AND: [scope?.leads ?? { id: { in: [] } }, { id, studioId }] }, select: { id: true } });
    if (!lead) return 0;
    return await prisma.studioClientEvent.count({ where: { studioId, clientId: id, kind: 'CONTACTED' } });
  } catch {
    return 0;
  }
}

/**
 * "tomorrow", "Friday", "3 Oct".
 *
 * A date on a task nobody has to decode. Within the week the weekday is what
 * people actually plan by; beyond it, the date is.
 */
/**
 * "today", "tomorrow", a weekday or a date, counted in India calendar days:
 * a call two hours away is today, not tomorrow, on a server that runs in UTC.
 */
export function dueWord(due: Date, now: Date): string {
  const days = Math.round((Date.parse(`${istDay(due)}T00:00:00Z`) - Date.parse(`${istDay(now)}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return due.toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' });
  return due.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}

/**
 * Delete, reversibly.
 *
 * A lead list is somebody's work, and an instant permanent delete is a button
 * that gets pressed once and regretted for a year. Thirty days, with the erase
 * date shown on the row.
 *
 * Refused outright for a client carrying quotations or projects. Those rows
 * reference this one, and a soft delete would leave a quotation pointing at
 * somebody who is invisible everywhere in the interface — which is how a
 * studio ends up unable to explain a document it sent.
 */
export async function binClients(ids: string[]): Promise<Result> {
  /* Sales roles (owner, 22 Oct 2026): `lead.delete`, and only leads they can see. Was `myStudioId()`. */
  const scope = await scopeFor('lead.delete');
  const studioId = scope?.studioId ?? null;
  if (!scope || !studioId) return { ok: false, error: await refusalForMe('Your role does not include deleting leads.') };
  if (ids.length === 0) return { ok: false, error: 'Nothing selected.' };
  const fence = scope.leads;

  try {
    const attached = await prisma.studioClient.findMany({
      where: {
        AND: [fence, { OR: [{ quotes: { some: {} } }, { projects: { some: {} } }] }],
        id: { in: ids },
        studioId,
      },
      select: { name: true },
      take: 3,
    });

    if (attached.length > 0) {
      const names = attached.map((a) => a.name).join(', ');
      return {
        ok: false,
        error: `${names} ${attached.length === 1 ? 'has' : 'have'} quotations or projects. Those cannot be deleted.`,
      };
    }

    const targets = await prisma.studioClient.findMany({
      where: { AND: [fence, { id: { in: ids }, studioId, deletedAt: null }] },
      select: { id: true },
    });

    const { count } = await prisma.studioClient.updateMany({
      where: { AND: [fence, { id: { in: targets.map((t) => t.id) }, studioId, deletedAt: null }] },
      data: { deletedAt: new Date() },
    });
    if (count === 0) return { ok: false, error: 'None of those are yours.' };

    /* Recorded even though the row is now invisible. The bin is reversible,
       so a restored client has to be able to show that it was deleted on the
       14th and brought back on the 16th — which is exactly the sequence
       somebody will later want to explain. */
    await recordMany(
      targets.map((t) => ({
        studioId,
        clientId: t.id,
        kind: 'BINNED' as const,
        summary: `Deleted — erased automatically after ${BIN_DAYS} days`,
      })),
    );

    return { ok: true };
  } catch (error) {
    return saveFailed('binClients', error);
  }
}

export async function restoreClients(ids: string[]): Promise<Result> {
  const scope = await scopeFor('lead.delete');
  const studioId = scope?.studioId ?? null;
  if (!scope || !studioId) return { ok: false, error: await refusalForMe('Your role does not include the bin.') };
  if (ids.length === 0) return { ok: false, error: 'Nothing selected.' };
  const fence = scope.leads;

  try {
    const targets = await prisma.studioClient.findMany({
      where: { AND: [fence, { id: { in: ids }, studioId, deletedAt: { not: null } }] },
      select: { id: true },
    });

    const { count } = await prisma.studioClient.updateMany({
      where: { AND: [fence, { id: { in: targets.map((t) => t.id) }, studioId, deletedAt: { not: null } }] },
      data: {
        deletedAt: null,
        /* Cleared, or a restored card comes back still pointing at the one it
           was merged into — two live rows, one of them claiming to be a
           redirect to the other.
           
           Worth being plain about what this does and does not undo: the card
           and its own history come back, but the quotations and projects that
           moved during the merge do NOT return, because they now belong to
           the surviving card and pulling them back would break whatever has
           been done with them since. `merge.ts` records both sides, so the
           account of what went where survives either way. */
        mergedIntoId: null,
      },
    });
    if (count === 0) return { ok: false, error: 'Nothing to restore.' };

    await recordMany(
      targets.map((t) => ({
        studioId,
        clientId: t.id,
        kind: 'RESTORED' as const,
        summary: 'Brought back out of the bin',
      })),
    );

    return { ok: true };
  } catch (error) {
    return saveFailed('restoreClients', error);
  }
}

/** Gone for good, now rather than in thirty days. */
export async function eraseClients(ids: string[]): Promise<Result> {
  const scope = await scopeFor('lead.delete');
  const studioId = scope?.studioId ?? null;
  if (!scope || !studioId) return { ok: false, error: await refusalForMe('Your role does not include the bin.') };
  if (ids.length === 0) return { ok: false, error: 'Nothing selected.' };

  try {
    // Only ever from the bin. Erasing straight off the board would make the
    // thirty days meaningless — somebody would wire a delete button to this
    // one afternoon and the safety net would quietly be gone.
    const { count } = await prisma.studioClient.deleteMany({
      where: { AND: [scope.leads, { id: { in: ids }, studioId, deletedAt: { not: null } }] },
    });
    if (count === 0) return { ok: false, error: 'Nothing to erase.' };
    return { ok: true };
  } catch (error) {
    return saveFailed('eraseClients', error);
  }
}

export interface BinnedRow {
  id: string;
  name: string;
  phone: string | null;
  deletedAt: Date;
  /** When it goes for good. */
  erasesOn: Date;
  daysLeft: number;
}

export async function myBin(): Promise<BinnedRow[]> {
  const scope = await scopeFor('lead.delete');
  const studioId = scope?.studioId ?? null;
  if (!scope || !studioId) return [];

  try {
    const rows = await prisma.studioClient.findMany({
      where: { AND: [scope.leads, { studioId, deletedAt: { not: null } }] },
      orderBy: { deletedAt: 'desc' },
      select: { id: true, name: true, phone: true, deletedAt: true },
      take: 400,
    });

    const now = Date.now();

    return rows.map((row) => {
      const deletedAt = row.deletedAt!;
      const erasesOn = new Date(deletedAt);
      erasesOn.setDate(erasesOn.getDate() + BIN_DAYS);

      return {
        id: row.id,
        name: row.name,
        phone: row.phone,
        deletedAt,
        erasesOn,
        // Rounded up, so a row erasing tonight reads "1 day left" rather than
        // "0 days left" while it is still restorable.
        daysLeft: Math.max(0, Math.ceil((erasesOn.getTime() - now) / 86_400_000)),
      };
    });
  } catch (error) {
    console.error('[studio-practice] myBin failed', error);
    return [];
  }
}

// ── Import, and search ─────────────────────────────────────────

/**
 * The import's dry run (leads at scale): how many of these phone numbers
 * are already on the studio's list, bin included — the same rule the write
 * uses. Read a thousand at a time; nothing is written.
 */
export async function countExistingPhones(phones: string[]): Promise<number> {
  /* `lead.import` (sales roles, owner 22 Oct 2026); was `myStudioId()`. */
  const scope = await scopeFor('lead.import');
  const studioId = scope?.studioId ?? null;
  if (!studioId) return 0;
  const unique = [...new Set(phones.filter((p) => typeof p === 'string' && /^\d{10}$/.test(p)))].slice(0, 60_000);
  let found = 0;
  try {
    for (let i = 0; i < unique.length; i += 1000) {
      const rows = await prisma.studioClient.findMany({
        where: { studioId, phone: { in: unique.slice(i, i + 1000) } },
        select: { phone: true },
        distinct: ['phone'],
      });
      found += rows.length;
    }
  } catch (error) {
    console.error('[studio-practice] countExistingPhones failed', error);
  }
  return found;
}

export interface ImportResult {
  ok: true;
  written: number;
  /** Already in the database with the same phone. Left alone. */
  alreadyHere: number;
}

/**
 * Write an agreed import plan.
 *
 * Everything arrives **unassigned**, which is the point of the pool: two
 * hundred rows land in one place and get shared out deliberately, rather than
 * all silently becoming the importer's problem.
 *
 * Duplicates are skipped, never merged. A merge needs a rule about which
 * version of a name or a note wins, and getting that rule wrong quietly
 * overwrites somebody's work — so the safe thing is to leave the existing row
 * exactly as it is and say how many were left.
 */
export async function importClients(
  rows: ImportRow[],
  /**
   * Where this batch came from, chosen on the import screen.
   *
   * Defaults to OTHER so the old call shape still works, but the screen now
   * asks — a studio importing two years of Instagram enquiries as OTHER
   * loses the only fact the analytics page needs from them.
   *
   * ONE_INTERIORS is refused the same way `addClient` refuses it: a studio
   * cannot mark its own spreadsheet as leads we sent.
   */
  source: ClientSourceName = IMPORT_SOURCE,
  /** One of the studio's own source names (Studio OS Phase 1); the source is then OTHER. */
  leadSourceId?: string | null,
): Promise<ImportResult | { ok: false; error: string }> {
  /* `lead.import` (sales roles, owner 22 Oct 2026); was `myStudioId()`. An
     importer who gives leads across the studio (or owner, PM) fills the
     studio pool; anyone else fills their own team pool, to hand out. */
  const scope = await scopeFor('lead.import');
  const studioId = scope?.studioId ?? null;
  if (!scope || !studioId) return { ok: false, error: await refusalForMe('Your role does not include importing leads.') };
  if (rows.length === 0) return { ok: false, error: 'Nothing to import.' };
  const importPool = hasSalesRole(scope.member) && reachOf(scope.member.sales, 'leads.pool') !== 'all' ? scope.member.id : null;
  if (rows.length > 5000) {
    return { ok: false, error: 'That is more than five thousand rows. Split the file.' };
  }

  const stageId = await intakeStageId();
  if (!stageId) {
    return { ok: false, error: 'Your pipeline has no intake column. Settings → Pipeline.' };
  }

  try {
    // Deleted rows count as present. Importing a list that re-creates somebody
    // the studio deleted last week would undo that decision without saying so.
    // Read in batches of a thousand numbers (leads at scale): a 26,000-row
    // file arrives as many calls, and one `IN` of thousands is slow.
    const phones = [...new Set(rows.map((r) => r.phone).filter((p): p is string => p !== null))];
    const here = new Set<string>();
    for (let i = 0; i < phones.length; i += 1000) {
      const batch = phones.slice(i, i + 1000);
      const existing = await prisma.studioClient.findMany({
        where: { studioId, phone: { in: batch } },
        select: { phone: true },
      });
      for (const e of existing) if (e.phone) here.add(e.phone);
    }

    const fresh = rows.filter((r) => !r.phone || !here.has(r.phone));

    if (fresh.length === 0) {
      return { ok: true, written: 0, alreadyHere: rows.length };
    }

    /* Free's open-lead limit (owner, 24 Nov 2026): the whole file or none of it, never a silent half. */
    const room = await leadRoom(studioId, fresh.length);
    if (!room.ok) return room;

    const fields = await myFields();
    const ownSource = leadSourceId
      ? await prisma.studioLeadSource.findFirst({ where: { id: leadSourceId, studioId }, select: { id: true } })
      : null;

    /* Written 500 at a time, each batch handing back its ids so every
       imported lead gets its first timeline line — an imported lead with a
       blank history looks like a lead nobody ever did anything about. */
    let written = 0;
    for (let i = 0; i < fresh.length; i += 500) {
      const batch = fresh.slice(i, i + 500);
      const made = await prisma.studioClient.createManyAndReturn({
        data: batch.map((r) => ({
          studioId,
          stageId,
          name: r.name,
          phone: r.phone,
          email: r.email,
          society: r.society,
          locality: r.locality,
          config: r.config,
          notes: r.notes,
          source: ownSource ? 'OTHER' : source === 'ONE_INTERIORS' ? 'OTHER' : source,
          leadSourceId: ownSource?.id ?? null,
          sourceNote: IMPORT_NOTE,
          // The studio's own fields, where a column was mapped to one; a value that
          // does not fit its field (a word in a number) is left out, not guessed.
          fields: r.custom ? cleanValues(fields, r.custom).values : {},
          // Unassigned on purpose. See the note above.
          assignedToId: null,
          poolTeamId: importPool,
        })),
        skipDuplicates: true,
        select: { id: true },
      });
      written += made.length;
      await recordMany(
        made.map((w) => ({
          studioId,
          clientId: w.id,
          kind: 'CREATED' as const,
          summary: createdSummary('imported', source),
        })),
      );
    }

    return { ok: true, written, alreadyHere: rows.length - written };
  } catch (error) {
    return saveFailed('importClients', error);
  }
}

export interface FoundClient {
  id: string;
  name: string;
  phone: string | null;
  society: string | null;
  stageName: string;
  assignedToName: string | null;
}

/**
 * Find somebody by name, phone or society.
 *
 * The phone search strips non-digits from the query, because a studio owner
 * looking somebody up types the number the way it is written on a card —
 * `98765 43210` — and the column holds `9876543210`.
 *
 * Deleted clients are excluded. Somebody searching for a name they deleted
 * should find nothing here and go to the bin, rather than find a row that
 * behaves oddly everywhere else.
 */
/**
 * One client, for the detail page.
 *
 * Scoped by `studioId` from the session, so an id guessed or pasted from
 * somewhere else simply returns null rather than 403ing — a 403 would confirm
 * the row exists, which is the enumeration leak AxLeads' scope module refuses
 * for the same reason.
 *
 * `LISTED` rather than `LIVE`: the sample lead has a detail page like anything
 * else, because a studio poking at the sample to see how the product works is
 * the sample doing its job.
 */
export async function clientById(id: string): Promise<ClientRow | null> {
  const scope = await myLeadScope();
  const studioId = scope?.studioId ?? null;
  if (!studioId) return null;

  try {
    const row = await prisma.studioClient.findFirst({
      where: { AND: [scope?.leads ?? { id: { in: [] } }, { id, studioId, ...LISTED }] },
      include: {
        stage: { select: { id: true, name: true, kind: true, colour: true } },
        assignedTo: { select: { id: true, user: { select: { name: true, email: true } } } },
        quotes: { select: { id: true, lines: { select: { amountPaise: true } } } },
        leadSource: { select: { name: true } },
      },
    });
    if (!row) return null;

    const quoted = row.quotes.reduce(
      (sum, q) => sum + q.lines.reduce((s, l) => s + fromDb(l.amountPaise), 0),
      0,
    );

    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      email: row.email,
      society: row.society,
      address: row.address,
      locality: row.locality,
      config: row.config,
      carpetSqft: row.carpetSqft,
      source: row.source as ClientSourceName,
      sourceNote: row.sourceNote,
      stageId: row.stage.id,
      stageName: row.stage.name,
      stageKind: row.stage.kind as StageKindName,
      stageColour: row.stage.colour,
      lostReason: row.lostReason as LostReasonName | null,
      nextAction: row.nextAction,
      nextActionOn: row.nextActionOn,
      fromMarketplace: row.briefId !== null || row.introductionId !== null,
      notes: row.notes,
      quoteCount: row.quotes.length,
      quotedPaise: row.quotes.length > 0 ? quoted : null,
      isDemo: row.isDemo,
      assignedToId: row.assignedToId,
      poolTeamId: row.poolTeamId,
      assignedToName: row.assignedTo ? personName(row.assignedTo.user) : null,
      lastContactedAt: row.lastContactedAt,
      fields: readValues(row.fields),
      updatedAt: row.updatedAt,
      createdAt: row.createdAt,
      ...salesColumns(row),
    };
  } catch (error) {
    console.error('[studio-practice] clientById failed', error);
    return null;
  }
}

export async function findClients(query: string): Promise<FoundClient[]> {
  const scope = await myLeadScope();
  const studioId = scope?.studioId ?? null;
  if (!studioId) return [];

  const q = query.trim();
  if (q.length < 2) return [];

  const digits = phoneSearchDigits(q);

  try {
    const rows = await prisma.studioClient.findMany({
      where: {
        /* AND, never a spread: a team reach is itself an OR (sales roles, 22 Oct 2026). */
        AND: [scope?.leads ?? { id: { in: [] } }],
        studioId,
        deletedAt: null,
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { society: { contains: q, mode: 'insensitive' } },
          ...(digits ? [{ phone: { contains: digits } }] : []),
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        name: true,
        phone: true,
        society: true,
        stage: { select: { name: true } },
        assignedTo: { select: { user: { select: { name: true, email: true } } } },
      },
    });

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      society: r.society,
      stageName: r.stage.name,
      assignedToName: r.assignedTo ? personName(r.assignedTo.user) : null,
    }));
  } catch (error) {
    console.error('[studio-practice] findClients failed', error);
    return [];
  }
}

/**
 * Quoted value and quotation count per client, in two grouped queries.
 *
 * Scoped by `studioId` as well as by the ids, because an id list assembled
 * from a previous query is still a list of ids — and the rule in this
 * codebase is that the tenant scope goes on the query, not on the reasoning
 * about the query. `tests/tenant-scope.test.ts` enforces it.
 *
 * Returns empty maps rather than throwing. A board that renders without the
 * value column is a board; a board that 500s because an aggregate failed is
 * not.
 */
async function quotedPerClient(
  studioId: string,
  clientIds: string[],
): Promise<{ totals: Map<string, number>; counts: Map<string, number> }> {
  const totals = new Map<string, number>();
  const counts = new Map<string, number>();
  if (clientIds.length === 0) return { totals, counts };

  try {
    const quotes = await prisma.studioQuote.findMany({
      where: { studioId, clientId: { in: clientIds } },
      select: { id: true, clientId: true },
    });
    if (quotes.length === 0) return { totals, counts };

    const byQuote = new Map(quotes.map((q) => [q.id, q.clientId]));

    for (const quote of quotes) {
      if (!quote.clientId) continue;
      counts.set(quote.clientId, (counts.get(quote.clientId) ?? 0) + 1);
    }

    /* One SUM per quotation, done by Postgres, rather than every line of
       every quotation crossing the wire to be added up here. */
    const sums = await prisma.studioQuoteLine.groupBy({
      by: ['quoteId'],
      where: { quoteId: { in: quotes.map((q) => q.id) } },
      _sum: { amountPaise: true },
    });

    for (const row of sums) {
      const clientId = byQuote.get(row.quoteId);
      if (!clientId) continue;
      totals.set(clientId, (totals.get(clientId) ?? 0) + fromDb(row._sum.amountPaise ?? BigInt(0)));
    }
  } catch (error) {
    console.error('[studio-practice] quotedPerClient failed', error);
  }

  return { totals, counts };
}
