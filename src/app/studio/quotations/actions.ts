'use server';

import { guarded, SAVE_FAILED } from '@/lib/action-guard';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  createQuote,
  setQuoteCategory,
  setQuoteStatus,
  saveQuoteLines,
  applyConfiguration,
  clearQuoteLines,
  saveQuoteTerms,
  saveQuoteNotes,
  saveQuoteClient,
  copyQuote,
  deleteQuote,
  type QuoteClientInput,
  type QuoteStatusName,
  type QuoteTermsInput,
  type SaveLineInput,
} from '@/modules/studio-quote/quotes';
import { isConfigName, type HomeConfig } from '@/modules/studio-quote/configure';
import { finalQuoteForClient } from '@/modules/studio-quote/final';
import { buildFromPlan, leadPlans, planJobsFor, readLeadPlan, readRoomsForQuote, saveFirstQuote, type FirstQuoteInput, type LeadPlan, type LeadPlanRead } from '@/modules/studio-quote/from-plan';
import { proposeProduct } from '@/modules/studio-quote/proposals';
import type { PlanJobStatus, PlanJobView } from '@/modules/studio-quote/from-plan-rules';
import { addProduct } from '@/modules/studio-quote/store';
import { rupeesToPaise } from '@/lib/money';
import { addClient } from '@/modules/studio-practice/clients';
import { asQuoteCategory, CATEGORY_ERRORS } from '@/modules/studio-quote/category-rules';

// `State` and `IDLE` live in studio/form-state.ts. A 'use server'
// file may only export async functions — and Turbopack rejects even a
// type-only re-export here, so this import is for local use and
// callers take the type from form-state directly.
import type { State } from '../form-state';
import { withTitle } from '@/modules/studio-quote/client-title';
import { fillFromPrevious, previousQuotes, previousQuoteToCopy, type PreviousQuote, type PreviousQuoteCopy } from '@/modules/studio-quote/from-previous';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

function refresh(quoteId?: string) {
  revalidatePath('/studio/quotations');
  revalidatePath('/studio');
  if (quoteId) revalidatePath(`/studio/quotations/${quoteId}`);
}

/**
 * Start a quotation — and, unless asked not to, build it.
 *
 * ## Why the build happens here rather than on the next screen
 *
 * Because "new quotation" followed by an empty page is the difference
 * between a builder and a filing cabinet. The facts the build needs — who it
 * is for, how big the flat is, how long the kitchen is — are the same facts
 * anybody types when starting one, so asking for them once and arriving at
 * forty priced lines is strictly better than asking for them once, arriving
 * at nothing, and asking for them again.
 *
 * Blank is still one press away, for the one-room job where a standard build
 * is noise.
 *
 * ## The build failing does not fail the creation
 *
 * A studio whose catalogue has nothing marked standard gets an empty
 * quotation rather than an error and no quotation. They are then on the
 * builder, where the panel says what to tick and where — which is a better
 * place to learn it than a form they have just been bounced out of.
 */
