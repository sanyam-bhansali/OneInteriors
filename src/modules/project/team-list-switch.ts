/**
 * Moving a running project onto the execution team's step list (owner,
 * 18 Dec 2026: "New and running projects"). Pure; scripts/switch-team-steps.ts
 * writes the result. Tested in tests/team-list-switch.test.ts.
 *
 * - An old step that has a place in the new list is **renamed in place**: it
 *   keeps its id, tick, photo, planned day and late reason, and takes the new
 *   name, group, order, weight and star (the stage may change: the designer's
 *   POP inspection is now civil's last step). Its planned day is kept unless
 *   it is still open: see the last point.
 * - A new step with no old one is **added**, planned on the day of the next
 *   step after it in its stage (else the one before, else the stage's end).
 *   When work after it is already ticked, or its stage is done, it is marked
 *   done as a backfill (no photo, "done before the new list"), so no
 *   project's progress goes backwards.
 * - An old template step with no place in the new list is **removed** when it
 *   was never ticked, and kept **out of scope** when it was (the tick and its
 *   photo stay in the history).
 * - A step the studio added itself is **kept** as it is, after the list.
 * - The open steps of each stage take the stage's open planned days again,
 *   earliest first in the new order and inside the stage's window, so no
 *   step is planned before the one above it or outside its stage. Ticked
 *   steps keep their days.
 *
 * A project already on the new list is left alone, so running it twice
 * changes nothing.
 */

import { STEP_TEMPLATE, type TemplateStep } from './step-template';
import type { PlanKind } from '@/modules/portal/tracker';

type ExecKind = Exclude<PlanKind, 'DESIGN'>;
const EXEC: readonly ExecKind[] = ['CIVIL', 'CARPENTRY', 'FINISH', 'HANDOVER'];

/** The older list's steps (11 Oct – 17 Dec 2026), by name, and where each one goes in the team's list (null: no place). */
export const OLD_TO_NEW: Readonly<Record<string, string | null>> = {
  'pop, civil, fabrication and electrical work started': 'Vendor alignment and validation',
  'pop framing': 'POP framing',
  'pop wiring': 'POP wiring',
  'pop sheets': 'POP sheet completion',
  'pop lights': 'POP lights installation',
  'pvc pop work': 'PVC POP work',
  'fabrication work': 'Fabrication work',
  'civil work': 'Civil and plumbing work',
  'site inspection of pop and civil work by the designer': 'Quality inspection of POP and civil work',
  'material at site: moulding, safety-door jali, ply': 'Material delivery and floor masking',
  'site discussion and carpentry started': 'Site discussion and carpentry started',
  'materials delivered from the factory': 'Carcass material delivery from factory',
  'hardware stage 1 ordered (tandems, channels, folding mechanisms)': 'Hardware stage 1 material delivery (tandems, channels, folding mechanism)',
  'cnc work and pu material ordered': 'CNC material delivery',
  'carcass complete with hardware': 'Carcass completed with hardware',
  'shutters measured and ordered': 'Shutter measurement in factory',
  'hardware stage 2 ordered (hinges, handles, push magnets, hydraulics)': 'Hardware stage 2 order (hinges, handles and knobs, push magnets, bed hydraulics, locks)',
  'handles, knobs and locks ordered': null,
  'site inspection at carcass stage by the designer': 'Site inspection at carcass stage by the designer or project manager',
  'name plate ordered': 'Name plate and temple acrylic order',
  'temple acrylic and small items ordered': null,
  'manual carpentry work started': null,
  'manual carpentry work complete': 'Manual carpentry completed',
  'painting putty started': 'Painting putty started',
  'shutters delivered': 'Shutters delivery from factory',
  'hardware stage 2 delivered': 'Hardware stage 2 delivery (hinges, handles and knobs, push magnets, bed hydraulics, locks)',
  'profile door, mirror, headboard and wallpaper ordered': 'Profile door order',
  'handles and locks installed': 'Handles and knobs installation',
  'site inspection at shutter stage by the designer': 'Design inspection and snag listing by the designer or project manager',
  'safety door installed': 'Safety door installation',
  'carpentry complete and site cleaned': 'Carpentry cleaning before painting',
  'project closure': 'Final payment closure',
  'profile door and mirror installed': null,
  'painting started': 'Final painting started',
  'painting complete': 'Final painting completed',
  'cleaning started': 'Cleaning started',
  'cleaning complete': 'Cleaning completed',
  'name plate installed': 'Name plate, wallpapers and headboards installation',
  'headboard and wallpaper installed': null,
  'snags listed': 'Quality inspection and snag listing',
  'snag list closed': 'Snags closed',
  'site inspection by the designer': null,
  'final inspection with the client': 'Final inspection with the client by the designer or project manager',
  'final snags closed': 'Final snags closed',
  'provisional handover': 'Provisional handover',
};

/** A step only the team's list has: a project with one is on the new list already. */
const NEW_ONLY = 'final handover with warranty certificate';

export interface SwitchItem {
  id: string;
  label: string;
  room: string;
  sortOrder: number;
  inScope: boolean;
  plannedOn: string | null;
  doneAt: Date | null;
}
export interface SwitchStage {
  id: string;
  kind: PlanKind;
  plannedStart: string;
  plannedEnd: string;
  actualEnd: Date | null;
  items: readonly SwitchItem[];
}

export interface SwitchPlan {
  /** Old steps renamed in place (and the studio's own, re-ordered after the list). */
  /** weightBp -1: keep the step's own weight and star. plannedOn undefined: keep its day. */
  updates: { id: string; stageId: string; room: string; label: string; sortOrder: number; weightBp: number; customerMilestone: boolean; inScope: boolean; plannedOn?: string | null }[];
  creates: { stageId: string; room: string; label: string; sortOrder: number; weightBp: number; customerMilestone: boolean; plannedOn: string | null; doneAt: Date | null }[];
  deletes: string[];
  /** Ticked old steps with no place: kept, out of scope. */
  keptOut: string[];
  /** Steps the studio added itself, kept. */
  own: string[];
}

