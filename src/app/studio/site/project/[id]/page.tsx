import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getLang } from '@/modules/i18n/server';
import { translator } from '@/modules/i18n/site';
import { siteProject } from '@/modules/project/site-project';
import { PROJECT_WORDS } from '../words';

export const metadata: Metadata = { title: 'Project', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Site mode · one project (owner, 5 Dec 2026): who and where, the team, the
 * stages, the payment stages (paid or not; rupees only for those who may see
 * money) and the handover documents to open on site. Read only.
 */
export default async function SiteProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [lang, p] = await Promise.all([getLang(), siteProject(id)]);
  if (!p) notFound();
  const t = translator(lang, PROJECT_WORDS);
  const locale = lang === 'en' ? 'en-IN' : `${lang}-IN`;
  const day = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const stateWord = { paid: t('pay.paid'), part: t('pay.part'), due: t('pay.due'), later: t('pay.later') } as const;
  const stateTone = { paid: 'var(--good)', part: 'var(--warn)', due: 'var(--bad)', later: 'var(--muted)' } as const;
  const extraWord = { client: t('extra.client'), approved: t('extra.approved'), paid: t('extra.paid'), released: t('extra.released'), declined: t('extra.declined') } as const;
  const extraTone = { client: 'var(--muted)', approved: 'var(--warn)', paid: 'var(--warn)', released: 'var(--good)', declined: 'var(--bad)' } as const;
  const row = (label: string, value: React.ReactNode) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 15 }}>
      <span className="st-line">{label}</span>
      <span style={{ fontWeight: 500, textAlign: 'right', minWidth: 0, overflowWrap: 'anywhere' }}>{value}</span>
    </div>
  );

  return (
    <>
      <div className="st-backhead">
        <Link href="/studio/site" aria-label={t('back')}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </Link>
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {p.home !== 'A home' ? <span className="sub">{p.home}</span> : null}
          <h1>{p.client}</h1>
        </div>
      </div>

      <div className="st-page" style={{ paddingTop: 8, gap: 12 }}>
        {p.hold ? (
          <section className="st-sec" role="status" style={{ borderLeft: '4px solid var(--bad)' }}>
            <h2 style={{ color: 'var(--bad)' }}>{t('hold.h')}</h2>
            <p style={{ margin: 0, fontSize: 15 }}>
              {p.hold.reason}
              {p.hold.since ? <span className="st-line"> · {t('hold.since', { day: day(p.hold.since) })}</span> : null}
            </p>
          </section>
        ) : null}
        <section className="st-sec" aria-label={t('info.h')}>
          <h2>{t('info.h')}</h2>
          {row(t('info.client'), p.client)}
          {p.phone ? row(t('info.phone'), <a href={`tel:${p.phone}`}>{p.phone}</a>) : null}
          {p.society ? row(t('info.society'), p.society) : null}
          {p.locality ? row(t('info.area'), p.locality) : null}
          {p.size ? row(t('info.size'), p.size) : null}
          {row(t('info.start'), day(p.startOn))}
          {p.handoverOn ? row(t('info.handover'), day(p.handoverOn)) : null}
          {p.team.map((m, i) => (
            <div key={i}>{row(m.role, m.name)}</div>
          ))}
        </section>

        <section className="st-sec" aria-label={t('stages.h')}>
          <h2>{t('stages.h')}</h2>
          {p.stages.length === 0 ? <p className="st-hint" style={{ margin: 0 }}>{t('stages.none')}</p> : null}
          {p.stages.map((s, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 15, opacity: s.state === 'done' ? 0.6 : 1 }}>
              <span style={{ fontWeight: s.state === 'now' ? 600 : 400 }}>
                {s.state === 'done' ? '✓ ' : s.state === 'now' ? '● ' : ''}
                {s.name}
              </span>
              <span className="st-line" style={{ whiteSpace: 'nowrap' }}>
                {day(s.from)} – {day(s.to)}
              </span>
            </div>
          ))}
        </section>

        <section className="st-sec" aria-label={t('pay.h')}>
          <h2>{t('pay.h')}</h2>
          {p.payments === null ? <p className="st-hint" style={{ margin: 0 }}>{t('pay.none')}</p> : null}
          {(p.payments ?? []).map((s, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 15 }}>
              <span style={{ minWidth: 0 }}>
                {s.label}
                {s.pct !== null ? <span className="st-line"> · {s.pct}%</span> : null}
                {s.amount ? <span className="st-line"> · {s.amount}</span> : null}
              </span>
              <span style={{ fontWeight: 600, color: stateTone[s.state], whiteSpace: 'nowrap' }}>{stateWord[s.state]}</span>
            </div>
          ))}
          {p.totals ? (
            <p className="st-hint" style={{ margin: 0 }}>
              {t('pay.totals', { total: p.totals.total, paid: p.totals.paid, balance: p.totals.balance })}
            </p>
          ) : null}
        </section>

        <section className="st-sec" aria-label={t('extra.h')} id="extras">
          <h2>
            {t('extra.h')}
            {p.extras.length ? <span className="st-line"> · {p.extras.length}</span> : null}
          </h2>
          {p.extras.length === 0 ? <p className="st-hint" style={{ margin: 0 }}>{t('extra.none')}</p> : null}
          {p.extras.map((e) => (
            <details key={e.number} open={e.state === 'released' || e.state === 'approved' || e.state === 'paid'}>
              <summary style={{ display: 'flex', flexDirection: 'column', gap: 2, minHeight: 44, justifyContent: 'center', cursor: 'pointer' }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 15 }}>
                  <span style={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>
                    {t('extra.no', { n: String(e.number) })} · {e.title}
                  </span>
                  {e.amount ? <span className="st-line" style={{ whiteSpace: 'nowrap' }}>{e.amount}</span> : null}
                </span>
                <span style={{ fontSize: 13.5, fontWeight: 600, color: extraTone[e.state] }}>
                  {extraWord[e.state]}
                  {e.on ? <span className="st-line" style={{ fontWeight: 400 }}> · {day(e.on)}</span> : null}
                </span>
              </summary>
              {e.reason ? <p className="st-line" style={{ margin: '4px 0', fontSize: 13.5 }}>{e.reason}</p> : null}
              <ul style={{ margin: '4px 0 8px', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {e.lines.map((l, i) => (
                  <li key={i} style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 15 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <span style={{ fontWeight: 500, minWidth: 0, overflowWrap: 'anywhere' }}>
                        {l.product}
                        {l.room ? <span className="st-line"> · {l.room}</span> : null}
                      </span>
                      {l.size ? (
                        <span className="st-line" style={{ whiteSpace: 'nowrap' }}>
                          {l.size}
                        </span>
                      ) : null}
                    </span>
                    {l.details ? <span className="st-line" style={{ fontSize: 13.5 }}>{l.details}</span> : null}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </section>

        <section className="st-sec" aria-label={t('quote.h')}>
          <h2>{t('quote.h')}</h2>
          {p.quote === null ? <p className="st-hint" style={{ margin: 0 }}>{t('quote.none')}</p> : null}
          {p.quote ? (
            <p className="st-hint" style={{ margin: 0 }}>
              {p.quote.label} {p.quote.number} · {t('quote.noMoney')}
            </p>
          ) : null}
          {(p.quote?.rooms ?? []).map((r) => (
            <details key={r.room} open={p.quote!.rooms.length <= 3}>
              <summary style={{ fontSize: 15, fontWeight: 600, minHeight: 40, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                {r.room} <span className="st-line">· {r.lines.length}</span>
              </summary>
              <ul style={{ margin: '4px 0 8px', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {r.lines.map((l, i) => (
                  <li key={i} style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 15 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <span style={{ fontWeight: 500, minWidth: 0, overflowWrap: 'anywhere' }}>{l.product}</span>
                      {l.size ? (
                        <span className="st-line" style={{ whiteSpace: 'nowrap' }}>
                          {l.size}
                        </span>
                      ) : null}
                    </span>
                    {l.details ? <span className="st-line" style={{ fontSize: 13.5 }}>{l.details}</span> : null}
                    {l.note ? <span className="st-line" style={{ fontSize: 13.5, fontStyle: 'italic' }}>{l.note}</span> : null}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </section>

        <section className="st-sec" aria-label={t('docs.h')}>
          <h2>{t('docs.h')}</h2>
          {p.documents.length === 0 ? <p className="st-hint" style={{ margin: 0 }}>{t('docs.none')}</p> : null}
          {p.documents.map((d) => (
            <a key={d.key} href={d.url} target="_blank" rel="noreferrer" download={d.fileName} className="st-link" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 15, minHeight: 44, alignItems: 'center' }}>
              <span style={{ fontWeight: 500 }}>{d.label}</span>
              <span className="st-line" style={{ whiteSpace: 'nowrap' }}>
                {day(d.on)} ↓
              </span>
            </a>
          ))}
          {p.missing.length ? <p className="st-hint" style={{ margin: 0 }}>{t('docs.missing', { list: p.missing.join(', ') })}</p> : null}
        </section>
      </div>
    </>
  );
}
