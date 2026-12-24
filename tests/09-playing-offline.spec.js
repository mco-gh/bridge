const { test } = require('@playwright/test');
const { stack, status, playAlone, bid, playOut } = require('./helpers');

test.use({ serviceWorkers: 'allow' });

test('after one visit a deal can be played without a network', async ({ page, context }) => {
  await stack(page);
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready); // the offline copy is saved
  await context.setOffline(true);
  await playAlone(page);
  await bid(page, 7, '7♠');
  await playOut(page);
  await status(page, '7♠ made');
});
