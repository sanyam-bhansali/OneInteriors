'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { saveNotesAction } from '../actions';

/** Kept in step with CUSTOMER_NOTES_MAX in modules/studio-quote/quotes.ts. */
const MAX = 3000;

/**
 * General notes for the customer on this quotation (owner, 12 Dec 2026):
 * typed under the payment stages, printed in the PDF below the payment
 * stages and above the terms. Saved with its own button, so a half-typed
 * note never lands on a PDF.
 */
export function CustomerNotes({ quoteId, initial, readOnly }: { quoteId: string; initial: string | null; readOnly: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(initial ?? '');
  const [saved, setSaved] = useState(initial ?? '');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const changed = text.trim() !== saved.trim();

  const save = () =>
    start(async () => {
      setError(null);
      setDone(false);
      const r = await saveNotesAction(quoteId, text);
      if (!r.ok) return setError(r.error);
      setSaved(text);
      setDone(true);
      router.refresh();
    });

  return (
    <section aria-labelledby="customer-notes-h" style={{ marginTop: 20 }}>
      <h3 id="customer-notes-h" className="hsec">
        Notes for the customer
      </h3>
      <p className="muted hhelp" style={{ marginTop: 0 }}>
        Printed in the PDF below the payment stages, above the terms. Leave empty for none.
      </p>
      <textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setDone(false);
        }}
        disabled={readOnly || pending}
        maxLength={MAX}
        rows={4}
        aria-label="Notes for the customer"
        placeholder="e.g. Appliances, lights and civil work are not part of this quotation. Site measurements to be confirmed before production."
        style={{ width: '100%', resize: 'vertical', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line, #d8d4c9)', font: 'inherit', fontSize: 14.5 }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
        {readOnly ? null : (
          <button type="button" className="btn pri sm" disabled={!changed || pending} onClick={save}>
            {pending ? 'Saving…' : 'Save notes'}
          </button>
        )}
        <span className="muted sm">{MAX - text.length} characters left</span>
        {done && !changed ? <span className="muted sm">Saved. The PDF shows them now.</span> : null}
        {error ? (
          <span role="alert" className="sm" style={{ color: 'var(--bad)' }}>
            {error}
          </span>
        ) : null}
      </div>
    </section>
  );
}
