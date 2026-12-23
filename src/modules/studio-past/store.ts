import 'server-only';

/**
 * Past projects (owner, 19 Dec 2026): reads and writes. Rules in rules.ts.
 *
 * Who: `past.manage` (the owner, directors included, and accounts; an
 * accounts member marked "Past projects only" has nothing else). Reads ask it
 * of the member as their own screens are drawn (`asSeenBy`, so a staff view
 * sees the portal); writes ask it of the member as they are, so a staff view
 * writes nothing.
 *
 * Dates (owner, 19 Dec 2026, for audits): an invoice is dated the day it is
 * actually made, in that day's financial year, and prints the day the payment
 * was received beside it. Nothing is back-dated; the stored `issuedAt` is the
 * real moment of numbering.
 *
 * What is locked: a payment with an invoice number keeps its day and amount,
 * and a project with one keeps its quotation, so a printed invoice always
 * prints the same again. Bringing the sheet in again changes only the clients
 * none of whose payments are numbered yet.
 *
 * Apart from the studio software (owner, 19 Dec 2026: "it shouldn't interfere
 * with any of the studio software data"): this module writes only its own
 * three tables (past projects, payments, invoices) and the audit log. It reads
 * the studio's branding for the invoice header, and nothing else.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { fromDb, toDb } from '@/lib/money';
import { can, currentMember, type StudioMemberRef } from '@/modules/studio/access';
import { asSeenBy } from '@/modules/studio/roles';
import { issuerFor, type DocIssuer } from '@/modules/project/invoice';
import { indianFyStart, invoiceNumber } from '@/modules/project/invoice-rules';
import { istToday } from '@/modules/project/own-project';
import { readQuotesPdf } from './quote-pdf';
import {
  pastPrefix,
  checkPaidOn,
  invoiceBody,
  kindOf,
  ledgerCsv,
  ledgerRows,
  numberingOrder,
  readQuoteLines,
  readSheetRows,
  type LedgerRow,
  type PastInvoiceBody,
  type PastKind,
  type PastProjectFacts,
  clientKey as keyOf,
} from './rules';

export type PastResult<T extends object = object> = ({ ok: true; message: string } & T) | { ok: false; error: string };

const NOT_ALLOWED = 'Only the owner and accounts work on these projects.';

/** The member, when they may see the portal; `write` when they may change it too. */
export async function pastAccess(): Promise<{ member: StudioMemberRef; write: boolean } | null> {
  const member = await currentMember();
  if (!member || !can(asSeenBy(member), 'past.manage')) return null;
  return { member, write: can(member, 'past.manage') };
}

async function writer(): Promise<StudioMemberRef | null> {
  const a = await pastAccess();
  return a?.write ? a.member : null;
}

async function audit(member: StudioMemberRef, action: string, entityId: string, after: object) {
  await prisma.auditLog
    .create({ data: { actorId: member.userId, action, entityType: 'StudioPastProject', entityId, after } })
    .catch((error: unknown) => console.error('[past] audit write failed', action, error));
}

// ── Reading ────────────────────────────────────────────────────

/** The day a moment falls on in India, "YYYY-MM-DD". */
const istDay = (at: Date) => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export interface PastPaymentView {
  id: string;
  position: number;
  amountPaise: number;
  paidOn: string | null;
  invoiceNumber: string | null;
  /** The day its invoice was made (India), "YYYY-MM-DD". */
  issuedOn: string | null;
}

export interface PastProjectView {
  id: string;
  clientName: string;
  kind: PastKind;
  receivedPaise: number;
  quoteNumber: string | null;
  quoteTotalPaise: number | null;
  /** Why its invoices cannot be made yet, or null. */
  problem: string | null;
  payments: PastPaymentView[];
}

