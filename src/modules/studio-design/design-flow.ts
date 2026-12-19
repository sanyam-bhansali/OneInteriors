import 'server-only';

/**
 * The design phase's writes (Studio OS Phase 2, docs/studio-os/PHASE-2-DESIGN.md):
 * picking the designer, ticking and moving design steps, the mood board,
 * site visits, measurements, drawings and the client's answers, the design
 * final and closing the design, and the studio's design steps template.
 * Rules in rules.ts and template.ts; reads in store.ts.
 *
 * Easy, not automatic: every write here is somebody's decision. The only
 * things that happen by themselves are the customer's notice when something
 * is shared with them (push, else email; never WhatsApp: notify/service.ts)
 * and, as everywhere in the step tracker, the DESIGN stage showing done when
 * its last in-scope step is ticked (project/stage-settle.ts).
 *
 * Access (studio/roles.ts, checked here through `memberOnProject` on every
 * call): design work (`design.work`) — the owner, the PM on the project, the
 * designer on it; picking the designer and closing the design
 * (`design.assign`) — the owner and the PM; editing a step's who, file and
 * gate, and applying the studio's steps to an older project (`plan.edit`);
 * the studio's design steps (`design.template`) — the owner. The client's
 * answer to a drawing is theirs: the owner of the brief, not family.
 *
 * Every write is one transaction with its `HomeProjectEvent`.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { notify, notifyStudio } from '@/modules/notify/service';
import { docPathBelongsTo, projectDocExists, projectDocTicket, storeProjectDoc } from '@/modules/storage/project-docs';
import { checkUpload, finalsOf, handoverMissing, isDocType, isHandoverDocsStep, markFinalWarning, type DocType } from './documents';
import { currentMember, memberOnProject } from '@/modules/studio/access';
import { can, needsAssignment } from '@/modules/studio/roles';
import { dedupeKey, recordEvent, recordEventOnce, type EventPayload, type ProjectActor } from '@/modules/project/events';
import { shiftStepsWithStage } from '@/modules/project/stage-settle';
import { planMove, type RuleStage, type StageKind } from '@/modules/project/project-rules';
import { mayApproveHold } from '@/modules/studio-hold/rules';
import { canSupersede } from '@/modules/project/locker-rules';
import { settleStageAfterTicks } from '@/modules/project/stage-settle';
import { applyPhaseEvent } from '@/modules/project/lifecycle';
import { calendarOf, dayFromDb, dayToDb, daysBetween, isDay, istDay, istTime, onWorkingDay, shiftWorkingDays, workingDaysBetween, type StudioCalendar } from '@/modules/project/working-days';
import { readSignedStages } from '@/modules/portal/payments';
import { formatINR } from '@/lib/money';
import { restageOnTotal } from './restage';
import { restageKeepingGst } from '@/modules/project/project-gst';
import { designStepsFor, type PlanItem } from '@/modules/portal/quote-to-plan';
import { ROOM_KEYS, type RoomKey } from '@/modules/prepare/rooms';
import { elementBySlug } from '@/modules/prepare/catalogue';
import { seedBoard } from '@/modules/prepare/board';
import type { BudgetTier, StyleTag } from '@/modules/brief/types';
import { copyQuote, quotesToCompareInStudio, totalsFor } from '@/modules/studio-quote/quotes';
import { compareToIssued } from '@/modules/studio-quote/revision';
import {
  applyRefusal,
  asksApproval,
  checkAnswer,
  checkDesignTick,
  isAgreementStep,
  checkDoneOn,
  checkMeasurements,
  checkVisit,
  DELAY_NOTE_MAX,
  DESIGN_KINDS,
  gateOf,
  isDelayReasonKey,
  approvalKindOfDrawing,
  chainLocks,
  checkTask,
  designWeights,
  isDesignKind,
  linkedDays,
  rechainDays,
  checkUntickReason,
  lateTickPlanUndo,
  readTickUndo,
  untickStepMoves,
  lateTickCheck,
  planStepMove,
  ROOM_MAX,
  sideOfReason,
  VISIT_NOTE_MAX,
  type MeasureInput,
} from './rules';
import { bhkOf, checkDesignTemplate, isResponsible, PRE_EXECUTION_GROUP, readDesignTemplate } from './template';
import { GATE_SELECT, gateStagesOf } from './store';
import { projectCalendar, projectOnHold, settleDesignPhase, shiftAfterLateTick, tickApprovalStep, type TickShift } from './step-settle';
import { announcePreExecution } from './pre-execution-alert';

export type DesignResult = { ok: true; message: string; id?: string } | { ok: false; error: string };

class Refused extends Error {}

const GONE = 'That step is not on this plan any more. Reload the page.';
const MOOD_NOTE_MAX = 300;
const TITLE_MAX = 100;
const MOOD_ITEMS_MAX = 24;

/** The customer to tell, the studio's name, and the DESIGN stage. */
async function projectFacts(projectId: string) {
  return prisma.homeProject.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      cancelledAt: true,
      introduction: { select: { studioId: true, studio: { select: { tradeName: true } }, brief: { select: { id: true, userId: true } } } },
      stages: { where: { kind: 'DESIGN' }, take: 1, select: { id: true, plannedStart: true, plannedEnd: true } },
    },
  });
}

const tell = (userId: string | null | undefined, studio: string, title: string) => {
  if (userId) void notify(userId, { kind: 'design', studio, title });
};

// ── The designer ──────────────────────────────────────────────

/**
 * Picks (or clears) the project's designer: an active designer, PM or owner
 * of the studio. They go on the project's team, so they can open it; a
 * designer who is replaced comes off it (they were only on it to design).
 */
export async function assignDesigner(projectId: string, memberId: string | null): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.assign');
  if (!check.ok) return check;
  const p = await prisma.homeProject.findUnique({
    where: { id: projectId },
    select: { designerId: true, designer: { select: { id: true, role: true } } },
  });
  if (!p) return { ok: false, error: 'That project is not one of yours.' };
  const target = memberId
    ? await prisma.studioMember.findFirst({
        where: { id: memberId, studioId: check.member.studioId, status: 'ACTIVE', role: { in: ['DESIGNER', 'PM', 'OWNER'] } },
        select: { id: true, role: true, user: { select: { name: true } } },
      })
    : null;
  if (memberId && !target) return { ok: false, error: 'Pick a designer from your team. Add one in Settings, Team.' };
  if ((p.designerId ?? null) === (target?.id ?? null)) return { ok: true, message: 'No change.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeProject.update({ where: { id: projectId }, data: { designerId: target?.id ?? null } });
    if (target && needsAssignment(target.role)) {
      const onIt = await tx.studioProjectMember.findUnique({ where: { homeProjectId_memberId: { homeProjectId: projectId, memberId: target.id } }, select: { id: true } });
      if (!onIt) await tx.studioProjectMember.create({ data: { homeProjectId: projectId, memberId: target.id } });
    }
    if (p.designer && p.designer.id !== target?.id && p.designer.role === 'DESIGNER') {
      await tx.studioProjectMember.deleteMany({ where: { homeProjectId: projectId, memberId: p.designer.id } });
    }
    await recordEvent(tx, { projectId, type: 'designer.assigned', actor, refId: target?.id ?? null, payload: { cleared: !target } });
  });
  return { ok: true, message: target ? `${target.user.name || 'They'} ${target.user.name ? 'is' : 'are'} the designer now, and can open this project.` : 'No designer on this project now.' };
}

// ── Design steps ──────────────────────────────────────────────


/** A design step as stored, from the plan: its who, file, gate, days, effort, approval and to-dos. */
export function designItemData(stageId: string, st: PlanItem): Prisma.HomeChecklistItemUncheckedCreateInput {
  return {
    stageId,
    room: st.room,
    label: st.label,
    sortOrder: st.sortOrder,
    weightBp: st.weightBp,
    inScope: st.inScope,
    plannedOn: st.plannedOn,
    firstPlannedOn: st.plannedOn,
    responsible: st.responsible ?? null,
    needsDocument: st.needsDocument === true,
    gatePayment: st.gatePayment ?? null,
    gapDays: st.gapDays ?? null,
    customerMilestone: st.customerMilestone === true,
    effortMin: st.effortMin ?? null,
    approvalKind: st.approvalKind ?? null,
    ...(st.tasks && st.tasks.length ? { tasks: { create: st.tasks.map((label, k) => ({ label, sortOrder: k })) } } : {}),
  };
}

/** Signed in the app, or recorded as signed on paper: the client agreement, or the older in-app sign-off of it. */
async function agreementSignedOn(projectId: string, studioId: string): Promise<boolean> {
  const [a, s] = await Promise.all([
    prisma.clientAgreement.count({ where: { projectId, studioId, status: 'SIGNED' } }),
    prisma.homeQuoteSignoff.count({ where: { projectId, kind: 'AGREEMENT', signedAt: { not: null } } }),
  ]);
  return a + s > 0;
}

const STEP_SELECT = {
  id: true,
  label: true,
  responsible: true,
  inScope: true,
  doneAt: true,
  plannedOn: true,
  needsDocument: true,
  gatePayment: true,
  stageId: true,
} as const;

/**
 * Ticks a design step: its payment recorded, its file attached when it needs
 * one (filed in the locker — only the team sees it unless "show the client"),
 * an optional sentence for the team. The stage shows done when its last
 * in-scope step is ticked.
 */
