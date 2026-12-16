/**
 * Puts two fixes from Next.js 16 into the version we run (16 Dec 2026). Both
 * bugs froze a page until it was reloaded: what was clicked or saved never
 * showed, and nor did anything after it.
 *
 * 1. The wake-up (React, as Next.js ships it). Opening a page, React waits for
 *    pieces of it to arrive. One that arrived while React was in the middle of
 *    drawing was noted nowhere, so React waited for ever. On a project page 12
 *    of 14 quick tab clicks stopped it. `pingSuspendedRoot` in
 *    ReactFiberWorkLoop.js keeps the note now.
 * 2. The queue (app-router-instance). A save clicked while a page was opening,
 *    with another request still running, was hung on an entry already dropped
 *    and was never sent. Seen on Add a lead.
 *
 * 15.5 up to 15.5.31 has neither. Runs on every install, does nothing when a
 * fix is already there, and never fails an install: tests/next-patch.test.ts
 * fails instead when a new Next.js needs this looked at. Delete both files on
 * Next.js 16.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(repo, 'node_modules', 'next', 'dist');
const REACT_DOM = 'compiled/react-dom/cjs';

const PATCHES = [
  ...['react-dom-client.production.js', 'react-dom-profiling.profiling.js'].map((name) => ({
    file: `${REACT_DOM}/${name}`,
    old: /\? 0 === \(executionContext & 2\) && prepareFreshStack\(root, 0\)(\s*):/,
    fixed: /\? 0 === \(executionContext & 2\)\s*\? prepareFreshStack\(root, 0\)\s*: \(workInProgressRootPingedLanes \|= pingedLanes\)/,
    put: '? 0 === (executionContext & 2) ? prepareFreshStack(root, 0) : (workInProgressRootPingedLanes |= pingedLanes)$1:',
  })),
  ...['react-dom-client.development.js', 'react-dom-profiling.development.js'].map((name) => ({
    file: `${REACT_DOM}/${name}`,
    old: /\? \(executionContext & RenderContext\) === NoContext &&\s*prepareFreshStack\(root, 0\)(\s*):/,
    fixed: /\? \(executionContext & RenderContext\) === NoContext\s*\? prepareFreshStack\(root, 0\)\s*: \(workInProgressRootPingedLanes \|= pingedLanes\)/,
    put: '? (executionContext & RenderContext) === NoContext ? prepareFreshStack(root, 0) : (workInProgressRootPingedLanes |= pingedLanes)$1:',
  })),
  ...['client', 'esm/client'].map((dir) => ({
    file: `${dir}/components/app-router-instance.js`,
    old: /^([ \t]*)(newAction\.next = actionQueue\.pending\.next;)[ \t]*(\r?\n)/m,
    fixed: /actionQueue\.last === actionQueue\.pending/,
    put: '$1$2$3$1if (actionQueue.last === actionQueue.pending) actionQueue.last = newAction;$3',
  })),
];

let changed = false;
for (const { file, old, fixed, put } of PATCHES) {
  const path = join(root, file);
  if (!existsSync(path)) {
    console.warn(`[patch-next] ${file} is not there; nothing changed.`);
    continue;
  }
  const code = readFileSync(path, 'utf8');
  if (fixed.test(code)) continue;
  if (!old.test(code)) {
    console.warn(`[patch-next] ${file} has changed; nothing changed. Check the fix by hand.`);
    continue;
  }
  writeFileSync(path, code.replace(old, put));
  changed = true;
  console.log(`[patch-next] ${file} fixed.`);
}

/* The build cache takes a package as unchanged while its version is (webpack's
   managedPaths), so a cache from before the fix, Vercel's included, would build
   the old code again. */
if (changed) rmSync(join(repo, '.next', 'cache', 'webpack'), { recursive: true, force: true });
