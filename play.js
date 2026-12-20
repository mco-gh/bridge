// The computer's card play, and the coach's view of yours.
//
// The opening lead follows the textbook (partner's suit, top of a sequence,
// fourth best against no trumps, no leading away from aces against a suit).
// After that, the player looks only at what it may see (its own cards and the
// dummy), deals the unseen cards out many times in ways that fit the bidding
// and the play so far, solves each layout double dummy with DDS, and plays the
// card that takes the most tricks on average. The same numbers tell the coach
// how a card you chose compares with the best one.
import {
  SUITS, suitName, oneSuit, suitOf, rankOf, label, side, partner, remaining, legalCards,
  trickWinner, dummyOf, controller, dummyVisible, hcp, pbn,
} from './bridge.js';
import { t } from './i18n.js';
import { analyseAuction } from './bidding.js';

const nm = suitName;
const one = oneSuit;

// ── The solver, in a worker ───────────────────────────────────────────────────
let worker = null;
let jobId = 0;
const waiting = new Map();

function solver() {
  if (worker === null) {
    try {
      worker = new Worker(new URL('./dd-worker.js', import.meta.url), { type: 'module' });
      worker.addEventListener('message', (event) => {
        const { id, results, error } = event.data;
        const done = waiting.get(id);
        waiting.delete(id);
        if (done) error ? done.reject(new Error(error)) : done.resolve(results);
      });
      worker.addEventListener('error', () => {
        for (const done of waiting.values()) done.reject(new Error('solver failed'));
        waiting.clear();
        worker = false;
      });
    } catch {
      worker = false;
    }
  }
  return worker || null;
}

function solve(jobs) {
  const w = solver();
  if (!w) return Promise.reject(new Error('no solver'));
  const id = ++jobId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ id, jobs });
  });
}

/** Start loading the solver early, so the first card isn't slow. */
export function warmUp() { solver(); }

// ── What the player to move can see ───────────────────────────────────────────
/** Which seats' cards `viewer` may look at. */
export function visibleSeats(deal, viewer) {
  const seen = new Set([viewer]);
  if (deal.phase === 'done') return new Set([0, 1, 2, 3]);
  if (dummyVisible(deal)) seen.add(dummyOf(deal));
  return seen;
}

/** For each seat, the suits it has shown out of. */
function voids(deal) {
  const out = [0, 1, 2, 3].map(() => new Set());
  const tricks = [...deal.tricks, ...(deal.trick?.cards.length ? [deal.trick] : [])];
  for (const t of tricks) {
    const led = suitOf(t.cards[0]);
    t.cards.forEach((c, k) => { if (suitOf(c) !== led) out[(t.leader + k) % 4].add(led); });
  }
  return out;
}

function playedBy(deal) {
  const out = [[], [], [], []];
  const tricks = [...deal.tricks, ...(deal.trick?.cards.length ? [deal.trick] : [])];
  for (const t of tricks) t.cards.forEach((c, k) => out[(t.leader + k) % 4].push(c));
  return out;
}

function shuffle(a, random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Deal the unseen cards to the hidden seats `count` times. Cards a seat has shown
 * out of never go to it; layouts that don't fit the bidding are rejected (and the
 * bidding is ignored if almost nothing fits).
 */
