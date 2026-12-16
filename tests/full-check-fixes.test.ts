import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatBalanceINR } from '@/lib/money';
import { route } from '@/lib/host';
import { HOME_WORDS, AFTERCARE_WORDS, STAGE_WORDS, labelIn } from '@/modules/app/client-words';
import { STAGE_SHORT } from '@/modules/app/project-view';
import { SERVICE_LABEL } from '@/modules/aftercare/rules';
import { moneyFromLedger } from '@/modules/portal/money-locker-view';
import { extraOverpaid, type ExtraPaid } from '@/modules/project/change-order-rules';
import { isSnagsClosedStep } from '@/modules/project/lifecycle-rules';
import { ledger, type LedgerRowInput } from '@/modules/project/payment-ledger';
import { moneyDue } from '@/modules/project/statement-rules';
import { checkDesignTick } from '@/modules/studio-design/rules';
import { typedPhoneError } from '@/modules/studio-practice/capture-fields';

/** What the full check of 16 Dec 2026 found, so it stays fixed. */

const row = (id: string, stageIndex: number, amountPaise: number): LedgerRowInput => ({
  id,
  stageIndex,
  amountPaise,
  receivedOn: '2026-11-01',
  mode: 'UPI',
  receiptDocumentId: null,
  correctsId: null,
  recordedAt: '2026-11-01T10:00:00Z',
  customerConfirmedAt: '2026-11-02T10:00:00Z',
  disputedAt: null,
  backfilled: false,
});
const stages = [
  { label: 'At booking', pct: 50, amountPaise: 50_000_000 },
  { label: 'Carcass', pct: 45, amountPaise: 45_000_000 },
  { label: 'Handover', pct: 5, amountPaise: 5_000_000 },
];

describe('the client’s next payment', () => {
  it('takes off what they already paid on it', () => {
    const m = moneyFromLedger(ledger(stages, [], [row('a', 0, 50_000_000), row('b', 1, 20_000_000)]), null)!;
    expect(m.next!.amountPaise).toBe(25_000_000);
    expect(m.laterPaise).toBe(5_000_000);
    expect(m.paidPaise + m.next!.amountPaise + m.laterPaise).toBe(m.contractPaise);
    /* The plan itself keeps the full amount. */
    expect(m.stages[1]!.amountPaise).toBe(45_000_000);
  });
});

describe('money due asks for approved extra work now', () => {
  const l = ledger(stages, [{ deltaPaise: 2_000_000, stageIndex: null }], [row('a', 0, 50_000_000)]);
  const due = (extras: { openPaise: number; stageIndex: number }[]) => moneyDue([{ id: 'p', label: 'Site', customer: 'C', ledger: l, extras }]).rows[0]!;
  it('adds it to the stage being asked for', () => {
    expect(due([{ openPaise: 2_000_000, stageIndex: 2 }])).toMatchObject({ nextStage: 'Carcass', nextDuePaise: 47_000_000, extraDuePaise: 2_000_000 });
  });
  it('never twice when it already sits on that stage', () => {
    expect(due([{ openPaise: 2_000_000, stageIndex: 1 }])).toMatchObject({ nextDuePaise: 45_000_000, extraDuePaise: 0 });
  });
});

describe('a payment on extra work', () => {
  const paid = (openPaise: number) => ({ openPaise }) as ExtraPaid;
  it('is refused above what it owes', () => {
    expect(extraOverpaid(paid(100_00), 100_00)).toBeNull();
    expect(extraOverpaid(paid(100_00), 100_01)).toContain('₹100');
    expect(extraOverpaid(paid(0), 1)).toContain('paid in full');
  });
  it('leaves a bad amount to the payment’s own check', () => expect(extraOverpaid(paid(1), null)).toBeNull());
});

describe('total, paid and balance', () => {
  it('add up on paper to the rupee', () => {
    /* 1000.60 less 500.80 is 499.80: cut on its own it reads 499, and 1000 less 500 is 500. */
    expect(formatBalanceINR(100_060, 50_080, 49_980)).toBe('₹500');
    expect(formatBalanceINR(100_000, 50_000, 50_000)).toBe('₹500');
  });
  it('a balance that is something else prints as it is', () => expect(formatBalanceINR(100_000, 50_000, 70_000)).toBe('₹700'));
});

describe('steps that say something happened', () => {
  it('"snags closed" steps are the ones that wait for open snags', () => {
    expect(isSnagsClosedStep(' Snag list closed')).toBe(true);
    expect(isSnagsClosedStep('Final snags closed')).toBe(true);
    expect(isSnagsClosedStep('Provisional handover')).toBe(false);
  });
  const step = { done: false, inScope: true, needsDocument: false, label: 'Design approved', responsible: 'CLIENT' };
  const open = { open: true } as Parameters<typeof checkDesignTick>[1];
  it('a client’s approval needs a word on how they agreed', () => {
    expect(checkDesignTick(step, open, false).ok).toBe(false);
    expect(checkDesignTick(step, open, false, 'On a call').ok).toBe(true);
    expect(checkDesignTick({ ...step, responsible: 'DESIGNER' }, open, false).ok).toBe(true);
  });
  it('"Agreement signed" needs the agreement', () => {
    const agreement = { ...step, label: 'Agreement signed' };
    expect(checkDesignTick(agreement, open, false, 'On a call').ok).toBe(false);
    expect(checkDesignTick(agreement, open, true).ok).toBe(true);
    expect(checkDesignTick(agreement, open, false, '', true).ok).toBe(true);
  });
});

describe('a lead’s number typed by hand', () => {
  it.each(['', '98220 41736', '098220 41736', '+91 98220 41736', '+971 50 123 4567', '020 2567 1234'])('%s is fine', (n) => expect(typedPhoneError(n)).toBeNull());
  it.each(['12345', '98abc45678', '98220417369822041736'])('%s is refused', (n) => expect(typedPhoneError(n)).not.toBeNull());
});

describe('the client app’s addresses and words', () => {
  it('"Your home’s story" opens on the client app', () => {
    const env = { APP_HOST: 'app.example.in', STUDIO_HOST: 'studio.example.in', PUBLIC_HOST: 'example.in', CUSTOMER_PROJECTS_LIVE: '1' };
    expect(route('app.example.in', '/app/story', env)).toEqual({ kind: 'next' });
  });
  it('Home names the stages as the rest of the app does', () => {
    expect(Object.fromEntries(Object.entries(STAGE_WORDS).map(([k, v]) => [k, v.en]))).toEqual(STAGE_SHORT);
  });
  it.each([
    ['Home', HOME_WORDS],
    ['Warranty', AFTERCARE_WORDS],
  ])('%s: every {name} is in all three languages', (_, words) => {
    const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const w of Object.values(words as Record<string, { en: string; hi: string; mr: string }>)) {
      expect(slots(w.hi)).toEqual(slots(w.en));
      expect(slots(w.mr)).toEqual(slots(w.en));
    }
  });
  it('every kind of service visit is translated', () => {
    for (const label of Object.values(SERVICE_LABEL)) expect(labelIn('hi', label)).not.toMatch(/^[\x20-\x7e]+$/);
  });
});

describe('the closure', () => {
  it('starts from the design final with the project’s GST', () => {
    expect(readFileSync('src/modules/project/closure.ts', 'utf8')).toContain('design.designTotalPaise + fromDb(p.gstPaise)');
  });
});
