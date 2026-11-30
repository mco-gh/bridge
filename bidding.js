// The computer's bidding: a compact Standard American (SAYC-style) system.
//
// Every situation produces an ordered list of rules. A rule is a call, a test
// on the hand, what the call shows (points and suit lengths) and a sentence
// explaining it. The same rules work both ways:
//   choose()   picks the first rule whose test fits your hand;
//   explain()  finds the rule that matches a call someone made, which tells
//              everyone (and the coach) what that call shows.
// What each player's calls have shown is added up as the auction goes, so a
// bidder knows roughly what partner holds. When no rule fits, a "captain"
// adds up the partnership's points and fits and places the contract.
import {
  SUIT_NAMES, STRAINS, parseBid, bid, bidRank, auctionState, side, partner,
  hcp, lengths, suitOf, rankOf, card, callLabel,
} from './bridge.js';

// ── Hand evaluation ───────────────────────────────────────────────────────────
export function evaluate(cards) {
  const len = lengths(cards);
  const points = hcp(cards);
  const has = (s, r) => cards.includes(card(s, r));
  const sorted = [...len].sort((a, b) => b - a);
  const doubletons = len.filter((n) => n === 2).length;
  const bal = Math.min(...len) >= 2 && doubletons <= 1;
  const honors = (s, top = 5) => [12, 11, 10, 9, 8].slice(0, top).filter((r) => has(s, r)).length;
  return {
    cards, len, hcp: points, bal,
    tp: points + len.reduce((sum, n) => sum + Math.max(0, n - 4), 0),     // with length points
    rule20: points + sorted[0] + sorted[1],
    aces: [0, 1, 2, 3].filter((s) => has(s, 12)).length,
    has, honors,
    good: (s) => honors(s, 3) >= 2 || honors(s, 5) >= 3,                      // a decent suit to bid on its own
    stop: (s) => has(s, 12) || (has(s, 11) && len[s] >= 2) || (has(s, 10) && len[s] >= 3) || (has(s, 9) && len[s] >= 4),
    /** Points counting shortness, once a fit with `trump` is found. */
    support(trump) {
      let extra = 0;
      for (let s = 0; s < 4; s++) {
        if (s === trump) continue;
        const k = len[s];
        if (len[trump] >= 4) extra += k === 0 ? 5 : k === 1 ? 3 : k === 2 ? 1 : 0;
        else extra += k === 0 ? 3 : k === 1 ? 2 : k === 2 ? 1 : 0;
      }
      return points + extra;
    },
  };
}

// ── Words ─────────────────────────────────────────────────────────────────────
const nm = (s) => SUIT_NAMES[s];
const one = (s) => nm(s).replace(/s$/, '');
const pts = (lo, hi) => (hi >= 37 ? `${lo}+ points` : lo <= 0 ? `fewer than ${hi + 1} points` : lo === hi ? `${lo} points` : `${lo}–${hi} points`);
const L = (call) => callLabel(call);

// ── What calls show ───────────────────────────────────────────────────────────
const blankInfo = () => ({ hcp: [0, 37], len: [[0, 13], [0, 13], [0, 13], [0, 13]], forcing: false, bid: false });

function addShow(info, show, call) {
  if (call !== 'P') info.bid = true;
  info.forcing = Boolean(show?.forcing);
  if (!show) return;
  if (show.hcp) {
    const lo = Math.max(info.hcp[0], show.hcp[0]);
    const hi = Math.min(info.hcp[1], show.hcp[1]);
    info.hcp = lo <= hi ? [lo, hi] : [...show.hcp];   // contradictions: trust the latest call
  }
  for (const [s, [lo0, hi0]] of Object.entries(show.len ?? {})) {
    const cur = info.len[s];
    const lo = Math.max(cur[0], lo0);
    const hi = Math.min(cur[1], hi0);
    info.len[s] = lo <= hi ? [lo, hi] : [lo0, hi0];
  }
}

const R = (call, test, show, why) => ({ call, test, show, why });

// ── The auction from one seat's point of view ─────────────────────────────────
function makeCtx(auction, dealer, vul, info) {
  const n = auction.length;
  const seat = (dealer + n) % 4;
  const calls = auction.map((call, i) => ({ call, seat: (dealer + i) % 4, i }));
  const st = auctionState(auction, dealer);
  const last = st.last ? { ...parseBid(st.last), call: st.last, by: st.by, doubled: st.doubled } : null;
  const first = calls.find((c) => parseBid(c.call));
  const by = (s) => calls.filter((c) => c.seat === s).map((c) => c.call);
  const acts = (s) => by(s).filter((c) => c !== 'P');
  const ctx = {
    n, seat, dealer, calls, last, info,
    pd: partner(seat), lho: (seat + 1) % 4, rho: (seat + 3) % 4,
    opener: first ? first.seat : -1,
    openCall: first?.call ?? null,
    openIdx: first?.i ?? -1,
    vulUs: Boolean(vul?.[side(seat)]),
    by, acts,
    ours: (s) => side(s) === side(seat),
    legal(call) {
      if (call === 'P') return true;
      if (call === 'X') return Boolean(last) && side(last.by) !== side(seat) && last.doubled === 0;
      if (call === 'XX') return Boolean(last) && side(last.by) === side(seat) && last.doubled === 1;
      const b = parseBid(call);
      return Boolean(b) && bidRank(call) > bidRank(last?.call);
    },
    /** The cheapest bid in a strain, or null above seven. */
    cheap(strain, jump = 0) {
      let level = !last ? 1 : strain > last.strain ? last.level : last.level + 1;
      level += jump;
      return level <= 7 ? bid(level, strain) : null;
    },
    /** Strains a seat has bid. */
    strainsOf(s) { return acts(s).map(parseBid).filter(Boolean).map((b) => b.strain); },
  };
  ctx.theirStrains = [...new Set([...ctx.strainsOf(ctx.lho), ...ctx.strainsOf(ctx.rho)])].filter((s) => s < 4);
  return ctx;
}

/** Replay the auction, adding up what each call showed. */
function analyse(auction, dealer, vul) {
  const info = [0, 1, 2, 3].map(blankInfo);
  const meanings = [];
  for (let i = 0; i < auction.length; i++) {
    const ctx = makeCtx(auction.slice(0, i), dealer, vul, info);
    const call = auction[i];
    const rule = rulesFor(ctx).find((r) => r.call === call);
    const meaning = rule ? { why: rule.why, show: rule.show } : generic(ctx, call);
    addShow(info[ctx.seat], meaning.show, call);
    meanings.push(meaning.why);
  }
  return { info, meanings };
}

/** What a call means in the system, in words. */
export function explain(auction, dealer, vul, i) {
  return analyse(auction.slice(0, i + 1), dealer, vul).meanings[i];
}

/** The computer's call for this hand, with the reason. */
export function choose(cards, auction, dealer, vul) {
  const { info } = analyse(auction, dealer, vul);
  const ctx = makeCtx(auction, dealer, vul, info);
  const h = evaluate(cards);
  const special = blackwood(ctx).find((r) => r.decide);
  if (special) return special.decide(h);
  for (const rule of rulesFor(ctx)) {
    if (!rule.call || !ctx.legal(rule.call)) continue;
    let ok = false;
    try { ok = rule.test(h, ctx); } catch { ok = false; }
    if (ok) return { call: rule.call, why: typeof rule.why === 'function' ? rule.why(h) : rule.why };
  }
  return captain(h, ctx);
}

