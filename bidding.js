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
  suitName, oneSuit, SUITS, parseBid, bid, bidRank, auctionState, side, partner,
  hcp, lengths, suitOf, rankOf, card, callLabel,
} from './bridge.js';
import { t } from './i18n.js';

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
const nm = suitName;
const one = oneSuit;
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
  if (call === 'P') return { why: t('gen.pass'), show: null };
  if (call === 'X') {
    const takeout = ctx.last && ctx.last.level <= 2 && !ctx.acts(ctx.pd).length && ctx.last.strain < 4;
    return { why: takeout ? t('gen.takeout') : t('gen.penalty'), show: null };
  }
  if (call === 'XX') return { why: t('gen.redouble'), show: null };
  const b = parseBid(call);
  if (call === '4N' && agreedSuit(ctx) !== null) return { why: t('gen.blackwood'), show: null };
  if (b.strain === 4) return { why: t('gen.toPlay', { call: L(call) }), show: null };
  if (ctx.strainsOf(ctx.pd).includes(b.strain)) return { why: t('gen.support', { suit: nm(b.strain) }), show: { len: { [b.strain]: [3, 13] } } };
  if (ctx.strainsOf(ctx.seat).includes(b.strain)) return { why: t('gen.rebid', { suit: nm(b.strain) }), show: { len: { [b.strain]: [5, 13] } } };
  if (ctx.theirStrains.includes(b.strain)) return { why: t('gen.cue'), show: null };
  return { why: t('gen.natural', { suit: nm(b.strain) }), show: { len: { [b.strain]: [4, 13] } } };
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
    if (ctx.openCall === '2N' && opener === seat && pds[0] === '4N') out.push(R('6N', (h) => h.hcp >= 21, null, t('nt.slamYes')), R('P', () => true, null, t('nt.slamNo')));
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
      R('5C', (h) => h.aces === 0 || h.aces === 4, null, t('ace.reply0')),
      R('5D', (h) => h.aces === 1, null, t('ace.reply1')),
      R('5H', (h) => h.aces === 2, null, t('ace.reply2')),
      R('5S', (h) => h.aces === 3, null, t('ace.reply3')),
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
          return ctx.legal(five) ? { call: five, why: t('ace.stop', { call: L(five) }) } : { call: 'P', why: t('ace.stopHere') };
        }
        if (total === 4 && h.hcp + pLo >= 36) return { call: bid(7, trump), why: t('ace.grand', { call: L(bid(7, trump)) }) };
        return { call: bid(6, trump), why: total === 4 ? t('ace.four', { call: L(bid(6, trump)) }) : t('ace.three', { call: L(bid(6, trump)) }) };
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
    R('2C', (h) => h.hcp >= 22, { hcp: [22, 37], forcing: true }, t('open.twoClubs')),
    R('2N', (h) => h.bal && h.hcp >= 20 && h.hcp <= 21, { hcp: [20, 21] }, t('open.twoNT')),
    R('1N', (h) => h.bal && h.hcp >= 15 && h.hcp <= 17, { hcp: [15, 17] }, t('open.oneNT')),
  ];
  for (const s of [3, 2, 1, 0]) {
    rules.push(R(bid(1, s), (h) => canOpen(h, pos) && openingSuit(h) === s,
      { hcp: [pos >= 2 ? 9 : 10, 21], len: { [s]: [s >= 2 ? 5 : 3, 13] } },
      s >= 2 ? t('open.major', { suit: nm(s) })
        : s === 0 ? t('open.clubs')
          : t('open.diamonds')));
  }
  for (const s of [3, 2, 1]) {
    rules.push(R(bid(2, s), (h) => pos < 3 && h.len[s] === 6 && h.hcp >= 5 && h.hcp <= 10 && h.good(s),
      { hcp: [5, 10], len: { [s]: [6, 6] } }, t('open.weakTwo', { suit: one(s) })));
  }
  for (const s of [3, 2, 1, 0]) {
    rules.push(R(bid(3, s), (h) => pos < 3 && h.len[s] === 7 && h.hcp >= 5 && h.hcp <= 10,
      { hcp: [5, 10], len: { [s]: [7, 7] } }, t('open.seven', { suit: nm(s) })));
  }
  for (const s of [3, 2]) {
    rules.push(R(bid(4, s), (h) => pos < 3 && h.len[s] >= 8 && h.hcp <= 11,
      { hcp: [4, 11], len: { [s]: [8, 13] } }, t('open.eight', { suit: nm(s) })));
  }
  rules.push(R('P', () => true, { hcp: [0, pos === 3 ? 14 : 12] }, t('open.pass')));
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
    R('4S', (h) => h.len[3] >= 6 && h.hcp >= 4 && h.hcp <= 12, { len: { 3: [6, 13] } }, t('two.spades')),
    R('4H', (h) => h.len[2] >= 6 && h.hcp >= 4 && h.hcp <= 12, { len: { 2: [6, 13] } }, t('two.hearts')),
    R('P', (h) => h.hcp <= 3, { hcp: [0, 3] }, t('two.weak')),
    R('3N', (h) => h.hcp <= 10, { hcp: [4, 10] }, t('two.game')),
    R('4N', (h) => h.hcp <= 12, { hcp: [11, 12] }, t('two.quant')),
    R('6N', () => true, { hcp: [13, 37] }, t('two.slam')),
  ];
  if (ctx.openCall === '2C') return [R('2D', () => true, { forcing: true }, t('resp.waiting'))];
  if (o.level === 2) return [
    R(bid(4, x), (h) => x >= 2 && h.len[x] >= 2 && h.hcp >= 15, { hcp: [15, 37], len: { [x]: [2, 13] } }, t('resp.gameFit', { suit: nm(x) })),
    R('3N', (h) => x === 1 && h.hcp >= 16 && [0, 2, 3].every((s) => h.stop(s)), { hcp: [16, 37] }, t('resp.gameNT')),
    R(bid(3, x), (h) => h.len[x] >= 3 && h.hcp < 15, { len: { [x]: [3, 13] } }, t('resp.raisePreempt')),
    R('P', (h) => h.hcp < 15, { hcp: [0, 14] }, t('resp.noGameWeak')),
  ];
  if (o.level >= 3) return [
    R(bid(4, x), (h) => x >= 2 && o.level === 3 && h.len[x] >= 2 && h.hcp >= 15, { hcp: [15, 37] }, t('resp.gameFit', { suit: nm(x) })),
    R('3N', (h) => x < 2 && o.level === 3 && h.hcp >= 16 && [0, 1, 2, 3].filter((s) => s !== x).every((s) => h.stop(s)), { hcp: [16, 37] }, t('resp.longSuitNT')),
    R('P', (h) => h.hcp < 16, { hcp: [0, 15] }, t('resp.leave')),
  ];
  // One of a suit.
  const rules = [R('P', (h) => h.hcp < 6 && !(x >= 2 && h.len[x] >= 5 && h.support(x) >= 6), { hcp: [0, 5] }, t('resp.pass'))];
  if (x >= 2) {
    const M = x;
    rules.push(
      R(bid(4, M), (h) => h.len[M] >= 5 && h.hcp < 10 && Math.min(...h.len) <= 1, { hcp: [0, 9], len: { [M]: [5, 13] } }, t('resp.preempt', { suit: nm(M) })),
      R('2N', (h) => h.len[M] >= 4 && h.hcp >= 13, { hcp: [13, 37], len: { [M]: [4, 13] }, forcing: true }, t('resp.jacoby', { suit: nm(M) })),
      R(bid(3, M), (h) => h.len[M] >= 3 && h.support(M) >= 10 && h.support(M) <= 12, { hcp: [9, 12], len: { [M]: [3, 13] } }, t('resp.limit', { suit: nm(M) })),
      R(bid(2, M), (h) => h.len[M] >= 3 && h.support(M) >= 6 && h.support(M) <= 9, { hcp: [5, 9], len: { [M]: [3, 13] } }, t('resp.simple', { suit: nm(M) })),
    );
    if (M === 2) rules.push(R('1S', (h) => h.len[3] >= 4 && h.hcp >= 6, { hcp: [6, 37], len: { 3: [4, 13] }, forcing: true }, t('resp.spades')));
    for (const s of [0, 1, 2].filter((s) => s < M)) {
      rules.push(R(bid(2, s), (h) => h.hcp >= 11 && bestNewSuit(h, [0, 1, 2].filter((t) => t < M), (t) => (t === 2 ? 5 : 4)) === s,
        { hcp: [11, 37], len: { [s]: [s === 2 ? 5 : 4, 13] }, forcing: true }, s === 2 ? t('resp.newFive', { suit: nm(s) }) : t('resp.newFour', { suit: nm(s) })));
    }
    rules.push(
      R('1N', (h) => h.hcp <= 10, { hcp: [6, 10] }, t('resp.oneNT', { suit: nm(M) })),
      R('2C', (h) => h.hcp >= 11, { hcp: [11, 37], len: { 0: [3, 13] }, forcing: true }, t('resp.twoClubs')),
    );
    return rules;
  }
  // Partner opened a minor.
  const m = x;
  const major = (h) => (h.len[3] >= 4 && h.len[3] > h.len[2] ? 3 : h.len[2] >= 4 ? 2 : h.len[3] >= 4 ? 3 : -1);
  const noMajor = (h) => h.len[2] < 4 && h.len[3] < 4;
  const raiseLen = m === 0 ? 5 : 4;
  rules.push(
    R('1H', (h) => h.hcp >= 6 && major(h) === 2, { hcp: [6, 37], len: { 2: [4, 13] }, forcing: true }, t('resp.hearts')),
    R('1S', (h) => h.hcp >= 6 && major(h) === 3, { hcp: [6, 37], len: { 3: [4, 13] }, forcing: true }, t('resp.spades')),
  );
  if (m === 0) rules.push(R('1D', (h) => h.hcp >= 6 && h.len[1] >= 4 && noMajor(h) && !(h.bal && h.len[1] === 4 && h.hcp <= 10 && false), { hcp: [6, 37], len: { 1: [4, 13] }, forcing: true }, t('resp.diamonds')));
  rules.push(
    R(bid(2, m), (h) => noMajor(h) && h.len[m] >= raiseLen && h.hcp >= 6 && h.hcp <= 10, { hcp: [6, 10], len: { [m]: [raiseLen, 13] } }, t('resp.raiseMinor', { n: raiseLen, suit: nm(m) })),
    R('1N', (h) => noMajor(h) && h.hcp >= 6 && h.hcp <= 10, { hcp: [6, 10], len: { 2: [0, 3], 3: [0, 3] } }, t('resp.oneNTminor')),
    R('2N', (h) => noMajor(h) && h.bal && h.hcp >= 11 && h.hcp <= 12, { hcp: [11, 12], len: { 2: [0, 3], 3: [0, 3] } }, t('resp.twoNT')),
    R('3N', (h) => noMajor(h) && h.bal && h.hcp >= 13 && h.hcp <= 15, { hcp: [13, 15], len: { 2: [0, 3], 3: [0, 3] } }, t('resp.threeNT')),
    R(bid(3, m), (h) => noMajor(h) && h.len[m] >= raiseLen && h.hcp >= 11 && h.hcp <= 12, { hcp: [11, 12], len: { [m]: [raiseLen, 13] } }, t('resp.limitMinor', { n: raiseLen, suit: nm(m) })),
  );
  if (m === 1) rules.push(R('2C', (h) => h.hcp >= 11 && h.len[0] >= 4 && noMajor(h), { hcp: [11, 37], len: { 0: [4, 13] }, forcing: true }, t('resp.clubs')));
  return rules;
}

