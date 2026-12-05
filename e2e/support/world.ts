/**
 * The made-up world every scenario runs in (seeded by e2e/seed/world.ts).
 * Shared by the seed and the scenarios, so a name changed here changes in both.
 *
 * Nothing here is real: the studio, the people, the mobiles (+91 90000 0xxxx,
 * a range no Indian operator has issued) and the password, which works only on
 * the throwaway database a run creates and throws away. Staging gets its own
 * password from STAGING_PASSWORD (docs/STAGING-AND-RELEASE.md), never this one.
 */
export const E2E_PASSWORD = 'E2e-only-Passw0rd!';

export const STUDIO = {
  id: 'st-e2e',
  slug: 'e2e-interiors',
  tradeName: 'E2E Interiors',
  legalName: 'E2E Interiors Private Limited',
  gstin: '27AAAAE2E00E1Z5',
} as const;

export type PersonKey = 'owner' | 'salesHead' | 'salesRep' | 'designer' | 'designHead' | 'accounts' | 'supervisor';

export interface Person { key: PersonKey; name: string; mobile: string; role: 'OWNER' | 'SALES' | 'DESIGNER' | 'ACCOUNTS' | 'SUPERVISOR'; salesSystem?: 'HEAD' | 'REP'; designHead?: boolean }

/** Ten-digit mobiles; stored as +91…. */
export const PEOPLE: Record<PersonKey, Person> = {
  owner: { key: 'owner', name: 'Omkar Owner', mobile: '9000000001', role: 'OWNER' },
  salesHead: { key: 'salesHead', name: 'Shweta Saleshead', mobile: '9000000002', role: 'SALES', salesSystem: 'HEAD' },
  salesRep: { key: 'salesRep', name: 'Rohan Rep', mobile: '9000000003', role: 'SALES', salesSystem: 'REP' },
  designer: { key: 'designer', name: 'Diya Designer', mobile: '9000000004', role: 'DESIGNER' },
  designHead: { key: 'designHead', name: 'Hema Designhead', mobile: '9000000005', role: 'DESIGNER', designHead: true },
  accounts: { key: 'accounts', name: 'Anil Accounts', mobile: '9000000006', role: 'ACCOUNTS' },
  supervisor: { key: 'supervisor', name: 'Sunil Supervisor', mobile: '9000000007', role: 'SUPERVISOR' },
};

/** A customer for the client app. */
export const CUSTOMER = { name: 'Chitra Customer', mobile: '9000000101' } as const;

export const SOCIETY = { name: 'Kalpataru Serenity E2E', locality: 'Wakad' } as const;

/** Leads the seed puts in, by what scenarios use them for. */
export const LEADS = {
  pooled: { name: 'Pallavi Pooled', mobile: '9000000201' },
  society: { name: 'Sameer Society', mobile: '9000000202' },
  repOwn: { name: 'Ritu Repsown', mobile: '9000000203' },
  teamPool: { name: 'Tanvi Teampool', mobile: '9000000204' },
  /* Quoted, marked sales final and converted into a project by 03/04. */
  toQuote: { name: 'Qadir Quoted', mobile: '9000000207' },
  /* Added through the form by the scenarios, then quoted and converted. */
  added: { name: 'Aarav Added', mobile: '9000000205' },
  imported: { name: 'Isha Imported', mobile: '9000000206' },
} as const;
