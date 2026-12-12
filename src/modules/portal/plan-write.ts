/**
 * Writing a project's plan (quote-to-plan.ts) to its `HomeProject`: the
 * stages with their steps, the materials, and the documents
 * signing files. Takes the database client as an argument — the signing
 * transaction (choose.ts `signFinalQuote`) and the backfill script
 * (scripts/studio/build-plans.ts) pass their own — so it has no
 * `server-only` and no import of the app's Prisma client.
 */

import type { Prisma } from '@prisma/client';
import { FILED_CONTENT_TYPE, signedQuoteDocs } from './documents';
import { regst } from '@/modules/project/project-gst';
import { planSpanDays, quoteToPlan, type DesignPlanInput, type PlanMaterial, type PlanPayment, type PlanQuoteLine, type PlanStage, type SignedStageInput } from './quote-to-plan';

export type PlanDb = Pick<Prisma.TransactionClient, 'homeProjectStage' | 'homeMaterial' | 'homeDocument'>;

/** The stages, each with its steps, then the materials. One create per stage (steps nested), one for the materials. */
export async function writePlan(db: PlanDb, projectId: string, plan: { stages: PlanStage[]; materials: PlanMaterial[] }): Promise<void> {
  for (const s of plan.stages) {
    await db.homeProjectStage.create({
      data: {
        projectId,
        kind: s.kind,
        name: s.name,
        sortOrder: s.sortOrder,
        plannedStart: s.plannedStart,
        plannedEnd: s.plannedEnd,
        actualEnd: s.actualEnd,
        items: {
          create: s.items.map((it) => ({
            room: it.room,
            label: it.label,
            quoteLineId: it.quoteLineId,
            sortOrder: it.sortOrder,
            weightBp: it.weightBp,
            inScope: it.inScope,
            plannedOn: it.plannedOn,
            firstPlannedOn: it.plannedOn,
            doneAt: it.doneAt ?? null,
            doneSource: it.doneAt ? (it.doneSource ?? null) : null,
            customerMilestone: it.customerMilestone === true,
            // Studio OS Phase 2: a design step's who, file, payment gate and gap.
            ...(it.responsible
              ? {
                  responsible: it.responsible,
                  needsDocument: it.needsDocument === true,
                  gatePayment: it.gatePayment ?? null,
                  gapDays: it.gapDays ?? null,
                  // The design process: effort, the approval that ticks a client's step, the step's to-dos.
                  effortMin: it.effortMin ?? null,
                  approvalKind: it.approvalKind ?? null,
                  ...(it.tasks && it.tasks.length ? { tasks: { create: it.tasks.map((label, k) => ({ label, sortOrder: k })) } } : {}),
                }
              : {}),
          })),
        },
      },
      select: { id: true },
    });
  }
  if (plan.materials.length > 0) {
    await db.homeMaterial.createMany({
      data: plan.materials.map((m) => ({
        projectId,
        room: m.room,
        item: m.item,
        spec: m.spec,
        quoteLineId: m.quoteLineId,
        sortOrder: m.sortOrder,
      })),
    });
  }
}

/**
 * File the agreement and the signed quotation in the customer's Locker,
 * shared from the moment of signing (portal/documents.ts says what they
 * point at). When the studio started the project, the agreement stays
 * hidden until the studio asks the client to sign it (27 Oct 2026). `filedById` is the customer who signed; `byStudio` is false —
 * the studio did not upload them.
 */
export async function fileSignedQuote(
  db: PlanDb,
  projectId: string,
  quote: { id: string; number: string },
  filedById: string,
  at: Date,
  /** True when the studio started the project for its own client (project/own-project.ts) and so filed these. */
  byStudio = false,
): Promise<void> {
  await db.homeDocument.createMany({
    data: signedQuoteDocs(quote.id, quote.number).map((d) => ({
      projectId,
      kind: d.kind,
      title: d.title,
      storageKey: d.storageKey,
      originalName: d.originalName,
      contentType: FILED_CONTENT_TYPE,
      bytes: 0,
      uploadedById: filedById,
      byStudio,
      sharedAt: byStudio && d.kind === 'AGREEMENT' ? null : at,
      createdAt: at,
    })),
  });
}

// ── A signed project, whoever started it ───────────────────────

