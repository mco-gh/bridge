// Bridge: the page logic. bridge.js knows the rules, bidding.js and play.js are
// the computer players (and the coach), server.js runs the table in the host's
// browser, table.js draws, net.js connects. This file runs the lobby, the
// screen, the bidding box, the coach and chat.
//
// Everyone, the host included, sees the game only through the "state" messages
// the table sends to their seat.
import * as Bridge from './bridge.js';
import { choose as adviseCall, explain as explainCall } from './bidding.js';
import { choosePlay, explainPlay, warmUp } from './play.js';
import { Table as Board, fan } from './table.js';
import { Table } from './server.js';
import { hostRoom, joinRoom, newCode, cleanCode, isFullCode, playerId } from './net.js';
import { Mesh } from './mesh.js';
import { languagePicker, num, startLanguage, t, tn } from './i18n.js';

startLanguage('bridge:lang');

const $ = (id) => document.getElementById(id);
const { strainName, seatName, side, partner, callLabel } = Bridge;

// ── Colors ───────────────────────────────────────────────────────────────────
const THEMES = {
  Clubhouse: { felt: '#1e6f50', rail: '#5b3a1e', backA: '#1f4e9c', backB: '#f2d9a6' },
  Carnival: { felt: '#2a1f5c', rail: '#6c4cf1', backA: '#ee4266', backB: '#ffd23f' },
  Ocean: { felt: '#0b3954', rail: '#087e8b', backA: '#1a659e', backB: '#4ecdc4' },
  Sunset: { felt: '#e36414', rail: '#5f0f40', backA: '#0f4c5c', backB: '#ffb347' },
  Sorbet: { felt: '#7cc6c9', rail: '#457b9d', backA: '#ff5d8f', backB: '#ffd166' },
};
const CSS_VAR = { felt: '--felt', rail: '--rail', backA: '--back-a', backB: '--back-b' };

function loadColors() {
  try {
    const saved = JSON.parse(localStorage.getItem('bridge-colors'));
    if (saved && Object.keys(CSS_VAR).every((k) => /^#[0-9a-f]{6}$/i.test(saved[k]))) return saved;
  } catch {}
  return { ...THEMES.Clubhouse };
}
let colors = loadColors();

function applyColors(save = false) {
  for (const [key, name] of Object.entries(CSS_VAR)) document.documentElement.style.setProperty(name, colors[key]);
  for (const input of document.querySelectorAll('[data-color]')) input.value = colors[input.dataset.color];
  for (const button of $('theme-list').children) {
    const theme = THEMES[button.dataset.theme];
    button.setAttribute('aria-pressed', String(Object.keys(CSS_VAR).every((k) => theme[k] === colors[k])));
  }
  if (save) try { localStorage.setItem('bridge-colors', JSON.stringify(colors)); } catch {}
}
for (const [name, theme] of Object.entries(THEMES)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'theme';
  button.dataset.theme = name;
  for (const [key, cssVar] of Object.entries(CSS_VAR)) button.style.setProperty(cssVar, theme[key]);
  const swatch = document.createElement('span');
  swatch.className = 'theme-swatch';
  swatch.setAttribute('aria-hidden', 'true');
  swatch.append(document.createElement('i'));
  button.append(swatch, t(`theme.${name}`));
  button.addEventListener('click', () => { colors = { ...theme }; applyColors(true); });
  $('theme-list').append(button);
}
for (const input of document.querySelectorAll('[data-color]')) {
  input.addEventListener('input', () => { colors[input.dataset.color] = input.value; applyColors(true); });
}
applyColors();

function applySuits(save = false) {
  const four = $('four-color').checked;
  document.documentElement.classList.toggle('two-color', !four);
  if (save) try { localStorage.setItem('bridge-four-color', four ? '1' : '0'); } catch {}
}
try { $('four-color').checked = localStorage.getItem('bridge-four-color') !== '0'; } catch {}
$('four-color').addEventListener('change', () => applySuits(true));
applySuits();

let confirmPlay = false;
try { confirmPlay = localStorage.getItem('bridge-confirm') === '1'; } catch {}
$('confirm-play').checked = confirmPlay;
$('confirm-play').addEventListener('change', () => {
  confirmPlay = $('confirm-play').checked;
  try { localStorage.setItem('bridge-confirm', confirmPlay ? '1' : '0'); } catch {}
});

// ── Lobby choices ────────────────────────────────────────────────────────────
const store = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } };

$('my-name').value = recall('bridge-name') ?? '';
$('my-name').addEventListener('change', () => store('bridge-name', $('my-name').value.trim()));
const myName = () => $('my-name').value.trim().slice(0, 24) || t('player');

for (const input of document.querySelectorAll('input[name="scoring"]')) {
  input.checked = input.value === (recall('bridge-scoring') ?? 'chicago');
  input.addEventListener('change', () => { store('bridge-scoring', input.value); explainScoring(); });
}
const scoringPick = () => document.querySelector('input[name="scoring"]:checked')?.value ?? 'chicago';
function explainScoring() {
  $('scoring-help').textContent = t(scoringPick() === 'rubber' ? 'scoring.rubberHelp' : 'scoring.chicagoHelp');
}
explainScoring();
$('learn-toggle').checked = recall('bridge-learn') === '1';
$('learn-toggle').addEventListener('change', () => store('bridge-learn', $('learn-toggle').checked ? '1' : '0'));

// A good hand for the lobby.
const C = (s, r) => s * 13 + r;
fan($('preview'), Bridge.sortHand([C(3, 12), C(3, 11), C(3, 9), C(3, 7), C(3, 3), C(2, 12), C(2, 10), C(2, 4), C(0, 11), C(0, 8), C(0, 5), C(1, 12), C(1, 2)]));