export async function tickDesignStep(
  projectId: string,
  stepId: string,
  /* `doneOn`: the day it was really done, when not today (owner, 13 Nov 2026: "2D layout was done on 5th … it will take today's date"). */
  input: { note?: unknown; share?: unknown; reason?: unknown; reasonNote?: unknown; doneOn?: unknown },
  file: File | null,
  now = new Date(),
  /* A drawing uploaded straight to storage (up to 50 MB; owner, 12 Nov 2026: a working drawing over 4 MB broke the tick): its path, checked here. */
  uploaded: { path: string; name: string; bytes: number; type: string } | null = null,
): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const p = await prisma.homeProject.findUnique({
    where: { id: projectId },
    select: {
      ...GATE_SELECT,
      introduction: { select: { studio: { select: { tradeName: true } }, brief: { select: { userId: true } } } },
      stages: { where: { kind: 'DESIGN' }, take: 1, select: { id: true, items: { where: { id: stepId }, select: STEP_SELECT } } },
    },
  });
  const step = p?.stages[0]?.items[0];
  if (!p || !step) return { ok: false, error: GONE };
  const today = istDay(now);
  const doneDay = checkDoneOn(input.doneOn, today);
  if (!doneDay.ok) return doneDay;
  const doneOn = doneDay.day;
  // Today's tick keeps its moment; an earlier day is filed at noon that day.
  const doneAt = doneOn === today ? now : istTime(doneOn, '12:00');
  const note = typeof input.note === 'string' ? input.note.replace(/\r\n/g, '\n').trim() : '';
  const hasFile = Boolean(file && file.size > 0) || uploaded !== null;
  // The step waits on its own payment, or on an earlier step's (DESIGN-PROCESS-PLAN.md Decision 5).
  const gateStages = gateStagesOf(p);
  const all = await prisma.homeChecklistItem.findMany({ where: { stageId: step.stageId }, orderBy: { sortOrder: 'asc' }, select: { id: true, gatePayment: true, doneAt: true, inScope: true } });
  const waitingOn = chainLocks(all.map((i) => ({ gatePayment: i.gatePayment, done: i.doneAt !== null, inScope: i.inScope })), gateStages)[all.findIndex((i) => i.id === step.id)] ?? null;
  const gate = waitingOn ? ({ open: false, payment: waitingOn } as const) : gateOf(step.gatePayment, gateStages);
  const agreementSigned = isAgreementStep(step.label) && (await agreementSignedOn(projectId, check.member.studioId));
  const ok = checkDesignTick({ done: step.doneAt !== null, inScope: step.inScope, needsDocument: step.needsDocument, label: step.label, responsible: step.responsible }, gate, hasFile, note, agreementSigned);
  if (!ok.ok) return ok;
  // The handover documentation step needs the handover pack (DESIGN-PROCESS-PLAN.md §3.5).
  if (isHandoverDocsStep(step.label)) {
    const docs = await prisma.homeDocument.findMany({
      where: { projectId, deletedAt: null, designKind: { not: null } },
      select: { id: true, designKind: true, room: true, version: true, supersedesId: true, sharedAt: true, createdAt: true, markedFinalAt: true },
    });
    const reviews = await prisma.homeDesignReview.findMany({ where: { projectId }, orderBy: { at: 'asc' }, select: { documentId: true, verdict: true } });
    const last = new Map<string, 'APPROVED' | 'CHANGES'>();
    for (const r of reviews) last.set(r.documentId, r.verdict);
    const missing = handoverMissing(
      finalsOf(
        docs
          .filter((d) => isDocType(d.designKind))
          .map((d) => ({ id: d.id, type: d.designKind as DocType, room: d.room, version: d.version, supersedesId: d.supersedesId, shared: d.sharedAt !== null, answer: last.get(d.id) ?? null, at: d.createdAt, markedFinal: d.markedFinalAt !== null })),
      ),
    );
    if (missing.length) return { ok: false, error: `The handover pack is not complete yet: ${missing.join(', ')}. Upload them and mark each one final, then tick.` };
  }
  // A late step says why (DESIGN-PROCESS-PLAN.md Decision 6); filed on the Delays list.
  const plannedDay = step.plannedOn ? dayFromDb(step.plannedOn) : null;
  // On hold (owner, 12 Nov 2026): nothing is late; the hold moves the dates when it is taken off.
  // A re-tick after an untick asks again: the untick undid what the first tick did (owner, 12 Nov 2026).
  const held = await projectOnHold(prisma, projectId);
  const cal = await projectCalendar(prisma, projectId);
  const late = held ? ({ ok: true, delay: null } as const) : lateTickCheck({ plannedOn: plannedDay, responsible: step.responsible }, doneOn, input.reason, cal);
  if (!late.ok) return late;
  const reasonNote = typeof input.reasonNote === 'string' ? input.reasonNote.trim() : '';
  if (reasonNote.length > DELAY_NOTE_MAX) return { ok: false, error: `Keep the note under ${DELAY_NOTE_MAX} characters.` };
  let stored: { path: string } | null = null;
  let meta: { name: string; type: string; bytes: number } | null = null;
  if (uploaded) {
    if (!docPathBelongsTo(uploaded.path, projectId)) return { ok: false, error: 'That upload is not for this project. Try again.' };
    if (!(await projectDocExists(uploaded.path))) return { ok: false, error: 'The file did not finish uploading. Try again.' };
    stored = { path: uploaded.path };
    meta = { name: uploaded.name, type: uploaded.type, bytes: uploaded.bytes };
  } else if (file && file.size > 0) {
    const s = await storeProjectDoc(projectId, file);
    if (!s.ok) return s;
    stored = s;
    meta = { name: file.name, type: file.type, bytes: file.size };
  }
  const share = input.share === true || input.share === 'true' || input.share === 'on';
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  let shift = null as TickShift | null;
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      let docId: string | null = null;
      let undo: Record<string, unknown> = {};
      if (stored && meta) {
        const doc = await tx.homeDocument.create({
          data: {
            projectId,
            kind: 'DRAWINGS',
            title: step.label.slice(0, TITLE_MAX),
            storageKey: stored.path,
            originalName: meta.name.slice(0, 200),
            contentType: meta.type,
            bytes: meta.bytes,
            uploadedById: check.member.userId,
            byStudio: true,
            sharedAt: share ? now : null,
            designKind: 'WORKING',
          },
          select: { id: true },
        });
        docId = doc.id;
        await recordEvent(tx, { projectId, type: 'document.filed', actor, refId: doc.id, payload: { kind: 'DRAWINGS', version: 1, shared: share } });
        if (share) await recordEvent(tx, { projectId, type: 'document.shared', actor, refId: doc.id, payload: { version: 1 } });
      }
      const { count } = await tx.homeChecklistItem.updateMany({
        where: { id: step.id, doneAt: null, inScope: true },
        data: { doneAt, doneById: check.member.userId, doneSource: 'TICK', doneNote: note || null, doneDocumentId: docId },
      });
      if (count !== 1) throw new Refused('Already ticked.');
      if (late.delay && plannedDay) {
        const delay = await tx.homeStepDelay.create({
          data: { projectId, stepId: step.id, fromDate: dayToDb(plannedDay), toDate: dayToDb(doneOn), side: late.delay.side, reason: late.delay.reason, note: reasonNote || null, byId: check.member.userId },
          select: { id: true },
        });
        shift = await shiftAfterLateTick(tx, { projectId, stepId: step.id, label: step.label, side: late.delay.side, today, doneDay: doneOn, byId: check.member.userId, actor, now });
        // What it moved, so an untick can put it back (owner, 12 Nov 2026).
        undo = { lateDays: late.delay.days, side: late.delay.side, delayId: delay.id, shift: { ...shift } };
      } else if (!held && plannedDay && plannedDay > doneOn) {
        // Done before its day (owner, 12 Nov 2026): the later steps, the design's end and handover come forward.
        shift = await shiftAfterLateTick(tx, { projectId, stepId: step.id, label: step.label, side: 'EARLY', today, doneDay: doneOn, byId: check.member.userId, actor, now });
        if (shift.days !== 0) undo = { side: 'EARLY', shift: { ...shift } };
      }
      await recordEvent(tx, { projectId, type: 'design.ticked', actor, refId: step.id, at: now, payload: { file: docId !== null, ...(doneOn !== today ? { doneOn } : {}), ...undo } as EventPayload });
      const settled = await settleStageAfterTicks(tx, projectId, step.stageId, actor, now);
      await settleDesignPhase(tx, projectId, actor, now);
      return settled;
    });
    const movedWords = !late.delay && shift && shift.days < 0
      ? ` Done early: the steps after it, the design's end and handover came forward ${-shift.days} day${shift.days === -1 ? '' : 's'}.`
      : late.delay
      ? ` ${shift?.movedSteps.length ? 'The steps after it, the' : 'The'} design's end and handover moved ${late.delay.days} day${late.delay.days === 1 ? '' : 's'} later${late.delay.side === 'CLIENT' ? ": the client's delay, not counted as ours" : ''}.`
      : '';
    if (share && stored) tell(p.introduction.brief.userId, p.introduction.studio.tradeName, step.label);
    void announcePreExecution(projectId, now);
    const onWords = doneOn !== today ? ` Done on ${doneOn.slice(8)}/${doneOn.slice(5, 7)}.` : '';
    return { ok: true, message: `Ticked: ${step.label}.${onWords}${movedWords}${outcome === 'mark-done' ? ' Every design step is done: design shows finished.' : ''}` };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message };
    throw e;
  }
}

