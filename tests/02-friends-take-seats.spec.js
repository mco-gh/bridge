const { test, expect, button } = require('./players');
const { stack, status, bid, playable, startWithFriend } = require('./helpers');

test('friends join by code, pick seats, and the computer fills the rest', async ({ newPlayer }) => {
  const { host, guest } = await startWithFriend(newPlayer);
  await expect(host.getByText('2 people at the table.')).toBeVisible();
  await expect(guest.getByText('Waiting for the host to deal…')).toBeVisible();
  await button(guest, 'West: Computer. Tap to sit here.').click();
  await expect(button(host, 'West: Ben')).toBeVisible();
  await button(guest, 'North: Computer. Tap to sit here.').click();
  await expect(button(host, 'North: Ben')).toBeVisible();
  await button(host, 'Deal').click();

  await bid(host, 1, '1♠');
  await bid(guest, 2, '2♠');
  await bid(host, 7, '7♠');
  await bid(guest, 'Pass');
  await status(guest, 'by Ana');
  await expect(playable(host).first()).toBeVisible(); // Ana plays the dummy's cards, not Ben
  await expect(playable(guest)).toHaveCount(0);
});

test('the copied link leads to the table', async ({ newPlayer }) => {
  const host = await newPlayer('/', (page) => stack(page));
  await button(host, 'Start a table').click();
  await button(host, 'Copy link').click();
  await expect(host.getByText('Copied').first()).toBeVisible();
  const link = new URL(await host.evaluate(() => navigator.clipboard.readText()));
  const guest = await newPlayer(link.pathname + link.hash);
  await expect(guest.getByText('Waiting for the host to deal…')).toBeVisible();
});