/** A plain meaning for calls the system has no rule for. */
function generic(ctx, call) {
  if (call === 'P') return { why: 'Pass.', show: null };
  if (call === 'X') {
    const takeout = ctx.last && ctx.last.level <= 2 && !ctx.acts(ctx.pd).length && ctx.last.strain < 4;
    return { why: takeout ? 'Takeout double: asks partner to bid one of the other suits.' : 'Penalty double: expects to beat the contract.', show: null };
  }
  if (call === 'XX') return { why: 'Redouble.', show: null };
  const b = parseBid(call);
  if (call === '4N' && agreedSuit(ctx) !== null) return { why: 'Blackwood: asks partner how many aces they hold, on the way to a slam.', show: null };
  if (b.strain === 4) return { why: `Natural, to play in ${L(call)}.`, show: null };
  if (ctx.strainsOf(ctx.pd).includes(b.strain)) return { why: `Supports partner’s ${nm(b.strain)}.`, show: { len: { [b.strain]: [3, 13] } } };
  if (ctx.strainsOf(ctx.seat).includes(b.strain)) return { why: `Rebids the ${nm(b.strain)}: a long suit.`, show: { len: { [b.strain]: [5, 13] } } };
  if (ctx.theirStrains.includes(b.strain)) return { why: `Bids the opponents’ suit (a cue bid): a strong hand.`, show: null };
  return { why: `Natural: four or more ${nm(b.strain)}.`, show: { len: { [b.strain]: [4, 13] } } };
}

// ── Which situation are we in? ────────────────────────────────────────────────
function rulesFor(ctx) {
  const { last, opener, pd, seat, lho, rho } = ctx;
  const out = [];
  const mine = ctx.acts(seat);
  const pds = ctx.acts(pd);
  const theirs = [...ctx.acts(lho), ...ctx.acts(rho)];

  out.push(...blackwood(ctx));
  if (!last) {
    out.push(...openings(ctx));
    return out;
  }
  if (ctx.ours(opener) && (ctx.openCall === '1N' || ctx.openCall === '2N') && !theirs.length && (mine.length || pds.length > 1)) {
    out.push(...oneNTContinuations(ctx));
    if (ctx.openCall === '2N' && opener === seat && pds[0] === '4N') out.push(R('6N', (h) => h.hcp >= 21, null, 'Accepts the slam invitation with a maximum.'), R('P', () => true, null, 'Declines the slam invitation.'));
  } else if (ctx.ours(opener)) {
    if (opener === pd) {
      if (!mine.length) {
        const between = ctx.calls.slice(ctx.openIdx + 1);
        const rhoCall = between.length ? between.at(-1).call : 'P';
        if (between.length === 1 && rhoCall === 'P') out.push(...responses(ctx));
        else if (between.length === 1) out.push(...contestedResponses(ctx, rhoCall));
      } else if (mine.length === 1 && pds.length === 2 && !theirs.length) {
        out.push(...responderRebid(ctx));
      }
    } else if (opener === seat && mine.length === 1 && pds.length === 1) {
      if (!theirs.length) out.push(...openerRebid(ctx));
      else if (pds[0] === 'X') out.push(...afterNegativeDouble(ctx));
    }
  } else if (!mine.length && !pds.length) {
    out.push(...overcalls(ctx));
  } else if (!mine.length && pds.length === 1) {
    out.push(...advances(ctx));
  }
  return out;
}

// ── Blackwood: 4NT asks for aces once a suit is agreed ────────────────────────
function agreedSuit(ctx) {
  // A suit both partners have bid (the latest one), else the suit the partnership has shown most of.
  const ours = ctx.calls.filter((c) => ctx.ours(c.seat) && parseBid(c.call));
  if (!ours.length) return null;
  const lastOurs = parseBid(ours.at(-1).call);
  const before = lastOurs.level === 4 && lastOurs.strain === 4 ? ours.slice(0, -1) : ours;
  if (!before.length || parseBid(before.at(-1).call).strain === 4) return null;   // 4NT over no trumps is quantitative
  const a = ctx.strainsOf(ctx.seat);
  const b = ctx.strainsOf(ctx.pd);
  for (let k = before.length - 1; k >= 0; k--) {
    const s = parseBid(before[k].call).strain;
    if (s < 4 && a.includes(s) && b.includes(s)) return s;
  }
  let best = null;
  let most = -1;
  for (let s = 3; s >= 0; s--) {
    const n = ctx.info[ctx.seat].len[s][0] + ctx.info[ctx.pd].len[s][0];
    if (n > most) { most = n; best = s; }
  }
  return best;
}

function blackwood(ctx) {
  const pds = ctx.by(ctx.pd);
  const mine = ctx.by(ctx.seat);
  const last = ctx.last;
  const trump = agreedSuit(ctx);
  // Partner asked: answer with aces.
  if (last && last.by === ctx.pd && last.call === '4N' && trump !== null) {
    return [
      R('5C', (h) => h.aces === 0 || h.aces === 4, null, 'Blackwood reply: no aces (or all four).'),
      R('5D', (h) => h.aces === 1, null, 'Blackwood reply: one ace.'),
      R('5H', (h) => h.aces === 2, null, 'Blackwood reply: two aces.'),
      R('5S', (h) => h.aces === 3, null, 'Blackwood reply: three aces.'),
    ];
  }
  // I asked and partner answered: place the contract.
  if (mine.at(-1) === '4N' && pds.length && /^5[CDHS]$/.test(pds.at(-1)) && last?.by === ctx.pd && trump !== null) {
    const answer = 'CDHS'.indexOf(pds.at(-1)[1]);
    return [{
      call: null, test: () => false, why: '', show: null,
      decide(h) {
        const theirs = answer === 0 && h.aces === 0 ? 4 : answer;
        const total = h.aces + theirs;
        const pLo = ctx.info[ctx.pd].hcp[0];
        if (total <= 2) {
          const five = bid(5, trump);
          return ctx.legal(five) ? { call: five, why: `Missing two aces: stop in ${L(five)}.` } : { call: 'P', why: 'Missing two aces: stop here.' };
        }
        if (total === 4 && h.hcp + pLo >= 36) return { call: bid(7, trump), why: `All four aces and plenty of strength: bid the grand slam, ${L(bid(7, trump))}.` };
        return { call: bid(6, trump), why: `${total === 4 ? 'All four' : 'Three'} aces between you: bid the small slam, ${L(bid(6, trump))}.` };
      },
    }];
  }
  return [];
}

// ── Opening bids ──────────────────────────────────────────────────────────────
function openingSuit(h) {
  const max = Math.max(...h.len);
  if (max >= 5) for (let s = 3; s >= 0; s--) if (h.len[s] === max) return s;
  if (h.len[1] > h.len[0]) return 1;
  if (h.len[0] > h.len[1]) return 0;
  return h.len[0] === 3 ? 0 : 1;
}

function canOpen(h, pos) {
  if (pos <= 1) return h.hcp >= 12 || (h.hcp >= 10 && h.rule20 >= 20);
  if (pos === 2) return h.hcp >= 11 || (h.hcp >= 9 && h.rule20 >= 19);
  return h.hcp >= 10 && h.hcp + h.len[3] >= 15;                     // fourth seat: the Rule of 15
}

function openings(ctx) {
  const pos = ctx.n;
  const rules = [
    R('2C', (h) => h.hcp >= 22, { hcp: [22, 37], forcing: true }, 'Strong and artificial: 22+ points. Partner must reply.'),
    R('2N', (h) => h.bal && h.hcp >= 20 && h.hcp <= 21, { hcp: [20, 21] }, 'Balanced, 20–21 points.'),
    R('1N', (h) => h.bal && h.hcp >= 15 && h.hcp <= 17, { hcp: [15, 17] }, 'Balanced, 15–17 points.'),
  ];
  for (const s of [3, 2, 1, 0]) {
    rules.push(R(bid(1, s), (h) => canOpen(h, pos) && openingSuit(h) === s,
      { hcp: [pos >= 2 ? 9 : 10, 21], len: { [s]: [s >= 2 ? 5 : 3, 13] } },
      s >= 2 ? `An opening hand (about 12–21 points) with five or more ${nm(s)}.`
        : `An opening hand (about 12–21 points) with ${s === 0 ? 'three or more clubs' : 'three or more diamonds (usually four)'} and no five-card major.`));
  }
  for (const s of [3, 2, 1]) {
    rules.push(R(bid(2, s), (h) => pos < 3 && h.len[s] === 6 && h.hcp >= 5 && h.hcp <= 10 && h.good(s),
      { hcp: [5, 10], len: { [s]: [6, 6] } }, `Weak two: a good six-card ${one(s)} suit and 5–10 points.`));
  }
  for (const s of [3, 2, 1, 0]) {
    rules.push(R(bid(3, s), (h) => pos < 3 && h.len[s] === 7 && h.hcp >= 5 && h.hcp <= 10,
      { hcp: [5, 10], len: { [s]: [7, 7] } }, `Pre-empt: seven ${nm(s)} and a weak hand (5–10 points).`));
  }
  for (const s of [3, 2]) {
    rules.push(R(bid(4, s), (h) => pos < 3 && h.len[s] >= 8 && h.hcp <= 11,
      { hcp: [4, 11], len: { [s]: [8, 13] } }, `Pre-empt: eight or more ${nm(s)} and not much else.`));
  }
  rules.push(R('P', () => true, { hcp: [0, pos === 3 ? 14 : 12] }, 'Not enough to open.'));
  return rules;
}

