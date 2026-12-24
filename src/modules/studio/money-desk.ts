import 'server-only';

/**
 * The Money desk's figures (owner, 23 Dec 2026; rules in money-desk-rules.ts).
 * For whoever sees Money due (owner, accounts, design head): the projects are
 * the ones Money due reads (`projectsVisibleTo(member, 'payments')`), so the
 * desk never shows money the person could not open on Payments.
 */

import { prisma } from '@/lib/prisma';
import { fromDb } from '@/lib/money';
import { currentMember, type StudioMemberRef } from '@/modules/studio/access';
import { projectsVisibleTo } from '@/modules/studio/roles';
import { siteLabel } from '@/modules/studio/team-rules';
import { readSignedStages } from '@/modules/portal/payments';
import { ELECTRICAL } from '@/modules/project/electrical-rules';
import { dueDates } from '@/modules/project/payment-ledger';
import { ledgerOf } from '@/modules/project/payments-flow';
import { seesMoneyDue } from '@/modules/project/statement';
import { dayFromDb, istDay } from '@/modules/project/working-days';
import { GATE_SELECT } from '@/modules/studio-design/store';
import { execGateIndex } from '@/modules/studio-crews/exec-gates';
import { readCrewSettings } from '@/modules/studio-crews/settings';
import {
  closurePayments,
  collectedByMonth,
  duePayments,
  paidNotInvoiced,
  waitingOnPayment,
  type ClosureRow,
  type DeskLock,
  type DeskProjectInput,
  type DueRow,
  type MonthTotal,
  type UninvoicedRow,
  type WaitingRow,
} from './money-desk-rules';

export interface BillRow {
  id: string;
  projectId: string;
  client: string;
  title: string;
  electrical: boolean;
  approvedOn: string | null;
  totalPaise: number;
}

export interface PettyRow {
  id: string;
  who: string;
  projectId: string;
  project: string;
  amountPaise: number;
  spentOn: string;
  why: string;
}

export interface MoneyDesk {
  today: string;
  collectedThisMonthPaise: number;
  paymentsThisMonth: number;
  collectedLastMonthPaise: number;
  invoicesThisMonth: number;
  due: DueRow[];
  uninvoiced: UninvoicedRow[];
  bills: BillRow[];
  petty: PettyRow[];
  pettyCount: number;
  waiting: WaitingRow[];
  months: MonthTotal[];
  closures: ClosureRow[];
  liveProjects: number;
  /** May open a project's Payments tab (accounts opens projects through Payments, not the workspace). */
  canOpen: boolean;
}

const clientOf = (b: { contactName: string | null; user: { name: string | null } | null }): string => b.contactName?.trim() || b.user?.name?.trim() || 'Client';

