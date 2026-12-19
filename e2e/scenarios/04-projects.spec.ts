import { LEADS, PEOPLE } from '../support/world';
import { expect, expectNoErrorScreen, test } from '../support/fixtures';
import type { Page } from '@playwright/test';
import { generatePdf, openLead } from '../support/quote';

/* Convert and projects. Qadir was quoted and marked sales final in
   03-quotations; here he is converted, given a designer, his design final is
   made by the designer from the sales final, and his booking advance is
   recorded and invoiced. */
const Q = LEADS.toQuote.name;
const ADDRESS = 'Flat 1203, B wing, Baner Road, Baner';

async function openProject(page: Page, tab?: string): Promise<string> {
  await page.goto('/studio/projects');
  const href = await page.getByRole('link', { name: new RegExp(`^${Q}`) }).first().getAttribute('href');
  const base = new URL(href!, page.url()).toString().replace(/\?.*$/, '');
  await page.goto(base);
  await expect(page.getByRole('tablist', { name: 'Project sections' })).toBeVisible();
  if (tab) {
    await page.goto(`${base}?tab=${tab}`);
    await expect(page.getByRole('tablist', { name: 'Project sections' })).toBeVisible();
  }
  return base;
}

test.describe('Convert', () => {
  test('Convert needs the building name and the property address', async ({ as }) => {
    const page = await as('owner');
    await openLead(page, Q);
    await page.getByRole('button', { name: 'Convert' }).click();
    const dialog = page.getByRole('dialog', { name: `Convert ${Q}` });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /^R1/ })).toBeChecked();
    await expect(dialog.getByRole('button', { name: 'Convert and start project' })).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'Building name' }).fill('E2E Heights');
    await dialog.getByRole('textbox', { name: 'Property address' }).fill('Short');
    await dialog.getByRole('textbox', { name: /^Handover to design/ }).fill('x');
    await expect(dialog.getByRole('button', { name: 'Convert and start project' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  test('Convert starts the project from the sales final and moves the lead to Converted', async ({ as }) => {
    const page = await as('owner');
    await openLead(page, Q);
    await page.getByRole('button', { name: 'Convert' }).click();
    const dialog = page.getByRole('dialog', { name: `Convert ${Q}` });
    await dialog.getByRole('textbox', { name: 'Building name' }).fill('E2E Heights');
    await dialog.getByRole('textbox', { name: 'Property address' }).fill(ADDRESS);
    await dialog.getByRole('textbox', { name: /^Handover to design/ }).fill('3 BHK, white kitchen, pooja unit, possession in March.');
    await dialog.getByRole('button', { name: 'Convert and start project' }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Converted\. The project has started/ })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Converted', { exact: true }).first()).toBeVisible();
    await page.getByRole('tab', { name: 'Floor plan & quotations' }).click();
    await expect(page.getByRole('link', { name: 'Open the project' }).first()).toBeVisible();
  });
});

