import 'server-only';

/**
 * The design phase from the studio's side (Studio OS Phase 2,
 * docs/studio-os/PHASE-2-DESIGN.md): the project's Design tab and the
 * designers' page. Reads only; the writes are in design-flow.ts. Rules in
 * rules.ts.
 *
 * Access (studio/roles.ts, through studio/access.ts on every read):
 * - the Design tab: `project.read` on the project — a designer only on the
 *   projects they are the designer on (their team row). What the tab may DO
 *   is said by `canWork` (`design.work`), `canAssign` (`design.assign`) and
 *   `canEditPlan` (`plan.edit`).
 * - money: since the lifecycle (owner, 13 Oct 2026) a designer sees it on their projects; a payment gate says which payment and
 *   whether it is recorded, never an amount.
 * - the designers' page: owner and PM see every designer
 *   (`design.workload`); a designer sees their own projects.
 */

import { mayApproveHold } from '@/modules/studio-hold/rules';
import { prisma } from '@/lib/prisma';
import { fromDb } from '@/lib/money';
import { currentMember, memberOnProject } from '@/modules/studio/access';
import { can } from '@/modules/studio/roles';
import { homeLabel, firstName } from '@/modules/studio/workspace-view';
import { readSignedStages } from '@/modules/portal/payments';
import { ledger } from '@/modules/project/payment-ledger';
import { toLedgerRow } from '@/modules/project/payments-flow';
import { progressOf } from '@/modules/project/step-rules';
import { calendarOf, dayFromDb, DEFAULT_CALENDAR, istDay } from '@/modules/project/working-days';
import { signedDocDownloads, signedDocUrls } from '@/modules/storage/project-docs';
import { prepForBrief, type OpsPrepRoom } from '@/modules/prepare/prep';
import { ROOM_KEYS, ROOM_LABELS } from '@/modules/prepare/rooms';
import { elementsForRoom } from '@/modules/prepare/board';
import { readDesignChanges, type CustomerDesignChanges } from './customer-view';
import {
  dueAndLate,
  designerLoad,
  designerMinutesDue,
  loadWindowEnd,
  designerMinutesLeft,
  drawingsOf,
  DESIGN_KINDS,
  formatLength,
  chainLocks,
  lateDays,
  nextStep,
  reasonLabel,
  countsAsDelay,
  reminderText,
  waitingDays,
  type DesignKind,
  type DrawingState,
  type GateStage,
} from './rules';
import { bhkOf, isResponsible, RESPONSIBLE_LABEL, type Responsible } from './template';
import { DOC_TYPES, docFileName, extOf, finalsOf, handoverMissing, isDocType, versionLabels, type DocType, type FinalDoc } from './documents';
import { signedLeadFileLinks } from '@/modules/storage/lead-files';

const ROW_SELECT = {
  id: true,
  stageIndex: true,
  amountPaise: true,
  receivedOn: true,
  mode: true,
  receiptDocumentId: true,
  correctsId: true,
  recordedById: true,
  beforeJoining: true,
  recordedAt: true,
  customerConfirmedAt: true,
  disputedAt: true,
} as const;

/** The payment stages as the gates read them: label and state only, never an amount. */
export function gateStagesOf(p: {
  paymentPhases: unknown;
  payments: Parameters<typeof toLedgerRow>[0][];
  quoteChanges: { deltaPaise: bigint; stageIndex: number | null }[];
}): GateStage[] | null {
  const stages = readSignedStages(p.paymentPhases);
  if (!stages) return null;
  const l = ledger(
    stages,
    p.quoteChanges.map((c) => ({ deltaPaise: fromDb(c.deltaPaise), stageIndex: c.stageIndex })),
    p.payments.map(toLedgerRow),
  );
  return l.stages.map((s) => ({ index: s.index, label: s.label, state: s.state }));
}

export const GATE_SELECT = {
  paymentPhases: true,
  payments: { select: ROW_SELECT },
  quoteChanges: { select: { deltaPaise: true, stageIndex: true } },
} as const;

