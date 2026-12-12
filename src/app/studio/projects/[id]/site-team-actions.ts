'use server';

import { revalidatePath } from 'next/cache';
import { guarded, SAVE_FAILED } from '@/lib/action-guard';
import { setSiteTeam, type SiteTeamResult } from '@/modules/project/site-team';

/** The project's site supervisors (project/site-team.ts holds every check). */
export async function setSiteTeamAction(projectId: string, memberIds: string[]): Promise<SiteTeamResult> {
  return guarded('setSiteTeamAction', { ok: false, error: SAVE_FAILED }, async () => {
    const id = String(projectId ?? '').slice(0, 64);
    const r = await setSiteTeam(id, memberIds);
    if (r.ok) revalidatePath(`/studio/projects/${id}`);
    return r;
  });
}
