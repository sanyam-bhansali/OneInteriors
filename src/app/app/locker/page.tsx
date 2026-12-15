'use client';

/** Home locker (the owner's v1 screens): what the home is made of, and every paper about it, searchable. */

import { useState } from 'react';
import { Arrow, ExampleTag, Frame, SearchIcon, Tabs } from '@/components/app/ui';
import { useMyProject, type MyProject } from '@/components/app/useMyProject';
import { DOCUMENTS, EXAMPLE, MATERIALS } from '@/modules/app/example-project';
import { DOC_KINDS } from '@/modules/portal/documents';

function ExampleLocker() {
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const hit = (s: string) => !term || s.toLowerCase().includes(term);
  const materials = MATERIALS.filter((m) => hit(`${m.part} ${m.name} ${m.note}`));
  const documents = DOCUMENTS.filter((d) => hit(`${d.name} ${d.meta}`));

  return (
    <Frame>
      <ExampleTag />
      <header className="oa-page-head">
        <span className="oa-meta">{EXAMPLE.flat.split(',')[0]}, for as long as you live there</span>
        <h1>Home locker</h1>
      </header>
      <main className="oa-body">
        <label className="oa-search">
          <SearchIcon />
          <input placeholder="Search, for example hinge warranty" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>

        {materials.length > 0 ? (
          <>
            <div className="oa-section-head">
              <h2>What your home is made of</h2>
            </div>
            <div className="oa-mats">
              {materials.map((m) => (
                <div key={m.part} className="oa-mat">
                  <span className="oa-mat-swatch" style={{ background: m.swatch }} aria-hidden />
                  <span className="oa-meta" style={{ display: 'block', marginTop: 10, fontSize: 13 }}>
                    {m.part}
                  </span>
                  <b style={{ display: 'block', marginTop: 2, fontSize: 15, fontWeight: 600 }}>{m.name}</b>
                  <span style={{ font: '400 13px var(--mono)', color: 'var(--ink-2)' }}>{m.note}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}

        {documents.length > 0 ? (
          <>
            <div className="oa-section-head" style={{ marginTop: 8 }}>
              <h2>Documents</h2>
            </div>
            <div className="oa-docs">
              {documents.map((d) => (
                <div key={d.name} className="oa-doc">
                  <div className="oa-doc-lead">
                    <span className="oa-doc-badge" aria-hidden>
                      PDF
                    </span>
                    <div>
                      <b>{d.name}</b>
                      <span>{d.meta}</span>
                    </div>
                  </div>
                  <span style={{ color: 'var(--ink-2)' }}>
                    <Arrow />
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : null}

        {materials.length === 0 && documents.length === 0 ? <p className="oa-note">Nothing matches &ldquo;{q}&rdquo;.</p> : null}
      </main>
      <Tabs />
    </Frame>
  );
}

/** The real project's documents, filed by the studio or ops, opened through links that last minutes. */
function RealLocker({ project }: { project: MyProject }) {
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const docs = project.documents.filter((d) => !term || `${d.title} ${DOC_KINDS[d.kind]} ${d.meta}`.toLowerCase().includes(term));
  return (
    <Frame>
      <header className="oa-page-head">
        <span className="oa-meta">Your home, for as long as you live there</span>
        <h1>Home locker</h1>
      </header>
      <main className="oa-body">
        <label className="oa-search">
          <SearchIcon />
          <input placeholder="Search, for example warranty" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="oa-section-head">
          <h2>Documents</h2>
        </div>
        {project.documents.length === 0 ? (
          <p className="oa-sub" style={{ margin: 0 }}>
            Nothing filed yet. The agreement, drawings, receipts and warranties appear here as {project.studio} adds them.
          </p>
        ) : (
          <div className="oa-docs">
            {docs.map((d) => (
              <a key={d.id} className="oa-doc" href={d.url || undefined} target="_blank" rel="noreferrer" aria-disabled={!d.url}>
                <div className="oa-doc-lead">
                  <span className="oa-doc-badge" data-kind={d.kind} aria-hidden>
                    {badgeOf(d.kind, d.meta)}
                  </span>
                  <div>
                    <b>{d.title}</b>
                    <span>
                      {DOC_KINDS[d.kind]} · {d.meta}
                    </span>
                  </div>
                </div>
                <span style={{ color: 'var(--ink-2)' }}>
                  <Arrow />
                </span>
              </a>
            ))}
            {docs.length === 0 ? <p className="oa-note">Nothing matches &ldquo;{q}&rdquo;.</p> : null}
          </div>
        )}
      </main>
      <Tabs />
    </Frame>
  );
}

export default function AppLocker() {
  const mine = useMyProject();
  if (mine.state === 'loading') return <Frame>{null}</Frame>;
  return mine.state === 'real' ? <RealLocker project={mine.project} /> : <ExampleLocker />;
}

/** The file badge on a document card (13 Dec 2026): the file's type where the line names it, else what it is. */
function badgeOf(kind: string, meta: string): string {
  if (/^PDF\b/.test(meta)) return 'PDF';
  if (/^Photo\b/.test(meta)) return 'IMG';
  if (kind === 'QUOTATION') return '₹';
  if (kind === 'RECEIPT') return '₹';
  return 'DOC';
}
