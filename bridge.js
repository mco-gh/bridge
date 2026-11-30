// The rules of contract bridge: cards, the auction, the play and the score.
// Pure functions over plain objects, so a deal can be copied with
// structuredClone, sent over the network as JSON and undone by keeping copies.
//
// A card is a number 0–51: suit * 13 + rank, with suits 0 ♣, 1 ♦, 2 ♥, 3 ♠
// and ranks 0 (the two) to 12 (the ace). Seats are 0 North, 1 East, 2 South,
// 3 West; partners are two apart. A strain is a suit or 4, no trumps.
// A call is a string: '1C' … '7N', or 'P' (pass), 'X' (double), 'XX' (redouble).

export const SUITS = ['♣', '♦', '♥', '♠'];
export const SUIT_NAMES = ['clubs', 'diamonds', 'hearts', 'spades'];
export const STRAINS = ['♣', '♦', '♥', '♠', 'NT'];
export const STRAIN_LETTERS = 'CDHSN';
export const SEATS = ['North', 'East', 'South', 'West'];
export const SEAT_LETTERS = 'NESW';
export const RANKS = '23456789TJQKA';

export const suitOf = (card) => Math.floor(card / 13);
export const rankOf = (card) => card % 13;
export const card = (suit, rank) => suit * 13 + rank;
export const partner = (seat) => (seat + 2) % 4;
export const side = (seat) => seat % 2;              // 0 North–South, 1 East–West
export const isCard = (c) => Number.isInteger(c) && c >= 0 && c < 52;

export const rankLabel = (c) => (rankOf(c) === 8 ? '10' : RANKS[rankOf(c)]);
export const label = (c) => `${SUITS[suitOf(c)]}${rankLabel(c)}`;
const RANK_NAMES = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
export const cardName = (c) => `${RANK_NAMES[rankOf(c)]} of ${SUIT_NAMES[suitOf(c)]}`;

/** Sort a hand for display: spades, hearts, clubs, diamonds alternate colors; high to low. */
const DISPLAY_SUITS = [3, 2, 0, 1];
export function sortHand(cards) {
  return [...cards].sort((a, b) =>
    DISPLAY_SUITS.indexOf(suitOf(a)) - DISPLAY_SUITS.indexOf(suitOf(b)) || rankOf(b) - rankOf(a));
}

// ── Calls ─────────────────────────────────────────────────────────────────────
export const bid = (level, strain) => `${level}${STRAIN_LETTERS[strain]}`;
export function parseBid(call) {
  const m = /^([1-7])([CDHSN])$/.exec(call ?? '');
  return m ? { level: Number(m[1]), strain: STRAIN_LETTERS.indexOf(m[2]) } : null;
}
export const bidRank = (call) => {
  const b = parseBid(call);
  return b ? (b.level - 1) * 5 + b.strain : -1;
};
export const isCall = (call) => call === 'P' || call === 'X' || call === 'XX' || Boolean(parseBid(call));

/** How a call looks on screen: 1♠, 3NT, Pass, Dbl, Rdbl. */
export function callLabel(call) {
  if (call === 'P') return 'Pass';
  if (call === 'X') return 'Dbl';
  if (call === 'XX') return 'Rdbl';
  const b = parseBid(call);
  return b ? `${b.level}${STRAINS[b.strain]}` : '';
}

export function contractLabel(contract) {
  if (!contract) return 'Passed out';
  return `${contract.level}${STRAINS[contract.strain]}${['', '×', '××'][contract.doubled]}`;
}

