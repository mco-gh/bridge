const { test, expect } = require('@playwright/test');
const { button } = require('./players');
const { stack, status, playAlone, bid, playOut } = require('./helpers');

test('four deals make a round, with vulnerability and dealer moving on', async ({ page }) => {
  test.setTimeout(90_000);
  await stack(page);
  await playAlone(page);
  // A grand slam is worth 1510, or 2210 when vulnerable: as dealer's side on
  // deals 2 and 3 (West, then North, deals), and everyone on deal 4.
  let total = 0;
  for (const [i, score] of [1510, 1510, 2210, 2210].entries()) {
    await status(page, `Chicago, deal ${i + 1} of 4`);
    await bid(page, 7, '7♠');
    await playOut(page);
    total += score;
    await status(page, `+${score}`);
    await expect(page.getByText('We (N–S)').locator('..')).toContainText(String(total));
    if (i === 3) await status(page, 'That’s a round of four: we 7440, they 0.');
    await button(page, 'Next deal').click();
  }
  await status(page, 'Chicago, deal 1 of 4');
});