// ── Responding to partner's opening (no interference) ─────────────────────────
function bestNewSuit(h, choices, min = 4) {
  // The longest eligible suit; with equal length, the higher-ranking one (lowest for four-card suits).
  let best = -1;
  for (const s of choices) {
    const need = typeof min === 'function' ? min(s) : min;
    if (h.len[s] < need) continue;
    if (best < 0 || h.len[s] > h.len[best] || (h.len[s] === h.len[best] && (h.len[s] >= 5 ? s > best : s < best))) best = s;
  }
  return best;
}

function responses(ctx) {
  const o = parseBid(ctx.openCall);
  const x = o.strain;
  if (ctx.openCall === '1N') return toOneNT(ctx);
  if (ctx.openCall === '2N') return [
    R('4S', (h) => h.len[3] >= 6 && h.hcp >= 4 && h.hcp <= 12, { len: { 3: [6, 13] } }, 'Six or more spades and enough for game.'),
    R('4H', (h) => h.len[2] >= 6 && h.hcp >= 4 && h.hcp <= 12, { len: { 2: [6, 13] } }, 'Six or more hearts and enough for game.'),
    R('P', (h) => h.hcp <= 3, { hcp: [0, 3] }, 'Too weak for game opposite 20–21.'),
    R('3N', (h) => h.hcp <= 10, { hcp: [4, 10] }, 'Enough for game opposite 20–21: 4–10 points.'),
    R('4N', (h) => h.hcp <= 12, { hcp: [11, 12] }, 'Invites slam (quantitative): 11–12 points. Partner bids 6NT with a maximum.'),
    R('6N', () => true, { hcp: [13, 37] }, 'Enough for slam: 13+ points opposite 20–21.'),
  ];
  if (ctx.openCall === '2C') return [R('2D', () => true, { forcing: true }, 'Waiting: keeps the auction going so partner can describe their big hand.')];
  if (o.level === 2) return [
    R(bid(4, x), (h) => x >= 2 && h.len[x] >= 2 && h.hcp >= 15, { hcp: [15, 37], len: { [x]: [2, 13] } }, `Game: support for partner’s ${nm(x)} and 15+ points.`),
    R('3N', (h) => x === 1 && h.hcp >= 16 && [0, 2, 3].every((s) => h.stop(s)), { hcp: [16, 37] }, 'Game in no trumps: 16+ points and stoppers.'),
    R(bid(3, x), (h) => h.len[x] >= 3 && h.hcp < 15, { len: { [x]: [3, 13] } }, `Raises the pre-empt with three-card support, to make life hard for the opponents.`),
    R('P', (h) => h.hcp < 15, { hcp: [0, 14] }, 'No game opposite a weak two.'),
  ];
  if (o.level >= 3) return [
    R(bid(4, x), (h) => x >= 2 && o.level === 3 && h.len[x] >= 2 && h.hcp >= 15, { hcp: [15, 37] }, `Game: support for partner’s ${nm(x)} and 15+ points.`),
    R('3N', (h) => x < 2 && o.level === 3 && h.hcp >= 16 && [0, 1, 2, 3].filter((s) => s !== x).every((s) => h.stop(s)), { hcp: [16, 37] }, 'Game in no trumps, counting on partner’s long suit.'),
    R('P', (h) => h.hcp < 16, { hcp: [0, 15] }, 'Leave partner’s pre-empt alone.'),
  ];
  // One of a suit.
  const rules = [R('P', (h) => h.hcp < 6 && !(x >= 2 && h.len[x] >= 5 && h.support(x) >= 6), { hcp: [0, 5] }, 'Fewer than 6 points: pass.')];
  if (x >= 2) {
    const M = x;
    rules.push(
      R(bid(4, M), (h) => h.len[M] >= 5 && h.hcp < 10 && Math.min(...h.len) <= 1, { hcp: [0, 9], len: { [M]: [5, 13] } }, `Pre-emptive raise: five or more ${nm(M)}, a short suit and fewer than 10 points.`),
      R('2N', (h) => h.len[M] >= 4 && h.hcp >= 13, { hcp: [13, 37], len: { [M]: [4, 13] }, forcing: true }, `Jacoby 2NT: four or more ${nm(M)} and 13+ points, forcing to game.`),
      R(bid(3, M), (h) => h.len[M] >= 3 && h.support(M) >= 10 && h.support(M) <= 12, { hcp: [9, 12], len: { [M]: [3, 13] } }, `Limit raise: three or more ${nm(M)} and 10–12 points (counting short suits). Invites game.`),
      R(bid(2, M), (h) => h.len[M] >= 3 && h.support(M) >= 6 && h.support(M) <= 9, { hcp: [5, 9], len: { [M]: [3, 13] } }, `Simple raise: three or more ${nm(M)} and 6–9 points (counting short suits).`),
    );
    if (M === 2) rules.push(R('1S', (h) => h.len[3] >= 4 && h.hcp >= 6, { hcp: [6, 37], len: { 3: [4, 13] }, forcing: true }, 'Four or more spades and 6+ points. Forcing for one round.'));
    for (const s of [0, 1, 2].filter((s) => s < M)) {
      rules.push(R(bid(2, s), (h) => h.hcp >= 11 && bestNewSuit(h, [0, 1, 2].filter((t) => t < M), (t) => (t === 2 ? 5 : 4)) === s,
        { hcp: [11, 37], len: { [s]: [s === 2 ? 5 : 4, 13] }, forcing: true }, `A new suit at the two level: ${s === 2 ? 'five' : 'four'} or more ${nm(s)} and 11+ points. Forcing.`));
    }
    rules.push(
      R('1N', (h) => h.hcp <= 10, { hcp: [6, 10] }, `6–10 points and no fit for partner’s ${nm(M)} (not forcing).`),
      R('2C', (h) => h.hcp >= 11, { hcp: [11, 37], len: { 0: [3, 13] }, forcing: true }, 'A new suit at the two level: 11+ points (sometimes only three clubs when there’s nothing better). Forcing.'),
    );
    return rules;
  }
  // Partner opened a minor.
  const m = x;
  const major = (h) => (h.len[3] >= 4 && h.len[3] > h.len[2] ? 3 : h.len[2] >= 4 ? 2 : h.len[3] >= 4 ? 3 : -1);
  const noMajor = (h) => h.len[2] < 4 && h.len[3] < 4;
  const raiseLen = m === 0 ? 5 : 4;
  rules.push(
    R('1H', (h) => h.hcp >= 6 && major(h) === 2, { hcp: [6, 37], len: { 2: [4, 13] }, forcing: true }, 'Four or more hearts and 6+ points. Forcing for one round.'),
    R('1S', (h) => h.hcp >= 6 && major(h) === 3, { hcp: [6, 37], len: { 3: [4, 13] }, forcing: true }, 'Four or more spades and 6+ points. Forcing for one round.'),
  );
  if (m === 0) rules.push(R('1D', (h) => h.hcp >= 6 && h.len[1] >= 4 && noMajor(h) && !(h.bal && h.len[1] === 4 && h.hcp <= 10 && false), { hcp: [6, 37], len: { 1: [4, 13] }, forcing: true }, 'Four or more diamonds, no four-card major, 6+ points. Forcing for one round.'));
  rules.push(
    R(bid(2, m), (h) => noMajor(h) && h.len[m] >= raiseLen && h.hcp >= 6 && h.hcp <= 10, { hcp: [6, 10], len: { [m]: [raiseLen, 13] } }, `Raise: ${raiseLen}+ ${nm(m)}, 6–10 points and no four-card major.`),
    R('1N', (h) => noMajor(h) && h.hcp >= 6 && h.hcp <= 10, { hcp: [6, 10], len: { 2: [0, 3], 3: [0, 3] } }, '6–10 points, no four-card major.'),
    R('2N', (h) => noMajor(h) && h.bal && h.hcp >= 11 && h.hcp <= 12, { hcp: [11, 12], len: { 2: [0, 3], 3: [0, 3] } }, 'Balanced, 11–12 points, no four-card major. Invites game.'),
    R('3N', (h) => noMajor(h) && h.bal && h.hcp >= 13 && h.hcp <= 15, { hcp: [13, 15], len: { 2: [0, 3], 3: [0, 3] } }, 'Balanced, 13–15 points, no four-card major: game.'),
    R(bid(3, m), (h) => noMajor(h) && h.len[m] >= raiseLen && h.hcp >= 11 && h.hcp <= 12, { hcp: [11, 12], len: { [m]: [raiseLen, 13] } }, `Limit raise: ${raiseLen}+ ${nm(m)} and 11–12 points. Invites game.`),
  );
  if (m === 1) rules.push(R('2C', (h) => h.hcp >= 11 && h.len[0] >= 4 && noMajor(h), { hcp: [11, 37], len: { 0: [4, 13] }, forcing: true }, 'Four or more clubs and 11+ points. Forcing.'));
  return rules;
}