// ── Toast ────────────────────────────────────────────────────────────────────
const toastEl = $('toast');
const nativePopover = 'showPopover' in toastEl;
if (!nativePopover) toastEl.removeAttribute('popover');
let toastTimer = 0;
function toast(message) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  if (nativePopover) {
    if (toastEl.matches(':popover-open')) toastEl.hidePopover();
    toastEl.showPopover();
  } else toastEl.classList.add('show');
  toastTimer = setTimeout(() => {
    if (nativePopover) toastEl.hidePopover();
    else toastEl.classList.remove('show');
  }, 3800);
}

// ── Connection ───────────────────────────────────────────────────────────────
let table = null;        // host only: the table itself
let room = null;         // host only: the links to guests
let link = null;         // guest only: the link to the host
let host = false;
let solo = false;
let code = '';
let myId = 'host';
let S = null;            // the latest state from the table, for my seat
let mesh = null;         // camera and microphone calls to everyone else (not solo)
const sharing = new Set(); // host only: who is sharing a camera or microphone
let lastRoster = '';
let rosterQueued = false;

const PROBLEMS = ['noroom', 'full', 'network', 'browser', 'lost', 'left', 'unreachable'];

function send(message) {
  if (table && message.t === 'media') noteMedia(myId, message.on);
  else if (table) table.handle(myId, message);
  else link?.send(message);
}

function deliver(id, message) {
  if (message.t === 'state') scheduleRoster();
  if (id === myId) onMessage(message);
  else room?.send(id, message);
}

// Host only: tell everyone who is at the table and how to call them, so each
// browser can send its camera and microphone straight to the others (mesh.js).
function noteMedia(id, on) {
  if (on) sharing.add(id);
  else sharing.delete(id);
  scheduleRoster();
}

function scheduleRoster() {
  if (rosterQueued || !table || solo) return;
  rosterQueued = true;
  queueMicrotask(() => {
    rosterQueued = false;
    if (!table || !room) return;
    const list = [];
    for (const [id, p] of table.people) {
      if (!p.here || p.seat === null || table.seats[p.seat].id !== id) continue;
      const peer = id === myId ? (room.peer?.open ? room.peer.id : null) : room.peerOf(id);
      if (peer) list.push({ peer, seat: p.seat, name: p.name, media: sharing.has(id) });
    }
    const json = JSON.stringify(list);
    if (json === lastRoster) return;
    lastRoster = json;
    room.broadcast({ t: 'peers', list });
    mesh?.setRoster(list);
  });
}

function newMesh(peer) {
  mesh?.close();
  mesh = new Mesh({ peer, change: showRemote });
  if (localStream) mesh.setStream(localStream);
  return mesh;
}

function startTable(alone) {
  host = true;
  solo = alone;
  myId = 'host';
  code = alone ? '' : newCode();
  store('bridge-name', myName());
  table = new Table({ send: deliver, hostId: myId, hostName: myName(), scoring: scoringPick(), learning: $('learn-toggle').checked, code });
  warmUp();
  if (alone) {
    table.start();
    return;
  }
  setLobby('opening');
  openRoom();
}

function openRoom() {
  lastRoster = '';
  const mine = hostRoom({
    code,
    on: {
      ready: () => { if (room === mine) { render(); scheduleRoster(); } },
      join(id, hello) {
        if (room !== mine) return;
        sharing.delete(id);
        if (!table.join(id, hello?.name)) mine.kick(id, { t: 'full' });
      },
      message(id, msg) {
        if (room !== mine) return;
        if (msg.t === 'media') noteMedia(id, Boolean(msg.on));
        else table.handle(id, msg);
      },
      leave(id) { if (room === mine) { sharing.delete(id); table.leave(id); } },
      call(media) { if (room === mine) mine.mesh.incoming(media); else media.close(); },
      ended(reason) {
        if (room !== mine) return;
        room = null;
        if (reason === 'taken' && !table.started) {
          code = newCode();
          table.code = code;
          return openRoom();
        }
        if (!table.started) return toLobby(PROBLEMS.includes(reason) ? reason : 'network');
        toast(t('toast.service'));
      },
    },
  });
  room = mine;
  mine.mesh = newMesh(() => mine.peer);
}

function joinTable(text) {
  const wanted = cleanCode(text);
  if (!isFullCode(wanted)) return setLobby('idle', 'code');
  host = false;
  solo = false;
  code = wanted;
  myId = playerId();
  store('bridge-name', myName());
  history.replaceState(null, '', `#${code}`);
  setLobby('joining');
  connectGuest();
}

function connectGuest() {
  const mine = joinRoom({
    code,
    hello: { name: myName() },
    on: {
      open() { if (link === mine && localStream) mine.send({ t: 'media', on: true }); },
      message(msg) { if (link === mine) onMessage(msg); },
      call(media) { if (link === mine) mine.mesh.incoming(media); else media.close(); },
      ended(reason) {
        if (link !== mine) return;
        link = null;
        if (!S) return toLobby(PROBLEMS.includes(reason) ? reason : 'network');
        if (reason === 'left') { toast(t('problem.left')); return toLobby(); }
        $('lost-text').textContent = t('lostTable.rejoin');
        if (!$('lost').open) $('lost').showModal();
      },
    },
  });
  link = mine;
  mine.mesh = newMesh(() => mine.peer);
  warmUp();
}

