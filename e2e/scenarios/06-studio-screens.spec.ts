import { expect, expectNoErrorScreen, test } from '../support/fixtures';
import type { PersonKey } from '../support/world';

/* Every main studio screen opens for the person who uses it, without the
   error screen. Cheap, and the first thing to catch a page that throws on
   real data after a change. */
const SCREENS: { who: PersonKey; path: string; name: string }[] = [
  { who: 'owner', path: '/studio/home', name: 'Owner home' },
  { who: 'owner', path: '/studio/calendar', name: 'Calendar' },
  { who: 'owner', path: '/studio/chats', name: 'Chats' },
  { who: 'owner', path: '/studio/documents', name: 'Documents' },
  { who: 'owner', path: '/studio/payments', name: 'Accounts & Finance' },
  { who: 'owner', path: '/studio/people', name: 'Vendors and crews' },
  { who: 'owner', path: '/studio/settings', name: 'Settings' },
  { who: 'owner', path: '/studio/settings/payments', name: 'Settings: payment stages' },
  { who: 'owner', path: '/studio/clients/analytics', name: 'Lead analytics' },
  { who: 'owner', path: '/studio/projects/design', name: 'Projects: design overview' },
  { who: 'salesHead', path: '/studio/home', name: 'Sales head home' },
  { who: 'salesHead', path: '/studio/clients/pool', name: 'Sales head pool' },
  { who: 'salesRep', path: '/studio/home', name: 'Sales rep home' },
  { who: 'designer', path: '/studio/home', name: 'Designer home' },
  { who: 'designer', path: '/studio/projects', name: 'Designer projects' },
  { who: 'designHead', path: '/studio/projects/design', name: 'Design head: design overview' },
  { who: 'accounts', path: '/studio/home', name: 'Accounts home' },
];

test.describe('Studio screens', () => {
  for (const s of SCREENS) {
    test(`${s.name} opens (${s.who})`, async ({ as }) => {
      const page = await as(s.who);
      const r = await page.goto(s.path);
      expect(r?.status(), `${s.path} answered ${r?.status()}`).toBeLessThan(400);
      await expectNoErrorScreen(page);
      await expect(page).not.toHaveURL(/sign-in/);
    });
  }
});

test.describe('Who sees what', () => {
  test('Sales rep cannot open the projects board', async ({ as }) => {
    const page = await as('salesRep');
    await page.goto('/studio/projects');
    await expect(page.getByRole('heading', { level: 1, name: /^Projects \d/ })).toHaveCount(0);
  });

  test('Designer cannot open the leads pool', async ({ as }) => {
    const page = await as('designer');
    await page.goto('/studio/clients/pool');
    await expect(page.getByRole('heading', { level: 1, name: /pool/i })).toHaveCount(0);
  });

  test('Studio pages need a studio sign-in (a customer is refused)', async ({ page }) => {
    await page.goto('/studio/clients');
    await expect(page).toHaveURL(/sign-in/);
  });
});
