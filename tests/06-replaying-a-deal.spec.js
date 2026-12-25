const { test, expect } = require('@playwright/test');
const { button } = require('./players');
const { stack, status, bid, playOut } = require('./helpers');

test('in learning mode the same cards can be played again, and the old score goes', async ({ page }) => {
  test.setTimeout(90_000); // two full deals
  await stack(page);
  await page.goto('/');
  await page.getByRole('switch', { name: 'Learning mode' }).check();
  await button(page, 'Play with the computer').click();
  await bid(page, 7, '7♠');
  await playOut(page);
  const ourScore = page.getByText('We (N–S)').locator('..');
  await expect(ourScore).toContainText('1510');

  await button(page, 'Replay this deal').click();
  await expect(ourScore).toHaveText(/^We \(N–S\)\s*0$/);
  await expect(page.getByLabel('ace of spades', { exact: true })).toBeVisible(); // the same hand
  await bid(page, 6, '6♠');
  await playOut(page);
  await status(page, '6♠ made with 1 over');
  await expect(ourScore).toContainText('1010'); // 180 + 30, 300 for game and 500 for the slam
});