const key = (l: string) => l.trim().toLowerCase();

/** The switch for one project's stages, or null when it is on the team's list already (or has no execution stages). */
export function switchToTeamList(stages: readonly SwitchStage[]): SwitchPlan | null {
  const exec = stages.filter((s) => s.kind !== 'DESIGN');
  if (exec.length === 0) return null;
  const all = exec.flatMap((s) => s.items.map((i) => ({ ...i, stage: s })));
  if (all.some((i) => key(i.label) === NEW_ONLY)) return null;
  const stageOf = new Map(exec.map((s) => [s.kind as ExecKind, s]));
  const rows = STEP_TEMPLATE.filter((t): t is TemplateStep & { kind: ExecKind } => t.kind !== 'DESIGN' && stageOf.has(t.kind as ExecKind));

  // Each new step's old one (the first by plan order, if two old steps point at it).
  const ordered = [...all].sort((a, b) => EXEC.indexOf(a.stage.kind as ExecKind) - EXEC.indexOf(b.stage.kind as ExecKind) || a.sortOrder - b.sortOrder);
  const matched = new Map<string, (typeof all)[number]>();
  const used = new Set<string>();
  for (const it of ordered) {
    const to = OLD_TO_NEW[key(it.label)];
    if (to && !matched.has(to)) {
      matched.set(to, it);
      used.add(it.id);
    }
  }
  const out: SwitchPlan = { updates: [], creates: [], deletes: [], keptOut: [], own: [] };
  // The earliest tick of anything after each row (plan order), for backfilling a new step.
  const tickAfter: (Date | null)[] = rows.map(() => null);
  let earliest: Date | null = null;
  for (let r = rows.length - 1; r >= 0; r--) {
    tickAfter[r] = earliest;
    const m = matched.get(rows[r]!.label);
    if (m?.doneAt && (!earliest || m.doneAt < earliest)) earliest = m.doneAt;
  }
  const order = new Map<ExecKind, number>();
  rows.forEach((row, r) => {
    const stage = stageOf.get(row.kind)!;
    const n = order.get(row.kind) ?? 0;
    order.set(row.kind, n + 1);
    const m = matched.get(row.label);
    if (m) {
      out.updates.push({ id: m.id, stageId: stage.id, room: row.group, label: row.label, sortOrder: n, weightBp: row.weightBp, customerMilestone: row.milestone, inScope: m.inScope });
      return;
    }
    // Its day: the next matched step of its stage, else the one before, else the stage's end.
    const same = rows.map((x, i) => ({ x, i })).filter(({ x }) => x.kind === row.kind);
    const next = same.find(({ x, i }) => i > r && matched.get(x.label)?.plannedOn);
    const prev = [...same].reverse().find(({ x, i }) => i < r && matched.get(x.label)?.plannedOn);
    const plannedOn = (next && matched.get(next.x.label)!.plannedOn) || (prev && matched.get(prev.x.label)!.plannedOn) || stage.plannedEnd;
    const doneAt = stage.actualEnd ?? tickAfter[r] ?? null;
    out.creates.push({ stageId: stage.id, room: row.group, label: row.label, sortOrder: n, weightBp: row.weightBp, customerMilestone: row.milestone, plannedOn, doneAt });
  });
  for (const it of all) {
    if (used.has(it.id)) continue;
    if (key(it.label) in OLD_TO_NEW) {
      if (it.doneAt) out.keptOut.push(it.id);
      else out.deletes.push(it.id);
      continue;
    }
    // The studio's own step: kept, after the list in its stage.
    const n = order.get(it.stage.kind as ExecKind) ?? 0;
    order.set(it.stage.kind as ExecKind, n + 1);
    out.own.push(it.id);
    out.updates.push({ id: it.id, stageId: it.stage.id, room: it.room, label: it.label, sortOrder: n, weightBp: -1, customerMilestone: false, inScope: it.inScope });
  }
  // The open template steps of each stage, re-dated in the new order (see the header).
  const byId = new Map(all.map((i) => [i.id, i]));
  for (const stage of exec) {
    const open = [
      ...out.updates.filter((u) => u.stageId === stage.id && u.weightBp >= 0 && !byId.get(u.id)!.doneAt).map((u) => ({ n: u.sortOrder, day: byId.get(u.id)!.plannedOn, set: (d: string) => d !== byId.get(u.id)!.plannedOn && (u.plannedOn = d) })),
      ...out.creates.filter((c) => c.stageId === stage.id && !c.doneAt).map((c) => ({ n: c.sortOrder, day: c.plannedOn, set: (d: string) => (c.plannedOn = d) })),
    ].sort((a, b) => a.n - b.n);
    const clamp = (d: string | null) => (!d || d > stage.plannedEnd ? stage.plannedEnd : d < stage.plannedStart ? stage.plannedStart : d);
    const days = open.map((o) => clamp(o.day)).sort();
    open.forEach((o, i) => o.set(days[i]!));
  }
  // Kept-out steps go last.
  for (const id of out.keptOut) {
    const it = all.find((x) => x.id === id)!;
    const n = order.get(it.stage.kind as ExecKind) ?? 0;
    order.set(it.stage.kind as ExecKind, n + 1);
    out.updates.push({ id, stageId: it.stage.id, room: it.room, label: it.label, sortOrder: n, weightBp: -1, customerMilestone: false, inScope: false });
  }
  return out;
}
