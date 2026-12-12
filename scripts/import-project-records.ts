/**
 * Onboard every past project from the owner's project master sheet (owner,
 * 2 Dec 2026: "onboard every project we have done till now … so we can track
 * how much money we have made, lost and is pending"). Plan, approved with
 * answers: https://claude.ai/artifact/Q5zrzjA1C7dTDz1YfHTFyi
 *
 *     npx tsx --conditions=react-server scripts/import-project-records.ts --studio <slug> --master master.csv --tracker tracker-projects.csv --delays tracker-delays.csv --report out.csv
 *     … the same with --apply to write; --only "Project 01,Project 05" for a pilot; --overrides calls.json for the owner's own stage calls
 *
 * Each row becomes a value-only project ("Add an existing project" with a
 * final value, `bringInAs`, `records: true`): a lead with no mobile, a one-line
 * "Final project value" quotation, the project at its stage, and the
 * collected total as payments received before joining. Nothing is sent.
 *
 * The owner's rules (2 Dec 2026):
 * - Design Phase rows are left out (already in Studio properly), and so is
 *   any row whose client already has a project in Studio: nothing on those
 *   is touched.
 * - Where the tracker sheet's Projects tab disagrees on the stage, the
 *   tracker wins; the owner's own corrections of 1 Dec win over both.
 * - Project Value (GST included) is the agreed total; Completed projects get
 *   the studio's warranty from their snags-closed date; a cancelled project
 *   with no value keeps its token as its value.
 *
 * The dry run (default) writes nothing and prints a report CSV for the owner.
 * The database is DATABASE_URL from the environment; the host is printed,
 * never the credentials. Each row is its own transaction; running it again
 * skips what is already in.
 */

import { readFileSync, writeFileSync } from 'node:fs';

function arg(name: string): string | undefined {
  const argv = process.argv.slice(2);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[i + 1] : undefined;
}

// ── CSV and values ──────────────────────────────────────────────

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  row.push(cell);
  rows.push(row);
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

/** "₹1,365,044" → 136504400 paise; "(₹718)" → -71800; "–" or "" → 0. */
export function rupeesToPaise(v: string): number {
  const s = v.trim();
  if (!s || s === '–' || s === '-') return 0;
  const neg = /^\(.*\)$/.test(s);
  const n = Number(s.replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) * (neg ? -1 : 1) : 0;
}

const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
/** "05 Mar 2025" → "2025-03-05"; anything else → null. */
export function sheetDay(v: string): string | null {
  const m = v.trim().match(/^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/);
  if (!m) return null;
  const mm = MONTHS[m[2]!.toLowerCase()];
  return mm ? `${m[3]}-${mm}-${m[1]!.padStart(2, '0')}` : null;
}

// ── Names ───────────────────────────────────────────────────────

const STOP = new Set(['mr', 'mrs', 'ms', 'miss', 'sir', 'mam', 'shri', 'smt', 'dr', 'test', 'opportunity', 's']);
export const nameWords = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/'s\b/g, '')
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1 && !STOP.has(w));

/** Two words are the same name when equal or one letter apart (a spelling slip: "Kumar" / "Kumaar"). */
function close(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length]![b.length]! <= 1;
}

/** The same client: every word of the shorter name is in the longer one (one letter apart allowed), with at least a first and a last name, or one name when that is all either has. */
export function sameClient(a: string, b: string): boolean {
  const x = nameWords(a);
  const y = nameWords(b);
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length === 1 && long.length > 1) return false;
  return short.every((w) => long.some((v) => close(w, v)));
}

// ── Stages ──────────────────────────────────────────────────────

type Phase = 'EXECUTION' | 'SNAGS' | 'WARRANTY' | 'NOT_SUCCESSFUL' | 'CANCELLED';
const MASTER_STAGE: Record<string, Phase | 'SKIP_DESIGN'> = {
  'Design Phase': 'SKIP_DESIGN',
  'Execution Phase': 'EXECUTION',
  'Snag Phase': 'SNAGS',
  'Completed Successfully': 'WARRANTY',
  'Completed Non-Successfully': 'NOT_SUCCESSFUL',
  'Project Cancelled': 'CANCELLED',
};
const TRACKER_STAGE: Record<string, Phase> = {
  'Execution Stage-1': 'EXECUTION',
  'Execution Stage-2': 'EXECUTION',
  'Handover Preparation': 'SNAGS',
  Closed: 'WARRANTY',
};
/**
 * The owner's own stage calls (1 Dec 2026), over both sheets: a local JSON
 * file passed as --overrides, `[{ "name": "…", "phase": "SNAGS", "why": "…" }]`.
 * Kept out of the repository: it names clients.
 */
