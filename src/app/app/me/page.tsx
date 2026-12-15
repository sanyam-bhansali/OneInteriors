'use client';

/**
 * Me (v79 design): who is signed in, their home, the Locker, notifications,
 * help, privacy and signing out. The Locker lives here now, not in the tab
 * bar.
 *
 * Only what is real is listed. The design's Home Coins, Family, Dream board
 * and Refer rows arrive with those features; the language picker arrives
 * with the Hindi and Marathi copy; a call and WhatsApp line arrive once
 * there is a support number to put behind them.
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BellIcon, Frame, Tabs, useBrief } from '@/components/app/ui';
import { useMyProject } from '@/components/app/useMyProject';
import { ARCHITECT } from '@/modules/consultation/architect';
import { localityLabel } from '@/modules/brief/types';
import { TIER } from '@/modules/quotation/tiers';
import { walletAction } from '../engage/actions';
import { LangPicker, useT } from '@/components/app/i18n';
import { useProjectsOnly } from '@/components/app/mode';

const HOMES: Record<string, string> = { BHK_1: '1 BHK', BHK_2: '2 BHK', BHK_3: '3 BHK', BHK_4_PLUS: '4+ BHK', VILLA: 'Villa' };
const expert = ARCHITECT.name.split(' ')[0];

type Me = { name: string | null; phone: string | null } | null;

export default function AppMe() {
  const router = useRouter();
  const [brief] = useBrief();
  const mine = useMyProject();
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [unread, setUnread] = useState(0);
  const t = useT();
  const only = useProjectsOnly();
  const [coins, setCoins] = useState<{ balance: number; streak: number } | null>(null);

  useEffect(() => {
    let live = true;
    void fetch('/api/app/v1/me', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { user?: Me } | null) => live && setMe(b?.user ?? null))
      .catch(() => live && setMe(null));
    void fetch('/api/app/v1/notifications', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { unread?: number } | null) => live && setUnread(b?.unread ?? 0))
      .catch(() => {});
    void walletAction().then((r) => live && r.ok && setCoins({ balance: r.wallet.balance, streak: r.wallet.streak }));
    return () => {
      live = false;
    };
  }, []);

  const name = me?.name ?? brief?.contactName ?? null;
  const home = [
    brief?.propertyType ? HOMES[brief.propertyType] : null,
    brief?.carpetAreaSqft ? `${brief.carpetAreaSqft.toLocaleString('en-IN')} sq ft` : null,
    brief?.tier ? TIER[brief.tier].label : null,
    mine.state === 'real' ? mine.project.studio : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const signOut = async () => {
    await fetch('/api/app/v1/auth/sign-out', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    router.push('/app');
  };

  return (
    <Frame>
      <header className="oa-page-head">
        <h1>{t('me.h1')}</h1>
      </header>
      <main className="oa-body">
        <section className="oa-me">
          <span className="oa-avatar" aria-hidden>
            {name ? (
              name.charAt(0).toUpperCase()
            ) : (
              /* No name yet: a person, never a question mark (13 Dec 2026). */
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <circle cx="12" cy="8.5" r="3.6" />
                <path d="M4.8 19.5c1.3-3.3 4-5 7.2-5s5.9 1.7 7.2 5" />
              </svg>
            )}
          </span>
          <div style={{ minWidth: 0 }}>
            <b>{name ?? (me === null ? t('me.notSignedIn') : ' ')}</b>
            {me?.phone ? <span className="mono">{me.phone}</span> : null}
            {brief?.locality || home ? (
              <span className="oa-me-home">{[localityLabel(brief?.locality), home].filter(Boolean).join(' · ')}</span>
            ) : null}
          </div>
        </section>

        <p className="oa-group-label">Your home</p>
        <nav className="oa-list" aria-label="Your home">
          <Row href="/app/locker" title={t('me.locker')} sub={t('me.locker.sub')} icon={<FolderGlyph />} />
          <Row
            href="/app/notifications"
            title={t('me.notifications')}
            sub={unread ? t('me.unread', { n: unread }) : t('me.notifications.sub')}
            icon={<BellIcon />}
            tone="gold"
            badge={unread || undefined}
          />
          {only ? null : (
          <>
          <Row
            href="/app/coins"
            icon={<CoinGlyph />}
            tone="gold"
            title={t('me.coins')}
            sub={
              coins
                ? `${t('me.coins.balance', { n: coins.balance.toLocaleString('en-IN') })}${coins.streak ? ` · ${t('me.streak', { n: coins.streak })}` : ''}`
                : t('me.coins.sub')
            }
          />
          <Row href="/app/family" title={t('me.family')} sub={t('me.family.sub')} icon={<PeopleGlyph />} tone="green" />
          <Row href="/app/dream" title={t('me.dream')} sub={t('me.dream.sub')} icon={<HeartGlyph />} />
          <Row href="/app/refer" title={t('me.refer')} sub={t('me.refer.sub')} icon={<GiftGlyph />} tone="green" />
          </>
          )}
        </nav>

        <p className="oa-group-label">Help</p>
        <nav className="oa-list" aria-label="Help and privacy">
          {only ? null : <Row href="/app/geio?ask=expert" title={t('me.expert', { expert })} sub={t('me.expert.sub')} icon={<PhoneGlyph />} tone="ink" />}
          <Row href="/app/geio" title={t('me.geio')} sub={t('me.geio.sub')} icon={<SparkGlyph />} />
          <Row href="/privacy" title={t('me.privacy')} sub={t('me.privacy.sub')} icon={<ShieldGlyph />} tone="ink" />
        </nav>

        <section className="oa-card">
          <p className="oa-label" style={{ marginTop: 0 }}>{t('lang.label')}</p>
          <LangPicker />
          {t('me.draft') ? <p className="oa-note" style={{ marginTop: 8 }}>{t('me.draft')}</p> : null}
        </section>

        {me ? (
          <button type="button" className="oa-cta outline" onClick={() => void signOut()}>
            {t('me.logout')}
          </button>
        ) : me === null ? (
          <Link href={`${only ? '/app/sign-in' : '/sign-in'}?next=/app/me`} className="oa-cta">
            {t('me.signIn')}
          </Link>
        ) : null}
        <p className="oa-note" style={{ textAlign: 'center' }}>
          One Interiors
        </p>
      </main>
      <Tabs />
    </Frame>
  );
}