// ── After partner's 1NT (and the conventions that go with it) ─────────────────
function toOneNT(ctx) {
  return [
    R('2H', (h) => h.len[3] >= 5 && h.len[3] >= h.len[2], { len: { 3: [5, 13] }, forcing: true }, 'Jacoby transfer: five or more spades. Partner must bid 2♠.'),
    R('2D', (h) => h.len[2] >= 5 && h.len[2] > h.len[3], { len: { 2: [5, 13] }, forcing: true }, 'Jacoby transfer: five or more hearts. Partner must bid 2♥.'),
    R('P', (h) => h.hcp <= 7, { hcp: [0, 7] }, 'Fewer than 8 points: no game opposite 15–17.'),
    R('2C', (h) => h.len[2] === 4 || h.len[3] === 4, { hcp: [8, 37], forcing: true }, 'Stayman: asks partner for a four-card major. Shows 8+ points and usually a four-card major.'),
    R('2N', (h) => h.hcp <= 9, { hcp: [8, 9] }, '8–9 points: invites game. Partner bids 3NT with a maximum.'),
    R('3N', (h) => h.hcp <= 15, { hcp: [10, 15] }, '10–15 points: enough for game, not slam.'),
    R('4N', (h) => h.hcp <= 17, { hcp: [16, 17] }, 'Quantitative: 16–17 points invites slam. Partner bids 6NT with a maximum.'),
    R('6N', () => true, { hcp: [18, 37] }, 'Enough for slam: 18+ points opposite 15–17.'),
  ];
}

function oneNTContinuations(ctx) {
  // ctx.seat is the 1NT opener (or responder) in an uncontested 1NT auction.
  const calls = ctx.calls.map((c) => c.call).slice(ctx.openIdx);
  const seq = calls.filter((_, k) => k % 2 === 0);      // our side's calls only (the opponents passed)
  const s = seq.join('-');
  const pi = ctx.info[ctx.pd];
  switch (s) {
    case '1N-2C': return [
      R('2H', (h) => h.len[2] >= 4, { len: { 2: [4, 5] } }, 'Answering Stayman: four hearts (maybe four spades too).'),
      R('2S', (h) => h.len[3] >= 4, { len: { 3: [4, 5], 2: [0, 3] } }, 'Answering Stayman: four spades, not four hearts.'),
      R('2D', () => true, { len: { 2: [0, 3], 3: [0, 3] } }, 'Answering Stayman: no four-card major.'),
    ];
    case '1N-2D': return [R('2H', () => true, null, 'Completes the transfer to hearts, as agreed.')];
    case '1N-2H': return [R('2S', () => true, null, 'Completes the transfer to spades, as agreed.')];
    case '1N-2N': return [R('3N', (h) => h.hcp >= 16, { hcp: [16, 17] }, 'Accepts the invitation with 16–17.'), R('P', () => true, { hcp: [15, 15] }, 'A minimum 15: declines the invitation.')];
    case '1N-4N': return [R('6N', (h) => h.hcp >= 17 || (h.hcp === 16 && h.tp >= 17), { hcp: [16, 17] }, 'Accepts the slam invitation with a maximum.'), R('P', () => true, null, 'Declines the slam invitation.')];
    case '1N-2C-2D':
    case '1N-2C-2H':
    case '1N-2C-2S': {
      const shown = { '2D': -1, '2H': 2, '2S': 3 }[seq[2]];
      const fit = (h) => shown >= 0 && h.len[shown] >= 4;
      return [
        R(bid(4, Math.max(shown, 0)), (h) => fit(h) && h.hcp >= 10, { hcp: [10, 15] }, `A fit in ${nm(Math.max(shown, 0))} and game values.`),
        R(bid(3, Math.max(shown, 0)), (h) => fit(h) && h.hcp <= 9, { hcp: [8, 9] }, `A fit in ${nm(Math.max(shown, 0))}, 8–9 points: invites game.`),
        R('2N', (h) => h.hcp <= 9, { hcp: [8, 9] }, '8–9 points and no major fit: invites game.'),
        R('3N', (h) => h.hcp <= 15, { hcp: [10, 15] }, 'Game values and no major fit.'),
      ];
    }
    case '1N-2C-2H-2N': return [
      R('4S', (h) => h.len[3] >= 4 && h.hcp >= 16, null, 'Partner must have four spades (they used Stayman and didn’t raise hearts): play the spade game with a maximum.'),
      R('3S', (h) => h.len[3] >= 4, null, 'Four spades too, but a minimum.'),
      R('3N', (h) => h.hcp >= 16, null, 'Accepts the invitation.'), R('P', () => true, null, 'A minimum: declines.'),
    ];
    case '1N-2C-2H-3N': return [R('4S', (h) => h.len[3] >= 4, null, 'Partner must have four spades: the spade game is better.'), R('P', () => true, null, 'Happy in 3NT.')];
    case '1N-2C-2H-3H':
    case '1N-2C-2S-3S': {
      const M = seq[3] === '3H' ? 2 : 3;
      return [R(bid(4, M), (h) => h.hcp >= 16, null, 'Accepts the game invitation with a maximum.'), R('P', () => true, null, 'A minimum: declines.')];
    }
    case '1N-2D-2H':
    case '1N-2H-2S': {
      const M = seq[1] === '2D' ? 2 : 3;
      return [
        R('P', (h) => h.hcp <= 7, { hcp: [0, 7] }, `Weak: happy to play in 2${STRAINS[M]}.`),
        R('2N', (h) => h.hcp <= 9 && h.len[M] === 5, { hcp: [8, 9], len: { [M]: [5, 5] } }, `Exactly five ${nm(M)}, 8–9 points: invites game.`),
        R(bid(3, M), (h) => h.hcp <= 9, { hcp: [8, 9], len: { [M]: [6, 13] } }, `Six or more ${nm(M)}, 8–9 points: invites game.`),
        R('3N', (h) => h.hcp <= 15 && h.len[M] === 5, { hcp: [10, 15], len: { [M]: [5, 5] } }, `Five ${nm(M)} and game values: partner chooses 3NT or 4${STRAINS[M]}.`),
        R(bid(4, M), (h) => h.hcp <= 15, { hcp: [10, 15], len: { [M]: [6, 13] } }, `Six or more ${nm(M)} and game values.`),
      ];
    }
    case '1N-2D-2H-2N':
    case '1N-2H-2S-2N':
    case '1N-2D-2H-3N':
    case '1N-2H-2S-3N':
    case '1N-2D-2H-3H':
    case '1N-2H-2S-3S': {
      const M = seq[1] === '2D' ? 2 : 3;
      const next = seq[3];
      if (next === '2N') return [
        R(bid(4, M), (h) => h.len[M] >= 3 && h.hcp >= 16, null, `Three-card support and a maximum: game in ${nm(M)}.`),
        R(bid(3, M), (h) => h.len[M] >= 3, null, `Three-card support but a minimum.`),
        R('3N', (h) => h.hcp >= 16, null, 'A maximum, only two of partner’s suit.'),
        R('P', () => true, null, 'A minimum with only two of partner’s suit.'),
      ];
      if (next === '3N') return [R(bid(4, M), (h) => h.len[M] >= 3, null, `Three-card support: prefers the major-suit game.`), R('P', () => true, null, 'Only two of partner’s suit: stays in 3NT.')];
      return [R(bid(4, M), (h) => h.hcp >= 16 || h.len[M] >= 4, null, 'Accepts the invitation.'), R('P', () => true, null, 'A minimum: declines.')];
    }
    default:
      void pi;
      return [];
  }
}

