/**
 * The Societies list's filters (owner, 17 Dec 2026: pick several at once,
 * and keep them after opening a society and coming back). Pure, shared by
 * the page (server) and the filter bar (browser); tests/society-filters.test.ts.
 *
 * The address is the truth while it carries a filter. The last filters are
 * also kept in a session cookie, so "All societies", the Societies tab and
 * any other plain link to the list open it as it was left. The cookie names
 * the person it belongs to: somebody else signing in on the same browser
 * starts clean.
 */

import type { Heat, Priority } from './society-rules';

export const PRIORITY_VALUES = ['P1', 'P2', 'P3'] as const satisfies readonly Priority[];
/** 'NONE' is "Too early". */
export const HEAT_VALUES = ['HOT', 'WARM', 'COLD', 'NONE'] as const satisfies readonly (Heat | 'NONE')[];

export interface SocietyFilters {
  q: string;
  /** An empty list is "any". */
  priority: Priority[];
  heat: (Heat | 'NONE')[];
  /** Member ids, and 'none' for "Nobody yet". */
  owner: string[];
  locality: string[];
  /** '': still being worked (the default); 'done': done only; 'all': both. */
  status: '' | 'done' | 'all';
}

export const NO_SOCIETY_FILTERS: SocietyFilters = { q: '', priority: [], heat: [], owner: [], locality: [], status: '' };
export const FILTERS_COOKIE = 'soc_filters';

const KEYS = ['q', 'priority', 'heat', 'owner', 'locality', 'status'] as const;
const MAX_VALUES = 60;

/** Read the filters; a choice is repeated in the address (priority=P1&priority=P2). Unknown values are dropped. */
export function parseSocietyFilters(p: URLSearchParams): SocietyFilters {
  const many = (k: string) => [...new Set(p.getAll(k).map((v) => v.trim().slice(0, 120)).filter(Boolean))].slice(0, MAX_VALUES);
  const status = p.get('status');
  return {
    q: (p.get('q') ?? '').trim().slice(0, 120),
    priority: PRIORITY_VALUES.filter((v) => many('priority').includes(v)),
    heat: HEAT_VALUES.filter((v) => many('heat').includes(v)),
    owner: many('owner'),
    locality: many('locality'),
    status: status === 'done' || status === 'all' ? status : '',
  };
}

/** The search box's words: at most 6, each up to 40 characters, repeats dropped. */
export function searchWords(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean).map((w) => w.slice(0, 40)))].slice(0, 6);
}

export function societyFiltersQuery(f: SocietyFilters): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q.trim());
  for (const k of ['priority', 'heat', 'owner', 'locality'] as const) for (const v of f[k]) p.append(k, v);
  if (f.status) p.set('status', f.status);
  return p.toString();
}

/** The cookie's value; null when there is nothing to keep (the cookie goes). */
export function filtersCookieValue(memberId: string, query: string): string | null {
  return query ? encodeURIComponent(`${memberId}|${query}`) : null;
}

/** What the list opens with: the address's filters, else the ones this person left. `raw` is the cookie as read (already decoded). */
export function openingFilters(address: URLSearchParams, memberId: string, raw: string | undefined): SocietyFilters {
  if (KEYS.some((k) => address.has(k))) return parseSocietyFilters(address);
  const at = raw?.indexOf('|') ?? -1;
  if (!raw || at < 0 || raw.slice(0, at) !== memberId) return NO_SOCIETY_FILTERS;
  return parseSocietyFilters(new URLSearchParams(raw.slice(at + 1)));
}
