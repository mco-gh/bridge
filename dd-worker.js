// Runs DDS, the double-dummy solver (dds-bridge, Apache 2.0, compiled to
// WebAssembly by the bridge-dds package), off the main thread. Each job is one
// layout of the remaining cards; the reply scores every card the player on turn
// could play: how many of the remaining tricks their side takes with best play.
import { loadDds, Dds } from './vendor/dds/api.js';

const ready = loadDds().then((module) => new Dds(module));

self.addEventListener('message', async (event) => {
  const { id, jobs } = event.data;
  try {
    const dds = await ready;
    const results = jobs.map((job) => {
      const r = dds.SolveBoardPBN({
        trump: job.trump, first: job.first,
        currentTrickSuit: job.suits, currentTrickRank: job.ranks,
        remainCards: job.pbn,
      }, -1, 3, 1);
      const cards = [];
      for (let i = 0; i < r.cards; i++) cards.push({ suit: r.suit[i], rank: r.rank[i], equals: r.equals[i], score: r.score[i] });
      return cards;
    });
    self.postMessage({ id, results });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message ?? err) });
  }
});
