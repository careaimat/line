import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.matchMedia = () => ({ matches: true });
globalThis.cancelAnimationFrame = () => {};
await import('../store.js');
await import('../drawing.js');
const { Line, noOf, keyOf } = globalThis.LineDrawing;

const el = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 772 }), setPointerCapture() {} };
const ev = (x, y, id = 1) => ({ currentTarget: el, clientX: x, clientY: y, pointerId: id });
const RealDate = Date;
function at(iso) { const t = new RealDate(iso).getTime(); globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(t); } static now() { return t; } }; }
test.afterEach(() => { globalThis.Date = RealDate; });
function app(storage) {
  const m = new Map(), store = new globalThis.LineStore.Store({ storage: storage || { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }, send: null, connected: () => false, onChange() {} });
  const line = new Line(store, () => {});
  line.layout(772);
  const v = () => { const r = line.renderVals(); assert.ok(!/NaN|undefined|Infinity/.test(JSON.stringify(r)), 'no broken numbers'); return r; };
  const drag = (x, y, x2, y2) => { v().down(ev(x, y)); for (let i = 1; i <= 20; i++) v().move(ev(x + (x2 - x) * i / 20, y + (y2 - y) * i / 20)); const live = v(); v().up(ev(x2, y2)); clearTimeout(line.later); return live; };
  return { line, store, v, drag };
}

test('first opening: no sets, no best, nothing broken at any zoom or height', () => {
  const { line, v } = app();
  for (const h of [430, 528, 618, 772, 928]) { line.layout(h); for (const z of [0, 0.01, 0.5, 0.99, 1, 1.3, 1.99, 2]) { line.state.z = z; line.state.aim = Math.round(z); v(); } }
  line.state.z = line.state.aim = 0;
  assert.equal(v().bests.length, 0); assert.equal(v().quickDownText, '+10'); assert.equal(v().hasAct, false);
  v().zooms[2].go(); assert.equal(v().title, 'First 12 weeks'); assert.equal(v().subtitle, 'Week 1, 0 days trained');
});

test('down, up, across, undo', () => {
  const { v, drag } = app();
  assert.equal(drag(180, 330, 182, 330 + 13.75 * 12).num, 12);
  drag(180, 330, 180, 330 - 230 / 7 * 4);
  assert.equal(v().subtitle, '4 pull-ups, 12 push-ups');
  drag(40, 380, 280, 300);
  assert.equal(v().message, 'Crossed off');
  v().act(); assert.notEqual(v().message, 'Crossed off');
  v().act(); v().act();
  assert.equal(v().hasAct, false);
});

test('a second finger does not disturb a stroke', () => {
  const { v } = app();
  v().down(ev(180, 330)); v().move(ev(180, 400)); v().down(ev(40, 40, 2)); v().move(ev(300, 40, 2)); v().up(ev(300, 40, 2)); v().move(ev(180, 330 + 137.5)); v().up(ev(180, 467));
  assert.equal(v().subtitle, '10 push-ups');
});

test('02:00 and 23:59 belong to the local day, and midnight moves on with the page open', () => {
  for (const t of ['2027-01-05T02:00:00', '2027-01-05T23:59:00']) { at(t); const { store, v } = app(); v().quickDown(); assert.deepEqual(Object.keys(store.days()).map((n) => keyOf(+n)), ['2027-01-05']); }
  at('2027-01-05T23:59:30');
  const { store, v, line } = app();
  v().quickDown(); at('2027-01-06T00:00:30'); line.wake();
  assert.equal(v().title, 'Wednesday 6'); assert.equal(v().subtitle, 'January');
  v().quickDown();
  assert.deepEqual(Object.keys(store.days()).map((n) => keyOf(+n)), ['2027-01-05', '2027-01-06']);
});

test('a stroke that crosses midnight is kept, on the day it began', () => {
  at('2027-01-05T23:59:59');
  const { store, v, line } = app();
  v().down(ev(180, 330)); v().move(ev(180, 400)); at('2027-01-06T00:00:01'); line.wake(); v().move(ev(180, 467)); v().up(ev(180, 467));
  assert.deepEqual(Object.keys(store.days()).map((n) => keyOf(+n)), ['2027-01-05']);
});

test('weekdays are right across years, and the leap day exists', () => {
  at('2028-02-29T12:00:00');
  const { v } = app();
  assert.equal(v().title, 'Tuesday 29');
  v().quickDown(); v().zooms[1].go();
  assert.equal(v().plane.nums.length, 29); assert.equal(v().title, 'February');
});

test('starting on 30 December runs into the new year without a break', () => {
  at('2026-12-30T12:00:00');
  const { store, v, line } = app();
  let day = noOf('2026-12-30');
  for (let i = 0; i < 420; i++, day++) {
    at(`${keyOf(day)}T12:00:00`); line.wake();
    if (i % 3) continue;
    v().quickDown(); line.state.z = line.state.aim = 2;
    const r = v(), weeks = Math.floor((i + 2) / 7) + 1;
    assert.equal(r.title, weeks <= 12 ? 'First 12 weeks' : weeks >= 53 ? 'Last 12 months' : `${weeks} weeks`);
    line.state.z = line.state.aim = 0;
  }
  v().zooms[1].go();
  for (let i = 0; i < 20; i++) v().prevMonth();
  assert.equal(v().title, 'December 2026');
  assert.equal(v().prevO, 0.35);
  assert.equal(Object.keys(store.days()).length, 140);
});

test('a mark drawn on a short phone lands in the same place on a tall one', () => {
  const { line, v, store } = app();
  v().quickDown(); line.layout(600);
  const y0 = 330 * 600 / 772;
  line.cross([[40, y0], [200, y0]]); clearTimeout(line.later);
  assert.deepEqual(Object.values(store.days())[0].sign.map((p) => p[1]), [330, 330]);
});