export async function createQuoteAction(_prev: State, form: FormData): Promise<State> {
  return guarded('createQuoteAction', { ok: false, error: SAVE_FAILED }, async () => {
  const carpet = Number(str(form, 'carpetSqft'));
  const config = str(form, 'config');
  /* Essential, Premium or Luxe first (owner, 13 Nov 2026: "If it is not there, you cannot make a quotation"),
     before a lead is added, so a refused form adds nothing. */
  const category = asQuoteCategory(str(form, 'category'));
  if (!category) return { ok: false, error: CATEGORY_ERRORS.pick };

  /* The lead it is for (Studio OS Phase 1): one picked on the screen, or —
     when "add them to my leads" is ticked — a new one made now. A phone
     already on a lead is refused with the name, so the person picks that
     lead instead of making a second. */
  let clientId = str(form, 'clientId') || undefined;
  if (!clientId && str(form, 'addLead') === 'yes') {
    const added = await addClient({
      name: str(form, 'clientName'),
      phone: str(form, 'clientPhone'),
      society: str(form, 'society'),
      config,
      source: 'OTHER',
    });
    if (!added.ok) {
      if ('duplicate' in added) {
        return { ok: false, error: `${added.duplicate.name} already has that number. Search for them in "Who is it for" and pick them.` };
      }
      return added;
    }
    clientId = added.id;
  }

  const result = await createQuote({
    /* Mr / Mrs / Miss (owner, 14 Nov 2026): on the quotation only; the lead keeps the plain name. */
    clientName: withTitle(str(form, 'clientTitle'), str(form, 'clientName')),
    clientPhone: str(form, 'clientPhone'),
    society: str(form, 'society'),
    config,
    carpetSqft: Number.isFinite(carpet) && carpet > 0 ? Math.round(carpet) : undefined,
    clientId,
    category,
    categoryRequired: true,
  });

  if (!result.ok) return result;

  /* Start from a previous quotation (owner, 17 Nov 2026): its lines and terms, for this new client. */
  const fromQuoteId = str(form, 'fromQuoteId');
  if (fromQuoteId) {
    const filled = await fillFromPrevious(result.id, fromQuoteId, true);
    if (!filled.ok) {
      refresh();
      return { ok: false, error: `${filled.error} The new quotation is in your list.` };
    }
  } else if (str(form, 'build') === 'yes' && isConfigName(config)) {
    const run = Number(str(form, 'kitchenRunMm'));
    const baths = Number(str(form, 'bathrooms'));

    await applyConfiguration({
      quoteId: result.id,
      home: {
        config,
        kitchenRunMm: Number.isFinite(run) && run > 0 ? Math.round(run) : null,
        bathrooms: Number.isFinite(baths) && baths >= 0 ? Math.round(baths) : 2,
        study: str(form, 'study') === 'yes',
        balcony: str(form, 'balcony') === 'yes',
      },
    });
  }

  refresh();
  // Straight into the builder. A confirmation screen between "new quotation"
  // and "the quotation" buys nobody anything.
  redirect(`/studio/quotations/${result.id}`);
});
}

/**
 * The per-line writes that used to live here are gone.
 *
 * `addLineAction`, `editLineAction` and `removeLineAction` each wrote one row
 * the moment it changed. The builder now holds the lines and sends them
 * together through `saveLinesAction`, and keeping the old path alongside it
 * would be two ways to write a quotation line that round differently the
 * first time one of them is changed and the other is not.
 *
 * Recoverable from git history if a single-line write is ever wanted again.
 */

/**
 * Generate PDF (owner, 22 Nov 2026: "If I click Generate PDF, it should automatically be my next version, and
 * automatically should be saved in the revisions"): a draft or sent quotation is marked sent, which keeps the
 * copy as R1 the first time and R2, R3… when it has changed since (nothing new when it has not). A Design Final
 * marked this way moves the project's payment stages as "Mark as design final" did. A won or lost quotation only
 * prints.
 */
export async function generatePdfAction(quoteId: string, status: QuoteStatusName): Promise<State> {
  return guarded('generatePdfAction', { ok: false, error: SAVE_FAILED }, async () => {
  if (status !== 'DRAFT' && status !== 'ISSUED') return { ok: true };
  const result = await setQuoteStatus(quoteId, 'ISSUED');
  if (!result.ok) return result;
  refresh(quoteId);
  return { ok: true };
});
}

export async function setStatusAction(quoteId: string, status: QuoteStatusName): Promise<State> {
  return guarded('setStatusAction', { ok: false, error: SAVE_FAILED }, async () => {
  const result = await setQuoteStatus(quoteId, status);
  if (!result.ok) return result;
  refresh(quoteId);
  return { ok: true };
});
}

/**
 * The builder's Save: the whole quotation, in one call.
 *
 * Takes an array rather than a FormData. This is the one place in the studio
 * surface that does, and the reason is that the payload is forty rows of
 * numbers with an order that matters — serialising that through form fields
 * means `lines[7].widthMm` string keys and a parser to match, which is a
 * second place for the shape to be wrong.
 *
 * The array is still untrusted. `saveQuoteLines` cleans every field and
 * refuses ids that are not on this quotation; nothing here assumes the
 * browser sent what the builder renders.
 */
