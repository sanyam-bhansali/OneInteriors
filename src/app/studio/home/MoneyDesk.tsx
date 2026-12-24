import Link from "next/link";
import { formatINR } from "@/lib/money";
import type { MoneyDesk as Desk } from "@/modules/studio/money-desk";
import type { DueBucket } from "@/modules/studio/money-desk-rules";
import { sumPaise } from "@/modules/studio/money-desk-rules";
import { dayWords } from "@/modules/project/project-rules";
import type { StudioApp } from "@/modules/studio/apps";
import { AppIcon } from "../ui/icons";
import "./money-desk.css";

/**
 * The Money desk (owner, 23 Dec 2026; mock-up approved 24 Dec): the home of
 * whoever the owner gave it on the Team page. What money needs doing today,
 * each row one tap from where it is done. On a phone: the figures and what
 * is urgent only (overdue, sites waiting).
 */

const TABS: { key: Exclude<DueBucket, "later">; label: string }[] = [
  { key: "overdue", label: "Overdue" },
  { key: "week", label: "This week" },
  { key: "month", label: "Next 30 days" },
];

const inr = (paise: number) => formatINR(paise);
const lakh = (paise: number) => (paise / 1e7).toFixed(1);
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export function MoneyDesk({
  desk,
  greeting,
  dateLine,
  tab,
  apps,
}: {
  desk: Desk;
  greeting: string;
  dateLine: string;
  tab: string | undefined;
  apps: Pick<StudioApp, "key" | "name" | "href" | "icon" | "bg" | "fg">[];
}) {
  const pay = (id: string) =>
    desk.canOpen
      ? `/studio/projects/${id}?tab=payments`
      : "/studio/payments/due";
  const overdue = desk.due.filter((r) => r.bucket === "overdue");
  const week = desk.due.filter((r) => r.bucket === "week");
  const month = desk.due.filter(
    (r) => r.bucket === "week" || r.bucket === "month",
  );
  const lists: Record<string, typeof desk.due> = { overdue, week, month };
  const shownTab = TABS.some((t) => t.key === tab)
    ? (tab as Exclude<DueBucket, "later">)
    : overdue.length > 0
      ? "overdue"
      : "week";
  const shown = lists[shownTab]!;
  const undated = desk.due.filter((r) => r.dueOn === null).length;
  const oldest = overdue[0]?.lateDays ?? 0;
  const top = Math.max(1, ...desk.months.map((m) => m.paise));
  const lastMonth = desk.months[desk.months.length - 2];

  return (
    <div className="md" data-testid="money-desk">
      <div className="md-head">
        <div>
          <span className="muted sm">{dateLine}</span>
          <h1>
            {greeting} <span className="md-chip">Money desk</span>
          </h1>
        </div>
        <Link href="/studio/home?desk=all" className="sm acc-t">
          Show everything ›
        </Link>
      </div>

      <div className="md-tiles">
        <div className="md-tile">
          <span>Collected in {desk.months[desk.months.length - 1]!.label}</span>
          <b className="mono">{inr(desk.collectedThisMonthPaise)}</b>
          <small>
            {desk.paymentsThisMonth} payment
            {desk.paymentsThisMonth === 1 ? "" : "s"}
            {lastMonth ? ` · ${lastMonth.label} ${inr(lastMonth.paise)}` : ""}
          </small>
        </div>
        <div className="md-tile">
          <span>Due in the next 7 days</span>
          <b className="mono">{inr(sumPaise(week))}</b>
          <small>
            {week.length} payment{week.length === 1 ? "" : "s"}
          </small>
        </div>
        <div className={`md-tile${overdue.length ? " bad" : ""}`}>
          <span>Overdue</span>
          <b className="mono">{inr(sumPaise(overdue))}</b>
          <small>
            {overdue.length
              ? `${overdue.length} payment${overdue.length === 1 ? "" : "s"} · oldest ${days(oldest)}`
              : "Nothing late"}
          </small>
        </div>
        <div className={`md-tile${desk.uninvoiced.length ? " warn" : ""}`}>
          <span>Invoices this month</span>
          <b className="mono">{desk.invoicesThisMonth} issued</b>
          <small>
            {desk.uninvoiced.length
              ? `${desk.uninvoiced.length} paid stage${desk.uninvoiced.length === 1 ? "" : "s"} not invoiced yet`
              : "Every paid stage has its invoice"}
          </small>
        </div>
      </div>

      <div className="md-grid">
        <div className="md-col">
          <section className="card md-main" aria-labelledby="md-due">
            <div className="md-row">
              <h2 id="md-due">Payments due</h2>
              <nav className="md-seg" aria-label="When">
                {TABS.map((t) => (
                  <Link
                    key={t.key}
                    href={`/studio/home?due=${t.key}`}
                    aria-current={t.key === shownTab ? "true" : undefined}
                    scroll={false}
                  >
                    {t.label}{" "}
                    <span className="mono">{lists[t.key]!.length}</span>
                  </Link>
                ))}
              </nav>
            </div>
            {shown.length === 0 ? (
              <p className="muted m-0">
                {shownTab === "overdue"
                  ? "Nothing overdue."
                  : "Nothing due in this time."}
              </p>
            ) : (
              <div className="md-table" role="table" aria-label="Payments due">
                <div className="md-tr md-th" role="row">
                  <span role="columnheader">Client</span>
                  <span role="columnheader">Stage</span>
                  <span role="columnheader" className="r">
                    Amount
                  </span>
                  <span role="columnheader">Due</span>
                  <span role="columnheader" />
                </div>
                {shown.slice(0, 12).map((r) => (
                  <div key={r.projectId} className="md-tr" role="row">
                    <span role="cell">
                      <b>{r.client}</b>
                      <small>{r.flat}</small>
                    </span>
                    <span role="cell">{r.stage}</span>
                    <span role="cell" className="r mono">
                      {inr(r.amountPaise)}
                    </span>
                    <span role="cell">
                      {r.lateDays > 0 ? (
                        <span className="md-pill bad">
                          {days(r.lateDays)} late
                        </span>
                      ) : r.dueOn ? (
                        <span className="md-pill">
                          {r.lateDays === 0 ? "Today" : dayWords(r.dueOn)}
                        </span>
                      ) : null}
                    </span>
                    <span role="cell" className="r">
                      <Link href={pay(r.projectId)} className="btn pri sm">
                        Record payment
                      </Link>
                    </span>
                  </div>
                ))}
              </div>
            )}
            <small className="muted">
              Due is the day set on the Payments tab, else the day of the first
              step that waits for this payment.
              {undated
                ? ` ${undated} project${undated === 1 ? " has" : "s have"} money open with no due day yet: see Money due.`
                : ""}{" "}
              <Link href="/studio/payments/due" className="acc-t">
                Money due
              </Link>
            </small>
          </section>

          <section className="card md-main" aria-labelledby="md-wait">
            <div className="md-row">
              <h2 id="md-wait">
                Sites waiting on a payment <Count n={desk.waiting.length} />
              </h2>
              <small className="muted">Chandraveer sees these too</small>
            </div>
            {desk.waiting.length === 0 ? (
              <p className="muted m-0">No site is held up by a payment.</p>
            ) : null}
            {desk.waiting.slice(0, 8).map((w) => (
              <div key={w.projectId} className="md-item">
                <span>
                  <b>
                    {w.client} · {w.step}
                  </b>
                  <small>
                    Needs {w.payment}
                    {w.openPaise > 0 ? ` ${inr(w.openPaise)}` : ""} ·{" "}
                    {w.waitingDays > 0
                      ? `waiting ${days(w.waitingDays)}`
                      : "due today"}
                  </small>
                </span>
                <Link href={pay(w.projectId)} className="btn pri sm">
                  Record payment
                </Link>
              </div>
            ))}
          </section>

          <section className="card md-pc" aria-labelledby="md-months">
            <div className="md-row">
              <h2 id="md-months">Collected by month</h2>
              <small className="muted">₹ lakh</small>
            </div>
            <div
              className="md-bars"
              role="img"
              aria-label={desk.months
                .map((m) => `${m.label} ${inr(m.paise)}`)
                .join(", ")}
            >
              {desk.months.map((m, i) => (
                <div
                  key={m.month}
                  className="md-bar"
                  title={`${m.label}: ${inr(m.paise)}`}
                >
                  <span className="mono sm">{lakh(m.paise)}</span>
                  <i
                    style={{
                      height: `${Math.max(2, Math.round((m.paise / top) * 100))}%`,
                    }}
                    className={i === desk.months.length - 1 ? "now" : undefined}
                  />
                  <small>
                    {i === desk.months.length - 1
                      ? `${m.label} so far`
                      : m.label}
                  </small>
                </div>
              ))}
            </div>
            <small className="muted">
              Payments recorded, by the day they arrived. Money from before a
              project came onto One Interiors is left out.{" "}
              <Link href="/studio/payments/money" className="acc-t">
                Money book
              </Link>
            </small>
          </section>
        </div>

        <div className="md-side md-pc">
          <section className="card" aria-labelledby="md-inv">
            <h2 id="md-inv">
              Paid, not invoiced <Count n={desk.uninvoiced.length} />
            </h2>
            {desk.uninvoiced.length === 0 ? (
              <p className="muted m-0">
                Every stage paid in the last 60 days has its invoice.
              </p>
            ) : null}
            {desk.uninvoiced.slice(0, 6).map((r) => (
              <div key={`${r.projectId}-${r.stageIndex}`} className="md-item">
                <span>
                  <b>
                    {r.client} · {r.stage}
                  </b>
                  <small>
                    {inr(r.paidPaise)} · paid {dayWords(r.paidOn)}
                  </small>
                </span>
                <Link
                  href={`/studio/projects/${r.projectId}/invoice/${r.stageIndex + 1}`}
                  className="btn sec sm"
                >
                  Number it
                </Link>
              </div>
            ))}
          </section>

          <section className="card" aria-labelledby="md-bills">
            <h2 id="md-bills">
              Bills approved, not paid <Count n={desk.bills.length} />
            </h2>
            {desk.bills.length === 0 ? (
              <p className="muted m-0">
                No approved bill waiting for its money.
              </p>
            ) : null}
            {desk.bills.slice(0, 6).map((b) => (
              <Link key={b.id} href={pay(b.projectId)} className="md-item">
                <span>
                  <b>
                    {b.title} · {b.client}
                  </b>
                  <small>
                    {b.approvedOn
                      ? `Approved ${dayWords(b.approvedOn)}`
                      : "Approved"}
                  </small>
                </span>
                <span className="mono">{inr(b.totalPaise)}</span>
              </Link>
            ))}
          </section>

          <section className="card" aria-labelledby="md-petty">
            <h2 id="md-petty">
              Petty cash to check <Count n={desk.pettyCount} />
            </h2>
            {desk.petty.length === 0 ? (
              <p className="muted m-0">No flagged expense to check.</p>
            ) : null}
            {desk.petty.map((e) => (
              <Link
                key={e.id}
                href="/studio/payments/petty-cash"
                className="md-item"
              >
                <span>
                  <b>
                    {e.why} · {e.project}
                  </b>
                  <small>
                    By {e.who} · {dayWords(e.spentOn)}
                  </small>
                </span>
                <span className="mono">{inr(e.amountPaise)}</span>
              </Link>
            ))}
          </section>
        </div>

        <section className="card md-wide md-pc" aria-labelledby="md-close">
          <h2 id="md-close">
            Final payments for closure <Count n={desk.closures.length} />
          </h2>
          {desk.closures.length === 0 ? (
            <p className="muted m-0">
              No handed-over project is waiting for its final payment.
            </p>
          ) : (
            <div
              className="md-table"
              role="table"
              aria-label="Final payments for closure"
            >
              <div className="md-tr md-th c4" role="row">
                <span role="columnheader">Client</span>
                <span role="columnheader">Handed over</span>
                <span role="columnheader" className="r">
                  Final payment
                </span>
                <span role="columnheader" />
              </div>
              {desk.closures.slice(0, 10).map((c) => (
                <div key={c.projectId} className="md-tr c4" role="row">
                  <span role="cell">
                    <b>{c.client}</b>
                    <small>{c.flat}</small>
                  </span>
                  <span role="cell">
                    {c.handedOverOn
                      ? `Provisional handover ${dayWords(c.handedOverOn)}`
                      : "Handed over"}
                  </span>
                  <span role="cell" className="r mono">
                    {inr(c.finalPaise)}
                  </span>
                  <span role="cell" className="r">
                    <Link href={pay(c.projectId)} className="btn sec sm">
                      Open closure
                    </Link>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="card md-glance">
        Studio at a glance: {desk.liveProjects} project
        {desk.liveProjects === 1 ? "" : "s"} with money open or running ·{" "}
        {overdue.length} overdue · {desk.waiting.length} site
        {desk.waiting.length === 1 ? "" : "s"} waiting on a payment
      </div>

      <nav className="md-apps" aria-label="Your apps">
        {apps.map((a) => (
          <Link key={a.key} href={a.href} className="md-app">
            <span className="tico" style={{ background: a.bg, color: a.fg }}>
              <AppIcon name={a.icon} />
            </span>
            {a.name}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function Count({ n }: { n: number }) {
  return n > 0 ? <span className="md-count">{n}</span> : null;
}