function sampleLayouts(deal, viewer, count, random = Math.random) {
  const seen = visibleSeats(deal, viewer);
  const hidden = [0, 1, 2, 3].filter((s) => !seen.has(s));
  const known = [0, 1, 2, 3].map((s) => (seen.has(s) ? remaining(deal, s) : null));
  const played = playedBy(deal);
  const gone = new Set(played.flat());
  const mine = new Set(known.filter(Boolean).flat());
  const unseen = [...Array(52).keys()].filter((c) => !gone.has(c) && !mine.has(c));
  const need = hidden.map((s) => 13 - played[s].length);
  const out = voids(deal);
  const { info } = analyseAuction(deal.auction, deal.dealer, deal.vul);

  const fits = (s, cards) => {
    const whole = [...cards, ...played[s]];
    const p = hcp(whole);
    const i = info[s];
    if (p < i.hcp[0] - 1 || p > i.hcp[1] + 1) return false;
    for (let su = 0; su < 4; su++) {
      const n = whole.filter((c) => suitOf(c) === su).length;
      if (n < i.len[su][0] || n > i.len[su][1]) return false;
    }
    return true;
  };

  const layouts = [];
  let tries = 0;
  let strict = true;
  while (layouts.length < count && tries < count * 60) {
    tries++;
    if (strict && tries > count * 30) strict = false;
    const pool = shuffle([...unseen], random);
    const hands = hidden.map(() => []);
    const rest = [];
    for (const c of pool) {
      const ok = hidden.map((s, k) => !out[s].has(suitOf(c)) && hands[k].length < need[k]);
      if (ok.filter(Boolean).length === 1) hands[ok.indexOf(true)].push(c);
      else rest.push(c);
    }
    let bad = false;
    for (const c of rest) {
      const k = hidden.findIndex((s, k2) => !out[s].has(suitOf(c)) && hands[k2].length < need[k2]);
      if (k < 0) { bad = true; break; }
      hands[k].push(c);
    }
    if (bad || hands.some((h, k) => h.length !== need[k])) continue;
    if (strict && hidden.some((s, k) => !fits(s, hands[k]))) continue;
    const layout = known.map((h) => (h ? [...h] : null));
    hidden.forEach((s, k) => { layout[s] = hands[k]; });
    layouts.push(layout);
  }
  return layouts;
}

const ddsStrain = (strain) => (strain === 4 ? 4 : 3 - strain);
const fromDds = (suit, rank) => (3 - suit) * 13 + (rank - 2);

// ── Choosing a card ───────────────────────────────────────────────────────────
/**
 * The card to play for the seat on turn, from the point of view of whoever
 * controls it (the declarer plays the dummy). `deal` must carry every hand the
 * controller may see; other hands may be null.
 * Returns { card, why, scores: Map(card → average tricks), samples }.
 */
export async function choosePlay(deal, { samples = null, random = Math.random } = {}) {
  const seat = deal.turn;
  const viewer = controller(deal, seat);
  const legal = legalCards(deal, seat);
  if (legal.length === 1) return { card: legal[0], why: deal.trick.cards.length && remaining(deal, seat).length > 1 ? t('card.onlySuit') : t('card.only'), scores: null };
  if (!deal.tricks.length && !deal.trick.cards.length) {
    const lead = openingLead(deal, seat);
    return { ...lead, scores: null };
  }
  const left = 52 - deal.tricks.length * 4 - deal.trick.cards.length;
  const n = samples ?? (left > 40 ? 40 : left > 28 ? 50 : 60);     // DDS is quick: a few ms a layout
  const layouts = sampleLayouts(deal, viewer, n, random);
  let scores = null;
  try {
    if (!layouts.length) throw new Error('no layouts');
    const trick = deal.trick.cards;
    const jobs = layouts.map((hands) => ({
      trump: ddsStrain(deal.contract.strain),
      first: deal.trick.leader,
      suits: trick.map((c) => 3 - suitOf(c)),
      ranks: trick.map((c) => rankOf(c) + 2),
      pbn: pbn(hands),
    }));
    const results = await solve(jobs);
    scores = new Map(legal.map((c) => [c, 0]));
    for (const cards of results) {
      for (const { suit, rank, equals, score } of cards) {
        const c = fromDds(suit, rank);
        if (scores.has(c)) scores.set(c, scores.get(c) + score);
        for (let r = 2; r <= 14; r++) {
          if (equals & (1 << r)) {
            const e = fromDds(suit, r);
            if (scores.has(e)) scores.set(e, scores.get(e) + score);
          }
        }
      }
    }
    for (const [c, total] of scores) scores.set(c, total / results.length);
  } catch {
    const card = simplePlay(deal, seat, legal);
    return { card, why: explainPlay(deal, seat, card), scores: null };
  }
  // Best average; among near-ties, the lowest card (keeps the higher ones, and it's what people expect).
  const best = Math.max(...scores.values());
  const top = legal.filter((c) => scores.get(c) >= best - 0.02);
  const pick = preferred(deal, seat, top);
  return { card: pick, why: explainPlay(deal, seat, pick), scores, samples: layouts.length };
}

