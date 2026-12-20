// Draws the card table. Every one of the 52 cards is its own element, placed by
// CSS variables on a 1000-unit-wide grid, so a card's trip from a hand to the
// trick, and from the trick to its winner, is just a change of position that
// CSS animates. You always sit at the bottom; partner sits opposite.
import {
  SUITS, seatName, suitOf, rankOf, rankLabel, cardName, label, remaining, dummyOf, side,
} from './bridge.js';
import { t } from './i18n.js';

const W = 1000;
const MODES = {
  wide: {
    H: 720, CW: 96, CH: 134, cy: 330,
    bottom: { s: 1, spread: 56, gap: 16, edge: 22 },
    top: { s: 0.78, spread: 40, gap: 12, back: 20, edge: 20 },
    side: { s: 0.62, back: 14, faceS: 0.6, step: 26, row: 48, edge: 22 },
    trick: { s: 0.8, dx: 64, dy: 10 },
  },
  tall: {
    H: 1170, CW: 150, CH: 210, cy: 545,
    bottom: { s: 1, spread: 64, gap: 12, edge: 52 },
    top: { s: 0.6, spread: 58, gap: 10, back: 26, edge: 22 },
    side: { s: 0.42, back: 18, faceS: 0.55, step: 40, row: 70, edge: 14 },
    trick: { s: 0.62, dx: 56, dy: 10 },
  },
};
// Sides show suits as rows (spades on top); hands along the bottom and top alternate colors.
const ROW_SUITS = [3, 2, 1, 0];
const HAND_SUITS = [3, 2, 0, 1];

