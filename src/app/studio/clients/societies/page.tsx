import type { Metadata } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import '../clients.css';
import './societies.css';
import { listSocieties, mySocietyAccess, societyLocalities, societyPeople } from '@/modules/studio-practice/societies';
import { HEAT_LABEL, PRIORITY_LABEL, monthLabel, type Priority } from '@/modules/studio-practice/society-rules';
import { FILTERS_COOKIE, HEAT_VALUES, PRIORITY_VALUES, openingFilters, societyFiltersQuery } from '@/modules/studio-practice/society-filters';
import { SocietyFilterBar } from './SocietyFilterBar';
import { AddSociety } from './SocietyForms';
import { HeatChip, PriorityChip } from './Chips';

export const metadata: Metadata = {
  title: 'Societies',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Societies (owner, 11 Nov 2026; Max plan): every society the studio works,
 * P1 first. Priority comes from the nearest wing's possession; Hot, Warm or
 * Cold from the last 60 days of calls (studio-practice/society-rules.ts).
 */
export default async function SocietiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await mySocietyAccess();
  if (!access) {
    return (
      <main className="content cl-page">
        <div className="empty">
          <b>Societies are part of the Max plan.</b>
        </div>
      </main>
    );
  }
  const sp = await searchParams;
  const address = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) address.append(k, x);
  /* A plain link to the list opens it as this person left it (owner, 17 Dec 2026). */
  const filters = openingFilters(address, access.scope.member.id, (await cookies()).get(FILTERS_COOKIE)?.value);
  const [rows, people, localities] = await Promise.all([listSocieties(access, filters), societyPeople(access), societyLocalities(access)]);
  const counts = { P1: 0, P2: 0, P3: 0 } as Record<Priority, number>;
  for (const r of rows) counts[r.priority]++;
  const filtered = societyFiltersQuery(filters) !== '';

  return (
    <main className="content cl-page soc-page">
      <div className="phead">
        <div>
          <h1>
            Societies <span className="mono n">{rows.length.toLocaleString('en-IN')}</span>
          </h1>
          <p className="muted">
            {counts.P1} P1 · {counts.P2} P2 · {counts.P3} P3. Possession sets the priority; the last 60 days of calls set Hot, Warm or Cold.
          </p>
        </div>
        <div className="hstack" style={{ gap: 8 }}>
          {access.mayImport ? (
            <Link href="/studio/clients/societies/import" className="btn ghost">
              Import a sheet
            </Link>
          ) : null}
          {access.mayAdd ? <AddSociety /> : null}
        </div>
      </div>

      <SocietyFilterBar
        meId={access.scope.member.id}
        filters={filters}
        priorities={PRIORITY_VALUES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))}
        heats={HEAT_VALUES.map((h) => ({ value: h, label: h === 'NONE' ? 'Too early' : HEAT_LABEL[h] }))}
        owners={access.scope.seesAll || access.scope.reach === 'team' ? [{ value: 'none', label: 'Nobody yet' }, ...people.map((p) => ({ value: p.id, label: p.name }))] : null}
        localities={localities.map((l) => ({ value: l, label: l }))}
      />

      <section className="card flush" style={{ overflow: 'hidden' }}>
        <div className="tscroll">
          <table className="tbl cl-tbl soc-tbl">
            <thead>
              <tr>
                <th>Priority</th>
                <th>Society</th>
                <th>Possession</th>
                <th>Response</th>
                <th>Owner</th>
                <th className="num">Leads</th>
                <th className="soc-notecol">Latest note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.done ? <span className="chip xs">Done</span> : <PriorityChip p={r.priority} byHand={r.priorityByHand} />}
                  </td>
                  <td>
                    <Link href={`/studio/clients/societies/${r.id}`} className="soc-name">
                      {r.name}
                    </Link>
                    <div className="sub">{[r.locality, `${r.wings} wing${r.wings === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td>{r.possessionOn ? monthLabel(r.possessionOn) : <span className="chip xs warn">Date missing</span>}</td>
                  <td>
                    <HeatChip h={r.heat} byHand={r.heatByHand} />
                    {r.calls.reached ? <div className="sub">{r.calls.good}/{r.calls.reached} good</div> : null}
                  </td>
                  <td>{r.assignedTo ?? <span className="muted">Nobody</span>}</td>
                  <td className="num mono">{r.leads.toLocaleString('en-IN')}</td>
                  <td className="soc-notecol">
                    {r.lastNote ? <span className="soc-clip" title={r.lastNote.body}>{r.lastNote.body}</span> : <span className="muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 ? (
          <p className="muted" style={{ margin: 0, padding: '32px 16px', textAlign: 'center' }}>
            {filtered ? 'No society matches these filters.' : 'No societies yet. Add one, or import a society sheet.'}
          </p>
        ) : null}
      </section>
    </main>
  );
}