function toLobby(error = '') {
  if (table) { room?.close({ t: 'bye' }); table.close(); }
  link?.close();
  table = room = link = null;
  mesh?.close();
  mesh = null;
  sharing.clear();
  stopMedia();
  S = null;
  coach = null;
  advice = null;
  host = solo = false;
  $('chat-log').replaceChildren();
  $('chat-empty').hidden = false;
  for (const id of ['lost', 'leave']) if ($(id).open) $(id).close();
  if (location.hash) history.replaceState(null, '', location.pathname);
  show('lobby');
  setLobby('idle', error);
}

const lobby = {};          // what it shows, to show it again in another language
/** `error` is the id of a text: 'full' shows `problem.full`. */
function setLobby(state, error = '') {
  Object.assign(lobby, { state, error });
  $('setup').hidden = state !== 'idle';
  $('room').hidden = state !== 'room';
  $('joining').hidden = state !== 'joining' && state !== 'opening';
  $('joining').lastElementChild.textContent = t(state === 'opening' ? 'opening' : 'joining');
  $('lobby-error').hidden = !error;
  $('lobby-error').textContent = error && t(`problem.${error}`);
}

function show(screen) {
  $('lobby').hidden = screen !== 'lobby';
  $('game').hidden = screen !== 'game';
  document.body.dataset.solo = solo ? 'yes' : 'no';
}

$('solo-btn').addEventListener('click', () => startTable(true));
$('host-btn').addEventListener('click', () => startTable(false));
$('join-form').addEventListener('submit', (event) => { event.preventDefault(); joinTable($('join-code').value); });
$('room-leave').addEventListener('click', () => toLobby());
$('deal-btn').addEventListener('click', () => send({ t: 'start' }));
for (const seatBtn of document.querySelectorAll('.mini-seat')) {
  seatBtn.addEventListener('click', () => send({ t: 'sit', seat: Number(seatBtn.dataset.seat) }));
}
$('leave-yes').addEventListener('click', () => toLobby());
$('lost-quit').addEventListener('click', () => toLobby());
$('lost-rejoin').addEventListener('click', () => { $('lost').close(); connectGuest(); });
$('lost').addEventListener('cancel', (event) => event.preventDefault());

const inviteLink = () => `${location.origin}${location.pathname}#${code}`;
if (navigator.share) {
  $('share-btn').hidden = false;
  $('share-btn').addEventListener('click', () => navigator.share({ title: 'Bridge', text: t('share.text'), url: inviteLink() }).catch(() => {}));
}
addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  if (table) room?.close({ t: 'bye' });
  link?.close();
});

// ── Messages from the table ──────────────────────────────────────────────────
function onMessage(msg) {
  switch (msg?.t) {
    case 'state': return onState(msg);
    case 'chat': return addChat(msg);
    case 'peers': if (!host) mesh?.setRoster(msg.list); return;
    case 'full': return toLobby('full');
    case 'bye': if (!host) { toast(t('problem.left')); toLobby(); } return;
  }
}

let lastTricks = 0;
let lastShowUntil = 0;
let lastTimer = 0;
let prevDealKey = '';

function onState(state) {
  const prev = S;
  S = state;
  if ($('lost').open) $('lost').close();
  const d = S.deal;
  if (d) {
    const key = `${d.number}:${d.dealer}`;
    if (key !== prevDealKey) { prevDealKey = key; lastTricks = 0; resultHidden = false; pendingCard = null; level = null; }
    if (d.tricks.length > lastTricks && !d.trick?.cards.length) {
      lastShowUntil = performance.now() + 1300;
      clearTimeout(lastTimer);
      lastTimer = setTimeout(render, 1350);
    }
    lastTricks = d.tricks.length;
  }
  if (S.tookBack) { coach = null; advice = null; toast(t('toast.takenBack')); }
  if (prev?.started === false && S.started) toast(t('toast.dealt'));
  render();
  maybeAdvise();
}

// ── Drawing ──────────────────────────────────────────────────────────────────
const board = new Board($('table'), onCard);
let level = null;              // the level picked in the bidding box
let pendingCard = null;        // tap-twice: the card picked up
let resultHidden = false;
let celebrated = '';

const me = () => S?.you ?? 2;
const isMine = (seat) => seat === me();
const short = (seat) => (isMine(seat) ? t('p2p.you') : S.seats[seat].bot ? seatName(seat) : S.seats[seat].name || seatName(seat));
const nameOf = (seat) => (!isMine(seat) && S.seats[seat].bot ? t('seat.bot', { seat: seatName(seat) }) : short(seat));

function render() {
  if (!S) return;
  if (!S.started) {
    show('lobby');
    setLobby('room');
    return renderRoom();
  }
  show('game');
  const d = S.deal;
  if (!d) return;
  const my = me();
  const myControl = d.phase === 'play' && Bridge.controller(d) === my && !S.tb;
  const playable = new Set(myControl && d.hands[d.turn] ? Bridge.legalCards(d) : []);
  if (!playable.has(pendingCard)) pendingCard = null;
  const showLast = performance.now() < lastShowUntil;
  const bubbles = [0, 1, 2, 3].map(() => '');
  if (d.phase === 'auction') {
    d.auction.forEach((call, i) => { bubbles[(d.dealer + i) % 4] = callLabel(call); });
  }
  board.show({
    deal: d, me: my, playable, showLast, bubbles, pending: pendingCard,
    names: [0, 1, 2, 3].map(short),
    turn: d.phase === 'done' ? -1 : d.turn,
    dim: true,
  });
  for (const el of document.querySelectorAll('.card.pending')) el.classList.remove('pending');
  if (pendingCard !== null) document.querySelector(`.card[data-card="${pendingCard}"]`)?.classList.add('pending');

  renderContract(d);
  renderAuction($('auction-table'), d, true);
  $('auction-box').hidden = d.phase !== 'auction';
  $('side-auction').hidden = d.phase === 'auction';
  if (d.phase !== 'auction') renderAuction($('side-auction-table'), d, false);
  renderBidBox(d);
  renderStatus(d, myControl);
  renderCoach();
  renderTakeback();
  renderScores();
  renderResult(d);
}

