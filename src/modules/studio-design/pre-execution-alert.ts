import 'server-only';

/**
 * Pre-execution alert (the execution meeting, 17 Dec 2026: "alert both teams
 * when a project enters pre-execution"). Called after the transaction that
 * ticked the last design step has committed, so a refused tick never alerts
 * anyone. Goes through `notifyStudio`: the office (owners and project
 * managers), the design head, the project's designer and its team. Never the
 * client: the client's app keeps showing design until execution starts.
 */

import { prisma } from '@/lib/prisma';
import { notifyStudio } from '@/modules/notify/service';
import { istDay } from '@/modules/project/working-days';
import { enteredPreExecution, siteStartOf } from './pre-execution-rules';

export async function announcePreExecution(projectId: string, now: Date): Promise<void> {
  try {
    const p = await prisma.homeProject.findUnique({
      where: { id: projectId },
      select: {
        phase: true,
        phaseAt: true,
        cancelledAt: true,
        introduction: { select: { studioId: true, brief: { select: { contactName: true, user: { select: { name: true } } } } } },
        stages: { orderBy: { sortOrder: 'asc' }, select: { kind: true, plannedStart: true } },
      },
    });
    if (!p || p.cancelledAt || !enteredPreExecution(p, now)) return;
    const b = p.introduction.brief;
    const client = b.contactName?.trim() || b.user?.name?.trim() || 'A project';
    const siteStartsOn = siteStartOf(p.stages.map((s) => ({ kind: s.kind, plannedStart: istDay(s.plannedStart) })));
    await notifyStudio(p.introduction.studioId, { kind: 'pre-execution', projectId, client, siteStartsOn });
  } catch (error) {
    console.error('[studio-design] pre-execution alert failed', error instanceof Error ? error.name : 'unknown');
  }
}
