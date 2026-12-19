import { E2E_PASSWORD, PEOPLE } from '../support/world';
import { expect, expectNoErrorScreen, signInThroughForm, test } from '../support/fixtures';

test.describe('Studio sign-in', () => {
  test('Owner signs in with mobile and password and lands in the studio', async ({ page }) => {
    await signInThroughForm(page, 'owner');
    await expect(page).toHaveURL(/\/studio/);
    await expectNoErrorScreen(page);
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Omkar/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Your studio' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /set your studio up/i })).toHaveCount(0);
  });

  test('Wrong password is refused with a message, and nobody is signed in', async ({ page }) => {
    await page.goto('/studio-sign-in');
    await page.getByRole('radio', { name: /^Sales/ }).click();
    await page.getByRole('button', { name: /^Continue as/ }).click();
    await page.locator('#studio-phone').fill(PEOPLE.salesRep.mobile);
    await page.locator('#studio-password').fill(`${E2E_PASSWORD}x`);
    await page.getByRole('button', { name: /^Sign in/ }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page).toHaveURL(/studio-sign-in/);
  });

  test('Sales rep signs in and lands in the studio', async ({ page }) => {
    await signInThroughForm(page, 'salesRep');
    await expect(page).toHaveURL(/\/studio/);
    await expectNoErrorScreen(page);
  });

  test('Designer signs in and lands in the studio', async ({ page }) => {
    await signInThroughForm(page, 'designer');
    await expect(page).toHaveURL(/\/studio/);
    await expectNoErrorScreen(page);
  });

  test('Accounts signs in through the "not your role" prompt', async ({ page }) => {
    await signInThroughForm(page, 'accounts');
    await expect(page).toHaveURL(/\/studio/);
    await expectNoErrorScreen(page);
  });

  test('Signed-out visitor to /studio is sent to sign in', async ({ page }) => {
    await page.goto('/studio/clients');
    await expect(page).toHaveURL(/sign-in/);
  });
});
