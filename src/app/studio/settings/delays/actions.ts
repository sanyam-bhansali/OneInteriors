'use server';

import { revalidatePath } from 'next/cache';
import { guarded, SAVE_FAILED } from '@/lib/action-guard';
import { resetDelayReasons, saveDelayReasons, type ReasonsResult } from '@/modules/project/delay-reasons-store';

/** Settings → Delay reasons. The checks are in the module (project/delay-reasons-store.ts). */

function done(r: ReasonsResult): ReasonsResult {
  if (r.ok) revalidatePath('/studio/settings/delays');
  return r;
}

export async function saveDelayReasonsAction(reasons: unknown): Promise<ReasonsResult> {
  return guarded('saveDelayReasonsAction', { ok: false, error: SAVE_FAILED }, async () => done(await saveDelayReasons(reasons)));
}

export async function resetDelayReasonsAction(): Promise<ReasonsResult> {
  return guarded('resetDelayReasonsAction', { ok: false, error: SAVE_FAILED }, async () => done(await resetDelayReasons()));
}
