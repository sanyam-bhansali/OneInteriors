import { formatINR } from '@/lib/money';
import type { DesignMix } from '@/modules/studio-quote/final-doc';

/**
 * The design final's make-up against the sales final (owner, 12 Dec 2026: "a
 * pie chart for decor, additional element, sales final etc that gives me the
 * percentage increase of decor compared to sales final"; same day, "the chart
 * should be here in the empty space": beside the totals, drawn like the room
 * donut). For the studio: on screen only, left out of the printed Final PDF.
 * Colours: the dataviz reference categorical slots 1, 2, 7, validated (light).
 */
const SLICES = [
  { key: 'carried', label: 'From the sales final', colour: '#257de0' },
  { key: 'additional', label: 'Additional elements', colour: '#f47230' },
  { key: 'decor', label: 'Decor', colour: '#6a4ce2' },
] as const;

const pctText = (p: number | null) => (p === null ? '—' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`);
const r = (paise: number) => formatINR(paise);

export function DesignMixPie({ mix }: { mix: DesignMix }) {
  const value = { carried: mix.carriedPaise, additional: mix.additionalPaise, decor: mix.decorPaise };
  const vsSales = { carried: null, additional: mix.additionalPct, decor: mix.decorPct } as const;
  const total = mix.designFinalPaise;
  if (total <= 0) return null;
  const items = SLICES.map((s) => ({ ...s, paise: value[s.key] }));
  const cx = 70;
  const cy = 70;
  const rad = 52;
  const sw = 22;
  const C = 2 * Math.PI * rad;
  /* A 2px surface gap between segments (dataviz marks spec), only where there is more than one. */
  const drawn = items.filter((s) => s.paise > 0);
  const gap = drawn.length > 1 ? 2 : 0;
  let acc = 0;
  return (
    <div className="qd-mix no-print" data-testid="design-mix" aria-label="Design final vs sales final">
      <div className="qd-mix-h">Design final vs sales final</div>
      <div className="qd-donut">
        <svg viewBox="0 0 140 140" width="140" height="140" role="img" aria-label={`Decor ${pctText(mix.decorPct)} of the sales final; ${drawn.map((s) => `${s.label} ${Math.round((s.paise / total) * 100)}%`).join(', ')}`}>
          <circle cx={cx} cy={cy} r={rad} fill="none" stroke="#efe7e0" strokeWidth={sw} />
          {drawn.map((s) => {
            const len = (s.paise / total) * C;
            const seg = (
              <circle
                key={s.key}
                cx={cx}
                cy={cy}
                r={rad}
                fill="none"
                stroke={s.colour}
                strokeWidth={sw}
                strokeDasharray={`${Math.max(0, len - gap)} ${C - Math.max(0, len - gap)}`}
                strokeDashoffset={-acc}
                transform={`rotate(-90 ${cx} ${cy})`}
              >
                <title>{`${s.label}: ${r(s.paise)} (${Math.round((s.paise / total) * 1000) / 10}% of the design final)`}</title>
              </circle>
            );
            acc += len;
            return seg;
          })}
          <text x={cx} y={cy - 2} textAnchor="middle" className="qd-donut-k">
            DECOR
          </text>
          <text x={cx} y={cy + 10} textAnchor="middle" className="qd-donut-v">
            {pctText(mix.decorPct)}
          </text>
        </svg>
        <table className="qd-legend">
          <tbody>
            {items.map((s) => (
              <tr key={s.key}>
                <td>
                  <span className="qd-swatch" style={{ background: s.colour }} />
                </td>
                <td className="qd-lname">{s.label}</td>
                <td className="r qd-lval">{r(s.paise)}</td>
                <td className="r qd-pct">{vsSales[s.key] === null ? `${Math.round((s.paise / total) * 100)}%` : pctText(vsSales[s.key])}</td>
              </tr>
            ))}
            <tr className="qd-mix-sum">
              <td />
              <td className="qd-lname">Sales final</td>
              <td className="r qd-lval">{r(mix.salesFinalPaise)}</td>
              <td />
            </tr>
            {mix.removedPaise > 0 ? (
              <tr>
                <td />
                <td className="qd-lname">Removed</td>
                <td className="r qd-lval">−{r(mix.removedPaise)}</td>
                <td />
              </tr>
            ) : null}
            <tr className="qd-mix-sum">
              <td />
              <td className="qd-lname">Design final</td>
              <td className="r qd-lval">{r(total)}</td>
              <td className="r qd-pct">{pctText(mix.increasePct)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="qd-mix-note">+% is against the sales final. Decor: lines tagged Decor. After the modular discount. Not printed.</p>
    </div>
  );
}
