/* Every set and every crossed-off day, kept on this device first.
   Changes wait in a queue until the Google Sheet confirms them, so nothing is lost offline. */
(function (root) {
  'use strict';
  const KEY = 'line.v1.data';
  const RETRY_MS = [2000, 5000, 15000, 30000, 60000];
  const BATCH = 100;
  const EPOCH = 864e5;
  const noOf = (key) => Math.round(Date.parse(`${key}T00:00:00Z`) / EPOCH);
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => n.toString(16).padStart(2, '0')).join('');

  const packShape = (s) => [s.lat, s.wid].map((a) => a.map((n) => Math.round(n * 10) / 10).join(' ')).join('|');
  function readShape(text) {
    const [lat, wid] = String(text || '').split('|').map((p) => p.split(' ').map(Number));
    const good = (a) => Array.isArray(a) && a.length === 12 && a.every(Number.isFinite);
    return { lat: good(lat) ? lat : Array(12).fill(0), wid: good(wid) ? wid : Array(12).fill(15) };
  }
  const packCross = (pts) => (pts ? pts.map((p) => `${p[0]} ${p[1]}`).join(',') : '');
  function readCross(text) {
    const pts = String(text || '').split(',').map((p) => p.trim().split(/\s+/).map(Number));
    return pts.length > 1 && pts.every((p) => p.length === 2 && p.every(Number.isFinite)) ? pts : null;
  }

  function applyOp(data, op) {
    if (op.op === 'set') data.sets[op.id] = { id: op.id, day: op.day, kind: op.kind, reps: op.reps, shape: op.shape, at: op.at };
    else if (op.op === 'unset') delete data.sets[op.id];
    else if (op.cross) data.crosses[op.day] = { cross: op.cross, at: op.at };
    else delete data.crosses[op.day];
  }

  class Store {
    /** send(action, payload) resolves with the reply, or rejects when the network fails. */
    constructor({ storage, send, connected, onChange }) {
      Object.assign(this, { storage, send, connected, onChange, status: 'ok', error: '', fails: 0, epoch: 0, fullNext: true });
      this.read();
    }

    blank() { return { sets: {}, crosses: {}, queue: [], refused: [], since: '' }; }

    read() {
      let saved = null;
      try { saved = JSON.parse(this.storage.getItem(KEY) || 'null'); } catch { /* unreadable: the sheet has it */ }
      if (saved || !this.data) this.data = { ...this.blank(), ...saved };
      this.view = null;
    }

    write() {
      this.view = null;
      try {
        this.storage.setItem(KEY, JSON.stringify(this.data));
        this.full = false;
      } catch { this.full = true; }
      this.onChange();
    }

    /** What the drawing reads: day number -> { sets, sign }. The same object until something changes. */
    days() {
      if (this.view) return this.view;
      const out = {};
      Object.values(this.data.sets).sort((a, b) => String(a.at).localeCompare(String(b.at)) || a.id.localeCompare(b.id)).forEach((s) => {
        const n = noOf(s.day), reps = Math.round(Number(s.reps));
        if (!Number.isFinite(n) || !(reps > 0)) return;
        (out[n] = out[n] || { sets: [], sign: null }).sets.push({ id: s.id, k: s.kind === 'pull-up' ? 'u' : 'd', n: Math.min(99, reps), ...readShape(s.shape) });
      });
      Object.entries(this.data.crosses).forEach(([day, c]) => { const v = out[noOf(day)]; if (v) v.sign = readCross(c.cross); });
      return (this.view = out);
    }

    change(op) {
      this.read(); // another tab may have written since
      op.uid = newId();
      // Always later than everything known, so order survives quick taps and clocks that disagree
      const { sets, crosses } = this.data;
      const latest = [...Object.values(sets), ...Object.values(crosses)].reduce((max, r) => Math.max(max, Date.parse(r.at) || 0), 0);
      op.at = new Date(Math.max(Date.now(), latest + 1)).toISOString();
      applyOp(this.data, op);
      this.data.queue.push(op);
      this.write();
      this.sync();
    }
    addSet(day, set) { this.change({ op: 'set', id: newId(), day, kind: set.k === 'u' ? 'pull-up' : 'push-up', reps: set.n, shape: packShape(set) }); }
    removeSet(id) { this.change({ op: 'unset', id }); }
    cross(day, pts) { this.change({ op: 'cross', day, cross: packCross(pts) }); }

    get waiting() { return this.data.queue.length; }
    label() {
      if (this.full) return 'Storage full';
      if (!this.connected()) return 'This device only';
      if (this.status === 'denied') return 'Sign in again';
      if (this.data.refused.length) return 'Needs a look';
      if (this.status === 'offline') return this.waiting ? `Offline, ${this.waiting} waiting` : 'Offline';
      return this.waiting || this.status === 'saving' ? 'Saving' : 'Saved';
    }
    setStatus(status, error = '') {
      if (status === this.status && error === this.error) return;
      this.status = status;
      this.error = error;
      this.onChange();
    }

    /** Sends what waits and fetches what is new. Only one runs at a time; callers share it. */
    sync() {
      if (!this.connected()) return Promise.resolve(false);
      this.again = true;
      if (!this.busy) this.busy = this.loop().finally(() => { this.busy = null; });
      return this.busy;
    }
    async loop() {
      clearTimeout(this.timer);
      while (this.again) {
        this.again = false;
        const epoch = this.epoch;
        this.read();
        const ops = this.data.queue.slice(0, BATCH), full = this.fullNext;
        if (ops.length) this.setStatus('saving');
        let reply;
        try {
          reply = await this.send('sync', { ops, since: full ? '' : this.data.since });
        } catch (err) { reply = { ok: false, error: err.message || 'No connection' }; }
        if (epoch !== this.epoch) return false; // disconnected meanwhile
        if (!reply.ok) {
          if (reply.code === 'AUTH_REQUIRED') { this.setStatus('denied', reply.error); return false; }
          this.setStatus('offline', reply.error);
          this.timer = setTimeout(() => this.sync(), RETRY_MS[Math.min(this.fails++, RETRY_MS.length - 1)]);
          return false;
        }
        this.fails = 0;
        this.fullNext = false;
        this.settle(ops, reply, full);
        if (this.data.queue.length) this.again = true;
      }
      this.setStatus('ok');
      return true;
    }

    settle(sent, reply, full) {
      this.read();
      const refused = new Map((reply.refused || []).map((r) => [r.uid, r.error]));
      const done = new Set(sent.map((o) => o.uid));
      const data = this.data;
      sent.forEach((o) => { if (refused.has(o.uid)) data.refused.push({ ...o, error: refused.get(o.uid) }); });
      data.queue = data.queue.filter((o) => !done.has(o.uid));
      if (full) { data.sets = {}; data.crosses = {}; }
      (reply.sets || []).forEach((r) => {
        if (r.deleted) delete data.sets[r.id];
        else data.sets[r.id] = { id: r.id, day: r.day, kind: r.kind, reps: r.reps, shape: r.shape, at: r.at };
      });
      (reply.crosses || []).forEach((r) => {
        if (r.cross) data.crosses[r.day] = { cross: r.cross, at: r.at };
        else delete data.crosses[r.day];
      });
      // Anything the sheet turned down stays on this device, and so does anything drawn meanwhile
      data.refused.forEach((o) => applyOp(data, o));
      data.queue.forEach((o) => applyOp(data, o));
      data.since = reply.now;
      this.write();
    }

    retryRefused() {
      this.read();
      this.data.queue.push(...this.data.refused.map(({ error, ...op }) => op));
      this.data.refused = [];
      this.write();
      return this.sync();
    }

    export() {
      const { sets, crosses } = this.data;
      return { app: 'line', version: 1, exportedAt: new Date().toISOString(), sets: Object.values(sets), crosses: Object.entries(crosses).map(([day, c]) => ({ day, ...c })) };
    }

    wipe() {
      this.epoch++;
      clearTimeout(this.timer);
      try { this.storage.removeItem(KEY); } catch { /* nothing to remove */ }
      this.data = this.blank();
      Object.assign(this, { status: 'ok', error: '', fails: 0, fullNext: true, again: false, view: null });
      this.onChange();
    }
  }

  root.LineStore = { Store, KEY };
})(typeof window === 'undefined' ? globalThis : window);