// ── After partner's 1NT (and the conventions that go with it) ─────────────────
function toOneNT(ctx) {
  return [
    R('2H', (h) => h.len[3] >= 5 && h.len[3] >= h.len[2], { len: { 3: [5, 13] }, forcing: true }, t('transfer.spades')),
    R('2D', (h) => h.len[2] >= 5 && h.len[2] > h.len[3], { len: { 2: [5, 13] }, forcing: true }, t('transfer.hearts')),
    R('P', (h) => h.hcp <= 7, { hcp: [0, 7] }, t('nt.weak')),
    R('2C', (h) => h.len[2] === 4 || h.len[3] === 4, { hcp: [8, 37], forcing: true }, t('stayman.ask')),
    R('2N', (h) => h.hcp <= 9, { hcp: [8, 9] }, t('nt.invite')),
    R('3N', (h) => h.hcp <= 15, { hcp: [10, 15] }, t('nt.game')),
    R('4N', (h) => h.hcp <= 17, { hcp: [16, 17] }, t('nt.quant')),
    R('6N', () => true, { hcp: [18, 37] }, t('nt.slam18')),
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
      R('2H', (h) => h.len[2] >= 4, { len: { 2: [4, 5] } }, t('stayman.hearts')),
      R('2S', (h) => h.len[3] >= 4, { len: { 3: [4, 5], 2: [0, 3] } }, t('stayman.spades')),
      R('2D', () => true, { len: { 2: [0, 3], 3: [0, 3] } }, t('stayman.none')),
    ];
    case '1N-2D': return [R('2H', () => true, null, t('nt.toHearts'))];
    case '1N-2H': return [R('2S', () => true, null, t('nt.toSpades'))];
    case '1N-2N': return [R('3N', (h) => h.hcp >= 16, { hcp: [16, 17] }, t('nt.max16')), R('P', () => true, { hcp: [15, 15] }, t('nt.min15'))];
    case '1N-4N': return [R('6N', (h) => h.hcp >= 17 || (h.hcp === 16 && h.tp >= 17), { hcp: [16, 17] }, t('nt.slamYes')), R('P', () => true, null, t('nt.slamNo'))];
    case '1N-2C-2D':
    case '1N-2C-2H':
    case '1N-2C-2S': {
      const shown = { '2D': -1, '2H': 2, '2S': 3 }[seq[2]];
      const fit = (h) => shown >= 0 && h.len[shown] >= 4;
      return [
        R(bid(4, Math.max(shown, 0)), (h) => fit(h) && h.hcp >= 10, { hcp: [10, 15] }, t('nt.fitGame', { suit: nm(Math.max(shown, 0)) })),
        R(bid(3, Math.max(shown, 0)), (h) => fit(h) && h.hcp <= 9, { hcp: [8, 9] }, t('nt.fitInvite', { suit: nm(Math.max(shown, 0)) })),
        R('2N', (h) => h.hcp <= 9, { hcp: [8, 9] }, t('nt.inviteNoFit')),
        R('3N', (h) => h.hcp <= 15, { hcp: [10, 15] }, t('nt.gameNoFit')),
      ];
    }
    case '1N-2C-2H-2N': return [
      R('4S', (h) => h.len[3] >= 4 && h.hcp >= 16, null, t('nt.spadesMax')),
      R('3S', (h) => h.len[3] >= 4, null, t('nt.spadesMin')),
      R('3N', (h) => h.hcp >= 16, null, t('nt.accepts')), R('P', () => true, null, t('again.declines')),
    ];
    case '1N-2C-2H-3N': return [R('4S', (h) => h.len[3] >= 4, null, t('nt.spadeGame')), R('P', () => true, null, t('nt.happy'))];
    case '1N-2C-2H-3H':
    case '1N-2C-2S-3S': {
      const M = seq[3] === '3H' ? 2 : 3;
      return [R(bid(4, M), (h) => h.hcp >= 16, null, t('nt.acceptGame')), R('P', () => true, null, t('again.declines'))];
    }
    case '1N-2D-2H':
    case '1N-2H-2S': {
      const M = seq[1] === '2D' ? 2 : 3;
      return [
        R('P', (h) => h.hcp <= 7, { hcp: [0, 7] }, t('nt.weakStop', { symbol: SUITS[M] })),
        R('2N', (h) => h.hcp <= 9 && h.len[M] === 5, { hcp: [8, 9], len: { [M]: [5, 5] } }, t('nt.fiveInvite', { suit: nm(M) })),
        R(bid(3, M), (h) => h.hcp <= 9, { hcp: [8, 9], len: { [M]: [6, 13] } }, t('nt.sixInvite', { suit: nm(M) })),
        R('3N', (h) => h.hcp <= 15 && h.len[M] === 5, { hcp: [10, 15], len: { [M]: [5, 5] } }, t('nt.fiveGame', { suit: nm(M), symbol: SUITS[M] })),
        R(bid(4, M), (h) => h.hcp <= 15, { hcp: [10, 15], len: { [M]: [6, 13] } }, t('nt.sixGame', { suit: nm(M) })),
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
        R(bid(4, M), (h) => h.len[M] >= 3 && h.hcp >= 16, null, t('nt.threeMax', { suit: nm(M) })),
        R(bid(3, M), (h) => h.len[M] >= 3, null, t('nt.threeMin')),
        R('3N', (h) => h.hcp >= 16, null, t('nt.maxTwo')),
        R('P', () => true, null, t('nt.minTwo')),
      ];
      if (next === '3N') return [R(bid(4, M), (h) => h.len[M] >= 3, null, t('nt.threeMajor')), R('P', () => true, null, t('nt.onlyTwo'))];
      return [R(bid(4, M), (h) => h.hcp >= 16 || h.len[M] >= 4, null, t('nt.accepts')), R('P', () => true, null, t('again.declines'))];
    }
    default:
      void pi;
      return [];
  }
}

