/**
 * Seed the made-up world the pre-production scenarios run in
 * (docs/STAGING-AND-RELEASE.md, e2e/support/world.ts for the names).
 *
 *   npx tsx --conditions=react-server e2e/seed/world.ts
 *
 * Two places only:
 *  - the throwaway e2e database on 127.0.0.1 (npm run e2e does this for you),
 *    where every login gets E2E_PASSWORD;
 *  - the STAGING Supabase project (owner, via scripts/with-env.ps1 -Staging),
 *    where every login gets STAGING_PASSWORD from the environment, because the
 *    repository is public and its password must not open staging.
 * It refuses anything else, and always refuses the production project.
 *
 * What it makes: "E2E Interiors" set up the way Hauspire is on production
 * (Max plan, live, Hauspire pipeline, built-in sales roles, rates confirmed,
 * a GSTIN), its team (owner, sales head + rep, designer, design head,
 * accounts, supervisor) with passwords, a society, a few leads in known
 * places, and a customer for the client app. Safe to run twice: it upserts.
 */
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../../src/modules/auth/password';
import { provisionWorkspace } from '../../src/modules/studio/provision';
import { planPreset, type ExistingStage } from '../../src/modules/studio-practice/pipeline-preset';
import { writePresetPlan } from '../../src/modules/studio-practice/preset-apply';
import { leadPhone } from '../../src/modules/studio-practice/capture-fields';
import { societyKey } from '../../src/modules/studio-practice/society-rules';
import { CUSTOMER, E2E_PASSWORD, LEADS, PEOPLE, SOCIETY, STUDIO } from '../support/world';

const PRODUCTION_REF = 'tkxuvtctaknmymtuvcuo';

function target(): { kind: 'local' | 'staging'; password: string } {
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL || '';
  if (!url) throw new Error('No DATABASE_URL.');
  if (url.includes(PRODUCTION_REF)) throw new Error('This is the PRODUCTION database. Refusing.');
  let host = '';
  try { host = new URL(url).hostname; } catch { throw new Error('DATABASE_URL does not parse.'); }
  if (host === '127.0.0.1' || host === 'localhost') return { kind: 'local', password: E2E_PASSWORD };
  const pw = process.env.STAGING_PASSWORD?.trim();
  if (!pw || pw.length < 10) throw new Error(`Database host ${host} is not local. For staging, set STAGING_PASSWORD (10+ characters) first; see docs/STAGING-AND-RELEASE.md.`);
  if (pw === E2E_PASSWORD) throw new Error('STAGING_PASSWORD must not be the password in the repository.');
  return { kind: 'staging', password: pw };
}

const e164 = (ten: string) => `+91${ten}`;

