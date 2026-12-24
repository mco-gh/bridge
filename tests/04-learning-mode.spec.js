const { test, expect, button } = require('./players');
const { stack, status, playAlone, bid, playable, startWithFriend } = require('./helpers');

/** The coach offers this itself when it would have done something else. */
const takeBack = (page) => button(page, /Take (it )?back/);

test('the coach gives hints, judges calls and cards, and lets you take them back', async ({ page }) => {
  await stack(page);
  await page.goto('/');
  await page.getByRole('switch', { name: 'Learning mode' }).check();
  await button(page, 'Play with the computer').click();
  await button(page, 'Hint').click();
  await status(page, 'I’d bid 2♣.'); // the strong opening

  await bid(page, 'Pass');
  await status(page, 'The system bid is 2♣');
  await button(page, 'Take it back').click();
  await status(page, 'Taken back.');
  await bid(page, 2, '2♣');
  await status(page, '👍 2♣');

  await bid(page, 7, '7♠');
  await status(page, 'Your turn from the dummy.');
  await button(page, 'Hint').click();
  await status(page, 'I’d play');
  const card = playable(page).first();
  const name = await card.getAttribute('aria-label');
  await card.press('Enter');
  await expect(page.getByLabel(`North played the ${name.replace('. Play it.', '')}`)).toBeVisible();
  await takeBack(page).click();
  await expect(playable(page).first()).toBeVisible();
  await expect(page.getByLabel(/^North played/)).toHaveCount(0);
});

test('a take-back that undoes a friend\'s call needs their agreement', async ({ newPlayer }) => {
  const { host, guest } = await startWithFriend(newPlayer, { learning: true });
  await button(host, 'Deal').click();
  await bid(host, 1, '1♠');
  await bid(guest, 2, '2♠');
  await status(host, 'Your call.');
  await takeBack(host).click();
  await status(guest, 'Ana would like to take back their last call');
  await button(guest, 'Decline').click();
  await status(host, 'Ben declined the take-back.');

  await takeBack(host).click();
  await button(guest, 'Allow').click();
  await expect(host.getByRole('table', { name: 'The auction' }).getByRole('button')).toHaveCount(0);
  await bid(host, 2, '2♣');
});
