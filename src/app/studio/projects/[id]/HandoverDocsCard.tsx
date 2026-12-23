import Link from 'next/link';
import { projectDocuments } from '@/modules/studio-design/documents-store';
import { inHandoverPack, nameWord } from '@/modules/studio-design/documents';
import { DownloadAll } from './documents/handover/DownloadAll';

/**
 * Handover documents at the end of the Plan tab (owner, 23 Dec 2026: "in execution project tab at the end I need a
 * section of handover documents where they can see all the documents that are marked final only"). The same finals as
 * the handover pack page (documents/handover): only the version the designer marked final of each document, nothing
 * waiting or superseded. Whoever may read the project's documents sees it; others get nothing.
 */

const TAG: Record<string, string> = { approved: 'Approved', waiting: 'Waiting for approval', changes: 'Changes asked', shared: 'Shared', draft: 'Draft (team only)' };

export async function HandoverDocsCard({ projectId }: { projectId: string }) {
  const view = await projectDocuments(projectId).catch(() => null);
  if (!view) return null;
  const finals = view.finals.filter((f) => f.marked && inHandoverPack(f.type));
  const zipName = `Handover_${nameWord(view.client, 'Client')}_${new Date().toISOString().slice(0, 10)}.zip`;
  return (
    <section aria-label="Handover documents" className="card flush" data-testid="handover-docs">
      <div className="chead">
        <div className="flex flex-col gap-[3px]">
          <h2>Handover documents</h2>
          <span className="muted sm">Only the version of each document the designer marked final.</span>
        </div>
        <div className="hstack">
          {finals.some((f) => f.url) ? <DownloadAll files={finals.map((f) => ({ url: f.url, fileName: f.fileName }))} zipName={zipName} /> : null}
          <Link href={`/studio/projects/${projectId}/documents/handover`} className="btn ghost">
            Full handover pack
          </Link>
        </div>
      </div>
      {view.finalQuote ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--s-rule-soft)] px-4 py-2 text-[13.5px]" data-testid="handover-final-quote">
          <span className="font-semibold">Final quotation {view.finalQuote.number}</span>
          <span className={`chip ${view.finalQuote.kind === 'Design final' ? 'good' : 'warn'}`}>{view.finalQuote.kind === 'Design final' ? 'Design final' : 'Sales final · no design final saved yet'}</span>
          <span className="min-w-0 flex-1" />
          <Link href={view.finalQuote.href} className="acc-t" target="_blank">
            Open PDF
          </Link>
        </div>
      ) : null}
      {finals.length === 0 ? (
        <p className="muted m-0 px-4 py-3 text-[14px]">No document is marked final yet. The designer marks the final of each in the project&rsquo;s documents.</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {finals.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--s-rule-soft)] px-4 py-2 text-[13.5px]">
              <span className="font-semibold">
                {f.typeLabel}
                {f.room ? `, ${f.room}` : ''}
              </span>
              <span className="mono">v{f.versionLabel}</span>
              <span className={`chip ${f.state === 'approved' ? 'good' : f.state === 'waiting' ? 'warn' : f.state === 'changes' ? 'bad' : ''}`}>{TAG[f.state]}</span>
              <span className="min-w-0 flex-1 truncate text-right mono text-[12px] muted" title={f.fileName}>
                {f.fileName}
              </span>
              {f.url ? (
                <a href={f.url} className="acc-t">
                  Download
                </a>
              ) : (
                <span className="muted sm">File not found</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {view.handoverMissing.length ? (
        <p className="m-0 border-t border-[var(--s-rule-soft)] px-4 py-2 text-[13px] text-[var(--warn)]">Still to be marked final for handover: {view.handoverMissing.join(', ')}.</p>
      ) : null}
    </section>
  );
}