/** Among equally good cards, the natural one: lowest in the suit, from the least useful suit. */
function preferred(deal, seat, cards) {
  const led = deal.trick.cards.length ? suitOf(deal.trick.cards[0]) : -1;
  const following = cards.filter((c) => suitOf(c) === led);
  const pool = following.length ? following : cards;
  const leading = !deal.trick.cards.length;
  if (leading) {
    // When leading, the top of touching cards reads most naturally; otherwise prefer the lowest.
    return [...pool].sort((a, b) => rankOf(a) - rankOf(b))[0];
  }
  return [...pool].sort((a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b))[0];
}

/** A few rules of thumb, for when the solver isn't available. */
function simplePlay(deal, seat, legal) {
  const trick = deal.trick.cards;
  const low = (cards) => [...cards].sort((a, b) => rankOf(a) - rankOf(b))[0];
  if (!trick.length) {
    const hand = legal;
    const bySuit = [0, 1, 2, 3].map((s) => hand.filter((c) => suitOf(c) === s));
    const long = bySuit.reduce((a, b) => (b.length > a.length ? b : a));
    return [...long].sort((a, b) => rankOf(b) - rankOf(a))[0];
  }
  const winners = legal.filter((c) => trickWinner([...trick, c], deal.trick.leader, deal.contract.strain) === seat);
  const winning = trickWinner(trick, deal.trick.leader, deal.contract.strain);
  if (side(winning) === side(seat)) return low(legal);
  return winners.length ? low(winners) : low(legal);
}

// ── The opening lead ──────────────────────────────────────────────────────────
function openingLead(deal, seat) {
  const hand = remaining(deal, seat);
  const trump = deal.contract.strain;
  const nt = trump === 4;
  const pd = partner(seat);
  const bidSuits = (s) => deal.auction.map((call, i) => ({ call, seat: (deal.dealer + i) % 4 }))
    .filter((c) => c.seat === s && /^[1-7][CDHS]$/.test(c.call)).map((c) => 'CDHS'.indexOf(c.call[1]));
  const partnerSuits = bidSuits(pd);
  const theirSuits = [...bidSuits(deal.contract.declarer), ...bidSuits(partner(deal.contract.declarer))];
  const bySuit = [0, 1, 2, 3].map((s) => hand.filter((c) => suitOf(c) === s).sort((a, b) => rankOf(b) - rankOf(a)));
  const ranks = (s) => bySuit[s].map(rankOf);
  const trumps = trump < 4 ? bySuit[trump].length : 0;

  const sequence = (s) => {
    const r = ranks(s);
    if (r.length < 2 || r[0] < 8) return 0;                // top card at least a ten
    let run = 1;
    while (run < r.length && r[run] === r[0] - run) run++;
    if (run >= 3) return 3;
    if (run === 2 && (!nt || (r.length >= 3 && r[2] === r[0] - 3))) return 2;   // KQ, or KQ10 at no trumps
    return 0;
  };

  let best = -1;
  let bestScore = -Infinity;
  for (let s = 0; s < 4; s++) {
    const n = bySuit[s].length;
    if (!n) continue;
    const r = ranks(s);
    let score = 0;
    if (s === trump) score -= 6;
    if (partnerSuits.includes(s)) score += 8;
    if (theirSuits.includes(s)) score -= 5;
    score += sequence(s) * 2;
    if (nt) {
      score += n * 1.2 + r.filter((x) => x >= 9).length * 0.6;
    } else {
      if (r[0] === 12 && r[1] !== 11 && !partnerSuits.includes(s)) score -= 5;      // leading away from an ace
      if (r[0] === 11 && r[1] !== 10 && !partnerSuits.includes(s) && n > 1) score -= 2.5;
      if (r[0] === 10 && r[1] !== 9 && !partnerSuits.includes(s) && n > 1) score -= 1;
      if (n === 1 && s !== trump && trumps >= 1 && trumps <= 3 && r[0] < 11) score += 3;
      if (n === 2 && r[0] < 10 && s !== trump) score += 1;
      if (r[0] < 9 && n >= 3) score += 1.5;                      // a safe lead from nothing
    }
    if (score > bestScore) { bestScore = score; best = s; }
  }
  const s = best;
  const cards = bySuit[s];
  const r = ranks(s);
  const seq = sequence(s);
  const name = nm(s);
  let pick;
  let why;
  if (cards.length === 1) {
    pick = cards[0];
    why = nt ? t('lead.only', { suit: name }) : t('lead.singleton', { card: label(pick) });
  } else if (seq) {
    pick = cards[0];
    why = t('lead.sequence', { card: label(pick), cards: cards.slice(0, seq).map(label).join('') });
  } else if (partnerSuits.includes(s)) {
    pick = cards.length === 2 || r[0] < 9 ? cards[0] : cards.at(-1);
    why = cards.length === 2 ? t('lead.partnerTwo', { suit: name })
      : r[0] < 9 ? t('lead.partnerSmall', { suit: name })
      : t('lead.partnerLow', { suit: name });
  } else if (nt && cards.length >= 4) {
    pick = cards[3];
    why = t('lead.fourth', { suit: name });
  } else if (cards.length === 2 || r[0] < 9) {
    pick = cards[0];
    why = cards.length === 2 ? t('lead.doubleton', { card: label(pick) })
      : t('lead.nothing', { card: label(pick) });
  } else {
    pick = cards.length >= 4 ? cards[3] : cards.at(-1);
    why = t('lead.low', { suit: name, card: label(pick) });
  }
  if (!nt && s === trump) why = t('lead.trump', { card: label(pick) });
  return { card: pick, why };
}