const PROJECT_SELECT = {
  id: true,
  clientName: true,
  clientKey: true,
  quoteNumber: true,
  quoteLines: true,
  quoteTaxablePaise: true,
  quoteTotalPaise: true,
  payments: { orderBy: { position: 'asc' }, select: { id: true, position: true, amountPaise: true, paidOn: true, invoice: { select: { number: true, issuedAt: true } } } },
} satisfies Prisma.StudioPastProjectSelect;

type ProjectRow = Prisma.StudioPastProjectGetPayload<{ select: typeof PROJECT_SELECT }>;

function factsOf(p: ProjectRow): PastProjectFacts {
  return {
    receivedPaise: p.payments.reduce((a, x) => a + fromDb(x.amountPaise), 0),
    quoteLines: readQuoteLines(p.quoteLines),
    quoteTotalPaise: p.quoteTotalPaise === null ? null : fromDb(p.quoteTotalPaise),
    quoteTaxablePaise: p.quoteTaxablePaise === null ? null : fromDb(p.quoteTaxablePaise),
  };
}

function viewOf(p: ProjectRow): PastProjectView {
  const facts = factsOf(p);
  const payments = p.payments.map((x) => ({
    id: x.id,
    position: x.position,
    amountPaise: fromDb(x.amountPaise),
    paidOn: x.paidOn,
    invoiceNumber: x.invoice?.number ?? null,
    issuedOn: x.invoice ? istDay(x.invoice.issuedAt) : null,
  }));
  const first = payments[0];
  const body = first ? invoiceBody(facts, payments, first.position) : null;
  return {
    id: p.id,
    clientName: p.clientName,
    kind: kindOf(facts.receivedPaise),
    receivedPaise: facts.receivedPaise,
    quoteNumber: p.quoteNumber,
    quoteTotalPaise: facts.quoteTotalPaise,
    problem: body && !body.ok ? body.error : null,
    payments,
  };
}

export interface PastList {
  write: boolean;
  projects: PastProjectView[];
}

export async function pastProjects(): Promise<PastList | null> {
  const a = await pastAccess();
  if (!a) return null;
  const rows = await prisma.studioPastProject.findMany({ where: { studioId: a.member.studioId }, orderBy: { clientKey: 'asc' }, select: PROJECT_SELECT });
  return { write: a.write, projects: rows.map(viewOf) };
}

/** The Accounts tab: every payment of every project, with the GST its invoice shows. */
export async function pastLedger(): Promise<{ write: boolean; rows: LedgerRow[] } | null> {
  const a = await pastAccess();
  if (!a) return null;
  const rows = await prisma.studioPastProject.findMany({ where: { studioId: a.member.studioId }, select: PROJECT_SELECT });
  return {
    write: a.write,
    rows: ledgerRows(
      rows.map((p) => {
        const v = viewOf(p);
        return { ...factsOf(p), id: v.id, clientName: v.clientName, payments: v.payments };
      }),
    ),
  };
}

/** The ledger as a CSV for the CA; one audit line per download. */
export async function pastLedgerCsv(): Promise<{ ok: true; body: string; filename: string } | { ok: false; status: number; error: string }> {
  const a = await pastAccess();
  if (!a) return { ok: false, status: 404, error: 'Not found.' };
  const ledger = await pastLedger();
  if (!ledger) return { ok: false, status: 404, error: 'Not found.' };
  await audit(a.member, 'studio.past.export', a.member.studioId, { rows: ledger.rows.length });
  /* A byte-order mark so Excel reads the rupee amounts and names as UTF-8. */
  return { ok: true, body: `\uFEFF${ledgerCsv(ledger.rows)}`, filename: `projects-accounts-${istDay(new Date())}.csv` };
}

export async function pastProject(id: string): Promise<{ write: boolean; project: PastProjectView } | null> {
  const a = await pastAccess();
  if (!a) return null;
  const row = await prisma.studioPastProject.findFirst({ where: { id: String(id), studioId: a.member.studioId }, select: PROJECT_SELECT });
  return row ? { write: a.write, project: viewOf(row) } : null;
}

