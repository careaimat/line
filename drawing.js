/* The drawing: one line, three gestures, three zooms. It reads days from the store and returns
   plain values that the page shows. Nothing here touches the network. */
(function (root) {
'use strict';
const OFF = 'M-9000 -9000', EPOCH = 864e5;
// The picture is drawn for a 772 px tall screen. Taller and shorter phones stretch it.
let V = 772, F = 1, Y0 = 330;
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
// Days are whole numbers counted from 1 January 1970, months from January of year 0
const dayNo = (y, m, d) => Math.round(Date.UTC(y, m, d) / EPOCH), utc = (n) => new Date(n * EPOCH);
const FIRST = (mi) => dayNo(Math.floor(mi / 12), mi % 12, 1), LEN = (mi) => FIRST(mi + 1) - FIRST(mi);
const todayNo = () => { const d = new Date(); return dayNo(d.getFullYear(), d.getMonth(), d.getDate()); };
const keyOf = (n) => utc(n).toISOString().slice(0, 10), noOf = (key) => Math.round(Date.parse(`${key}T00:00:00Z`) / EPOCH);
const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sum = (a) => a.reduce((x, y) => x + y, 0), pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const word = (k) => (k === 'u' ? 'pull-up' : 'push-up');
const where = (n) => { const d = utc(n); return [d.getUTCFullYear() * 12 + d.getUTCMonth(), d.getUTCDate() - 1]; };
const name = (mi) => NAMES[mi % 12];
const weekOf = (i) => Math.floor((i + 3) / 7);
const dates = (a, b) => { const [m, d] = where(a), [n, e] = where(b); return m === n ? `${d + 1} to ${e + 1} ${name(m)}` : `${d + 1} ${name(m)} to ${e + 1} ${name(n)}`; };
class Line {
  constructor(store, draw) {
    this.store = store;
    this.draw = draw;
    const today = todayNo();
    this.state = { today, sel: today, z: 0, aim: 0, live: null, fly: null, t: 1, pluck: null, dust: 0, note: '', sound: false };
  }
  setState(change) {
    Object.assign(this.state, typeof change === 'function' ? change(this.state) : change);
    this.draw();
  }
  get days() { return this.store.days(); }
  /** The screen may be any height: only the drawing stretches, never the text. */
  layout(height) {
    V = height; F = V / 772; Y0 = 330 * F;
    this.cacheFor = null;
  }
  height() { return V; }
  buzz() {} // Telegram replaces this with a real vibration
  /** Never keeps yesterday as "today": called on every touch, on waking up and once a minute. */
  wake() {
    const now = todayNo(), was = this.state.today;
    if (now === was || this.g) return;
    this.setState({ today: now, sel: this.state.sel === was ? now : this.state.sel, note: '' });
  }
  set(k, n, seed) {
    return { k, n, lat: Array.from({ length: 12 }, (_, i) => (Math.sin(seed * 1.9 + i * 0.22) - Math.sin(seed * 1.9)) * 3),
      wid: Array.from({ length: 12 }, (_, i) => 19 + Math.sin(seed * 3.1 + i * 0.3) * 1.5 - i * 0.55) };
  }

  // ---------- motion and sound ----------
  still() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
  run(slot, ms, step, done) {
    cancelAnimationFrame(this[slot]);
    if (this.still()) { step(1); if (done) done(); return; }
    const t0 = performance.now();
    const tick = (now) => {
      const u = clamp((now - t0) / ms, 0, 1);
      step(u);
      if (u < 1) this[slot] = requestAnimationFrame(tick); else if (done) done();
    };
    this[slot] = requestAnimationFrame(tick);
  }
  zoom(to) {
    clearTimeout(this.later);
    const from = this.state.z;
    this.setState({ aim: to, note: '' });
    this.run('zraf', 420 + 180 * Math.abs(to - from), (u) => {
      const e = u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2;
      this.setState({ z: u === 1 ? to : lerp(from, to, e) });
    });
  }
  beep(f, len, vol) {
    if (!this.state.sound || !this.audio) return;
    const a = this.audio, o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
    o.type = 'triangle'; o.frequency.value = f;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + len);
  }

  // ---------- numbers ----------
  best(k, before = Infinity) {
    let b = 0;
    Object.entries(this.days).forEach(([i, d]) => { if (+i < before) d.sets.forEach((s) => { if (s.k === k && s.n > b) b = s.n; }); });
    return b;
  }
  first(k) {
    const days = Object.keys(this.days).filter((i) => this.days[i].sets.some((q) => q.k === k)).slice(0, 5);
    return Math.max(0, ...days.flatMap((i) => this.days[i].sets.filter((q) => q.k === k).map((q) => q.n)));
  }
  scales() { return { u: F * 230 / (Math.max(5, this.best('u')) + 2), d: F * 330 / (Math.max(20, this.best('d')) + 4) }; }
  /** About half your best. Before the first set there is no best, so a gentle start. */
  easy(k) { const b = this.best(k); return b ? Math.max(1, Math.round(b / 2)) : k === 'u' ? 3 : 10; }
  day(i = this.state.sel) { return this.days[i] || { sets: [], sign: null }; }
  colX(j, n, k) { return (k === 'u' ? 64 : 42) + j * Math.min(40, 230 / Math.max(1, n - 1)); }
  add(set, from) {
    const old = this.best(set.k);
    this.store.addSet(keyOf(this.state.sel), set);
    const amp = (set.k === 'u' ? -1 : 1) * Math.min(30, 8 + set.n * 1.2);
    this.setState({ live: null, fly: from, t: 0, pluck: { x: from.x, a: amp }, note: set.n > old ? `New best: ${pl(set.n, word(set.k))}` : '' });
    this.buzz('medium');
    this.beep(set.k === 'u' ? 330 : 165, 0.7, 0.25);
    this.run('raf', 900, (t) => this.setState({ t }), () => this.setState({ t: 1, fly: null, pluck: null }));
  }
  /** Marks are kept as if drawn on the 772 px screen, so they look right on every device. */
  flatten(pts) {
    const n = Math.min(40, pts.length);
    return Array.from({ length: n }, (_, i) => { const p = pts[Math.round(i * (pts.length - 1) / Math.max(1, n - 1))]; return [Math.round(p[0]), Math.round(330 + (p[1] - Y0) / F)]; });
  }
  cross(pts) {
    this.store.cross(keyOf(this.state.sel), this.flatten(pts));
    this.setState({ live: null, dust: 0.001, note: 'Crossed off' });
    this.buzz('heavy');
    [262, 330, 392].forEach((f) => this.beep(f, 1.1, 0.14));
    this.run('raf', 800, (t) => this.setState({ dust: t }), () => this.setState({ dust: 0 }));
    clearTimeout(this.later);
    this.later = setTimeout(() => this.zoom(1), 1100);
  }

  // ---------- one gesture: up, down or across ----------
  measure(pts, mode, scale) {
    const a = pts[0], b = pts[pts.length - 1], dir = mode === 'u' ? -1 : 1, L = Math.max(0, (b.y - a.y) * dir);
    const lat = [], wid = [];
    let j = 0;
    for (let i = 0; i < 12; i++) {
      while (j < pts.length - 1 && (pts[j].y - a.y) * dir < L * i / 11) j++;
      const p = pts[j], q = pts[Math.max(0, j - 1)], v = Math.hypot(p.x - q.x, p.y - q.y) / Math.max(1, p.t - q.t);
      lat.push(clamp(p.x - a.x, -16, 16));
      wid.push(clamp(21 - v * 4, 11, 21));
    }
    for (let i = 1; i < 12; i++) wid[i] = lerp(wid[i - 1], wid[i], 0.45);
    return { mode, x: a.x, L, n: Math.min(99, Math.round(L / scale)), lat, wid };
  }
  at(e) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) * 390 / r.width, y: (e.clientY - r.top) * V / r.height, t: performance.now() };
  }
  down(e) {
    if (this.pid !== undefined && this.pid !== e.pointerId && (this.g || this.tap || this.scrub)) return; // a second finger
    if (this.state.z !== this.state.aim) return;
    this.wake();
    clearTimeout(this.later);
    this.pid = e.pointerId;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (x) {}
    const p = this.at(e);
    if (this.state.aim === 0) { this.g = { pts: [p], mode: null }; this.setState({ live: null }); return; }
    if (this.state.aim === 1) { this.tap = [p, p]; return; }
    this.scrub = true;
    this.pick(p);
  }
  // Year: slide along the weeks
  pick(p) {
    const v = this.span(), w = clamp(v.from + Math.floor((p.x - 24) / (342 / v.n)), v.from, weekOf(this.state.today));
    this.setState({ sel: clamp(w * 7, 0, this.state.today), note: '' });
  }
  turn(by) {
    const m = where(this.state.sel)[0] + by;
    if (m >= this.firstMonth() && m <= where(this.state.today)[0]) this.setState({ sel: Math.min(this.state.today, FIRST(m) + LEN(m) - 1) });
  }
  firstMonth() { return where(Math.min(this.state.today, ...Object.keys(this.days).map(Number)))[0]; }
  move(e) {
    if (e.pointerId !== this.pid) return;
    if (this.scrub) { this.pick(this.at(e)); return; }
    if (this.tap) { this.tap[1] = this.at(e); return; }
    const g = this.g;
    if (!g) return;
    const p = this.at(e), a = g.pts[0], dx = Math.abs(p.x - a.x), dy = Math.abs(p.y - a.y);
    g.pts.push(p);
    if (!g.mode) {
      if (Math.max(dx, dy) < 12) return;
      g.mode = dx > dy * 1.2 ? 'x' : p.y < a.y ? 'u' : 'd';
    }
    if (g.mode === 'x') { this.setState({ live: { mode: 'x', pts: g.pts.map((q) => [q.x, q.y]) } }); return; }
    const live = this.measure(g.pts, g.mode, this.scales()[g.mode]);
    if (live.n !== g.n) { if (live.n) this.buzz('rep'); if (live.n) this.beep(200 * 2 ** (live.n / 18), 0.06, 0.12); g.n = live.n; }
    this.setState({ live, note: '' });
  }
  up(e) {
    if (e.pointerId !== this.pid) return;
    this.pid = undefined;
    this.scrub = false;
    if (this.tap) {
      const [a, b] = this.tap;
      this.tap = null;
      if (Math.abs(b.x - a.x) > 50) { this.turn(b.x < a.x ? 1 : -1); return; }
      const [m] = where(this.state.sel), g = this.grid(m), c = clamp(Math.floor((a.x - 24) / (342 / 7)), 0, 6), w = Math.floor((a.y - 124) / g.H);
      const d = w * 7 + c - g.off, i = FIRST(m) + d;
      if (w >= 0 && w < g.rows && d >= 0 && d < LEN(m) && i <= this.state.today) { this.setState({ sel: i }); this.zoom(0); }
      return;
    }
    const g = this.g, live = this.state.live;
    this.g = null;
    if (!g || !g.mode || !live) { this.setState({ live: null }); return; }
    if (g.mode === 'x') {
      const xs = live.pts.map((p) => p[0]);
      if (Math.max(...xs) - Math.min(...xs) < 90) { this.setState({ live: null }); return; }
      if (!this.day().sets.length) { this.setState({ live: null, note: 'Do a set first, then cross the day' }); return; }
      this.cross(live.pts);
      return;
    }
    if (!live.n) { this.setState({ live: null }); return; }
    this.add({ k: g.mode, n: live.n, lat: live.lat, wid: live.wid }, { x: live.x, L: live.L });
  }

  // ---------- drawing ----------
  brush(x, k, L, lat, wid, put = (a, b) => [a, b]) {
    const dir = k === 'u' ? -1 : 1, l = [], r = [], f = (v) => v.toFixed(1);
    for (let i = 0; i < 12; i++) {
      const y = Y0 + dir * L * i / 11, c = x + lat[i] * Math.min(1, L / 60);
      l.push(put(c - wid[i] / 2, y)); r.unshift(put(c + wid[i] / 2, y));
    }
    const side = (p) => p.slice(1, -1).map((q, i) => `Q${f(q[0])} ${f(q[1])} ${f((q[0] + p[i + 2][0]) / 2)} ${f((q[1] + p[i + 2][1]) / 2)}`).join('') + `L${f(p[11][0])} ${f(p[11][1])}`;
    const tip = put(x + lat[11] * Math.min(1, L / 60), Y0 + dir * (L + wid[11] * 0.7));
    return `M${f(l[0][0])} ${f(l[0][1])}` + side(l) + `Q${f(tip[0])} ${f(tip[1])} ${f(r[0][0])} ${f(r[0][1])}` + side(r) + 'Z';
  }
  dry(x, k, L, lat) {
    if (L < 50) return OFF;
    const dir = k === 'u' ? -1 : 1;
    return [[-3, 0.5, 0.97], [2.5, 0.68, 1]].map(([o, a, b]) => {
      const pt = (u) => `${(x + o + lerp(lat[Math.floor(u * 11)], lat[Math.ceil(u * 11)], (u * 11) % 1)).toFixed(1)} ${(Y0 + dir * L * u).toFixed(1)}`;
      return `M${pt(a)}L${pt((a + b) / 2)}L${pt(b)}`;
    }).join('');
  }
  memo(key, make) {
    if (this.cacheFor !== this.days) { this.cacheFor = this.days; this.cache = {}; }
    return this.cache[key] || (this.cache[key] = make());
  }
  // Month: one line per week, and every day is the real drawing, only smaller
  grid(m) {
    const off = (3 + FIRST(m)) % 7, rows = Math.ceil((off + LEN(m)) / 7), H = (V - 216) / rows, k = H / (560 * F);
    return { off, rows, H, k, cell: (d) => [24 + ((off + d) % 7 + 0.5) * 342 / 7, 124 + Math.floor((off + d) / 7) * H + H * 0.5] };
  }
  page(m, sc) {
    return this.memo(`m${m}`, () => {
      const g = this.grid(m);
      let ink = '', cross = '';
      const dots = [], top = { u: this.best('u', FIRST(m)), d: this.best('d', FIRST(m)) };
      for (let d = 0; d < LEN(m); d++) {
        const v = this.days[FIRST(m) + d], [cx, cy] = g.cell(d);
        if (!v) continue;
        const put = (x, y) => [cx + (x - 112) * g.k, cy + (y - Y0) * g.k];
        ['u', 'd'].forEach((k) => {
          const a = v.sets.filter((q) => q.k === k), slots = Math.max(3, a.length);
          a.forEach((q, j) => { ink += this.brush(this.colX(j, slots, k), k, q.n * sc[k], q.lat, q.wid, put);
            if (q.n > top[k]) {
              if (top[k]) { const c = put(this.colX(j, slots, k) + q.lat[11], Y0 + (k === 'u' ? -1 : 1) * q.n * sc[k]); dots.push({ x: c[0].toFixed(1), y: c[1].toFixed(1) }); }
              top[k] = q.n;
            }
          });
        });
        if (v.sign) cross += 'M' + v.sign.map((q) => put(q[0], Y0 + (q[1] - 330) * F).map((n) => n.toFixed(1)).join(' ')).join('L');
      }
      return { ink: ink || OFF, cross: cross || OFF, dots };
    });
  }
  // Year: one line, and every week is a single stroke
  span() {
    return this.memo(`s${this.state.today}`, () => {
      const cur = weekOf(this.state.today), first = Math.min(cur, ...Object.keys(this.days).map((i) => weekOf(+i))), used = Math.min(53, cur - first + 1);
      return { from: cur - used + 1, n: Math.max(12, used), used, cur };
    });
  }
  wx(w) { const v = this.span(); return 24 + (w - v.from + 0.5) * 342 / v.n; }
  weeks() {
    return this.memo(`year${this.state.today}`, () => {
      const out = {};
      let bu = 0, bd = 0;
      const at = (w) => out[w] || (out[w] = { u: 0, d: 0, days: 0, up: 0, dn: 0 });
      Object.keys(this.days).map(Number).sort((a, b) => a - b).forEach((i) => {
        const a = at(weekOf(i));
        a.days++;
        this.days[i].sets.forEach((q) => {
          a[q.k] += q.n;
          if (q.k === 'u' && q.n > bu) { if (bu) a.up = q.n; bu = q.n; }
          if (q.k === 'd' && q.n > bd) { if (bd) a.dn = q.n; bd = q.n; }
        });
      });
      return at;
    });
  }
  renderVals() {
    const s = this.state, sc = this.scales(), z = s.z, p = Math.min(1, z), q = Math.max(0, z - 1);
    const [m, d] = where(s.sel), day = this.day(), live = s.live;
    const of = (k) => day.sets.filter((v) => v.k === k), tot = (k) => sum(of(k).map((v) => v.n));
    const drag = live && live.mode !== 'x' ? live : null;

    // The elastic line: it stretches while you pull, then rings
    let px = 195, amp = 0;
    if (drag) { px = drag.x; amp = (drag.mode === 'u' ? -1 : 1) * Math.min(30, drag.L * 0.14); }
    else if (s.pluck && s.t < 1) { px = s.pluck.x; amp = s.pluck.a * Math.cos(s.t * 34) * Math.exp(-s.t * 5); }
    px = clamp(px, 30, 360);
    const string = `M-3000 ${Y0}H-5C${px * 0.55} ${Y0} ${px * 0.75} ${Y0 + amp} ${px} ${Y0 + amp}C${lerp(px, 395, 0.25)} ${Y0 + amp} ${lerp(px, 395, 0.45)} ${Y0} 395 ${Y0}H3390`;

    // The selected day, as brush strokes
    const brushes = [];
    if (z === 0) ['u', 'd'].forEach((k) => {
      const a = of(k), slots = Math.max(3, a.length), tf = 'translate(0 0)';
      a.forEach((v, j) => {
        let x = this.colX(j, slots, k), L = v.n * sc[k];
        if (s.fly && s.t < 1 && v === day.sets[day.sets.length - 1]) {
          const u = Math.min(1, s.t * 2.2), e = 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2;
          x = lerp(s.fly.x, x, e); L = Math.max(4, lerp(s.fly.L, L, e));
        }
        brushes.push({ tf, d: this.brush(x, k, L, v.lat, v.wid), dry: this.dry(x, k, L, v.lat), ground: k === 'u' ? '#ff6a42' : '#ea4a2b', o: drag && drag.mode !== k ? 0 : 1 });
      });
    });
    if (drag && drag.L > 3) brushes.push({ tf: `translate(0 ${(Y0 + amp - Y0 * (1 - Math.abs(amp) / drag.L)).toFixed(2)}) scale(1 ${(1 - Math.abs(amp) / drag.L).toFixed(4)})`, d: this.brush(drag.x, drag.mode, drag.L, drag.lat, drag.wid), dry: this.dry(drag.x, drag.mode, drag.L, drag.lat), ground: drag.mode === 'u' ? '#ff6a42' : '#ea4a2b', o: 1 });

    const flat = Array(12).fill(0), even = Array(12).fill(15), isToday = s.sel === s.today;
    const ghosts = !isToday || day.sign || z > 0.3 ? [] : ['u', 'd'].filter((k) => (!drag || drag.mode === k)).flatMap((k) => {
      const n = of(k).length;
      return Array.from({ length: Math.max(0, 3 - n) }, (_, j) => ({ d: this.brush(this.colX(n + j, 3, k), k, this.easy(k) * sc[k], flat, even) }));
    });
    const bests = ['u', 'd'].filter((k) => this.best(k) && (!drag || drag.mode === k)).map((k) => {
      const b = this.best(k), dir = k === 'u' ? -1 : 1, over = drag && drag.mode === k && drag.n > b;
      const y = Y0 + dir * (over ? drag.L : b * sc[k]) + dir * 12;
      return { d: `M24 ${y.toFixed(1)}H366`, w: over ? 6 : 3, ty: (y + (k === 'u' ? -9 : 21)).toFixed(1), label: over ? 'New best' : `Best ${b}` };
    });

    const lastM = where(s.today)[0], g = this.grid(m), [cx, cy] = g.cell(d), fade = clamp((p - 0.45) * 1.9, 0, 1);
    let plane = { tf: 'translate(0 0)', o: 0, rows: [], nums: [], ink: OFF, cross: OFF, dots: [], bandO: 0, lineW: 1, crossW: 1, numO: 0 };
    if (z > 0 && q < 0.7) {
      // A camera: at Day it sits so close to one cell that the cell is the whole screen
      const S = (1 / g.k) ** (1 - p), ax = lerp(112, cx, p), ay = lerp(Y0, cy, p), mx = this.wx(weekOf(FIRST(m) + 14));
      const qx = lerp(1, 0.08, q), qy = lerp(1, 0.25, q);
      plane = {
        ...this.page(m, sc), o: clamp(1 - q * 1.6, 0, 1), bandO: clamp(p * 2.2, 0, 1), lineW: lerp(5 * g.k, 2.2, p).toFixed(2), crossW: (13 * g.k).toFixed(2), numO: fade,
        tf: q ? `translate(${(lerp(195, mx, q) - 195 * qx).toFixed(2)} ${(lerp(124 + (V - 216) / 2, Y0, q) - (124 + (V - 216) / 2) * qy).toFixed(2)}) scale(${qx.toFixed(4)} ${qy.toFixed(4)})`
          : `translate(${(ax - cx * S).toFixed(2)} ${(ay - cy * S).toFixed(2)}) scale(${S.toFixed(4)})`,
        rows: Array.from({ length: g.rows }, (_, w) => { const y = 124 + w * g.H + g.H * 0.5; return { y, h: g.H * 0.5, line: `M-3000 ${y}H3390` }; }),
        nums: Array.from({ length: LEN(m) }, (_, n) => {
          const [x, y] = g.cell(n), i = FIRST(m) + n, on = i === s.today, top = y - g.H * 0.5 + 13;
          return { x: x - 15, y: top + 4.5, cy: top, r: on ? 11 : 0, t: n + 1, ink: on ? '#ffffff' : '#1a0d09', o: fade * (i > s.today ? 0.65 : 1) };
        })
      };
    }
    const wk = this.weeks(), wSel = clamp(weekOf(s.sel), this.span().from, this.span().cur), win = this.span(), slot = 342 / win.n, short = win.n < 30, start12 = win.n === 12;
    let year = { o: 0, ink: OFF, wait: OFF, tips: [], stats: [] };
    if (q > 0) {
      // Early on, the first week fills about half the height, so there is room to grow
      const seen = Array.from({ length: win.n }, (_, j) => win.from + j), w1 = wk(win.from), room = short ? 1.8 : 1;
      const mu = Math.max(1, w1.u * room, ...seen.map((i) => wk(i).u)), md = Math.max(1, w1.d * room, ...seen.map((i) => wk(i).d)), grow = 1 - (1 - q) ** 2;
      const tips = [], clear = (i, k) => slot > 20 || [i - 1, i + 1].every((j) => wk(j)[k] <= wk(i)[k] * 1.04);
      let ink = '', lastU = -9, lastD = -9;
      seen.forEach((i) => {
        const w = wk(i);
        const x = this.wx(i), lat = Array.from({ length: 12 }, (_, j) => (Math.sin(i * 1.7 + j * 0.2) - Math.sin(i * 1.7)) * slot * 0.04), wid = Array.from({ length: 12 }, (_, j) => Math.min(17, slot * 0.75) * (1 - j * 0.02));
        const lu = w.u / mu * (short ? Y0 - 202 : Y0 - 165) * grow, ld = w.d / md * (short ? V - Y0 - 256 : V - Y0 - 207) * grow;
        if (w.u) ink += this.brush(x, 'u', lu, lat, wid);
        if (w.d) ink += this.brush(x, 'd', ld, lat, wid);
        if (w.up) { tips.push({ x, y: Y0 - lu - 13, ty: Y0 - lu - 23, t: clear(i, 'u') && (slot > 20 || i - lastU > 3) ? w.up : '' }); lastU = i; }
        if (w.dn) { const say = clear(i, 'd') && (slot > 20 || i - lastD > 3 || w.dn === this.best('d')); tips.push({ x, y: Y0 + ld + 13, ty: Y0 + ld + 35, t: say ? w.dn : '' }); if (say) lastD = i; }
      });
      const wait = Array.from({ length: win.n - win.used }, (_, j) => this.wx(win.from + win.used + j)), to = (k) => (this.first(k) >= this.best(k) ? `${this.best(k)}` : `${this.first(k)} to ${this.best(k)}`);
      year = { o: q, ink: ink || OFF, wait: start12 && wait.length ? wait.map((x) => `M${x.toFixed(1)} ${Y0 - 20}V${Y0 + 28}`).join('') : OFF, tips: q > 0.85 ? tips : [], stats: [
        { y: 158, big: to('u'), y2: 180, small: 'best pull-ups' },
        { y: V - 172, big: to('d'), y2: V - 150, small: 'best push-ups' }
      ].filter((_, i) => this.best(i ? 'd' : 'u')) };
    }

    const labels = [], wo = clamp((p - 0.6) * 2.5, 0, 1) * clamp(1 - q * 3, 0, 1);
    if (wo > 0) ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach((t, i) => labels.push({ x: 24 + (i + 0.5) * 342 / 7, y: 114, a: 'middle', o: wo, t }));
    const faint = (off) => (q - 0.6) * 2.5 * (off ? 0.65 : 1);
    if (q > 0.6 && start12) for (let i = 0; i < 12; i++) labels.push({ x: this.wx(win.from + i), y: V - 96, a: 'middle', o: faint(i >= win.used), t: i + 1 });
    if (q > 0.6 && !start12) for (let i = where(win.from * 7 - 3)[0]; i <= lastM; i++) { const w = weekOf(FIRST(i) + 14); if (w >= win.from && w < win.from + win.n) labels.push({ x: this.wx(w), y: V - 96, a: 'middle', o: faint(false), t: name(i)[0] }); }

    const kept = day.sign && day.sign.map((v) => [v[0], Y0 + (v[1] - 330) * F]);
    const signPts = live && live.mode === 'x' ? live.pts : kept;
    const dust = s.dust > 0 && s.dust < 1 && kept ? Array.from({ length: 26 }, (_, j) => {
      const c = kept[Math.floor(j / 26 * kept.length)], g = j * 2.4, e = 1 - (1 - s.dust) ** 2;
      return { x: c[0] + Math.cos(g) * 70 * e, y: c[1] + Math.sin(g) * 56 * e + 60 * s.dust ** 2, r: 1.5 + (j % 4), o: 1 - s.dust };
    }) : [];

    // Words
    const thisYear = Math.floor(lastM / 12), title = (i) => (Math.floor(i / 12) === thisYear ? name(i) : `${name(i)} ${Math.floor(i / 12)}`);
    const trained = Object.keys(this.days).length, view = s.aim, count = (n) => { const k = +n; return where(k)[0] === m; };
    const inMonth = Object.keys(this.days).filter(count).length;
    const facts = day.sets.length ? [tot('u') && pl(tot('u'), 'pull-up'), tot('d') && pl(tot('d'), 'push-up')].filter(Boolean).join(', ') : '';
    const inM = (k) => sum(Object.keys(this.days).filter(count).map((n) => sum(this.days[n].sets.filter((v) => v.k === k).map((v) => v.n))));
    const full = of('d').length >= 3 && of('u').length >= 3;
    const dayWord = `${WD[(3 + s.sel) % 7]} ${d + 1}`;
    const idle = s.note || (day.sign ? 'Crossed off' : full ? 'Now swipe across to cross the day' : day.sets.length ? 'Pull up, push down, swipe across when done' : 'Pull up or push down to draw a set');
    let message = '', actText = '', act = null;
    if (view === 0) {
      message = drag ? 'Let go to save' : live ? '' : idle;
      if (!live && day.sets.length) { actText = 'Undo'; act = () => { clearTimeout(this.later); if (day.sign) this.store.cross(keyOf(s.sel), null); else this.store.removeSet(day.sets[day.sets.length - 1].id); this.setState({ note: '' }); }; }
    } else if (view === 1) {
      message = inMonth ? `${pl(inM('u'), 'pull-up')}\n${pl(inM('d'), 'push-up')}` : 'No days yet';
    } else {
      const w = wk(wSel), a = wSel * 7 - 3, b = wSel * 7 + 3;
      message = `${dates(a, b)}\n${w.days ? [w.u && pl(w.u, 'pull-up'), w.d && pl(w.d, 'push-up')].filter(Boolean).join(', ') : 'rest'}`;
      actText = name(m); act = () => this.zoom(1);
    }
    const quick = (k) => () => { this.wake(); if (!live) this.add(this.set(k, this.easy(k), Date.now() % 97), { x: this.colX(of(k).length, 3, k), L: 0 }); };
    const over = drag && drag.n > this.best(drag.mode);
    return {
      alt: `${dayWord}: ${facts || 'nothing yet'}. Drag down for push-ups, up for pull-ups, across to finish the day.`,
      field: `${string}V${V + 8}H-3000Z`, fieldO: q || clamp(1 - p * 2.2, 0, 1), horizon: string, horizonO: z === 0 ? 1 : q, dayO: clamp(1 - p * 3, 0, 1),
      pickW: Math.max(11, slot * 0.92), pickX: this.wx(clamp(wSel, win.from, weekOf(s.today))) - Math.max(11, slot * 0.92) / 2, pickO: view === 2 ? 0.3 * q : 0, plane, year, ghosts, bests, brushes, labels, dust,
      sign: signPts && z === 0 ? 'M' + signPts.map((v) => `${v[0].toFixed(1)} ${v[1].toFixed(1)}`).join('L') : OFF,
      title: view === 0 ? dayWord : view === 1 ? title(m) : start12 ? 'First 12 weeks' : win.n === 53 ? 'Last 12 months' : `${win.n} weeks`,
      subtitle: view === 0 ? facts || title(m) : view === 1 ? `${pl(inMonth, 'day')} trained` : `${start12 ? `Week ${win.used}, ` : ''}${pl(trained, 'day')} trained`,
      dragging: !!drag, num: drag ? drag.n : 0, numWord: drag ? `${word(drag.mode)}${drag.n === 1 ? '' : 's'}` : '', numTop: drag && drag.mode === 'u' ? `${Y0 + 80}px` : `${Math.max(88, Y0 - 226)}px`, numColor: over ? '#ffffff' : '#1a0d09',
      stageH: `${V + 72}px`, box: `0 0 390 ${V}`, V, pickY: 190, pickH: V - 404, quickUpTop: `${Y0 - 80}px`, quickDownTop: `${Y0 + 22}px`,
      openSync: () => this.openSync(), syncText: this.store.label(),
      quick: view === 0 && z === 0 && !live, quickUp: quick('u'), quickDown: quick('d'), quickUpText: `+${this.easy('u')}`, quickDownText: `+${this.easy('d')}`,
      quickUpLabel: `Add ${pl(this.easy('u'), 'pull-up')}`, quickDownLabel: `Add ${pl(this.easy('d'), 'push-up')}`,
      inMonth: view === 1, inDay: view === 0, prevMonth: () => this.turn(-1), nextMonth: () => this.turn(1), prevO: m > this.firstMonth() ? 1 : 0.35, nextO: m < lastM ? 1 : 0.35,
      headO: 1 - Math.sin(Math.PI * (z % 1)),
      message, hasAct: !!act, act, actText,
      soundOn: s.sound, soundText: s.sound ? 'Sound on' : 'Sound off',
      toggleSound: () => {
        if (!this.audio) try { this.audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (x) {}
        this.setState({ sound: !s.sound });
      },
      zooms: ['Day', 'Month', start12 ? '12 weeks' : 'Year'].map((name, i) => ({ name, on: view === i, bg: view === i ? '#ff6a42' : 'transparent', ink: view === i ? '#1a0d09' : '#ffffff', go: () => {
        this.wake();
        if (i === 0) this.setState({ sel: this.state.today, note: '' });
        if (i === 2 && weekOf(s.sel) < win.from) this.setState({ sel: win.from * 7 });
        if (i !== view) this.zoom(i);
      } })),
      down: (e) => this.down(e), move: (e) => this.move(e), up: (e) => this.up(e), cancel: () => { this.pid = undefined; this.g = null; this.scrub = false; this.tap = null; this.setState({ live: null }); }
    };
  }
}

root.LineDrawing = { Line, todayNo, keyOf, noOf };
})(typeof window === 'undefined' ? globalThis : window);
