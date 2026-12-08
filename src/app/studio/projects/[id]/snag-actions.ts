'use server';

import { guarded, SAVE_FAILED } from '@/lib/action-guard';

import { revalidatePath } from 'next/cache';
import { acceptSnag, disputeSnag, raiseHandoverSnags } from '@/modules/project/snag-flow';

/**
 * The office Snags tab (studio workspace Phase 4). Each checked in
 * project/snag-flow.ts: `snag.accept` on the snag's project (owner, or a PM
 * assigned to it; ops), a fix-by date that is not in the past, an assignee
 * from this project's team, a dispute reason the customer will read.
 */

type Result = { ok: true; message?: string } | { ok: false; error: string };

const refresh = (projectId: string) => revalidatePath(`/studio/projects/${String(projectId).slice(0, 64)}`);

export async function acceptSnagAction(projectId: string, snagId: string, input: { fixBy: string; assigneeId: string; internalNote: string }): Promise<Result> {
  return guarded('acceptSnagAction', { ok: false, error: SAVE_FAILED }, async () => {
  const r = await acceptSnag(String(snagId).slice(0, 64), {
    fixBy: String(input?.fixBy ?? ''),
    assigneeId: String(input?.assigneeId ?? ''),
    internalNote: String(input?.internalNote ?? ''),
  });
  if (!r.ok) return r;
  refresh(projectId);
  return { ok: true };
});
}

export async function disputeSnagAction(projectId: string, snagId: string, reason: string): Promise<Result> {
  return guarded('disputeSnagAction', { ok: false, error: SAVE_FAILED }, async () => {
  const r = await disputeSnag(String(snagId).slice(0, 64), String(reason ?? ''));
  if (!r.ok) return r;
  refresh(projectId);
  return { ok: true };
});
}

/** The walk-through's lines as a form: title.N, room.N and photo.N for each line N (a photo is required, owner 5 Dec 2026). */
export async function addSnagsAction(projectId: string, form: FormData): Promise<Result> {
  return guarded('addSnagsAction', { ok: false, error: SAVE_FAILED }, async () => {
  const id = String(projectId).slice(0, 64);
  const n = Math.min(60, Number(form.get('lines')) || 0);
  const rows = Array.from({ length: n }, (_, i) => {
    const photo = form.get(`photo.${i}`);
    return { title: String(form.get(`title.${i}`) ?? ''), room: String(form.get(`room.${i}`) ?? ''), photo: photo instanceof File ? photo : null };
  });
  const r = await raiseHandoverSnags(id, rows);
  if (!r.ok) return r;
  refresh(id);
  return { ok: true, message: `${r.ids.length} snag${r.ids.length === 1 ? '' : 's'} added.` };
});
}