/**
 * Unticks a design step (owner, 12 Nov 2026: "add an option to untick ticked
 * steps in design"): the owner, a PM or the design head, with a reason. It
 * undoes what the tick did: the later steps it moved go back, the design's
 * end and handover go back (filed with the same side, so the two moves
 * cancel), the delay it filed is voided (an event: delays are append-only),
 * and the client sees the step as not done. The tick's sentence and file stay
 * in the history with "unticked by" (the `design.unticked` event).
 */
export async function untickDesignStep(projectId: string, stepId: string, rawReason: unknown, now = new Date()): Promise<DesignResult> {
  const check = await memberOnProject(projectId);
  if (!check.ok) return check;
  const { member, access } = check;
  if (member.viewOnly || !(access.may('plan.edit') || mayApproveHold(member))) return { ok: false, error: 'Only the owner, a project manager or the design head unticks a step.' };
  const why = checkUntickReason(rawReason);
  if (!why.ok) return why;
  const stage = await prisma.homeProjectStage.findFirst({
    where: { projectId, kind: 'DESIGN' },
    select: { id: true, items: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, label: true, plannedOn: true, doneAt: true, doneById: true, doneNote: true, doneDocumentId: true, donePhotoId: true } } },
  });
  const step = stage?.items.find((i) => i.id === stepId);
  if (!stage || !step) return { ok: false, error: GONE };
  if (!step.doneAt) return { ok: false, error: 'This step is not ticked.' };
  const tick = await prisma.homeProjectEvent.findFirst({ where: { projectId, type: 'design.ticked', refId: step.id }, orderBy: { at: 'desc' }, select: { payload: true } });
  const undo = readTickUndo(tick?.payload);
  const actor: ProjectActor = { type: 'STUDIO', id: member.userId };
  const refused = await prisma.$transaction(async (tx) => {
    const { count } = await tx.homeChecklistItem.updateMany({
      where: { id: step.id, doneAt: { not: null } },
      data: { doneAt: null, doneById: null, doneSource: null, doneSiteLogId: null, donePhotoId: null, doneNote: null, doneDocumentId: null },
    });
    if (count !== 1) throw new Refused('Someone unticked it already. Reload the page.');
    if (undo && undo.days !== 0) {
      const steps = stage.items.map((i) => ({ id: i.id, plannedOn: i.plannedOn ? dayFromDb(i.plannedOn) : null, done: i.doneAt !== null && i.id !== step.id }));
      const cal = await projectCalendar(tx, projectId);
      for (const m of untickStepMoves(steps, undo, cal)) await tx.homeChecklistItem.update({ where: { id: m.id }, data: { plannedOn: dayToDb(m.to) } });
      if (undo.planMoved) {
        const rows = await tx.homeProjectStage.findMany({ where: { projectId }, orderBy: { sortOrder: 'asc' }, select: { id: true, kind: true, name: true, plannedStart: true, plannedEnd: true, actualEnd: true } });
        const stages: RuleStage[] = rows.map((r) => ({ id: r.id, kind: r.kind as StageKind, name: r.name, plannedStart: istDay(r.plannedStart), plannedEnd: istDay(r.plannedEnd), actualEnd: r.actualEnd ? istDay(r.actualEnd) : null }));
        const plan = lateTickPlanUndo(stages, undo.days, undo.side, cal);
        if (plan) {
          for (const sMove of plan.stages) {
            await tx.homeProjectStage.update({ where: { id: sMove.stageId }, data: { plannedStart: dayToDb(sMove.plannedStart), plannedEnd: dayToDb(sMove.plannedEnd) } });
            const was = stages.find((x) => x.id === sMove.stageId)!;
            if (was.kind !== 'DESIGN') await shiftStepsWithStage(tx, sMove.stageId, { start: was.plannedStart, end: was.plannedEnd }, { start: sMove.plannedStart, end: sMove.plannedEnd });
          }
          const reason = undo.side === 'CLIENT' ? 'CUSTOMER_CHANGE' : undo.side === 'STUDIO' ? 'STUDIO' : 'OTHER';
          const note = `“${step.label}” unticked: its ${undo.side === 'EARLY' ? 'early' : 'late'} tick's ${Math.abs(undo.days)} day${Math.abs(undo.days) === 1 ? '' : 's'} put back.`;
          let leadId: string | null = null;
          for (const r of plan.rows) {
            const row = await tx.homeProjectDateChange.create({
              data: { projectId, stageId: r.stageId, field: r.field, fromDate: dayToDb(r.from), toDate: dayToDb(r.to), reason, note, byId: member.userId, at: now },
              select: { id: true },
            });
            leadId ??= row.id;
          }
          await recordEvent(tx, { projectId, type: 'date.moved', actor, refId: leadId, payload: { stageId: plan.rows[0]!.stageId, field: plan.rows[0]!.field, days: plan.days, rows: plan.rows.length, reason, customer: undo.side === 'CLIENT', stepId: step.id, untick: true }, at: now });
        }
      }
    }
    if (undo?.delayId) await recordEventOnce(tx, { projectId, type: 'design.delay_voided', actor, refId: undo.delayId, payload: { stepId: step.id }, at: now, dedupeKey: dedupeKey('delay-voided', undo.delayId) });
    const kept = await tx.homeStepUntick.create({
      data: { projectId, stepId: step.id, reason: why.reason, tickedAt: step.doneAt!, tickedById: step.doneById, doneNote: step.doneNote, doneDocumentId: step.doneDocumentId, donePhotoId: step.donePhotoId, undoneDays: undo?.days ?? 0, byId: member.userId, at: now },
      select: { id: true },
    });
    await recordEvent(tx, { projectId, type: 'design.unticked', actor, refId: step.id, at: now, payload: { untickId: kept.id, undoneDays: undo?.days ?? 0 } });
    await settleStageAfterTicks(tx, projectId, stage.id, actor, now);
  }).then(
    () => null,
    (e: unknown) => {
      if (e instanceof Refused) return e.message;
      throw e;
    },
  );
  if (refused) return { ok: false, error: refused };
  const n = Math.abs(undo?.days ?? 0);
  const back = undo && undo.days !== 0 ? ` The dates it moved went back ${n} day${n === 1 ? '' : 's'}${undo.side === 'EARLY' ? '' : `, and its ${undo.side === 'CLIENT' ? "client's" : 'our'} delay is removed`}.` : '';
  return { ok: true, message: `Unticked: ${step.label}.${back} The client sees it as not done; its sentence and file stay in the history.` };
}

/**
 * A design step is late: its new day, and why (client side or studio side).
 * The step and every open step after it move by the same days (linked); one
 * history row for the step that moved. The plan's stage dates are not moved
 * by this: the Design tab says how far past the plan design now ends.
 */
export async function moveDesignStep(projectId: string, stepId: string, input: { to: unknown; reason: unknown; note?: unknown }, now = new Date()): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  if (!isDelayReasonKey(input.reason)) return { ok: false, error: 'Pick why it is late: on the client side or ours.' };
  const reason = input.reason;
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > DELAY_NOTE_MAX) return { ok: false, error: `Keep the note under ${DELAY_NOTE_MAX} characters.` };
  const stage = await prisma.homeProjectStage.findFirst({
    where: { projectId, kind: 'DESIGN' },
    select: { items: { orderBy: { sortOrder: 'asc' }, select: { id: true, label: true, plannedOn: true, doneAt: true, inScope: true } } },
  });
  if (!stage) return { ok: false, error: GONE };
  const steps = stage.items.filter((i) => i.inScope || i.id === stepId).map((i) => ({ id: i.id, plannedOn: i.plannedOn ? dayFromDb(i.plannedOn) : null, done: i.doneAt !== null }));
  const plan = planStepMove(steps, stepId, typeof input.to === 'string' ? input.to : '', await projectCalendar(prisma, projectId));
  if (!plan.ok) return plan;
  const moved = plan.moves[0]!;
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    for (const m of plan.moves) await tx.homeChecklistItem.update({ where: { id: m.id }, data: { plannedOn: dayToDb(m.to) } });
    await tx.homeStepDelay.create({
      data: { projectId, stepId, fromDate: dayToDb(moved.from), toDate: dayToDb(moved.to), side: sideOfReason(reason), reason, note: note || null, byId: check.member.userId, at: now },
    });
    await recordEvent(tx, { projectId, type: 'design.step_moved', actor, refId: stepId, payload: { days: plan.days, steps: plan.moves.length, side: sideOfReason(reason) }, at: now });
  });
  const label = stage.items.find((i) => i.id === stepId)?.label ?? 'The step';
  const later = plan.moves.length - 1;
  return { ok: true, message: `${label} moved ${Math.abs(plan.days)} day${Math.abs(plan.days) === 1 ? '' : 's'} ${plan.days > 0 ? 'later' : 'earlier'}${later ? `, with the ${later} open step${later === 1 ? '' : 's'} after it` : ''}. The client sees the new day and the reason, never your note.` };
}

/**
 * Sets the design's final date (owner, 13 Nov 2026: "ek upar sirf final
 * design date … if we put a date there, it should just take the date and
 * calibrate everything as per that date"; the owner or the design head
 * only). The open design steps spread from today (or the last step done,
 * if later) to that day by their own days, in working days; the design's
 * end is that day and every later stage, handover included, moves with it.
 * Filed as rescheduled (never anyone's delay); each moved step keeps its
 * first planned day, so the team sees planned and now side by side.
 */
