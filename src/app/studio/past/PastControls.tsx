'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { readXlsx } from '../clients/societies/import/read-sheet';
import { importPastQuotesAction, importPastSheetAction, numberPastInvoicesAction, setPastPaidOnAction } from './actions';

/** Past projects' uploads and the numbering button (owner, 19 Dec 2026). */
export function PastUploads() {
  const router = useRouter();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  function sheet(f: File | undefined) {
    if (!f) return;
    setNote(null);
    start(async () => {
      if (!/\.xlsx$/i.test(f.name)) return setNote({ ok: false, text: 'Pick the payments sheet as .xlsx.' });
      let rows: string[][];
      try {
        rows = (await readXlsx(f)).filter((r) => r.some((c) => String(c ?? '').trim()));
      } catch {
        return setNote({ ok: false, text: 'That file could not be read. Save it again as .xlsx and try once more.' });
      }
      const r = await importPastSheetAction(rows);
      if (!r.ok) return setNote({ ok: false, text: r.error });
      setNote({ ok: true, text: r.skippedRows.length ? `${r.message} Rows skipped (no name or amount): ${r.skippedRows.slice(0, 20).join(', ')}${r.skippedRows.length > 20 ? '…' : ''}.` : r.message });
      router.refresh();
    });
  }

  function quotes(f: File | undefined) {
    if (!f) return;
    setNote(null);
    start(async () => {
      const form = new FormData();
      form.set('file', f);
      const r = await importPastQuotesAction(form);
      if (!r.ok) return setNote({ ok: false, text: r.error });
      const more = [r.unmatched.length ? `No client of that name: ${r.unmatched.join(', ')}.` : '', r.problems.length ? `Could not read: ${r.problems.join('; ')}.` : ''].filter(Boolean).join(' ');
      setNote({ ok: r.unmatched.length === 0 && r.problems.length === 0, text: `${r.message}${more ? ` ${more}` : ''}` });
      router.refresh();
    });
  }

  function number() {
    if (!window.confirm('Number the invoices now? Every dated payment without one gets the next number of its financial year, in the order received. Numbers cannot be taken back.')) return;
    setNote(null);
    start(async () => {
      const r = await numberPastInvoicesAction();
      setNote(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
      router.refresh();
    });
  }

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="hstack" style={{ flexWrap: 'wrap', gap: 12 }}>
        <label className="btn sec">
          1. Upload the payments sheet (.xlsx)
          <input type="file" accept=".xlsx" hidden disabled={pending} onChange={(e) => sheet(e.target.files?.[0])} data-testid="past-sheet" />
        </label>
        <label className="btn sec">
          2. Upload the quotations PDF
          <input type="file" accept="application/pdf,.pdf" hidden disabled={pending} onChange={(e) => quotes(e.target.files?.[0])} data-testid="past-quotes" />
        </label>
        <button type="button" className="btn pri" disabled={pending} onClick={number} data-testid="past-number">
          3. Number the invoices
        </button>
      </div>
      <p className="muted sm" style={{ margin: 0 }}>
        The sheet: a client column (From, Client or Name) and an Amount column, one row per payment. Up to ₹1,00,000 received is Design Only; above it is Manufacturing and needs its final quotation. Type each payment&rsquo;s day on the project, then number the invoices.
      </p>
      {pending ? <p className="muted sm" style={{ margin: 0 }}>Working…</p> : null}
      {note ? (
        <p className={note.ok ? 'sm good-t' : 'sm bad-t'} style={{ margin: 0 }} role="status">
          {note.text}
        </p>
      ) : null}
    </div>
  );
}

/** The day one payment came in; locked once its invoice is numbered. */
export function PaidOnInput({ paymentId, day, locked }: { paymentId: string; day: string | null; locked: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(day ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (locked) return <span className="mono">{day}</span>;
  function save(next: string) {
    setValue(next);
    setError(null);
    start(async () => {
      const r = await setPastPaidOnAction(paymentId, next);
      if (!r.ok) {
        setError(r.error);
        setValue(day ?? '');
        return;
      }
      router.refresh();
    });
  }
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
      <input type="date" className="fld sm fit" value={value} disabled={pending} onChange={(e) => save(e.target.value)} aria-label="Day received" data-testid={`paid-on-${paymentId}`} />
      {error ? <span className="sm bad-t">{error}</span> : null}
    </span>
  );
}
