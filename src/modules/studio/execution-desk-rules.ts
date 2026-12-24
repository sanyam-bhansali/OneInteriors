/**
 * The Execution desk's rules (owner, 24 Dec 2026: Chandraveer's home — the
 * projects in execution and the crews). Pure: execution-desk.ts reads the
 * rows and hands them here.
 */

import { addDays, workingDaysBetween, type StudioCalendar } from '@/modules/project/working-days';

export interface ExecOpenStep {
  id: string;
  label: string;
  stage: string;
  /** YYYY-MM-DD, or null when the plan has no day for it. */
  plannedOn: string | null;
}

export interface ExecProjectInput {
  id: string;
  client: string;
  flat: string;
  /** The stage under way; null once every stage is done. */
  stageNow: string | null;
  /** Execution done, 0–100 (in-scope execution steps by weight). */
  pct: number;
  /** The handover the plan shows now (or the day it was handed over). */
  handoverOn: string | null;
  /** The handover the plan was committed with; null before Commit plan. */
  committedHandover: string | null;
  committed: boolean;
  /** Our working days late (the client's days left out, as the Projects list). */
  lateDays: number;
  onHold: boolean;
  supervisor: string | null;
  /** Today's latest site update, IST "HH:MM"; null when none yet today. */
  postedToday: string | null;
  openSteps: ExecOpenStep[];
  openSnags: number;
}

export interface LateStepRow {
  projectId: string;
  client: string;
  stepId: string;
  step: string;
  stage: string;
  plannedOn: string;
  lateBy: number;
}

export type HandoverTone = 'good' | 'warn' | 'bad';

export interface HandoverRow {
  projectId: string;
  client: string;
  handoverOn: string;
  stage: string | null;
  stepsLeft: number;
  openSnags: number;
  tone: HandoverTone;
  note: string;
  /** The committed handover, when the plan has moved off it. */
  movedFrom: string | null;
}

export interface ExecTotals {
  inExecution: number;
  updatedToday: number;
  late: number;
  lateDaysTotal: number;
  handoversSoon: number;
  firstHandover: { client: string; on: string } | null;
  notCommitted: number;
}

/**
 * Open execution steps whose day has passed on a committed plan: the step is
 * late and nobody has moved it with a reason yet (a delay with a reason moves
 * its day on). Before commit the plan is still being set, so nothing counts.
 */
export function lateSteps(projects: readonly ExecProjectInput[], today: string, cal: StudioCalendar): LateStepRow[] {
  const out: LateStepRow[] = [];
  for (const p of projects) {
    if (!p.committed || p.onHold) continue;
    for (const s of p.openSteps) {
      if (!s.plannedOn || s.plannedOn >= today) continue;
      out.push({ projectId: p.id, client: p.client, stepId: s.id, step: s.label, stage: s.stage, plannedOn: s.plannedOn, lateBy: Math.max(1, workingDaysBetween(s.plannedOn, today, cal)) });
    }
  }
  return out.sort((a, b) => b.lateBy - a.lateBy || a.client.localeCompare(b.client));
}

/** Handovers from today to `days` ahead, the soonest first. */
export function handoversSoon(projects: readonly ExecProjectInput[], today: string, days = 30): HandoverRow[] {
  const until = addDays(today, days);
  return projects
    .filter((p) => p.handoverOn !== null && p.handoverOn >= today && p.handoverOn <= until)
    .map((p) => {
      const moved = p.committedHandover !== null && p.handoverOn !== p.committedHandover ? p.committedHandover : null;
      const tone: HandoverTone = p.onHold ? 'warn' : p.lateDays > 0 ? 'bad' : moved ? 'warn' : 'good';
      const note = p.onHold ? 'On hold' : p.lateDays > 0 ? `${p.lateDays} day${p.lateDays === 1 ? '' : 's'} late` : moved ? 'Moved' : 'On time';
      return {
        projectId: p.id,
        client: p.client,
        handoverOn: p.handoverOn!,
        stage: p.stageNow,
        stepsLeft: p.openSteps.length,
        openSnags: p.openSnags,
        tone,
        note,
        movedFrom: moved,
      };
    })
    .sort((a, b) => a.handoverOn.localeCompare(b.handoverOn));
}

export type ExecFilter = 'all' | 'late' | 'quiet';
export const asExecFilter = (v: unknown): ExecFilter => (v === 'late' || v === 'quiet' ? v : 'all');

/** The project table: late first (most days first), then the soonest handover. */
export function execRows(projects: readonly ExecProjectInput[], filter: ExecFilter): ExecProjectInput[] {
  const rows = projects.filter((p) => (filter === 'late' ? p.lateDays > 0 : filter === 'quiet' ? !p.onHold && p.postedToday === null : true));
  return [...rows].sort((a, b) => b.lateDays - a.lateDays || (a.handoverOn ?? '9999').localeCompare(b.handoverOn ?? '9999') || a.client.localeCompare(b.client));
}

export function execTotals(projects: readonly ExecProjectInput[], today: string): ExecTotals {
  const soon = handoversSoon(projects, today);
  const late = projects.filter((p) => p.lateDays > 0);
  return {
    inExecution: projects.length,
    updatedToday: projects.filter((p) => p.postedToday !== null).length,
    late: late.length,
    lateDaysTotal: late.reduce((n, p) => n + p.lateDays, 0),
    handoversSoon: soon.length,
    firstHandover: soon[0] ? { client: soon[0].client, on: soon[0].handoverOn } : null,
    notCommitted: projects.filter((p) => !p.committed).length,
  };
}