/** `ids`: each line sent, where it landed (null when it was dropped as empty), for the builder's autosave. */
export async function saveLinesAction(
  quoteId: string,
  lines: SaveLineInput[],
  terms?: QuoteTermsInput,
): Promise<{ ok: true; ids: (string | null)[] } | { ok: false; error: string }> {
  return guarded('saveLinesAction', { ok: false, error: SAVE_FAILED }, async () => {
  const result = await saveQuoteLines(quoteId, lines);
  if (!result.ok) return result;
  if (terms) {
    const saved = await saveQuoteTerms(quoteId, terms);
    if (!saved.ok) return saved;
  }
  refresh(quoteId);
  return { ok: true, ids: result.ids };
});
}

/** General notes for the customer (owner, 12 Dec 2026): printed below the payment stages, above the terms. */
export async function saveNotesAction(quoteId: string, notes: string): Promise<{ ok: true } | { ok: false; error: string }> {
  return guarded('saveNotesAction', { ok: false, error: SAVE_FAILED }, async () => {
    const saved = await saveQuoteNotes(quoteId, notes);
    if (!saved.ok) return saved;
    refresh(quoteId);
    return { ok: true };
  });
}

export type BuildState =
  | { ok: true; added: number; notes: string[] }
  | { ok: false; error: string }
  | null;

/** Build the standard quotation for this flat. Replaces whatever is there. */
export async function applyConfigAction(quoteId: string, home: HomeConfig): Promise<BuildState> {
  return guarded('applyConfigAction', { ok: false, error: SAVE_FAILED }, async () => {
  const result = await applyConfiguration({ quoteId, home });
  if (!result.ok) return result;
  refresh(quoteId);
  return result;
});
}

/** Use as template (new client) or make the Design Final; opens the new one. */
export async function copyQuoteAction(quoteId: string, kind: 'template' | 'design-final', clientName = ''): Promise<State> {
  return guarded('copyQuoteAction', { ok: false, error: SAVE_FAILED }, async () => {
  const result = await copyQuote(
    quoteId,
    kind === 'template' ? { kind: 'template', clientName: String(clientName) } : { kind: 'design-final' },
  );
  if (!result.ok) return result;
  refresh(result.id);
  redirect(`/studio/quotations/${result.id}`);
});
}

/** "Start from a previous quotation": the ones this person may copy, matching the search (client, number, society, BHK). */
export async function previousQuotesAction(search: string): Promise<PreviousQuote[]> {
  return guarded('previousQuotesAction', [], async () => {
  return previousQuotes(String(search ?? '').slice(0, 80));
});
}

/** One previous quotation's lines and terms, and what has changed in the product master since. */
export async function previousQuoteAction(quoteId: string): Promise<PreviousQuoteCopy> {
  return guarded('previousQuoteAction', { ok: false, error: SAVE_FAILED }, async () => {
  return previousQuoteToCopy(String(quoteId ?? '').slice(0, 64));
});
}

/** Delete a draft that was never sent. */
export async function deleteQuoteAction(quoteId: string): Promise<State> {
  return guarded('deleteQuoteAction', { ok: false, error: SAVE_FAILED }, async () => {
  const result = await deleteQuote(quoteId);
  if (!result.ok) return result;
  revalidatePath('/studio/quotations');
  redirect('/studio/quotations');
});
}

/** Correct who the quotation is for. */
export async function saveClientAction(quoteId: string, input: QuoteClientInput): Promise<State> {
  return guarded('saveClientAction', { ok: false, error: SAVE_FAILED }, async () => {
  const result = await saveQuoteClient(quoteId, input);
  if (!result.ok) return result;
  refresh(quoteId);
  return { ok: true };
});
}

export async function clearLinesAction(quoteId: string): Promise<State> {
  return guarded('clearLinesAction', { ok: false, error: SAVE_FAILED }, async () => {
  const result = await clearQuoteLines(quoteId);
  if (!result.ok) return result;
  refresh(quoteId);
  return { ok: true };
});
}

/**
 * The final quote for a client One Interiors introduced: opens the one that
 * exists, or starts it from the standard build, linked so the customer can
 * read and sign it in the app once it is issued.
 */
export async function finalQuoteAction(clientId: string): Promise<State> {
  return guarded('finalQuoteAction', { ok: false, error: SAVE_FAILED }, async () => {
  const result = await finalQuoteForClient(clientId);
  if (!result.ok) return result;
  refresh(result.id);
  redirect(`/studio/quotations/${result.id}`);
});
}

// ── Floor plan → first quotation (12 Oct 2026) ─────────────────