// ── Opener's second bid (no interference) ─────────────────────────────────────
function openerRebid(ctx) {
  if (ctx.openCall === '1N' || ctx.openCall === '2N') return oneNTContinuations(ctx).concat(ctx.openCall === '2N' ? [
    R('6N', (h) => ctx.acts(ctx.pd)[0] === '4N' && h.hcp >= 21, null, t('nt.slamYes')),
  ] : []);
  const x = parseBid(ctx.openCall).strain;
  const r = ctx.acts(ctx.pd)[0];
  const rb = parseBid(r);
  if (ctx.openCall === '2C') {
    return [
      R('2N', (h) => h.bal && h.hcp <= 24, { hcp: [22, 24] }, t('strong.22')),
      R('3N', (h) => h.bal, { hcp: [25, 37] }, t('strong.25')),
      ...[3, 2, 1, 0].map((s) => R(ctx.cheap(s), (h) => openingSuit(h) === s, { len: { [s]: [5, 13] }, forcing: true }, t('strong.suit', { suit: one(s) }))),
    ];
  }
  if (parseBid(ctx.openCall).level > 1) return [];
  const rules = [];
  const own6 = (h) => h.len[x] >= 6;
  // Raises of my major.
  if (x >= 2 && r === bid(2, x)) return [
    R(bid(4, x), (h) => h.tp >= 19, { hcp: [17, 21] }, t('raise.enough')),
    R(bid(3, x), (h) => h.tp >= 16, { hcp: [15, 18] }, t('raise.invite')),
    R('P', () => true, { hcp: [10, 15] }, t('raise.minOpen')),
  ];
  if (x >= 2 && r === bid(3, x)) return [R(bid(4, x), (h) => h.tp >= 14, { hcp: [13, 21] }, t('limit.accepts')), R('P', () => true, { hcp: [10, 13] }, t('limit.declines'))];
  if (x >= 2 && r === '2N') return [
    R(bid(3, x), (h) => h.hcp >= 15, { hcp: [15, 21] }, t('jacoby.slam')),
    R(bid(4, x), () => true, { hcp: [10, 14] }, t('jacoby.min')),
  ];
  if (r === bid(4, x)) return [R('P', () => true, null, t('again.placed'))];
  // Raises of my minor.
  if (x < 2 && r === bid(2, x)) return [
    R('3N', (h) => h.bal && h.hcp >= 18, { hcp: [18, 19] }, t('again.bal18game')),
    R('2N', (h) => h.bal && h.hcp >= 16, { hcp: [16, 17] }, t('again.bal16')),
    R(bid(3, x), (h) => h.tp >= 16, { hcp: [15, 18] }, t('again.extra')),
    R('P', () => true, { hcp: [10, 15] }, t('again.minPass')),
  ];
  if (x < 2 && r === bid(3, x)) return [
    R('3N', (h) => h.hcp >= 14 && [0, 1, 2, 3].filter((s) => s !== x).filter((s) => h.stop(s)).length >= 2, { hcp: [14, 21] }, t('again.acceptNT')),
    R(bid(5, x), (h) => h.tp >= 17, { hcp: [15, 21] }, t('again.acceptMinor')),
    R('P', () => true, { hcp: [10, 13] }, t('again.declines')),
  ];
  if (r === '2N') return [R('3N', (h) => h.hcp >= 14, { hcp: [14, 21] }, t('again.acceptGame')), R(bid(3, x), (h) => own6(h), { len: { [x]: [6, 13] } }, t('again.longMin')), R('P', () => true, { hcp: [10, 13] }, t('again.declines'))];
  if (r === '3N') return [R('P', () => true, null, t('again.chosen'))];
  if (r === '1N') {
    rules.push(
      R('2N', (h) => h.bal && h.hcp >= 18, { hcp: [18, 19] }, t('again.bal18')),
      R(bid(3, x), (h) => own6(h) && h.tp >= 17, { hcp: [16, 18], len: { [x]: [6, 13] } }, t('again.sixInvite', { suit: nm(x) })),
      R(bid(2, x), (h) => own6(h) && h.tp <= 16, { hcp: [10, 15], len: { [x]: [6, 13] } }, t('again.sixMin', { suit: nm(x) })),
    );
    for (const z of [0, 1, 2, 3].filter((z) => z !== x)) {
      const reverse = z > x;
      rules.push(R(bid(2, z), (h) => h.len[z] >= 4 && !h.bal && (reverse ? h.hcp >= 17 : h.hcp <= 18) && bestNewSuit(h, [0, 1, 2, 3].filter((t) => t !== x && (t < x || h.hcp >= 17))) === z,
        { hcp: reverse ? [17, 21] : [12, 18], len: { [z]: [4, 13] }, forcing: reverse },
        reverse ? t('again.reverse', { suit: nm(z), other: nm(x) }) : t('again.second', { suit: nm(z) })));
    }
    rules.push(R('P', (h) => h.hcp <= 16, { hcp: [12, 14] }, t('again.passNT')));
    return rules;
  }
  if (rb && rb.level === 1 && rb.strain !== 4) {
    const y = rb.strain;
    if (y >= 2) rules.push(
      R(bid(4, y), (h) => h.len[y] >= 4 && h.support(y) >= 19, { hcp: [18, 21], len: { [y]: [4, 13] } }, t('again.raiseGame', { suit: nm(y) })),
      R(bid(3, y), (h) => h.len[y] >= 4 && h.support(y) >= 16, { hcp: [15, 18], len: { [y]: [4, 13] } }, t('again.raiseInvite', { suit: nm(y) })),
      R(bid(2, y), (h) => h.len[y] >= 4, { hcp: [11, 15], len: { [y]: [4, 13] } }, t('again.raiseMin', { suit: nm(y) })),
    );
    if (y === 2 && x < 2) rules.push(R('1S', (h) => h.len[3] >= 4 && h.hcp <= 18, { len: { 3: [4, 13] } }, t('again.spadesToo')));
    if (y === 1 && x === 0) rules.push(R(bid(1, 2), (h) => h.len[2] >= 4 && h.hcp <= 18, { len: { 2: [4, 13] } }, t('again.hearts')), R('1S', (h) => h.len[3] >= 4 && h.hcp <= 18, { len: { 3: [4, 13] } }, t('again.spades')));
    rules.push(
      R('2N', (h) => h.bal && h.hcp >= 18 && h.hcp <= 19, { hcp: [18, 19] }, t('bal.18to19')),
      R('1N', (h) => h.bal && h.hcp <= 14, { hcp: [12, 14] }, t('bal.12to14')),
      R(bid(3, x), (h) => own6(h) && h.tp >= 17, { hcp: [16, 18], len: { [x]: [6, 13] } }, t('again.sixStrong', { suit: nm(x) })),
    );
    for (const z of [0, 1, 2, 3].filter((z) => z !== x && z !== y)) {
      const reverse = z > x;
      const level = z > y ? 1 : 2;
      if (level === 1) rules.push(R(bid(1, z), (h) => h.len[z] >= 4, { len: { [z]: [4, 13] } }, t('again.secondOne', { suit: nm(z) })));
      else rules.push(R(bid(2, z), (h) => h.len[z] >= 4 && !h.bal && (reverse ? h.hcp >= 17 : true), { hcp: reverse ? [17, 21] : [12, 18], len: { [z]: [4, 13] }, forcing: reverse },
        reverse ? t('again.reverse', { suit: nm(z), other: nm(x) }) : t('again.second', { suit: nm(z) })));
    }
    rules.push(R(bid(2, x), (h) => h.len[x] >= 5, { len: { [x]: [5, 13] } }, t('again.minFive', { suit: nm(x) })), R('1N', () => true, { hcp: [12, 14] }, t('again.minNT')));
    return rules;
  }
  if (rb && rb.level === 2 && rb.strain !== x && rb.strain < 4) {
    const y = rb.strain;
    rules.push(
      R(bid(3, y), (h) => h.len[y] >= (y >= 2 ? 3 : 4), { len: { [y]: [y >= 2 ? 3 : 4, 13] } }, t('raise.plain', { suit: nm(y) })),
      R(ctx.cheap(x), (h) => own6(h), { len: { [x]: [6, 13] } }, t('again.six', { suit: nm(x) })),
    );
    for (const z of [0, 1, 2, 3].filter((z) => z !== x && z !== y && z < x && z > y)) {
      rules.push(R(bid(2, z), (h) => h.len[z] >= 4, { len: { [z]: [4, 13] } }, t('again.second', { suit: nm(z) })));
    }
    rules.push(
      R('2N', (h) => h.bal && h.hcp <= 14, { hcp: [12, 14] }, t('bal.12to14')),
      R('3N', (h) => h.bal, { hcp: [18, 19] }, t('bal.18to19')),
      R(ctx.cheap(x), () => true, { len: { [x]: [5, 13] } }, t('again.repeat', { suit: nm(x) })),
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
    return [R(bid(4, x), (h) => h.support(x) >= 8, { hcp: [8, 9] }, t('again.maxRaise')), R('P', () => true, { hcp: [6, 7] }, t('again.minRaise'))];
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
      R('XX', (h) => h.hcp >= 10, { hcp: [10, 37] }, t('cont.redouble')),
      ...plain.filter((r) => parseBid(r.call)?.strain !== x),
      R('P', () => true, { hcp: [0, 9] }, t('cont.nothing')),
    ];
  }
  const ob = parseBid(rhoCall);
  if (!ob) return [];
  const o = ob.strain;
  const rules = [];
  if (x >= 2) {
    rules.push(
      R(bid(4, x), (h) => h.len[x] >= 3 && h.support(x) >= 13, { hcp: [12, 37], len: { [x]: [3, 13] } }, t('raise.game', { suit: nm(x) })),
      R(ctx.cheap(x, ctx.cheap(x) && parseBid(ctx.cheap(x)).level === 2 ? 1 : 0), (h) => h.len[x] >= 3 && h.support(x) >= 10 && h.support(x) <= 12, { hcp: [10, 12], len: { [x]: [3, 13] } }, t('cont.limit', { suit: nm(x) })),
      R(ctx.cheap(x), (h) => h.len[x] >= 3 && h.support(x) >= 6 && h.support(x) <= 9 && parseBid(ctx.cheap(x)).level <= 3, { hcp: [6, 9], len: { [x]: [3, 13] } }, t('cont.raise', { suit: nm(x) })),
    );
  }
  const unbidMajors = [2, 3].filter((s) => s !== x && s !== o);
  if (ob.level <= 2 && unbidMajors.length && ob.strain < 4) {
    rules.push(R('X', (h) => h.hcp >= (ob.level === 1 ? 6 : 8) && unbidMajors.every((s) => h.len[s] >= 4) && !(x >= 2 && h.len[x] >= 3),
      { hcp: [ob.level === 1 ? 6 : 8, 37], len: Object.fromEntries(unbidMajors.map((s) => [s, [4, 13]])) },
      unbidMajors.length === 2 ? t('cont.negBoth', { n: ob.level === 1 ? 6 : 8 }) : t('cont.negOne', { suit: nm(unbidMajors[0]), n: ob.level === 1 ? 6 : 8 })));
  }
  for (const s of [3, 2, 1, 0].filter((s) => s !== x && s !== o)) {
    const call = ctx.cheap(s);
    if (!call) continue;
    const level = parseBid(call).level;
    if (level > 2) continue;
    rules.push(R(call, (h) => h.len[s] >= 5 && h.hcp >= (level === 1 ? 6 : 11) && h.good(s), { hcp: [level === 1 ? 6 : 11, 37], len: { [s]: [5, 13] }, forcing: true }, t('cont.natural', { suit: nm(s), n: level === 1 ? 6 : 11 })));
  }
  if (o < 4) {
    const nt = ctx.cheap(4);
    const level = parseBid(nt).level;
    const [lo, hi] = level === 1 ? [8, 10] : level === 2 ? [11, 12] : [13, 15];
    if (level <= 3) rules.push(R(nt, (h) => h.stop(o) && h.hcp >= lo && h.hcp <= hi, { hcp: [lo, hi] }, t('cont.stopper', { lo, hi, suit: nm(o) })));
    if (level < 3) rules.push(R('3N', (h) => h.stop(o) && h.hcp >= 13 && h.hcp <= 15, { hcp: [13, 15] }, t('cont.game', { suit: nm(o) })));
  }
  if (x < 2) rules.push(R(ctx.cheap(x), (h) => h.len[x] >= (x === 0 ? 5 : 4) && h.hcp >= 6 && h.hcp <= 10 && parseBid(ctx.cheap(x)).level <= 3, { hcp: [6, 10], len: { [x]: [4, 13] } }, t('raise.plain', { suit: nm(x) })));
  rules.push(R('P', (h) => h.hcp < 11, { hcp: [0, 10] }, t('cont.pass')));
  return rules;
}

