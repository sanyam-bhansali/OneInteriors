'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MultiSelect, SelectMenu, btnGhost } from '../../clients/ax-ui';

/**
 * Money due filters (owner, 5 Dec 2026: "filter it according to stage, due
 * etc"): search, the stage to ask for next, and how much is paid. Each change
 * goes into the address, so the view survives a reload and can be shared.
 */
export function MoneyDueFilters({
  query,
  q,
  stages,
  stageOptions,
  state,
  stateOptions,
}: {
  query: string;
  q: string;
  stages: string[];
  stageOptions: { value: string; n: number }[];
  state: string;
  stateOptions: { value: string; label: string }[];
}) {
  const router = useRouter();
  const [text, setText] = useState(q);
  const go = (edit: (p: URLSearchParams) => void) => {
    const p = new URLSearchParams(query);
    edit(p);
    const s = p.toString();
    router.push(`/studio/payments/due${s ? `?${s}` : ''}`);
  };
  const filtered = q !== '' || stages.length > 0 || state !== '';
  return (
    <div className="hstack" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }} data-testid="money-due-filters">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go((p) => (text.trim() ? p.set('q', text.trim()) : p.delete('q')));
        }}
      >
        <input type="search" aria-label="Search client or site" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search client or site…" className="fld sm" style={{ width: 220 }} />
      </form>
      <MultiSelect
        label="Stage"
        allLabel="Every stage"
        values={stages}
        options={stageOptions.map((s) => ({ value: s.value, label: `${s.value} (${s.n})` }))}
        onChange={(v) =>
          go((p) => {
            p.delete('stage');
            for (const s of v) p.append('stage', s);
          })
        }
      />
      <SelectMenu
        value={state}
        active={state !== ''}
        options={[{ value: '', label: 'Due: everyone' }, ...stateOptions]}
        onChange={(v) => go((p) => (v ? p.set('due', v) : p.delete('due')))}
      />
      {filtered ? (
        <button
          type="button"
          className={btnGhost}
          onClick={() => {
            setText('');
            go((p) => {
              p.delete('q');
              p.delete('stage');
              p.delete('due');
            });
          }}
        >
          Clear filters
        </button>
      ) : null}
    </div>
  );
}
