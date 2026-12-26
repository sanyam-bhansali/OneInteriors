"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { StageMix } from "@/modules/studio-practice/society-stages";
import { Bar, StageList, n } from "./StageMix";

/**
 * The lead count with a small stage bar under it; hover or tap shows each
 * stage (owner, 25 Dec 2026: "jaise hi hover karenge, stage-wise aa jayega").
 * The box is drawn on the page itself, pinned to the screen: inside the table
 * the card's scroll area and transform would cut it off.
 */
export function StageMixCell({ mix, leads }: { mix: StageMix; leads: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  if (mix.total === 0) return <span className="mono">{n(leads)}</span>;
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const below = r.bottom + 6;
    const top =
      below + 300 > window.innerHeight ? Math.max(8, r.top - 6 - 300) : below;
    setAt({ top, right: Math.max(8, window.innerWidth - r.right) });
  };
  return (
    <span
      ref={ref}
      className="soc-mix"
      tabIndex={0}
      aria-label={`${n(leads)} leads: ${mix.stages.map((s) => `${s.n} ${s.name}`).join(", ")}`}
      onMouseEnter={show}
      onMouseLeave={() => setAt(null)}
      onFocus={show}
      onBlur={() => setAt(null)}
    >
      <span className="mono">{n(leads)}</span>
      <Bar mix={mix} />
      {at
        ? createPortal(
            <span
              className="soc-mix-pop"
              role="tooltip"
              style={{ top: at.top, right: at.right }}
            >
              <StageList mix={mix} />
              <span className="soc-mix-sum">
                {n(mix.open)} open · {n(mix.booked)} booked · {n(mix.lost)} lost
                or junk
              </span>
            </span>,
            /* Inside the studio wrapper, which holds the theme colours (25 Dec 2026: on body the box was see-through). */
            ref.current?.closest(".oi-studio") ?? document.body,
          )
        : null}
    </span>
  );
}