// ── Bringing the sheet in ──────────────────────────────────────

export interface SheetImportResult {
  added: number;
  updated: number;
  /** Clients left as they were because one of their payments is already invoiced. */
  locked: number;
  payments: number;
  skippedRows: number[];
}

/**
 * The accounts sheet's rows (read in the browser): each client becomes a past
 * project, with their payments in the sheet's order. A client already here
 * gets the sheet's payments again, keeping a typed day where the payment at
 * that place has the same amount; unless any of their payments is numbered.
 */
export async function importPastSheet(rawRows: unknown): Promise<PastResult<SheetImportResult>> {
  const member = await writer();
  if (!member) return { ok: false, error: NOT_ALLOWED };
  if (!Array.isArray(rawRows) || rawRows.length > 5001) return { ok: false, error: 'That sheet is too big. Up to 5,000 rows at a time.' };
  const rows = rawRows.map((r) => (Array.isArray(r) ? r.slice(0, 50).map((c) => (typeof c === 'number' ? c : String(c ?? '').slice(0, 300))) : []));
  const read = readSheetRows(rows);
  if (!read.ok) return read;
  const studioId = member.studioId;
  const existing = await prisma.studioPastProject.findMany({
    where: { studioId, clientKey: { in: read.summary.clients.map((c) => c.key) } },
    select: { id: true, clientKey: true, payments: { select: { position: true, amountPaise: true, paidOn: true, invoice: { select: { id: true } } } } },
  });
  const byKey = new Map(existing.map((e) => [e.clientKey, e]));
  let added = 0;
  let updated = 0;
  let locked = 0;
  for (const c of read.summary.clients) {
    const found = byKey.get(c.key);
    if (found?.payments.some((p) => p.invoice)) {
      locked++;
      continue;
    }
    const days = new Map((found?.payments ?? []).map((p) => [p.position, { amount: fromDb(p.amountPaise), day: p.paidOn }]));
    const payments = c.paymentsPaise.map((amount, i) => {
      const before = days.get(i + 1);
      return { position: i + 1, amountPaise: toDb(amount), paidOn: before && before.amount === amount ? before.day : null };
    });
    await prisma.$transaction(async (tx) => {
      if (found) {
        await tx.studioPastPayment.deleteMany({ where: { projectId: found.id } });
        await tx.studioPastProject.update({ where: { id: found.id }, data: { clientName: c.name, payments: { create: payments } } });
      } else {
        await tx.studioPastProject.create({ data: { studioId, clientName: c.name, clientKey: c.key, payments: { create: payments } } });
      }
    });
    if (found) updated++;
    else added++;
  }
  await audit(member, 'studio.past.sheet', studioId, { added, updated, locked, payments: read.summary.payments, receivedPaise: read.summary.receivedPaise });
  const parts = [`${added} new`, updated ? `${updated} updated` : '', locked ? `${locked} left as they were (already invoiced)` : ''].filter(Boolean);
  return {
    ok: true,
    message: `Done: ${parts.join(', ')}. ${read.summary.payments} payments from ${read.summary.clients.length} clients.`,
    added,
    updated,
    locked,
    payments: read.summary.payments,
    skippedRows: read.skipped,
  };
}

// ── Bringing the quotations in ────────────────────────────────

export interface QuotesImportResult {
  matched: number;
  /** Quotation numbers whose client is not a past project here (by name). */
  unmatched: string[];
  /** Quotation numbers left alone because their project is already invoiced. */
  locked: string[];
  problems: string[];
}