export class Table {
  constructor(root, onCard) {
    this.root = root;
    this.onCard = onCard;
    root.classList.add('table-felt');
    root.innerHTML = `<div class="cards"></div>
      <div class="tags">${[0, 1, 2, 3].map((p) => `<div class="seat-tag" data-pos="${p}"><span class="tag-name"></span><span class="tag-bubble"></span></div>`).join('')}</div>`;
    this.layer = root.querySelector('.cards');
    this.tags = [...root.querySelectorAll('.seat-tag')];
    this.cards = new Map();
    for (let c = 0; c < 52; c++) {
      const el = document.createElement('div');
      el.className = `card s${suitOf(c)}`;
      el.innerHTML = '<div class="card-in"><div class="face"></div><div class="back"></div></div>';
      el.dataset.card = c;
      el.style.setProperty('--x', 452);
      el.style.setProperty('--y', 290);
      this.layer.append(el);
      this.cards.set(c, el);
    }
    this.mode = 'wide';
    this.last = null;
    this.dealNo = null;

    root.addEventListener('click', (event) => {
      const el = event.target.closest('.card.can');
      if (el) onCard(Number(el.dataset.card));
    });
    root.addEventListener('keydown', (event) => {
      const el = event.target.closest?.('.card.can');
      if (!el || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      onCard(Number(el.dataset.card));
    });
    new ResizeObserver(() => this.fit()).observe(root.parentElement);
    this.fit();
  }

  fit() {
    const width = this.root.parentElement.clientWidth;
    const mode = width && width < 560 ? 'tall' : 'wide';
    if (mode === this.mode && this.root.dataset.mode) return;
    this.mode = mode;
    this.root.dataset.mode = mode;
    this.root.closest('.table-wrap')?.setAttribute('data-mode', mode);
    if (this.last) this.draw(this.last, true);
  }

  get m() { return MODES[this.mode]; }

  /**
   * view:
   *   deal       the deal as this seat sees it (hidden hands are null)
   *   me         the seat at the bottom
   *   names      four names, by seat
   *   playable   cards that can be clicked now
   *   showLast   show the trick just finished in the middle
   *   bubbles    by seat: a word to show by the name (the last call)
   *   turn       the seat to act, or -1
   */
  show(view) {
    const fresh = view.deal && view.deal.number !== this.dealNo;
    if (view.deal) this.dealNo = `${view.deal.number}:${view.deal.hands.map((h) => h?.[0] ?? '').join()}`;
    this.draw(view, false, fresh);
  }

  draw(view, instant = false) {
    this.last = view;
    const m = this.m;
    const wrap = this.root.parentElement;
    wrap.style.setProperty('--h', m.H);
    wrap.style.setProperty('--cw', m.CW);
    wrap.style.setProperty('--ch', m.CH);
    wrap.style.setProperty('--cy', m.cy);
    const { deal, me } = view;
    const place = new Map();
    const pos = (seat) => (seat - me + 4) % 4;
    if (!deal) {
      for (const c of this.cards.keys()) place.set(c, { x: W / 2 - m.CW / 2, y: m.cy - m.CH / 2, s: 1, z: c, up: false });
      this.apply(place, true);
      this.drawTags(view);
      return;
    }
    const done = deal.phase === 'done';
    const inTrick = new Set(deal.trick?.cards ?? []);
    const lastTrick = view.showLast && deal.tricks.length && !deal.trick?.cards.length ? deal.tricks.at(-1) : null;

    // Hands.
    for (let seat = 0; seat < 4; seat++) {
      const p = pos(seat);
      const known = deal.hands[seat];
      // At the end every hand is shown whole; during play, what's left.
      const cards = known ? (done ? [...known] : remaining(deal, seat)) : null;
      const count = known ? cards.length : 13 - this.playedCount(deal, seat);
      const faceUp = Boolean(known);
      if (p === 0) this.layoutRow(place, cards, faceUp, m.H - m.CH * m.bottom.s - m.bottom.edge, m.bottom, view, true);
      else if (p === 2) this.layoutRow(place, cards, faceUp, m.top.edge, m.top, view, false, count, seat);
      else this.layoutSide(place, cards, faceUp, p, view, count, seat);
    }

    // The trick on the table (or the one just finished).
    const trick = deal.trick?.cards.length ? deal.trick : lastTrick;
    if (trick && !done) {
      const ts = m.trick;
      const cw = m.CW * ts.s;
      const ch = m.CH * ts.s;
      trick.cards.forEach((c, k) => {
        const who = (trick.leader + k) % 4;
        const p = pos(who);
        const x = W / 2 - cw / 2 + (p === 1 ? -cw / 2 - ts.dx : p === 3 ? cw / 2 + ts.dx : 0);
        const y = m.cy - ch / 2 + (p === 0 ? ch / 2 + ts.dy : p === 2 ? -ch / 2 - ts.dy : 0);
        // A card from a hand we couldn't see starts from that hand.
        const from = deal.hands[who] ? null : this.anchor(p);
        place.set(c, { x, y, s: ts.s, r: ((c * 37) % 7) - 3, z: 500 + k, up: true, from, at: 'trick', label: t('card.played', { seat: seatName(who), card: cardName(c) }) });
      });
    }
    // Finished tricks drift to their winner and fade away.
    if (!done) {
      for (const tr of deal.tricks) {
        if (tr === lastTrick) continue;
        const p = pos(tr.winner);
        const [gx, gy] = this.anchor(p);
        tr.cards.forEach((c, k) => {
          if (place.has(c) || inTrick.has(c)) return;
          place.set(c, { x: gx, y: gy, s: m.trick.s * 0.8, z: 50 + k, up: false, cls: 'gone' });
        });
      }
    }
    this.apply(place, instant);
    this.drawTags(view);
  }

  playedCount(deal, seat) {
    let n = 0;
    for (const t of [...deal.tricks, ...(deal.trick ? [deal.trick] : [])]) {
      t.cards.forEach((_, k) => { if ((t.leader + k) % 4 === seat) n++; });
    }
    return n;
  }

  /** Where a seat's things gather (the middle of its hand area). */
  anchor(p) {
    const m = this.m;
    if (p === 0) return [W / 2 - 40, m.H - m.CH];
    if (p === 2) return [W / 2 - 40, m.top.edge];
    if (p === 1) return [m.side.edge, m.cy - 60];
    return [W - m.side.edge - 80, m.cy - 60];
  }

  /** A hand along the bottom (mine) or the top (partner or dummy), grouped by suit when face up. */
  layoutRow(place, cards, faceUp, y, spec, view, mine, count = 0, seat = null) {
    const m = this.m;
    const cw = m.CW * spec.s;
    if (!faceUp) {
      // Backs, overlapped, centred.
      const step = spec.back;
      const width = cw + step * Math.max(0, count - 1);
      const x0 = (W - width) / 2;
      const hidden = this.hiddenCards(view.deal, seat, count);
      hidden.forEach((c, k) => place.set(c, { x: x0 + k * step, y, s: spec.s, z: 200 + k, up: false, snap: true }));
      return;
    }
    const groups = HAND_SUITS.map((s) => cards.filter((c) => suitOf(c) === s).sort((a, b) => rankOf(b) - rankOf(a))).filter((g) => g.length);
    const n = cards.length;
    const gaps = groups.length - 1;
    const room = W - 40 - cw - gaps * spec.gap;
    const step = n > 1 ? Math.min(spec.spread, room / (n - 1)) : 0;
    const width = step * (n - 1) + gaps * spec.gap + cw;
    let x = (W - width) / 2;
    let i = 0;
    const mid = (n - 1) / 2;
    const arc = mine && view.deal.phase !== 'done' ? 1 : 0;
    groups.forEach((g, gi) => {
      if (gi) x += spec.gap;
      for (const c of g) {
        const off = i - mid;
        const can = view.playable?.has(c);
        place.set(c, {
          x, y: y + arc * off * off * (this.mode === 'tall' ? 0.6 : 0.8), r: arc * off * (this.mode === 'tall' ? 1 : 1.2), s: spec.s, z: 300 + i, up: true, can,
          cls: `${mine ? 'mine' : ''}${view.dim && !can && view.playable?.size ? ' dim' : ''}`,
          label: can ? t('card.canPlay', { card: cardName(c) }) : cardName(c),
        });
        x += step;
        i++;
      }
    });
  }

  /** A hand on the left or right: a stack of backs, or face up in a row per suit. */
  layoutSide(place, cards, faceUp, p, view, count, seat) {
    const m = this.m;
    const sp = m.side;
    if (!faceUp) {
      const cw = m.CW * sp.s;
      const ch = m.CH * sp.s;
      const height = ch + sp.back * Math.max(0, count - 1);
      const x = p === 1 ? sp.edge : W - sp.edge - cw;
      const y0 = m.cy - height / 2;
      this.hiddenCards(view.deal, seat, count).forEach((c, k) => place.set(c, { x, y: y0 + k * sp.back, s: sp.s, z: 200 + k, up: false, snap: true }));
      return;
    }
    const cw = m.CW * sp.faceS;
    const ch = m.CH * sp.faceS;
    const rows = ROW_SUITS.map((s) => cards.filter((c) => suitOf(c) === s).sort((a, b) => rankOf(b) - rankOf(a)));
    const height = ch + sp.row * 3;
    const y0 = m.cy - height / 2;
    const maxWidth = W / 2 - m.CW * m.trick.s * 1.5 - m.trick.dx - sp.edge - 10;
    rows.forEach((row, r) => {
      const n = row.length;
      const step = n > 1 ? Math.min(sp.step, (maxWidth - cw) / (n - 1)) : 0;
      const width = cw + step * Math.max(0, n - 1);
      const x0 = p === 1 ? sp.edge : W - sp.edge - width;
      row.forEach((c, k) => {
        const can = view.playable?.has(c);
        place.set(c, {
          x: x0 + k * step, y: y0 + r * sp.row, s: sp.faceS, z: 300 + r * 20 + k, up: true, can,
          cls: `mini${view.dim && !can && view.playable?.size ? ' dim' : ''}`,
          label: can ? t('card.canPlay', { card: cardName(c) }) : cardName(c),
        });
      });
    });
  }

  /**
   * Cards to stand for a hand we can't see. The real cards stay secret, so use
   * card elements nobody else is showing: those not in any visible hand, not
   * played, and not already used for another hidden hand.
   */
  hiddenCards(deal, seat, count) {
    const key = this.dealNo;
    if (this.hidKey !== key) { this.hid = new Map(); this.hidKey = key; }
    if (!this.pool || this.pool.deal !== deal) {
      const used = new Set();
      deal.hands.forEach((h) => h?.forEach((c) => used.add(c)));
      for (const t of [...deal.tricks, ...(deal.trick ? [deal.trick] : [])]) t.cards.forEach((c) => used.add(c));
      // Keep each hidden hand's stand-ins from last time where we can, so backs don't wander.
      for (const [s, list] of this.hid) this.hid.set(s, list.filter((c) => !used.has(c)));
      const held = new Set([...this.hid.values()].flat());
      this.pool = { deal, free: [...Array(52).keys()].filter((c) => !used.has(c) && !held.has(c)) };
    }
    const mine = (this.hid.get(seat) ?? []).slice(0, count);
    while (mine.length < count && this.pool.free.length) mine.push(this.pool.free.shift());
    this.hid.set(seat, mine);
    return mine;
  }

  drawTags(view) {
    const m = this.m;
    const { deal, me } = view;
    this.root.style.setProperty('--side-y', m.cy);
    for (const tag of this.tags) {
      const p = Number(tag.dataset.pos);
      const seat = (me + p) % 4;
      const name = view.names?.[seat] ?? seatName(seat);
      tag.querySelector('.tag-name').textContent = `${name}`;
      tag.querySelector('.tag-name').dataset.dummy = t('dummy');
      tag.dataset.compass = t(`seatLetter.${seat}`);
      tag.classList.toggle('turn', view.turn === seat);
      tag.classList.toggle('vul', Boolean(deal?.vul?.[side(seat)]));
      tag.classList.toggle('dealer', deal?.dealer === seat);
      tag.classList.toggle('dummy', Boolean(deal && deal.contract && dummyOf(deal) === seat && deal.phase !== 'auction'));
      const bubble = view.bubbles?.[seat] ?? '';
      tag.querySelector('.tag-bubble').textContent = bubble;
      tag.querySelector('.tag-bubble').hidden = !bubble;
      let x;
      let y;
      if (p === 0) { x = W / 2; y = m.H - m.CH * m.bottom.s - m.bottom.edge - 52; }
      else if (p === 2) { x = W / 2; y = m.top.edge + m.CH * m.top.s + 10; }
      else {
        x = p === 1 ? m.side.edge : W - m.side.edge;
        y = m.cy - (m.CH * m.side.s + m.side.back * 12) / 2 - 50;
        if (deal?.hands[seat]) y = m.cy - (m.CH * m.side.faceS + m.side.row * 3) / 2 - 46;
      }
      tag.style.setProperty('--x', x);
      tag.style.setProperty('--y', y);
    }
  }

  apply(place, instant = false) {
    this.pool = null;
    // Cards arriving from a hidden hand jump there first, then glide to the trick.
    const jumps = [];
    for (const [c, el] of this.cards) {
      const spot = place.get(c);
      if (spot?.from && el.dataset.at !== spot.at && !instant) {
        el.classList.add('still');
        el.style.setProperty('--x', spot.from[0].toFixed(1));
        el.style.setProperty('--y', spot.from[1].toFixed(1));
        jumps.push(el);
      }
    }
    if (jumps.length) void this.root.offsetWidth;
    let snapped = false;
    for (const [c, el] of this.cards) {
      const spot = place.get(c);
      if (!spot) { el.hidden = true; el.dataset.at = ''; el.className = `card s${suitOf(c)}`; el.removeAttribute('tabindex'); el.removeAttribute('role'); continue; }
      el.hidden = false;
      el.dataset.at = spot.at ?? '';
      el.style.setProperty('--x', spot.x.toFixed(1));
      el.style.setProperty('--y', spot.y.toFixed(1));
      el.style.setProperty('--r', `${(spot.r ?? 0).toFixed(2)}deg`);
      el.style.setProperty('--s', spot.s ?? 1);
      el.style.zIndex = String(spot.z);
      const still = instant || spot.snap;
      if (still) snapped = true;
      el.className = `card s${suitOf(c)}${spot.cls ? ` ${spot.cls}` : ''}${spot.can ? ' can' : ''}${spot.up ? ' up' : ''}${still ? ' still' : ''}`;
      if (spot.up) this.paint(el, c);
      else if (el.dataset.painted) setTimeout(() => { if (!el.classList.contains('up')) this.unpaint(el); }, 500);
      if (spot.can) { el.tabIndex = 0; el.setAttribute('role', 'button'); }
      else { el.removeAttribute('tabindex'); el.removeAttribute('role'); }
      if (spot.label && spot.up) el.setAttribute('aria-label', spot.label);
      else el.removeAttribute('aria-label');
      el.setAttribute('aria-hidden', String(!spot.up || Boolean(spot.cls?.includes('gone'))));
    }
    if (snapped) {
      void this.root.offsetWidth;
      requestAnimationFrame(() => { for (const el of this.cards.values()) el.classList.remove('still'); });
    }
  }

  paint(el, c) {
    if (el.dataset.painted === '1') return;
    el.dataset.painted = '1';
    el.querySelector('.face').innerHTML = faceHTML(c);
  }

  unpaint(el) {
    delete el.dataset.painted;
    el.querySelector('.face').replaceChildren();
  }
}

export function faceHTML(c) {
  const r = rankLabel(c);
  const s = SUITS[suitOf(c)];
  const court = rankOf(c) >= 9 && rankOf(c) <= 11;
  const center = court
    ? `<span class="court"><b>${r}</b><i>${s}</i></span>`
    : rankOf(c) === 12 ? `<span class="pip ace">${s}</span>` : `<span class="pip">${s}</span>`;
  return `<span class="idx"><b>${r}</b><i>${s}</i></span>${center}<span class="idx flip"><b>${r}</b><i>${s}</i></span>`;
}

/** A static fan of face-up cards, for the lobby. */
export function fan(root, cards) {
  root.classList.add('fan');
  const mid = (cards.length - 1) / 2;
  cards.forEach((c, k) => {
    const el = document.createElement('div');
    el.className = `card up s${suitOf(c)}`;
    el.innerHTML = `<div class="card-in"><div class="face">${faceHTML(c)}</div><div class="back"></div></div>`;
    el.style.setProperty('--i', k - mid);
    el.setAttribute('aria-hidden', 'true');
    el.title = label(c);
    root.append(el);
  });
}
