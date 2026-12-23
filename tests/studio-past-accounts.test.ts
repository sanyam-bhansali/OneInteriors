import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fyLabel, gstInside, invoiceBody, ledgerCsv, ledgerRows, ledgerTotals, pastPrefix, type QuoteLine } from '@/modules/studio-past/rules';
import { seatsUsed } from '@/modules/studio/team-rules';
import { PAST_ACCOUNTS, PAST_HOME, mayOpen } from '@/modules/studio/surfaces';
import { appsFor } from '@/modules/studio/apps';
import type { MemberRole } from '@/modules/studio/roles';

/*
 * The records portal's Accounts tab and its separation from the studio
 * software (owner, 19 Dec 2026): "it shouldn't interfere with any of the
 * studio software data".
 */

const L = (item: string, amountPaise: number): QuoteLine => ({ room: 'Kitchen', item, unit: 'sq ft', qty: 10, ratePaise: 100000, amountPaise });
const pay = (position: number, amountPaise: number, paidOn: string | null, invoiceNumber: string | null = null, issuedOn: string | null = null) => ({ position, amountPaise, paidOn, invoiceNumber, issuedOn });

/* A Manufacturing client, Rs 2,36,000 in two payments; a Design Only client in one. */
const MFG = {
  id: 'p1',
  clientName: 'Client B',
  receivedPaise: 2_36_000_00,
  quoteLines: [L('Wardrobe', 1_20_000_00), L('Kitchen', 80_000_00)],
  quoteTotalPaise: 2_36_000_00,
  quoteTaxablePaise: 2_00_000_00,
  payments: [pay(1, 1_00_000_00, '2025-03-31', 'HPLR/26-27/0001', '2026-12-19'), pay(2, 1_36_000_00, '2025-04-01')],
};
const DESIGN = { id: 'p2', clientName: 'Client A', receivedPaise: 50_000_00, quoteLines: [], quoteTotalPaise: null, quoteTaxablePaise: null, payments: [pay(1, 50_000_00, null)] };

describe('the Accounts tab', () => {
  it('names the financial year from the day received (April to March)', () => {
    expect(fyLabel('2025-03-31')).toBe('2024-25');
    expect(fyLabel('2025-04-01')).toBe('2025-26');
    expect(fyLabel('2099-12-01')).toBe('2099-00');
  });

  it('lists every payment oldest first, undated last, with the invoice figures', () => {
    const rows = ledgerRows([DESIGN, MFG]);
    expect(rows.map((r) => [r.clientName, r.position, r.fy])).toEqual([
      ['Client B', 1, '2024-25'],
      ['Client B', 2, '2025-26'],
      ['Client A', 1, null],
    ]);
    /* The ledger's GST is the invoice's own, to the paisa (the last payment takes the remainders). */
    for (const r of rows.filter((x) => x.projectId === 'p1')) {
      const body = invoiceBody(MFG, MFG.payments, r.position);
      if (!body.ok) throw new Error(body.error);
      expect([r.taxablePaise, r.cgstPaise, r.sgstPaise]).toEqual([body.gst.taxablePaise, body.gst.cgstPaise, body.gst.sgstPaise]);
      expect(r.taxablePaise + r.cgstPaise + r.sgstPaise).toBe(r.amountPaise);
    }
    expect(rows[0]!.invoiceNumber).toBe('HPLR/26-27/0001');
    expect(rows[0]!.issuedOn).toBe('2026-12-19');
    expect(rows[2]!.taxablePaise).toBe(gstInside(50_000_00).taxablePaise);
  });

  it('flags a Manufacturing payment that cannot be invoiced, and still shows its GST', () => {
    const rows = ledgerRows([{ ...MFG, quoteLines: [], quoteTotalPaise: null }]);
    expect(rows.every((r) => r.problem !== null)).toBe(true);
    expect(rows[0]!.taxablePaise).toBe(gstInside(1_00_000_00).taxablePaise);
  });

  it('totals by financial year; payments without a day last', () => {
    const t = ledgerTotals(ledgerRows([DESIGN, MFG]));
    expect(t.map((x) => [x.fy, x.payments, x.invoiced, x.amountPaise])).toEqual([
      ['2024-25', 1, 1, 1_00_000_00],
      ['2025-26', 1, 0, 1_36_000_00],
      [null, 1, 0, 50_000_00],
    ]);
    const all = t.reduce((a, x) => a + x.taxablePaise + x.cgstPaise + x.sgstPaise, 0);
    expect(all).toBe(2_86_000_00);
  });

  it('downloads as a CSV the CA can open, names with commas quoted', () => {
    const csv = ledgerCsv(ledgerRows([{ ...DESIGN, clientName: 'Shah, Mrs "K"' }]));
    const [head, row] = csv.split('\r\n');
    expect(head).toBe('Received on,Financial year,Client,Kind,Payment,Amount received,Taxable value,CGST 9%,SGST 9%,Invoice no.,Invoice date');
    expect(row).toBe(',,"Shah, Mrs ""K""",Design Only,1 of 1,50000.00,42372.88,3813.56,3813.56,,');
  });
});