export async function setDesignEnd(projectId: string, rawTo: unknown, now = new Date()): Promise<DesignResult> {
  const check = await memberOnProject(projectId);
  if (!check.ok) return check;
  const { member } = check;
  if (member.viewOnly || !mayApproveHold(member)) return { ok: false, error: 'Only the owner or the design head sets the final design date.' };
  const today = istDay(now);
  if (typeof rawTo !== 'string' || !isDay(rawTo)) return { ok: false, error: 'Pick the final design date.' };
  if (rawTo < today) return { ok: false, error: 'The final design date cannot be before today.' };
  if (await projectOnHold(prisma, projectId)) return { ok: false, error: 'This project is on hold. Take it off hold first.' };
  const cal = await projectCalendar(prisma, projectId);
  const to = onWorkingDay(rawTo, cal);
  const rows = await prisma.homeProjectStage.findMany({
    where: { projectId },
    orderBy: { sortOrder: 'asc' },
    select: { id: true, kind: true, name: true, plannedStart: true, plannedEnd: true, actualEnd: true, items: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, plannedOn: true, doneAt: true, inScope: true, gapDays: true } } },
  });
  const designRow = rows.find((r) => r.kind === 'DESIGN');
  if (!designRow) return { ok: false, error: 'This project has no design stage.' };
  if (designRow.actualEnd) return { ok: false, error: 'Design is done already.' };
  const open = designRow.items.filter((i) => i.inScope && !i.doneAt);
  if (open.length === 0) return { ok: false, error: 'Every design step is done already.' };
  const lastDone = designRow.items.filter((i) => i.inScope && i.doneAt).map((i) => istDay(i.doneAt!)).sort().at(-1) ?? null;
  const from = lastDone && lastDone > today ? lastDone : today;
  if (to < from) return { ok: false, error: 'Pick a day after the last step done.' };
  // Each open step's share of the time by its own days (a step with none shares the day before it).
  const gaps = open.map((i, k) => (k === 0 ? Math.max(1, i.gapDays ?? 1) : Math.max(0, i.gapDays ?? 1)));
  const days = linkedDays(gaps, from, workingDaysBetween(from, to, cal), cal).map((d) => (d > to ? to : d));
  const stages: RuleStage[] = rows.map((s) => ({ id: s.id, kind: s.kind as StageKind, name: s.name, plannedStart: istDay(s.plannedStart), plannedEnd: istDay(s.plannedEnd), actualEnd: s.actualEnd ? istDay(s.actualEnd) : null }));
  const design = stages.find((s) => s.id === designRow.id)!;
  const moved = design.plannedEnd === to ? null : planMove(stages, { stageId: design.id, field: 'PLANNED_END', to, reason: 'OTHER', shiftLater: true }, cal);
  if (moved && !moved.ok) return moved;
  const plan = moved?.ok ? moved.plan : null;
  const actor: ProjectActor = { type: 'STUDIO', id: member.userId };
  const note = `Final design date set to ${to}.`;
  await prisma.$transaction(async (tx) => {
    for (const [k, i] of open.entries()) {
      const day = days[k]!;
      if (!i.plannedOn || dayFromDb(i.plannedOn) !== day) await tx.homeChecklistItem.update({ where: { id: i.id }, data: { plannedOn: dayToDb(day) } });
    }
    if (!plan) return;
    for (const sMove of plan.stages) {
      await tx.homeProjectStage.update({ where: { id: sMove.stageId }, data: { plannedStart: dayToDb(sMove.plannedStart), plannedEnd: dayToDb(sMove.plannedEnd) } });
      const was = stages.find((x) => x.id === sMove.stageId)!;
      if (was.kind !== 'DESIGN') await shiftStepsWithStage(tx, sMove.stageId, { start: was.plannedStart, end: was.plannedEnd }, { start: sMove.plannedStart, end: sMove.plannedEnd });
    }
    let leadId: string | null = null;
    for (const r of plan.rows) {
      const row = await tx.homeProjectDateChange.create({
        data: { projectId, stageId: r.stageId, field: r.field, fromDate: dayToDb(r.from), toDate: dayToDb(r.to), reason: 'OTHER', note, byId: member.userId, at: now },
        select: { id: true },
      });
      leadId ??= row.id;
    }
    await recordEvent(tx, { projectId, type: 'date.moved', actor, refId: leadId, payload: { stageId: plan.rows[0]!.stageId, field: plan.rows[0]!.field, days: plan.days, rows: plan.rows.length, reason: 'OTHER', customer: false, designEnd: true }, at: now });
  });
  const shift = plan ? daysBetween(design.plannedEnd, to) : 0;
  const words = shift === 0 ? '' : ` Handover and the stages after design moved ${Math.abs(shift)} day${Math.abs(shift) === 1 ? '' : 's'} ${shift > 0 ? 'later' : 'earlier'}.`;
  return { ok: true, message: `Design now ends ${to.slice(8)}/${to.slice(5, 7)}: the ${open.length} open step${open.length === 1 ? '' : 's'} are spread to fit.${words}` };
}

/** A step's who, file-needed and payment gate (owner, PM). */
export async function editDesignStep(projectId: string, stepId: string, input: { responsible: unknown; needsDocument: unknown; gatePayment: unknown }): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'plan.edit');
  if (!check.ok) return check;
  const p = await prisma.homeProject.findUnique({
    where: { id: projectId },
    select: { paymentPhases: true, stages: { where: { kind: 'DESIGN' }, take: 1, select: { items: { where: { id: stepId }, select: { id: true, label: true } } } } },
  });
  const step = p?.stages[0]?.items[0];
  if (!p || !step) return { ok: false, error: GONE };
  if (input.responsible !== null && input.responsible !== '' && !isResponsible(input.responsible)) return { ok: false, error: 'Pick who does this step.' };
  const payments = readSignedStages(p.paymentPhases) ?? [];
  const gate = input.gatePayment === null || input.gatePayment === '' || input.gatePayment === undefined ? null : Number(input.gatePayment);
  if (gate !== null && (!Number.isInteger(gate) || gate < 0 || gate >= payments.length)) return { ok: false, error: 'Pick a payment from this project, or none.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeChecklistItem.update({
      where: { id: step.id },
      data: { responsible: isResponsible(input.responsible) ? input.responsible : null, needsDocument: input.needsDocument === true || input.needsDocument === 'on', gatePayment: gate },
    });
    await recordEvent(tx, { projectId, type: 'design.step_edited', actor, refId: step.id, payload: { gate } });
  });
  return { ok: true, message: `${step.label} saved.` };
}

// ── Tasks, order and new steps (the design process, DESIGN-PROCESS-PLAN.md Decisions 7–8) ──

const DESIGN_ITEMS_SELECT = { id: true, label: true, room: true, sortOrder: true, plannedOn: true, doneAt: true, gapDays: true, inScope: true, effortMin: true } as const;

async function designItems(projectId: string) {
  return prisma.homeProjectStage.findFirst({ where: { projectId, kind: 'DESIGN' }, select: { id: true, items: { orderBy: { sortOrder: 'asc' }, select: DESIGN_ITEMS_SELECT } } });
}

/** The days, re-linked from a step on; inside the caller's transaction. */
async function writeRechain(tx: Prisma.TransactionClient, items: readonly { id: string; plannedOn: Date | null; doneAt: Date | null; gapDays: number | null }[], from: number, cal: StudioCalendar) {
  const moves = rechainDays(
    items.map((i) => ({ id: i.id, plannedOn: i.plannedOn ? dayFromDb(i.plannedOn) : null, done: i.doneAt !== null, gapDays: i.gapDays })),
    from,
    cal,
  );
  for (const m of moves) await tx.homeChecklistItem.update({ where: { id: m.id }, data: { plannedOn: dayToDb(m.to) } });
  return moves.length;
}

/** Each in-scope step's share of the design by effort, when every step has one (an older plan keeps its weights). */
async function writeEffortWeights(tx: Prisma.TransactionClient, stageId: string) {
  const items = await tx.homeChecklistItem.findMany({ where: { stageId }, orderBy: { sortOrder: 'asc' }, select: { id: true, effortMin: true, inScope: true, weightBp: true } });
  if (items.length === 0 || items.some((i) => i.effortMin === null)) return;
  const weights = designWeights(items.map((i) => i.effortMin ?? 0));
  for (const [k, i] of items.entries()) if (i.weightBp !== weights[k]) await tx.homeChecklistItem.update({ where: { id: i.id }, data: { weightBp: weights[k]! } });
}

/** Ticks or unticks a to-do inside a step (design work: owner, PM, the designer). */
export async function setStepTask(projectId: string, taskId: string, done: boolean, now = new Date()): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const task = await prisma.homeStepTask.findFirst({ where: { id: String(taskId ?? '').slice(0, 64), step: { stage: { projectId, kind: 'DESIGN' } } }, select: { id: true, label: true } });
  if (!task) return { ok: false, error: 'That task is not on this project any more. Reload the page.' };
  await prisma.$transaction(async (tx) => {
    await tx.homeStepTask.update({ where: { id: task.id }, data: done ? { doneAt: now, doneById: check.member.userId } : { doneAt: null, doneById: null } });
    await recordEvent(tx, { projectId, type: 'design.task_ticked', actor: { type: 'STUDIO', id: check.member.userId }, refId: task.id, payload: { done } });
  });
  return { ok: true, message: done ? `Done: ${task.label}.` : `Not done: ${task.label}.` };
}

