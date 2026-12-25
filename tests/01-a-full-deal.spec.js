const { test, expect } = require('@playwright/test');
const { button } = require('./players');
const { stack, status, playAlone, bid, playOut } = require('./helpers');

test('bid, play all thirteen tricks with the computer, and see the score', async ({ page }) => {
  await stack(page);
  await playAlone(page);
  await bid(page, 7, '7♠');
  await status(page, 'by you');
  await status(page, 'Your turn from the dummy.'); // West has led, and partner's cards are on the table
  await expect(page.getByLabel(/^West played the /)).toBeVisible();
  await playOut(page);

  await status(page, '7♠ made');
  await status(page, 'You took 13 tricks as declarer.');
  await status(page, '+1510'); // 210, plus 300 for game and 1000 for the grand slam
  await expect(page.getByText('We (N–S)').locator('..')).toContainText('1510');
  await button(page, 'Next deal').click();
  await status(page, 'Chicago, deal 2 of 4');
});

test('only cards that follow suit can be played, and hidden hands stay hidden', async ({ page }) => {
  await stack(page);
  await playAlone(page);
  await expect(page.getByLabel(/ of (spades|hearts|diamonds|clubs)$/)).toHaveCount(13); // only my own hand
  await bid(page, 7, '7♠');
  await status(page, 'Your turn from the dummy.');
  const led = await page.getByLabel(/^West played the /).getAttribute('aria-label');
  const suit = led.split(' ').at(-1);
  const playable = page.getByRole('button', { name: /\. Play it\.$/ });
  await expect(playable.first()).toBeVisible();
  for (const card of await playable.all()) {
    await expect(card).toHaveAccessibleName(new RegExp(`of ${suit}\\. Play it`));
  }
});