export interface DesignStepView {
  id: string;
  label: string;
  responsible: Responsible | null;
  responsibleLabel: string | null;
  needsDocument: boolean;
  gatePayment: number | null;
  /** Null when open; the payment's name when locked. */
  lockedBy: string | null;
  inScope: boolean;
  done: boolean;
  doneOn: string | null;
  plannedOn: string | null;
  /** The day it was first planned for, when that is not its day now (owner, 13 Nov 2026: planned and current side by side). Team only. */
  firstPlannedOn: string | null;
  lateDays: number;
  /** The step's share of the design phase, as a percentage. */
  sharePct: number;
  /** The team's sentence when it was ticked. Never the customer's. */
  doneNote: string | null;
  /** Done before the project was brought onto One Interiors (docs/studio-os/BRING-IN-PROJECTS.md). */
  beforeJoining: boolean;
  doneFile: { id: string; title: string; url: string } | null;
  /** Unticked before (owner, 12 Nov 2026): what was ticked, and who unticked it and why. Team only. Oldest first. */
  history: { tickedOn: string; tickedBy: string; note: string | null; file: string | null; untickedOn: string; untickedBy: string; reason: string }[];
  /** Its moves, oldest first. */
  moves: { from: string; to: string; side: 'CLIENT' | 'STUDIO'; reason: string; note: string | null; at: string; /** False for a holiday (nobody's delay). */ counted: boolean }[];
  /** Starred: a design milestone the client sees (docs/studio-os/CUSTOMER-MILESTONES.md). */
  milestone: boolean;
  /* The design process (owner and design team, 24 Oct 2026; DESIGN-PROCESS-PLAN.md). */
  /** Design or Pre-execution (the step's group). */
  group: string;
  /** Effort for this home, in minutes; null on an older step. */
  effortMin: number | null;
  /** On a client's approval step: what in the app ticks it. */
  approvalKind: string | null;
  /** The payment this step is the first to wait on, and whether it is recorded: drawn as a line above it. */
  payment: { label: string; recorded: boolean } | null;
  tasks: { id: string; label: string; done: boolean }[];
}

export interface DrawingView {
  id: string;
  title: string;
  kind: DesignKind;
  kindLabel: string;
  room: string | null;
  version: number;
  revisions: number;
  state: DrawingState;
  url: string;
  /** "2.1": worked out from the chain and the client's answers (documents.ts `versionLabels`). */
  versionLabel: string;
  /** TYPE_Studio_Client_date_time_vX.Y.ext: what the download is called. */
  fileName: string;
  sharedOn: string | null;
  waitingDays: number;
  answer: { verdict: 'APPROVED' | 'CHANGES'; comment: string | null; on: string } | null;
  askedFor: string | null;
  /** For the designer's own WhatsApp; shown once it has waited a few days. */
  reminder: string | null;
}

/** One line of the Documents card: the version that counts for a type and room (documents.ts `finalsOf`). */
export interface FinalView extends FinalDoc {
  typeLabel: string;
  versionLabel: string;
  on: string;
  url: string;
  fileName: string;
}

