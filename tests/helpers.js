// Shared helpers for playing Bridge, including stacked decks, so tests know every hand.
// Changes to this file need the user's approval (see .claude/hooks).
const { expect, button, gameCode } = require('./players');

const RANKS = '23456789TJQKA';
const SUITS = { '♣': 0, '♦': 1, '♥': 2, '♠': 3 };
/** "♠AKQ ♥A" → card numbers. */
const cards = (hand) => hand.split(' ').flatMap((suit) => [...suit.slice(1)].map((r) => SUITS[suit[0]] * 13 + RANKS.indexOf(r)));

// South can take all thirteen tricks with spades as trumps, whatever anyone plays.
const LAYDOWN = [
  '♠432 ♥KQJT ♦KQJ ♣KQJ', // North
  '♥98765 ♦T987 ♣T987', // East
  '♠AKQJT98765 ♥A ♦A ♣A', // South
  '♥432 ♦65432 ♣65432', // West
];

/** Deal these hands (North, East, South, West) every time, and shorten the computer's pauses. */
async function stack(page, hands = LAYDOWN) {
  const wanted = hands.flatMap(cards);
  const deck = Array.from({ length: 52 }, (_, k) => k);
  const luck = [];
  for (let k = 51; k > 0; k--) {
    const pick = deck.indexOf(wanted[k]);
    luck.push(pick);
    [deck[k], deck[pick]] = [deck[pick], deck[k]];
  }
  await page.addInitScript((luck) => {
    const real = crypto.getRandomValues.bind(crypto);
    let next = 0;
    crypto.getRandomValues = (numbers) => {
      if (!(numbers instanceof Uint32Array)) return real(numbers);
      numbers[0] = luck[next++ % luck.length];
      return numbers;
    };
    const wait = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => wait(fn, ms >= 400 && ms <= 1500 ? ms / 10 : ms, ...args);
  }, luck);
}

const status = (page, text) => expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible();

async function playAlone(page) {
  await page.goto('/');
  await button(page, 'Play with the computer').click();
}

/** Bid when it's your turn: bid(page, 7, '7♠'), or bid(page, 'Pass'). */
async function bid(page, level, call) {
  await status(page, 'Your call. Pick a level');
  if (!call) return page.getByRole('button', { name: level, exact: true }).click();
  await page.getByRole('group', { name: 'Level' }).getByRole('button', { name: String(level) }).click();
  await page.getByRole('group', { name: 'Suit' }).getByRole('button', { name: call }).click();
}

const playable = (page) => page.getByRole('button', { name: /\. Play it\.$/ });

/** Play a legal card whenever it's this player's turn, until the deal is over. */
async function playOut(page) {
  const over = button(page, 'Next deal');
  await expect(async () => {
    while (!await over.isVisible()) await playable(page).first().press('Enter', { timeout: 300 });
  }).toPass({ timeout: 60_000, intervals: [50] });
}

/** Two friends sit down: the host as South, and the guest as North, their partner. */
async function startWithFriend(newPlayer, { hands, learning = false } = {}) {
  const host = await newPlayer('/', (page) => stack(page, hands));
  await host.getByRole('textbox', { name: 'Your name' }).fill('Ana');
  if (learning) await host.getByRole('switch', { name: 'Learning mode' }).check();
  await button(host, 'Start a table').click();
  const code = await gameCode(host);
  const guest = await newPlayer();
  await guest.getByRole('textbox', { name: 'Your name' }).fill('Ben');
  await guest.getByRole('textbox', { name: 'Table code' }).fill(code);
  await button(guest, 'Join').click();
  await expect(button(host, 'North: Ben')).toBeVisible();
  return { host, guest, code };
}

module.exports = { stack, status, playAlone, bid, playable, playOut, startWithFriend };
