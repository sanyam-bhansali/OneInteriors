/**
 * Are Meta leads still coming in, and where do they go? (owner, 1 Dec 2026:
 * "check if it is fetching new leads and where are they going"). READ ONLY:
 * it writes nothing.
 *
 *     npx tsx --conditions=react-server scripts/meta-intake-status.ts --studio <slug> [--days 14]
 *
 * Prints the studio's "New leads go to" rule, each connected Facebook Page
 * (last lead received, campaigns picked, its own routing), what happened to
 * every Meta lead received in the window, and the leads they made with who
 * holds them now. The database is DATABASE_URL from the environment; the
 * host is printed, never the credentials.
 */

export {};

function arg(name: string): string | undefined {
  const argv = process.argv.slice(2);
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1]!.startsWith('--')) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : undefined;
}

const ist = (d: Date | null | undefined) =>
  d ? d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'never';

async function main() {
  const slug = arg('studio')?.trim();
  const days = Math.max(1, Math.min(90, Number(arg('days') ?? 14) || 14));
  if (!slug) {
    console.error('Usage: npx tsx --conditions=react-server scripts/meta-intake-status.ts --studio <slug> [--days 14]');
    process.exit(1);
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');
  console.log(`▶ database: ${url.replace(/^postgres(ql)?:\/\/[^@]*@/, '').split(/[/?]/)[0]}   (READ ONLY)\n`);
  const { prisma } = await import('../src/lib/prisma');
  try {
    const studio = await prisma.studio.findUnique({
      where: { slug },
      select: { id: true, tradeName: true, leadRouteMode: true, leadRouteMemberId: true, leadRouteTurnIds: true },
    });
    if (!studio) throw new Error(`No studio with slug "${slug}".`);
    const members = await prisma.studioMember.findMany({ where: { studioId: studio.id }, select: { id: true, status: true, user: { select: { name: true } } } });
    const who = (id: string | null | undefined) => (id ? (members.find((m) => m.id === id)?.user.name ?? `member ${id}`) : null);
    const rule = (mode: string | null, person: string | null, turns: string[] = []) =>
      mode === 'PERSON' ? `a person: ${who(person) ?? '(nobody picked)'}` : mode === 'TURNS' ? `take turns: ${turns.map((t) => who(t)).join(', ') || '(nobody in the list)'}` : mode === 'TEAM' ? `a team's pool: ${who(person) ?? '(no head picked)'}` : 'the pool';

    console.log(`${studio.tradeName}`);
    console.log(`New leads go to (studio rule): ${rule(studio.leadRouteMode, studio.leadRouteMemberId, studio.leadRouteTurnIds)}\n`);

    const login = await prisma.studioMetaLogin.findUnique({ where: { studioId: studio.id }, select: { fbUserName: true, expiresAt: true } });
    console.log(`Facebook login: ${login ? `${login.fbUserName ?? 'connected'}, expires ${ist(login.expiresAt)}${login.expiresAt && login.expiresAt < new Date() ? '  ✗ EXPIRED (only matters for picking Pages and campaigns)' : ''}` : 'none'}`);

    const pages = await prisma.studioLeadConnection.findMany({
      where: { studioId: studio.id, kind: 'META_PAGE' },
      select: { id: true, label: true, enabled: true, metaPageId: true, metaPageName: true, metaConnectedAt: true, metaTokenSealed: true, lastEventAt: true, eventCount: true, metaOnlyCampaigns: true, metaCampaigns: true, metaCampaignIds: true, routeMode: true, routeMemberId: true },
    });
    if (pages.length === 0) console.log('✗ No Facebook Page is connected.');
    for (const p of pages) {
      const picked = Array.isArray(p.metaCampaigns) ? (p.metaCampaigns as { name?: string }[]).map((c) => c.name).filter(Boolean) : [];
      console.log(`\nPage: ${p.metaPageName ?? p.label} (${p.metaPageId}) — ${p.enabled ? 'ON' : '✗ OFF (leads ignored)'}`);
      console.log(`  connected ${ist(p.metaConnectedAt)}; page token ${p.metaTokenSealed ? 'saved' : '✗ missing (from env, if set)'}`);
      console.log(`  last lead received ${ist(p.lastEventAt)}; ${p.eventCount} received in all`);
      console.log(`  campaigns: ${p.metaOnlyCampaigns ? `only ${picked.length ? picked.join(', ') : p.metaCampaignIds.join(', ') || '(none picked: every lead is SKIPPED)'}` : 'every campaign'}`);
      console.log(`  this Page's leads go to: ${p.routeMode ? rule(p.routeMode, p.routeMemberId, studio.leadRouteTurnIds) : 'the studio rule'}`);
    }

    const since = new Date(Date.now() - days * 86_400_000);
    const events = await prisma.studioLeadIntakeEvent.findMany({
      where: { connectionId: { in: pages.map((p) => p.id) }, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, status: true, error: true, campaignName: true, clientId: true, isTest: true },
    });
    const tally = events.reduce<Record<string, number>>((a, e) => ((a[e.status] = (a[e.status] ?? 0) + 1), a), {});
    console.log(`\nMeta leads received in the last ${days} days: ${events.length}  ${JSON.stringify(tally)}`);
    const clients = await prisma.studioClient.findMany({
      where: { id: { in: events.map((e) => e.clientId).filter((x): x is string => Boolean(x)) } },
      select: { id: true, name: true, phone: true, source: true, deletedAt: true, assignedToId: true, poolTeamId: true, stage: { select: { name: true } } },
    });
    const byId = new Map(clients.map((c) => [c.id, c]));
    for (const e of events.slice(0, 40)) {
      const c = e.clientId ? byId.get(e.clientId) : undefined;
      const holder = c ? (c.deletedAt ? 'in the bin' : (who(c.assignedToId) ?? (c.poolTeamId ? `${who(c.poolTeamId)}'s team pool` : 'the pool (unassigned)'))) : '';
      const phone = c?.phone ? `…${c.phone.slice(-4)}` : '';
      console.log(
        `  ${ist(e.createdAt).padEnd(18)} ${e.status.padEnd(9)} ${(e.campaignName ?? '').slice(0, 28).padEnd(28)} ${c ? `${c.name} ${phone} · ${c.stage.name} · ${holder}` : ''}${e.error ? ` — ${e.error}` : ''}${e.isTest ? ' (test)' : ''}`,
      );
    }
    if (events.length === 0) console.log('  ✗ Nothing received in this window. If the ads are running, Meta is not reaching us: check the Page is still subscribed (Connect Facebook again, pick the Page).');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
