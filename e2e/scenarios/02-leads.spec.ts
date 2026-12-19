import { LEADS, PEOPLE, SOCIETY } from '../support/world';
import { expect, expectNoErrorScreen, test } from '../support/fixtures';
import type { Page } from '@playwright/test';

/* The leads board and list (/studio/clients). Seeded: Pallavi (studio pool),
   Sameer (in the society), Ritu (Rohan the rep's own), Tanvi (Shweta's team
   pool). Aarav is added here through the form and quoted/converted later. */

async function openAddForm(page: Page) {
  await page.goto('/studio/clients?add=1');
  await expect(page.getByRole('textbox', { name: 'Name' })).toBeVisible();
}

test.describe('Leads', () => {
  test('Leads board opens with every stage and the seeded leads', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients');
    await expectNoErrorScreen(page);
    await expect(page.getByRole('heading', { level: 1, name: /^Leads/ })).toBeVisible();
    const board = page.getByRole('list', { name: 'Leads by stage' });
    await expect(board.getByRole('listitem', { name: /^New,/ })).toBeVisible();
    await expect(board.getByRole('listitem', { name: /^Converted,/ })).toBeVisible();
    await expect(board.getByRole('link', { name: new RegExp(`^${LEADS.pooled.name}`) })).toBeVisible();
  });

  test('Leads list view shows the leads as rows', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients');
    await page.getByRole('tab', { name: 'List' }).click();
    await expect(page.getByRole('link', { name: LEADS.society.name }).first()).toBeVisible();
    await expectNoErrorScreen(page);
  });

  test('Add a lead with an Indian mobile typed with a 0: saved as the ten digits', async ({ as }) => {
    const page = await as('owner');
    await openAddForm(page);
    await page.getByRole('textbox', { name: 'Name' }).fill(LEADS.added.name);
    await page.getByRole('textbox', { name: 'Phone' }).fill(`0${LEADS.added.mobile}`);
    await page.getByRole('textbox', { name: 'Config' }).fill('3 BHK');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('link', { name: new RegExp(LEADS.added.name) }).first()).toBeVisible();
    await page.getByRole('link', { name: new RegExp(LEADS.added.name) }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: LEADS.added.name })).toBeVisible();
    await expect(page.getByRole('link', { name: LEADS.added.mobile, exact: true })).toBeVisible();
  });

  test('Add a lead with a foreign number: kept with its own country code', async ({ as }) => {
    const page = await as('owner');
    await openAddForm(page);
    await page.getByRole('textbox', { name: 'Name' }).fill('Fiona Foreign');
    await page.getByRole('textbox', { name: 'Phone' }).fill('+44 7700 900123');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('link', { name: /Fiona Foreign/ }).first().click();
    await expect(page.getByRole('link', { name: '+447700900123' })).toBeVisible();
  });

  test('Add a lead with a number already on the list: warned, and added only when ticked', async ({ as }) => {
    /* KNOWN BUG, found by this scenario on 3 Dec 2026: after the "already has
       that number" warning the form has emptied Name and Phone (React 19 resets
       a form after its action; Board.tsx AddClient uses uncontrolled inputs),
       so "add anyway" fails with "Please fill out this field". When it is
       fixed this scenario reports "fixed": delete this test.fail line then. */
    test.fail(true, 'Add-a-client form empties Name and Phone after the duplicate warning');
    const page = await as('owner');
    await openAddForm(page);
    await page.getByRole('textbox', { name: 'Name' }).fill('Duplicate Dinesh');
    await page.getByRole('textbox', { name: 'Phone' }).fill(LEADS.pooled.mobile);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText(new RegExp(`${LEADS.pooled.name} already has that number`))).toBeVisible();
    await page.getByRole('checkbox', { name: /Different person/ }).check();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('link', { name: /Duplicate Dinesh/ }).first()).toBeVisible();
  });

  test('Add a lead needs a name', async ({ as }) => {
    const page = await as('owner');
    await openAddForm(page);
    await page.getByRole('textbox', { name: 'Phone' }).fill('9000000299');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('link', { name: /9000000299/ })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Name' })).toBeVisible();
  });

  test('Lead page opens with its details, next step and assignment box', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients');
    await page.getByRole('link', { name: new RegExp(`^${LEADS.pooled.name}`) }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: LEADS.pooled.name })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Next step' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Who has this lead' })).toBeVisible();
    await expectNoErrorScreen(page);
  });

  test('Internal note on a lead is saved and shown', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients');
    await page.getByRole('link', { name: new RegExp(`^${LEADS.pooled.name}`) }).first().click();
    await page.getByRole('textbox', { name: 'Add internal note' }).fill('E2E note: wants a modular kitchen');
    await page.getByRole('button', { name: 'Add internal note' }).click();
    await expect(page.locator('#notes').getByText('E2E note: wants a modular kitchen')).toBeVisible();
    await page.reload();
    await expect(page.locator('#notes').getByText('E2E note: wants a modular kitchen')).toBeVisible();
  });

  test('Global search finds a lead by phone', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/home');
    await page.getByRole('button', { name: /^Search/ }).click();
    const box = page.getByRole('combobox', { name: 'Search everything' }).or(page.getByRole('textbox', { name: 'Search everything' })).or(page.getByRole('searchbox', { name: 'Search everything' }));
    await box.first().fill(LEADS.repOwn.mobile.slice(-6));
    await expect(page.getByText(LEADS.repOwn.name).first()).toBeVisible();
  });

  test('Import CSV: pasted rows are checked, then added as leads', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/import');
    await expect(page.getByRole('heading', { level: 1, name: 'Import a CSV' })).toBeVisible();
    await page.getByText('Or paste the rows instead').click();
    await page.getByRole('textbox').last().fill(`Name,Phone,Society\n${LEADS.imported.name},${LEADS.imported.mobile},Baner Heights\n`);
    const next = page.getByRole('button', { name: /^(Read|Use|Next|Continue|Check)/ }).first();
    if (await next.isVisible().catch(() => false)) await next.click();
    const where = page.getByRole('combobox', { name: /Where did these leads come from/ });
    await where.selectOption({ index: 1 });
    await page.getByRole('button', { name: /^Add \d+/ }).click();
    await expect(page.getByText(/added|Added/).first()).toBeVisible();
    await page.goto('/studio/clients');
    await expect(page.getByRole('link', { name: new RegExp(LEADS.imported.name) }).first()).toBeVisible();
  });

  test('Sales rep sees their own lead but not another rep’s', async ({ as }) => {
    const page = await as('salesRep');
    await page.goto('/studio/clients');
    await expectNoErrorScreen(page);
    await expect(page.getByRole('link', { name: new RegExp(LEADS.repOwn.name) }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: new RegExp(`^${LEADS.added.name}`) })).toHaveCount(0);
  });
});

