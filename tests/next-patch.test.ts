import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Pages that stopped answering until they were reloaded (scripts/patch-next.mjs
 * says why). These fail when an install skipped the two fixes, or a new
 * Next.js moved the code.
 */
const dist = (file: string) => readFileSync(`node_modules/next/dist/${file}`, 'utf8');

describe('the fixes put into Next.js', () => {
  it.each(['production', 'development'])('React (%s) remembers a piece that arrives while it is drawing', (mode) => {
    const code = dist(`compiled/react-dom/cjs/react-dom-client.${mode}.js`);
    const ping = code.slice(code.indexOf('function pingSuspendedRoot('));
    expect(ping.slice(0, 2500).replace(/\s+/g, ' ')).toMatch(/\? prepareFreshStack\(root, 0\) : \(workInProgressRootPingedLanes \|= pingedLanes\)/);
  });

  it.each(['client', 'esm/client'])('%s: a save made while a page opens is sent', (dir) => {
    expect(dist(`${dir}/components/app-router-instance.js`)).toMatch(/actionQueue\.last === actionQueue\.pending/);
  });

  it('are put in on every install', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.postinstall).toContain('scripts/patch-next.mjs');
  });
});