export interface DesignTab {
  projectId: string;
  today: string;
  /** The studio's working days and holidays (owner, 13 Nov 2026: Monday off): how late a tick on a picked day is. */
  calendar: { workingDays: number[]; holidays: string[] };
  /** On hold: a tick is never late. */
  onHold: boolean;
  customerFirst: string;
  studio: string;
  bhk: number | null;
  designer: { id: string; name: string } | null;
  /** Who may be picked: active designers, PMs and owners. Empty for those who cannot pick. */
  designers: { id: string; name: string; role: string }[];
  stage: { id: string; name: string; plannedStart: string; plannedEnd: string; done: boolean } | null;
  steps: DesignStepView[];
  pct: number | null;
  next: DesignStepView | null;
  /** The last open step's day past the stage's planned end, in days; 0 when inside. */
  overrunDays: number;
  /** Steps made before Phase 2 (no responsible role on any): offer to apply the studio's design steps. */
  legacySteps: boolean;
  payments: { index: number; label: string }[];
  moodBoard: {
    sharedOn: string | null;
    note: string | null;
    rooms: OpsPrepRoom[];
    roomOptions: { key: string; label: string; pieces: { slug: string; label: string }[] }[];
  };
  /** `clientAnswer`/`clientReason`: the client's answer in the app (1 Nov 2026). */
  visits: { id: string; at: string; purpose: string; status: 'BOOKED' | 'DONE' | 'CANCELLED'; note: string | null; clientAnswer: 'CONFIRMED' | 'ASKED_TO_MOVE' | null; clientReason: string | null }[];
  measurements: { room: string; length: string; width: string; height: string; note: string | null }[];
  drawings: DrawingView[];
  /** The documents' finals, one per type and room, and what the handover pack still lacks (DESIGN-PROCESS-PLAN.md §3.4–3.5). */
  finals: FinalView[];
  /** Sales' notes for the design team from the sales final, and its voice note (DESIGN-PROCESS-PLAN.md §4.2). */
  fromSales: { notes: string | null; voiceUrl: string | null; by: string | null; on: string | null } | null;
  /** Essential, Premium or Luxe, from the quotation it was booked on; and, for Premium, the rounds of 3D changes asked so far of the 2 included. */
  category: 'ESSENTIAL' | 'PREMIUM' | 'LUXURY' | null;
  changeRounds: number;
  handoverMissing: string[];
  final: {
    /** False for a member who sees no money: the quotations, their links and the totals stay out (null below). */
    seesQuotes: boolean;
    signed: { id: string; number: string } | null;
    designFinal: { id: string; number: string; status: string } | null;
    closedOn: string | null;
    changes: CustomerDesignChanges | null;
  };
  canWork: boolean;
  canAssign: boolean;
  /** Sign off the design (close it): owner, and the PM or designer on the project. */
  canClose: boolean;
  canEditPlan: boolean;
  /** May untick a design step: the owner, a PM or the design head (owner, 12 Nov 2026). */
  canUntick: boolean;
  /** May set the final design date: the owner or the design head (owner, 13 Nov 2026). */
  canSetEnd: boolean;
}

export type DesignTabResult = { ok: true; tab: DesignTab } | { ok: false; error: string };

const fmt = (mm: number | null) => (mm ? formatLength(mm) : '');

