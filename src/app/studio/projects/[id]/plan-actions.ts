'use server';

import { guarded, SAVE_FAILED } from '@/lib/action-guard';

import { revalidatePath } from 'next/cache';
import {
  addStep,
  commitPlan,
  noteStep,
  explainLateStep,
  markStageDone,
  moveDate,
  moveHandover,
  moveStepDay,
  removeStep,
  renameStage,
  renameStep,
  reweightStep,
  scopeStep,
  starStep,
  untickStep,
  type PlanEditResult,
} from '@/modules/project/plan-edit';
import { parsePercent } from '@/modules/project/step-rules';

/**
 * The Plan tab's writes (studio workspace Phase 3 and the step tracker).
 * Every check — who may, on which project, with what reason — is in the
 * module (modules/project/plan-edit.ts); these only clip input and refresh
 * the page. Ticking a step is not here: it is a site post with its photo
 * (/api/studio/site/post), sent from the browser like site mode's.
 */

const id = (v: unknown) => String(v ?? '').slice(0, 64);

function done(projectId: string, r: PlanEditResult): PlanEditResult {
  if (r.ok) revalidatePath(`/studio/projects/${projectId}`);
  return r;
}

export async function moveDateAction(input: {
  projectId: string;
  stageId: string;
  field: 'PLANNED_START' | 'PLANNED_END';
  to: string;
  reason: string;
  decisionId: string | null;
  note: string;
  shiftLater: boolean;
}): Promise<PlanEditResult> {
  return guarded('moveDateAction', { ok: false, error: SAVE_FAILED }, async () => {
  const projectId = id(input.projectId);
  return done(
    projectId,
    await moveDate({
      projectId,
      stageId: id(input.stageId),
      field: input.field === 'PLANNED_START' ? 'PLANNED_START' : 'PLANNED_END',
      to: String(input.to ?? '').slice(0, 10),
      reason: String(input.reason ?? ''),
      decisionId: input.decisionId ? id(input.decisionId) : null,
      note: String(input.note ?? '').slice(0, 2000),
      shiftLater: input.shiftLater === true,
    }),
  );
});
}

export async function untickStepAction(projectId: string, stepId: string): Promise<PlanEditResult> {
  return guarded('untickStepAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await untickStep(p, id(stepId)));
});
}

export async function renameStepAction(projectId: string, stepId: string, name: string): Promise<PlanEditResult> {
  return guarded('renameStepAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await renameStep(p, id(stepId), String(name ?? '').slice(0, 400)));
});
}

/** `percent` as typed: "4", "0.5". */
export async function reweightStepAction(projectId: string, stepId: string, percent: string): Promise<PlanEditResult> {
  return guarded('reweightStepAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  const bp = parsePercent(String(percent ?? '').slice(0, 12));
  if (bp === null) return { ok: false, error: 'Type a percentage from 0 to 100, like 4 or 0.5.' };
  return done(p, await reweightStep(p, id(stepId), bp));
});
}

export async function scopeStepAction(projectId: string, stepId: string, inScope: boolean): Promise<PlanEditResult> {
  return guarded('scopeStepAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await scopeStep(p, id(stepId), inScope === true));
});
}

/** Star or unstar a step: a starred step is a milestone the client sees (Plan and Design tabs). */
export async function starStepAction(projectId: string, stepId: string, starred: boolean): Promise<PlanEditResult> {
  return guarded('starStepAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await starStep(p, id(stepId), starred === true));
});
}

export async function addStepAction(
  projectId: string,
  input: { stageId: string; group: string; label: string; days: string; afterStepId: string | null; reason: string; note: string },
): Promise<PlanEditResult> {
  return guarded('addStepAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  const days = String(input.days ?? '').trim();
  if (!/^\d{1,3}$/.test(days)) return { ok: false, error: 'Type the working days it takes, like 2. Use 0 if it is done alongside another step.' };
  return done(
    p,
    await addStep(p, {
      stageId: id(input.stageId),
      group: String(input.group ?? '').slice(0, 200),
      label: String(input.label ?? '').slice(0, 400),
      days: Number(days),
      afterStepId: input.afterStepId ? id(input.afterStepId) : null,
      reason: String(input.reason ?? '').slice(0, 64),
      note: String(input.note ?? '').slice(0, 2000),
    }),
  );
});
}

/** A new handover date: everything still open is spread to end on it. */
export async function moveHandoverAction(projectId: string, input: { to: string; reason: string; note: string }): Promise<PlanEditResult> {
  return guarded('moveHandoverAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await moveHandover(p, { to: String(input.to ?? '').slice(0, 10), reason: String(input.reason ?? '').slice(0, 64), note: String(input.note ?? '').slice(0, 2000) }));
});
}

export async function moveStepDayAction(projectId: string, stepId: string, to: string, input: { reason: string; note: string } = { reason: '', note: '' }): Promise<PlanEditResult> {
  return guarded('moveStepDayAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await moveStepDay(p, id(stepId), String(to ?? '').slice(0, 10), { reason: String(input?.reason ?? '').slice(0, 64), note: String(input?.note ?? '').slice(0, 2000) }));
});
}

/** Why an execution step was ticked late, and whose delay it was. */
export async function explainLateStepAction(projectId: string, stepId: string, input: { reason: string; note: string }): Promise<PlanEditResult> {
  return guarded('explainLateStepAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await explainLateStep(p, id(stepId), { reason: String(input.reason ?? '').slice(0, 64), note: String(input.note ?? '').slice(0, 2000) }));
});
}

export async function removeStepAction(projectId: string, stepId: string): Promise<PlanEditResult> {
  return guarded('removeStepAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await removeStep(p, id(stepId)));
});
}

export async function markStageDoneAction(projectId: string, stageId: string, isDone: boolean): Promise<PlanEditResult> {
  return guarded('markStageDoneAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await markStageDone(p, id(stageId), isDone === true));
});
}

export async function renameStageAction(projectId: string, stageId: string, name: string): Promise<PlanEditResult> {
  return guarded('renameStageAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await renameStage(p, id(stageId), String(name ?? '').slice(0, 200)));
});
}

/** Commit plan (owner, 24 Dec 2026): with the word typed. */
export async function commitPlanAction(projectId: string, typed: string): Promise<PlanEditResult> {
  return guarded('commitPlanAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await commitPlan(p, String(typed ?? '').slice(0, 20)));
});
}

/** The team's note on a step. Empty clears it. */
export async function noteStepAction(projectId: string, stepId: string, text: string): Promise<PlanEditResult> {
  return guarded('noteStepAction', { ok: false, error: SAVE_FAILED }, async () => {
  const p = id(projectId);
  return done(p, await noteStep(p, id(stepId), String(text ?? '').slice(0, 2000)));
});
}