/** Adds a to-do inside a step (design work). */
export async function addStepTask(projectId: string, stepId: string, raw: unknown): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const t = checkTask(raw);
  if (!t.ok) return t;
  const step = await prisma.homeChecklistItem.findFirst({ where: { id: String(stepId ?? '').slice(0, 64), stage: { projectId, kind: 'DESIGN' } }, select: { id: true, _count: { select: { tasks: true } } } });
  if (!step) return { ok: false, error: GONE };
  if (step._count.tasks >= 20) return { ok: false, error: 'Up to 20 tasks on a step.' };
  await prisma.$transaction(async (tx) => {
    const row = await tx.homeStepTask.create({ data: { stepId: step.id, label: t.label, sortOrder: step._count.tasks }, select: { id: true } });
    await recordEvent(tx, { projectId, type: 'design.task_added', actor: { type: 'STUDIO', id: check.member.userId }, refId: row.id, payload: {} });
  });
  return { ok: true, message: `Task added: ${t.label}.` };
}

/** Moves a step up or down inside its part (design or pre-execution), re-linking the open steps' days (owner, PM). */
export async function moveDesignStepOrder(projectId: string, stepId: string, dir: unknown): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'plan.edit');
  if (!check.ok) return check;
  if (dir !== 'up' && dir !== 'down') return { ok: false, error: 'Up or down.' };
  const stage = await designItems(projectId);
  const items = stage?.items ?? [];
  const at = items.findIndex((i) => i.id === stepId);
  if (!stage || at < 0) return { ok: false, error: GONE };
  const to = dir === 'up' ? at - 1 : at + 1;
  const other = items[to];
  if (!other || other.room !== items[at]!.room) return { ok: false, error: dir === 'up' ? 'It is the first step of its part.' : 'It is the last step of its part.' };
  if (items[at]!.doneAt || other.doneAt) return { ok: false, error: 'Move only steps that are not done yet.' };
  const order = [...items];
  [order[at], order[to]] = [order[to]!, order[at]!];
  await prisma.$transaction(async (tx) => {
    for (const [k, i] of order.entries()) if (i.sortOrder !== k) await tx.homeChecklistItem.update({ where: { id: i.id }, data: { sortOrder: k } });
    await writeRechain(tx, order, Math.min(at, to), await projectCalendar(tx, projectId));
    await recordEvent(tx, { projectId, type: 'design.step_reordered', actor: { type: 'STUDIO', id: check.member.userId }, refId: stepId, payload: { dir } });
  });
  return { ok: true, message: `${items[at]!.label} moved ${dir}.` };
}

/** Adds a step below another, in its part: name, who, days after, effort (owner, PM). The open steps after it move by its days. */
export async function addDesignStepBelow(projectId: string, afterId: string, input: { label: unknown; responsible: unknown; days: unknown; hours: unknown }): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'plan.edit');
  if (!check.ok) return check;
  const label = typeof input.label === 'string' ? input.label.replace(/\s+/g, ' ').trim() : '';
  if (label.length < 2 || label.length > 120) return { ok: false, error: 'Give the step a name (up to 120 characters).' };
  if (!isResponsible(input.responsible)) return { ok: false, error: 'Pick who does it.' };
  const days = Number(input.days);
  if (!Number.isInteger(days) || days < 0 || days > 30) return { ok: false, error: 'Days after the step before: a whole number from 0 to 30.' };
  const hours = Number(input.hours);
  if (!Number.isFinite(hours) || hours < 0 || hours > 40) return { ok: false, error: 'Effort: 0 to 40 hours.' };
  const stage = await designItems(projectId);
  const items = stage?.items ?? [];
  const at = items.findIndex((i) => i.id === afterId);
  if (!stage || at < 0) return { ok: false, error: GONE };
  const after = items[at]!;
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  const cal = await projectCalendar(prisma, projectId);
  await prisma.$transaction(async (tx) => {
    for (const i of items.slice(at + 1)) await tx.homeChecklistItem.update({ where: { id: i.id }, data: { sortOrder: i.sortOrder + 1 } });
    const made = await tx.homeChecklistItem.create({
      data: {
        stageId: stage.id,
        room: after.room,
        label,
        sortOrder: after.sortOrder + 1,
        weightBp: 0,
        inScope: true,
        plannedOn: after.plannedOn ? dayToDb(onWorkingDay(shiftWorkingDays(dayFromDb(after.plannedOn), days, cal), cal)) : null,
        firstPlannedOn: after.plannedOn ? dayToDb(onWorkingDay(shiftWorkingDays(dayFromDb(after.plannedOn), days, cal), cal)) : null,
        responsible: input.responsible as string,
        gapDays: days,
        effortMin: Math.round(hours * 60),
      },
      select: { id: true, plannedOn: true, doneAt: true, gapDays: true },
    });
    const order = [...items.slice(0, at + 1), made, ...items.slice(at + 1)];
    await writeRechain(tx, order, at + 2, cal);
    await writeEffortWeights(tx, stage.id);
    await recordEvent(tx, { projectId, type: 'step.added', actor, refId: made.id, payload: { after: after.id, days } });
  });
  return { ok: true, message: `Added: ${label}.` };
}

/**
 * For a project started before Phase 2 (its DESIGN stage has the one
 * "Final design and drawings signed off" step): replace the stage's steps
 * with the studio's design steps, inside the stage's dates, gates matched to
 * its payments. Refused once any design step is ticked.
 */
export async function applyDesignSteps(projectId: string, now = new Date()): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'plan.edit');
  if (!check.ok) return check;
  const p = await prisma.homeProject.findUnique({
    where: { id: projectId },
    select: {
      paymentPhases: true,
      category: true,
      introduction: { select: { studio: { select: { designTemplate: true, workingDays: true, holidays: { select: { day: true } } } }, brief: { select: { propertyType: true } } } },
      stages: { where: { kind: 'DESIGN' }, take: 1, select: { id: true, plannedStart: true, plannedEnd: true, items: { select: { id: true, doneAt: true, responsible: true } } } },
    },
  });
  const stage = p?.stages[0];
  if (!p || !stage) return { ok: false, error: 'This project has no design stage.' };
  const refusal = applyRefusal(stage.items);
  if (refusal) return { ok: false, error: refusal };
  const cal = calendarOf({ workingDays: p.introduction.studio.workingDays, holidays: p.introduction.studio.holidays });
  const steps = designStepsFor(stage.plannedStart, readDesignTemplate(p.introduction.studio.designTemplate), readSignedStages(p.paymentPhases) ?? [], bhkOf(p.introduction.brief.propertyType), null, cal, p.category);
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  try {
    await prisma.$transaction(async (tx) => {
      // Again inside the transaction: a second press, or another tab, may have applied them (or ticked one) since.
      const current = await tx.homeChecklistItem.findMany({ where: { stageId: stage.id }, select: { doneAt: true, responsible: true } });
      const again = applyRefusal(current);
      if (again) throw new Refused(again);
      await tx.homeChecklistItem.deleteMany({ where: { stageId: stage.id, doneAt: null } });
      for (const st of steps) await tx.homeChecklistItem.create({ data: designItemData(stage.id, st), select: { id: true } });
      await recordEvent(tx, { projectId, type: 'design.steps_applied', actor, refId: stage.id, payload: { steps: steps.length } });
      await settleStageAfterTicks(tx, projectId, stage.id, actor, now);
    });
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message };
    throw e;
  }
  return { ok: true, message: `The design now has your studio's ${steps.length} steps, planned inside its dates.` };
}

// ── Mood board ────────────────────────────────────────────────

/** Shares the mood board with the client (again, with a new message, if asked): they get a notice and a card in the app. */
export async function shareMoodBoard(projectId: string, note: unknown, now = new Date()): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const text = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim() : '';
  if (text.length > MOOD_NOTE_MAX) return { ok: false, error: `Keep the message under ${MOOD_NOTE_MAX} characters.` };
  const p = await projectFacts(projectId);
  if (!p) return { ok: false, error: 'That project is not one of yours.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeProject.update({ where: { id: projectId }, data: { moodBoardSharedAt: now, moodBoardNote: text || null } });
    await recordEvent(tx, { projectId, type: 'moodboard.shared', actor });
  });
  tell(p.introduction.brief.userId, p.introduction.studio.tradeName, 'Your mood board is ready: pick what you like for each room.');
  return { ok: true, message: 'Shared. The client has a notice and a "Fill your mood board" card in the app.' };
}

/**
 * Adds pieces to a room of the client's mood board, for them to see and keep
 * or remove. A room they never opened starts from its usual suggestions, so
 * nothing they would have seen goes missing.
 */
export async function addMoodBoardPieces(projectId: string, roomKey: unknown, slugs: unknown): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  if (typeof roomKey !== 'string' || !(ROOM_KEYS as readonly string[]).includes(roomKey)) return { ok: false, error: 'Pick a room.' };
  const add = Array.isArray(slugs) ? [...new Set(slugs.filter((s): s is string => typeof s === 'string' && elementBySlug(s) !== null))] : [];
  if (add.length === 0) return { ok: false, error: 'Pick at least one piece.' };
  const p = await prisma.homeProject.findUnique({
    where: { id: projectId },
    select: { introduction: { select: { brief: { select: { id: true, styleLikes: true, styleDislikes: true, tier: true } } } } },
  });
  if (!p) return { ok: false, error: 'That project is not one of yours.' };
  const b = p.introduction.brief;
  const existing = await prisma.prepRoom.findUnique({ where: { briefId_roomKey: { briefId: b.id, roomKey } }, select: { items: true } });
  const base = existing ? existing.items : seedBoard(roomKey as RoomKey, b.styleLikes as StyleTag[], b.styleDislikes as StyleTag[], (b.tier as BudgetTier | null) ?? null);
  const items = [...new Set([...base, ...add])].slice(0, MOOD_ITEMS_MAX);
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.prepRoom.upsert({ where: { briefId_roomKey: { briefId: b.id, roomKey } }, create: { briefId: b.id, roomKey, items }, update: { items } });
    await recordEvent(tx, { projectId, type: 'moodboard.edited', actor, payload: { room: roomKey, added: add.length } });
  });
  return { ok: true, message: `Added ${add.length} piece${add.length === 1 ? '' : 's'}. The client sees them on their board.` };
}