// ── Opener's second bid (no interference) ─────────────────────────────────────
function openerRebid(ctx) {
  if (ctx.openCall === '1N' || ctx.openCall === '2N') return oneNTContinuations(ctx).concat(ctx.openCall === '2N' ? [
    R('6N', (h) => ctx.acts(ctx.pd)[0] === '4N' && h.hcp >= 21, null, 'Accepts the slam invitation with a maximum.'),
  ] : []);
  const x = parseBid(ctx.openCall).strain;
  const r = ctx.acts(ctx.pd)[0];
  const rb = parseBid(r);
  if (ctx.openCall === '2C') {
    return [
      R('2N', (h) => h.bal && h.hcp <= 24, { hcp: [22, 24] }, 'Balanced, 22–24 points.'),
      R('3N', (h) => h.bal, { hcp: [25, 37] }, 'Balanced, 25+ points.'),
      ...[3, 2, 1, 0].map((s) => R(ctx.cheap(s), (h) => openingSuit(h) === s, { len: { [s]: [5, 13] }, forcing: true }, `Natural: a long ${one(s)} suit in a strong hand. Forcing to game.`)),
    ];
  }
  if (parseBid(ctx.openCall).level > 1) return [];
  const rules = [];
  const own6 = (h) => h.len[x] >= 6;
  // Raises of my major.
  if (x >= 2 && r === bid(2, x)) return [
    R(bid(4, x), (h) => h.tp >= 19, { hcp: [17, 21] }, 'Enough for game opposite a simple raise.'),
    R(bid(3, x), (h) => h.tp >= 16, { hcp: [15, 18] }, '16–18 points: invites game. Partner bids game with a maximum.'),
    R('P', () => true, { hcp: [10, 15] }, 'A minimum opening: no game opposite a simple raise.'),
  ];
  if (x >= 2 && r === bid(3, x)) return [R(bid(4, x), (h) => h.tp >= 14, { hcp: [13, 21] }, 'Accepts the limit raise.'), R('P', () => true, { hcp: [10, 13] }, 'A bare minimum: declines the limit raise.')];
  if (x >= 2 && r === '2N') return [
    R(bid(3, x), (h) => h.hcp >= 15, { hcp: [15, 21] }, 'Jacoby reply: 15+ points, interested in slam.'),
    R(bid(4, x), () => true, { hcp: [10, 14] }, 'Jacoby reply: a minimum opening, sign off in game.'),
  ];
  if (r === bid(4, x)) return [R('P', () => true, null, 'Partner has placed the contract.')];
  // Raises of my minor.
  if (x < 2 && r === bid(2, x)) return [
    R('3N', (h) => h.bal && h.hcp >= 18, { hcp: [18, 19] }, 'Balanced 18–19: game in no trumps.'),
    R('2N', (h) => h.bal && h.hcp >= 16, { hcp: [16, 17] }, 'Balanced 16–17: invites 3NT.'),
    R(bid(3, x), (h) => h.tp >= 16, { hcp: [15, 18] }, 'Extra values and a long suit: invites game.'),
    R('P', () => true, { hcp: [10, 15] }, 'A minimum: no game opposite a simple raise.'),
  ];
  if (x < 2 && r === bid(3, x)) return [
    R('3N', (h) => h.hcp >= 14 && [0, 1, 2, 3].filter((s) => s !== x).filter((s) => h.stop(s)).length >= 2, { hcp: [14, 21] }, 'Accepts the invitation in no trumps, the easier game.'),
    R(bid(5, x), (h) => h.tp >= 17, { hcp: [15, 21] }, 'Accepts the invitation in the minor.'),
    R('P', () => true, { hcp: [10, 13] }, 'A minimum: declines.'),
  ];
  if (r === '2N') return [R('3N', (h) => h.hcp >= 14, { hcp: [14, 21] }, 'Accepts the invitation: game.'), R(bid(3, x), (h) => own6(h), { len: { [x]: [6, 13] } }, 'A minimum with a long suit: prefers to play in it.'), R('P', () => true, { hcp: [10, 13] }, 'A minimum: declines.')];
  if (r === '3N') return [R('P', () => true, null, 'Partner has chosen the game.')];
  if (r === '1N') {
    rules.push(
      R('2N', (h) => h.bal && h.hcp >= 18, { hcp: [18, 19] }, 'Balanced 18–19: invites 3NT.'),
      R(bid(3, x), (h) => own6(h) && h.tp >= 17, { hcp: [16, 18], len: { [x]: [6, 13] } }, `Six or more ${nm(x)} and 16–18 points: invites game.`),
      R(bid(2, x), (h) => own6(h) && h.tp <= 16, { hcp: [10, 15], len: { [x]: [6, 13] } }, `Six or more ${nm(x)}, a minimum.`),
    );
    for (const z of [0, 1, 2, 3].filter((z) => z !== x)) {
      const reverse = z > x;
      rules.push(R(bid(2, z), (h) => h.len[z] >= 4 && !h.bal && (reverse ? h.hcp >= 17 : h.hcp <= 18) && bestNewSuit(h, [0, 1, 2, 3].filter((t) => t !== x && (t < x || h.hcp >= 17))) === z,
        { hcp: reverse ? [17, 21] : [12, 18], len: { [z]: [4, 13] }, forcing: reverse },
        reverse ? `A reverse: four or more ${nm(z)}, longer ${nm(x)}, and 17+ points. Forcing.` : `A second suit: four or more ${nm(z)}.`));
    }
    rules.push(R('P', (h) => h.hcp <= 16, { hcp: [12, 14] }, 'A minimum: happy in 1NT.'));
    return rules;
  }
  if (rb && rb.level === 1 && rb.strain !== 4) {
    const y = rb.strain;
    if (y >= 2) rules.push(
      R(bid(4, y), (h) => h.len[y] >= 4 && h.support(y) >= 19, { hcp: [18, 21], len: { [y]: [4, 13] } }, `Four-card support for partner’s ${nm(y)} and 19+ points: game.`),
      R(bid(3, y), (h) => h.len[y] >= 4 && h.support(y) >= 16, { hcp: [15, 18], len: { [y]: [4, 13] } }, `Four-card support for partner’s ${nm(y)} and 16–18 points: invites game.`),
      R(bid(2, y), (h) => h.len[y] >= 4, { hcp: [11, 15], len: { [y]: [4, 13] } }, `Four-card support for partner’s ${nm(y)} and a minimum opening.`),
    );
    if (y === 2 && x < 2) rules.push(R('1S', (h) => h.len[3] >= 4 && h.hcp <= 18, { len: { 3: [4, 13] } }, 'Four spades too: shows them at the one level.'));
    if (y === 1 && x === 0) rules.push(R(bid(1, 2), (h) => h.len[2] >= 4 && h.hcp <= 18, { len: { 2: [4, 13] } }, 'Four hearts: shows them at the one level.'), R('1S', (h) => h.len[3] >= 4 && h.hcp <= 18, { len: { 3: [4, 13] } }, 'Four spades: shows them at the one level.'));
    rules.push(
      R('2N', (h) => h.bal && h.hcp >= 18 && h.hcp <= 19, { hcp: [18, 19] }, 'Balanced, 18–19 points.'),
      R('1N', (h) => h.bal && h.hcp <= 14, { hcp: [12, 14] }, 'Balanced, 12–14 points.'),
      R(bid(3, x), (h) => own6(h) && h.tp >= 17, { hcp: [16, 18], len: { [x]: [6, 13] } }, `Six or more ${nm(x)} and 16–18 points.`),
    );
    for (const z of [0, 1, 2, 3].filter((z) => z !== x && z !== y)) {
      const reverse = z > x;
      const level = z > y ? 1 : 2;
      if (level === 1) rules.push(R(bid(1, z), (h) => h.len[z] >= 4, { len: { [z]: [4, 13] } }, `A second suit at the one level: four or more ${nm(z)}.`));
      else rules.push(R(bid(2, z), (h) => h.len[z] >= 4 && !h.bal && (reverse ? h.hcp >= 17 : true), { hcp: reverse ? [17, 21] : [12, 18], len: { [z]: [4, 13] }, forcing: reverse },
        reverse ? `A reverse: four or more ${nm(z)}, longer ${nm(x)}, and 17+ points. Forcing.` : `A second suit: four or more ${nm(z)}.`));
    }
    rules.push(R(bid(2, x), (h) => h.len[x] >= 5, { len: { [x]: [5, 13] } }, `A minimum with five or more ${nm(x)}.`), R('1N', () => true, { hcp: [12, 14] }, 'A minimum with nothing else to show.'));
    return rules;
  }
  if (rb && rb.level === 2 && rb.strain !== x && rb.strain < 4) {
    const y = rb.strain;
    rules.push(
      R(bid(3, y), (h) => h.len[y] >= (y >= 2 ? 3 : 4), { len: { [y]: [y >= 2 ? 3 : 4, 13] } }, `Support for partner’s ${nm(y)}.`),
      R(ctx.cheap(x), (h) => own6(h), { len: { [x]: [6, 13] } }, `Six or more ${nm(x)}.`),
    );
    for (const z of [0, 1, 2, 3].filter((z) => z !== x && z !== y && z < x && z > y)) {
      rules.push(R(bid(2, z), (h) => h.len[z] >= 4, { len: { [z]: [4, 13] } }, `A second suit: four or more ${nm(z)}.`));
    }
    rules.push(
      R('2N', (h) => h.bal && h.hcp <= 14, { hcp: [12, 14] }, 'Balanced, 12–14 points.'),
      R('3N', (h) => h.bal, { hcp: [18, 19] }, 'Balanced, 18–19 points.'),
      R(ctx.cheap(x), () => true, { len: { [x]: [5, 13] } }, `Nothing else to say: rebids the ${nm(x)}.`),
    );
    return rules;
  }
  return rules;
}

