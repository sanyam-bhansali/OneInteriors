'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatINR } from '@/lib/money';
import { DEFAULT_DISCOUNT_NAME, gstInsideSplit, type QuoteTotals } from '@/modules/studio-quote/pricing';

/** "₹3,813.48": rupees with paise, for the accounts split (formatINR rounds to the rupee). */
function inrPaise(paise: number): string {
  const sign = paise < 0 ? '− ' : '';
  return `${sign}₹${(Math.abs(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * For the accounts (owner, 12 Dec 2026): a tick that shows the total with
 * GST inside it — project value, GST 18%, round off, grand total. Builder
 * only: the customer's PDF, the stages and the project value do not change,
 * and the tick is not saved.
 */
function GstInside({ totalPaise, quoteId }: { totalPaise: number; quoteId: string | null }) {
  const [on, setOn] = useState(false);
  const s = gstInsideSplit(totalPaise);
  return (
    <div className="flex flex-col gap-2" data-testid="gst-inside">
      <label className="flex items-center gap-2 text-[14px] font-medium">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} className="htick" />
        GST inside the total (for accounts)
      </label>
      {on ? (
        <table className="htable htot">
          <tbody>
            <tr>
              <th scope="row">Total project value</th>
              <td className="mono">{inrPaise(s.valuePaise)}</td>
            </tr>
            <tr>
              <th scope="row">GST 18%</th>
              <td className="mono">{inrPaise(s.gstPaise)}</td>
            </tr>
            <tr>
              <th scope="row">Round off</th>
              <td className="mono">{inrPaise(s.roundOffPaise)}</td>
            </tr>
            <tr className="hband">
              <th scope="row">Grand total</th>
              <td className="mono">{inrPaise(totalPaise)}</td>
            </tr>
          </tbody>
        </table>
      ) : null}
      {on && quoteId ? (
        <a href={`/studio/quotations/${quoteId}/print?gst=inside`} target="_blank" rel="noopener" className="btn ghost sm self-start">
          PDF with GST inside
        </a>
      ) : null}
    </div>
  );
}

/**
 * Hauspire's totals table (`Totals.tsx`), on our figures (`computeTotals`,
 * paise): the two sums, the professional fee with its tick, the sub-total,
 * the modular discount with its % box, the named flat discount, the Total
 * Project Value band, GST with its tick and the grand total — then the
 * payment stages, which are this studio's own schedule and add up to the
 * total exactly.
 */
export function TotalsTable({
  totals,
  feeBps,
  feeOn,
  gstOn,
  discountPct,
  onSpotLabel,
  onFeeOn,
  onGstOn,
  onDiscountPct,
  ownSchedule,
  readOnly = false,
  stages = null,
  gstInside = false,
  quoteId = null,
}: {
  totals: QuoteTotals;
  /** The quotation's own fee (7%, or an older quotation's figure). */
  feeBps: number;
  feeOn: boolean;
  gstOn: boolean;
  /** As typed. */
  discountPct: string;
  onSpotLabel: string | null;
  onFeeOn?: (on: boolean) => void;
  onGstOn?: (on: boolean) => void;
  onDiscountPct?: (pct: string) => void;
  ownSchedule: boolean;
  readOnly?: boolean;
  /** A design quotation's stages on the Design Final rule, labels with their percent; else `totals.stages`. */
  stages?: { label: string; amountPaise: number }[] | null;
  /** Show the accounts "GST inside the total" tick (gst-inside.ts). */
  gstInside?: boolean;
  /** For the accounts copy's PDF link. */
  quoteId?: string | null;
}) {
  const feePct = feeBps > 0 ? feeBps / 100 : 7;
  return (
    <div className="htotals">
      <table className="htable htot">
        <tbody>
          <tr>
            <th scope="row">Sum-Total (MO-01) — Modular</th>
            <td className="mono">{formatINR(totals.modularPaise)}</td>
          </tr>
          <tr>
            <th scope="row">Sum-Total (NM-01) — Non-Modular</th>
            <td className="mono">{formatINR(totals.onsitePaise)}</td>
          </tr>
          <tr className={feeOn ? '' : 'off'}>
            <th scope="row">
              {onFeeOn ? (
                <input type="checkbox" checked={feeOn} disabled={readOnly} onChange={(e) => onFeeOn(e.target.checked)} aria-label="Include professional fees" className="htick" />
              ) : null}
              Professional fees ({feePct}%){feeOn ? '' : ' — removed'}
            </th>
            <td className="mono">{feeOn ? formatINR(totals.feePaise) : '—'}</td>
          </tr>
          <tr>
            <th scope="row">Sub-Total</th>
            <td className="mono">{formatINR(totals.subTotalPaise)}</td>
          </tr>
          <tr className="neg">
            <th scope="row">
              Discount on Modular
              {onDiscountPct ? (
                <input
                  value={discountPct}
                  onChange={(e) => onDiscountPct(e.target.value)}
                  inputMode="decimal"
                  disabled={readOnly}
                  aria-label="Discount on modular, percent"
                  className="hcell num hpct"
                />
              ) : (
                ` ${discountPct}`
              )}
              %
            </th>
            <td className="mono">− {formatINR(totals.discountPaise)}</td>
          </tr>
          {totals.onSpotPaise > 0 ? (
            <tr className="neg">
              <th scope="row">{onSpotLabel || DEFAULT_DISCOUNT_NAME}</th>
              <td className="mono">− {formatINR(totals.onSpotPaise)}</td>
            </tr>
          ) : null}
          <tr className={gstOn ? 'strong' : 'hband'}>
            <th scope="row">Total Project Value{gstOn ? ' (before GST)' : ''}</th>
            <td className="mono">{formatINR(totals.beforeTaxPaise)}</td>
          </tr>
          <tr className={gstOn ? '' : 'off'}>
            <th scope="row">
              {onGstOn ? (
                <input type="checkbox" checked={gstOn} disabled={readOnly} onChange={(e) => onGstOn(e.target.checked)} aria-label="Add GST" className="htick" />
              ) : null}
              GST (18%){gstOn ? '' : ' — not added'}
            </th>
            <td className="mono">{gstOn ? `+ ${formatINR(totals.gstPaise)}` : '—'}</td>
          </tr>
          {gstOn ? (
            <tr className="hband">
              <th scope="row">Grand Total (incl. GST)</th>
              <td className="mono">{formatINR(totals.totalPaise)}</td>
            </tr>
          ) : null}
        </tbody>
      </table>

      {gstInside && totals.totalPaise > 0 ? <GstInside totalPaise={totals.totalPaise} quoteId={quoteId} /> : null}

      <h3 className="hsec">Payment stages{gstOn ? ' (incl. GST)' : ''}</h3>
      {stages && stages.length > 0 ? (
        <table className="htable htot hstages">
          <tbody>
            {stages.map((s) => (
              <tr key={s.label}>
                <th scope="row">{s.label}</th>
                <td className="mono">{formatINR(s.amountPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : totals.stages.length > 0 ? (
        <table className="htable htot hstages">
          <tbody>
            {totals.stages.map((s) => (
              <tr key={s.label}>
                <th scope="row">
                  {s.label}
                  {s.pct ? ` (${s.pct}%)` : ''}
                </th>
                <td className="mono">{formatINR(s.amountPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted sm" style={{ margin: 0 }}>
          The stages appear once the quotation has a total.
        </p>
      )}
      <p className="muted hhelp">
        These add up to the total exactly.{' '}
        {ownSchedule ? (
          'Your own payment schedule, from Settings.'
        ) : (
          <>
            Set your own schedule in{' '}
            <Link href="/studio/settings" className="acc-t">
              Settings
            </Link>
            .
          </>
        )}
      </p>
    </div>
  );
}
