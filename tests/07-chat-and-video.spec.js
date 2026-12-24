const { test, expect, button, videoPlaying } = require('./players');
const { startWithFriend } = require('./helpers');

test('people at the table can chat and show each other their camera', async ({ newPlayer }) => {
  const { host, guest } = await startWithFriend(newPlayer);
  await button(host, 'Deal').click();
  await host.getByRole('textbox', { name: 'Message' }).fill('Good luck!');
  await button(host, 'Send').click();
  await expect(guest.getByRole('listitem').filter({ hasText: 'Ana (South)Good luck!' })).toBeVisible();
  await guest.getByRole('textbox', { name: 'Message' }).fill('You too');
  await guest.keyboard.press('Enter');
  await expect(host.getByRole('listitem').filter({ hasText: 'Ben (North)You too' })).toBeVisible();

  expect(await videoPlaying(host)).toBe(false);
  await button(guest, 'Camera').click();
  await expect.poll(() => videoPlaying(host)).toBe(true);
  await expect(host.getByText('Ben · North')).toBeVisible();
  await button(guest, 'Camera').click();
  await expect.poll(() => videoPlaying(host)).toBe(false);
});
