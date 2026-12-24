const { test, expect } = require('@playwright/test');
const { button } = require('./players');
const { stack, status, playAlone } = require('./helpers');

test('the language changes during a deal and is remembered', async ({ page }) => {
  await stack(page);
  await playAlone(page);
  await expect(page.getByLabel('ace of spades', { exact: true })).toBeVisible();

  await button(page, 'Settings').click();
  await page.getByLabel('Language').selectOption('Français');
  await page.getByRole('button', { name: 'Terminé' }).filter({ visible: true }).click();
  await expect(page.getByLabel('as de pique', { exact: true })).toBeVisible(); // the same hand
  await status(page, 'À vous de parler.');

  await page.reload();
  await expect(button(page, 'Jouer avec l’ordinateur')).toBeVisible();
});
