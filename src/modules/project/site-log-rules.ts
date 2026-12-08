/**
 * The daily site log's rules (studio workspace Phase 2). Pure — no database,
 * no session — so tests/site-log.test.ts can pin them, and so the site
 * screens (client) and site-log.ts (server) read the same ones.
 *
 * - One UPDATE or NOBODY per project per IST day (the partial unique index
 *   `home_site_logs_one_per_day_key`). A second post that day is a
 *   CORRECTION shown beside the first, never an edit: site logs are
 *   append-only (tests/append-only.test.ts).
 * - The day is the IST day of `postedAt`, the moment the supervisor pressed
 *   Post on the phone — so a post saved offline and sent the next morning is
 *   still yesterday's update, not a late one.
 * - `clientRef` is the phone's id for one post: an offline queue that sends
 *   twice lands once.
 * - Nobody on site needs a reason. Waiting for the customer's decision and
 *   the customer asking us not to come do not count against the studio.
 * - Ticking a step needs a photo and a sentence (the step tracker,
 *   docs/studio-workspace/STEP-TRACKER.md): each tick names one of the
 *   post's photos (`photoIndex`), one photo per tick, and that photo
 *   carries what the customer will read — typed (`text`) or said into its
 *   mic (`customerText`, or a recording still to be written down when the
 *   post was saved offline). A tick without one is refused (`tick_photo`),
 *   so a post queued on a phone before this rule fails with a reason
 *   instead of ticking a step with no photo.
 */

import { istDay } from './working-days';

export type NobodyReasonName = 'WAITING_MATERIAL' | 'WAITING_CUSTOMER_DECISION' | 'CREW_ELSEWHERE' | 'HOLIDAY' | 'CUSTOMER_ASKED' | 'OTHER';

export const NOBODY_REASONS: readonly NobodyReasonName[] = [
  'WAITING_MATERIAL',
  'WAITING_CUSTOMER_DECISION',
  'CREW_ELSEWHERE',
  'HOLIDAY',
  'CUSTOMER_ASKED',
  'OTHER',
];

/**
 * The trades a supervisor counts under "Who is on site?" (owner, 5 Dec 2026:
 * "carpenter, painter etc and a checkbox and number ... present", with an
 * alert when one is short). Stored on the day's log as `trades`.
 */
export const TRADES = ['CARPENTER', 'PAINTER', 'ELECTRICIAN', 'PLUMBER', 'POP', 'TILER', 'MASON', 'FABRICATOR', 'HELPER'] as const;
export type TradeName = (typeof TRADES)[number];
export const isTrade = (v: unknown): v is TradeName => typeof v === 'string' && (TRADES as readonly string[]).includes(v);
export const TRADE_WORDS: Record<TradeName, { en: string; hi: string; mr: string }> = {
  CARPENTER: { en: 'Carpenter', hi: 'कारपेंटर', mr: 'सुतार' },
  PAINTER: { en: 'Painter', hi: 'पेंटर', mr: 'पेंटर' },
  ELECTRICIAN: { en: 'Electrician', hi: 'इलेक्ट्रीशियन', mr: 'इलेक्ट्रिशियन' },
  PLUMBER: { en: 'Plumber', hi: 'प्लंबर', mr: 'प्लंबर' },
  POP: { en: 'POP / false ceiling', hi: 'पीओपी / फॉल्स सीलिंग', mr: 'पीओपी / फॉल्स सीलिंग' },
  TILER: { en: 'Tiler', hi: 'टाइल वाला', mr: 'टाइल कारागीर' },
  MASON: { en: 'Mason (civil)', hi: 'मिस्त्री (सिविल)', mr: 'गवंडी (सिव्हिल)' },
  FABRICATOR: { en: 'Fabricator', hi: 'फैब्रिकेटर', mr: 'फॅब्रिकेटर' },
  HELPER: { en: 'Helper', hi: 'हेल्पर', mr: 'मदतनीस' },
};
/** Most of one trade a post may say were on site. */
export const TRADE_MAX = 50;
export interface TradeCount {
  trade: TradeName;
  count: number;
}
/** The trades on a post, checked: known trades, once each, 0 to 50 people (0 = none came today, owner 6 Dec 2026). */
export function readTrades(raw: unknown): TradeCount[] {
  const out: TradeCount[] = [];
  for (const t of Array.isArray(raw) ? raw.slice(0, TRADES.length) : []) {
    const r = t && typeof t === 'object' ? (t as Record<string, unknown>) : null;
    if (!r || !isTrade(r.trade) || out.some((x) => x.trade === r.trade)) continue;
    const n = typeof r.count === 'number' && Number.isInteger(r.count) ? r.count : -1;
    if (n < 0 || n > TRADE_MAX) continue;
    out.push({ trade: r.trade, count: n });
  }
  return out;
}