function responderRebid(ctx) {
  // Uncontested: partner opened, I responded, partner rebid.
  if (ctx.openCall === '1N' || ctx.openCall === '2N') return oneNTContinuations(ctx);
  const [open, rebid] = ctx.acts(ctx.pd);
  const x = parseBid(open).strain;
  const mine = ctx.acts(ctx.seat)[0];
  if (x >= 2 && mine === bid(2, x) && rebid === bid(3, x)) {
    return [R(bid(4, x), (h) => h.support(x) >= 8, { hcp: [8, 9] }, 'A maximum raise: accepts the invitation.'), R('P', () => true, { hcp: [6, 7] }, 'A minimum raise: declines the invitation.')];
  }
  return [];
}

// ── Responding after the opponents interfere ──────────────────────────────────
function contestedResponses(ctx, rhoCall) {
  const x = parseBid(ctx.openCall).strain;
  if (parseBid(ctx.openCall).level !== 1 || x === 4) return [];
  if (rhoCall === 'X') {
    const plain = responses(ctx).filter((r) => r.call !== 'P');
    return [
      ...plain.filter((r) => parseBid(r.call)?.strain === x),
      R('XX', (h) => h.hcp >= 10, { hcp: [10, 37] }, 'Redouble: 10+ points. Suggests we have the balance of strength.'),
      ...plain.filter((r) => parseBid(r.call)?.strain !== x),
      R('P', () => true, { hcp: [0, 9] }, 'Nothing useful to say.'),
    ];
  }
  const ob = parseBid(rhoCall);
  if (!ob) return [];
  const o = ob.strain;
  const rules = [];
  if (x >= 2) {
    rules.push(
      R(bid(4, x), (h) => h.len[x] >= 3 && h.support(x) >= 13, { hcp: [12, 37], len: { [x]: [3, 13] } }, `Support for partner’s ${nm(x)} and enough for game.`),
      R(ctx.cheap(x, ctx.cheap(x) && parseBid(ctx.cheap(x)).level === 2 ? 1 : 0), (h) => h.len[x] >= 3 && h.support(x) >= 10 && h.support(x) <= 12, { hcp: [10, 12], len: { [x]: [3, 13] } }, `Support for partner’s ${nm(x)} and 10–12 points: invites game.`),
      R(ctx.cheap(x), (h) => h.len[x] >= 3 && h.support(x) >= 6 && h.support(x) <= 9 && parseBid(ctx.cheap(x)).level <= 3, { hcp: [6, 9], len: { [x]: [3, 13] } }, `Support for partner’s ${nm(x)} and 6–9 points.`),
    );
  }
  const unbidMajors = [2, 3].filter((s) => s !== x && s !== o);
  if (ob.level <= 2 && unbidMajors.length && ob.strain < 4) {
    rules.push(R('X', (h) => h.hcp >= (ob.level === 1 ? 6 : 8) && unbidMajors.every((s) => h.len[s] >= 4) && !(x >= 2 && h.len[x] >= 3),
      { hcp: [ob.level === 1 ? 6 : 8, 37], len: Object.fromEntries(unbidMajors.map((s) => [s, [4, 13]])) },
      `Negative double: ${unbidMajors.length === 2 ? 'both majors' : `four or more ${nm(unbidMajors[0])}`} and ${ob.level === 1 ? 6 : 8}+ points.`));
  }
  for (const s of [3, 2, 1, 0].filter((s) => s !== x && s !== o)) {
    const call = ctx.cheap(s);
    if (!call) continue;
    const level = parseBid(call).level;
    if (level > 2) continue;
    rules.push(R(call, (h) => h.len[s] >= 5 && h.hcp >= (level === 1 ? 6 : 11) && h.good(s), { hcp: [level === 1 ? 6 : 11, 37], len: { [s]: [5, 13] }, forcing: true }, `Natural: five or more ${nm(s)} and ${level === 1 ? 6 : 11}+ points.`));
  }
  if (o < 4) {
    const nt = ctx.cheap(4);
    const level = parseBid(nt).level;
    const [lo, hi] = level === 1 ? [8, 10] : level === 2 ? [11, 12] : [13, 15];
    if (level <= 3) rules.push(R(nt, (h) => h.stop(o) && h.hcp >= lo && h.hcp <= hi, { hcp: [lo, hi] }, `${lo}–${hi} points with a stopper in the opponents’ ${nm(o)}.`));
    if (level < 3) rules.push(R('3N', (h) => h.stop(o) && h.hcp >= 13 && h.hcp <= 15, { hcp: [13, 15] }, `Game: 13–15 points with a stopper in the opponents’ ${nm(o)}.`));
  }
  if (x < 2) rules.push(R(ctx.cheap(x), (h) => h.len[x] >= (x === 0 ? 5 : 4) && h.hcp >= 6 && h.hcp <= 10 && parseBid(ctx.cheap(x)).level <= 3, { hcp: [6, 10], len: { [x]: [4, 13] } }, `Support for partner’s ${nm(x)}.`));
  rules.push(R('P', (h) => h.hcp < 11, { hcp: [0, 10] }, 'Nothing suitable to bid over the interference.'));
  return rules;
}

