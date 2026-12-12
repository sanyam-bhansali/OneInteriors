import Link from 'next/link';
import type { Metadata } from 'next';
import { formatINR } from '@/lib/money';
import { paymentsDesk } from '@/modules/project/payments-flow';
import { finalPayments } from '@/modules/project/closure';
import { extrasToCollect } from '@/modules/project/change-orders';
import { ExtrasToCollect } from '../projects/[id]/ExtrasToCollect';
import { PaymentsBody } from '../projects/[id]/PaymentsTab';
import { bookingDraft, bookingsToRecord, recentBookings } from '@/modules/studio-sales/booking';
import { can, currentMember } from '@/modules/studio/access';
import { flaggedCount } from '@/modules/petty-cash/store';
import { seesMoneyDue } from '@/modules/project/statement';
import { KpiRow } from '../ui/KpiRow';
import { moneyKpis } from '@/modules/studio/app-kpis';
import { Bookings } from './Bookings';
import { CrewToday } from '../vendors/CrewToday';
import '../office-ui.css';
import '../vendors/vendors.css';
import './payments.css';

export const metadata: Metadata = {
  title: 'Payments',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

/**
 * Where an accounts member lands (studio workspace Phase 5): every project's
 * money, computed from the payment rows — what is paid (what the team
 * recorded; clients no longer confirm, owner 22 Nov 2026), what is owed —
 * with "Mark a payment received"
 * on each, the same control as the project's Payments tab, so there is one
 * way to record money. Nothing else of the project is read for this screen
 * (studio/roles.ts: accounts sees payments across all projects, nothing
 * else). The projects needing attention come first: a payment the customer
 * says they did not make, then money waiting for their yes.
 */
export default async function PaymentsDeskPage() {
  const [projects, member, toBook, recent] = await Promise.all([paymentsDesk(), currentMember(), bookingsToRecord().catch(() => []), recentBookings().catch(() => [])]);
  /* Studio OS Phase 1: the booking advance is recorded here too, on the
     sales final, with the same form as the lead page. */
  /* The project lifecycle — TO BE SPECIFIED (owner): the accounts flow for the closure's final payment. For now it shows here, first, and is recorded with the same payment recording. */
  const [finals, extras] = await Promise.all([finalPayments(projects.map((p) => p.id)).catch(() => new Map()), extrasToCollect(projects.map((p) => p.id)).catch(() => new Map())]);
  const pettyFlags = member && can(member, 'payment.record') ? await flaggedCount(member.studioId).catch(() => 0) : 0;
  const drafts = Object.fromEntries(await Promise.all(toBook.map(async (w) => [w.quoteId, await bookingDraft(member, w.quoteId).catch(() => null)] as const)));
  const weight = (p: (typeof projects)[number]) => {
    const rows = p.payments?.rows ?? [];
    if (finals.has(p.id) && (p.payments?.ledger.balancePaise ?? 0) > 0) return -1;
    if (rows.some((r) => r.status === 'disputed')) return 0;
    return (p.payments?.ledger.balancePaise ?? 0) > 0 ? 2 : 3;
  };
  const sorted = [...projects].sort((a, b) => weight(a) - weight(b));
  const owed = projects.reduce((n, p) => n + Math.max(0, p.payments?.ledger.balancePaise ?? 0), 0);
  const disputed = projects.filter((p) => weight(p) === 0).length;
  /* Received this month (IST): what was recorded and not refused. */
  const month = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
  const received = projects.reduce(
    (n, p) =>
      n + (p.payments?.rows ?? []).filter((r) => r.receivedOn.slice(0, 7) === month && r.status !== 'disputed' && r.status !== 'replaced').reduce((m, r) => m + r.amountPaise, 0),
    0,
  );

  return (
    <main className="content ox-page">
      <div className="phead">
        <div>
          <h1>Payments</h1>
          <p className="muted" style={{ maxWidth: '72ch' }}>
            Every project&rsquo;s payment stages. Record money the day it arrives, with the receipt. It counts as paid at once, and the receipt files in the client&rsquo;s locker.
          </p>
        </div>
        <div className="hstack">
          {/* Petty cash to site supervisors, and flags to review (owner, 21 Nov 2026). */}
          {member && can(member, 'payment.record') ? (
            <Link href="/studio/payments/petty-cash" className={pettyFlags ? 'btn pri' : 'btn sec'}>
              Petty cash{pettyFlags ? ` · ${pettyFlags} to review` : ''}
            </Link>
          ) : null}
          {/* Employee records (owner, 21 Nov 2026): owner and accounts only. */}
          {member && !member.viewOnly && (member.role === 'OWNER' || member.role === 'ACCOUNTS') ? (
            <Link href="/studio/people" className="btn sec">
              People
            </Link>
          ) : null}
          {/* Who owes how much (owner, 13 Nov 2026). */}
          {seesMoneyDue(member) ? (
            <Link href="/studio/payments/due" className="btn sec">
              Money due
            </Link>
          ) : null}
          {/* Made, pending and lost across every project (owner, 2 Dec 2026). */}
          {seesMoneyDue(member) ? (
            <Link href="/studio/payments/money" className="btn sec">
              Money book
            </Link>
          ) : null}
        </div>
      </div>

      {/* The app's numbers first (owner, 1 Nov 2026; studio/app-kpis.ts). */}
      <KpiRow
        label="Money at a glance"
        items={moneyKpis({
          owedPaise: owed,
          disputed,
          projects: projects.length,
          receivedThisMonthPaise: received,
          bookings: toBook.length,
          finals: [...finals.keys()].filter((id) => (projects.find((p) => p.id === id)?.payments?.ledger.balancePaise ?? 0) > 0).length,
        })}
      />
      {disputed ? <p className="m-0 sm bad-t">A client says a recorded payment was not made. One Interiors is looking into it and will call you.</p> : null}

      <div className="cols">
        <div className="colmain">
          <Bookings waiting={toBook} drafts={drafts} recent={recent} isOwner={member?.role === 'OWNER'} />

          {projects.length === 0 ? (
            <div className="empty">
              <b>No projects yet</b>
              <span className="muted sm">A project appears here once a client signs with your studio.</span>
            </div>
          ) : (
            <ul className="pay-list">
              {sorted.map((p) => (
                <li key={p.id} className="card">
                  <div className="chead">
                    <div>
                      <h2>{p.label}</h2>
                      <span className="muted sm">{p.customer}</span>
                    </div>
                    {p.canOpen ? (
                      <Link href={`/studio/projects/${p.id}?tab=payments`} className="btn ghost sm">
                        Open the project
                      </Link>
                    ) : null}
                  </div>
                  {finals.has(p.id) ? (
                    <div
                      className="banner"
                      role="status"
                      data-testid="final-payment"
                      style={{
                        background: (p.payments?.ledger.balancePaise ?? 0) > 0 ? 'var(--warn-bg)' : 'var(--good-bg)',
                        color: (p.payments?.ledger.balancePaise ?? 0) > 0 ? 'var(--warn)' : 'var(--good)',
                        padding: '10px 14px',
                        borderRadius: 12,
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <b>Final payment from closure: {formatINR(finals.get(p.id)!.finalDuePaise)}</b>
                      <span className="sm">
                        Closed out {finals.get(p.id)!.closedOn}.{' '}
                        {(p.payments?.ledger.balancePaise ?? 0) > 0
                          ? `${formatINR(p.payments!.ledger.balancePaise)} still to record, on the last stage below.`
                          : 'Recorded in full.'}
                      </span>
                    </div>
                  ) : null}
                  {/* Change orders (15 Oct 2026): approved extra work to collect. */}
                  {extras.get(p.id)?.length ? <ExtrasToCollect items={extras.get(p.id)!} canRecord={p.payments?.canRecord ?? false} /> : null}
                  {p.payments ? (
                    <PaymentsBody data={p.payments} customer={p.customer.split(/\s+/)[0] ?? p.customer} />
                  ) : (
                    <p className="muted sm" style={{ margin: 0 }}>
                      No payment stages were signed in the app for this project.
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="colside">
          {/* Studio OS Phase 3: crews whose work is done or due, with what is owed. */}
          <CrewToday />
          <div className="empty">
            <b>One way to record money</b>
            <span className="muted sm">The same control as each project&rsquo;s Payments tab. A customer&rsquo;s &ldquo;not paid&rdquo; comes first on this list.</span>
          </div>
        </div>
      </div>
    </main>
  );
}
