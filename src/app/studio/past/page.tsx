import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { formatINR } from '@/lib/money';
import { pastProjects } from '@/modules/studio-past/store';
import { KIND_LABEL } from '@/modules/studio-past/rules';
import { PAST_HOME } from '@/modules/studio/surfaces';
import { requireDoor } from '../door';
import { PastUploads } from './PastControls';
import '../office-ui.css';

export const metadata: Metadata = { title: 'Projects', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Past projects (owner, 19 Dec 2026): the studio's old projects from the
 * accounts sheet, each payment with its own tax invoice. For the owner and
 * accounts; an accounts member marked "Past projects only" sees this and
 * nothing else (studio/surfaces.ts `mayOpen`).
 */
export default async function PastProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireDoor(PAST_HOME);
  const list = await pastProjects();
  if (!list) notFound();
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q.trim().toLowerCase() : '';
  const shown = q ? list.projects.filter((p) => p.clientName.toLowerCase().includes(q) || (p.quoteNumber ?? '').toLowerCase().includes(q)) : list.projects;
  const all = list.projects;
  const payments = all.flatMap((p) => p.payments);
  const received = all.reduce((a, p) => a + p.receivedPaise, 0);
  const dated = payments.filter((p) => p.paidOn).length;
  const numbered = payments.filter((p) => p.invoiceNumber).length;
  const manufacturing = all.filter((p) => p.kind === 'MANUFACTURING').length;
  const needQuote = all.filter((p) => p.problem).length;

  return (
    <main className="content ox-page">
      <div className="phead">
        <div>
          <h1>Projects</h1>
          <p className="muted" style={{ maxWidth: '72ch' }}>
            The studio&rsquo;s projects from the accounts sheet. Each payment gets its own tax invoice: 18% GST is inside the amount received, so the taxable value is the amount ÷ 1.18.
          </p>
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 24 }} data-testid="past-totals">
        <Fact label="Clients" value={String(all.length)} />
        <Fact label="Received" value={formatINR(received)} />
        <Fact label="Design Only / Manufacturing" value={`${all.length - manufacturing} / ${manufacturing}`} />
        <Fact label="Payments" value={String(payments.length)} />
        <Fact label="Days typed" value={`${dated} of ${payments.length}`} />
        <Fact label="Invoices numbered" value={String(numbered)} />
        {needQuote ? <Fact label="Need a quotation" value={String(needQuote)} /> : null}
      </div>

      {list.write ? <PastUploads /> : null}

      {all.length === 0 ? (
        <div className="empty">
          <b>No projects here yet</b>
          <span className="muted sm">Upload the payments sheet to bring them in.</span>
        </div>
      ) : (
        <>
          <form className="hstack" action={PAST_HOME}>
            <input name="q" defaultValue={q} className="fld" placeholder="Search a client or quotation" aria-label="Search projects" />
            <button className="btn ghost" type="submit">
              Search
            </button>
            {q ? (
              <Link href={PAST_HOME} className="sm acc-t">
                Clear
              </Link>
            ) : null}
          </form>
          <div className="card p-0 tscroll">
            <table className="tbl" aria-label="Projects" data-testid="past-list">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Kind</th>
                  <th className="text-right">Received</th>
                  <th>Quotation</th>
                  <th>Payments</th>
                  <th>Invoices</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => {
                  const days = p.payments.filter((x) => x.paidOn).length;
                  const inv = p.payments.filter((x) => x.invoiceNumber).length;
                  return (
                    <tr key={p.id}>
                      <td>
                        <Link href={`${PAST_HOME}/${p.id}`} className="acc-t font-semibold">
                          {p.clientName}
                        </Link>
                      </td>
                      <td className="sm">{KIND_LABEL[p.kind]}</td>
                      <td className="mono text-right">{formatINR(p.receivedPaise)}</td>
                      <td className="sm">{p.kind === 'MANUFACTURING' ? (p.quoteNumber ?? <span className="bad-t">Needed</span>) : '—'}</td>
                      <td className="sm">
                        {p.payments.length}
                        {days < p.payments.length ? <span className="muted"> · {p.payments.length - days} without a day</span> : null}
                      </td>
                      <td className="sm">{inv === p.payments.length ? 'All' : inv ? `${inv} of ${p.payments.length}` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <span className="muted sm">{label}</span>
      <b className="mono">{value}</b>
    </div>
  );
}
