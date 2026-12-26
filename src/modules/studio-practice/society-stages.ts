/**
 * Where a society's leads stand, stage by stage (owner, 25 Dec 2026: "kitni
 * booking ho gayi hai is particular society se"; hover shows the stages as a
 * small graph, and the same graph sits on the society's page).
 *
 * Pure: the counts come from one groupBy, the stages from the studio's
 * pipeline. The Response column counts only calls logged in this app in the
 * last 60 days, so a society whose leads were worked in the old CRM (52
 * Effective Leads, 168 Junk) looked dead there. The stages tell the truth.
 */

export type StageKindName = 'OPEN' | 'WON' | 'DONE' | 'LOST';

export interface PipelineStage {
  id: string;
  name: string;
  kind: StageKindName;
  colour: string;
  sortOrder: number;
  /** The first column (New): nobody has worked the lead yet. */
  isIntake?: boolean;
}

export interface StageCount {
  name: string;
  kind: StageKindName;
  colour: string;
  n: number;
}

export interface StageMix {
  /** Pipeline order, only stages holding leads. */
  stages: StageCount[];
  total: number;
  /** In a won or done stage (Converted and after): the society's bookings. */
  booked: number;
  open: number;
  lost: number;
  /** Good: from Effective Lead to Converted, Future Requirement, and anything won after (owner, 26 Dec 2026). */
  good: number;
  /** Worked: everything past New. */
  reached: number;
}

export const EMPTY_MIX: StageMix = { stages: [], total: 0, booked: 0, open: 0, lost: 0, good: 0, reached: 0 };

/**
 * The stages that count as good: from the stage named Effective Lead through
 * the first won stage (Converted), Future Requirement, and every won or done stage. A pipeline
 * with no Effective Lead stage counts only won and done.
 */
export function goodStageIds(pipeline: readonly PipelineStage[]): Set<string> {
  const sorted = [...pipeline].sort((a, b) => a.sortOrder - b.sortOrder);
  const from = sorted.find((s) => /effective/i.test(s.name));
  const won = sorted.find((s) => s.kind === 'WON');
  const out = new Set<string>();
  for (const s of sorted) {
    if (s.kind === 'WON' || s.kind === 'DONE') out.add(s.id);
    /* Future Requirement counts too (owner, 26 Dec 2026: "also count future in good"). */
    else if (s.kind === 'OPEN' && /future/i.test(s.name)) out.add(s.id);
    else if (from && s.kind === 'OPEN' && s.sortOrder >= from.sortOrder && (!won || s.sortOrder <= won.sortOrder)) out.add(s.id);
  }
  return out;
}

/** One society's mix from its stage counts. A stage the pipeline no longer has is left out. */
export function stageMix(counts: ReadonlyMap<string, number>, pipeline: readonly PipelineStage[]): StageMix {
  const stages: StageCount[] = [];
  const goodIds = goodStageIds(pipeline);
  let booked = 0;
  let open = 0;
  let lost = 0;
  let good = 0;
  let fresh = 0;
  for (const s of [...pipeline].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const n = counts.get(s.id) ?? 0;
    if (n <= 0) continue;
    stages.push({ name: s.name, kind: s.kind, colour: s.colour, n });
    if (goodIds.has(s.id)) good += n;
    if (s.isIntake) fresh += n;
    if (s.kind === 'WON' || s.kind === 'DONE') booked += n;
    else if (s.kind === 'LOST') lost += n;
    else open += n;
  }
  const total = booked + open + lost;
  return { stages, total, booked, open, lost, good, reached: total - fresh };
}

/** Every society's mix from groupBy rows of (societyId, stageId, n). */
export function stageMixes(
  rows: readonly { societyId: string | null; stageId: string; n: number }[],
  pipeline: readonly PipelineStage[],
): Map<string, StageMix> {
  const counts = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!r.societyId) continue;
    const m = counts.get(r.societyId) ?? new Map<string, number>();
    m.set(r.stageId, (m.get(r.stageId) ?? 0) + r.n);
    counts.set(r.societyId, m);
  }
  const out = new Map<string, StageMix>();
  for (const [id, m] of counts) out.set(id, stageMix(m, pipeline));
  return out;
}
