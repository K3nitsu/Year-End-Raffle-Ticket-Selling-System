import { expect, test } from '@playwright/test';

// These tests need a dedicated test Supabase project (E2E_BASE_URL) with
// seeded accounts. They never run against production and are skipped when the
// variable is absent.
const baseUrl = process.env.E2E_BASE_URL;
const approvalEmail = process.env.E2E_APPROVAL_ADMIN_EMAIL;
const approvalPassword = process.env.E2E_APPROVAL_ADMIN_PASSWORD;
const viewerEmail = process.env.E2E_VIEW_ONLY_EMAIL;
const viewerPassword = process.env.E2E_VIEW_ONLY_PASSWORD;

test.describe('public purchase flow', () => {
  test.skip(!baseUrl, 'Set E2E_BASE_URL to run the browser tests.');

  test('buyer sees ticket availability and the GCash instructions', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Tickets left to request')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pay with GCash' })).toBeVisible();
    await expect(page.getByText(/manual verification/i)).toBeVisible();
  });

  test('buyer form rejects an invalid email without submitting', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Email address').fill('not-an-email');
    await page.getByLabel('Full name').fill('Test Buyer');
    await page.getByRole('button', { name: /submit purchase for review/i }).click();
    await expect(page.getByText('Enter a valid email address')).toBeVisible();
  });

  test('staff login page is reachable and is not a buyer action', async ({ page }) => {
    await page.goto('/staff/login');
    await expect(page.getByRole('heading', { name: 'Staff sign in' })).toBeVisible();
  });
});

test.describe('staff permissions', () => {
  test.skip(!baseUrl || !approvalEmail || !approvalPassword, 'Set staff credentials to run these tests.');

  test('approval admin can open the pending queue', async ({ page }) => {
    await page.goto('/staff/login');
    await page.getByLabel('Work email').fill(approvalEmail!);
    await page.getByLabel('Password').fill(approvalPassword!);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await page.getByRole('link', { name: 'Purchases' }).click();
    await expect(page.getByRole('heading', { name: 'Purchases' })).toBeVisible();
  });

  test('view-only admin cannot approve a purchase', async ({ page }) => {
    test.skip(!viewerEmail || !viewerPassword, 'No viewer credentials configured.');
    await page.goto('/staff/login');
    await page.getByLabel('Work email').fill(viewerEmail!);
    await page.getByLabel('Password').fill(viewerPassword!);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('link', { name: 'Purchases' }).click();
    const firstOpen = page.getByRole('link', { name: 'Open' }).first();
    if (await firstOpen.count()) {
      await firstOpen.click();
      await expect(page.getByRole('button', { name: 'Approve purchase' })).toHaveCount(0);
    }
  });
});
