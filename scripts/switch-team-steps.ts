/**
 * Moves running projects onto the execution team's step list (owner, 18 Dec
 * 2026: "New and running projects"). New plans have it from the step template
 * (project/step-template.ts); this switches the plans made before. The rules
 * are in project/team-list-switch.ts.
 *
 *     npx tsx --conditions=react-server scripts/switch-team-steps.ts --studio <slug> --dry-run
 *     npx tsx --conditions=react-server scripts/switch-team-steps.ts --studio <slug>
 *
 * Only projects still in design, pre-execution or execution, not cancelled
 * and not closed out. A project past the provisional handover (snags,
 * warranty, closed) keeps the list it was finished on. One transaction and
 * one `steps.relisted` event per project; a project already on the team's
 * list is skipped, so running it twice changes nothing.
 *
 * The database is DATABASE_URL from the environment; this script loads no
 * .env file. The host is printed first, never the credentials. Client names
 * stay on the screen and are never written anywhere.
 */

export {};

function arg(name: string): string | undefined {
  const argv = process.argv.slice(2);
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1]!.startsWith('--')) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : undefined;
}

async function main() {
  const slug = arg('studio')?.trim();
  const dryRun = process.argv.includes('--dry-run');
  if (!slug) {
    console.error('Usage: npx tsx --conditions=react-server scripts/switch-team-steps.ts --studio <slug> [--dry-run]');
    process.exit(1);
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set. Point it at the database to write.');
  console.log(`▶ database: ${url.replace(/^postgres(ql)?:\/\/[^@]*@/, '').split(/[/?]/)[0]}${dryRun ? '   (DRY RUN: nothing is written)' : ''}`);
  const { prisma } = await import('../src/lib/prisma');
  const { recordEvent } = await import('../src/modules/project/events');
  const { switchToTeamList } = await import('../src/modules/project/team-list-switch');
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  const toDb = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`) : null);
  try {
    const studio = await prisma.studio.findUnique({ where: { slug }, select: { id: true, tradeName: true } });
    if (!studio) throw new Error(`No studio with slug "${slug}".`);
    const owner = await prisma.studioMember.findFirst({ where: { studioId: studio.id, isOwner: true, status: 'ACTIVE' }, select: { userId: true } });
    if (!owner) throw new Error('The studio has no active owner to record this as.');
    console.log(`${studio.tradeName} (${slug})\n`);
    const projects = await prisma.homeProject.findMany({
      where: { cancelledAt: null, closedOutAt: null, phase: { in: ['DESIGN', 'PRE_EXECUTION', 'EXECUTION'] }, introduction: { studioId: studio.id } },
      select: {
        id: true,
        phase: true,
        introduction: { select: { brief: { select: { contactName: true } } } },
        stages: {
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            kind: true,
            plannedStart: true,
            plannedEnd: true,
            actualEnd: true,
            items: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, label: true, room: true, sortOrder: true, inScope: true, plannedOn: true, doneAt: true } },
          },
        },
      },
    });
    let switched = 0;
    let already = 0;
    const totals = { renamed: 0, added: 0, backfilled: 0, removed: 0, keptOut: 0, own: 0 };
    for (const p of projects) {
      const client = p.introduction.brief.contactName?.trim() || p.id;
      const plan = switchToTeamList(
        p.stages.map((s) => ({ id: s.id, kind: s.kind, plannedStart: day(s.plannedStart)!, plannedEnd: day(s.plannedEnd)!, actualEnd: s.actualEnd, items: s.items.map((i) => ({ ...i, plannedOn: day(i.plannedOn) })) })),
      );
      if (!plan) {
        already += 1;
        continue;
      }
      switched += 1;
      const renamed = plan.updates.length - plan.own.length - plan.keptOut.length;
      const redated = plan.updates.filter((u) => u.plannedOn !== undefined).length;
      const backfilled = plan.creates.filter((c) => c.doneAt).length;
      totals.renamed += renamed;
      totals.added += plan.creates.length;
      totals.backfilled += backfilled;
      totals.removed += plan.deletes.length;
      totals.keptOut += plan.keptOut.length;
      totals.own += plan.own.length;
      console.log(
        `${client.slice(0, 26).padEnd(26)} ${p.phase.padEnd(10)} renamed ${String(renamed).padStart(2)} · added ${plan.creates.length} (${backfilled} done before) · removed ${plan.deletes.length} · kept out ${plan.keptOut.length} · own ${plan.own.length} · re-dated ${redated}`,
      );
      if (dryRun) continue;
      await prisma.$transaction(
        async (tx) => {
          for (const u of plan.updates) {
            const keep = u.weightBp < 0;
            await tx.homeChecklistItem.update({
              where: { id: u.id },
              data: {
                stageId: u.stageId,
                room: u.room,
                label: u.label,
                sortOrder: u.sortOrder,
                inScope: u.inScope,
                ...(keep ? {} : { weightBp: u.weightBp, customerMilestone: u.customerMilestone }),
                ...(u.plannedOn !== undefined ? { plannedOn: toDb(u.plannedOn) } : {}),
              },
            });
          }
          for (const c of plan.creates)
            await tx.homeChecklistItem.create({
              data: {
                stageId: c.stageId,
                room: c.room,
                label: c.label,
                sortOrder: c.sortOrder,
                weightBp: c.weightBp,
                customerMilestone: c.customerMilestone,
                inScope: true,
                plannedOn: toDb(c.plannedOn),
                firstPlannedOn: toDb(c.plannedOn),
                ...(c.doneAt ? { doneAt: c.doneAt, doneSource: 'BACKFILL' as const } : {}),
              },
            });
          if (plan.deletes.length) await tx.homeChecklistItem.deleteMany({ where: { id: { in: plan.deletes } } });
          await recordEvent(tx, {
            projectId: p.id,
            type: 'steps.relisted',
            actor: { type: 'STUDIO', id: owner.userId },
            refId: null,
            payload: { renamed, added: plan.creates.length, backfilled, removed: plan.deletes.length, keptOut: plan.keptOut.length, own: plan.own.length, by: 'scripts/switch-team-steps.ts' },
          });
        },
        { timeout: 60_000 },
      );
    }
    console.log(
      `\n${switched} of ${projects.length} projects ${dryRun ? 'would move' : 'moved'} onto the team's list · ${already} already on it.` +
        `\nSteps: ${totals.renamed} renamed · ${totals.added} added (${totals.backfilled} marked done before the list) · ${totals.removed} removed · ${totals.keptOut} kept out of scope · ${totals.own} of the studio's own kept.` +
        (dryRun ? '\nDry run: nothing was written.' : ''),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