type OwnerCall = { name: string; phase: Phase; why: string };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function main() {
  const slug = arg('studio');
  const master = arg('master');
  const trackerFile = arg('tracker');
  const delaysFile = arg('delays');
  const overridesFile = arg('overrides');
  const reportFile = arg('report');
  const apply = process.argv.includes('--apply');
  if (!slug || !master || !reportFile) {
    console.error('Usage: … --studio <slug> --master master.csv [--tracker projects.csv] [--delays delays.csv] --report out.csv [--apply]');
    process.exit(1);
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');
  console.log(`▶ database: ${url.replace(/^postgres(ql)?:\/\/[^@]*@/, '').split(/[/?]/)[0]}${apply ? '' : '   (DRY RUN: nothing is written)'}`);
  if (!/[?&]pool_timeout=/.test(url)) process.env.DATABASE_URL = `${url}${url.includes('?') ? '&' : '?'}pool_timeout=60&connect_timeout=30`;

  const { prisma } = await import('../src/lib/prisma');
  const { memberById } = await import('../src/modules/studio/access');
  const { can } = await import('../src/modules/studio/roles');
  const { bringInAs, planPreviewAs } = await import('../src/modules/studio-bring-in/bring-in');
  const { splitCollected } = await import('../src/modules/studio-bring-in/rules');
  const { istDay } = await import('../src/modules/project/working-days');
  const today = istDay(new Date());

  // The sheets.
  const m = parseCsv(readFileSync(master, 'utf8').replace(/^﻿/, ''));
  const H = m[0]!;
  const col = (name: string) => {
    const i = H.indexOf(name);
    if (i < 0) throw new Error(`The master sheet has no "${name}" column.`);
    return i;
  };
  const C = { id: col('Project ID'), name: col('Client / Project'), config: col('Configuration'), booking: col('Booking Date'), value: col('Project Value'), collected: col('Collected'), stage: col('Current Stage'), designClosed: col('Design Closed'), execStart: col('Execution Started'), execEnd: col('Execution End'), snagsClosed: col('Snags Closed') };
  const tracker = trackerFile ? parseCsv(readFileSync(trackerFile, 'utf8')).slice(1).map((r) => ({ name: r[0]!.trim(), stage: (r[5] ?? '').trim() })).filter((r) => r.name) : [];
  const OWNER_SAYS: OwnerCall[] = overridesFile ? (JSON.parse(readFileSync(overridesFile, 'utf8')) as OwnerCall[]) : [];
  const delays = delaysFile ? parseCsv(readFileSync(delaysFile, 'utf8')).slice(1).map((r) => ({ name: r[0]!.trim(), step: (r[1] ?? '').trim(), status: (r[6] ?? '').trim() })) : [];

  // The studio, who acts, and who already has a project.
  const studio = await prisma.studio.findUnique({ where: { slug }, select: { id: true, tradeName: true, softwarePlan: true } });
  if (!studio) throw new Error(`No studio "${slug}".`);
  const ownerRow = await prisma.studioMember.findFirst({ where: { studioId: studio.id, isOwner: true, status: 'ACTIVE', director: false }, orderBy: { createdAt: 'asc' }, select: { id: true, user: { select: { name: true } } } });
  const owner = ownerRow ? await memberById(ownerRow.id) : null;
  if (!owner || !ownerRow) throw new Error('No active owner to act as.');
  if (!can(owner, 'project.bringIn')) throw new Error(`The owner may not bring projects in (plan ${studio.softwarePlan}).`);
  const by = { id: ownerRow.id, name: ownerRow.user.name?.trim() || 'Studio owner' };
  console.log(`${studio.tradeName} (${slug}) · acting as ${by.name}`);

  const projects = await prisma.homeProject.findMany({
    where: { cancelledAt: null, introduction: { studioId: studio.id } },
    select: { id: true, broughtInFrom: true, signedQuoteId: true, introduction: { select: { brief: { select: { contactName: true, user: { select: { name: true } } } } } } },
  });
  const quoteNames = new Map(
    (await prisma.studioQuote.findMany({ where: { id: { in: projects.map((p) => p.signedQuoteId).filter((x): x is string => !!x) } }, select: { id: true, number: true, clientName: true, client: { select: { name: true } } } })).map((q) => [q.id, q]),
  );
  const existing = projects.map((p) => {
    const q = p.signedQuoteId ? quoteNames.get(p.signedQuoteId) : undefined;
    return { id: p.id, from: p.broughtInFrom, number: q?.number ?? '', names: [p.introduction.brief.contactName, p.introduction.brief.user?.name, q?.clientName, q?.client?.name].filter((x): x is string => !!x && !/\(test\)/i.test(x)) };
  });

  type Row = {
    ref: string;
    client: string;
    masterStage: string;
    trackerStage: string;
    goesAs: string;
    valuePaise: number;
    collectedPaise: number;
    bookedOn: string | null;
    handoverOn: string | null;
    lastStep: string | null;
    action: 'bring' | 'skip';
    why: string;
    flags: string[];
    result?: string;
  };
  const out: Row[] = [];

  for (const r of m.slice(1)) {
    const ref = r[C.id]!.trim();
    const client = r[C.name]!.trim().replace(/\s+/g, ' ');
    if (!ref || !client) continue;
    const masterStage = r[C.stage]!.trim();
    const flags: string[] = [];
    let valuePaise = rupeesToPaise(r[C.value]!);
    const collectedPaise = Math.max(0, rupeesToPaise(r[C.collected]!));
    const bookedOn = sheetDay(r[C.booking]!);
    if (!bookedOn) flags.push('no booking date');
    /* The tracker only changes a stage on a full-name match: a lone first name on either side is only reported. */
    const trAny = tracker.find((t) => sameClient(t.name, client));
    const tr = trAny && nameWords(trAny.name).length >= 2 && nameWords(client).length >= 2 ? trAny : undefined;
    if (trAny && !tr && TRACKER_STAGE[trAny.stage]) flags.push(`tracker has "${trAny.name}" in "${trAny.stage}": first name only, stage not changed`);
    const base: Omit<Row, 'action' | 'why' | 'goesAs'> = { ref, client, masterStage, trackerStage: trAny?.stage ?? '', valuePaise, collectedPaise, bookedOn, handoverOn: null, lastStep: null, flags };

    const mapped = MASTER_STAGE[masterStage];
    if (!mapped) {
      out.push({ ...base, goesAs: '', action: 'skip', why: `stage "${masterStage}" is not in the mapping` });
      continue;
    }
    if (mapped === 'SKIP_DESIGN') {
      out.push({ ...base, goesAs: '', action: 'skip', why: 'Design Phase: already in Studio (owner, 2 Dec)' });
      continue;
    }
    const here = existing.find((e) => e.from === `records:${ref}` || e.names.some((n) => sameClient(n, client)));
    if (here) {
      out.push({ ...base, goesAs: '', action: 'skip', why: here.from === `records:${ref}` ? 'already imported' : `already a project in Studio (${here.number || 'no quote'}: ${here.names[0] ?? ''}), not touched` });
      continue;
    }

    let phase: Phase = mapped;
    const owner1 = OWNER_SAYS.find((o) => sameClient(o.name, client));
    if (owner1) {
      if (owner1.phase !== phase) flags.push(`stage set by owner: ${owner1.why}`);
      phase = owner1.phase;
    } else if (tr && TRACKER_STAGE[tr.stage] && TRACKER_STAGE[tr.stage] !== phase) {
      flags.push(`tracker says "${tr.stage}" (tracker wins)`);
      phase = TRACKER_STAGE[tr.stage]!;
    }

    /*
     * Execution needs more than a value (owner, 3 Dec 2026): the quotation, its
     * payment stages, what is done and what remains, from Renuka. Held back until then.
     */
    if (phase === 'EXECUTION') {
      out.push({ ...base, goesAs: phase, action: 'skip', why: "Execution: waiting for the quotation, payment stages and progress (Renuka)" });
      continue;
    }

    if (valuePaise <= 0) {
      if (phase === 'CANCELLED' && collectedPaise > 0) {
        valuePaise = collectedPaise;
        flags.push('no value: the token collected is the value');
      } else {
        out.push({ ...base, goesAs: phase, action: 'skip', why: 'no project value' });
        continue;
      }
    }
    if (collectedPaise > valuePaise) flags.push(`collected ₹${((collectedPaise - valuePaise) / 100).toLocaleString('en-IN')} above the value (left out)`);

    // The handover (or end) day: the sheet's dates, never after today.
    const d = (i: number) => sheetDay(r[i]!);
    const dates = [d(C.booking), d(C.designClosed), d(C.execStart), d(C.execEnd), d(C.snagsClosed)].filter((x): x is string => !!x);
    let handoverOn: string | null =
      phase === 'SNAGS' ? d(C.execEnd) ?? d(C.execStart) ?? bookedOn
      : phase === 'WARRANTY' ? d(C.snagsClosed) ?? d(C.execEnd) ?? d(C.execStart) ?? bookedOn
      : phase === 'NOT_SUCCESSFUL' ? (dates.sort().at(-1) ?? bookedOn)
      : phase === 'CANCELLED' ? bookedOn
      : null;
    if (handoverOn && handoverOn > today) {
      flags.push(`date ${handoverOn} is after today: today used`);
      handoverOn = today;
    }
    if (!handoverOn) flags.push('no date for the handover: today used');
    /* The sheet's own checks: execution ends after it starts, snags close after execution ends. */
    const es = d(C.execStart), ee = d(C.execEnd), sc = d(C.snagsClosed);
    if (es && ee && ee < es) flags.push('execution ends before it starts in the sheet');
    if (ee && sc && sc < ee) flags.push('snags closed before execution ended in the sheet');

    // Execution (held back above until its data comes): the last done step, from the tracker's delay tab.
    let lastLabel: string | null = null;
    if ((phase as Phase) === 'EXECUTION') {
      const mine = delays.filter((x) => sameClient(x.name, client) && /done|complete|closed/i.test(x.status));
      lastLabel = mine.at(-1)?.step ?? null;
    }
    out.push({ ...base, valuePaise, goesAs: phase, handoverOn, lastStep: lastLabel, action: 'bring', why: owner1 ? 'owner' : tr ? 'tracker matched' : '' });
  }

  // Run (or preview) each.
  const only = arg('only')?.split(',').map((s) => s.trim()).filter(Boolean);
  if (only?.length) for (const x of out) if (x.action === 'bring' && !only.includes(x.ref)) Object.assign(x, { action: 'skip', why: 'not in --only' });
  for (const row of out.filter((x) => x.action === 'bring')) {
    process.stdout.write(`  … ${row.ref} ${row.client}\r`);
    const quote = { kind: 'value' as const, valuePaise: row.valuePaise, ref: row.ref, quoteDate: row.bookedOn ?? undefined };
    const pv = await planPreviewAs(owner, { quote });
    if (!pv.ok) {
      row.result = `refused: ${pv.error}`;
      continue;
    }
    let lastStep: string | null = null;
    if (row.goesAs === 'EXECUTION' && row.lastStep) {
      const want = norm(row.lastStep);
      const hit = pv.preview.choices.EXECUTION.find((c) => norm(c.label) === want);
      if (hit) lastStep = hit.key;
      else row.flags.push(`last step "${row.lastStep}" is not one of ours: no execution step ticked`);
    }
    const receivedOn = row.handoverOn ?? row.bookedOn ?? today;
    const split = splitCollected(pv.preview.stages, row.collectedPaise, receivedOn > today ? today : receivedOn, 'Collected per the project records');
    if (!apply) {
      row.result = `ok: ${pv.preview.stages.length} stages, ${split.payments.length} payment rows`;
      continue;
    }
    const r = await bringInAs(
      owner,
      by,
      {
        lead: { name: row.client, phone: '', config: null },
        quote,
        confirmedTotalPaise: pv.preview.totalPaise,
        phase: row.goesAs,
        lastStep,
        handoverOn: row.goesAs === 'EXECUTION' ? undefined : (row.handoverOn ?? today),
        payments: split.payments,
        team: {},
        inviteNow: false,
        records: true,
      },
      new Date(),
      { maxWait: 60_000, timeout: 120_000 },
    );
    row.result = r.ok ? `brought in: ${r.projectId}` : `refused: ${r.error}`;
  }
  process.stdout.write('\n');

  // The report.
  const rupees = (p: number) => Math.round(p / 100);
  const lines = [
    ['Ref', 'Client', 'Master stage', 'Tracker stage', 'Action', 'Goes in as', 'Value (₹)', 'Collected (₹)', 'Pending (₹)', 'Booked', 'Handover / end', 'Last step done', 'Why', 'Flags', apply ? 'Result' : 'Check'],
    ...out.map((x) => [x.ref, x.client, x.masterStage, x.trackerStage, x.action, x.goesAs, rupees(x.valuePaise), rupees(x.collectedPaise), rupees(Math.max(0, x.valuePaise - x.collectedPaise)), x.bookedOn ?? '', x.handoverOn ?? '', x.lastStep ?? '', x.why, x.flags.join('; '), x.result ?? '']),
  ];
  writeFileSync(reportFile, '﻿' + lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n'));
  const bring = out.filter((x) => x.action === 'bring');
  const sum = (k: 'valuePaise' | 'collectedPaise') => bring.reduce((n, x) => n + x[k], 0);
  const byPhase = bring.reduce<Record<string, number>>((a, x) => ((a[x.goesAs] = (a[x.goesAs] ?? 0) + 1), a), {});
  console.log(`rows ${out.length} · bring in ${bring.length} ${JSON.stringify(byPhase)} · skip ${out.length - bring.length}`);
  console.log(`value ₹${rupees(sum('valuePaise')).toLocaleString('en-IN')} · collected ₹${rupees(sum('collectedPaise')).toLocaleString('en-IN')}`);
  console.log(`refused ${bring.filter((x) => x.result?.startsWith('refused')).length} · report ${reportFile}`);
  await prisma.$disconnect();
}

if (process.argv[1]?.includes('import-project-records')) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
