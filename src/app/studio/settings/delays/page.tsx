import type { Metadata } from 'next';
import { myDelayReasons } from '@/modules/project/delay-reasons-store';
import { DelayReasonsForm } from './DelayReasonsForm';

export const metadata: Metadata = { title: 'Delay reasons', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Settings → Delay reasons (the execution team and the owner, 17 Dec 2026):
 * the fixed list the team picks from when a date moves, a step is added or a
 * step is ticked late, each with whose delay it is. Owner only.
 */
export default async function DelayReasonsPage() {
  const data = await myDelayReasons();
  return (
    <div className="max-w-[48rem]">
      {!data ? (
        <p className="m-0 text-[14.5px] muted">Only the studio owner sets the delay reasons.</p>
      ) : (
        <DelayReasonsForm key={JSON.stringify(data.reasons)} initial={data.reasons} custom={data.custom} />
      )}
    </div>
  );
}