/** What creating a signed project writes to: the quote, the project and its plan. */
/**
 * Transaction limits for the writes that build a whole plan at signing or
 * booking (stages, ~44 steps, materials, payments, documents, events). Done
 * one row at a time, that outlasts Prisma's default 5 s on a slow connection
 * and is then rolled back with nothing started, so the signing transactions
 * pass these instead.
 */
export const PLAN_TX = { maxWait: 10_000, timeout: 30_000 } as const;

export type SignedProjectDb =PlanDb & Pick<Prisma.TransactionClient, 'studioQuote' | 'homeProject'>;

export interface SignedProjectInput {
  /** The introduction the project hangs off (One Interiors' or the studio's own client's). */
  introductionId: string;
  quote: { id: string; number: string; lines: PlanQuoteLine[] };
  startOn: Date;
  totalDays: number;
  /** The locked total, GST included. */
  contractPaise: number;
  /** The payment stages as the quote showed them. */
  stages: SignedStageInput[];
  signedAt: Date;
  /** Who filed the agreement and the quote in the Locker. */
  filedById: string;
  /** The studio filed them (its own client), not the customer signing in the app. */
  filedByStudio?: boolean;
  assuredRequestedAt?: Date | null;
  /** Studio OS Phase 2: the studio's design steps and the flat size (Hauspire's steps, usual design share when left out). */
  design?: DesignPlanInput | null;
  /**
   * GST on this % of the value (project-gst.ts), added to the stages after the
   * design advance and to the total, as the Payments tab's tick does. Left out
   * or null: no GST (a past project brought in, its value already with GST).
   */
  gstPct?: number | null;
}

/**
 * The one way a project is started from a quote — the customer signing in
 * the app (choose.ts `signFinalQuote`) and a studio starting its own
 * client's project (project/own-project.ts) both call this, inside their own
 * transaction: the quote is marked accepted, the project is created with
 * the total and the payment stages locked (split with `splitAcross`, so they
 * sum to the contract exactly), the plan is written and the agreement and
 * quote are filed in the Locker.
 */
export async function createSignedProject(db: SignedProjectDb, input: SignedProjectInput): Promise<{ id: string; payments: PlanPayment[] }> {
  const signed = await db.studioQuote.update({ where: { id: input.quote.id }, data: { status: 'ACCEPTED' }, select: { category: true } });
  const built = quoteToPlan({
    lines: input.quote.lines,
    startOn: input.startOn,
    totalDays: input.totalDays,
    contractPaise: input.contractPaise,
    stages: input.stages,
    // The quotation's category sets the design days (owner, 13 Nov 2026): Essential half of Premium's, Luxe 30% more.
    design: input.design ? { ...input.design, category: input.design.category ?? signed?.category ?? null } : null,
  });
  let payments = built.payments.map((s) => ({ label: s.label, pct: s.pct, amountPaise: s.amountPaise }));
  let contractPaise = input.contractPaise;
  const gstPct = input.gstPct ?? null;
  let gstPaise = 0;
  if (gstPct !== null) {
    const r = regst(payments, 0, gstPct);
    payments = r.stages.map((s) => ({ label: s.label, pct: s.pct, amountPaise: s.amountPaise }));
    contractPaise = r.totalPaise;
    gstPaise = r.gstPaise;
  }
  const created = await db.homeProject.create({
    data: {
      introductionId: input.introductionId,
      // Essential, Premium or Luxe, as the quotation was priced (DESIGN-PROCESS-PLAN.md §4.3).
      category: signed?.category ?? null,
      startOn: input.startOn,
      // Start to the last stage's end: design, then execution on the sheet's days (owner, 21 Nov 2026).
      totalDays: planSpanDays(input.startOn, built.stages) ?? input.totalDays,
      signedAt: input.signedAt,
      signedQuoteId: input.quote.id,
      contractPaise: BigInt(contractPaise),
      paymentPhases: payments,
      ...(gstPct !== null ? { gstPctOfValue: gstPct, gstPaise: BigInt(gstPaise) } : {}),
      assuredRequestedAt: input.assuredRequestedAt ?? null,
    },
    select: { id: true },
  });
  await writePlan(db, created.id, built);
  await fileSignedQuote(db, created.id, { id: input.quote.id, number: input.quote.number }, input.filedById, input.signedAt, input.filedByStudio ?? false);
  return { id: created.id, payments };
}