function renderRoom() {
  const my = me();
  $('room-invite').hidden = !code;
  $('code-text').textContent = code;
  for (const btn of document.querySelectorAll('.mini-seat')) {
    const seat = Number(btn.dataset.seat);
    const info = S.seats[seat];
    btn.classList.toggle('taken', info.taken);
    btn.classList.toggle('you', seat === my);
    btn.innerHTML = '<b></b><span></span>';
    btn.firstChild.textContent = seatName(seat);
    btn.lastChild.textContent = seat === my ? t('room.you', { name: info.name }) : info.taken ? info.name : t('room.computer');
    btn.disabled = info.taken;
    btn.setAttribute('aria-label', t(info.taken ? 'room.seat' : 'room.sitHere', { seat: seatName(seat), who: btn.lastChild.textContent }));
  }
  const people = S.seats.filter((s) => s.taken).length;
  $('room-note').textContent = people === 1 ? t('room.alone') : t('room.people', { n: people });
  $('deal-btn').hidden = !host;
  $('room-waiting').hidden = host;
  $('room-help').hidden = false;
}

const strainClass = (strain) => (strain < 4 ? `s${strain}` : '');

function callHTML(call) {
  const b = Bridge.parseBid(call);
  if (!b) return `<span class="call-${call === 'P' ? 'p' : 'x'}">${t(`inTable.${call}`)}</span>`;
  return `${b.level}<span class="${strainClass(b.strain)}">${strainName(b.strain)}</span>`;
}

function renderContract(d) {
  const box = $('contract-box');
  if (d.phase === 'auction' || !d.contract) { box.hidden = true; return; }
  box.hidden = false;
  const c = d.contract;
  const by = isMine(c.declarer) ? t('contract.byYou') : t('contract.by', { name: short(c.declarer) });
  const us = side(me());
  const tricks = t('contract.tricks', { we: d.won[us], they: d.won[1 - us] });
  box.innerHTML = `<span><b>${c.level}<span class="${strainClass(c.strain)}">${strainName(c.strain)}</span>${['', '×', '××'][c.doubled]}</b> ${escapeHTML(by)}</span><span class="tricks">${tricks}</span>`;
}

const escapeHTML = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

let selectedCall = -1;
function renderAuction(tableEl, d, center) {
  const cols = [3, 0, 1, 2];               // West, North, East, South
  const head = tableEl.tHead.rows[0];
  head.replaceChildren(...cols.map((seat) => {
    const th = document.createElement('th');
    th.textContent = isMine(seat) ? t('p2p.you') : seatName(seat);
    th.classList.toggle('vul', d.vul[side(seat)]);
    th.classList.toggle('you', isMine(seat));
    th.title = d.vul[side(seat)] ? t('auction.vulnerable', { seat: seatName(seat) }) : seatName(seat);
    return th;
  }));
  const cells = [];
  for (let k = 0; k < cols.indexOf(d.dealer); k++) cells.push(null);
  d.auction.forEach((call, i) => cells.push({ call, i }));
  if (d.phase === 'auction') cells.push({ next: true });
  const body = tableEl.tBodies[0];
  const rows = [];
  for (let r = 0; r < cells.length; r += 4) {
    const tr = document.createElement('tr');
    for (let k = 0; k < 4; k++) {
      const cell = cells[r + k];
      const td = document.createElement('td');
      if (cell?.next) td.innerHTML = '<span class="next">?</span>';
      else if (cell) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.innerHTML = callHTML(cell.call);
        btn.disabled = !S.learning;
        btn.setAttribute('aria-pressed', String(selectedCall === cell.i));
        btn.setAttribute('aria-label', t('auction.call', { seat: seatName((d.dealer + cell.i) % 4), call: callLabel(cell.call) }));
        btn.addEventListener('click', () => showMeaning(cell.i));
        td.append(btn);
      }
      tr.append(td);
    }
    rows.push(tr);
  }
  body.replaceChildren(...rows);
  if (center) tableEl.parentElement.scrollTop = tableEl.parentElement.scrollHeight;
}

function showMeaning(i) {
  const d = S.deal;
  selectedCall = i;
  const seat = (d.dealer + i) % 4;
  const text = explainCall(d.auction, d.dealer, d.vul, i);
  const call = callLabel(d.auction[i]);
  coach = { text: isMine(seat) ? t('coach.yourCall', { call, text }) : t('coach.theirCall', { name: nameOf(seat), call, text }), mood: '', undo: false };
  render();
}

