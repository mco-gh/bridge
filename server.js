// The table, run by the host's browser. It holds the deck and the match, seats
// people as they arrive, plays the computer's seats, checks every call and card,
// and sends each person only what their seat may see: their own hand, the dummy
// once it's down, and everything when the deal is over.
//
// Messages from players:  sit, call, play, undo, tb (answer a take-back request), ready, chat
// Messages to players:    state (the whole picture for one seat), chat, kicked
import * as Bridge from './bridge.js';
import { choose as chooseCall } from './bidding.js';
import { choosePlay, visibleSeats } from './play.js';

const BOT_NAMES = ['North', 'East', 'South', 'West'];
const SEAT_ORDER = (home) => [home, (home + 2) % 4, (home + 1) % 4, (home + 3) % 4];

export class Table {
  /**
   * send(id, message) delivers a message to one person; hostId is the host's own id.
   * learning: coach and take-backs for everyone. solo: start at once with the computer.
   */
  constructor({ send, hostId, hostName, scoring = 'chicago', learning = false, code = '' }) {
    this.send = send;
    this.hostId = hostId;
    this.code = code;
    this.learning = Boolean(learning);
    this.scoring = Bridge.SCORING.includes(scoring) ? scoring : 'chicago';
    this.seats = [0, 1, 2, 3].map(() => ({ id: null, name: '', bot: false, away: null }));
    this.people = new Map();          // id → { name, seat }
    this.match = null;
    this.deal = null;
    this.history = [];                // snapshots before each action: { deal, match, by }
    this.ready = [false, false, false, false];
    this.tb = null;                   // a take-back waiting for consent
    this.version = 0;
    this.timer = 0;
    this.closed = false;
    this.join(hostId, hostName, 2);
  }

  get started() { return Boolean(this.match); }
  isBot(seat) { return this.seats[seat].bot; }

  // ── People ──────────────────────────────────────────────────────────────────
  /** Seat a newcomer (or welcome someone back). Returns false if the table is full. */
  join(id, name, prefer = null) {
    name = String(name ?? '').trim().slice(0, 24) || 'Player';
    const known = this.people.get(id);
    if (known) {
      known.name = name;
      known.here = true;
      const s = known.seat;
      if (s !== null && (this.seats[s].id === id || this.seats[s].away === id)) {
        Object.assign(this.seats[s], { id, name, bot: false, away: null });
        this.update();
        return true;
      }
    }
    const order = prefer !== null ? [prefer, ...SEAT_ORDER(2)] : SEAT_ORDER(this.hostSeat ?? 2);
    const free = order.find((s) => !this.seats[s].id && (!this.started || this.seats[s].bot));
    if (free === undefined) return false;
    Object.assign(this.seats[free], { id, name, bot: false, away: null });
    this.people.set(id, { name, seat: free, here: true });
    if (prefer !== null && this.hostSeat === undefined) this.hostSeat = free;
    this.update();
    if (id !== this.hostId) this.chatNote(`${name} joined as ${Bridge.SEATS[free]}.`);
    return true;
  }

  /** Someone's link dropped or they left: the computer takes their seat until they're back. */
  leave(id) {
    const p = this.people.get(id);
    if (!p) return;
    p.here = false;
    const s = p.seat;
    if (s === null || this.seats[s].id !== id) return;
    if (this.started) {
      Object.assign(this.seats[s], { id: null, bot: true, away: id });
      this.chatNote(`${p.name} left. The computer plays ${Bridge.SEATS[s]} until they’re back.`);
    } else {
      Object.assign(this.seats[s], { id: null, name: '', bot: false, away: null });
      p.seat = null;
      this.people.delete(id);
    }
    if (this.tb) this.tb = null;
    this.ready[s] = this.started && this.deal?.phase === 'done';
    this.update();
    this.maybeNext();
  }

  seatOf(id) {
    const p = this.people.get(id);
    return p && p.seat !== null && this.seats[p.seat].id === id ? p.seat : null;
  }

  // ── Starting and dealing ──────────────────────────────────────────────────────
  start() {
    if (this.started) return;
    for (const seat of this.seats) if (!seat.id) Object.assign(seat, { bot: true });
    this.match = Bridge.newMatch(this.scoring);
    // The host deals first.
    this.match.dealer = this.hostSeat ?? 2;
    this.dealNext();
  }

