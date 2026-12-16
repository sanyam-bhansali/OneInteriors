import type { Metadata } from 'next';
import { getCurrentUser } from '@/modules/auth/session';
import { getLang } from '@/modules/i18n/server';
import { myCash } from '@/modules/petty-cash/store';
import { CashScreen } from './CashUi';
import { cashWords } from './words';

export const metadata: Metadata = { title: 'Cash', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Site mode · Cash (owner, 21 Nov 2026): the petty cash given to me (mark it
 * received), what I spent, what is still with me, and an expense: amount,
 * project (mine first, any other allowed), what for, and the bill photo.
 */
export default async function SiteCashPage() {
  const [lang, user, cash] = await Promise.all([getLang(), getCurrentUser(), myCash()]);
  const t = cashWords(lang);
  return (
    <>
      <div className="st-head">
        <div style={{ minWidth: 0 }}>
          {user?.name ? <span className="who">{user.name}</span> : null}
          <h1>{t('h1')}</h1>
        </div>
      </div>
      <div className="st-page">{cash ? <CashScreen cash={cash} lang={lang} /> : <p className="muted">{t('signIn')}</p>}</div>
    </>
  );
}