/** Longest note on a nobody-on-site day ("Other"). */
export const NOBODY_NOTE_MAX = 500;

/** Whether a nobody-on-site day with this reason counts in the studio's delay. */
export function countsAgainstStudio(reason: NobodyReasonName): boolean {
  return reason !== 'WAITING_CUSTOMER_DECISION' && reason !== 'CUSTOMER_ASKED';
}

export const isNobodyReason = (v: unknown): v is NobodyReasonName => typeof v === 'string' && (NOBODY_REASONS as readonly string[]).includes(v);

/** The reason as the wire and the apps name it: 'waiting-material'. */
export const reasonSlug = (r: NobodyReasonName): string => r.toLowerCase().replace(/_/g, '-');

/** Plain English, for the website and the office (the phone apps translate the slug). */
export const REASON_WORDS: Record<NobodyReasonName, string> = {
  WAITING_MATERIAL: 'Waiting for material',
  WAITING_CUSTOMER_DECISION: 'Waiting for your decision',
  CREW_ELSEWHERE: 'The crew was on another job',
  HOLIDAY: 'Holiday',
  CUSTOMER_ASKED: 'You asked the studio not to come',
  OTHER: 'Another reason',
};

/** The same, as the studio reads it in the office. */
export const REASON_WORDS_STUDIO: Record<NobodyReasonName, string> = {
  WAITING_MATERIAL: 'Waiting for material',
  WAITING_CUSTOMER_DECISION: 'Waiting for customer decision',
  CREW_ELSEWHERE: 'Crew on another job',
  HOLIDAY: 'Holiday',
  CUSTOMER_ASKED: 'Customer asked us not to come',
  OTHER: 'Other',
};

export const MAX_PHOTOS = 12;
export const MAX_CREW = 30;
export const MAX_TICKS = 200;
export const MAX_TEXT = 2000;
export const MAX_SENTENCE = 280;
/** A sentence typed under a photo (instead of, or after, its mic). */
export const MAX_TYPED = 300;
/** How old an offline post may be when it finally arrives. */
export const MAX_AGE_DAYS = 30;
/** A phone's clock may run a little fast. */
const CLOCK_SLACK_MS = 10 * 60_000;

export type SpeechLangName = 'en' | 'hi' | 'mr';

export interface SpokenInput {
  voicePath: string | null;
  transcript: string | null;
  transcriptLang: SpeechLangName | null;
  customerText: string | null;
  customerLang: SpeechLangName | null;
}

export interface PhotoInput extends SpokenInput {
  path: string;
  takenAt: Date;
  fromGallery: boolean;
  lat: number | null;
  lng: number | null;
}

export type CrewInput =
  | { crewMemberId: string; arrivedAt: Date | null }
  | { crewMemberId: null; name: string; role: string; arrivedAt: Date | null; save: boolean };

export interface TickInput {
  itemId: string;
  source: 'TICK' | 'VOICE';
  /** The post's photo that shows it done (index into `photos`). */
  photoIndex: number;
}

export interface PostInput {
  projectId: string;
  clientRef: string;
  kind: 'UPDATE' | 'NOBODY';
  postedAt: Date;
  reason: NobodyReasonName | null;
  /** Nobody on site for "Other": what happened (owner, 5 Dec 2026). */
  note: string | null;
  /** Who was on site, by trade. */
  trades: TradeCount[];
  photos: PhotoInput[];
  /** "Say something else": the note not about any one photo. */
  voice: SpokenInput | null;
  crew: CrewInput[];
  ticks: TickInput[];
}