// ── Site visits and measurements ─────────────────────────────

const whenWords = (at: Date) =>
  at.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/** Books a site visit: the client sees the day, time and what it is for, and gets a notice. The note stays inside. */
export async function bookVisit(projectId: string, input: { day: unknown; time: unknown; purpose: unknown; note?: unknown }, now = new Date()): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const v = checkVisit(input, istDay(now));
  if (!v.ok) return v;
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > VISIT_NOTE_MAX) return { ok: false, error: `Keep the note under ${VISIT_NOTE_MAX} characters.` };
  const p = await projectFacts(projectId);
  if (!p) return { ok: false, error: 'That project is not one of yours.' };
  const at = istTime(v.day, v.time);
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  const made = await prisma.$transaction(async (tx) => {
    const row = await tx.homeSiteVisit.create({ data: { projectId, at, purpose: v.purpose, note: note || null, byId: check.member.userId }, select: { id: true } });
    await recordEvent(tx, { projectId, type: 'visit.booked', actor, refId: row.id });
    return row;
  });
  tell(p.introduction.brief.userId, p.introduction.studio.tradeName, `Site visit: ${v.purpose}, ${whenWords(at)}`);
  return { ok: true, id: made.id, message: `Booked for ${whenWords(at)}. The client sees it in the app.` };
}

/** Marks a visit done or cancelled (or booked again). */
export async function setVisitStatus(projectId: string, visitId: string, status: unknown): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  if (status !== 'BOOKED' && status !== 'DONE' && status !== 'CANCELLED') return { ok: false, error: 'Pick done or cancelled.' };
  const visit = await prisma.homeSiteVisit.findFirst({ where: { id: visitId, projectId }, select: { id: true, status: true } });
  if (!visit) return { ok: false, error: 'That visit is not on this project.' };
  if (visit.status === status) return { ok: true, message: 'No change.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeSiteVisit.update({ where: { id: visit.id }, data: { status } });
    await recordEvent(tx, { projectId, type: 'visit.updated', actor, refId: visit.id, payload: { status } });
  });
  return { ok: true, message: status === 'DONE' ? 'Marked done.' : status === 'CANCELLED' ? 'Cancelled. The client no longer sees it.' : 'Booked again.' };
}

/**
 * The client answers a booked visit in the app (owner, 1 Nov 2026; customer
 * app Phase 2): "I'll be there", or "Ask for another day" with why. The
 * reason stays on the visit for the delay record, and the studio and the
 * project's designer hear it. Only the home's owner answers, until the visit
 * is done or cancelled; a new answer replaces the last.
 */
export async function answerVisit(userId: string, visitId: string, answer: unknown, reason: unknown, now = new Date()): Promise<DesignResult> {
  if (answer !== 'confirm' && answer !== 'move') return { ok: false, error: 'Say whether you will be there.' };
  const why = typeof reason === 'string' ? reason.trim().replace(/\s+/g, ' ') : '';
  if (answer === 'move' && why.length < 3) return { ok: false, error: 'Say why another day suits better, and which days work for you.' };
  if (why.length > VISIT_NOTE_MAX) return { ok: false, error: `Keep it under ${VISIT_NOTE_MAX} characters.` };
  const visit = await prisma.homeSiteVisit.findFirst({
    where: { id: String(visitId).slice(0, 40), project: { cancelledAt: null, introduction: { brief: { userId } } } },
    select: {
      id: true,
      at: true,
      purpose: true,
      status: true,
      projectId: true,
      project: { select: { introduction: { select: { studioId: true } }, designer: { select: { userId: true } } } },
    },
  });
  if (!visit) return { ok: false, error: 'That visit is not on your project.' };
  if (visit.status !== 'BOOKED') return { ok: false, error: visit.status === 'DONE' ? 'That visit has already happened.' : 'That visit was cancelled.' };
  const confirmed = answer === 'confirm';
  await prisma.$transaction(async (tx) => {
    await tx.homeSiteVisit.update({
      where: { id: visit.id },
      data: { clientAnswer: confirmed ? 'CONFIRMED' : 'ASKED_TO_MOVE', clientAnsweredAt: now, clientReason: confirmed ? null : why },
    });
    await recordEvent(tx, { projectId: visit.projectId, type: 'visit.answered', actor: { type: 'CUSTOMER', id: userId }, refId: visit.id, payload: { confirmed } });
  });
  const event = { kind: 'visit-answered' as const, projectId: visit.projectId, purpose: visit.purpose, when: whenWords(visit.at), confirmed, reason: confirmed ? null : why };
  void (async () => {
    await notifyStudio(visit.project.introduction.studioId, event);
    if (visit.project.designer?.userId) await notify(visit.project.designer.userId, event, { email: false });
  })().catch((e) => console.error('[studio-design] visit answer notice failed', e));
  return { ok: true, message: confirmed ? 'Thank you. Your designer knows you will be there.' : 'Sent. Your designer will suggest another day.' };
}

/**
 * The evening before a booked visit (owner, 1 Nov 2026; customer app Phase
 * 2): "Will you be there?" to the home's owner, unless they already said yes.
 * From the site-reminders cron's 18:00 run only (its 21:00 run sends nothing
 * here), so each visit is asked about once.
 */
export async function runVisitReminders(now = new Date()): Promise<number> {
  const ist = new Date(now.getTime() + 330 * 60_000);
  if (ist.getUTCHours() !== 18) return 0;
  const tomorrow = istDay(new Date(now.getTime() + 86_400_000));
  const from = istTime(tomorrow, '00:00');
  const to = new Date(from.getTime() + 86_400_000);
  const visits = await prisma.homeSiteVisit.findMany({
    where: { status: 'BOOKED', at: { gte: from, lt: to }, NOT: { clientAnswer: 'CONFIRMED' }, project: { cancelledAt: null } },
    select: { at: true, purpose: true, project: { select: { introduction: { select: { studio: { select: { tradeName: true } }, brief: { select: { userId: true } } } } } } },
    take: 500,
  });
  let sent = 0;
  for (const v of visits) {
    const userId = v.project.introduction.brief.userId;
    if (!userId) continue;
    const time = v.at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
    await notify(userId, { kind: 'visit-tomorrow', studio: v.project.introduction.studio.tradeName, purpose: v.purpose, time }).catch(() => undefined);
    sent += 1;
  }
  return sent;
}

/** Saves the rooms' measurements: the list as typed replaces the one before. */
export async function saveMeasurements(projectId: string, rows: readonly MeasureInput[]): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const c = checkMeasurements(rows);
  if (!c.ok) return c;
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  await prisma.$transaction(async (tx) => {
    await tx.homeMeasurement.deleteMany({ where: { projectId } });
    if (c.rows.length) {
      await tx.homeMeasurement.createMany({ data: c.rows.map((r, i) => ({ projectId, ...r, sortOrder: i, updatedById: check.member.userId })) });
    }
    await recordEvent(tx, { projectId, type: 'measurements.saved', actor, payload: { rooms: c.rows.length } });
  });
  return { ok: true, message: `${c.rows.length} room${c.rows.length === 1 ? '' : 's'} saved. The client sees the sizes.` };
}

// ── Drawings ──────────────────────────────────────────────────

/**
 * Uploads a drawing for a room (2D layout, furniture layout, 3D render,
 * working drawing, site photo), new or as the next version of one already
 * there. Shared at once or kept as a draft. Sharing one the client approves
 * sends them one notice; nothing chases them after that.
 */
/**
 * A one-time place in storage for a project file the browser uploads itself
 * (up to 50 MB; DESIGN-PROCESS-PLAN.md §3.6): design work on this project,
 * a type we take. Recorded afterwards with `uploadDrawing` and `uploaded`.
 */
export async function docUploadTicket(projectId: string, name: unknown, bytes: unknown): Promise<{ ok: true; path: string; url: string | null } | { ok: false; error: string }> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const c = checkUpload(name, bytes);
  if (!c.ok) return c;
  return projectDocTicket(projectId, c.ext);
}

