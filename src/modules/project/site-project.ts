import 'server-only';

/**
 * Site mode · a project's own page (owner, 5 Dec 2026: "project should be
 * openable and have its own meta data with project information, payment
 * stages, all the important handover documents"). Read only. Anyone on the
 * project with `project.read` opens it; rupee amounts show only to a member
 * who may read payments (a site supervisor sees each stage's share and
 * whether it is paid, never the money).
 */

import { prisma } from '@/lib/prisma';
import { memberOnProject } from '@/modules/studio/access';
import { localityLabel } from '@/modules/brief/types';
import { projectDocuments } from '@/modules/studio-design/documents-store';
import { bhkLabel, clientName, homeLabel } from '@/modules/studio/workspace-view';
import { ledgerOf, MONEY_SELECT } from './payments-flow';
import { designFinalQuoteOf } from './statement';
import { rupees, type StageState } from './payment-ledger';
import { dayFromDb, istDay } from './working-days';
import { formatQty, UNIT_LABELS, type QuoteUnitName } from '@/modules/studio-quote/pricing';
import { ELECTRICAL } from './electrical-rules';
import { HOLD_REASONS, isHoldReason } from '@/modules/studio-hold/rules';
import { fromDb } from '@/lib/money';

/** Where an extra stands, in site words: may the site make it yet. */
export type SiteExtraState = 'client' | 'approved' | 'paid' | 'released' | 'declined';
const EXTRA_STATE: Partial<Record<string, SiteExtraState>> = { SENT_TO_CLIENT: 'client', APPROVED: 'approved', PAID: 'paid', RELEASED: 'released', DECLINED: 'declined' };

/** Millimetres as feet, one decimal: 2400 → "7.9". */
const ft = (mm: number) => (mm / 304.8).toFixed(1).replace(/\.0$/, '');

/** What a line measures, with no money: "7.9 × 6.9 ft", "12 sq ft", "3 each". */
function lineSize(l: { unit: QuoteUnitName; widthMm: number | null; heightMm: number | null; qtyMilli: number | null }): string | null {
  if (l.unit === 'AREA' && l.widthMm && l.heightMm) return `${ft(l.widthMm)} × ${ft(l.heightMm)} ft`;
  if (l.qtyMilli === null) return null;
  const q = formatQty(l.qtyMilli);
  return l.unit === 'SQFT' ? `${q} sq ft` : l.unit === 'RFT' ? `${q} running ft` : l.unit === 'UNIT' ? `${q} ${UNIT_LABELS.UNIT.toLowerCase()}` : q;
}

const ROLE_WORD: Record<string, string> = {
  OWNER: 'Owner',
  PM: 'Project manager',
  SUPERVISOR: 'Site supervisor',
  ACCOUNTS: 'Accounts',
  SALES: 'Sales',
  DESIGNER: 'Designer',
};

export interface SiteProjectView {
  id: string;
  client: string;
  phone: string | null;
  society: string | null;
  locality: string | null;
  size: string | null;
  home: string;
  startOn: string;
  /** The last stage's planned end: the handover day. */
  handoverOn: string | null;
  team: { name: string; role: string }[];
  stages: { name: string; from: string; to: string; state: 'done' | 'now' | 'next' }[];
  /** Null when nothing was signed in the app. */
  payments: { label: string; pct: number | null; state: StageState; amount: string | null; paidOn: string | null }[] | null;
  /** Shown only to a member who may read payments. */
  totals: { total: string; paid: string; balance: string } | null;
  documents: { key: string; label: string; on: string; url: string; fileName: string }[];
  /** Handover document types still without a final. */
  missing: string[];
  /**
   * The quotation the site works from (design final, else sales final), line
   * items only (owner, 5 Dec 2026: "with amount 0 so they see no amount only
   * line item"). No rate, amount or total ever leaves the server here.
   */
  quote: { label: string; number: string; rooms: { room: string; lines: { product: string; details: string | null; size: string | null; note: string | null }[] }[] } | null;
  /**
   * Additional items (owner, 6 Dec 2026: "here there should be notification and
   * info about additional items"): sent, approved, paid, released or declined,
   * newest first, items and sizes; rupees only for those who may see money.
   * Not drafts, not cancelled, not the electrical bill.
   */
  extras: { number: number; title: string; reason: string | null; state: SiteExtraState; on: string | null; amount: string | null; lines: { product: string; room: string | null; details: string | null; size: string | null }[] }[];
  /** The project is on hold (e.g. until an additional item is paid). */
  hold: { reason: string; since: string | null } | null;
}