function afterNegativeDouble(ctx) {
  const x = parseBid(ctx.openCall).strain;
  const o = ctx.theirStrains[0];
  const unbid = [2, 3].filter((s) => s !== x && s !== o);
  const rules = [];
  for (const U of unbid) {
    rules.push(
      R(ctx.cheap(U, 1), (h) => h.len[U] >= 4 && h.tp >= 16 && parseBid(ctx.cheap(U, 1) ?? '8N')?.level <= 4, { hcp: [15, 21], len: { [U]: [4, 13] } }, `Four ${nm(U)} for partner, with extra values.`),
      R(ctx.cheap(U), (h) => h.len[U] >= 4, { len: { [U]: [4, 13] } }, `Four ${nm(U)}, the suit partner’s double promised.`),
    );
  }
  if (o !== undefined) rules.push(R(ctx.cheap(4), (h) => h.bal && h.stop(o) && h.hcp <= 14, { hcp: [12, 14] }, `A minimum, balanced, with the opponents’ ${nm(o)} stopped.`));
  rules.push(R(ctx.cheap(x), () => true, { len: { [x]: [5, 13] } }, `No fit for the other suits: rebids the ${nm(x)}.`));
  return rules;
}

// ── When the opponents open ───────────────────────────────────────────────────
function overcalls(ctx) {
  const { last } = ctx;
  const theirBids = ctx.calls.filter((c) => !ctx.ours(c.seat) && parseBid(c.call));
  const o = parseBid(ctx.openCall);
  const balancing = theirBids.length === 1 && ctx.opener === ctx.lho && ctx.calls.length === ctx.openIdx + 3;
  const adj = balancing ? 3 : 0;
  const rules = [];
  if (theirBids.length > 1) {
    // They have opened and responded: only a long, strong suit is worth showing.
    for (const s of [3, 2, 1, 0].filter((s) => !ctx.theirStrains.includes(s))) {
      const call = ctx.cheap(s);
      if (!call || parseBid(call).level > 3) continue;
      rules.push(R(call, (h) => h.len[s] >= 6 && h.good(s) && h.hcp >= 11, { hcp: [11, 17], len: { [s]: [6, 13] } }, `A good six-card ${one(s)} suit and 11+ points.`));
    }
    rules.push(R('P', () => true, null, 'Nothing worth saying while the opponents are exchanging information.'));
    return rules;
  }
  if (o.strain === 4) {
    rules.push(R('X', (h) => h.hcp >= 15 && o.level === 1, { hcp: [15, 37] }, 'Penalty double of 1NT: 15+ points.'));
    for (const s of [3, 2, 1, 0]) {
      const call = ctx.cheap(s);
      rules.push(R(call, (h) => h.len[s] >= 6 && h.hcp >= 8 && h.good(s) && bestNewSuit(h, [0, 1, 2, 3], 6) === s && parseBid(call).level <= 3, { hcp: [8, 15], len: { [s]: [6, 13] } }, `A good six-card ${one(s)} suit.`));
    }
    rules.push(R('P', () => true, null, 'Nothing to say over no trumps.'));
    return rules;
  }
  if (ctx.openCall === '2C') return [R('P', () => true, null, 'The opponents have a very strong hand: keep quiet.')];
  const os = o.strain;
  const others = [0, 1, 2, 3].filter((s) => s !== os);
  if (o.level === 1) {
    rules.push(R('1N', (h) => h.bal && h.stop(os) && h.hcp >= 15 - 4 * Boolean(adj) && h.hcp <= 18 - 4 * Boolean(adj), { hcp: balancing ? [11, 14] : [15, 18] }, balancing ? `In the pass-out seat: balanced, 11–14 points, a stopper in their ${nm(os)}.` : `Like a 1NT opening (15–18 points, balanced) with a stopper in their ${nm(os)}.`));
  }
  rules.push(R('X', (h) => (h.len[os] <= 2 && h.hcp >= 12 - adj + (o.level - 1) && others.every((s) => h.len[s] >= 3)) || h.hcp >= 18,
    { hcp: [12 - adj, 37], len: Object.fromEntries(others.map((s) => [s, [3, 13]])) },
    `Takeout double: ${12 - adj}+ points, short in their ${nm(os)} and support for the other suits. Asks partner to pick one.`));
  for (const s of [3, 2, 1, 0].filter((s) => s !== os)) {
    const call = ctx.cheap(s);
    if (!call) continue;
    const level = parseBid(call).level;
    const lo = (level === 1 ? 8 : level === 2 ? 11 : 13) - adj;
    if (!balancing && level <= 2) {
      const jump = ctx.cheap(s, 1);
      if (jump && parseBid(jump).level <= 3) rules.push(R(jump, (h) => h.len[s] >= 6 && h.hcp >= 5 && h.hcp <= 10 && h.good(s), { hcp: [5, 10], len: { [s]: [6, 13] } }, `Weak jump overcall: a good six-card ${one(s)} suit and 5–10 points.`));
    }
    if (level > 3) continue;
    rules.push(R(call, (h) => h.len[s] >= (level === 1 ? 5 : 6) - (level === 2 && h.len[s] === 5 && h.good(s) && h.hcp >= 12 ? 1 : 0) && h.hcp >= lo && h.hcp <= 17 && h.good(s) && bestNewSuit(h, [0, 1, 2, 3].filter((t) => t !== os), 5) === s,
      { hcp: [lo, 17], len: { [s]: [5, 13] } }, `Overcall: a good ${level === 1 ? 'five' : 'five- or six'}-card ${one(s)} suit and ${lo}–17 points.`));
  }
  if (o.level >= 2) rules.push(R(ctx.cheap(4), (h) => h.bal && h.stop(os) && h.hcp >= 16 && h.hcp <= 19 && parseBid(ctx.cheap(4)).level <= 3, { hcp: [16, 19] }, `Balanced 16–19 with their ${nm(os)} stopped.`));
  rules.push(R('P', (h) => h.hcp < 18, { hcp: [0, 17] }, 'Not the right hand to come in.'));
  void last;
  return rules;
}