/** The final quotations PDF: each quotation onto the past project of the same client name. */
export async function importPastQuotes(file: unknown): Promise<PastResult<QuotesImportResult>> {
  const member = await writer();
  if (!member) return { ok: false, error: NOT_ALLOWED };
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: 'Pick the quotations PDF.' };
  if (file.size > 10 * 1024 * 1024) return { ok: false, error: 'That PDF is over 10 MB.' };
  const read = readQuotesPdf(Buffer.from(await file.arrayBuffer()));
  if (read.quotes.length === 0) return { ok: false, error: read.problems[0] ?? 'No quotations could be read in that PDF.' };
  const projects = await prisma.studioPastProject.findMany({
    where: { studioId: member.studioId, clientKey: { in: read.quotes.map((q) => keyOf(q.client)) } },
    select: { id: true, clientKey: true, payments: { select: { invoice: { select: { id: true } } } } },
  });
  const byKey = new Map(projects.map((p) => [p.clientKey, p]));
  const unmatched: string[] = [];
  const locked: string[] = [];
  let matched = 0;
  for (const q of read.quotes) {
    const p = byKey.get(keyOf(q.client));
    if (!p) {
      unmatched.push(q.number);
      continue;
    }
    if (p.payments.some((x) => x.invoice)) {
      locked.push(q.number);
      continue;
    }
    await prisma.studioPastProject.update({
      where: { id: p.id },
      data: { quoteNumber: q.number.slice(0, 40), quoteLines: q.lines as unknown as Prisma.InputJsonValue, quoteTaxablePaise: toDb(q.taxablePaise), quoteTotalPaise: toDb(q.totalPaise) },
    });
    matched++;
  }
  await audit(member, 'studio.past.quotes', member.studioId, { matched, unmatched: unmatched.length, locked: locked.length, problems: read.problems.length });
  const parts = [`${matched} quotation${matched === 1 ? '' : 's'} matched`, unmatched.length ? `${unmatched.length} with no client of that name` : '', locked.length ? `${locked.length} left (already invoiced)` : '', read.problems.length ? `${read.problems.length} could not be read` : ''].filter(Boolean);
  return { ok: true, message: `${parts.join(', ')}.`, matched, unmatched, locked, problems: read.problems };
}

// ── The day a payment came in ─────────────────────────────────

export async function setPastPaidOn(paymentId: string, rawDay: unknown): Promise<PastResult> {
  const member = await writer();
  if (!member) return { ok: false, error: NOT_ALLOWED };
  const check = checkPaidOn(rawDay, istToday());
  if (!check.ok) return check;
  const pay = await prisma.studioPastPayment.findFirst({ where: { id: String(paymentId), project: { studioId: member.studioId } }, select: { id: true, projectId: true, invoice: { select: { number: true } } } });
  if (!pay) return { ok: false, error: 'That payment is not here.' };
  if (pay.invoice) return { ok: false, error: `Invoice ${pay.invoice.number} is already made for this payment, so its day stays.` };
  await prisma.studioPastPayment.update({ where: { id: pay.id }, data: { paidOn: check.day } });
  await audit(member, 'studio.past.paid_on', pay.projectId, { paymentId: pay.id, paidOn: check.day });
  return { ok: true, message: check.day ? 'Day saved.' : 'Day cleared.' };
}

// ── Numbering the invoices ────────────────────────────────────

const isUniqueClash = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/**
 * Gives every dated payment without an invoice its number, dated now: in the
 * order they were received, continuing this financial year's portal series
 * (HPLR/26-27/NNNN), which only the portal uses: the live invoices'
 * numbers (`StudioInvoice`) are never read or written here. Payments of a project that cannot be
 * invoiced yet (a Manufacturing project with no quotation) wait.
 */
