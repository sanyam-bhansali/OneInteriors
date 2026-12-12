'use client';

import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';

interface Turn {
  role: 'user' | 'assistant';
  text: string;
  /** While Claude works: what it is looking up. */
  status?: string;
  error?: string;
}

const STARTERS = [
  'How many calls were made today, by each person?',
  'How many quotations did we send this month, and what were they worth?',
  'How many clients could we book next month?',
  'Which projects are late, and who is overloaded? Suggest a plan for next week.',
];

/** The chat (owner only; the page checks). Answers stream in from /api/studio/ask; nothing is saved. */
export function AskChat() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement | null>(null);

  const patchLast = (fn: (t: Turn) => Turn) =>
    setTurns((all) => {
      const copy = [...all];
      const last = copy[copy.length - 1];
      if (last && last.role === 'assistant') copy[copy.length - 1] = fn(last);
      return copy;
    });

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const history = [...turns.filter((t) => t.text && !t.error).map((t) => ({ role: t.role, text: t.text })), { role: 'user' as const, text: q }];
    setTurns((all) => [...all, { role: 'user', text: q }, { role: 'assistant', text: '', status: 'Thinking' }]);
    setDraft('');
    setBusy(true);
    const ctrl = new AbortController();
    stop.current = ctrl;
    try {
      const res = await fetch('/api/studio/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: history }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        patchLast((t) => ({ ...t, status: undefined, error: j?.error ?? 'Could not ask just now. Try again.' }));
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          const e = JSON.parse(line) as { type: string; text?: string; label?: string; message?: string };
          if (e.type === 'text') patchLast((t) => ({ ...t, text: t.text + (e.text ?? ''), status: undefined }));
          else if (e.type === 'lookup') patchLast((t) => ({ ...t, status: e.label }));
          else if (e.type === 'error') patchLast((t) => ({ ...t, status: undefined, error: e.message }));
          else if (e.type === 'done') patchLast((t) => ({ ...t, status: undefined }));
        }
        end.current?.scrollIntoView({ block: 'end' });
      }
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === 'AbortError';
      patchLast((t) => ({ ...t, status: undefined, error: aborted ? 'Stopped.' : 'The connection dropped. Try again.' }));
    } finally {
      setBusy(false);
      stop.current = null;
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(draft);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void ask(draft);
    }
  };

  return (
    <div className="ask">
      {turns.length === 0 ? (
        <div className="ask-starters">
          {STARTERS.map((s) => (
            <button key={s} type="button" className="btn ghost" onClick={() => void ask(s)}>
              {s}
            </button>
          ))}
        </div>
      ) : (
        <div className="ask-log" aria-live="polite">
          {turns.map((t, i) => (
            <div key={i} className={`ask-turn ${t.role}`}>
              {t.text ? <div className="ask-text">{t.text}</div> : null}
              {t.status ? <div className="ask-status muted sm">{t.status}…</div> : null}
              {t.error ? <div className="ask-error sm">{t.error}</div> : null}
            </div>
          ))}
          <div ref={end} />
        </div>
      )}
      <form className="ask-box" onSubmit={submit}>
        <textarea
          className="fld"
          rows={2}
          maxLength={2000}
          placeholder="Ask about calls, quotations, projects, money, next month…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          disabled={busy}
        />
        {busy ? (
          <button type="button" className="btn ghost" onClick={() => stop.current?.abort()}>
            Stop
          </button>
        ) : (
          <button type="submit" className="btn" disabled={!draft.trim()}>
            Ask
          </button>
        )}
      </form>
      {turns.length > 0 && !busy ? (
        <button type="button" className="btn ghost sm ask-new" onClick={() => setTurns([])}>
          New chat
        </button>
      ) : null}
    </div>
  );
}
