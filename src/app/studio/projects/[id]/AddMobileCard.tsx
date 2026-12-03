'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { addClientMobileAction } from '../start/actions';

/**
 * A past project brought in for the records has no client mobile (owner,
 * 2 Dec 2026: "keep an option to add mobile number and activate
 * application"). Adding it makes the app invite; the invite banner then shows
 * the link and the one-time password. Nothing is sent from here.
 */
export function AddMobileCard({ projectId, customer }: { projectId: string; customer: string }) {
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      const r = await addClientMobileAction(projectId, phone);
      if (r.ok) {
        setError(null);
        router.refresh();
      } else setError(r.error ?? 'That did not save.');
    });

  return (
    <section className="card" aria-labelledby="add-mobile-title" style={{ display: 'grid', gap: 8 }}>
      <h2 id="add-mobile-title" className="sm" style={{ margin: 0 }}>
        App not activated
      </h2>
      <p className="muted sm" style={{ margin: 0 }}>
        This project was brought in for the records without {customer}&rsquo;s mobile number. Add it to activate the app; you then share the link and a one-time password from here.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
      >
        <label htmlFor="add-mobile-phone" className="sm">
          Mobile number
        </label>
        <input id="add-mobile-phone" inputMode="numeric" autoComplete="off" placeholder="98220 54377" value={phone} onChange={(e) => setPhone(e.target.value)} style={{ maxWidth: 180 }} />
        <button type="submit" className="btn sm" disabled={pending || phone.replace(/\D/g, '').length < 10}>
          {pending ? 'Adding…' : 'Add and activate'}
        </button>
      </form>
      {error ? (
        <p role="alert" className="sm" style={{ margin: 0, color: 'var(--danger, #b00020)' }}>
          {error}
        </p>
      ) : null}
    </section>
  );
}
