/**
 * Pre-execution (the execution meeting, 17 Dec 2026). Pure; tested in
 * tests/pre-execution.test.ts.
 */

/**
 * Did this very write move the project into pre-execution? The phase move
 * stamps `phaseAt` with the write's own `now` (project/lifecycle.ts), so a
 * later tick on a project already in pre-execution does not alert again.
 */
export function enteredPreExecution(p: { phase: string; phaseAt: Date | null }, now: Date): boolean {
  return p.phase === 'PRE_EXECUTION' && p.phaseAt !== null && p.phaseAt.getTime() === now.getTime();
}

/**
 * The day site work is planned to start: the first stage after design (the
 * execution start counts from the site stages, never from the day the project
 * entered pre-execution). Null until execution is planned.
 */
export function siteStartOf(stages: readonly { kind: string; plannedStart: string }[]): string | null {
  return stages.find((s) => s.kind !== 'DESIGN')?.plannedStart ?? null;
}
