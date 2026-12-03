import { appendFileSync } from 'node:fs';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/**
 * Turns test results into the owner's words (3 Dec 2026: "it should tell us
 * exactly which functionality broke"). Every scenario is named for what it
 * proves works, e.g. "Pool: search by society finds the lead", inside an area
 * ("Leads"). A failure prints
 *
 *   BROKEN  Leads › Pool: search by society finds the lead
 *           why: <first line of the error>
 *
 * and on GitHub the same list goes to the run's summary page, so the answer
 * to "what did the last change break" is the first thing on the page.
 */
interface Line { area: string; name: string; why: string; file: string }

const strip = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

export default class FunctionalityReporter implements Reporter {
  private broken: Line[] = [];
  private flaky: Line[] = [];
  /** Marked test.fail(true, why): a bug we know about. Still failing = expected; passing = fixed. */
  private known: Line[] = [];
  private fixed: Line[] = [];
  private passed = 0;
  private skipped = 0;

  onTestEnd(test: TestCase, result: TestResult) {
    const last = test.results.length - 1 === test.retries || result.status === 'passed' || result.status === 'skipped';
    if (!last) return;
    const titles = test.titlePath().filter(Boolean).slice(2); // [root, project, file, ...describe, test] → drop root+project
    const file = titles.shift() ?? '';
    const name = titles.pop() ?? test.title;
    const area = titles.join(' › ') || file;
    const why = strip(result.error?.message ?? '').split('\n').find((l) => l.trim())?.trim().slice(0, 220) ?? '';
    const outcome = test.outcome();
    const knownBug = test.annotations.find((a) => a.type === 'fail');
    if (knownBug && outcome === 'expected') { this.known.push({ area, name, why: knownBug.description ?? '', file: '' }); return; }
    if (knownBug && outcome === 'unexpected' && result.status === 'passed') { this.fixed.push({ area, name, why: '', file: `${test.location.file.replace(/^.*[\/]e2e[\/]/, 'e2e/')}:${test.location.line}` }); return; }
    if (outcome === 'expected') this.passed += 1;
    else if (outcome === 'skipped') this.skipped += 1;
    else if (outcome === 'flaky') this.flaky.push({ area, name, why: 'failed once, passed on retry', file });
    else this.broken.push({ area, name, why, file: `${test.location.file.replace(/^.*[\\/]e2e[\\/]/, 'e2e/')}:${test.location.line}` });
  }

  onEnd(result: FullResult) {
    const total = this.passed + this.broken.length + this.flaky.length + this.known.length + this.fixed.length;
    const out: string[] = [''];
    if (this.broken.length) {
      out.push(`✖ ${this.broken.length} of ${total} scenarios BROKEN — do not promote to production:`, '');
      for (const b of this.broken) out.push(`  BROKEN  ${b.area} › ${b.name}`, `          why: ${b.why}`, `          test: ${b.file}`);
    } else if (result.status === 'passed') {
      out.push(`✓ All ${total} scenarios work.`);
    } else {
      out.push(`✖ The scenario run did not finish (${result.status}).`);
    }
    if (this.flaky.length) {
      out.push('', `⚠ ${this.flaky.length} passed only on a retry (look at these):`);
      for (const f of this.flaky) out.push(`  FLAKY   ${f.area} › ${f.name}`);
    }
    if (this.known.length) {
      out.push('', `• ${this.known.length} known bug(s), still there (not blocking):`);
      for (const k of this.known) out.push(`  KNOWN   ${k.area} › ${k.name}`, `          bug: ${k.why}`);
    }
    if (this.fixed.length) {
      out.push('', `★ ${this.fixed.length} known bug(s) now FIXED — remove their test.fail line:`);
      for (const f of this.fixed) out.push(`  FIXED   ${f.area} › ${f.name}  (${f.file})`);
    }
    if (this.skipped) out.push('', `(${this.skipped} skipped)`);
    console.log(out.join('\n') + '\n');

    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (!summary) return;
    const md: string[] = ['## Pre-production scenarios', ''];
    if (this.broken.length) {
      md.push(`**${this.broken.length} of ${total} broken.** Do not promote to production until these work again.`, '', '| Area | What broke | Why | Test |', '|---|---|---|---|');
      for (const b of this.broken) md.push(`| ${b.area} | ${b.name} | ${b.why.replace(/\|/g, '\\|')} | \`${b.file}\` |`);
      md.push('', 'Screenshots and a step-by-step trace of each are in the **scenario-report** artifact below.');
    } else if (result.status === 'passed') {
      md.push(`All ${total} scenarios work.`);
    } else {
      md.push(`The run did not finish (${result.status}).`);
    }
    if (this.known.length) md.push('', `Known bugs, still there (not blocking): ${this.known.map((k) => `${k.area} › ${k.name} (${k.why})`).join('; ')}`);
    if (this.fixed.length) md.push('', `Known bugs now fixed (remove their test.fail line): ${this.fixed.map((f) => `${f.area} › ${f.name}`).join('; ')}`);
    if (this.flaky.length) md.push('', `Passed only on a retry: ${this.flaky.map((f) => `${f.area} › ${f.name}`).join('; ')}`);
    appendFileSync(summary, md.join('\n') + '\n');
  }

  printsToStdio() { return false; }
}