function advances(ctx) {
  const pc = ctx.acts(ctx.pd)[0];
  const pb = parseBid(pc);
  const rhoBid = ctx.by(ctx.rho).at(-1);
  const free = rhoBid && rhoBid !== 'P';
  const o = ctx.theirStrains.at(-1);
  const rules = [];
  if (pc === 'X') {
    // Partner's takeout double.
    const suits = [3, 2, 1, 0].filter((s) => !ctx.theirStrains.includes(s));
    const pick = (h) => {
      const majors = suits.filter((s) => s >= 2 && h.len[s] >= 4);
      if (majors.length) return majors.sort((a, b) => h.len[b] - h.len[a] || b - a)[0];
      return [...suits].sort((a, b) => h.len[b] - h.len[a] || b - a)[0];
    };
    if (o !== undefined && !free) rules.push(R('P', (h) => h.len[o] >= 5 && h.honors(o) >= 3, { len: { [o]: [5, 13] } }, `Converts the double to penalties: long, strong ${nm(o)}.`));
    for (const s of suits) {
      const game = s >= 2 ? bid(4, s) : null;
      if (game) rules.push(R(game, (h) => h.hcp >= 12 && pick(h) === s && h.len[s] >= 4, { hcp: [12, 37], len: { [s]: [4, 13] } }, `Game: four or more ${nm(s)} and 12+ points opposite the double.`));
    }
    if (o !== undefined) rules.push(R('3N', (h) => h.hcp >= 12 && h.stop(o), { hcp: [12, 37] }, `Game in no trumps: 12+ points and a stopper in their ${nm(o)}.`));
    for (const s of suits) {
      const jump = ctx.cheap(s, 1);
      if (jump && parseBid(jump).level <= 3) rules.push(R(jump, (h) => h.hcp >= 9 && pick(h) === s, { hcp: [9, 11], len: { [s]: [4, 13] } }, `A jump: four or more ${nm(s)} and 9–11 points, invites game.`));
    }
    const nt = ctx.cheap(4);
    if (o !== undefined && nt && parseBid(nt).level === 1) rules.push(R(nt, (h) => h.hcp >= 6 && h.hcp <= 10 && h.stop(o) && suits.every((s) => s < 2 || h.len[s] < 4), { hcp: [6, 10] }, `6–10 points, a stopper in their ${nm(o)}, no four-card major.`));
    if (free) rules.push(R('P', (h) => h.hcp < 6, { hcp: [0, 5] }, 'Too weak to bid freely after the opponents’ bid.'));
    for (const s of suits) rules.push(R(ctx.cheap(s), (h) => pick(h) === s, { hcp: [0, 8], len: { [s]: [3, 13] } }, `Answers partner’s takeout double with the best suit: ${nm(s)}.`));
    return rules;
  }
  if (pb && pb.strain === 4 && pb.level === 1 && !free) return toOneNT(ctx);
  if (pb && pb.strain < 4) {
    const p = pb.strain;
    rules.push(
      R(p >= 2 ? bid(4, p) : '3N', (h) => h.len[p] >= 3 && h.hcp >= 13 && (p >= 2 || (o !== undefined && h.stop(o))), { hcp: [13, 37] }, p >= 2 ? `Support for partner’s ${nm(p)} and enough for game.` : `Game in no trumps with partner’s ${nm(p)} for tricks.`),
      R(ctx.cheap(p, 1), (h) => h.len[p] >= 3 && h.support(p) >= 11 && h.support(p) <= 12 && parseBid(ctx.cheap(p, 1) ?? '8N')?.level <= 4, { hcp: [10, 12], len: { [p]: [3, 13] } }, `Jump raise: support for partner’s ${nm(p)} and 11–12 points.`),
      R(ctx.cheap(p), (h) => h.len[p] >= 3 && h.support(p) >= 6 && h.support(p) <= 10 && parseBid(ctx.cheap(p) ?? '8N')?.level <= 3, { hcp: [6, 10], len: { [p]: [3, 13] } }, `Raise: support for partner’s ${nm(p)} and 6–10 points.`),
    );
    if (o !== undefined) {
      const nt = ctx.cheap(4);
      const level = parseBid(nt).level;
      const [lo, hi] = level === 1 ? [8, 11] : level === 2 ? [11, 13] : [14, 17];
      if (level <= 3) rules.push(R(nt, (h) => h.stop(o) && h.hcp >= lo && h.hcp <= hi, { hcp: [lo, hi] }, `${lo}–${hi} points with a stopper in their ${nm(o)}.`));
    }
    for (const s of [3, 2, 1, 0].filter((s) => s !== p && !ctx.theirStrains.includes(s))) {
      const call = ctx.cheap(s);
      if (call && parseBid(call).level <= 2) rules.push(R(call, (h) => h.len[s] >= 5 && h.good(s) && h.hcp >= 8 && h.len[p] <= 2, { hcp: [8, 15], len: { [s]: [5, 13] } }, `A good suit of my own: five or more ${nm(s)}.`));
    }
    rules.push(R('P', (h) => h.hcp < 13, { hcp: [0, 12] }, 'Nothing more to add to partner’s overcall.'));
  }
  return rules;
}

// ── The captain: when no rule fits, add it up and place the contract ─────────
function captain(h, ctx) {
  const P = ctx.info[ctx.pd];
  const [lo, hi] = P.hcp;
  const pEst = lo + (Math.min(hi, lo + 8) - lo) * 0.4;
  const pass = (why) => ({ call: 'P', why });
  const last = ctx.last;
  const oursNow = last && ctx.ours(last.by);

  // Fits: my length plus what partner has shown.
  let fit = -1;
  let total = 0;
  for (const s of [3, 2, 1, 0]) {
    const t = h.len[s] + P.len[s][0];
    if (t >= 8 && (fit < 0 || (s >= 2) > (fit >= 2) || ((s >= 2) === (fit >= 2) && t > total))) { fit = s; total = t; }
  }
  const mine = fit >= 0 ? h.support(fit) : h.hcp + Math.max(0, Math.max(...h.len) - 5);
  const est = Math.round(mine + pEst);
  const together = `about ${est} points between you`;
  const stopped = ctx.theirStrains.every((s) => h.stop(s));

  const go = (call, why) => (ctx.legal(call) ? { call, why } : null);

  // Slam?
  if (est >= 33 && P.bid) {
    if (fit >= 0) {
      const asked = ctx.calls.some((c) => ctx.ours(c.seat) && c.call === '4N');
      if (!asked && ctx.legal('4N') && !(last && ctx.ours(last.by) && last.strain === 4)) return { call: '4N', why: `Blackwood: with ${together} and a ${nm(fit)} fit, slam is likely. 4NT asks partner how many aces they hold.` };
      const six = go(bid(6, fit), `With ${together} and a ${nm(fit)} fit: small slam.`);
      if (six && !asked) return six;
    } else if (h.bal || P.hcp[0] >= 15) {
      const six = go('6N', `With ${together} and no suit fit: 6NT.`);
      if (six) return six;
    }
  }
  // Game?
  let game = null;
  if (fit >= 2 && est >= 25) game = bid(4, fit);
  else if (est >= 25 && (stopped || !ctx.theirStrains.length) && (fit < 0 || fit < 2)) game = '3N';
  else if (fit >= 0 && fit < 2 && est >= 28) game = bid(5, fit);
  if (game) {
    const g = parseBid(game);
    if (oursNow && (last.level > g.level || (last.level === g.level && last.strain === g.strain) || (last.level >= 4 && last.strain >= 2) || (last.strain === 4 && last.level >= 3))) {
      return pass(last.level >= 6 ? 'We’ve reached our slam.' : `We’re already in game: with ${together}, there’s no slam.`);
    }
    const call = go(game, `With ${together}${fit >= 0 ? ` and a ${nm(fit)} fit` : ''}, bid game: ${L(game)}.`);
    if (call) return call;
    if (!oursNow && last && last.doubled === 0 && est >= 25) return { call: 'X', why: `They’ve outbid our game, but with ${together} they should go down: double.` };
    return pass('The auction is too high to bid on.');
  }
  // A part-score.
  if (oursNow) {
    if (P.forcing && last.by === ctx.pd) {
      const keep = fit >= 0 ? ctx.cheap(fit) : h.bal ? ctx.cheap(4) : ctx.cheap(bestNewSuit(h, [0, 1, 2, 3], 5) >= 0 ? bestNewSuit(h, [0, 1, 2, 3], 5) : 4);
      if (keep && ctx.legal(keep)) return { call: keep, why: `Partner’s bid is forcing, so keep the auction going: ${L(keep)}.` };
    }
    return pass(`With ${together}, there’s no game: stop here.`);
  }
  if (!last) return pass('Nothing to say.');
  if (fit >= 0) {
    const call = ctx.cheap(fit);
    const level = call ? parseBid(call).level : 8;
    const lawful = total - 6;                               // the Law of Total Tricks
    if (level <= lawful && level <= (est >= 23 ? 4 : est >= 20 ? 3 : 2) && est >= 17) {
      return { call, why: `Compete: you have ${total} ${nm(fit)} between you, so bidding to the ${level} level is safe (the Law of Total Tricks).` };
    }
  }
  if (!oursNow && last.doubled === 0 && last.level >= 2 && est >= 23 && (last.strain === 4 || h.len[last.strain] >= 3) && !(ctx.by(ctx.pd).at(-1) === 'X')) {
    return { call: 'X', why: `Penalty double: with ${together} and length in their trumps, they should go down.` };
  }
  return pass(oursNow ? 'Nothing more to say.' : 'Not enough to compete any higher.');
}

/** A one-line summary of a seat's hand, as the auction has shown it. */
export function shown(auction, dealer, vul, seat) {
  const { info } = analyse(auction, dealer, vul);
  const i = info[seat];
  const bits = [];
  if (i.hcp[0] > 0 || i.hcp[1] < 37) bits.push(pts(i.hcp[0], i.hcp[1]));
  i.len.forEach(([lo], s) => { if (lo >= 4) bits.push(`${lo}+ ${STRAINS[s]}`); });
  return bits.join(', ');
}

export { analyse as analyseAuction };
void rankOf; void suitOf;