export async function moneyDeskFor(given?: StudioMemberRef, now = new Date()): Promise<MoneyDesk | null> {
  const member = given ?? (await currentMember());
  if (!member || !seesMoneyDue(member)) return null;
  const today = istDay(now);
  const monthStart = new Date(`${today.slice(0, 8)}01T00:00:00+05:30`);
  const [rows, studio, invoicesThisMonth, pettyDb, pettyCount] = await Promise.all([
    prisma.homeProject.findMany({
      where: { ...projectsVisibleTo(member, 'payments'), cancelledAt: null },
      orderBy: { startOn: 'desc' },
      take: 400,
      select: {
        ...GATE_SELECT,
        id: true,
        phase: true,
        closedOutAt: true,
        outcome: true,
        paidPhases: true,
        provisionalHandoverAt: true,
        invoices: { select: { stageIndex: true } },
        changeOrders: { where: { status: 'APPROVED' }, select: { id: true, number: true, title: true, kind: true, totalPaise: true, decidedAt: true } },
        stages: { where: { kind: { not: 'DESIGN' } }, select: { items: { where: { doneAt: null, inScope: true }, orderBy: { sortOrder: 'asc' }, select: { label: true, gatePayment: true, plannedOn: true } } } },
        introduction: { select: { brief: { select: { society: true, locality: true, propertyType: true, contactName: true, user: { select: { name: true } } } } } },
      },
    }),
    prisma.studio.findUnique({ where: { id: member.studioId }, select: { crewSettings: true } }),
    prisma.studioInvoice.count({ where: { studioId: member.studioId, issuedAt: { gte: monthStart } } }),
    prisma.studioPettyExpense.findMany({
      where: { studioId: member.studioId, reviewedAt: null, NOT: { flags: { equals: [] } } },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, memberName: true, homeProjectId: true, amountPaise: true, spentOn: true, note: true },
    }),
    prisma.studioPettyExpense.count({ where: { studioId: member.studioId, reviewedAt: null, NOT: { flags: { equals: [] } } } }),
  ]);
  const rules = readCrewSettings(studio?.crewSettings ?? null).execGates;

  const projects: DeskProjectInput[] = [];
  const bills: BillRow[] = [];
  const names = new Map<string, string>();
  for (const p of rows) {
    if (p.outcome === 'CANCELLED') continue;
    const ledger = ledgerOf(p);
    /* Running, or closed out but still owed money (as Money due). */
    if (p.closedOutAt && (ledger?.balancePaise ?? 0) <= 0) continue;
    const brief = p.introduction.brief;
    const client = clientOf(brief);
    names.set(p.id, client);
    const payments = readSignedStages(p.paymentPhases) ?? [];
    const locks: DeskLock[] = [];
    for (const s of p.stages)
      for (const i of s.items) {
        const at = execGateIndex({ label: i.label, gatePayment: i.gatePayment }, rules, payments);
        if (at === null) continue;
        const stage = ledger?.stages.find((x) => x.index === at);
        if (!stage || stage.openPaise <= 0) continue;
        locks.push({ stageIndex: at, payment: stage.label, step: i.label, plannedOn: i.plannedOn ? dayFromDb(i.plannedOn) : null });
      }
    projects.push({
      id: p.id,
      client,
      flat: siteLabel(brief),
      ledger,
      dueOn: dueDates(p.paidPhases),
      locks,
      invoiced: new Set(p.invoices.map((x) => x.stageIndex)),
      phase: p.phase,
      handedOverOn: p.provisionalHandoverAt ? istDay(p.provisionalHandoverAt) : null,
    });
    for (const o of p.changeOrders)
      bills.push({
        id: o.id,
        projectId: p.id,
        client,
        title: o.kind === ELECTRICAL ? 'Electrical bill' : o.title || `Extra work ${o.number}`,
        electrical: o.kind === ELECTRICAL,
        approvedOn: o.decidedAt ? istDay(o.decidedAt) : null,
        totalPaise: fromDb(o.totalPaise),
      });
  }

  const months = collectedByMonth(projects, today);
  const thisMonth = months[months.length - 1]!;
  const lastMonth = months[months.length - 2];
  const paymentsThisMonth = projects.reduce((n, p) => n + (p.ledger?.rows.filter((r) => r.counts && r.status !== 'earlier' && r.receivedOn.startsWith(thisMonth.month)).length ?? 0), 0);

  return {
    today,
    collectedThisMonthPaise: thisMonth.paise,
    paymentsThisMonth,
    collectedLastMonthPaise: lastMonth?.paise ?? 0,
    invoicesThisMonth,
    due: duePayments(projects, today),
    uninvoiced: paidNotInvoiced(projects, today),
    bills: bills.sort((a, b) => (b.approvedOn ?? '').localeCompare(a.approvedOn ?? '')),
    petty: pettyDb.map((e) => ({
      id: e.id,
      who: e.memberName?.trim() || 'Someone',
      projectId: e.homeProjectId,
      project: names.get(e.homeProjectId) ?? 'A project',
      amountPaise: fromDb(e.amountPaise),
      spentOn: dayFromDb(e.spentOn),
      why: e.note?.trim() || 'Expense',
    })),
    pettyCount,
    waiting: waitingOnPayment(projects, today),
    months,
    closures: closurePayments(projects),
    liveProjects: projects.length,
    canOpen: member.role !== 'ACCOUNTS',
  };
}