export async function uploadDrawing(
  projectId: string,
  input: { kind: unknown; room?: unknown; title?: unknown; supersedesId?: unknown; share?: unknown },
  file: File | null,
  now = new Date(),
  /** A file the browser already put in storage with `docUploadTicket`. */
  uploaded: { path: unknown; name: unknown; bytes: unknown } | null = null,
): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const all = await prisma.homeDocument.findMany({ where: { projectId }, select: { id: true, version: true, supersedesId: true, sharedAt: true, deletedAt: true, designKind: true, room: true, title: true } });
  let supersedesId = typeof input.supersedesId === 'string' && input.supersedesId ? input.supersedesId.slice(0, 64) : null;
  /* Uploading a type (and room) again is its next version (DESIGN-PROCESS-PLAN.md §3.2): the chain's newest live document. */
  if (!supersedesId && isDesignKind(input.kind)) {
    const roomWanted = (typeof input.room === 'string' ? input.room.replace(/\s+/g, ' ').trim() : '').toLowerCase();
    const replaced = new Set(all.filter((d) => !d.deletedAt).map((d) => d.supersedesId));
    const head = all.find((d) => !d.deletedAt && d.designKind === input.kind && (d.room ?? '').toLowerCase() === roomWanted && !replaced.has(d.id));
    if (head) supersedesId = head.id;
  }
  let previous: { designKind: string | null; room: string | null; title: string } | null = null;
  let version = 1;
  if (supersedesId) {
    const doc = all.find((d) => d.id === supersedesId);
    if (!doc || !isDesignKind(doc.designKind)) return { ok: false, error: 'That drawing is not on this project.' };
    const allowed = canSupersede(doc, all);
    if (!allowed.ok) return allowed;
    version = allowed.version;
    previous = doc;
  }
  const kind = previous?.designKind ?? input.kind;
  if (!isDesignKind(kind)) return { ok: false, error: 'Pick what it is: 2D layout, 3D, working drawings…' };
  const room = (typeof input.room === 'string' ? input.room.replace(/\s+/g, ' ').trim() : '') || previous?.room || '';
  if (room.length > ROOM_MAX) return { ok: false, error: `Keep the room name under ${ROOM_MAX} characters.` };
  const typed = typeof input.title === 'string' ? input.title.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) : '';
  const title = typed || previous?.title || [DESIGN_KINDS[kind], room].filter(Boolean).join(', ');
  let stored: { ok: true; path: string } | { ok: false; error: string };
  let meta: { name: string; type: string; bytes: number };
  if (uploaded) {
    const c = checkUpload(uploaded.name, uploaded.bytes);
    if (!c.ok) return c;
    if (!docPathBelongsTo(uploaded.path, projectId)) return { ok: false, error: 'That upload is not for this project. Try again.' };
    if (!(await projectDocExists(uploaded.path))) return { ok: false, error: 'The file did not finish uploading. Try again.' };
    stored = { ok: true, path: uploaded.path };
    meta = { name: String(uploaded.name).slice(0, 200), type: c.contentType, bytes: Number(uploaded.bytes) };
  } else {
    if (!file || file.size === 0) return { ok: false, error: 'Choose the file.' };
    stored = await storeProjectDoc(projectId, file);
    meta = { name: file.name.slice(0, 200), type: file.type, bytes: file.size };
  }
  if (!stored.ok) return stored;
  const share = input.share === true || input.share === 'true' || input.share === 'on';
  const p = await projectFacts(projectId);
  if (!p) return { ok: false, error: 'That project is not one of yours.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  const doc = await prisma.$transaction(async (tx) => {
    const row = await tx.homeDocument.create({
      data: {
        projectId,
        kind: kind === 'SITE_PHOTO' ? 'OTHER' : 'DRAWINGS',
        title,
        storageKey: stored.path,
        originalName: meta.name,
        contentType: meta.type,
        bytes: meta.bytes,
        uploadedById: check.member.userId,
        byStudio: true,
        sharedAt: share ? now : null,
        version,
        supersedesId,
        designKind: kind,
        room: room || null,
      },
      select: { id: true },
    });
    await recordEvent(tx, {
      projectId,
      type: supersedesId ? 'document.superseded' : 'document.filed',
      actor,
      refId: row.id,
      payload: { kind: 'DRAWINGS', version, shared: share, ...(supersedesId ? { supersedes: supersedesId } : {}) },
    });
    if (share) {
      await recordEvent(tx, { projectId, type: 'document.shared', actor, refId: row.id, payload: { version } });
      await recordEvent(tx, { projectId, type: 'design.shared', actor, refId: row.id, payload: { version, approval: asksApproval(kind) } });
    }
    return row;
  });
  if (share) tell(p.introduction.brief.userId, p.introduction.studio.tradeName, asksApproval(kind) ? `${title}${version > 1 ? ` (version ${version})` : ''}: approve it, or say what to change.` : title);
  return { ok: true, id: doc.id, message: share ? (asksApproval(kind) ? 'Shared for approval. The client has one notice; nothing chases them after that.' : 'Shared with the client.') : 'Saved as a draft. Only your team sees it.' };
}

/** Shares a draft drawing with the client. */
export async function shareDrawing(projectId: string, documentId: string, now = new Date()): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const doc = await prisma.homeDocument.findFirst({ where: { id: documentId, projectId, deletedAt: null, designKind: { not: null } }, select: { id: true, title: true, version: true, sharedAt: true, designKind: true } });
  if (!doc) return { ok: false, error: 'That drawing is not on this project.' };
  if (doc.sharedAt) return { ok: true, message: 'Already shared.' };
  const p = await projectFacts(projectId);
  if (!p) return { ok: false, error: 'That project is not one of yours.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  const shared = await prisma.$transaction(async (tx) => {
    const { count } = await tx.homeDocument.updateMany({ where: { id: doc.id, sharedAt: null }, data: { sharedAt: now } });
    if (count === 0) return false;
    await recordEvent(tx, { projectId, type: 'document.shared', actor, refId: doc.id, payload: { version: doc.version } });
    await recordEvent(tx, { projectId, type: 'design.shared', actor, refId: doc.id, payload: { version: doc.version, approval: asksApproval(doc.designKind) } });
    return true;
  });
  if (shared) tell(p.introduction.brief.userId, p.introduction.studio.tradeName, asksApproval(doc.designKind) ? `${doc.title}: approve it, or say what to change.` : doc.title);
  return { ok: true, message: 'Shared with the client.' };
}

/**
 * "Mark as final" (walkthrough, 27 Oct 2026; owner's pick, 1 Nov 2026): the
 * designer says which version is the final of its type and room; the newest
 * never is by itself. One per type and room: marking one clears the others,
 * every version stays in the repository. `final: false` takes the mark off.
 * The handover pack is the marked finals (documents.ts `handoverMissing`).
 */
export async function markDocumentFinal(projectId: string, documentId: string, final: boolean, now = new Date()): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const doc = await prisma.homeDocument.findFirst({
    where: { id: documentId, projectId, deletedAt: null, designKind: { not: null } },
    select: { id: true, version: true, designKind: true, room: true, markedFinalAt: true, reviews: { orderBy: { at: 'desc' }, take: 1, select: { verdict: true } } },
  });
  if (!doc || !isDocType(doc.designKind)) return { ok: false, error: 'That document is not on this project.' };
  if (final === (doc.markedFinalAt !== null)) return { ok: true, message: final ? 'Already the final.' : 'Not marked final.' };
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  const room = doc.room?.trim() ? doc.room : null;
  await prisma.$transaction(async (tx) => {
    if (final) {
      await tx.homeDocument.updateMany({
        where: { projectId, designKind: doc.designKind, markedFinalAt: { not: null }, id: { not: doc.id }, ...(room ? { room: { equals: room, mode: 'insensitive' } } : { OR: [{ room: null }, { room: '' }] }) },
        data: { markedFinalAt: null, markedFinalById: null },
      });
    }
    await tx.homeDocument.update({ where: { id: doc.id }, data: final ? { markedFinalAt: now, markedFinalById: check.member.userId } : { markedFinalAt: null, markedFinalById: null } });
    await recordEvent(tx, { projectId, type: 'document.final_marked', actor, refId: doc.id, payload: { version: doc.version, final } });
  });
  if (!final) return { ok: true, message: 'No longer the final. Mark another version final.' };
  const warning = markFinalWarning({ type: doc.designKind, answer: doc.reviews[0]?.verdict ?? null });
  return { ok: true, message: warning ? `Marked final. ${warning}` : 'Marked final. It is the one in the handover documents.' };
}

/**
 * The client approves a drawing or asks for changes with a comment — the
 * owner of the brief only (family see it, the owner decides). A new answer
 * is a new row; the newest on the newest version is the drawing's state.
 */
export async function answerDrawing(userId: string, documentId: string, verdict: unknown, comment: unknown, now = new Date()): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const doc = await prisma.homeDocument.findUnique({
    where: { id: documentId.slice(0, 64) },
    select: {
      id: true,
      projectId: true,
      designKind: true,
      title: true,
      sharedAt: true,
      deletedAt: true,
      // Only a newer version the client can see blocks an answer: a draft v2 is the studio's, not theirs.
      supersededBy: { where: { deletedAt: null, sharedAt: { not: null } }, select: { id: true } },
      project: { select: { cancelledAt: true, introduction: { select: { brief: { select: { userId: true } } } } } },
    },
  });
  if (!doc || doc.project.cancelledAt || doc.project.introduction.brief.userId !== userId) return { ok: false, error: 'That drawing is not on your project.' };
  const ok = checkAnswer(doc, doc.supersededBy.length > 0, verdict, comment);
  if (!ok.ok) return ok;
  const row = await prisma.$transaction(async (tx) => {
    const r = await tx.homeDesignReview.create({ data: { projectId: doc.projectId, documentId: doc.id, verdict: ok.verdict, comment: ok.comment, byUserId: userId, at: now }, select: { id: true } });
    await recordEvent(tx, { projectId: doc.projectId, type: 'design.answered', actor: { type: 'CUSTOMER', id: userId }, refId: doc.id, payload: { verdict: ok.verdict }, at: now });
    // The client's approval ticks their approval step (DESIGN-PROCESS-PLAN.md Decision 4).
    const approves = ok.verdict === 'APPROVED' ? approvalKindOfDrawing(doc.designKind) : null;
    if (approves) await tickApprovalStep(tx, doc.projectId, approves, userId, now);
    return r;
  });
  void announcePreExecution(doc.projectId, now);
  // The studio hears the answer (DESIGN-PROCESS-PLAN.md §3.3): the office, and the project's designer.
  void (async () => {
    const p = await prisma.homeProject.findUnique({ where: { id: doc.projectId }, select: { introduction: { select: { studioId: true } }, designer: { select: { userId: true } } } });
    if (!p) return;
    const event = { kind: 'design-answered' as const, projectId: doc.projectId, title: doc.title, approved: ok.verdict === 'APPROVED', comment: ok.comment };
    await notifyStudio(p.introduction.studioId, event);
    if (p.designer?.userId) await notify(p.designer.userId, event, { email: false });
  })().catch((e) => console.error('[studio-design] answer notice failed', e));
  return { ok: true, id: row.id };
}