test.describe('Leads › Pool', () => {
  test('Pool lists the unassigned leads with their pools', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/pool');
    await expectNoErrorScreen(page);
    await expect(page.getByRole('heading', { level: 1, name: /pool/i })).toBeVisible();
    await expect(page.getByRole('link', { name: LEADS.pooled.name })).toBeVisible();
    const pools = page.getByRole('navigation', { name: 'Pools' });
    await expect(pools.getByRole('link', { name: /Studio pool/ })).toBeVisible();
    await expect(pools.getByRole('link', { name: new RegExp(`${PEOPLE.salesHead.name.split(' ')[0]}.*team`) })).toBeVisible();
  });

  test('Pool: a team pool tab shows only that team’s leads', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/pool');
    await page.getByRole('navigation', { name: 'Pools' }).getByRole('link', { name: /team/ }).click();
    await expect(page.getByRole('link', { name: LEADS.teamPool.name })).toBeVisible();
    await expect(page.getByRole('link', { name: LEADS.pooled.name })).toHaveCount(0);
  });

  test('Pool: search by name finds the lead', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/pool');
    await page.getByRole('searchbox', { name: 'Search the pool' }).fill('Pallavi');
    await page.getByRole('searchbox', { name: 'Search the pool' }).press('Enter');
    await expect(page.getByRole('link', { name: LEADS.pooled.name })).toBeVisible();
    await expect(page.getByRole('link', { name: LEADS.society.name })).toHaveCount(0);
  });

  test('Pool: search by society finds the lead', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/pool');
    await page.getByRole('searchbox', { name: 'Search the pool' }).fill('Kalpataru');
    await page.getByRole('searchbox', { name: 'Search the pool' }).press('Enter');
    await expect(page.getByRole('link', { name: LEADS.society.name })).toBeVisible();
    await expect(page.getByRole('link', { name: LEADS.pooled.name })).toHaveCount(0);
  });

  test('Pool: search by phone finds the lead', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/pool');
    await page.getByRole('searchbox', { name: 'Search the pool' }).fill(LEADS.pooled.mobile);
    await page.getByRole('searchbox', { name: 'Search the pool' }).press('Enter');
    await expect(page.getByRole('link', { name: LEADS.pooled.name })).toBeVisible();
    await expect(page.getByRole('link', { name: LEADS.society.name })).toHaveCount(0);
  });

  test('Pool: Filters panel opens', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/pool');
    await page.getByRole('button', { name: 'Filters' }).click();
    await expect(page.getByText(/Save current view as|Source|Stage/).first()).toBeVisible();
    await expectNoErrorScreen(page);
  });

  test('Pool: Assign to… gives a lead to a salesperson and it leaves the pool', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/pool');
    const row = page.getByRole('row', { name: new RegExp(LEADS.pooled.name) });
    await row.getByRole('button', { name: 'Assign to…' }).click();
    await page.getByRole('option', { name: PEOPLE.salesRep.name, exact: true }).click();
    await expect(page.getByRole('link', { name: LEADS.pooled.name })).toHaveCount(0);
    const rep = await as('salesRep');
    await rep.goto('/studio/clients');
    await expect(rep.getByRole('link', { name: new RegExp(`^${LEADS.pooled.name}`) }).first()).toBeVisible();
  });

  test('Pool: Assign to… moves a lead into a team pool', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/pool?pool=studio');
    const row = page.getByRole('row', { name: new RegExp(LEADS.society.name) });
    await row.getByRole('button', { name: 'Assign to…' }).click();
    await page.getByRole('option', { name: `Move to ${PEOPLE.salesHead.name}’s team pool` }).click();
    await page.getByRole('navigation', { name: 'Pools' }).getByRole('link', { name: /team/ }).click();
    await expect(page.getByRole('link', { name: LEADS.society.name })).toBeVisible();
  });

  test('Lead page: Assign gives the lead to a salesperson', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/pool');
    await page.getByRole('link', { name: LEADS.teamPool.name }).click();
    await page.getByRole('combobox', { name: 'Give this lead to' }).selectOption({ label: PEOPLE.salesHead.name });
    await page.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Assigned' })).toBeVisible();
    await page.reload();
    await expect(page.getByText(`Given to ${PEOPLE.salesHead.name}`)).toBeVisible();
  });
});