/** The Design tab of one project. */
export async function designForStudio(projectId: string, now = new Date()): Promise<DesignTabResult> {
  const check = await memberOnProject(projectId, 'project.read');
  if (!check.ok) return check;
  const may = check.access.may;
  const p = await prisma.homeProject.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      signedQuoteId: true,
      category: true,
      designFinalQuoteId: true,
      designClosedAt: true,
      designChanges: true,
      moodBoardSharedAt: true,
      moodBoardNote: true,
      designer: { select: { id: true, user: { select: { name: true, phone: true } } } },
      ...GATE_SELECT,
      /* On hold (owner, 12 Nov 2026): nothing counts as late. */
      holds: { where: { status: 'ON' }, take: 1, select: { id: true } },
      introduction: {
        select: {
          studioId: true,
          studio: { select: { tradeName: true, workingDays: true, holidays: { select: { day: true } }, branding: { select: { documentName: true } } } },
          brief: { select: { id: true, contactName: true, propertyType: true, user: { select: { name: true } } } },
        },
      },
      stages: {
        where: { kind: 'DESIGN' },
        take: 1,
        select: {
          id: true,
          name: true,
          plannedStart: true,
          plannedEnd: true,
          actualEnd: true,
          items: {
            orderBy: { sortOrder: 'asc' },
            select: {
              id: true,
              label: true,
              responsible: true,
              needsDocument: true,
              gatePayment: true,
              plannedOn: true,
              firstPlannedOn: true,
              doneAt: true,
              doneNote: true,
              doneSource: true,
              doneDocumentId: true,
              inScope: true,
              weightBp: true,
              customerMilestone: true,
              room: true,
              effortMin: true,
              approvalKind: true,
              tasks: { orderBy: { sortOrder: 'asc' }, select: { id: true, label: true, doneAt: true } },
              delays: { orderBy: { at: 'asc' }, select: { id: true, fromDate: true, toDate: true, side: true, reason: true, note: true, at: true } },
            },
          },
        },
      },
      siteVisits: { orderBy: { at: 'asc' }, select: { id: true, at: true, purpose: true, status: true, note: true, clientAnswer: true, clientReason: true } },
      measurements: { orderBy: { sortOrder: 'asc' }, select: { room: true, lengthMm: true, widthMm: true, heightMm: true, note: true } },
      documents: {
        where: { deletedAt: null, designKind: { not: null } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, title: true, designKind: true, room: true, version: true, supersedesId: true, sharedAt: true, deletedAt: true, createdAt: true, storageKey: true, markedFinalAt: true },
      },
      designReviews: { orderBy: { at: 'asc' }, select: { documentId: true, verdict: true, comment: true, at: true } },
    },
  });
  if (!p) return { ok: false, error: 'That project is not one of yours.' };

  const brief = p.introduction.brief;
  const customerFirst = firstName(brief.contactName || brief.user?.name);
  const studio = p.introduction.studio.tradeName;
  const today = istDay(now);
  const cal = calendarOf({ workingDays: p.introduction.studio.workingDays, holidays: p.introduction.studio.holidays });
  const onHold = (p.holds?.length ?? 0) > 0;
  const stage = p.stages[0] ?? null;
  const items = stage?.items ?? [];
  const gates = gateStagesOf(p);
  const progress = progressOf(items.map((i) => ({ id: i.id, stageId: 'design', weightBp: i.weightBp, inScope: i.inScope, done: i.doneAt !== null })));
  const stageBp = progress.stages.get('design')?.totalBp ?? 0;

  // Files the steps were ticked with (filed in the locker; may be drafts the customer never sees).
  const fileIds = items.map((i) => i.doneDocumentId).filter((x): x is string => Boolean(x));
  const stepFiles = fileIds.length
    ? await prisma.homeDocument.findMany({ where: { projectId, id: { in: fileIds } }, select: { id: true, title: true, storageKey: true } })
    : [];
  const designDocs = p.documents;
  /* Unticks (owner, 12 Nov 2026): the voided delays drop out; each untick shows in its step's history. */
  const [voided, unticks] = await Promise.all([
    prisma.homeProjectEvent.findMany({ where: { projectId, type: 'design.delay_voided' }, select: { refId: true } }),
    prisma.homeStepUntick.findMany({ where: { projectId }, orderBy: { at: 'asc' }, select: { stepId: true, byId: true, at: true, reason: true, tickedAt: true, tickedById: true, doneNote: true, doneDocumentId: true } }),
  ]);
  const voidedIds = new Set(voided.map((v) => v.refId));
  const untickPeople = [...new Set(unticks.flatMap((u) => [u.byId, u.tickedById]).filter((x): x is string => typeof x === 'string'))];
  const untickNames = untickPeople.length ? await prisma.user.findMany({ where: { id: { in: untickPeople } }, select: { id: true, name: true } }) : [];
  const nameOf = (id: string | null | undefined) => (id ? untickNames.find((u) => u.id === id)?.name?.trim() || 'Someone' : 'Someone');
  const untickDocIds = unticks.map((u) => u.doneDocumentId).filter((x): x is string => typeof x === 'string');
  const untickDocs = untickDocIds.length ? await prisma.homeDocument.findMany({ where: { projectId, id: { in: untickDocIds } }, select: { id: true, title: true } }) : [];
  const historyOf = (stepId: string): DesignStepView['history'] =>
    unticks
      .filter((u) => u.stepId === stepId)
      .map((u) => ({
        tickedOn: istDay(u.tickedAt),
        tickedBy: nameOf(u.tickedById),
        note: u.doneNote,
        file: u.doneDocumentId ? (untickDocs.find((d) => d.id === u.doneDocumentId)?.title ?? null) : null,
        untickedOn: istDay(u.at),
        untickedBy: nameOf(u.byId),
        reason: u.reason,
      }));
  /* Project documents (DESIGN-PROCESS-PLAN.md §3): version numbers from the chain and the client's answers, names we make, finals. */
  const lastAnswer = new Map<string, 'APPROVED' | 'CHANGES'>();
  for (const r of [...p.designReviews].sort((a, b) => a.at.getTime() - b.at.getTime())) lastAnswer.set(r.documentId, r.verdict);
  const approvedIds = new Set([...lastAnswer.entries()].filter(([, v]) => v === 'APPROVED').map(([k]) => k));
  const labels = versionLabels(designDocs, approvedIds);
  const docName = p.introduction.studio.branding?.documentName?.trim() || studio;
  const clientFull = brief.contactName?.trim() || brief.user?.name?.trim() || customerFirst;
  const fileNameOf = (d: (typeof designDocs)[number]) =>
    isDocType(d.designKind)
      ? docFileName({ type: d.designKind, room: d.room, studio: docName, client: clientFull, at: d.createdAt, version: labels.get(d.id) ?? '1.0', ext: extOf(d.storageKey) })
      : d.title;
  const [urls, downloads] = await Promise.all([
    signedDocUrls(stepFiles.map((f) => f.storageKey)).catch(() => [] as string[]),
    signedDocDownloads(designDocs.map((d) => ({ key: d.storageKey, name: fileNameOf(d) }))).catch(() => [] as string[]),
  ]);
  const fileUrl = new Map(stepFiles.map((f, i) => [f.id, { id: f.id, title: f.title, url: urls[i] ?? '' }]));
  const docUrl = new Map(designDocs.map((d, i) => [d.id, downloads[i] ?? '']));
  const finals: FinalView[] = finalsOf(
    designDocs
      .filter((d) => !d.deletedAt && isDocType(d.designKind))
      .map((d) => ({ id: d.id, type: d.designKind as DocType, room: d.room, version: d.version, supersedesId: d.supersedesId, shared: d.sharedAt !== null, answer: lastAnswer.get(d.id) ?? null, at: d.createdAt, markedFinal: d.markedFinalAt !== null })),
  ).map((f) => {
    const d = designDocs.find((x) => x.id === f.id)!;
    return { ...f, typeLabel: DOC_TYPES[f.type].label, versionLabel: labels.get(f.id) ?? '1.0', on: istDay(d.createdAt), url: docUrl.get(f.id) ?? '', fileName: fileNameOf(d) };
  });

  const locks = chainLocks(items.map((i) => ({ gatePayment: i.gatePayment, done: i.doneAt !== null, inScope: i.inScope })), gates);
  const steps: DesignStepView[] = items.map((i, k) => {
    const plannedOn = i.plannedOn ? dayFromDb(i.plannedOn) : null;
    const done = i.doneAt !== null;
    const lockedBy = locks[k] ?? null;
    return {
      id: i.id,
      label: i.label,
      responsible: isResponsible(i.responsible) ? i.responsible : null,
      responsibleLabel: isResponsible(i.responsible) ? RESPONSIBLE_LABEL[i.responsible] : null,
      needsDocument: i.needsDocument,
      gatePayment: i.gatePayment,
      lockedBy,
      inScope: i.inScope,
      done,
      doneOn: i.doneAt ? istDay(i.doneAt) : null,
      plannedOn,
      firstPlannedOn: i.firstPlannedOn && dayFromDb(i.firstPlannedOn) !== (done && i.doneAt ? istDay(i.doneAt) : plannedOn) ? dayFromDb(i.firstPlannedOn) : null,
      lateDays: i.inScope && !lockedBy && !onHold ? lateDays({ plannedOn, done }, today, cal) : 0,
      sharePct: i.inScope && stageBp > 0 ? Math.round(((progress.weights.get(i.id) ?? 0) * 1000) / stageBp) / 10 : 0,
      doneNote: i.doneNote,
      beforeJoining: i.doneSource === 'BEFORE_JOINING',
      doneFile: i.doneDocumentId ? (fileUrl.get(i.doneDocumentId) ?? null) : null,
      history: historyOf(i.id),
      moves: i.delays.filter((d) => !voidedIds.has(d.id)).map((d) => ({
        from: dayFromDb(d.fromDate),
        to: dayFromDb(d.toDate),
        side: d.side,
        reason: reasonLabel(d.reason),
        note: d.note,
        at: d.at.toISOString(),
        counted: countsAsDelay(d.reason),
      })),
      milestone: i.customerMilestone,
      group: i.room,
      effortMin: i.effortMin,
      approvalKind: i.approvalKind,
      payment: (() => {
        if (i.gatePayment === null) return null;
        const g = (gates ?? []).find((x) => x.index === i.gatePayment);
        return g ? { label: g.label, recorded: g.state === 'paid' } : null;
      })(),
      tasks: i.tasks.map((t) => ({ id: t.id, label: t.label, done: t.doneAt !== null })),
    };
  });
  const lastOpen = [...steps].reverse().find((s) => s.inScope && !s.done && s.plannedOn);
  const stageEnd = stage ? dayFromDb(stage.plannedEnd) : null;
  const overrunDays = onHold
    ? 0
    : lastOpen?.plannedOn && stageEnd && lastOpen.plannedOn > stageEnd
      ? Math.round((Date.parse(lastOpen.plannedOn) - Date.parse(stageEnd)) / 86_400_000)
      : 0;

  const answers = p.designReviews.map((r) => ({ documentId: r.documentId, verdict: r.verdict, comment: r.comment, at: r.at }));
  const drawings: DrawingView[] = drawingsOf(designDocs, answers).map((d) => {
    const w = waitingDays(d, now);
    return {
      id: d.id,
      title: d.title,
      kind: d.kind,
      kindLabel: DESIGN_KINDS[d.kind],
      room: d.room,
      version: d.version,
      revisions: d.revisions,
      state: d.state,
      url: docUrl.get(d.id) ?? '',
      versionLabel: labels.get(d.id) ?? '1.0',
      fileName: fileNameOf(designDocs.find((x) => x.id === d.id)!),
      sharedOn: d.sharedAt ? istDay(d.sharedAt) : null,
      waitingDays: w,
      answer: d.answer ? { verdict: d.answer.verdict, comment: d.answer.comment, on: istDay(d.answer.at) } : null,
      askedFor: d.askedFor,
      reminder: w >= 3 ? reminderText(customerFirst, d, studio) : null,
    };
  });

  /* From sales: the notes and voice note marked with the sales final the project was booked on (DESIGN-PROCESS-PLAN.md §4.2). */
  const sq = p.signedQuoteId
    ? await prisma.studioQuote
        .findUnique({ where: { id: p.signedQuoteId }, select: { salesFinalNotes: true, salesFinalVoicePath: true, salesFinalAt: true, salesFinalById: true, category: true } })
        .catch(() => null)
    : null;
  const salesBy = sq?.salesFinalById ? await prisma.studioMember.findUnique({ where: { id: sq.salesFinalById }, select: { user: { select: { name: true } } } }).catch(() => null) : null;
  const voiceUrl = sq?.salesFinalVoicePath ? ((await signedLeadFileLinks([sq.salesFinalVoicePath]).catch(() => new Map<string, string>())).get(sq.salesFinalVoicePath) ?? null) : null;
  const fromSales = sq && (sq.salesFinalNotes || voiceUrl) ? { notes: sq.salesFinalNotes, voiceUrl, by: salesBy?.user.name?.trim() || null, on: sq.salesFinalAt ? istDay(sq.salesFinalAt) : null } : null;
  const category = p.category ?? sq?.category ?? null;

  const canAssign = may('design.assign');
  // The quotations (numbers, links) and the frozen totals go to those who see payments or write quotes — a designer too since the lifecycle (owner, 13 Oct 2026: designers see money on their projects).
  const seesQuotes = may('payment.read') || may('quote.write');
  const [designers, signed, designFinal, rooms] = await Promise.all([
    canAssign
      ? prisma.studioMember.findMany({
          where: { studioId: check.member.studioId, status: 'ACTIVE', role: { in: ['DESIGNER', 'PM', 'OWNER'] } },
          orderBy: { createdAt: 'asc' },
          select: { id: true, role: true, user: { select: { name: true, phone: true, email: true } } },
        })
      : Promise.resolve([]),
    seesQuotes && p.signedQuoteId ? prisma.studioQuote.findFirst({ where: { id: p.signedQuoteId, studioId: p.introduction.studioId }, select: { id: true, number: true } }) : Promise.resolve(null),
    seesQuotes && p.signedQuoteId
      ? prisma.studioQuote.findFirst({
          where: p.designFinalQuoteId
            ? { id: p.designFinalQuoteId, studioId: p.introduction.studioId }
            : { studioId: p.introduction.studioId, basedOnId: p.signedQuoteId, stage: 'DESIGN' },
          orderBy: { createdAt: 'desc' },
          select: { id: true, number: true, status: true },
        })
      : Promise.resolve(null),
    prepForBrief(brief.id).catch(() => [] as OpsPrepRoom[]),
  ]);

  const nextS = nextStep(steps);
  return {
    ok: true,
    tab: {
      projectId,
      today,
      calendar: { workingDays: [...cal.workingDays], holidays: [...cal.holidays] },
      onHold,
      customerFirst,
      studio,
      bhk: bhkOf(brief.propertyType),
      designer: p.designer ? { id: p.designer.id, name: p.designer.user.name || p.designer.user.phone || 'Designer' } : null,
      designers: designers.map((m) => ({ id: m.id, name: m.user.name || m.user.phone || m.user.email || 'Someone', role: m.role })),
      stage: stage
        ? { id: stage.id, name: stage.name, plannedStart: dayFromDb(stage.plannedStart), plannedEnd: dayFromDb(stage.plannedEnd), done: stage.actualEnd !== null }
        : null,
      steps,
      pct: progress.stages.get('design')?.pct ?? null,
      next: nextS,
      overrunDays,
      legacySteps: items.length > 0 && items.every((i) => !i.responsible),
      payments: (readSignedStages(p.paymentPhases) ?? []).map((s, index) => ({ index, label: s.label })),
      moodBoard: {
        sharedOn: p.moodBoardSharedAt ? istDay(p.moodBoardSharedAt) : null,
        note: p.moodBoardNote,
        rooms,
        roomOptions: ROOM_KEYS.map((key) => ({ key, label: ROOM_LABELS[key], pieces: elementsForRoom(key).map((e) => ({ slug: e.slug, label: e.label })) })),
      },
      visits: p.siteVisits.map((v) => ({ id: v.id, at: v.at.toISOString(), purpose: v.purpose, status: v.status, note: v.note, clientAnswer: v.clientAnswer, clientReason: v.clientReason })),
      measurements: p.measurements.map((m) => ({ room: m.room, length: fmt(m.lengthMm), width: fmt(m.widthMm), height: fmt(m.heightMm), note: m.note })),
      drawings,
      finals,
      fromSales,
      category,
      changeRounds: [...lastAnswer.entries()].filter(([id, v]) => v === 'CHANGES' && designDocs.some((d) => d.id === id && d.designKind === 'RENDER_3D')).length,
      handoverMissing: handoverMissing(finals),
      final: {
        seesQuotes,
        signed: seesQuotes ? (signed ?? null) : null,
        designFinal: seesQuotes ? (designFinal ?? null) : null,
        closedOn: p.designClosedAt ? istDay(p.designClosedAt) : null,
        changes: seesQuotes && p.designClosedAt ? readDesignChanges(p.designChanges) : null,
      },
      canWork: may('design.work'),
      canAssign,
      canClose: may('design.close'),
      canEditPlan: may('plan.edit'),
      canUntick: !check.member.viewOnly && (may('plan.edit') || mayApproveHold(check.member)),
      canSetEnd: !check.member.viewOnly && mayApproveHold(check.member),
    },
  };
}