export type PlanBuildState =
  | { ok: true; message: string; status: PlanJobStatus; quoteId: string | null; notes: string[] }
  | { ok: false; error: string };

/**
 * Read a lead's floor plan and build the first quotation from it. Called by
 * the lead page straight after a floor plan is attached (`mode: 'auto'`) and
 * by "Build a quotation from this plan" (`'manual'`). Identifies the file by
 * its id, or by the storage path the upload ticket gave (the attach step does
 * not return an id); the module checks it belongs to this lead.
 */
export async function buildFromPlanAction(
  clientId: string,
  ref: { fileId?: string; path?: string },
  mode: 'auto' | 'manual' | 'read',
): Promise<PlanBuildState> {
  return guarded('buildFromPlanAction', { ok: false, error: SAVE_FAILED }, async () => {
  const r = await buildFromPlan(
    String(clientId ?? ''),
    { fileId: typeof ref?.fileId === 'string' ? ref.fileId : undefined, storagePath: typeof ref?.path === 'string' ? ref.path : undefined },
    mode === 'manual' || mode === 'read' ? mode : 'auto',
  );
  if (!r.ok) return r;
  revalidatePath(`/studio/clients/${clientId}`);
  revalidatePath('/studio/today');
  if (r.quoteId) refresh(r.quoteId);
  return { ok: true, message: r.message, status: r.status, quoteId: r.quoteId, notes: r.notes };
});
}

/** The last read-and-build run of each floor plan on this lead, for the lead page. */
export async function planJobsAction(clientId: string): Promise<{ canRead: boolean; jobs: Record<string, PlanJobView> } | null> {
  return guarded('planJobsAction', null, async () => {
  return planJobsFor(String(clientId ?? ''));
});
}

/** "Read rooms" on a quotation: the lead's floor plan, read once and attached. */
export async function readRoomsForQuoteAction(quoteId: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  return guarded('readRoomsForQuoteAction', { ok: false, error: SAVE_FAILED }, async () => {
  const r = await readRoomsForQuote(String(quoteId ?? ''));
  if (r.ok) refresh(quoteId);
  return r;
});
}

/**
 * A line typed onto a quotation that is not in the product list, added to it
 * (Hauspire's "Propose a new product", without the queue: the owner and PM
 * who can approve are the ones who can press this; a salesperson is told to
 * ask). `addProduct` refuses anybody else.
 */