/** One account row: its icon tile, title and line, and a count when there is one (13 Dec 2026: rows carry an icon each). */
function Row({ href, title, sub, icon, tone, badge }: { href: string; title: string; sub: string; icon: React.ReactNode; tone?: 'ink' | 'green' | 'gold'; badge?: number }) {
  return (
    <Link href={href} className="oa-row" style={{ textDecoration: 'none' }}>
      <span className="oa-row-lead">
        <span className="oa-row-icon" data-tone={tone} aria-hidden>
          {icon}
        </span>
        <span style={{ minWidth: 0 }}>
          <span className="oa-row-title">{title}</span>
          <span className="oa-row-sub">{sub}</span>
        </span>
      </span>
      <span className="oa-row-end" aria-hidden>
        {badge ? <span className="oa-row-badge">{badge > 99 ? '99+' : badge}</span> : null}
        <Chevron />
      </span>
    </Link>
  );
}

const G = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
function Chevron() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}
function FolderGlyph() {
  return (
    <svg {...G}>
      <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
    </svg>
  );
}
function CoinGlyph() {
  return (
    <svg {...G}>
      <circle cx="12" cy="12" r="8" />
      <path d="M14.5 9.3c-.5-.8-1.4-1.3-2.5-1.3-1.5 0-2.6.8-2.6 2 0 2.6 5.3 1.4 5.3 4 0 1.2-1.2 2-2.7 2-1.2 0-2.2-.5-2.7-1.4M12 6.5v1.5m0 8v1.5" />
    </svg>
  );
}
function PeopleGlyph() {
  return (
    <svg {...G}>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3.5 19c.9-3 3-4.6 5.5-4.6s4.6 1.6 5.5 4.6M15.5 5.6a3 3 0 0 1 0 5.8M17.5 14.6c1.5.6 2.5 2 3 4.4" />
    </svg>
  );
}
function HeartGlyph() {
  return (
    <svg {...G}>
      <path d="M12 19.5s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 6.7a4.3 4.3 0 0 1 7.5 2.8c0 5.6-7.5 10-7.5 10Z" />
    </svg>
  );
}
function GiftGlyph() {
  return (
    <svg {...G}>
      <rect x="3.5" y="8.5" width="17" height="4" rx="1" />
      <path d="M5 12.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6.5M12 8.5v12M12 8.5C10.5 5 7 5 7 7s3 1.5 5 1.5Zm0 0c1.5-3.5 5-3.5 5-1.5s-3 1.5-5 1.5Z" />
    </svg>
  );
}
function PhoneGlyph() {
  return (
    <svg {...G}>
      <path d="M6.5 3.5h3l1.5 4-2 1.3a11 11 0 0 0 6.2 6.2l1.3-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2Z" />
    </svg>
  );
}
function SparkGlyph() {
  return (
    <svg {...G}>
      <path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9ZM18.5 16.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z" />
    </svg>
  );
}
function ShieldGlyph() {
  return (
    <svg {...G}>
      <path d="M12 3.5 5 6v5.5c0 4.3 3 7.6 7 9 4-1.4 7-4.7 7-9V6Z" />
      <path d="m9 12 2.2 2.2L15.5 10" />
    </svg>
  );
}