// ── Dealing ───────────────────────────────────────────────────────────────────
/** Four hands of thirteen, shuffled with the browser's cryptographic random numbers. */
export function shuffledHands(random = cryptoRandom) {
  const deck = [...Array(52).keys()];
  for (let i = 51; i > 0; i--) {
    const j = random(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return [0, 1, 2, 3].map((seat) => deck.slice(seat * 13, seat * 13 + 13));
}

function cryptoRandom(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}

/**
 * A new deal. `vul` is [north–south vulnerable, east–west vulnerable].
 * phase: 'auction' → 'play' → 'done'
 */
export function newDeal({ number, dealer, vul, hands }) {
  return {
    number, dealer, vul: [Boolean(vul[0]), Boolean(vul[1])],
    hands: hands.map((h) => [...h]),
    auction: [],
    phase: 'auction',
    turn: dealer,
    contract: null,
    tricks: [],                 // finished tricks: { leader, cards: [4], winner }
    trick: null,                // { leader, cards: [] } while playing
    won: [0, 0],                // tricks won by each side
    result: null,
  };
}

/** The cards a seat still holds. */
export function remaining(deal, seat) {
  const gone = new Set(playedCards(deal));
  return deal.hands[seat].filter((c) => !gone.has(c));
}

export function playedCards(deal) {
  const out = [];
  for (const t of deal.tricks) out.push(...t.cards);
  if (deal.trick) out.push(...deal.trick.cards);
  return out;
}

// ── The auction ───────────────────────────────────────────────────────────────
/** Who made call number i. */
export const caller = (deal, i) => (deal.dealer + i) % 4;

/** The last bid so far, who made it, and whether it has been doubled. */
export function auctionState(auction, dealer) {
  let last = null;
  let by = -1;
  let doubled = 0;
  auction.forEach((call, i) => {
    const seat = (dealer + i) % 4;
    if (parseBid(call)) { last = call; by = seat; doubled = 0; }
    else if (call === 'X') doubled = 1;
    else if (call === 'XX') doubled = 2;
  });
  return { last, by, doubled };
}

export function legalCalls(deal) {
  if (deal.phase !== 'auction') return [];
  const seat = deal.turn;
  const { last, by, doubled } = auctionState(deal.auction, deal.dealer);
  const calls = ['P'];
  if (last && side(by) !== side(seat) && doubled === 0) calls.push('X');
  if (last && side(by) === side(seat) && doubled === 1) calls.push('XX');
  for (let r = bidRank(last) + 1; r < 35; r++) calls.push(bid(Math.floor(r / 5) + 1, r % 5));
  return calls;
}

export function auctionOver(auction) {
  const n = auction.length;
  if (n < 4) return false;
  const bids = auction.some((c) => c !== 'P');
  return bids ? auction.slice(-3).every((c) => c === 'P') : n >= 4;
}

/** Make a call for the seat whose turn it is. Returns false if it isn't legal. */
export function makeCall(deal, call) {
  if (!legalCalls(deal).includes(call)) return false;
  deal.auction.push(call);
  if (!auctionOver(deal.auction)) {
    deal.turn = (deal.turn + 1) % 4;
    return true;
  }
  const { last, by, doubled } = auctionState(deal.auction, deal.dealer);
  if (!last) {
    deal.phase = 'done';
    deal.turn = -1;
    deal.result = { passedOut: true, score: [0, 0] };
    return true;
  }
  const { level, strain } = parseBid(last);
  // The declarer is whoever on the winning side first named the strain.
  let declarer = by;
  for (let i = 0; i < deal.auction.length; i++) {
    const b = parseBid(deal.auction[i]);
    const seat = caller(deal, i);
    if (b && b.strain === strain && side(seat) === side(by)) { declarer = seat; break; }
  }
  deal.contract = { level, strain, doubled, declarer };
  deal.phase = 'play';
  deal.turn = (declarer + 1) % 4;
  deal.trick = { leader: deal.turn, cards: [] };
  return true;
}

// ── The play ──────────────────────────────────────────────────────────────────
export const dummyOf = (deal) => (deal.contract ? partner(deal.contract.declarer) : -1);

/** Who chooses the next card: the declarer plays the dummy's cards too. */
export function controller(deal, seat = deal.turn) {
  if (deal.phase === 'play' && seat === dummyOf(deal)) return deal.contract.declarer;
  return seat;
}

/** The dummy is face up once the opening lead is made. */
export const dummyVisible = (deal) =>
  deal.phase === 'done' ? Boolean(deal.contract) : deal.phase === 'play' && (deal.tricks.length > 0 || deal.trick.cards.length > 0);

export function legalCards(deal, seat = deal.turn) {
  if (deal.phase !== 'play' || seat !== deal.turn) return [];
  const hand = remaining(deal, seat);
  const led = deal.trick.cards.length ? suitOf(deal.trick.cards[0]) : -1;
  const follow = hand.filter((c) => suitOf(c) === led);
  return follow.length ? follow : hand;
}

/** Which of the trick's cards wins: the highest trump, else the highest of the suit led. */
export function trickWinner(cards, leader, trump) {
  let best = 0;
  for (let i = 1; i < cards.length; i++) {
    const a = cards[best];
    const b = cards[i];
    const beats = suitOf(b) === suitOf(a) ? rankOf(b) > rankOf(a) : suitOf(b) === trump;
    if (beats) best = i;
  }
  return (leader + best) % 4;
}

export function playCard(deal, c) {
  if (!legalCards(deal).includes(c)) return false;
  const t = deal.trick;
  t.cards.push(c);
  if (t.cards.length < 4) {
    deal.turn = (deal.turn + 1) % 4;
    return true;
  }
  const winner = trickWinner(t.cards, t.leader, deal.contract.strain);
  deal.tricks.push({ leader: t.leader, cards: [...t.cards], winner });
  deal.won[side(winner)]++;
  if (deal.tricks.length === 13) {
    deal.trick = null;
    deal.turn = -1;
    deal.phase = 'done';
    const made = deal.won[side(deal.contract.declarer)];
    deal.result = { tricks: made, ...scoreDeal(deal.contract, made, deal.vul[side(deal.contract.declarer)]) };
    return true;
  }
  deal.trick = { leader: winner, cards: [] };
  deal.turn = winner;
  return true;
}

// ── Scoring ───────────────────────────────────────────────────────────────────
const trickValue = (strain) => (strain >= 2 ? 30 : 20);

/** Points for the tricks bid and made (the "below the line" part). */
export function contractPoints({ level, strain, doubled }) {
  const base = strain === 4 ? 40 + 30 * (level - 1) : trickValue(strain) * level;
  return base * [1, 2, 4][doubled];
}

/**
 * Duplicate-style score for one deal from the declarer's point of view.
 * Returns { declarerScore, parts } where parts explain the score.
 */
export function scoreDeal(contract, made, vul) {
  const { level, strain, doubled } = contract;
  const need = level + 6;
  const parts = [];
  if (made >= need) {
    const below = contractPoints(contract);
    parts.push(['Contract', below]);
    const over = made - need;
    if (over) {
      const each = doubled ? (vul ? 200 : 100) * doubled : trickValue(strain === 4 ? 2 : strain);
      parts.push([`${over} overtrick${over > 1 ? 's' : ''}`, over * each]);
    }
    if (below >= 100) parts.push(['Game bonus', vul ? 500 : 300]);
    else parts.push(['Part-score bonus', 50]);
    if (level === 6) parts.push(['Small slam', vul ? 750 : 500]);
    if (level === 7) parts.push(['Grand slam', vul ? 1500 : 1000]);
    if (doubled) parts.push([doubled === 2 ? 'Redoubled, made' : 'Doubled, made', 50 * doubled]);
    return { declarerScore: parts.reduce((s, [, p]) => s + p, 0), parts, below, over };
  }
  const down = need - made;
  let pen = 0;
  if (!doubled) pen = down * (vul ? 100 : 50);
  else {
    for (let k = 1; k <= down; k++) {
      if (vul) pen += k === 1 ? 200 : 300;
      else pen += k === 1 ? 100 : k <= 3 ? 200 : 300;
    }
    pen *= doubled;
  }
  parts.push([`Down ${down}`, -pen]);
  return { declarerScore: -pen, parts, below: 0, over: -down };
}

/** Honours for rubber bridge: 100 for four of the top five trumps in one hand, 150 for all five (or all four aces at no trumps). */
export function honours(hands, strain) {
  for (let seat = 0; seat < 4; seat++) {
    const h = hands[seat];
    if (strain === 4) {
      if ([0, 1, 2, 3].every((s) => h.includes(card(s, 12)))) return { seat, points: 150 };
      continue;
    }
    const n = [8, 9, 10, 11, 12].filter((r) => h.includes(card(strain, r))).length;
    if (n === 5) return { seat, points: 150 };
    if (n === 4) return { seat, points: 100 };
  }
  return null;
}

// ── The match: Chicago (four deals, scored one at a time) or rubber bridge ────
export const SCORING = ['chicago', 'rubber'];

export function newMatch(scoring = 'chicago') {
  return {
    scoring: SCORING.includes(scoring) ? scoring : 'chicago',
    dealNo: 0,                  // deals played (or passed out) so far
    dealer: 0,
    totals: [0, 0],             // north–south, east–west
    log: [],                    // one line per deal
    rubber: { games: [0, 0], below: [0, 0], rubbers: 0 },
  };
}

/** Who is vulnerable on the next deal. */
export function nextVul(match) {
  if (match.scoring === 'rubber') return [match.rubber.games[0] > 0, match.rubber.games[1] > 0];
  // Chicago: nobody, then the dealer's side, the dealer's side, and everybody.
  const k = match.dealNo % 4;
  if (k === 0) return [false, false];
  if (k === 3) return [true, true];
  return side(match.dealer) === 0 ? [true, false] : [false, true];
}

/** Record a finished deal in the match. Returns the log line. */
export function recordDeal(match, deal) {
  const line = { number: deal.number, dealer: deal.dealer, contract: deal.contract, tricks: deal.result.tricks ?? null, score: [0, 0], notes: [] };
  if (deal.result.passedOut) {
    line.notes.push('Passed out');
    match.log.push(line);
    // Chicago redeals with the same dealer; rubber bridge moves on.
    if (match.scoring === 'rubber') match.dealer = (match.dealer + 1) % 4;
    return line;
  }
  const decl = side(deal.contract.declarer);
  const r = deal.result;
  if (match.scoring === 'chicago') {
    line.score[decl] = Math.max(0, r.declarerScore);
    line.score[1 - decl] = Math.max(0, -r.declarerScore);
  } else {
    const ru = match.rubber;
    const vul = deal.vul[decl];
    if (r.below) {
      // Rubber: the contract counts towards game; the rest goes above the line.
      // Above the line: overtricks, slam and insult bonuses (no game or part-score bonus in rubber bridge).
      const above = r.parts.filter(([what]) => !/^(Contract|Game bonus|Part-score bonus)$/.test(what))
        .reduce((sum, [, p]) => sum + p, 0);
      line.score[decl] += r.below + above;
      ru.below[decl] += r.below;
      if (ru.below[decl] >= 100) {
        ru.games[decl]++;
        ru.below = [0, 0];
        line.notes.push(`${decl === 0 ? 'North–South' : 'East–West'} win a game`);
        if (ru.games[decl] === 2) {
          const bonus = ru.games[1 - decl] ? 500 : 700;
          line.score[decl] += bonus;
          line.notes.push(`Rubber! +${bonus}`);
          ru.games = [0, 0];
          ru.rubbers++;
        }
      }
    } else {
      line.score[1 - decl] += -r.declarerScore;
    }
    const hon = honours(deal.hands, deal.contract.strain);
    if (hon) {
      line.score[side(hon.seat)] += hon.points;
      line.notes.push(`Honours +${hon.points}`);
    }
  }
  match.totals[0] += line.score[0];
  match.totals[1] += line.score[1];
  match.log.push(line);
  match.dealNo++;
  match.dealer = (match.dealer + 1) % 4;
  return line;
}

/** Chicago comes in rounds of four deals. */
export const roundOver = (match) => match.scoring === 'chicago' && match.dealNo > 0 && match.dealNo % 4 === 0;

// ── Hand evaluation (shared by the bidder, the card player and the screen) ────
export function hcp(cards) {
  let n = 0;
  for (const c of cards) n += Math.max(0, rankOf(c) - 8);
  return n;
}

export function lengths(cards) {
  const len = [0, 0, 0, 0];
  for (const c of cards) len[suitOf(c)]++;
  return len;
}

/** PBN for DDS: "N:spades.hearts.diamonds.clubs ..." for each seat clockwise from `first`. */
export function pbn(hands, first = 0) {
  return `${SEAT_LETTERS[first]}:${[0, 1, 2, 3].map((k) => {
    const h = hands[(first + k) % 4];
    return [3, 2, 1, 0].map((s) => h.filter((c) => suitOf(c) === s).sort((a, b) => b - a).map((c) => RANKS[rankOf(c)]).join('')).join('.');
  }).join(' ')}`;
}
