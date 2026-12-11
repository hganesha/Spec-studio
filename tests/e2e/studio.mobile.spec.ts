import { expect } from '@playwright/test';
import { sessionPath, test } from './fixture.ts';

test('the selected specification and native source fit a phone viewport', async ({ page, studio }) => {
  await page.goto(studio.url);
  await expect(page.getByRole('heading', { name: 'Session Management', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document source' })).toHaveValue(await studio.read(sessionPath));
  expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});