export async function siteProject(projectId: string): Promise<SiteProjectView | null> {
  const check = await memberOnProject(projectId);
  if (!check.ok) return null;
  const seesMoney = check.access.may('payment.read');
  const p = await prisma.homeProject.findFirst({
    where: { id: projectId, introduction: { studioId: check.member.studioId } },
    select: {
      id: true,
      startOn: true,
      designer: { select: { id: true, user: { select: { name: true, phone: true } } } },
      team: { select: { member: { select: { id: true, role: true, user: { select: { name: true, phone: true } } } } } },
      stages: { orderBy: [{ sortOrder: 'asc' }, { plannedStart: 'asc' }], select: { name: true, plannedStart: true, plannedEnd: true, actualEnd: true } },
      introduction: { select: { brief: { select: { society: true, locality: true, propertyType: true, contactName: true, contactPhone: true, user: { select: { name: true } } } } } },
      signedQuoteId: true,
      designFinalQuoteId: true,
      ...MONEY_SELECT,
    },
  });
  if (!p) return null;
  const [orders, hold] = await Promise.all([
    prisma.homeChangeOrder.findMany({
      where: { projectId, kind: { not: ELECTRICAL }, status: { in: ['SENT_TO_CLIENT', 'APPROVED', 'PAID', 'RELEASED', 'DECLINED'] } },
      orderBy: { number: 'desc' },
      take: 50,
      select: {
        number: true,
        title: true,
        reason: true,
        status: true,
        totalPaise: true,
        sentAt: true,
        decidedAt: true,
        paidAt: true,
        releasedAt: true,
        lines: { orderBy: { sortOrder: 'asc' }, select: { product: true, room: true, details: true, unit: true, widthMm: true, heightMm: true, qtyMilli: true } },
      },
    }),
    prisma.homeProjectHold.findFirst({ where: { projectId, status: 'ON' }, orderBy: { askedAt: 'desc' }, select: { reason: true, startedOn: true } }),
  ]);
  const designId = await designFinalQuoteOf(check.member.studioId, p);
  const quoteId = designId ?? p.signedQuoteId;
  const q = quoteId
    ? await prisma.studioQuote.findFirst({
        where: { id: quoteId, studioId: check.member.studioId },
        select: {
          number: true,
          lines: { orderBy: { sortOrder: 'asc' }, select: { room: true, product: true, details: true, unit: true, widthMm: true, heightMm: true, qtyMilli: true, note: true } },
        },
      })
    : null;
  const rooms: { room: string; lines: { product: string; details: string | null; size: string | null; note: string | null }[] }[] = [];
  for (const l of q?.lines ?? []) {
    const room = l.room.trim() || 'General';
    let r = rooms.find((x) => x.room === room);
    if (!r) rooms.push((r = { room, lines: [] }));
    r.lines.push({ product: l.product, details: l.details?.trim() || null, size: lineSize({ ...l, unit: l.unit as QuoteUnitName }), note: l.note?.trim() || null });
  }
  const b = p.introduction.brief;

  const team = new Map<string, { name: string; role: string }>();
  if (p.designer) team.set(p.designer.id, { name: p.designer.user.name || p.designer.user.phone || 'Designer', role: 'Designer' });
  for (const t of p.team) {
    if (team.has(t.member.id)) continue;
    team.set(t.member.id, { name: t.member.user.name || t.member.user.phone || 'Team member', role: ROLE_WORD[t.member.role] ?? t.member.role });
  }

  const firstOpen = p.stages.findIndex((s) => s.actualEnd === null);
  const stages = p.stages.map((s, i) => ({
    name: s.name,
    from: dayFromDb(s.plannedStart),
    to: dayFromDb(s.plannedEnd),
    state: (s.actualEnd ? 'done' : i === firstOpen ? 'now' : 'next') as 'done' | 'now' | 'next',
  }));

  const l = ledgerOf(p);
  const payments = l
    ? l.stages.map((s) => ({ label: s.label, pct: s.pct, state: s.state, amount: seesMoney ? rupees(s.amountPaise) : null, paidOn: s.paidOn }))
    : null;

  const docs = await projectDocuments(projectId).catch(() => null);
  const documents = (docs?.finals ?? [])
    .filter((f) => f.url)
    .map((f) => ({ key: f.id, label: `${f.typeLabel}${f.room ? ` · ${f.room}` : ''}`, on: f.on, url: f.url, fileName: f.fileName }));

  return {
    id: p.id,
    client: clientName(b) ?? 'Client',
    phone: b.contactPhone?.trim() || null,
    society: b.society?.trim() || null,
    locality: localityLabel(b.locality),
    size: bhkLabel(b.propertyType),
    home: homeLabel(b),
    startOn: istDay(p.startOn),
    handoverOn: stages.length ? stages[stages.length - 1]!.to : null,
    team: [...team.values()],
    stages,
    payments,
    totals: l && seesMoney ? { total: rupees(l.totalPaise), paid: rupees(l.paidPaise), balance: rupees(l.balancePaise) } : null,
    documents,
    missing: docs?.handoverMissing ?? [],
    quote: q ? { label: designId ? 'Design final quotation' : 'Sales final quotation', number: q.number, rooms } : null,
    extras: orders.flatMap((o) => {
      const state = EXTRA_STATE[o.status];
      if (!state) return [];
      const at = o.releasedAt ?? o.paidAt ?? o.decidedAt ?? o.sentAt;
      return [
        {
          number: o.number,
          title: o.title,
          reason: o.reason?.trim() || null,
          state,
          on: at ? istDay(at) : null,
          amount: seesMoney ? rupees(fromDb(o.totalPaise)) : null,
          lines: o.lines.map((x) => ({ product: x.product, room: x.room?.trim() || null, details: x.details?.trim() || null, size: lineSize({ ...x, unit: x.unit as QuoteUnitName }) })),
        },
      ];
    }),
    hold: hold ? { reason: isHoldReason(hold.reason) ? HOLD_REASONS[hold.reason] : 'On hold', since: hold.startedOn ? dayFromDb(hold.startedOn) : null } : null,
  };
}