// ── Design final ──────────────────────────────────────────────

async function designFinalOf(projectId: string, studioId: string) {
  const p = await prisma.homeProject.findUnique({ where: { id: projectId }, select: { signedQuoteId: true, designFinalQuoteId: true, designClosedAt: true } });
  if (!p?.signedQuoteId) return { p, df: null };
  const df = await prisma.studioQuote.findFirst({
    where: p.designFinalQuoteId ? { id: p.designFinalQuoteId, studioId } : { studioId, basedOnId: p.signedQuoteId, stage: 'DESIGN' },
    orderBy: { createdAt: 'desc' },
    select: { id: true, number: true, status: true },
  });
  return { p, df };
}

/**
 * Makes the Design Final from the signed quotation — the existing copy
 * ("2026-004-D", studio-quote/quotes.ts `copyQuote`), called, never changed
 * here — or opens the one that exists.
 */
export async function makeDesignFinal(projectId: string): Promise<DesignResult> {
  /* The designer on the project makes it too (the design meeting, 24 Oct 2026: "designers will manage"). */
  const check = await memberOnProject(projectId, 'design.close');
  if (!check.ok) return check;
  const { p, df } = await designFinalOf(projectId, check.member.studioId);
  if (!p?.signedQuoteId) return { ok: false, error: 'This project was not started from a quotation, so there is no sales final to copy.' };
  if (df) return { ok: true, id: df.id, message: `The Design Final is ${df.number}.` };
  const made = await copyQuote(p.signedQuoteId, { kind: 'design-final' });
  if (!made.ok) return made;
  return { ok: true, id: made.id, message: 'Design Final made. Change what the design changed, then send it to the client.' };
}

/**
 * Closes the design: records the Design Final and keeps a frozen "what
 * changed against the sales final" — the existing comparison — for the
 * client. The Design Final must have been sent (it is what the work is
 * built against). Ticking the design steps stays the team's job.
 */
export async function closeDesign(projectId: string, now = new Date()): Promise<DesignResult> {
  // Design sign-off (owner, 13 Oct 2026): owner, and the PM or designer on the project.
  const check = await memberOnProject(projectId, 'design.close');
  if (!check.ok) return check;
  const { p, df } = await designFinalOf(projectId, check.member.studioId);
  if (!p) return { ok: false, error: 'That project is not one of yours.' };
  if (p.designClosedAt) return { ok: true, message: 'Design is closed already.' };
  if (!df) return { ok: false, error: 'Make the Design Final first.' };
  if (df.status === 'DRAFT') return { ok: false, error: `Press Generate PDF on ${df.number} first, then close the design.` };
  // design.close was checked on this project above; read the two quotations in the studio (a designer writes none).
  const cmp = await quotesToCompareInStudio(df.id, check.member.studioId);
  if (!cmp) return { ok: false, error: 'We could not read the two quotations to compare. Open the Design Final and try again.' };
  const changes = compareToIssued(
    cmp.base.lines.map((l) => ({ room: l.room, product: l.product, amountPaise: l.amountPaise })),
    cmp.current.lines.map((l) => ({ room: l.room, product: l.product, amountPaise: l.amountPaise })),
  );
  const summary = {
    salesTotalPaise: totalsFor(cmp.base).totalPaise,
    designTotalPaise: totalsFor(cmp.current).totalPaise,
    lines: changes.changes
      .filter((c) => c.kind !== 'UNCHANGED')
      .slice(0, 200)
      .map((c) => ({ kind: c.kind, room: c.room, product: c.product, wasPaise: c.wasPaise, nowPaise: c.nowPaise })),
  };
  const facts = await projectFacts(projectId);
  const actor: ProjectActor = { type: 'STUDIO', id: check.member.userId };
  /* The payment stages move to the Design Final's total (owner, 14 Nov 2026). */
  const money = await prisma.homeProject.findUnique({ where: { id: projectId }, select: { paymentPhases: true, gstPctOfValue: true, gstPaise: true } });
  const stages = readSignedStages(money?.paymentPhases);
  /* GST on part of the project (owner, 21 Nov 2026) comes off, and goes back on the Design Final's value. */
  const restaged = stages && money ? restageKeepingGst(stages, Number(money.gstPaise), money.gstPctOfValue, (base) => restageOnTotal(base, summary.designTotalPaise, summary.salesTotalPaise)) : null;
  const newStages = restaged?.ok && restaged.changed ? restaged.stages : null;
  await prisma.$transaction(async (tx) => {
    await tx.homeProject.update({
      where: { id: projectId },
      data: {
        designClosedAt: now,
        designFinalQuoteId: df.id,
        designChanges: summary as unknown as Prisma.InputJsonValue,
        ...(newStages && restaged?.ok ? { paymentPhases: newStages as unknown as Prisma.InputJsonValue, contractPaise: BigInt(restaged.totalPaise), gstPaise: BigInt(restaged.gstPaise) } : {}),
      },
    });
    await recordEvent(tx, { projectId, type: 'design.closed', actor, refId: df.id, payload: { lines: summary.lines.length, ...(newStages ? { fromPaise: summary.salesTotalPaise, toPaise: summary.designTotalPaise } : {}) } });
    // The project lifecycle: design sign-off moves an older plan (no pre-execution steps) to execution. A plan with the
    // design process moves on its own ticks instead: design done, then pre-execution done (DESIGN-PROCESS-PLAN.md Decision 10).
    const pre = await tx.homeChecklistItem.count({ where: { stage: { projectId, kind: 'DESIGN' }, room: PRE_EXECUTION_GROUP } });
    if (pre === 0) await applyPhaseEvent(tx, projectId, { kind: 'design.signed_off' }, actor, now);
  });
  if (facts) tell(facts.introduction.brief.userId, facts.introduction.studio.tradeName, 'Your design is final. See what changed against your first quotation.');
  const moneyWords = newStages ? ` The payment stages now add up to the Design Final's ${formatINR(summary.designTotalPaise)}.` : restaged && !restaged.ok ? ` The payment stages were left as they were: ${restaged.error}` : '';
  return { ok: true, message: `Design signed off on ${df.number}. The client sees what changed against the sales final.${moneyWords}` };
}

// ── The studio's design steps (Settings) ──────────────────────

/** Saves the studio's design steps (owner). New projects use them; running ones keep theirs. */
export async function saveDesignTemplate(raw: unknown): Promise<DesignResult> {
  const member = await currentMember();
  if (!member || !can(member, 'design.template')) return { ok: false, error: 'Only the studio owner sets the design steps.' };
  const c = checkDesignTemplate(raw);
  if (!c.ok) return c;
  await prisma.studio.update({ where: { id: member.studioId }, data: { designTemplate: c.steps as unknown as Prisma.InputJsonValue } });
  return { ok: true, message: `Saved ${c.steps.length} design steps. New projects start with them; running projects keep their own.` };
}

/** Back to Hauspire's steps (owner). */
export async function resetDesignTemplate(): Promise<DesignResult> {
  const member = await currentMember();
  if (!member || !can(member, 'design.template')) return { ok: false, error: 'Only the studio owner sets the design steps.' };
  await prisma.studio.update({ where: { id: member.studioId }, data: { designTemplate: Prisma.DbNull } });
  return { ok: true, message: 'Back to the standard design steps.' };
}

/** The studio's design steps, for the Settings page (owner). */
export async function myDesignTemplate() {
  const member = await currentMember();
  if (!member || !can(member, 'design.template')) return null;
  const s = await prisma.studio.findUnique({ where: { id: member.studioId }, select: { designTemplate: true } });
  return { steps: readDesignTemplate(s?.designTemplate ?? null), custom: Boolean(s?.designTemplate) };
}

/**
 * The project's priority, 1 to 5 stars or none (the design meeting, 24 Oct
 * 2026; DESIGN-PROCESS-PLAN.md §2.4): one value for the whole studio. The
 * owner, the PM and the designer on the project.
 */
export async function setProjectPriority(projectId: string, raw: unknown): Promise<DesignResult> {
  const check = await memberOnProject(projectId, 'design.work');
  if (!check.ok) return check;
  const n = raw === null || raw === '' || raw === undefined ? null : Number(raw);
  if (n !== null && (!Number.isInteger(n) || n < 1 || n > 5)) return { ok: false, error: 'Pick 1 to 5 stars.' };
  await prisma.homeProject.update({ where: { id: projectId }, data: { priority: n } });
  return { ok: true, message: n ? `Priority: ${n} star${n === 1 ? '' : 's'}.` : 'Priority cleared.' };
}
