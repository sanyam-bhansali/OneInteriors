import 'server-only';

import { prisma } from '@/lib/prisma';
import { currentMember } from '@/modules/studio/access';
import { projectsVisibleTo } from '@/modules/studio/roles';
import { siteLabel } from '@/modules/studio/team-rules';
import { dayFromDb, istDay } from './working-days';
import { ledgerOf } from './payments-flow';
import { seesMoneyDue } from './statement';
import { groupOf, moneyBook, type MoneyBook, type MoneyBookInput } from './money-book';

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
  changeOrderId: true,
} as const;

/** The money book for the people who see money due (owner, directors, accounts, PM, design head); null for anyone else. */
export async function moneyBookFor(): Promise<MoneyBook | null> {
  const member = await currentMember();
  if (!member || !seesMoneyDue(member)) return null;
  const projects = await prisma.homeProject.findMany({
    where: { ...projectsVisibleTo(member, 'payments'), cancelledAt: null },
    select: {
      id: true,
      phase: true,
      outcome: true,
      signedAt: true,
      startOn: true,
      signedQuoteId: true,
      paymentPhases: true,
      paidPhases: true,
      payments: { select: ROW_SELECT },
      quoteChanges: { select: { deltaPaise: true, stageIndex: true } },
      introduction: { select: { brief: { select: { society: true, locality: true, propertyType: true, contactName: true, user: { select: { name: true } } } } } },
    },
  });
  const quoteIds = projects.map((p) => p.signedQuoteId).filter((x): x is string => Boolean(x));
  const quotes = quoteIds.length ? await prisma.studioQuote.findMany({ where: { studioId: member.studioId, id: { in: quoteIds } }, select: { id: true, quoteDate: true, issuedOn: true } }) : [];
  const bookedOf = new Map(quotes.map((q) => [q.id, q.quoteDate ?? q.issuedOn ?? null]));
  const rows: MoneyBookInput[] = [];
  for (const p of projects) {
    const l = ledgerOf(p);
    if (!l) continue;
    const b = p.introduction.brief;
    /* The quotation's date (the booking date for a project from the records), else the day it was signed. */
    const quoteDay = p.signedQuoteId ? bookedOf.get(p.signedQuoteId) : null;
    const bookedOn = quoteDay ? dayFromDb(quoteDay) : p.signedAt ? istDay(p.signedAt) : p.startOn ? dayFromDb(p.startOn) : '0000-00-00';
    rows.push({
      id: p.id,
      label: siteLabel(b),
      customer: b.contactName?.trim() || b.user?.name?.trim() || 'Client',
      group: groupOf(p.phase, p.outcome),
      bookedOn,
      valuePaise: l.totalPaise,
      collectedPaise: l.paidPaise,
    });
  }
  return moneyBook(rows);
}
