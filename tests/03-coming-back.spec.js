const { test, expect, button } = require('./players');
const { status, bid, startWithFriend } = require('./helpers');

test('the computer plays for someone who drops out, until they come back', async ({ newPlayer }) => {
  const { host, guest, code } = await startWithFriend(newPlayer);
  await button(host, 'Deal').click();
  await bid(host, 1, '1♠');
  await status(guest, 'Your call.');

  await guest.goto('about:blank'); // their tab goes away
  await status(host, 'Ben left. The computer plays North until they’re back.');
  await status(host, 'Your call. Pick a level'); // North has called without them

  await guest.goto(`/#${code}`);
  await status(guest, 'Ana to call…');
  await expect(guest.getByRole('table', { name: 'The auction' }).getByRole('button', { name: 'South: 1♠' })).toBeVisible();
  await bid(host, 7, '7♠');
  await bid(guest, 'Pass'); // and they have their seat again
});

test('when the host leaves, the table closes for everyone', async ({ newPlayer }) => {
  const { host, guest } = await startWithFriend(newPlayer);
  await button(host, 'Deal').click();
  await button(host, 'Leave the table').click();
  await host.getByRole('dialog', { name: 'Leave the table?' }).getByRole('button', { name: 'Leave' }).click();
  await expect(button(guest, 'Start a table')).toBeVisible();
});