export async function numberPastInvoices(): Promise<PastResult<{ numbered: number; waiting: number }>> {
  const member = await writer();
  if (!member) return { ok: false, error: NOT_ALLOWED };
  const studioId = member.studioId;
  const projects = await prisma.studioPastProject.findMany({ where: { studioId }, select: PROJECT_SELECT });
  const due: { paymentId: string; projectId: string; paidOn: string; clientKey: string; position: number }[] = [];
  let waiting = 0;
  for (const p of projects) {
    const view = viewOf(p);
    for (const pay of p.payments) {
      if (pay.invoice || !pay.paidOn) continue;
      if (view.problem) {
        waiting++;
        continue;
      }
      due.push({ paymentId: pay.id, projectId: p.id, paidOn: pay.paidOn, clientKey: p.clientKey, position: pay.position });
    }
  }
  if (due.length === 0) return { ok: true, message: waiting ? `Nothing to number: ${waiting} dated payment${waiting === 1 ? '' : 's'} wait for a quotation.` : 'Every dated payment already has its invoice.', numbered: 0, waiting };
  const prefix = pastPrefix((await issuerFor(studioId)).prefix);
  const ordered = numberingOrder(due);
  const now = new Date();
  const fyStart = indianFyStart(now);
  let numbered = 0;
  for (let attempt = 0; attempt < 4 && numbered < ordered.length; attempt++) {
    try {
      numbered += await prisma.$transaction(async (tx) => {
        let n = 0;
        const last = await tx.studioPastInvoice.aggregate({ where: { studioId, fyStart }, _max: { seq: true } });
        let seq = (last._max.seq ?? 0) + 1;
        for (const row of ordered) {
          const taken = await tx.studioPastInvoice.findUnique({ where: { paymentId: row.paymentId }, select: { id: true } });
          if (taken) continue;
          await tx.studioPastInvoice.create({ data: { studioId, paymentId: row.paymentId, fyStart, seq, number: invoiceNumber(prefix, fyStart, seq), issuedAt: now } });
          seq++;
          n++;
        }
        return n;
      }, { timeout: 60_000 });
    } catch (e) {
      if (!isUniqueClash(e)) throw e;
    }
  }
  await audit(member, 'studio.past.numbered', studioId, { numbered, waiting });
  return { ok: true, message: `${numbered} invoice${numbered === 1 ? '' : 's'} numbered${waiting ? `; ${waiting} wait for a quotation` : ''}.`, numbered, waiting };
}

// ── One payment's invoice ─────────────────────────────────────

export interface PastInvoice {
  projectId: string;
  issuer: DocIssuer;
  number: string;
  /** The day the invoice was made (India), "YYYY-MM-DD". */
  issuedOn: string;
  /** The day the payment was received. */
  paidOn: string;
  clientName: string;
  kind: PastKind;
  quoteNumber: string | null;
  position: number;
  of: number;
  body: Extract<PastInvoiceBody, { ok: true }>;
  receivedPaise: number;
  /** Received on this project up to and including this payment. */
  paidToDatePaise: number;
}

/** A numbered payment's invoice; null when not numbered, not this studio's, or not theirs to see. */
export async function pastInvoice(projectId: string, position: number): Promise<PastInvoice | null> {
  const a = await pastAccess();
  if (!a || !Number.isInteger(position) || position < 1) return null;
  const p = await prisma.studioPastProject.findFirst({ where: { id: String(projectId), studioId: a.member.studioId }, select: PROJECT_SELECT });
  const pay = p?.payments.find((x) => x.position === position);
  if (!p || !pay?.invoice || !pay.paidOn) return null;
  const facts = factsOf(p);
  const payments = p.payments.map((x) => ({ position: x.position, amountPaise: fromDb(x.amountPaise) }));
  const body = invoiceBody(facts, payments, position);
  if (!body.ok) return null;
  return {
    projectId: p.id,
    issuer: await issuerFor(a.member.studioId),
    number: pay.invoice.number,
    issuedOn: istDay(pay.invoice.issuedAt),
    paidOn: pay.paidOn,
    clientName: p.clientName,
    kind: body.kind,
    quoteNumber: p.quoteNumber,
    position,
    of: p.payments.length,
    body,
    receivedPaise: facts.receivedPaise,
    paidToDatePaise: payments.filter((x) => x.position <= position).reduce((s, x) => s + x.amountPaise, 0),
  };
}
