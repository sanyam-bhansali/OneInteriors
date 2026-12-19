/**
 * The per-studio pilot switch (owner, 14 Oct 2026).
 *
 * The full Studio OS (projects, design, site mode, the payments desk, crews,
 * the team) goes live only for pilot studios, Hauspire first. Every other
 * studio gets Leads (board, list, pool, a lead, import, numbers, bin,
 * analytics), Quotations (every tab), the product master, the settings those
 * need, Today and Calendar. `Studio.fullSoftware`, switched by ops on the
 * studio's page (audited).
 *
 * ## Where it is enforced
 *
 * - **The door**: `surfaces.ts mayOpen` reads `member.fullSoftware` (set by
 *   `access.ts memberFor`), so the apps menu, the home tiles and the studio
 *   layout all agree; a closed path typed by hand shows "coming soon" for an
 *   owner or a salesperson (`doorFor` below) and sends the full-software
 *   roles home, where they are told the software is not on yet.
 * - **The lock**: `roles.ts can()` refuses every full-software action and
 *   every action of a full-software role in such a studio, and
 *   `tenancy.ts myStudioId` finds no studio for a project manager there. The
 *   gated screens' own layouts (`app/studio/PilotGate.tsx`) check again on
 *   every navigation into them.
 *
 * Pure (CONTRIBUTING §9.5); tests/studio-pilot.test.ts pins it both ways.
 */

import type { MemberRole } from './roles';
import { AGREEMENT_PATH, CREWS_HOME, INVOICE_SETTINGS_PATH, CREW_SETTINGS_PATH, DELAY_REASONS_PATH, DESIGN_HOME, DESIGN_STEPS_PATH, DOCUMENTS_HOME, HOLIDAYS_PATH, PAYMENTS_HOME, SERVICE_VISITS_PATH, SITE_CREW_PATH, SITE_HOME, SOCIETIES_PATH, homeFor, isFullSoftwarePath, mayOpen, needsFullSoftware } from './surfaces';

/** The closed areas, each with its own "coming soon". */
export type PilotArea = 'projects' | 'design' | 'site' | 'money' | 'vendors' | 'team' | 'listing' | 'societies';

/** What each closed area says for itself (the COMING_SOON shape, features.ts). */
export const PILOT_SOON: Record<PilotArea, { title: string; what: string; meanwhile: string | null }> = {
  projects: {
    title: 'Projects',
    what: 'Every job you have won: its plan, the daily site log, decisions, snags and the client’s view of it.',
    meanwhile: 'A booked client stays on your board with the figure you agreed. Nothing is lost by waiting.',
  },
  design: {
    title: 'Design',
    what: 'Your designers’ projects, their design steps, drawings, mood boards and site visits.',
    meanwhile: null,
  },
  site: {
    title: 'Site mode',
    what: 'The supervisor’s phone screen: the daily update, the checklist and snags for every running site.',
    meanwhile: null,
  },
  money: {
    title: 'Accounts & Finance',
    what: 'Every project’s payment stages, what is due, and receipts recorded by your accounts team.',
    meanwhile: 'Booking advances on your quotations are recorded as before.',
  },
  vendors: {
    title: 'Crews',
    what: 'Your site crews, their work orders, what each is owed and what you have paid them.',
    meanwhile: null,
  },
  team: {
    title: 'Team',
    what: 'Invite your salespeople, designers, project managers, supervisors and accounts, each with their own app.',
    meanwhile: 'Tell us who should have access and we will set them up for you.',
  },
  listing: {
    title: 'Your listing',
    what: 'Your public profile, your portfolio and the rate card customers are matched against.',
    meanwhile: 'Your listing is live and unchanged. Tell us what you want edited and we will do it.',
  },
  societies: {
    title: 'Societies',
    what: 'Every society you work: its wings and possession dates, who owns it, notes, and which to call first, worked out from possession and how its owners respond.',
    meanwhile: 'Your leads keep the society typed on them, so nothing is lost when this opens.',
  },
};

const AREA_PATHS: readonly [string, PilotArea][] = [
  ['/studio/projects', 'projects'],
  /* Chats with clients (1 Nov 2026) are about their projects. */
  ['/studio/chats', 'projects'],
  ['/studio/updates', 'projects'],
  /* Service visits after the handover (owner, 20 Nov 2026) are about projects. */
  [SERVICE_VISITS_PATH, 'projects'],
  [DESIGN_HOME, 'design'],
  [DESIGN_STEPS_PATH, 'design'],
  /* Holidays move design plans (owner, 13 Nov 2026). */
  [HOLIDAYS_PATH, 'design'],
  /* Why a running project's date moved (owner, 17 Dec 2026). */
  [DELAY_REASONS_PATH, 'projects'],
  /* The client agreement is signed at design closure (owner, 21 Nov 2026). */
  [AGREEMENT_PATH, 'design'],
  [DOCUMENTS_HOME, 'design'],
  [SITE_HOME, 'site'],
  [SITE_CREW_PATH, 'site'],
  [PAYMENTS_HOME, 'money'],
  /* Invoices are for the project's payment stages (owner, 21 Nov 2026). */
  [INVOICE_SETTINGS_PATH, 'money'],
  [CREWS_HOME, 'vendors'],
  [CREW_SETTINGS_PATH, 'vendors'],
  ['/studio/listing', 'listing'],
  [SOCIETIES_PATH, 'societies'],
];

/** The closed area a path belongs to, or null for a screen every studio opens. */
export function pilotAreaFor(path: string): PilotArea | null {
  if (!isFullSoftwarePath(path)) return null;
  for (const [p, area] of AREA_PATHS) if (path === p || path.startsWith(`${p}/`)) return area;
  return null;
}

/**
 * What the studio's door does with this member on this path:
 * - `open`: render the screen;
 * - `soon`: closed only because the studio is not on the full software, and
 *   this member's role works without it (owner, sales) — render the area's
 *   "coming soon" in the studio frame;
 * - `home`: send them to `homeFor` (any other refusal, and the full-software
 *   roles in a studio without it).
 */
export function doorFor(member: MemberRole, path: string): { kind: 'open' } | { kind: 'soon'; area: PilotArea } | { kind: 'home'; to: string } {
  if (mayOpen(member, path)) return { kind: 'open' };
  const area = member.fullSoftware === false && !needsFullSoftware(member.role) ? pilotAreaFor(path) : null;
  if (area && mayOpen({ ...member, fullSoftware: true }, path)) return { kind: 'soon', area };
  /* A site supervisor tapping a project notice (extra work approved, released…) lands on that project's site page, not home (owner, 6 Dec 2026). */
  const project = member.role === 'SUPERVISOR' ? /^\/studio\/projects\/([A-Za-z0-9_-]{1,64})(?:[/?#]|$)/.exec(path) : null;
  if (project && mayOpen(member, `/studio/site/project/${project[1]}`)) return { kind: 'home', to: `/studio/site/project/${project[1]}` };
  return { kind: 'home', to: homeFor(member.role, member.fullSoftware, member.pastOnly) };
}

/** Whether this member's studio runs without the full software and their role needs it (their home says so). */
export function waitingForFullSoftware(member: MemberRole): boolean {
  return member.status === 'ACTIVE' && member.fullSoftware === false && needsFullSoftware(member.role);
}