  dealNext(sameCards = null) {
    const m = this.match;
    this.deal = Bridge.newDeal({
      number: m.log.length + 1,
      dealer: m.dealer,
      vul: Bridge.nextVul(m),
      hands: sameCards ?? Bridge.shuffledHands(),
    });
    this.history = [];
    this.tb = null;
    this.ready = [false, false, false, false];
    this.update();
  }

  /** Learning mode: play the same cards again (the last deal's score is taken back). */
  replay() {
    if (!this.deal || this.deal.phase !== 'done' || !this.learning) return;
    const first = this.history[0];
    if (first) this.match = structuredClone(first.match);
    const d = this.deal;
    this.deal = Bridge.newDeal({ number: d.number, dealer: d.dealer, vul: d.vul, hands: d.hands });
    this.history = [];
    this.ready = [false, false, false, false];
    this.chatNote('Replaying the same deal.');
    this.update();
  }

  maybeNext() {
    if (!this.deal || this.deal.phase !== 'done') return;
    const humans = [0, 1, 2, 3].filter((s) => this.seats[s].id);
    if (humans.length && humans.every((s) => this.ready[s])) this.dealNext();
  }

  // ── Actions ─────────────────────────────────────────────────────────────────
  handle(id, msg) {
    if (!msg || typeof msg !== 'object' || this.closed) return;
    const seat = this.seatOf(id);
    switch (msg.t) {
      case 'chat': {
        const text = String(msg.text ?? '').trim().slice(0, 500);
        if (!text) return;
        const name = this.people.get(id)?.name ?? 'Player';
        for (const pid of this.listeners()) this.send(pid, { t: 'chat', from: id, seat, name, text });
        return;
      }
      case 'sit': {
        if (this.started || seat === null) return;
        const to = Number(msg.seat);
        if (![0, 1, 2, 3].includes(to) || this.seats[to].id) return;
        this.seats[to] = { ...this.seats[seat] };
        this.seats[seat] = { id: null, name: '', bot: false, away: null };
        this.people.get(id).seat = to;
        if (id === this.hostId) this.hostSeat = to;
        return this.update();
      }
      case 'start':
        if (id === this.hostId) this.start();
        return;
      case 'call':
      case 'play':
        if (seat !== null) this.act(seat, msg);
        return;
      case 'ready':
        if (seat === null || this.deal?.phase !== 'done') return;
        this.ready[seat] = true;
        this.update();
        return this.maybeNext();
      case 'replay':
        if (id === this.hostId || this.humans().length === 1) this.replay();
        return;
      case 'undo':
        if (seat !== null) this.askTakeback(seat);
        return;
      case 'tb':
        if (seat !== null) this.answerTakeback(seat, Boolean(msg.yes));
        return;
    }
  }

  humans() { return [0, 1, 2, 3].filter((s) => this.seats[s].id); }
  listeners() { return [...this.people.entries()].filter(([, p]) => p.here).map(([id]) => id); }

  /** A call or a card from `seat` (the declarer also plays the dummy). */
  act(seat, msg) {
    const d = this.deal;
    if (!d || this.tb || Bridge.controller(d) !== seat) return false;
    const snap = { deal: structuredClone(d), match: structuredClone(this.match), by: seat };
    let ok = false;
    if (msg.t === 'call' && d.phase === 'auction') ok = Bridge.makeCall(d, String(msg.call));
    if (msg.t === 'play' && d.phase === 'play') ok = Bridge.playCard(d, Number(msg.card));
    if (!ok) { this.update(); return false; }
    this.history.push(snap);
    if (d.phase === 'done') {
      Bridge.recordDeal(this.match, d);
      this.ready = [0, 1, 2, 3].map((s) => !this.seats[s].id);
    }
    this.update();
    return true;
  }

  // ── Take-backs (learning mode) ────────────────────────────────────────────────
  lastBy(seat) {
    for (let k = this.history.length - 1; k >= 0; k--) if (this.history[k].by === seat) return k;
    return -1;
  }

