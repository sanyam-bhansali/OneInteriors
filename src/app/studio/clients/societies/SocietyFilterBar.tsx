'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FILTERS_COOKIE, NO_SOCIETY_FILTERS, filtersCookieValue, societyFiltersQuery, type SocietyFilters } from '@/modules/studio-practice/society-filters';
import { MultiSelect } from '../ax-ui';

type Opt = { value: string; label: string };

function keep(memberId: string, query: string) {
  const value = filtersCookieValue(memberId, query);
  document.cookie = `${FILTERS_COOKIE}=${value ?? ''}; path=/studio; SameSite=Lax${value ? '' : '; Max-Age=0'}`;
}

/**
 * The Societies filters (owner, 17 Dec 2026): several choices in each, shown
 * as soon as they are ticked, and kept when a society is opened
 * (society-filters.ts).
 */
export function SocietyFilterBar({
  meId,
  filters,
  priorities,
  heats,
  owners,
  localities,
}: {
  meId: string;
  filters: SocietyFilters;
  priorities: Opt[];
  heats: Opt[];
  /** Null: this person only sees their own societies. */
  owners: Opt[] | null;
  localities: Opt[];
}) {
  const router = useRouter();
  const [f, setF] = useState(filters);
  const [pending, start] = useTransition();
  const shown = societyFiltersQuery(filters);

  /* The list changed under the bar (Back, a link): follow it, and remember it. */
  useEffect(() => {
    setF(filters);
    keep(meId, shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` is `filters`, as text
  }, [meId, shown]);

  const show = (next: SocietyFilters) => {
    setF(next);
    const query = societyFiltersQuery(next);
    /* Before the request: an empty address opens with what the cookie says. */
    keep(meId, query);
    start(() => router.replace(`/studio/clients/societies${query ? `?${query}` : ''}`, { scroll: false }));
  };

  return (
    <form
      className="soc-filters"
      aria-label="Filter societies"
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault();
        show(f);
      }}
    >
      <input type="search" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search society or locality" aria-label="Search" />
      <button type="submit" className="btn sec sm">
        Search
      </button>
      <MultiSelect label="Priority" allLabel="Any priority" values={f.priority} options={priorities} onChange={(v) => show({ ...f, priority: v as SocietyFilters['priority'] })} />
      <MultiSelect label="Response" allLabel="Any response" values={f.heat} options={heats} onChange={(v) => show({ ...f, heat: v as SocietyFilters['heat'] })} />
      {owners ? <MultiSelect label="Owner" allLabel="Anyone" values={f.owner} options={owners} onChange={(v) => show({ ...f, owner: v })} /> : null}
      {localities.length > 1 ? <MultiSelect label="Locality" allLabel="Every locality" values={f.locality} options={localities} onChange={(v) => show({ ...f, locality: v })} /> : null}
      <select value={f.status} onChange={(e) => show({ ...f, status: e.target.value as SocietyFilters['status'] })} aria-label="Done or not">
        <option value="">Still being worked</option>
        <option value="done">Done</option>
        <option value="all">All, done included</option>
      </select>
      {shown ? (
        <button type="button" className="linkbtn" onClick={() => show(NO_SOCIETY_FILTERS)}>
          Clear
        </button>
      ) : null}
      {pending ? <span className="muted soc-small" role="status">Loading…</span> : null}
    </form>
  );
}
