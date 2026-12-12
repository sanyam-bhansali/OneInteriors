import { LEADS } from '../support/world';
import { expect, expectNoErrorScreen, test } from '../support/fixtures';
import { generatePdf, openLead, openLeadQuote } from '../support/quote';

/* Quotations. Qadir (seeded, the owner's lead) is quoted here, sent (R1) and
   marked sales final; 04-projects converts him into a project. */
const Q = LEADS.toQuote.name;

test.describe('Quotations', () => {
  test('Quotations home opens with the builder and the at-a-glance numbers', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/quotations');
    await expectNoErrorScreen(page);
    await expect(page.getByRole('region', { name: 'Quotations at a glance' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Build the/ })).toBeVisible();
    await expect(page.getByText('Opens once your rates are confirmed')).toHaveCount(0);
  });

  test('New quotation from a lead opens the builder already filled from the lead', async ({ as }) => {
    const page = await as('owner');
    await openLeadQuote(page, Q);
    await expect(page.getByRole('textbox', { name: 'Client name' })).toHaveValue(Q);
    await expect(page.getByRole('combobox', { name: 'Configuration' })).toHaveValue(/3/);
    const total = page.getByRole('region', { name: 'Quotation' }).getByText(/Quotation · ₹[\d,]+/);
    await expect(total).toBeVisible();
    await expect(total).not.toHaveText(/₹0\b/);
    await expect(page.getByRole('cell', { name: 'Kitchen', exact: true })).toBeVisible();
  });

  test('Builder will not send a quotation without a category', async ({ as }) => {
    const page = await as('owner');
    await openLeadQuote(page, Q);
    await expect(page.getByRole('combobox', { name: 'Category' })).toHaveValue('');
    await expect(page.getByText('Needed before you send it')).toBeVisible();
  });

  test('Builder: a custom room can be added', async ({ as }) => {
    const page = await as('owner');
    await openLeadQuote(page, Q);
    await page.getByRole('textbox', { name: 'Add custom room' }).fill('E2E Pooja room');
    await page.getByRole('button', { name: 'Add the room' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'E2E Pooja room' }).first()).toBeVisible();
  });

  test('Builder: a line added from the product master changes the total and is saved', async ({ as }) => {
    const page = await as('owner');
    await openLeadQuote(page, Q);
    const total = page.getByRole('region', { name: 'Quotation' }).getByText(/Quotation · ₹[\d,]+/);
    const before = await total.textContent();
    await page.getByRole('combobox', { name: 'Room for the new line' }).selectOption({ label: 'Kitchen' });
    await page.getByRole('textbox', { name: 'W (mm)' }).fill('1200');
    await page.getByRole('textbox', { name: 'H (mm)' }).fill('900');
    await expect(page.getByText(/Line amount: ₹[1-9]/)).toBeVisible();
    await page.getByRole('button', { name: '+ Add line' }).click();
    await expect(total).not.toHaveText(before ?? '');
    const after = await total.textContent();
    await expect(page.getByRole('status').filter({ hasText: /Saved/ })).toBeVisible();
    await page.reload();
    await expect(total).toHaveText(after ?? '');
  });

  test('Generate PDF: picks a category, opens the printable quotation and records R1', async ({ as }) => {
    const page = await as('owner');
    await openLeadQuote(page, Q);
    await page.getByRole('combobox', { name: 'Category' }).selectOption('Premium');
    await expect(page.getByRole('status').filter({ hasText: /Saved/ })).toBeVisible();
    const print = await generatePdf(page);
    await expect(print).toHaveURL(/\/print$/);
    await expect(print.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
    await expect(print.getByRole('region', { name: 'Cover' })).toContainText(`Prepared for ${Q}`);
    await expect(print.getByRole('region', { name: 'Quotation' })).toContainText(`Client Name: ${Q}`);
    await print.close();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Revisions sent' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: /R1.*sent/ }).first()).toBeVisible();
  });

  test('Sales Final: the client’s revision is marked with notes for design', async ({ as }) => {
    const page = await as('owner');
    await openLeadQuote(page, Q);
    await page.getByRole('button', { name: 'Mark as sales final' }).click();
    const mark = page.getByRole('button', { name: /^Mark R\d+ as sales final/ });
    await expect(mark).toBeDisabled();
    await page.getByRole('textbox', { name: 'Notes for the design team (required)' }).fill('E2E: client wants a white kitchen and a pooja unit.');
    await mark.click();
    await expect(page.getByText(/No sales final yet/)).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(/Sales final/i).first()).toBeVisible();
    await expect(page.getByText(/No sales final yet/)).toHaveCount(0);
  });

  test('The lead shows its quotation, and the timeline says it was started', async ({ as }) => {
    const page = await as('owner');
    await openLead(page, Q);
    await expect(page.getByText(/Quotation 20\d\d-\d+ started/)).toBeVisible();
    await page.getByRole('tab', { name: 'Floor plan & quotations' }).click();
    await expect(page.getByRole('tabpanel')).toContainText(/20\d\d-\d+/);
  });

  test('Quotation builder page: a quotation for someone new opens filled', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/quotations/first');
    await expect(page.getByRole('heading', { level: 1, name: 'Quotation builder' })).toBeVisible();
    await page.getByRole('textbox', { name: /^Client name/ }).fill('Nisha Newquote');
    await page.getByRole('textbox', { name: 'Mobile' }).fill('9000000301');
    await page.getByRole('button', { name: /^Build quotation/ }).click();
    await page.waitForURL(/\/studio\/quotations\/c[a-z0-9]+$/);
    await expect(page.getByRole('heading', { level: 1, name: /Nisha Newquote/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Quotation' }).getByText(/Quotation · ₹[1-9][\d,]*/)).toBeVisible();
  });

  test('Product master opens with the studio’s rates', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/products');
    await expectNoErrorScreen(page);
    await expect(page.getByText('Base cabinets').first()).toBeVisible();
  });
});
