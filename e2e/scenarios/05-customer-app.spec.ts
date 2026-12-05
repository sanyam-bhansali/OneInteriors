import { CUSTOMER, E2E_PASSWORD, LEADS } from '../support/world';
import { expect, expectNoErrorScreen, test } from '../support/fixtures';
import type { Page } from '@playwright/test';

/* The clients' side: the project app (/app) with mobile + password, and the
   public pages. Qadir's project was started in 04-projects. */

async function appSignIn(page: Page, mobile: string, password = E2E_PASSWORD) {
  await page.goto('/app/sign-in');
  await page.getByLabel('Mobile number').fill(mobile);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.describe('Customer app', () => {
  test('Client app sign-in page opens', async ({ page }) => {
    await page.goto('/app/sign-in');
    await expectNoErrorScreen(page);
    await expect(page.getByRole('heading', { name: 'Good to see you again.' })).toBeVisible();
  });

  test('Client app refuses a wrong password', async ({ page }) => {
    await appSignIn(page, CUSTOMER.mobile, `${E2E_PASSWORD}x`);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/app\/sign-in/);
  });

  test('Client signs in to the app with mobile and password', async ({ page }) => {
    await appSignIn(page, CUSTOMER.mobile);
    await page.waitForURL((u) => !u.pathname.startsWith('/app/sign-in'));
    await expectNoErrorScreen(page);
  });

  test('Client sees the project the studio started for them', async ({ page }) => {
    await appSignIn(page, LEADS.toQuote.mobile);
    await page.waitForURL((u) => !u.pathname.startsWith('/app/sign-in'));
    await page.goto('/app/home');
    await expectNoErrorScreen(page);
    await expect(page.getByText(/E2E Interiors|E2E Heights/).first()).toBeVisible();
    await expect(page.getByText(/Example project/)).toHaveCount(0);
  });

  test('Client project app pages open: payments, locker, chats', async ({ page }) => {
    await appSignIn(page, LEADS.toQuote.mobile);
    await page.waitForURL((u) => !u.pathname.startsWith('/app/sign-in'));
    for (const path of ['/app/project', '/app/locker', '/app/chats']) {
      await page.goto(path);
      await expectNoErrorScreen(page);
    }
  });

  test('Signed-out visitor to the client app sees only the example project', async ({ page }) => {
    await page.goto('/app/home');
    await expect(page.getByText(/Example project/).first()).toBeVisible();
    await expect(page.getByText(/E2E Heights|Qadir/)).toHaveCount(0);
  });
});

test.describe('Public pages', () => {
  test('Home page opens', async ({ page }) => {
    const r = await page.goto('/');
    expect(r?.status()).toBeLessThan(400);
    await expectNoErrorScreen(page);
  });

  test('Studio application page opens', async ({ page }) => {
    const r = await page.goto('/apply');
    expect(r?.status()).toBeLessThan(400);
    await expectNoErrorScreen(page);
  });

  test('Customer quiz opens', async ({ page }) => {
    const r = await page.goto('/quiz');
    expect(r?.status()).toBeLessThan(400);
    await expectNoErrorScreen(page);
  });

  test('Studio enquiry form opens', async ({ page }) => {
    const r = await page.goto('/f/e2e-interiors');
    expect(r?.status()).toBeLessThan(400);
    await expectNoErrorScreen(page);
  });

  test('Item catalogue API answers', async ({ request }) => {
    const r = await request.get('/api/items/catalogue');
    expect(r.ok()).toBeTruthy();
    expect(r.headers()['content-type']).toMatch(/json/);
  });

  test('Studio public API answers for a live studio', async ({ request }) => {
    const r = await request.get('/api/app/v1/studios/e2e-interiors');
    expect(r.status()).toBeLessThan(500);
  });
});