function afterNegativeDouble(ctx) {
  const x = parseBid(ctx.openCall).strain;
  const o = ctx.theirStrains[0];
  const unbid = [2, 3].filter((s) => s !== x && s !== o);
  const rules = [];
  for (const U of unbid) {
    rules.push(
      R(ctx.cheap(U, 1), (h) => h.len[U] >= 4 && h.tp >= 16 && parseBid(ctx.cheap(U, 1) ?? '8N')?.level <= 4, { hcp: [15, 21], len: { [U]: [4, 13] } }, t('neg.jump', { suit: nm(U) })),
      R(ctx.cheap(U), (h) => h.len[U] >= 4, { len: { [U]: [4, 13] } }, t('neg.four', { suit: nm(U) })),
    );
  }
  if (o !== undefined) rules.push(R(ctx.cheap(4), (h) => h.bal && h.stop(o) && h.hcp <= 14, { hcp: [12, 14] }, t('neg.oneNT', { suit: nm(o) })));
  rules.push(R(ctx.cheap(x), () => true, { len: { [x]: [5, 13] } }, t('neg.rebid', { suit: nm(x) })));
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
      rules.push(R(call, (h) => h.len[s] >= 6 && h.good(s) && h.hcp >= 11, { hcp: [11, 17], len: { [s]: [6, 13] } }, t('over.sixStrong', { suit: one(s) })));
    }
    rules.push(R('P', () => true, null, t('over.quiet')));
    return rules;
  }
  if (o.strain === 4) {
    rules.push(R('X', (h) => h.hcp >= 15 && o.level === 1, { hcp: [15, 37] }, t('over.penaltyNT')));
    for (const s of [3, 2, 1, 0]) {
      const call = ctx.cheap(s);
      rules.push(R(call, (h) => h.len[s] >= 6 && h.hcp >= 8 && h.good(s) && bestNewSuit(h, [0, 1, 2, 3], 6) === s && parseBid(call).level <= 3, { hcp: [8, 15], len: { [s]: [6, 13] } }, t('over.six', { suit: one(s) })));
    }
    rules.push(R('P', () => true, null, t('over.passNT')));
    return rules;
  }
  if (ctx.openCall === '2C') return [R('P', () => true, null, t('over.strong'))];
  const os = o.strain;
  const others = [0, 1, 2, 3].filter((s) => s !== os);
  if (o.level === 1) {
    rules.push(R('1N', (h) => h.bal && h.stop(os) && h.hcp >= 15 - 4 * Boolean(adj) && h.hcp <= 18 - 4 * Boolean(adj), { hcp: balancing ? [11, 14] : [15, 18] }, balancing ? t('over.balance', { suit: nm(os) }) : t('over.oneNT', { suit: nm(os) })));
  }
  rules.push(R('X', (h) => (h.len[os] <= 2 && h.hcp >= 12 - adj + (o.level - 1) && others.every((s) => h.len[s] >= 3)) || h.hcp >= 18,
    { hcp: [12 - adj, 37], len: Object.fromEntries(others.map((s) => [s, [3, 13]])) },
    t('over.takeout', { n: 12 - adj, suit: nm(os) })));
  for (const s of [3, 2, 1, 0].filter((s) => s !== os)) {
    const call = ctx.cheap(s);
    if (!call) continue;
    const level = parseBid(call).level;
    const lo = (level === 1 ? 8 : level === 2 ? 11 : 13) - adj;
    if (!balancing && level <= 2) {
      const jump = ctx.cheap(s, 1);
      if (jump && parseBid(jump).level <= 3) rules.push(R(jump, (h) => h.len[s] >= 6 && h.hcp >= 5 && h.hcp <= 10 && h.good(s), { hcp: [5, 10], len: { [s]: [6, 13] } }, t('over.weakJump', { suit: one(s) })));
    }
    if (level > 3) continue;
    rules.push(R(call, (h) => h.len[s] >= (level === 1 ? 5 : 6) - (level === 2 && h.len[s] === 5 && h.good(s) && h.hcp >= 12 ? 1 : 0) && h.hcp >= lo && h.hcp <= 17 && h.good(s) && bestNewSuit(h, [0, 1, 2, 3].filter((t) => t !== os), 5) === s,
      { hcp: [lo, 17], len: { [s]: [5, 13] } }, level === 1 ? t('over.five', { suit: one(s), lo }) : t('over.fiveSix', { suit: one(s), lo })));
  }
  if (o.level >= 2) rules.push(R(ctx.cheap(4), (h) => h.bal && h.stop(os) && h.hcp >= 16 && h.hcp <= 19 && parseBid(ctx.cheap(4)).level <= 3, { hcp: [16, 19] }, t('over.twoNT', { suit: nm(os) })));
  rules.push(R('P', (h) => h.hcp < 18, { hcp: [0, 17] }, t('over.pass')));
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
    if (o !== undefined && !free) rules.push(R('P', (h) => h.len[o] >= 5 && h.honors(o) >= 3, { len: { [o]: [5, 13] } }, t('adv.penalty', { suit: nm(o) })));
    for (const s of suits) {
      const game = s >= 2 ? bid(4, s) : null;
      if (game) rules.push(R(game, (h) => h.hcp >= 12 && pick(h) === s && h.len[s] >= 4, { hcp: [12, 37], len: { [s]: [4, 13] } }, t('adv.game', { suit: nm(s) })));
    }
    if (o !== undefined) rules.push(R('3N', (h) => h.hcp >= 12 && h.stop(o), { hcp: [12, 37] }, t('adv.game3NT', { suit: nm(o) })));
    for (const s of suits) {
      const jump = ctx.cheap(s, 1);
      if (jump && parseBid(jump).level <= 3) rules.push(R(jump, (h) => h.hcp >= 9 && pick(h) === s, { hcp: [9, 11], len: { [s]: [4, 13] } }, t('adv.jump', { suit: nm(s) })));
    }
    const nt = ctx.cheap(4);
    if (o !== undefined && nt && parseBid(nt).level === 1) rules.push(R(nt, (h) => h.hcp >= 6 && h.hcp <= 10 && h.stop(o) && suits.every((s) => s < 2 || h.len[s] < 4), { hcp: [6, 10] }, t('adv.oneNT', { suit: nm(o) })));
    if (free) rules.push(R('P', (h) => h.hcp < 6, { hcp: [0, 5] }, t('adv.weak')));
    for (const s of suits) rules.push(R(ctx.cheap(s), (h) => pick(h) === s, { hcp: [0, 8], len: { [s]: [3, 13] } }, t('adv.best', { suit: nm(s) })));
    return rules;
  }
  if (pb && pb.strain === 4 && pb.level === 1 && !free) return toOneNT(ctx);
  if (pb && pb.strain < 4) {
    const p = pb.strain;
    rules.push(
      R(p >= 2 ? bid(4, p) : '3N', (h) => h.len[p] >= 3 && h.hcp >= 13 && (p >= 2 || (o !== undefined && h.stop(o))), { hcp: [13, 37] }, p >= 2 ? t('raise.game', { suit: nm(p) }) : t('adv.gameNT', { suit: nm(p) })),
      R(ctx.cheap(p, 1), (h) => h.len[p] >= 3 && h.support(p) >= 11 && h.support(p) <= 12 && parseBid(ctx.cheap(p, 1) ?? '8N')?.level <= 4, { hcp: [10, 12], len: { [p]: [3, 13] } }, t('adv.jumpRaise', { suit: nm(p) })),
      R(ctx.cheap(p), (h) => h.len[p] >= 3 && h.support(p) >= 6 && h.support(p) <= 10 && parseBid(ctx.cheap(p) ?? '8N')?.level <= 3, { hcp: [6, 10], len: { [p]: [3, 13] } }, t('adv.raise', { suit: nm(p) })),
    );
    if (o !== undefined) {
      const nt = ctx.cheap(4);
      const level = parseBid(nt).level;
      const [lo, hi] = level === 1 ? [8, 11] : level === 2 ? [11, 13] : [14, 17];
      if (level <= 3) rules.push(R(nt, (h) => h.stop(o) && h.hcp >= lo && h.hcp <= hi, { hcp: [lo, hi] }, t('adv.stopper', { lo, hi, suit: nm(o) })));
    }
    for (const s of [3, 2, 1, 0].filter((s) => s !== p && !ctx.theirStrains.includes(s))) {
      const call = ctx.cheap(s);
      if (call && parseBid(call).level <= 2) rules.push(R(call, (h) => h.len[s] >= 5 && h.good(s) && h.hcp >= 8 && h.len[p] <= 2, { hcp: [8, 15], len: { [s]: [5, 13] } }, t('adv.ownSuit', { suit: nm(s) })));
    }
    rules.push(R('P', (h) => h.hcp < 13, { hcp: [0, 12] }, t('adv.pass')));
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
  const stopped = ctx.theirStrains.every((s) => h.stop(s));

  const go = (call, why) => (ctx.legal(call) ? { call, why } : null);

  // Slam?
  if (est >= 33 && P.bid) {
    if (fit >= 0) {
      const asked = ctx.calls.some((c) => ctx.ours(c.seat) && c.call === '4N');
      if (!asked && ctx.legal('4N') && !(last && ctx.ours(last.by) && last.strain === 4)) return { call: '4N', why: t('bid.blackwoodAsk', { points: est, suit: nm(fit) }) };
      const six = go(bid(6, fit), t('bid.slamFit', { points: est, suit: nm(fit) }));
      if (six && !asked) return six;
    } else if (h.bal || P.hcp[0] >= 15) {
      const six = go('6N', t('bid.slamNT', { points: est }));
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
      return pass(last.level >= 6 ? t('bid.inSlam') : t('bid.inGame', { points: est }));
    }
    const call = go(game, fit >= 0 ? t('bid.gameFit', { points: est, suit: nm(fit), call: L(game) }) : t('bid.game', { points: est, call: L(game) }));
    if (call) return call;
    if (!oursNow && last && last.doubled === 0 && est >= 25) return { call: 'X', why: t('bid.doubleOutbid', { points: est }) };
    return pass(t('bid.tooHigh'));
  }
  // A part-score.
  if (oursNow) {
    if (P.forcing && last.by === ctx.pd) {
      const keep = fit >= 0 ? ctx.cheap(fit) : h.bal ? ctx.cheap(4) : ctx.cheap(bestNewSuit(h, [0, 1, 2, 3], 5) >= 0 ? bestNewSuit(h, [0, 1, 2, 3], 5) : 4);
      if (keep && ctx.legal(keep)) return { call: keep, why: t('bid.keepOpen', { call: L(keep) }) };
    }
    return pass(t('bid.noGame', { points: est }));
  }
  if (!last) return pass(t('bid.nothing'));
  if (fit >= 0) {
    const call = ctx.cheap(fit);
    const level = call ? parseBid(call).level : 8;
    const lawful = total - 6;                               // the Law of Total Tricks
    if (level <= lawful && level <= (est >= 23 ? 4 : est >= 20 ? 3 : 2) && est >= 17) {
      return { call, why: t('bid.compete', { n: total, suit: nm(fit), level }) };
    }
  }
  if (!oursNow && last.doubled === 0 && last.level >= 2 && est >= 23 && (last.strain === 4 || h.len[last.strain] >= 3) && !(ctx.by(ctx.pd).at(-1) === 'X')) {
    return { call: 'X', why: t('bid.penaltyTrumps', { points: est }) };
  }
  return pass(oursNow ? t('bid.nothingMore') : t('bid.enough'));
}

/** A one-line summary of a seat's hand, as the auction has shown it. */
export function shown(auction, dealer, vul, seat) {
  const { info } = analyse(auction, dealer, vul);
  const i = info[seat];
  const bits = [];
  if (i.hcp[0] > 0 || i.hcp[1] < 37) bits.push(pts(i.hcp[0], i.hcp[1]));
  i.len.forEach(([lo], s) => { if (lo >= 4) bits.push(`${lo}+ ${SUITS[s]}`); });
  return bits.join(', ');
}

export { analyse as analyseAuction };
void rankOf; void suitOf;