test.describe('Leads › Societies', () => {
  test('Societies list shows the society with its lead count', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/societies');
    await expectNoErrorScreen(page);
    await expect(page.getByRole('link', { name: SOCIETY.name })).toBeVisible();
  });

  test('Societies: search by name filters the list', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/societies');
    await page.getByRole('textbox', { name: 'Search' }).fill('Kalpataru');
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(page.getByRole('link', { name: SOCIETY.name })).toBeVisible();
    await page.getByRole('textbox', { name: 'Search' }).fill('Nowhere Towers');
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(page.getByRole('link', { name: SOCIETY.name })).toHaveCount(0);
  });

  test('Societies: add a society', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/societies');
    await page.getByRole('button', { name: 'Add a society' }).click();
    await page.getByRole('textbox', { name: 'Society name' }).fill('E2E Green Meadows');
    await page.getByRole('textbox', { name: 'Locality' }).fill('Hinjewadi');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'E2E Green Meadows' })).toBeVisible();
    await page.goto('/studio/clients/societies');
    await expect(page.getByRole('link', { name: 'E2E Green Meadows' })).toBeVisible();
  });

  test('Society page opens and lists its leads', async ({ as }) => {
    const page = await as('owner');
    await page.goto('/studio/clients/societies');
    await page.getByRole('link', { name: SOCIETY.name }).click();
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(SOCIETY.name) })).toBeVisible();
    await expect(page.getByText(LEADS.society.name).first()).toBeVisible();
  });
});
