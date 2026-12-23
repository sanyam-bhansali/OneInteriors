'use server';

import { revalidatePath } from 'next/cache';
import { guarded, SAVE_FAILED } from '@/lib/action-guard';
import { PAST_HOME } from '@/modules/studio/surfaces';
import { importPastQuotes, importPastSheet, numberPastInvoices, setPastPaidOn, type PastResult, type QuotesImportResult, type SheetImportResult } from '@/modules/studio-past/store';

/** Past projects (owner, 19 Dec 2026): every write checks `past.manage` in the store. */

export async function importPastSheetAction(rows: unknown): Promise<PastResult<SheetImportResult>> {
  return guarded('importPastSheetAction', { ok: false, error: SAVE_FAILED }, async () => {
    const r = await importPastSheet(rows);
    if (r.ok) revalidatePath(PAST_HOME);
    return r;
  });
}

export async function importPastQuotesAction(form: FormData): Promise<PastResult<QuotesImportResult>> {
  return guarded('importPastQuotesAction', { ok: false, error: SAVE_FAILED }, async () => {
    const r = await importPastQuotes(form.get('file'));
    if (r.ok) revalidatePath(PAST_HOME);
    return r;
  });
}

export async function setPastPaidOnAction(paymentId: string, day: string): Promise<PastResult> {
  return guarded('setPastPaidOnAction', { ok: false, error: SAVE_FAILED }, async () => {
    const r = await setPastPaidOn(String(paymentId), day);
    if (r.ok) revalidatePath(PAST_HOME, 'layout');
    return r;
  });
}

export async function numberPastInvoicesAction(): Promise<PastResult<{ numbered: number; waiting: number }>> {
  return guarded('numberPastInvoicesAction', { ok: false, error: SAVE_FAILED }, async () => {
    const r = await numberPastInvoices();
    if (r.ok) revalidatePath(PAST_HOME, 'layout');
    return r;
  });
}