test.describe('Projects', () => {
  test('Project board shows the new project, its card titled with the client’s full name', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/projects');
    await expectNoErrorScreen(page);
    await expect(page.getByRole('heading', { level: 1, name: /^Projects 1/ })).toBeVisible();
    const card = page.getByRole('list', { name: 'Projects by stage' }).getByRole('listitem', { name: 'Design' }).getByRole('link', { name: new RegExp(`^${Q}`) });
    await expect(card).toBeVisible();
    await expect(page.getByTestId('project-card-client').first()).toHaveText(new RegExp(Q));
  });

  test('Project page opens with the client, the contract value and its sections', async ({ as }) => {
    const page = await as('owner');
    await openProject(page);
    await expectNoErrorScreen(page);
    await expect(page.getByRole('heading', { level: 1, name: /E2E Heights/ })).toBeVisible();
    await expect(page.getByText(/₹[\d,]+ · signed/)).toBeVisible();
    for (const t of [/^Plan/, /^Design/, /^Site log/, /^Snags/, /^Payments/]) await expect(page.getByRole('tab', { name: t })).toBeVisible();
  });

  for (const tab of ['plan', 'log', 'snags', 'crews', 'electrical']) {
    test(`Project tab "${tab}" opens without an error`, async ({ as }) => {
      const page = await as('owner');
      await openProject(page, tab);
      await expectNoErrorScreen(page);
    });
  }

  test('Design tab: the sales handover note reaches design', async ({ as }) => {
    const page = await as('owner');
    await openProject(page, 'design');
    await expect(page.getByRole('region', { name: 'Design', exact: true })).toContainText('white kitchen, pooja unit');
    await expect(page.getByRole('region', { name: 'Design steps' })).toBeVisible();
  });

  test('Design tab: the owner assigns the designer', async ({ as }) => {
    const page = await as('owner');
    await openProject(page, 'design');
    await page.getByRole('combobox', { name: 'Designer' }).selectOption({ label: PEOPLE.designer.name });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: `${PEOPLE.designer.name} is the designer now` })).toBeVisible();
  });

  test('Design tab: a task is added to a design step', async ({ as }) => {
    const page = await as('owner');
    await openProject(page, 'design');
    const add = page.getByRole('textbox', { name: 'Add a task to Site visit', exact: true }).first();
    await add.fill('E2E: carry the laser meter');
    await add.press('Enter');
    await expect(page.getByText('E2E: carry the laser meter')).toBeVisible();
  });

  test('Designer sees the project they were given', async ({ as }) => {
    const page = await as('designer');
    await openProject(page, 'design');
    await expectNoErrorScreen(page);
    await expect(page.getByRole('region', { name: 'Design final' })).toBeVisible();
  });

  test('Design Final: the designer revises from the sales final and Generate PDF makes it the design final', async ({ as }) => {
    const page = await as('designer');
    await openProject(page, 'design');
    await page.getByRole('region', { name: 'Design final' }).getByRole('button', { name: 'Revise from the sales final' }).click();
    await page.waitForURL(/\/studio\/quotations\/c[a-z0-9]+/);
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(`-D · ${Q}`) })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Compare with Sales Final' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save Sales Final' })).toBeDisabled();
    const print = await generatePdf(page);
    await expect(print.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
    await print.close();
    await expect(page.getByRole('link', { name: 'Back to project' })).toBeVisible();
    await openProject(page, 'design');
    await expect(page.getByRole('region', { name: 'Design final' })).toContainText(/-D/);
  });

  test('Payments tab lists the payment stages from the quotation', async ({ as }) => {
    const page = await as('owner');
    await openProject(page, 'payments');
    await expectNoErrorScreen(page);
    await expect(page.getByText('Booking advance').first()).toBeVisible();
    await expect(page.getByText('Project handover').first()).toBeVisible();
  });

  test('Payments: the booking advance is recorded as received', async ({ as }) => {
    const page = await as('owner');
    await openProject(page, 'payments');
    await page.getByRole('button', { name: /Mark a payment received/ }).first().click();
    await page.getByRole('radiogroup', { name: 'How it was paid' }).getByRole('radio', { name: 'UPI' }).check();
    await page.getByRole('textbox', { name: /^Note · only your team/ }).fill('E2E UTR 123456');
    await page.getByRole('button', { name: /^Record ₹[\d,]+ received/ }).click();
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Payments ₹25,000 of ₹[\d,]+ paid/ })).toBeVisible();
  });

  test('Invoice: the tax invoice for the first stage opens with a number', async ({ as }) => {
    const page = await as('owner');
    await openProject(page, 'payments');
    const link = page.getByTestId('invoice-link-1');
    const href = await link.getAttribute('href');
    await page.goto(href!);
    await expectNoErrorScreen(page);
    await expect(page.getByText(/Tax invoice|TAX INVOICE|Invoice/).first()).toBeVisible();
    await expect(page.getByText(/E2E Interiors/).first()).toBeVisible();
    await expect(page.getByText(Q).first()).toBeVisible();
  });

  test('Accounts sees the project’s payments', async ({ as }) => {
    const page = await as('accounts');
    await page.goto('/studio/payments');
    await expectNoErrorScreen(page);
    await expect(page.getByText(new RegExp(`${Q}|E2E Heights`)).first()).toBeVisible();
  });

  test('Expected closing page opens', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/projects');
    await page.getByTestId('expected-closing-link').click();
    await expectNoErrorScreen(page);
  });
});
