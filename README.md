# Bridge

Peer-to-peer contract bridge for four, played in the browser at [mco.dev/bridge](https://mco.dev/bridge/). Start a table and share the code with up to three friends; the computer plays any seat nobody takes, and takes over a seat if its player drops out. There's chat, optional video and voice between the people at the table, Chicago or rubber scoring, and a learning mode whose coach comments on every bid and card and allows take-backs.

It is a static app with no build step: serve the folder from any web server and open `index.html`.

- `bridge.js` is the rules: dealing, the auction, the play, and duplicate, Chicago and rubber scoring.
- `bidding.js` is the computer's bidding, a simplified Standard American. Each situation is a list of rules (a call, a test on the hand, what the call shows, and a sentence from `languages/` explaining it). The same rules choose the computer's bids and explain anyone's bid, and what each player has shown is added up as the auction goes. When no rule fits, a "captain" adds up the partnership's points and fits.
- `play.js` is the computer's card play. It leads by the textbook; after that it deals out the unseen cards many times, consistent with the bidding and with suits players have shown out of, solves each layout double dummy with DDS in a Web Worker (`dd-worker.js`), and plays the card that takes the most tricks on average. The coach uses the same numbers to compare your card with the best one.
- `server.js` is the table, run by the host's browser: it seats people, shuffles (with `crypto.getRandomValues`), checks every call and card, plays the computer's seats, keeps snapshots for take-backs, and sends each player only what their seat may see.
- `table.js` draws the table: each of the 52 cards is its own element, placed with CSS variables, so every move is a CSS transition. You always sit at the bottom.
- `app.js` runs the lobby, the screen, the bidding box, the coach, chat and video. `net.js` and `ice.js` make the connections: a star, with every player linked to the host only. Video is the exception: `mesh.js` sends each player's camera and microphone straight to every other player on one-way PeerJS media calls, using a roster of PeerJS ids the host hands out.
- `languages/`: all the text, in English, French, Spanish and German. `i18n.js` puts it on the page.
- `build/check-i18n.mjs`: finds missing or mismatched translations. Run it after changing any text.

The host's browser is the only one that knows every card, so other players can't peek. Nothing is stored anywhere except settings and your name, in your own browser.

## Third-party code

- `vendor/dds/`: [DDS](https://github.com/dds-bridge/dds), the double-dummy solver by Bo Haglund and Soren Hein, compiled to WebAssembly by the [bridge-dds](https://www.npmjs.com/package/bridge-dds) package (v1.4.0). Both are Apache 2.0 (see `vendor/dds/LICENSE`). The only change is the import path in `api.js` (`./lib/dds` became `./dds.js`) so it loads in the browser without a bundler.
- `vendor/peerjs.min.js`: [PeerJS](https://peerjs.com/), MIT.

## Publishing

This repo is mounted in [mco-gh/mco.dev](https://github.com/mco-gh/mco.dev) as a git submodule at `static/bridge`. After pushing a change here, update the submodule pointer there to publish it:

```bash
cd mco.dev
git submodule update --remote static/bridge
git commit -am "Update bridge"
git push
```

## Install on a phone

The app is an installable web app: `manifest.webmanifest` describes it, and `sw.js` is a network-first service worker, so it is always current when online and still opens offline (playing the computer works offline). The icons in `icons/` are rendered from the SVG sources by `bash build/icons/render.sh` (needs Google Chrome).

## Connecting through firewalls

Browsers usually connect directly, with help from a public STUN server. When they can't (mobile data, strict routers), a TURN relay carries the traffic: `ice.js` fetches short-lived relay credentials from `/api/turn`, a Netlify Function in the mco.dev repo; if that isn't available it falls back to STUN only.

## License

Code by Marc Cohen is licensed under the [Apache License 2.0](LICENSE). If you
redistribute it or build on it, keep the [NOTICE](NOTICE) file with your copy, as the
license requires. I'd also appreciate a credit in your README and on any website or app
you make from it, such as: *Based on [Bridge](https://github.com/mco-gh/bridge) by Marc Cohen.*
Third-party code and data keep their own licenses, as noted above and in `vendor/`.