function renderBidBox(d) {
  const box = $('bid-box');
  const mine = d.phase === 'auction' && d.turn === me() && !S.tb;
  box.hidden = !mine;
  if (!mine) { level = null; return; }
  const legal = new Set(Bridge.legalCalls(d));
  const minRank = Bridge.bidRank(Bridge.auctionState(d.auction, d.dealer).last) + 1;
  const minLevel = Math.floor(minRank / 5) + 1;
  if (level !== null && level < minLevel) level = null;
  $('levels').replaceChildren(...[1, 2, 3, 4, 5, 6, 7].map((n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn level';
    b.textContent = n;
    b.disabled = n < minLevel;
    b.setAttribute('aria-pressed', String(level === n));
    b.addEventListener('click', () => { level = level === n ? null : n; render(); });
    return b;
  }));
  $('strains').replaceChildren(...[0, 1, 2, 3, 4].map((s) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn strain s${s}`;
    b.textContent = strainName(s);
    const call = level ? Bridge.bid(level, s) : null;
    b.disabled = !call || !legal.has(call);
    b.setAttribute('aria-label', call ? callLabel(call) : t('bidBox.levelFirst', { suit: strainName(s) }));
    b.addEventListener('click', () => { if (call) makeCall(call); });
    return b;
  }));
  for (const b of box.querySelectorAll('.call')) b.disabled = !legal.has(b.dataset.call);
}

for (const b of document.querySelectorAll('.bid-box .call')) b.addEventListener('click', () => makeCall(b.dataset.call));

function renderStatus(d, myControl) {
  let text = '';
  const my = me();
  if (S.tb?.from === my) text = t('status.takeback');
  else if (d.phase === 'auction') {
    text = d.turn !== my ? t(S.seats[d.turn].bot ? 'status.thinking' : 'status.toCall', { name: short(d.turn) })
      : level ? t('status.level', { n: level }) : t('status.call');
  } else if (d.phase === 'play') {
    const dummy = Bridge.dummyOf(d);
    const lead = !d.trick.cards.length;
    if (myControl) {
      const fromDummy = d.turn === dummy;
      if (!lead) text = t(fromDummy ? 'status.turnDummy' : 'status.turn');
      else if (!d.tricks.length) text = t('status.openingLead');
      else text = t(fromDummy ? 'status.leadDummy' : 'status.lead');
      if (pendingCard !== null) text += ` ${t('status.tapAgain')}`;
      if (d.contract.declarer === my && !d.tricks.length && !lead && d.trick.cards.length === 1) text += ` ${t('status.dummyDown')}`;
    } else {
      const who = Bridge.controller(d);
      text = who === my ? '' : d.turn === dummy ? t('status.playsDummy', { name: short(who) }) : t('status.toPlay', { name: short(d.turn) });
    }
  } else if (d.result?.passedOut) text = t('status.passedOut');
  else text = t('status.over');
  $('status').textContent = text;
  $('undo').hidden = !S.canUndo;
  $('hint').hidden = !S.learning || !myTurn();
}

const myTurn = () => {
  const d = S?.deal;
  if (!d || S.tb) return false;
  if (d.phase === 'auction') return d.turn === me();
  if (d.phase === 'play') return Bridge.controller(d) === me();
  return false;
};

function renderTakeback() {
  const tb = S.tb;
  const ask = tb && tb.need.includes(me()) && !tb.yes.includes(me());
  $('tb-offer').hidden = !ask;
  if (ask) $('tb-text').textContent = t(S.deal.phase === 'auction' ? 'tb.call' : 'tb.card', { name: nameOf(tb.from) });
}
$('tb-yes').addEventListener('click', () => send({ t: 'tb', yes: true }));
$('tb-no').addEventListener('click', () => send({ t: 'tb', yes: false }));
$('undo').addEventListener('click', () => send({ t: 'undo' }));
$('coach-undo').addEventListener('click', () => send({ t: 'undo' }));

/** A part of the score or a note on a deal, such as 'contract' or 'over:2', in words. */
function partText(part) {
  const [what, n] = part.split(':');
  return what === 'over' ? tn('part.over', Number(n)) : t(`part.${what}`, { n });
}
function noteText(note) {
  const [what, n] = note.split(':');
  return t(`logNote.${what}`, { n });
}

function renderScores() {
  const m = S.match;
  if (!m) return;
  const us = side(me());
  const ourSide = t(us === 0 ? 'sides.0' : 'sides.1');
  const theirSide = t(us === 0 ? 'sides.1' : 'sides.0');
  $('us-label').textContent = t('score.we', { side: ourSide });
  $('them-label').textContent = t('score.they', { side: theirSide });
  $('total-us').textContent = m.totals[us];
  $('total-them').textContent = m.totals[1 - us];
  $('score-note').textContent = m.scoring === 'rubber' ? t('score.rubber') : t('score.chicago', { n: (m.dealNo % 4) + 1 });
  const rn = $('rubber-note');
  rn.hidden = m.scoring !== 'rubber';
  if (m.scoring === 'rubber') {
    const r = m.rubber;
    rn.textContent = t('score.games', { we: r.games[us], they: r.games[1 - us], below: r.below[us], theirs: r.below[1 - us] });
    if (r.rubbers) rn.textContent += ` · ${t('score.rubbers', { n: r.rubbers })}`;
  }
  const log = $('deal-log');
  log.replaceChildren(...m.log.map((line) => {
    const li = document.createElement('li');
    const mineScore = line.score[us] - line.score[1 - us];
    li.className = mineScore > 0 ? 'us' : mineScore < 0 ? 'them' : '';
    li.innerHTML = '<span></span><span></span><b></b>';
    li.children[0].textContent = line.number;
    if (!line.contract) li.children[1].textContent = t('passedOut');
    else {
      const c = line.contract;
      const diff = line.tricks - (c.level + 6);
      const seat = t(`seatLetter.${c.declarer}`);
      li.children[1].textContent = `${Bridge.contractLabel(c)} ${seat} ${diff === 0 ? '=' : diff > 0 ? `+${diff}` : `−${-diff}`}${line.notes.map((n) => ` · ${noteText(n)}`).join('')}`;
    }
    li.children[2].textContent = mineScore > 0 ? `+${mineScore}` : mineScore < 0 ? `−${-mineScore}` : '–';
    return li;
  }));
  log.scrollTop = log.scrollHeight;
}

function renderResult(d) {
  const panel = $('result');
  const over = d.phase === 'done';
  panel.hidden = !over || resultHidden;
  $('show-result').hidden = !over || !resultHidden;
  if (!over) { celebrated = ''; return; }
  const us = side(me());
  const line = S.match.log.at(-1);
  let title;
  let sub;
  const lines = [];
  if (d.result.passedOut) {
    title = t('passedOut');
    sub = t('result.passedOut');
  } else {
    const c = d.contract;
    const decl = side(c.declarer);
    const need = c.level + 6;
    const made = d.result.tricks;
    const ok = made >= need;
    const contract = Bridge.contractLabel(c);
    title = !ok ? t('result.down', { contract, n: need - made }) : made === need ? t('result.made', { contract }) : t('result.over', { contract, n: made - need });
    if (decl !== us) sub = tn('result.against', made, { name: short(c.declarer) });
    else sub = isMine(c.declarer) ? tn('result.you', made) : tn('result.partner', made);
    for (const [what, pts] of d.result.parts) lines.push([partText(what), pts > 0 ? `+${pts}` : `${pts}`]);
    const mine = line.score[us] - line.score[1 - us];
    lines.push([t('result.forUs'), mine > 0 ? `+${mine}` : mine < 0 ? `−${-mine}` : '0']);
    for (const note of line.notes) lines.push([noteText(note), '']);
    panel.dataset.mood = mine > 0 ? 'win' : 'lose';
  }
  if (S.match.scoring === 'chicago' && Bridge.roundOver(S.match) && !d.result.passedOut) {
    sub += ` ${t('result.round', { we: S.match.totals[us], they: S.match.totals[1 - us] })}`;
  }
  $('result-title').textContent = title;
  $('result-sub').textContent = sub;
  $('result-lines').replaceChildren(...lines.flatMap(([what, v]) => {
    const dt = document.createElement('dt');
    dt.textContent = what;
    const dd = document.createElement('dd');
    dd.textContent = v;
    return [dt, dd];
  }));
  const waiting = [0, 1, 2, 3].filter((s) => S.seats[s].taken && !S.ready[s] && !isMine(s));
  const names = waiting.map(short).join(', ');
  $('next').textContent = !S.ready[me()] ? t('result.next') : names ? t('result.waiting', { names }) : t('result.waitingDeal');
  $('next').disabled = Boolean(S.ready[me()]);
  $('replay').hidden = !S.learning || !(host || S.seats.filter((s) => s.taken).length === 1);

  const key = `${d.number}:${d.hands[0]?.[0]}`;
  if (celebrated === key || d.result.passedOut) return;
  celebrated = key;
  const confetti = $('confetti');
  confetti.replaceChildren();
  if (!(line.score[us] > line.score[1 - us] && line.score[us] >= 300)) return;
  const shades = [colors.backA, colors.backB, '#ffc83d', '#19c3a3', '#3db8ff', '#ffffff'];
  for (let n = 0; n < 50; n++) {
    const bit = document.createElement('i');
    bit.style.setProperty('--left', `${Math.random() * 100}%`);
    bit.style.setProperty('--delay', `${Math.random() * 0.9}s`);
    bit.style.setProperty('--spin', `${(Math.random() - 0.5) * 900}deg`);
    bit.style.background = shades[n % shades.length];
    confetti.append(bit);
  }
}
$('next').addEventListener('click', () => send({ t: 'ready' }));
$('replay').addEventListener('click', () => send({ t: 'replay' }));
$('hide-result').addEventListener('click', () => { resultHidden = true; render(); });
$('show-result').addEventListener('click', () => { resultHidden = false; render(); });

// ── My actions ───────────────────────────────────────────────────────────────
function makeCall(call) {
  const d = S?.deal;
  if (!d || d.phase !== 'auction' || d.turn !== me()) return;
  level = null;
  if (S.learning) judgeCall(call);
  send({ t: 'call', call });
}

function onCard(card) {
  const d = S?.deal;
  if (!d || d.phase !== 'play' || Bridge.controller(d) !== me() || S.tb) return;
  if (!Bridge.legalCards(d).includes(card)) return;
  if (confirmPlay && pendingCard !== card) {
    pendingCard = card;
    return render();
  }
  pendingCard = null;
  if (S.learning) judgeCard(card);
  send({ t: 'play', card });
}

// ── The coach (learning mode) ────────────────────────────────────────────────
let coach = null;       // { text, mood, undo }
let advice = null;      // { key, call | card, why, scores, pending }

const turnKey = (d) => `${d.number}:${d.auction.length}:${d.tricks.length}:${d.trick?.cards.length ?? 0}`;

/** Work out the coach's choice as soon as it's my turn, so Hint and feedback are instant. */
function maybeAdvise() {
  if (!S?.learning || !myTurn()) return;
  const d = S.deal;
  const key = turnKey(d);
  if (advice?.key === key) return;
  if (d.phase === 'auction') {
    const a = adviseCall(Bridge.remaining(d, me()), d.auction, d.dealer, d.vul);
    advice = { key, ...a };
    return;
  }
  const snapshot = structuredClone(d);
  const entry = { key, pending: null };
  entry.pending = choosePlay(snapshot).then((a) => { Object.assign(entry, a); entry.pending = null; return entry; }).catch(() => null);
  advice = entry;
}

function renderCoach() {
  const box = $('coach');
  box.hidden = !S.learning || !coach;
  if (!coach) return;
  $('coach-text').textContent = coach.text;
  box.dataset.mood = coach.mood ?? '';
  $('coach-undo').hidden = !coach.undo || !S.canUndo;
  if (!$('coach-undo').hidden) $('undo').hidden = true;
}

$('hint').addEventListener('click', async () => {
  maybeAdvise();
  const a = advice;
  if (!a) return;
  if (a.pending) {
    coach = { text: t('coach.thinking'), mood: '' };
    render();
    await a.pending;
  }
  if (advice !== a) return;
  const { why } = a;
  coach = { text: a.call ? t('coach.wouldBid', { call: callLabel(a.call), why }) : t('coach.wouldPlay', { card: Bridge.label(a.card), why }), mood: '' };
  render();
});

function judgeCall(call) {
  const d = S.deal;
  if (advice?.key !== turnKey(d)) advice = { key: turnKey(d), ...adviseCall(Bridge.remaining(d, me()), d.auction, d.dealer, d.vul) };
  const a = advice;
  if (a.call === call) {
    coach = { text: t('coach.goodCall', { call: callLabel(call), why: a.why }), mood: 'good' };
  } else {
    const meaning = explainCall([...d.auction, call], d.dealer, d.vul, d.auction.length);
    coach = {
      text: t('coach.otherCall', { call: callLabel(a.call), why: a.why, yours: callLabel(call), meaning }),
      mood: 'warn', undo: true,
    };
  }
  selectedCall = -1;
}

async function judgeCard(card) {
  const d = structuredClone(S.deal);
  let a = advice?.key === turnKey(d) ? advice : null;
  if (!a) { maybeAdvise(); a = advice; }
  if (a?.pending) {
    coach = { text: t('coach.checking'), mood: '' };
    render();
    await a.pending;
  }
  if (!a || a.card === undefined) return;
  const seat = d.turn;
  const why = explainPlay(d, seat, card);
  if (a.scores) {
    const best = Math.max(...a.scores.values());
    const mine = a.scores.get(card) ?? best;
    const lost = best - mine;
    if (lost < 0.2) coach = { text: t('coach.goodCard', { card: Bridge.label(card), why }), mood: 'good' };
    else {
      const more = Number(lost.toFixed(1));
      const tricks = num(more, { minimumFractionDigits: 1 });
      coach = {
        text: tn('coach.better', more, { card: Bridge.label(a.card), tricks, samples: a.samples, why: a.why }),
        mood: 'warn', undo: true,
      };
    }
  } else if (a.card === card || (Bridge.suitOf(a.card) === Bridge.suitOf(card) && Bridge.rankOf(a.card) < 8 && Bridge.rankOf(card) < 8 && d.tricks.length === 0 && false)) {
    coach = { text: t('coach.goodCard', { card: Bridge.label(card), why: a.why }), mood: 'good' };
  } else {
    coach = { text: t(d.tricks.length || d.trick.cards.length ? 'coach.textbookCard' : 'coach.textbookLead', { card: Bridge.label(a.card), why: a.why }), mood: 'warn', undo: true };
  }
  render();
}

// ── Chat ─────────────────────────────────────────────────────────────────────
let chatVisible = true;
new IntersectionObserver(([entry]) => { chatVisible = entry.isIntersecting; }).observe($('chat-log'));

function addChat(msg) {
  const text = msg.note ? t(`note.${msg.note}`, { name: msg.name, seat: seatName(msg.seat ?? 0) }) : String(msg.text ?? '');
  if (!text.trim()) return;
  const log = $('chat-log');
  const item = document.createElement('li');
  const mine = msg.from === myId;
  item.className = msg.note ? 'note' : mine ? 'me' : 'them';
  if (!msg.note && !mine) {
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = msg.seat !== null && msg.seat !== undefined ? t('chat.who', { name: msg.name, seat: seatName(msg.seat) }) : msg.name;
    item.append(who);
  }
  if (mine) {
    const label = document.createElement('span');
    label.className = 'visually-hidden';
    label.textContent = t('p2p.chatYou');
    item.append(label);
  }
  item.append(text);
  log.append(item);
  log.scrollTop = log.scrollHeight;
  $('chat-empty').hidden = true;
  if (!mine && !msg.note && !chatVisible) toast(t('toast.chat', { name: msg.name, text: text.length > 80 ? `${text.slice(0, 80)}…` : text }));
}

$('chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('chat-input');
  const text = input.value.trim();
  if (!text) return;
  send({ t: 'chat', text });
  input.value = '';
});

// ── Camera and microphone ────────────────────────────────────────────────────
const want = { cam: false, mic: false };
let localStream = null;
let mediaJob = Promise.resolve();

async function syncMedia() {
  const had = Boolean(localStream);
  localStream?.getTracks().forEach((track) => track.stop());
  localStream = null;
  if (want.cam || want.mic) {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        video: want.cam ? { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } : false,
        audio: want.mic,
      });
    } catch {
      want.cam = want.mic = false;
      toast(t('p2p.noCamera'));
    }
  }
  if (!mesh && localStream) {           // left the table while the browser was asking
    localStream.getTracks().forEach((track) => track.stop());
    localStream = null;
    want.cam = want.mic = false;
  }
  $('video-me').srcObject = want.cam ? localStream : null;
  $('btn-cam').setAttribute('aria-pressed', String(want.cam));
  $('btn-mic').setAttribute('aria-pressed', String(want.mic));
  mesh?.setStream(localStream);
  if (mesh && (had || localStream)) send({ t: 'media', on: Boolean(localStream) });
  layoutVideos();
}

function stopMedia() {
  want.cam = want.mic = false;
  mediaJob = mediaJob.then(syncMedia);
}

for (const kind of ['cam', 'mic']) {
  $(`btn-${kind}`).addEventListener('click', () => {
    want[kind] = !want[kind];
    mediaJob = mediaJob.then(syncMedia);   // one change at a time, in order
  });
}

// One tile for each person sharing with us, in seat order.
const tiles = new Map();                 // their peer id → tile
let remoteCount = 0;
function showRemote(list) {
  const box = $('tiles');
  const keep = new Set(list.map((r) => r.id));
  for (const [id, tile] of tiles) {
    if (keep.has(id)) continue;
    tile.querySelector('video').srcObject = null;
    tile.remove();
    tiles.delete(id);
  }
  list.forEach((r, k) => {
    let tile = tiles.get(r.id);
    if (!tile) {
      tile = document.createElement('div');
      tile.className = 'tile';
      tile.innerHTML = '<video autoplay playsinline></video><span class="tile-note"></span><span class="tile-name"></span>';
      tile.querySelector('video').addEventListener('click', (event) => event.target.play().catch(() => {}));
      tiles.set(r.id, tile);
    }
    tile.querySelector('.tile-note').textContent = t('p2p.audioOnly');
    if (box.children[k] !== tile) box.insertBefore(tile, box.children[k] ?? null);
    tile.dataset.kind = r.stream.getVideoTracks().length ? 'cam' : 'mic';
    tile.querySelector('.tile-name').textContent = `${r.name || t('player')} · ${seatName(r.seat)}`;
    const video = tile.querySelector('video');
    if (video.srcObject !== r.stream) {
      video.srcObject = r.stream;
      video.play().catch(() => toast(t('toast.tapVideo')));
    }
  });
  remoteCount = list.length;
  layoutVideos();
}

function layoutVideos() {
  const count = remoteCount + (want.cam && localStream ? 1 : 0);
  $('videos').dataset.count = String(count);
  $('videos').dataset.me = want.cam && localStream ? 'cam' : 'off';
}

// ── Dialogs ──────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let displayTransitions;
function canAnimateExit() {
  if (displayTransitions === undefined) {
    displayTransitions = false;
    if (CSS.supports?.('transition-behavior', 'allow-discrete')) {
      const probe = document.createElement('div');
      probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
      document.body.append(probe);
      void getComputedStyle(probe).display;
      probe.style.display = 'none';
      displayTransitions = getComputedStyle(probe).display === 'block';
      probe.remove();
    }
  }
  return displayTransitions && CSS.supports?.('overlay', 'auto');
}

async function closeDialog(dialog) {
  if (!canAnimateExit()) {
    dialog.setAttribute('data-closing', '');
    const running = dialog.getAnimations({ subtree: true });
    if (running.length) await Promise.race([Promise.allSettled(running.map((a) => a.finished)), sleep(2000)]);
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  dialog.close();
}

for (const dialog of document.querySelectorAll('dialog')) {
  if (dialog.id === 'lost') continue;
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); closeDialog(dialog); });
  for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', () => closeDialog(dialog));
}
$('leave').addEventListener('toggle', () => {
  $('leave-text').textContent = solo ? t('leaveTable.solo') : t(host ? 'leaveTable.host' : 'leaveTable.guest');
});

if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) closeDialog(dialog); });
  }
}

// ── Copy buttons ─────────────────────────────────────────────────────────────
const copyTimers = new WeakMap();
let lastCopyMessage = '';
async function copy(button, command) {
  const text = command === '--copy-link' ? inviteLink() : code;
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { ok = false; }
  const tip = button.nextElementSibling;
  clearTimeout(copyTimers.get(button));
  tip.textContent = '';
  let message = t(ok ? 'p2p.copied' : 'p2p.copyFailed');
  if (message === lastCopyMessage) message += ' ';
  lastCopyMessage = message;
  requestAnimationFrame(() => { tip.textContent = message; });
  copyTimers.set(button, setTimeout(() => { tip.textContent = ''; }, 2000));
}
if ('CommandEvent' in window) {
  document.addEventListener('command', (event) => {
    if (event.command.startsWith('--copy')) copy(event.source, event.command);
  }, true);
} else {
  document.addEventListener('click', (event) => {
    const button = event.target.closest('button[command]');
    if (!button) return;
    const command = button.getAttribute('command');
    if (command.startsWith('--copy')) copy(button, command);
    if (command === 'show-modal') document.getElementById(button.getAttribute('commandfor'))?.showModal();
  });
}

// ── Language ─────────────────────────────────────────────────────────────────
languagePicker($('lang'), () => {            // write again what the scripts wrote
  for (const button of $('theme-list').children) button.lastChild.textContent = t(`theme.${button.dataset.theme}`);
  explainScoring();
  setLobby(lobby.state, lobby.error);
  coach = advice = null;                     // its sentences are in the old language
  render();
  maybeAdvise();
});

// ── Boot ─────────────────────────────────────────────────────────────────────
setLobby('idle');
addEventListener('hashchange', () => {
  if (!S && !table && !link && location.hash.length > 1) joinTable(location.hash);
});
if (location.hash.length > 1) {
  $('join-code').value = cleanCode(location.hash);
  joinTable(location.hash);
}

// ── Appearance: Light (the default), Dark or System, saved in this browser. ──
{
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  for (const input of document.querySelectorAll('input[name="scheme"]')) {
    input.checked = input.value === schemeMeta.content;
    input.addEventListener('change', () => {
      schemeMeta.content = input.value;
      try { localStorage.setItem('bridge-scheme', input.value); } catch {}
    });
  }
}