describe('two tabs: Projects and Accounts', () => {
  const PAST_ONLY: MemberRole = { role: 'ACCOUNTS', status: 'ACTIVE', pastOnly: true, fullSoftware: true, id: 'a1' };
  const OWNER: MemberRole = { role: 'OWNER', status: 'ACTIVE', fullSoftware: true, id: 'o1' };

  it('a Projects only member opens both, and only those', () => {
    expect(mayOpen(PAST_ONLY, PAST_ACCOUNTS)).toBe(true);
    expect(mayOpen(PAST_ONLY, `${PAST_ACCOUNTS}/export`)).toBe(true);
    const past = appsFor(PAST_ONLY);
    expect(past.map((a) => a.key)).toEqual(['past']);
    expect(past[0]!.tabs.map((t) => [t.label, t.href])).toEqual([
      ['Projects', PAST_HOME],
      ['Accounts', PAST_ACCOUNTS],
    ]);
  });

  it('beside the live Projects app, only the first tab says "records"', () => {
    const past = appsFor(OWNER).find((a) => a.key === 'past')!;
    expect(past.tabs.map((t) => t.label)).toEqual(['Projects · records', 'Accounts']);
  });
});

describe('apart from the studio software', () => {
  it('numbers its invoices in its own series and its own table', () => {
    expect(pastPrefix('HPL')).toBe('HPLR');
    const store = readFileSync('src/modules/studio-past/store.ts', 'utf8');
    expect(store).not.toMatch(/\.studioInvoice\./);
    expect(store).toContain('tx.studioPastInvoice.create(');
    /* It writes no live table: only its own three and the audit log. */
    const writes = [...store.matchAll(/\b(?:prisma|tx)\.(\w+)\s*\.(?:create|createMany|update|updateMany|upsert|delete|deleteMany)\(/g)].map((m) => m[1]);
    expect(new Set(writes)).toEqual(new Set(['studioPastProject', 'studioPastPayment', 'studioPastInvoice', 'auditLog']));
  });

  it("its migration adds only new tables and one member flag; the live invoices' table is untouched", () => {
    const sql = readFileSync('prisma/migrations/20261219100000_past_projects/migration.sql', 'utf8');
    expect(sql).not.toContain('studio_invoices');
    expect([...sql.matchAll(/ALTER TABLE "(\w+)" (?:ADD|ALTER|DROP) COLUMN/g)].map((m) => m[1])).toEqual(['studio_members']);
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE FROM|INSERT INTO|DROP TABLE|TRUNCATE)\b/im);
  });

  it('prints no SAC code on its invoices (owner, 19 Dec 2026)', () => {
    const page = readFileSync('src/app/studio/past/[id]/invoice/[n]/page.tsx', 'utf8');
    expect(page).not.toMatch(/SAC|\.sac\b/);
  });

  it('a Projects only member uses no seat', () => {
    expect(seatsUsed([{ status: 'ACTIVE' }, { status: 'ACTIVE', pastOnly: true }, { status: 'INVITED' }])).toBe(1);
  });
});
