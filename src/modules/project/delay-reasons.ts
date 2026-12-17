/**
 * The studio's reasons for a delay (owner, 17 Dec 2026: "20 possible reasons …
 * aap sirf dropdown me se select karke"): a fixed list, so the same cause is
 * always written the same way and can be counted. Each reason has a fixed
 * side, the client's or the studio's, so the studio's own delay never reads as
 * the client's. Kept in Settings → Delay reasons (`Studio.delayReasons`);
 * this is the default and the checks. Pure, tested in
 * tests/delay-reasons.test.ts.
 */

import type { DelayReason } from './project-rules';

export type ReasonSide = 'CLIENT' | 'STUDIO';
export interface StudioReason {
  id: string;
  label: string;
  side: ReasonSide;
}

export const REASON_LABEL_MAX = 60;
export const REASONS_MAX = 40;

const c = (id: string, label: string): StudioReason => ({ id, label, side: 'CLIENT' });
const s = (id: string, label: string): StudioReason => ({ id, label, side: 'STUDIO' });

export const DEFAULT_REASONS: readonly StudioReason[] = [
  c('complex-carpentry', 'Complex onsite carpentry'),
  c('client-change', 'Client asked for a change'),
  c('client-extra-work', 'Extra work added by the client'),
  c('client-approval', 'Client approval or selection late'),
  c('client-payment', 'Client payment pending'),
  c('client-vendor', "Client's own vendor late"),
  c('possession', 'Possession or site access late'),
  c('builder-work', "Builder's work pending"),
  c('society-rules', 'Society permission or working hours'),
  c('no-power', 'No electricity on site'),
  c('no-water', 'No water on site'),
  c('no-lift', 'Lift not available'),
  s('labour-short', 'Labour not available'),
  s('supervisor-short', 'Supervisor not available'),
  s('material-late', 'Material delivered late'),
  s('material-wrong', 'Wrong or damaged material'),
  s('vendor-late', 'Vendor or contractor late'),
  s('drawing-mistake', 'Drawing or measurement mistake'),
  s('rework', 'Work had to be redone'),
  s('planning', 'Our planning'),
];

const clean = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const isSide = (v: unknown): v is ReasonSide => v === 'CLIENT' || v === 'STUDIO';

/** The list a studio uses: its own when stored and sound, else the default. */
export function readReasons(raw: unknown): StudioReason[] {
  const ok = checkReasons(raw);
  return ok.ok ? ok.reasons : [...DEFAULT_REASONS];
}

/** A list the owner saved, checked row by row. Every row says whose delay it is. */
export function checkReasons(raw: unknown): { ok: true; reasons: StudioReason[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: 'Keep at least one reason.' };
  if (raw.length > REASONS_MAX) return { ok: false, error: `Keep it to ${REASONS_MAX} reasons.` };
  const out: StudioReason[] = [];
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const [i, r] of raw.entries()) {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const label = clean(o.label);
    if (label.length < 3) return { ok: false, error: `Write reason ${i + 1}.` };
    if (label.length > REASON_LABEL_MAX) return { ok: false, error: `Keep reason ${i + 1} under ${REASON_LABEL_MAX} characters.` };
    if (!isSide(o.side)) return { ok: false, error: `Say whose delay “${label}” is.` };
    if (names.has(label.toLowerCase())) return { ok: false, error: `“${label}” is on the list twice.` };
    names.add(label.toLowerCase());
    let id = clean(o.id).slice(0, 60) || label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || `reason-${i + 1}`;
    while (ids.has(id)) id = `${id}-${i + 1}`;
    ids.add(id);
    out.push({ id, label, side: o.side });
  }
  return { ok: true, reasons: out };
}

export const findReason = (list: readonly StudioReason[], id: unknown): StudioReason | null => list.find((r) => r.id === id) ?? null;

/** What a moved date stores: the client's side is the customer's delay, the studio's counts against the studio. */
export const storedReason = (r: StudioReason): DelayReason => (r.side === 'CLIENT' ? 'CUSTOMER_CHANGE' : 'STUDIO');
