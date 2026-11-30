// Camera and microphone between the people at the table, in a mesh: unlike the
// cards and chat, which all pass through the host, every player's video goes
// straight to every other player. With four people each browser sends at most
// three streams.
//
// Each stream travels on its own one-way PeerJS call, placed by whoever is
// sending it and answered receive-only, so switching your camera off (or from
// camera to microphone) only ever touches your own calls. The host tells
// everyone who is at the table (their PeerJS id, seat, name, and whether they're
// sharing) in a roster; we only answer, and only show, people on it.

const PENDING_FOR = 15000;   // a call from someone not (yet) on the roster waits this long

export class Mesh {
  /** peer(): our PeerJS Peer (or null); change(list): what to show, [{ id, stream, seat, name }]. */
  constructor({ peer, change }) {
    this.peer = peer;
    this.change = change;
    this.roster = new Map();     // their peer id → { seat, name, media }
    this.out = new Map();        // their peer id → our call to them
    this.in = new Map();         // their peer id → { call, stream }
    this.pending = new Map();    // their peer id → a call we haven't answered yet
    this.stream = null;
    this.closed = false;
  }

  /** A call arrived on our Peer. */
  incoming(call) {
    if (this.closed) return call.close();
    if (this.roster.has(call.peer)) return this.accept(call);
    try { this.pending.get(call.peer)?.close(); } catch {}
    this.pending.set(call.peer, call);
    setTimeout(() => {
      if (this.pending.get(call.peer) !== call) return;
      this.pending.delete(call.peer);
      try { call.close(); } catch {}
    }, PENDING_FOR);
  }

  accept(call) {
    const id = call.peer;
    const old = this.in.get(id);
    this.in.set(id, { call, stream: null });
    try { old?.call.close(); } catch {}
    call.answer();               // receive only; ours goes out on its own call
    const mine = () => this.in.get(id)?.call === call;
    call.on('stream', (stream) => { if (mine()) { this.in.get(id).stream = stream; this.emit(); } });
    const drop = () => { if (mine()) { this.in.delete(id); this.emit(); } };
    call.on('close', drop);
    call.on('error', drop);
  }

  callOut(id) {
    try { this.out.get(id)?.close(); } catch {}
    this.out.delete(id);
    const peer = this.peer();
    if (!this.stream || !peer?.open || this.closed) return;
    try {
      const call = peer.call(id, this.stream);
      if (call) this.out.set(id, call);
    } catch {}
  }

  /** Share a camera/microphone stream with everyone, or null to stop. */
  setStream(stream) {
    this.stream = stream;
    for (const id of this.roster.keys()) this.callOut(id);
  }

  /** Who is at the table, from the host: [{ peer, seat, name, media }]. */
  setRoster(list) {
    if (this.closed || !Array.isArray(list)) return;
    const me = this.peer()?.id;
    const next = new Map();
    for (const p of list) {
      if (!p || typeof p.peer !== 'string' || p.peer === me) continue;
      next.set(p.peer, { seat: Number(p.seat), name: String(p.name ?? '').slice(0, 24), media: Boolean(p.media) });
    }
    for (const id of this.roster.keys()) if (!next.has(id)) this.forget(id);
    const before = this.roster;
    this.roster = next;
    for (const [id, p] of next) {
      if (!before.has(id)) {
        this.callOut(id);
        const waiting = this.pending.get(id);
        if (waiting) { this.pending.delete(id); this.accept(waiting); }
      } else if (before.get(id).media && !p.media) {
        // They stopped sharing: close their old call now rather than waiting for WebRTC to notice.
        const had = this.in.get(id);
        this.in.delete(id);
        try { had?.call.close(); } catch {}
      }
    }
    this.emit();
  }

  forget(id) {
    for (const map of [this.out, this.pending]) { try { map.get(id)?.close(); } catch {} map.delete(id); }
    try { this.in.get(id)?.call.close(); } catch {}
    this.in.delete(id);
  }

  emit() {
    if (this.closed) return;
    const list = [];
    for (const [id, p] of this.roster) {
      const stream = this.in.get(id)?.stream;
      if (p.media && stream) list.push({ id, stream, seat: p.seat, name: p.name });
    }
    list.sort((a, b) => a.seat - b.seat);
    this.change(list);
  }

  close() {
    if (this.closed) return;
    for (const id of new Set([...this.roster.keys(), ...this.pending.keys(), ...this.in.keys(), ...this.out.keys()])) this.forget(id);
    this.closed = true;
    this.change([]);
  }
}
