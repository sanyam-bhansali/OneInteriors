import { colourOf } from '@/modules/studio-practice/vocabulary';
import type { StageMix } from '@/modules/studio-practice/society-stages';

export const n = (v: number) => v.toLocaleString('en-IN');

/** The stages as one bar, widest first in pipeline order. */
export function Bar({ mix, big }: { mix: StageMix; big?: boolean }) {
  return (
    <span className={`soc-bar${big ? ' big' : ''}`} aria-hidden="true">
      {mix.stages.map((s) => (
        <i key={s.name} style={{ flexGrow: s.n, background: colourOf(s.colour).dot }} />
      ))}
    </span>
  );
}

/** Each stage with its count, as a list (the hover, and the society page). */
export function StageList({ mix }: { mix: StageMix }) {
  return (
    <ul className="soc-stages">
      {mix.stages.map((s) => (
        <li key={s.name} className={s.kind === 'LOST' ? 'lost' : s.kind === 'OPEN' ? '' : 'won'}>
          <i style={{ background: colourOf(s.colour).dot }} />
          <span>{s.name}</span>
          <b className="mono">{n(s.n)}</b>
        </li>
      ))}
    </ul>
  );
}

/** The society page's card: bookings, the bar, every stage. */
export function StageMixCard({ mix }: { mix: StageMix }) {
  return (
    <section className="card" data-testid="society-stages">
      <div className="hstack" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h2 className="soc-h2">Leads by stage</h2>
        <span className="muted soc-small">
          <b className="soc-booked-n">{n(mix.booked)}</b> booked · {n(mix.open)} open · {n(mix.lost)} lost or junk
        </span>
      </div>
      {mix.total === 0 ? (
        <p className="muted soc-small">No leads yet.</p>
      ) : (
        <>
          <Bar mix={mix} big />
          <StageList mix={mix} />
        </>
      )}
    </section>
  );
}
