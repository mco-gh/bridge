# Bridge

Static web app: no build step, no runtime dependencies. See README.md for the layout.
Everything committed here is public at https://mco.dev/bridge/, including this file and the tests.

## Tests

Run this after every change to the app, and make sure it passes before saying the work is done:

    npm test

- First time on a machine: `npm ci && npx playwright install chromium`
- One journey: `npx playwright test 02-`
- Watch it in a visible browser: `npm run test:watch-browser`

The tests in `tests/` cover the app's 9 critical user journeys, one file each, in a real browser.

- **Don't change the tests without asking.** If one fails, fix the app. If the test is out of date
  because the app was meant to change, say so and ask first.
- Find things the way a user would: by role, label or visible text, never by id or CSS class.
- Two-player journeys open two browsers. The PeerJS server that introduces them is played by `tests/players.js`, so no test uses the network.
- The deck is stacked and the computer's pauses are shortened (`stack` in `tests/helpers.js`), so tests know every hand and stay quick.
- When adding a test, break the app on purpose to check that the test can fail.

Two hooks in `.claude/settings.json` back this up: one asks the user before any change to the tests or
their setup, and one runs `npm test` before Claude finishes if the app or tests changed.