export async function addLineToProductsAction(input: {
  name: string;
  code: 'MODULAR' | 'ONSITE';
  unit: 'AREA' | 'SQFT' | 'RFT' | 'UNIT';
  rateRupees: number;
  room: string;
  details: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return guarded('addLineToProductsAction', { ok: false, error: SAVE_FAILED }, async () => {
  const unit = (['AREA', 'SQFT', 'RFT', 'UNIT'] as const).find((u) => u === input?.unit) ?? 'UNIT';
  const code = input?.code === 'ONSITE' ? 'ONSITE' : 'MODULAR';
  const rate = Number(input?.rateRupees);
  if (!Number.isFinite(rate) || rate < 0 || rate >= 1e8) return { ok: false, error: 'That rate does not look right.' };
  const room = String(input?.room ?? '');
  const category = /kitchen/i.test(room)
    ? 'Kitchen'
    : /bed/i.test(room)
      ? 'Bedroom'
      : /living|dining|foyer/i.test(room)
        ? 'Living'
        : /study|office/i.test(room)
          ? 'Study'
          : /bath|toilet/i.test(room)
            ? 'Bathroom'
            : 'Whole home';
  const r = await addProduct({
    name: String(input?.name ?? '').slice(0, 120),
    code,
    unit,
    ratePaise: rupeesToPaise(rate),
    rooms: [category],
    details: input?.details ? String(input.details).slice(0, 1000) : undefined,
  });
  if (!r.ok) return r;
  revalidatePath('/studio/products');
  return { ok: true };
});
}

/**
 * "Propose a NEW product (not in master)" from the builder: into the queue on
 * Products, for the owner or a project manager to approve or reject
 * (`proposals.ts`). The line itself is already on the quotation.
 */
export async function proposeProductAction(
  input: { name: string; code: string; unit: string; ratePaise: number; details: string | null; room: string | null },
  quoteId?: string | null,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  return guarded('proposeProductAction', { ok: false, error: SAVE_FAILED }, async () => {
  const r = await proposeProduct(input, typeof quoteId === 'string' ? quoteId : null);
  if (r.ok) revalidatePath('/studio/products');
  return r;
});
}

// ── First quote (Hauspire's First Quote page, 13 Oct 2026) ──────────

/** The lead's floor plans, for "1 · Floor plan" on the First quote page. */
/**
 * First quote, somebody new (owner, 14 Nov 2026: "not able to upload floor
 * plan"): add them to the leads when their floor plan is uploaded, so the
 * plan has a lead to live on. The same lead the save would have made.
 */
export async function addPlanLeadAction(
  name: string,
  phone: string,
  config: string,
): Promise<{ ok: true; lead: { id: string; name: string; phone: string | null; society: string | null } } | { ok: false; error: string }> {
  return guarded('addPlanLeadAction', { ok: false, error: SAVE_FAILED }, async () => {
  const added = await addClient({ name: String(name ?? ''), phone: String(phone ?? ''), society: '', config: String(config ?? ''), source: 'OTHER' });
  if (!added.ok) {
    if ('duplicate' in added) return { ok: false, error: `${added.duplicate.name} already has that number. Search for them in Client name and pick them, then upload.` };
    return { ok: false, error: added.error };
  }
  revalidatePath('/studio/clients');
  return { ok: true, lead: { id: added.id, name: String(name).trim().replace(/\s+/g, ' '), phone: String(phone).trim() || null, society: null } };
});
}

export async function leadPlansAction(clientId: string): Promise<LeadPlan[]> {
  return guarded('leadPlansAction', [], async () => {
  return leadPlans(String(clientId ?? ''));
});
}

/** Read one of the lead's floor plans (once; a plan read before is not read again) and hand back what it shows. */
export async function readLeadPlanAction(clientId: string, ref: { fileId?: string; path?: string }): Promise<LeadPlanRead> {
  return guarded('readLeadPlanAction', { ok: false, error: SAVE_FAILED }, async () => {
  return readLeadPlan(String(clientId ?? ''), {
    fileId: typeof ref?.fileId === 'string' ? ref.fileId : undefined,
    storagePath: typeof ref?.path === 'string' ? ref.path : undefined,
  });
});
}

/**
 * "Revise in Full Builder": the first quote as built on screen becomes a
 * DRAFT quotation for the lead (a new lead first, when it is somebody new),
 * and the builder opens on it.
 */
export async function saveFirstQuoteAction(input: FirstQuoteInput & { newLead?: { name: string; phone: string; society: string } | null }): Promise<State> {
  return guarded('saveFirstQuoteAction', { ok: false, error: SAVE_FAILED }, async () => {
  let clientId = typeof input?.clientId === 'string' ? input.clientId : '';
  if (!clientId && input?.newLead) {
    const added = await addClient({
      name: String(input.newLead.name ?? ''),
      phone: String(input.newLead.phone ?? ''),
      society: String(input.newLead.society ?? ''),
      config: String(input.config ?? ''),
      source: 'OTHER',
    });
    if (!added.ok) {
      if ('duplicate' in added) return { ok: false, error: `${added.duplicate.name} already has that number. Search for them in Client name and pick them.` };
      return added;
    }
    clientId = added.id;
  }
  if (!clientId) return { ok: false, error: 'Who is it for? Pick the lead, or type a new client’s name and mobile.' };
  const r = await saveFirstQuote({ ...input, clientId });
  if (!r.ok) return r;
  refresh(r.id);
  revalidatePath(`/studio/clients/${clientId}`);
  redirect(`/studio/quotations/${r.id}`);
});
}

/** Essential, Premium or Luxe on a quotation (DESIGN-PROCESS-PLAN.md §4.3); the project booked on it follows. */
export async function setQuoteCategoryAction(quoteId: string, category: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  return guarded('setQuoteCategoryAction', { ok: false, error: SAVE_FAILED }, async () => {
  const id = String(quoteId ?? '').slice(0, 64);
  const r = await setQuoteCategory(id, category);
  if (r.ok) {
    revalidatePath(`/studio/quotations/${id}`);
    revalidatePath('/studio/quotations');
    revalidatePath('/studio/projects');
  }
  return r;
});
}
