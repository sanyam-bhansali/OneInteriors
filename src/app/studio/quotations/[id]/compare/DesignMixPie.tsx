import { formatINR } from '@/lib/money';
import type { DesignMix } from '@/modules/studio-quote/final-doc';

/**
 * The design final's make-up against the sales final (owner, 12 Dec 2026: "a
 * pie chart for decor, additional element, sales final etc that gives me the
 * percentage increase of decor compared to sales final"). For the studio, not
 * the client: shown on screen, left out of the printed Final PDF (`no-print`).
 * Colours: the dataviz reference categorical slots 1, 2, 7, validated (light).
 */
const SLICES = [
  { key: 'carried', label: 'From the sales final', colour: '#257de0' },
  { key: 'additional', label: 'Additional elements', colour: '#f47230' },
  { key: 'decor', label: 'Decor', colour: '#6a4ce2' },
] as const;

const R = 80;
const C = 90;

function arc(from: number, to: number): string {
  const p = (t: number) => [C + R * Math.sin(2 * Math.PI * t), C - R * Math.cos(2 * Math.PI * t)] as const;
  const [x1, y1] = p(from);
  const [x2, y2] = p(to);
  return `M ${C} ${C} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${R} ${R} 0 ${to - from > 0.5 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

const pctText = (p: number | null) => (p === null ? '—' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`);

export function DesignMixPie({ mix }: { mix: DesignMix }) {
  const value = { carried: mix.carriedPaise, additional: mix.additionalPaise, decor: mix.decorPaise };
  const total = mix.designFinalPaise;
  if (total <= 0) return null;
  let at = 0;
  const parts = SLICES.map((s) => {
    const share = value[s.key] / total;
    const part = { ...s, paise: value[s.key], share, from: at, to: at + share };
    at += share;
    return part;
  });
  const shown = parts.filter((p) => p.paise > 0);
  const ofDesign = (p: number) => `${Math.round(p * 1000) / 10}%`;
  return (
    <section className="qd-sheet no-print qd-mix" aria-label="Design final make-up" data-testid="design-mix">
      <h2 className="qd-mix-h">Design final vs sales final</h2>
      <div className="qd-mix-body">
        <svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label={`Design final ${formatINR(total)}: ${shown.map((p) => `${p.label} ${ofDesign(p.share)}`).join(', ')}`}>
          {shown.length === 1 ? (
            <circle cx={C} cy={C} r={R} fill={shown[0]!.colour}>
              <title>{`${shown[0]!.label}: ${formatINR(shown[0]!.paise)} (100%)`}</title>
            </circle>
          ) : (
            shown.map((p) => (
              <path key={p.key} d={arc(p.from, p.to)} fill={p.colour} stroke="#ffffff" strokeWidth={2} strokeLinejoin="round">
                <title>{`${p.label}: ${formatINR(p.paise)} (${ofDesign(p.share)} of the design final)`}</title>
              </path>
            ))
          )}
        </svg>
        <table className="qd-mix-t">
          <thead>
            <tr>
              <th />
              <th className="r">Amount</th>
              <th className="r">Of design final</th>
              <th className="r">Vs sales final</th>
            </tr>
          </thead>
          <tbody>
            {parts.map((p) => (
              <tr key={p.key}>
                <td>
                  <i className="qd-mix-key" style={{ background: p.colour }} aria-hidden />
                  {p.label}
                </td>
                <td className="r">{formatINR(p.paise)}</td>
                <td className="r">{ofDesign(p.share)}</td>
                <td className="r">{p.key === 'decor' ? pctText(mix.decorPct) : p.key === 'additional' ? pctText(mix.additionalPct) : ''}</td>
              </tr>
            ))}
            <tr className="qd-mix-sum">
              <td>Sales final</td>
              <td className="r">{formatINR(mix.salesFinalPaise)}</td>
              <td />
              <td />
            </tr>
            {mix.removedPaise > 0 ? (
              <tr>
                <td>Removed from the sales final</td>
                <td className="r">−{formatINR(mix.removedPaise)}</td>
                <td />
                <td className="r">{pctText(mix.salesFinalPaise > 0 ? -Math.round((mix.removedPaise / mix.salesFinalPaise) * 1000) / 10 : null)}</td>
              </tr>
            ) : null}
            <tr className="qd-mix-sum">
              <td>Design final</td>
              <td className="r">{formatINR(total)}</td>
              <td className="r">100%</td>
              <td className="r">{pctText(mix.increasePct)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="qd-mix-note">
        <b>Decor {pctText(mix.decorPct)}</b> of the sales final. Decor is every line tagged Decor in the design final; additional elements are the other new lines. Figures after the modular discount. Not printed on the client&rsquo;s PDF.
      </p>
    </section>
  );
}
