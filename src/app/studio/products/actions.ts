'use server';

import { guarded, SAVE_FAILED } from '@/lib/action-guard';

import { revalidatePath } from 'next/cache';
import { rupeesToPaise } from '@/lib/money';
import {
  setProductRate,
  setProductActive,
  setProductStandard,
  setProductItem,
  addProduct,
  updateProduct,
  type ProductEdit,
  type SaveResult,
} from '@/modules/studio-quote/store';
import type { QuoteUnitName, WorkCodeName } from '@/modules/studio-quote/pricing';
import { confirmMyRates } from '@/modules/studio-quote/rates-gate';
import { approveProposal, rejectProposal, type ProposalResult } from '@/modules/studio-quote/proposals';

/**
 * The product master's writes.
 *
 * Every one of these re-checks ownership inside `store.ts` — a product id
 * arriving in a form is not proof that it belongs to the studio submitting it,
 * and the store scopes each update by `studioId` so a stolen id matches nothing
 * rather than editing a competitor's price list.
 */

// `State` and `IDLE` live in studio/form-state.ts. A 'use server'
// file may only export async functions — and Turbopack rejects even a
// type-only re-export here, so this import is for local use and
// callers take the type from form-state directly.
import type { State } from '../form-state';

/** The rate as typed, less what people put round a number: "₹1,450" is 1450. */
function rateText(form: FormData): string {
  return String(form.get('rate') ?? '').replace(/₹|rs\.?|,|\s/gi, '');
}

function done(result: SaveResult): State {
  if (!result.ok) return result;
  revalidatePath('/studio/products');
  revalidatePath('/studio/quotations');
  return { ok: true };
}

/**
 * Rates arrive in rupees because that is what a studio thinks in, and are
 * stored in paise because that is what the ledger is in. `rupeesToPaise` is the
 * only conversion point — it rounds once, and it throws rather than silently
 * truncating on something that is not a number.
 */
export async function saveRateAction(_prev: State, form: FormData): Promise<State> {
  return guarded('saveRateAction', { ok: false, error: SAVE_FAILED }, async () => {
  const id = String(form.get('id') ?? '');
  const raw = rateText(form);

  if (!id) return { ok: false, error: 'No product.' };
  if (raw === '') return done(await setProductRate(id, 0));

  const rupees = Number(raw);
  if (!Number.isFinite(rupees) || rupees < 0) {
    return { ok: false, error: 'Write the rate as a number, like 1450. It was not saved.' };
  }

  return done(await setProductRate(id, rupeesToPaise(rupees)));
});
}

/** Tie a product to a One Interiors item, or back to matching by name (''). */
export async function setProductItemAction(id: string, itemId: string): Promise<State> {
  return guarded('setProductItemAction', { ok: false, error: SAVE_FAILED }, async () => {
  return done(await setProductItem(String(id), itemId ? String(itemId) : null));
});
}

export async function toggleActiveAction(id: string, isActive: boolean): Promise<State> {
  return guarded('toggleActiveAction', { ok: false, error: SAVE_FAILED }, async () => {
  return done(await setProductActive(id, isActive));
});
}

/** Edit a product: name, unit, rooms, sizes, rules. Re-checked in the store. */
export async function updateProductAction(id: string, input: ProductEdit): Promise<State> {
  return guarded('updateProductAction', { ok: false, error: SAVE_FAILED }, async () => {
  return done(await updateProduct(String(id), input));
});
}

export async function addProductAction(_prev: State, form: FormData): Promise<State> {
  return guarded('addProductAction', { ok: false, error: SAVE_FAILED }, async () => {
  const rupees = Number(rateText(form) || '0');
  if (!Number.isFinite(rupees) || rupees < 0) {
    return { ok: false, error: 'A number for the rate, please.' };
  }

  return done(
    await addProduct({
      name: String(form.get('name') ?? ''),
      code: (String(form.get('code') ?? 'MODULAR') as WorkCodeName) || 'MODULAR',
      unit: (String(form.get('unit') ?? 'AREA') as QuoteUnitName) || 'AREA',
      ratePaise: rupeesToPaise(rupees),
      rooms: form.getAll('rooms').map(String),
      details: String(form.get('details') ?? ''),
    }),
  );
});
}

/**
 * Tick a product into the standard build.
 *
 * What this decides: whether the quotation builder puts it on the page when a
 * studio presses "Build the 3 BHK". See `StandardCell` for why it lives on
 * the product rather than in a list of its own.
 */
export async function toggleStandardAction(id: string, standard: boolean): Promise<State> {
  return guarded('toggleStandardAction', { ok: false, error: SAVE_FAILED }, async () => {
  return done(await setProductStandard(id, standard));
});
}

/**
 * The studio says the rates we filled from its quotations are right.
 *
 * Opens the quotation builder — see `rates-gate.ts`. Every figure on the
 * page stays editable afterwards; confirming is "these are mine now", not a
 * lock.
 */
export async function confirmRatesAction(_prev: State | null): Promise<State> {
  return guarded('confirmRatesAction', { ok: false, error: SAVE_FAILED }, async () => {
  const result = await confirmMyRates();
  if (result.ok) {
    revalidatePath('/studio', 'layout');
  }
  return result;
});
}

/** A proposed product (from the quotation builder): approve adds it to the product master. Owner and PM only, checked in the store. */
export async function approveProposalAction(id: string): Promise<ProposalResult> {
  return guarded('approveProposalAction', { ok: false, error: SAVE_FAILED }, async () => {
  const r = await approveProposal(String(id ?? ''));
  if (!r.ok) return r;
  revalidatePath('/studio/products');
  revalidatePath('/studio/quotations');
  return { ok: true, message: r.message };
});
}

export async function rejectProposalAction(id: string): Promise<ProposalResult> {
  return guarded('rejectProposalAction', { ok: false, error: SAVE_FAILED }, async () => {
  const r = await rejectProposal(String(id ?? ''));
  if (!r.ok) return r;
  revalidatePath('/studio/products');
  return { ok: true, message: r.message };
});
}