export type ParseError = 'invalid' | 'too_old' | 'in_future' | 'empty' | 'bad_path' | 'no_reason' | 'no_note' | 'tick_photo';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const REF_RE = /^[A-Za-z0-9_-]{8,64}$/;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const date = (v: unknown): Date | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const lang = (v: unknown): SpeechLangName | null => (v === 'en' || v === 'hi' || v === 'mr' ? v : null);
const coord = (v: unknown, limit: number): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit ? v : null);

/** Storage paths a post may name: this project's own photo or voice prefix (`unstored` = local development with no storage). */
export function ownsPath(projectId: string, path: string, kind: 'site' | 'voice', unstored = false): boolean {
  if (!/^[A-Za-z0-9_./-]{1,200}$/.test(path) || path.includes('..')) return false;
  if (unstored && path.startsWith(`dev-unstored/${kind}/`)) return true;
  return path.startsWith(`project_${projectId}/${kind}/`);
}

/** Where a new upload goes: `project_<id>/site/<uuid>.jpg` or `project_<id>/voice/<uuid>.webm`. */
export function uploadPath(projectId: string, kind: 'site' | 'voice', uuid: string, ext: string): string {
  return `project_${projectId}/${kind}/${uuid}.${ext}`;
}

function spoken(o: Record<string, unknown>, projectId: string, unstored: boolean): SpokenInput | 'bad_path' {
  const voicePath = str(o.voicePath, 200);
  if (voicePath && !ownsPath(projectId, voicePath, 'voice', unstored)) return 'bad_path';
  /* A sentence typed under a photo is what the supervisor settled on (the
     box starts with what the mic wrote, and may be corrected): it wins. Its
     language is the one the phone says, if any. */
  const typed = typeof o.text === 'string' ? o.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TYPED) || null : null;
  const customerText = typed ?? str(o.customerText, MAX_SENTENCE);
  return {
    voicePath,
    transcript: str(o.transcript, MAX_TEXT),
    transcriptLang: lang(o.transcriptLang),
    customerText,
    customerLang: customerText ? (typed ? lang(o.textLang) : lang(o.customerLang)) : null,
  };
}

/** Whether a photo carries a sentence for the customer, or a recording that will become one. */
export const hasSentence = (p: Pick<SpokenInput, 'customerText' | 'voicePath'>): boolean => Boolean(p.customerText?.trim() || p.voicePath);

/**
 * The phone's post, checked. Everything the client sends is re-read here
 * field by field; nothing is trusted for its shape.
 */