  askTakeback(seat) {
    if (!this.learning || this.tb) return;
    const k = this.lastBy(seat);
    if (k < 0) return;
    const others = new Set(this.history.slice(k + 1).map((h) => h.by).filter((s) => s !== seat && this.seats[s].id));
    if (!others.size) return this.takeBack(k);
    this.tb = { from: seat, at: k, need: [...others], yes: [] };
    this.update();
  }

  answerTakeback(seat, yes) {
    const tb = this.tb;
    if (!tb || !tb.need.includes(seat)) return;
    if (!yes) {
      this.tb = null;
      this.chatNote(`${this.seats[seat].name} declined the take-back.`);
      return this.update();
    }
    if (!tb.yes.includes(seat)) tb.yes.push(seat);
    if (tb.need.every((s) => tb.yes.includes(s))) {
      this.tb = null;
      return this.takeBack(tb.at);
    }
    this.update();
  }

  takeBack(k) {
    const snap = this.history[k];
    this.deal = snap.deal;
    this.match = snap.match;
    this.history.length = k;
    this.ready = [false, false, false, false];
    this.update(true);
  }

  // ── Telling everyone ────────────────────────────────────────────────────────
  chatNote(text) {
    for (const pid of this.listeners()) this.send(pid, { t: 'chat', note: true, text });
  }

  update(tookBack = false) {
    if (this.closed) return;
    for (const [id, p] of this.people) {
      if (!p.here) continue;
      this.send(id, this.viewFor(p.seat !== null && this.seats[p.seat].id === id ? p.seat : null, tookBack));
    }
    this.schedule();
  }

  viewFor(seat, tookBack = false) {
    const d = this.deal;
    let deal = null;
    if (d) {
      const seen = seat === null ? new Set() : visibleSeats(d, seat);
      // The declarer sees the dummy; after the deal, everyone sees everything.
      deal = { ...structuredClone(d), hands: d.hands.map((h, s) => (seen.has(s) ? [...h] : null)) };
    }
    return {
      t: 'state',
      you: seat,
      code: this.code,
      learning: this.learning,
      scoring: this.scoring,
      started: this.started,
      host: this.hostSeat ?? 2,
      seats: this.seats.map((s, k) => ({ name: s.bot ? `${BOT_NAMES[k]} (computer)` : s.name, bot: s.bot, taken: Boolean(s.id) })),
      match: this.match && { scoring: this.match.scoring, totals: this.match.totals, log: this.match.log, dealNo: this.match.dealNo, rubber: this.match.rubber },
      deal,
      ready: this.ready,
      tb: this.tb && { from: this.tb.from, need: this.tb.need, yes: this.tb.yes },
      canUndo: this.learning && seat !== null && this.lastBy(seat) >= 0 && !this.tb,
      tookBack,
    };
  }

  // ── The computer's seats ────────────────────────────────────────────────────
  schedule() {
    clearTimeout(this.timer);
    const v = ++this.version;
    const d = this.deal;
    if (!d || d.phase === 'done' || this.tb || this.closed) return;
    const who = Bridge.controller(d);
    if (!this.isBot(who)) return;
    const trickJustEnded = d.phase === 'play' && !d.trick.cards.length && d.tricks.length;
    const delay = d.phase === 'auction' ? 900 : trickJustEnded ? 1500 : 700;
    const started = performance.now();
    this.timer = setTimeout(async () => {
      if (v !== this.version) return;
      if (d.phase === 'auction') {
        const { call } = chooseCall(Bridge.remaining(d, d.turn), d.auction, d.dealer, d.vul);
        this.act(who, { t: 'call', call });
        return;
      }
      const seen = visibleSeats(d, who);
      const view = { ...structuredClone(d), hands: d.hands.map((h, s) => (seen.has(s) ? [...h] : null)) };
      let card;
      try {
        ({ card } = await choosePlay(view));
      } catch {
        card = Bridge.legalCards(d)[0];
      }
      if (v !== this.version) return;
      // Don't let a quick answer rush the table.
      const wait = Math.max(0, 450 - (performance.now() - started));
      setTimeout(() => { if (v === this.version) this.act(who, { t: 'play', card }); }, wait);
    }, delay);
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
  }
}