// ── Words for a card ──────────────────────────────────────────────────────────
/** Why a card might be played, in the language of the textbook. */
export function explainPlay(deal, seat, card) {
  const trick = deal.trick.cards;
  const trump = deal.contract.strain;
  const decl = deal.contract.declarer;
  const attacking = side(seat) === side(decl);
  const hand = remaining(deal, seat);
  const s = suitOf(card);
  const played = new Set([...deal.tricks.flatMap((t) => t.cards), ...trick]);
  const higherOut = [...Array(13).keys()].map((r) => s * 13 + r).filter((c) => rankOf(c) > rankOf(card) && !played.has(c) && !hand.includes(c));
  if (!trick.length) {
    if (s === trump && attacking) return t('card.drawTrumps', { card: label(card) });
    if (!higherOut.length) return t('card.cash', { card: label(card), suit: one(s) });
    if (attacking) {
      const other = dummyOf(deal) === seat ? decl : dummyOf(deal);
      const theirs = remaining(deal, other).filter((c) => suitOf(c) === s);
      if (theirs.some((c) => rankOf(c) >= 9 && rankOf(c) > rankOf(card))) return other === dummyOf(deal)
        ? t('card.toDummy', { card: label(card) })
        : t('card.toHand', { card: label(card) });
    }
    return t('card.lead', { card: label(card) });
  }
  const led = suitOf(trick[0]);
  const winnerNow = trickWinner(trick, deal.trick.leader, trump);
  const wins = trickWinner([...trick, card], deal.trick.leader, trump) === seat;
  const lowest = hand.filter((c) => suitOf(c) === s).every((c) => rankOf(c) >= rankOf(card));
  if (s !== led) {
    if (s === trump) return wins ? t('card.ruff', { suit: nm(led) }) : t('card.trumpLoses');
    if (side(winnerNow) === side(seat)) return t('card.discardWinning', { card: label(card) });
    return t('card.discard', { card: label(card) });
  }
  if (side(winnerNow) === side(seat) && lowest) return t('card.partnerWins');
  if (wins) {
    const cheaper = hand.filter((c) => suitOf(c) === s && rankOf(c) < rankOf(card) && trickWinner([...trick, c], deal.trick.leader, trump) === seat);
    if (!cheaper.length) return trick.length === 3 ? t('card.winCheap', { card: label(card) }) : t('card.winCheapest', { card: label(card) });
    return t('card.win', { card: label(card) });
  }
  if (trick.length === 1 && lowest) return t('card.second');
  if (trick.length === 2 && !lowest) return t('card.third', { card: label(card) });
  if (lowest) return t('card.lowest');
  return t('card.play', { card: label(card) });
}

void SUITS;
