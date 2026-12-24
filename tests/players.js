// Two people in two separate browsers, and a stand-in for the public PeerJS server that
// introduces them. Once introduced, they talk over a real WebRTC connection.
// Changes to this file need the user's approval (see .claude/hooks).
const { randomUUID } = require('crypto');
const { test: base, expect } = require('@playwright/test');

/** Passes messages between browsers as the PeerJS server does, in memory. */
class Introducer {
  sockets = new Map(); // peer id → its connection

  async serve(context) {
    // Relay credentials come from mco.dev; this address never answers, so nothing leaves the computer.
    await context.route('**/api/turn', (route) => route.fulfill({ json: [{ urls: 'stun:127.0.0.1:9' }] }));
    await context.route(/^https:\/\/0\.peerjs\.com\//, (route) => route.fulfill({ body: randomUUID() }));
    await context.routeWebSocket(/^wss:\/\/0\.peerjs\.com\//, (socket) => this.connect(socket));
  }

  connect(socket) {
    const id = new URL(socket.url()).searchParams.get('id');
    const say = (to, message) => to.send(JSON.stringify(message));
    if (this.sockets.has(id)) return say(socket, { type: 'ID-TAKEN', payload: { msg: 'ID is taken' } });
    this.sockets.set(id, socket);
    socket.onClose(() => { if (this.sockets.get(id) === socket) this.sockets.delete(id); });
    socket.onMessage((data) => {
      const message = JSON.parse(data);
      if (message.type === 'HEARTBEAT') return;
      const to = this.sockets.get(message.dst);
      if (to) say(to, { ...message, src: id });
      else if (message.type === 'OFFER') say(socket, { type: 'EXPIRE', src: message.dst, dst: id });
    });
    say(socket, { type: 'OPEN' });
  }
}

const test = base.extend({
  /** newPlayer() opens the app in a browser of its own, as another person would. `prepare` runs before it opens. */
  newPlayer: async ({ browser, contextOptions, baseURL }, use) => {
    const introducer = new Introducer();
    const contexts = [];
    await use(async (path = '/', prepare = async () => {}) => {
      const context = await browser.newContext({
        ...contextOptions, baseURL, permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'],
      });
      contexts.push(context);
      await introducer.serve(context);
      const page = await context.newPage();
      await prepare(page);
      await page.goto(path);
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

const button = (page, name) => page.getByRole('button', { name });

/** The game code on the host's screen, such as "abc-def". */
async function gameCode(page) {
  const code = page.getByText(/^[a-z0-9]{3}-[a-z0-9]{3}$/);
  await expect(code).toBeVisible();
  return code.innerText();
}

/** Whether any video on the page is really playing. */
const videoPlaying = (page) => page.locator('video').evaluateAll((all) =>
  all.some((v) => !v.paused && v.videoWidth > 0 && v.currentTime > 0 && v.checkVisibility()));

module.exports = { test, expect, button, gameCode, videoPlaying };
