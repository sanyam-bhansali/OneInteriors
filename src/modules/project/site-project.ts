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
import { rupees, type StageState } from './payment-ledger';
import { dayFromDb, istDay } from './working-days';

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
      ...MONEY_SELECT,
    },
  });
  if (!p) return null;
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
  };
}
