import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasAnthropic } from '@/lib/env';
import { currentMember } from '@/modules/studio/access';
import { ASK_DAILY_LIMIT, mayAsk } from '@/modules/studio-ask/rules';
import { AskChat } from './AskChat';
import '../office-ui.css';
import './ask.css';

export const metadata: Metadata = { title: 'Ask', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Ask (owner, 12 Dec 2026): the owner asks about the studio's numbers in
 * words and Claude answers from the live data (studio-ask/). Read only; the
 * chat is not saved, so a refresh starts a new one.
 */
export default async function AskPage() {
  const member = await currentMember();
  if (!mayAsk(member)) notFound();
  return (
    <main className="content ox-page">
      <div className="phead">
        <div>
          <h1>Ask</h1>
          <p className="muted" style={{ maxWidth: '72ch' }}>
            Ask about calls, leads, quotations, projects, payments, the calendar and your team, or what next month may look like. Claude reads your studio&rsquo;s live numbers and only reads: it changes nothing. Up to {ASK_DAILY_LIMIT} questions a day.
          </p>
        </div>
      </div>
      {hasAnthropic() ? (
        <AskChat />
      ) : (
        <div className="empty">
          <b>Ask is off</b>
          <span className="muted sm">No Claude key is set on the server (ANTHROPIC_API_KEY).</span>
        </div>
      )}
    </main>
  );
}