export function parsePost(raw: unknown, now: Date, opts: { unstored?: boolean } = {}): { ok: true; input: PostInput } | { ok: false; error: ParseError } {
  const o = obj(raw);
  if (!o) return { ok: false, error: 'invalid' };
  const projectId = typeof o.projectId === 'string' && ID_RE.test(o.projectId) ? o.projectId : null;
  const clientRef = typeof o.clientRef === 'string' && REF_RE.test(o.clientRef) ? o.clientRef : null;
  const kind = o.kind === 'UPDATE' || o.kind === 'NOBODY' ? o.kind : null;
  const postedAt = date(o.postedAt);
  if (!projectId || !clientRef || !kind || !postedAt) return { ok: false, error: 'invalid' };
  if (postedAt.getTime() > now.getTime() + CLOCK_SLACK_MS) return { ok: false, error: 'in_future' };
  if (postedAt.getTime() < now.getTime() - MAX_AGE_DAYS * 86_400_000) return { ok: false, error: 'too_old' };
  const unstored = opts.unstored === true;

  if (kind === 'NOBODY') {
    if (!isNobodyReason(o.reason)) return { ok: false, error: 'no_reason' };
    const note = typeof o.note === 'string' ? o.note.replace(/\s+/g, ' ').trim().slice(0, NOBODY_NOTE_MAX) || null : null;
    if (o.reason === 'OTHER' && !note) return { ok: false, error: 'no_note' };
    return { ok: true, input: { projectId, clientRef, kind, postedAt, reason: o.reason, note, trades: [], photos: [], voice: null, crew: [], ticks: [] } };
  }

  const photos: PhotoInput[] = [];
  for (const p of Array.isArray(o.photos) ? o.photos.slice(0, MAX_PHOTOS) : []) {
    const r = obj(p);
    const path = r ? str(r.path, 200) : null;
    if (!r || !path) return { ok: false, error: 'invalid' };
    if (!ownsPath(projectId, path, 'site', unstored)) return { ok: false, error: 'bad_path' };
    const said = spoken(r, projectId, unstored);
    if (said === 'bad_path') return { ok: false, error: 'bad_path' };
    let takenAt = date(r.takenAt) ?? postedAt;
    // A photo cannot be taken after the post, nor (believably) weeks before it.
    if (takenAt.getTime() > postedAt.getTime() + CLOCK_SLACK_MS || takenAt.getTime() < postedAt.getTime() - MAX_AGE_DAYS * 86_400_000) takenAt = postedAt;
    const lat = coord(r.lat, 90);
    const lng = coord(r.lng, 180);
    photos.push({ path, takenAt, fromGallery: r.fromGallery === true, lat: lat !== null && lng !== null ? lat : null, lng: lat !== null && lng !== null ? lng : null, ...said });
  }

  let voice: SpokenInput | null = null;
  const v = obj(o.voice);
  if (v) {
    const said = spoken(v, projectId, unstored);
    if (said === 'bad_path') return { ok: false, error: 'bad_path' };
    voice = said.voicePath || said.customerText ? said : null;
  }

  const crew: CrewInput[] = [];
  const seen = new Set<string>();
  for (const c of Array.isArray(o.crew) ? o.crew.slice(0, MAX_CREW) : []) {
    const r = obj(c);
    if (!r) continue;
    const arrivedAt = date(r.arrivedAt);
    if (typeof r.crewMemberId === 'string' && ID_RE.test(r.crewMemberId)) {
      if (seen.has(r.crewMemberId)) continue;
      seen.add(r.crewMemberId);
      crew.push({ crewMemberId: r.crewMemberId, arrivedAt });
      continue;
    }
    const name = str(r.name, 60);
    if (!name) continue;
    crew.push({ crewMemberId: null, name, role: str(r.role, 40) ?? 'Crew', arrivedAt, save: r.save === true });
  }

  /* Every tick names its own photo, and that photo has a sentence. One bad
     tick refuses the whole post: the supervisor fixes it and posts again,
     rather than the customer getting the photo with a step quietly left
     open. */
  const ticks: TickInput[] = [];
  const ticked = new Set<string>();
  const used = new Set<number>();
  for (const t of Array.isArray(o.ticks) ? o.ticks.slice(0, MAX_TICKS) : []) {
    const r = obj(t);
    if (!r || typeof r.itemId !== 'string' || !ID_RE.test(r.itemId) || ticked.has(r.itemId)) continue;
    const at = r.photoIndex;
    if (typeof at !== 'number' || !Number.isInteger(at) || at < 0 || at >= photos.length || used.has(at)) return { ok: false, error: 'tick_photo' };
    if (!hasSentence(photos[at]!)) return { ok: false, error: 'tick_photo' };
    ticked.add(r.itemId);
    used.add(at);
    ticks.push({ itemId: r.itemId, source: r.source === 'VOICE' ? 'VOICE' : 'TICK', photoIndex: at });
  }

  if (photos.length === 0 && !voice && ticks.length === 0) return { ok: false, error: 'empty' };
  return { ok: true, input: { projectId, clientRef, kind, postedAt, reason: null, note: null, trades: readTrades(o.trades), photos, voice, crew, ticks } };
}

/** The IST day a post is for. */
export const postDay = (postedAt: Date): string => istDay(postedAt);

/**
 * What kind of row a post becomes: the day's first UPDATE/NOBODY, or a
 * CORRECTION of it when the day already has one.
 */
export function logKind(requested: 'UPDATE' | 'NOBODY', original: { id: string } | null): { kind: 'UPDATE' | 'NOBODY' | 'CORRECTION'; correctsId: string | null } {
  return original ? { kind: 'CORRECTION', correctsId: original.id } : { kind: requested, correctsId: null };
}

/** A crew member's first name only: all of them the customer ever sees. */
export const crewFirstName = (name: string): string => name.trim().split(/\s+/)[0] ?? '';
