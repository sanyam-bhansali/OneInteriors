import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, expect, type Browser, type Page } from '@playwright/test';
import { E2E_PASSWORD, PEOPLE, type PersonKey } from './world';

/**
 * `as(person)` — a page signed in as one of the made-up studio's team.
 *
 * The first time a run needs someone, they sign in through the real studio
 * sign-in (role card → mobile → password), exactly as the team does; the
 * session is kept for the rest of the run, so later scenarios start already
 * signed in. The sign-in itself has its own scenarios (01-sign-in.spec.ts).
 */
const AUTH_DIR = join(__dirname, '..', '.results', 'auth');

/** The role card a person picks on /studio-sign-in. */
const CARD: Record<string, RegExp> = {
  OWNER: /Owner \/ admin/,
  SALES: /^Sales/,
  DESIGNER: /^Designer/,
  ACCOUNTS: /Owner \/ admin/, // no card of their own: the form then offers "Sign in as Accounts"
  SUPERVISOR: /Owner \/ admin/,
};

export async function signInThroughForm(page: Page, key: PersonKey, password = E2E_PASSWORD): Promise<void> {
  const p = PEOPLE[key];
  await page.goto('/studio-sign-in');
  await page.getByRole('radio', { name: CARD[p.role] }).first().click();
  await page.getByRole('button', { name: /^Continue as/ }).click();
  const viaPhone = page.getByRole('radio', { name: 'Mobile number' });
  if (await viaPhone.isVisible().catch(() => false)) await viaPhone.click();
  await page.locator('#studio-phone').fill(p.mobile);
  await page.locator('#studio-password').fill(password);
  await page.getByRole('button', { name: /^Sign in/ }).click();
  /* Picked a card that is not their role (accounts, supervisor): the form
     says so and offers their real one. */
  const real = page.getByRole('button', { name: /^Sign in as / });
  /* Signed in: a "Welcome back" screen with a link to their home. */
  const open = page.getByRole('link', { name: /^Open / });
  const never = new Promise<never>(() => {});
  const first = await Promise.race([
    real.waitFor({ timeout: 45_000 }).then(() => 'mismatch' as const, () => never),
    open.first().waitFor({ timeout: 45_000 }).then(() => 'welcome' as const, () => never),
    page.waitForURL((u) => !/sign-in/.test(u.pathname), { timeout: 45_000 }).then(() => 'away' as const, () => never),
  ]);
  if (first === 'mismatch') await real.click();
  if (first !== 'away') {
    await open.first().waitFor({ timeout: 45_000 });
    await open.first().click();
  }
  await page.waitForURL((u) => !/sign-in/.test(u.pathname), { timeout: 45_000 });
}

async function sessionFor(browser: Browser, key: PersonKey): Promise<string> {
  mkdirSync(AUTH_DIR, { recursive: true });
  const file = join(AUTH_DIR, `${key}.json`);
  if (existsSync(file)) return file;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInThroughForm(page, key);
  await ctx.storageState({ path: file });
  await ctx.close();
  return file;
}

type Fixtures = { as: (key: PersonKey) => Promise<Page> };

export const test = base.extend<Fixtures>({
  as: async ({ browser }, provide) => {
    const opened: { close: () => Promise<void> }[] = [];
    await provide(async (key) => {
      const ctx = await browser.newContext({ storageState: await sessionFor(browser, key) });
      opened.push(ctx);
      return ctx.newPage();
    });
    for (const c of opened) await c.close();
  },
});

export { expect };

/** Fails the scenario if the page shows the app's error screen or a 404/500. */
export async function expectNoErrorScreen(page: Page): Promise<void> {
  await expect(page.locator('body')).not.toContainText(/Something went wrong|Application error|This page could not be found|Internal Server Error/i);
}