// ── The designers' page ───────────────────────────────────────

export interface DesignProjectRow {
  id: string;
  home: string;
  customer: string;
  bhk: number | null;
  pct: number;
  next: { label: string; plannedOn: string | null; lockedBy: string | null } | null;
  due: number;
  late: number;
  /** The design stage's planned end. */
  endsOn: string | null;
}

export interface DesignerRow {
  id: string | null;
  name: string;
  projects: DesignProjectRow[];
  load: ReturnType<typeof designerLoad>;
}

export interface DesignWorkload {
  /** Owner or PM: every designer. A designer: only themself. */
  everyone: boolean;
  today: string;
  designers: DesignerRow[];
}

/**
 * The designers' page: every project still in design (its DESIGN stage not
 * done, not cancelled), grouped by designer, with what is next, due this
 * week and late, and each designer's rough load. Projects nobody designs yet
 * come under "No designer yet" for the owner and PM.
 */
export async function designWorkload(now = new Date()): Promise<DesignWorkload | null> {
  const member = await currentMember();
  if (!member || member.status !== 'ACTIVE') return null;
  const everyone = can(member, 'design.workload');
  if (!everyone && member.role !== 'DESIGNER') return null;
  const today = istDay(now);
  const projects = await prisma.homeProject.findMany({
    where: {
      cancelledAt: null,
      introduction: { studioId: member.studioId },
      stages: { some: { kind: 'DESIGN', actualEnd: null } },
      ...(everyone ? {} : { designerId: member.id, team: { some: { memberId: member.id } } }),
    },
    orderBy: { startOn: 'asc' },
    take: 300,
    select: {
      id: true,
      designerId: true,
      ...GATE_SELECT,
      /* On hold (owner, 12 Nov 2026): nothing counts as late. */
      holds: { where: { status: 'ON' }, take: 1, select: { id: true } },
      introduction: { select: { brief: { select: { society: true, locality: true, propertyType: true, contactName: true, user: { select: { name: true } } } } } },
      stages: {
        where: { kind: 'DESIGN' },
        take: 1,
        select: { plannedEnd: true, items: { orderBy: { sortOrder: 'asc' }, select: { id: true, label: true, weightBp: true, inScope: true, doneAt: true, plannedOn: true, gatePayment: true, responsible: true, effortMin: true } } },
      },
    },
  });
  const members = await prisma.studioMember.findMany({
    where: { studioId: member.studioId, ...(everyone ? { OR: [{ role: 'DESIGNER', status: 'ACTIVE' }, { designing: { some: {} } }] } : { id: member.id }) },
    orderBy: { createdAt: 'asc' },
    select: { id: true, user: { select: { name: true, phone: true } } },
  });
  // Money stays inside for a designer: only the gate's word is read here, and only to say a step is locked.
  const studio = await prisma.studio.findUnique({ where: { id: member.studioId }, select: { workingDays: true, holidays: { select: { day: true } } } });
  const cal = studio ? calendarOf(studio) : DEFAULT_CALENDAR;
  const rows = projects.map((p) => {
    const b = p.introduction.brief;
    const st = p.stages[0];
    const items = st?.items ?? [];
    const gates = gateStagesOf(p);
    const locks = chainLocks(items.map((i) => ({ gatePayment: i.gatePayment, done: i.doneAt !== null, inScope: i.inScope })), gates);
    const steps = items.map((i, k) => ({ ...i, done: i.doneAt !== null, plannedOn: i.plannedOn ? dayFromDb(i.plannedOn) : null, lockedBy: locks[k] ?? null }));
    const progress = progressOf(steps.map((i) => ({ id: i.id, stageId: 'd', weightBp: i.weightBp, inScope: i.inScope, done: i.done })));
    const n = nextStep(steps);
    const dl = p.holds?.length ? { ...dueAndLate(steps, today), late: 0 } : dueAndLate(steps, today);
    const bhk = bhkOf(b.propertyType);
    const pct = progress.stages.get('d')?.pct ?? 0;
    const endsOn = st ? dayFromDb(st.plannedEnd) : null;
    return {
      designerId: p.designerId,
      /* On hold: no work is asked of the designer, so it adds nothing to the load. */
      load: p.holds?.length ? { leftMin: 0, dueMin: 0 } : { leftMin: designerMinutesLeft(steps, bhk, pct), dueMin: designerMinutesDue(steps, bhk, pct, loadWindowEnd(today)) },
      row: {
        id: p.id,
        home: homeLabel(b),
        customer: firstName(b.contactName || b.user?.name),
        bhk,
        pct,
        next: n ? { label: n.label, plannedOn: n.plannedOn, lockedBy: n.lockedBy } : null,
        due: dl.due,
        late: dl.late,
        endsOn,
      } satisfies DesignProjectRow,
    };
  });
  const designers: DesignerRow[] = members.map((m) => {
    const mine = rows.filter((r) => r.designerId === m.id);
    return { id: m.id, name: m.user.name || m.user.phone || 'Designer', projects: mine.map((r) => r.row), load: designerLoad(mine.map((r) => r.load), today, cal) };
  });
  if (everyone) {
    const nobody = rows.filter((r) => !r.designerId).map((r) => r.row);
    if (nobody.length) designers.push({ id: null, name: 'No designer yet', projects: nobody, load: designerLoad([], today, cal) });
  }
  return { everyone, today, designers };
}
