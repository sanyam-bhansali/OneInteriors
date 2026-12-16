import type { Metadata } from 'next';
import { getCurrentUser } from '@/modules/auth/session';
import { ConnectForm } from './ConnectForm';

export const metadata: Metadata = { title: 'Connect your project', robots: { index: false, follow: false } };

export default async function AppConnect() {
  const signedIn = (await getCurrentUser().catch(() => null)) !== null;
  return (
    <div className="oa-frame">
      <ConnectForm signedIn={signedIn} />
    </div>
  );
}