async function main() {
  const t = target();
  console.log(`▶ seeding the e2e world into the ${t.kind === 'local' ? 'throwaway local' : 'STAGING'} database`);
  const db = new PrismaClient();
  try {
    /* ── The studio, as Hauspire is set up on production ── */
    const studio = await db.studio.upsert({
      where: { slug: STUDIO.slug },
      create: {
        id: STUDIO.id, slug: STUDIO.slug, tradeName: STUDIO.tradeName, legalName: STUDIO.legalName, gstin: STUDIO.gstin,
        city: 'pune', localities: ['Wakad', 'Baner', 'Hinjewadi'], status: 'ACTIVE', tier: 'VERIFIED',
        softwarePlan: 'MAX', fullSoftware: true, addressLine: 'Office 1, E2E Towers, Baner, Pune', pincode: '411045',
        ratesFilledAt: new Date(), ratesConfirmedAt: new Date(), yearsActive: 8, teamSize: 7,
      },
      update: { status: 'ACTIVE', softwarePlan: 'MAX', fullSoftware: true, ratesFilledAt: new Date(), ratesConfirmedAt: new Date() },
    });
    /* The owner's first-sign-in setup quiz, answered long ago on production. */
    await db.studio.update({ where: { id: studio.id }, data: { setupQuiz: { status: 'done', at: new Date().toISOString(), applied: [] } },
    });
    await provisionWorkspace(studio.id);
    const stages = await db.studioStage.findMany({
      where: { studioId: studio.id }, orderBy: { sortOrder: 'asc' },
      select: { id: true, name: true, kind: true, isIntake: true, sortOrder: true, isCallStep: true, _count: { select: { clients: true } } },
    });
    await db.$transaction(async (tx) => writePresetPlan(tx, studio.id, planPreset(stages as unknown as ExistingStage[])));

    /* ── The team ── */
    const hash = await hashPassword(t.password);
    const roles = await db.studioSalesRole.findMany({ where: { studioId: studio.id, system: { not: null } }, select: { id: true, system: true } });
    const memberIds: Record<string, string> = {};
    for (const p of Object.values(PEOPLE)) {
      const user = await db.user.upsert({
        where: { phone: e164(p.mobile) },
        create: { phone: e164(p.mobile), phoneVerified: new Date(), name: p.name, role: 'STUDIO', passwordHash: hash, passwordSetAt: new Date(), passwordTemporary: false },
        update: { name: p.name, role: 'STUDIO', passwordHash: hash, passwordSetAt: new Date(), passwordTemporary: false, failedSignIns: 0, lockedOutAt: null },
      });
      const salesRoleId = p.salesSystem ? roles.find((r) => r.system === p.salesSystem)?.id ?? null : null;
      const data = { studioId: studio.id, role: p.role, status: 'ACTIVE' as const, isOwner: p.role === 'OWNER', designHead: Boolean(p.designHead), salesRoleId };
      const m = await db.studioMember.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
      memberIds[p.key] = m.id;
    }
    await db.studioMember.update({ where: { id: memberIds.salesRep! }, data: { reportsToId: memberIds.salesHead! } });

    /* ── Rates: the starter catalogue comes at ₹0, and a ₹0 quotation cannot
       be converted (no payment stages fit). ₹1,500 a unit everywhere. ── */
    await db.studioProduct.updateMany({ where: { studioId: studio.id, ratePaise: 0 }, data: { ratePaise: 150_000 } });
    /* …and every starter product "standard", so "Build the 3 BHK" fills a quotation. */
    await db.studioProduct.updateMany({ where: { studioId: studio.id }, data: { inStandardBuild: true } });

    /* ── A society, and leads in known places ── */
    const society = await db.studioSociety.upsert({
      where: { studioId_key: { studioId: studio.id, key: societyKey(SOCIETY.name) } },
      create: { studioId: studio.id, name: SOCIETY.name, key: societyKey(SOCIETY.name), locality: SOCIETY.locality, builder: 'E2E Builders' },
      update: {},
    });
    const intake = await db.studioStage.findFirst({ where: { studioId: studio.id, isIntake: true }, orderBy: { sortOrder: 'asc' }, select: { id: true } })
      ?? await db.studioStage.findFirstOrThrow({ where: { studioId: studio.id }, orderBy: { sortOrder: 'asc' }, select: { id: true } });
    const lead = async (l: { name: string; mobile: string }, extra: Record<string, unknown>) => {
      /* Stored exactly as the Add form stores it (ten digits for an Indian mobile). */
      const phone = leadPhone(l.mobile)!;
      const found = await db.studioClient.findFirst({ where: { studioId: studio.id, phone }, select: { id: true } });
      if (found) return found.id;
      const c = await db.studioClient.create({ data: { studioId: studio.id, name: l.name, phone, stageId: intake.id, source: 'WALK_IN', config: '3 BHK', locality: 'Baner', ...extra }, select: { id: true } });
      return c.id;
    };
    await lead(LEADS.pooled, {});
    await lead(LEADS.society, { society: SOCIETY.name, societyId: society.id, locality: SOCIETY.locality });
    await lead(LEADS.repOwn, { assignedToId: memberIds.salesRep! });
    await lead(LEADS.teamPool, { poolTeamId: memberIds.salesHead! });
    await lead(LEADS.toQuote, { assignedToId: memberIds.owner!, society: 'E2E Heights', locality: 'Baner' });

    /* ── A customer for the client app (password sign-in at /app/sign-in) ── */
    /* …and for Qadir, whose project 04-projects starts: he signs in to see it. */
    for (const c of [CUSTOMER, LEADS.toQuote]) {
      await db.user.upsert({
        where: { phone: e164(c.mobile) },
        create: { phone: e164(c.mobile), phoneVerified: new Date(), name: c.name, role: 'CUSTOMER', passwordHash: hash, passwordSetAt: new Date() },
        update: { name: c.name, passwordHash: hash, passwordSetAt: new Date(), failedSignIns: 0, lockedOutAt: null },
      });
    }

    console.log(`✓ ${STUDIO.tradeName} (${STUDIO.slug}), Max, live. Logins (mobile + the ${t.kind === 'local' ? 'e2e' : 'STAGING_PASSWORD'} password):`);
    for (const p of Object.values(PEOPLE)) console.log(`    ${p.mobile}  ${p.name.padEnd(18)} ${p.role}${p.salesSystem ? ` (${p.salesSystem})` : ''}${p.designHead ? ' (design head)' : ''}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(`✖ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
