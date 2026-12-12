'use client';

import { useState, useTransition } from 'react';
import type { SiteTeamView } from '@/modules/project/site-team';
import { setSiteTeamAction } from './site-team-actions';

/**
 * Site supervisors on this project (owner, 6 Dec 2026: "Project manager
 * assigns projects to site supervisors"). The PM ticks who is on it; each
 * then sees the project in site mode on their phone.
 */
export function SiteTeamCard({ view }: { view: SiteTeamView }) {
  const [picked, setPicked] = useState<string[]>(view.people.filter((p) => p.onIt).map((p) => p.id));
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const saved = view.people.filter((p) => p.onIt).map((p) => p.id);
  const dirty = picked.length !== saved.length || picked.some((id) => !saved.includes(id));
  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));

  return (
    <section className="sidecard" aria-label="Site supervisors" data-testid="site-team">
      <h2 className="t m-0">Site supervisors</h2>
      {view.people.length === 0 ? (
        <p className="m-0 text-[13.5px] text-[var(--muted)]">
          {view.canAssign ? 'No site supervisors on your team yet. Add them in Settings, Team.' : 'No site supervisor on this project yet. Its project manager adds them.'}
        </p>
      ) : view.canAssign ? (
        <>
          <p className="m-0 text-[13px] text-[var(--muted)]">Tick who works on this site. They see it in site mode on their phone.</p>
          <div className="flex flex-col gap-1.5">
            {view.people.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-[14px]">
                <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} disabled={pending} />
                <span>
                  {p.name}
                  {p.phone4 ? <span className="text-[var(--muted)]"> · …{p.phone4}</span> : null}
                  {p.invited ? <span className="text-[var(--muted)]"> · not signed in yet</span> : null}
                </span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn pri sm"
              disabled={pending || !dirty}
              onClick={() =>
                start(async () => {
                  const r = await setSiteTeamAction(view.projectId, picked);
                  setNote(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
                })
              }
            >
              {pending ? 'Saving…' : 'Save'}
            </button>
            {note ? (
              <span role="status" className="text-[13px]" style={{ color: note.ok ? 'var(--good)' : 'var(--bad)' }}>
                {note.text}
              </span>
            ) : null}
          </div>
        </>
      ) : (
        <ul className="m-0 flex flex-col gap-1 pl-4 text-[14px]">
          {view.people.map((p) => (
            <li key={p.id}>{p.name}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
