import { expect, type Page } from '@playwright/test';

/** Open a lead by name from the leads list (board view). */
export async function openLead(page: Page, name: string): Promise<string> {
  await page.goto('/studio/clients');
  const list = page.getByRole('tab', { name: 'List' });
  await list.click();
  await expect(list).toHaveAttribute('aria-selected', 'true');
  await page.waitForLoadState('networkidle');
  const href = await page.getByRole('link', { name: new RegExp(`^${name}`) }).first().getAttribute('href');
  await page.goto(new URL(href!, page.url()).toString());
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return page.url().replace(/\?.*$/, '');
}

/** The lead's first quotation, opening one from the lead if it has none. Returns the builder URL. */
export async function openLeadQuote(page: Page, name: string): Promise<string> {
  await openLead(page, name);
  await page.getByRole('tab', { name: 'Floor plan & quotations' }).click();
  const existing = page.getByRole('tabpanel').getByRole('link', { name: /20\d\d-\d+/ }).first();
  if (await existing.isVisible().catch(() => false)) await existing.click();
  else await page.getByRole('button', { name: '+ New quotation' }).click();
  await page.waitForURL(/\/studio\/quotations\/c[a-z0-9]+$/);
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(name) })).toBeVisible();
  return page.url();
}

/** Generate PDF: opens the print page in a new tab (closed here) and issues the next revision. */
export async function generatePdf(page: Page): Promise<Page> {
  const [popup] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('button', { name: 'Generate PDF' }).click()]);
  await popup.waitForLoadState();
  return popup;
}
