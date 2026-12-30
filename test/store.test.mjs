import test from 'node:test';
import assert from 'node:assert/strict';
import { gas } from './gas-mock.mjs';
await import('../store.js');
const { Store } = globalThis.LineStore;
const clock = Date.now;

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
function world() {
  const g = gas({ props: { APP_PASSPHRASE: 'correct horse' }, now: () => clock.call(Date) });
  g.setup();
  const { token } = g.post({ action: 'unlock', passphrase: 'correct horse' });
  const phone = (storage = memory()) => {
    const net = { up: true, loseReply: false, calls: 0, linked: true };
    const send = async (action, payload) => {
      net.calls++;
      await null;
      if (!net.up) throw new Error('No connection');
      const reply = g.post({ action, token, ...JSON.parse(JSON.stringify(payload)) });
      if (net.loseReply) { net.loseReply = false; throw new Error('Lost'); }
      return reply;
    };
    const store = new Store({ storage, send, connected: () => net.linked, onChange() {} });
    return { store, net, storage };
  };
  return { g, phone };
}
const s = (k, n) => ({ k, n, lat: Array(12).fill(1.25), wid: Array(12).fill(12) });
const seen = (store) => Object.fromEntries(Object.entries(store.days()).map(([d, v]) => [d, v.sets.map((x) => x.k + x.n).join() + (v.sign ? ' x' : '')]));
const D = '2027-01-05', N = Date.parse(D) / 864e5;
const quit = (...p) => p.forEach((x) => clearTimeout(x.store.timer));

test('works with no sheet, then sends everything once connected', async () => {
  const { g, phone } = world(), a = phone();
  a.net.linked = false;
  a.store.addSet(D, s('d', 10)); a.store.cross(D, [[1, 2], [3, 4]]);
  assert.equal(a.net.calls, 0); assert.equal(a.store.label(), 'This device only');
  a.net.linked = true;
  await a.store.sync();
  assert.equal(a.store.label(), 'Saved');
  assert.equal(g.rows('Sets').length, 1); assert.equal(g.rows('Crosses').length, 1);
  assert.deepEqual(seen(a.store), { [N]: 'd10 x' });
});

test('four quick sets and a double tap all land once', async () => {
  const { g, phone } = world(), a = phone();
  for (const n of [1, 2, 3, 3]) a.store.addSet(D, s('d', n));
  await a.store.sync();
  assert.deepEqual(g.rows('Sets').map((r) => r[3]), [1, 2, 3, 3]);
});

test('a lost reply does not double the set', async () => {
  const { g, phone } = world(), a = phone();
  a.net.loseReply = true;
  a.store.addSet(D, s('d', 10));
  await a.store.sync();
  assert.equal(a.store.waiting, 1);
  await a.store.sync();
  assert.equal(g.rows('Sets').length, 1); assert.equal(a.store.waiting, 0);
  quit(a);
});

test('offline, closed, reopened: still there, then saved', async () => {
  const { g, phone } = world(), a = phone();
  a.net.up = false;
  a.store.addSet(D, s('u', 3)); await a.store.sync();
  assert.match(a.store.label(), /Offline, 1 waiting/);
  quit(a);
  const b = phone(a.storage);
  assert.deepEqual(seen(b.store), { [N]: 'u3' });
  await b.store.sync();
  assert.equal(g.rows('Sets').length, 1);
});

test('undo right away, before the first save has finished', async () => {
  const { g, phone } = world(), a = phone();
  a.store.addSet(D, s('d', 10));
  a.store.removeSet(a.store.days()[N].sets[0].id);
  await a.store.sync();
  assert.deepEqual(seen(a.store), {});
  assert.ok(g.rows('Sets')[0][7], 'marked as deleted in the sheet');
});

test('two devices at once agree in the end', async () => {
  const { phone } = world(), a = phone(), b = phone();
  a.store.addSet(D, s('d', 10)); b.store.addSet(D, s('u', 4));
  await Promise.all([a.store.sync(), b.store.sync()]);
  await a.store.sync(); await b.store.sync();
  assert.deepEqual(seen(a.store)[N].split(',').sort(), ['d10', 'u4']);
  assert.deepEqual(seen(a.store), seen(b.store));
  a.store.removeSet(a.store.days()[N].sets.find((x) => x.k === 'd').id);
  await a.store.sync(); await b.store.sync();
  assert.deepEqual(seen(b.store), { [N]: 'u4' });
});

test('crossing off, undoing it, and crossing again', async () => {
  const { phone } = world(), a = phone(), b = phone();
  a.store.addSet(D, s('d', 10)); a.store.cross(D, [[1, 2], [3, 4]]); await a.store.sync();
  a.store.cross(D, null); await a.store.sync(); await b.store.sync();
  assert.equal(b.store.days()[N].sign, null);
  await new Promise((r) => setTimeout(r, 3));
  b.store.cross(D, [[5, 6], [7, 8]]); await b.store.sync(); await a.store.sync();
  assert.deepEqual(a.store.days()[N].sign, [[5, 6], [7, 8]]);
});

test('a refused change is kept, shown and can be tried again', async () => {
  const { g, phone } = world(), a = phone();
  a.store.addSet(D, s('d', 10)); a.store.data.queue[0].kind = 'squat';
  a.store.write(); await a.store.sync();
  assert.equal(a.store.label(), 'Needs a look');
  assert.deepEqual(seen(a.store), { [N]: 'd10' });
  a.store.data.refused[0].kind = 'push-up'; a.store.write();
  await a.store.retryRefused();
  assert.equal(a.store.label(), 'Saved'); assert.equal(g.rows('Sets').length, 1);
});

test('two tabs on one device do not erase each other', async () => {
  const { phone } = world(), a = phone(), b = phone(a.storage);
  a.net.linked = b.net.linked = false;
  a.store.addSet(D, s('d', 10)); b.store.addSet(D, s('d', 11));
  a.store.read();
  assert.deepEqual(seen(a.store), { [N]: 'd10,d11' });
});

test('disconnecting while a save is running leaves nothing behind', async () => {
  const { phone } = world(), a = phone();
  a.store.addSet(D, s('d', 10));
  const running = a.store.sync();
  a.net.linked = false; a.store.wipe();
  await running;
  assert.deepEqual(seen(a.store), {}); assert.equal(a.storage.getItem('line.v1.data'), null);
});

test('a full phone storage is reported', () => {
  const { phone } = world(), st = memory(), a = phone(st);
  a.net.linked = false;
  st.setItem = () => { throw new Error('quota'); };
  a.store.addSet(D, s('d', 10));
  assert.equal(a.store.label(), 'Storage full');
});

test('a phone whose clock runs behind can still undo and cross', async () => {
  const { phone } = world(), a = phone(), b = phone(), real = Date.now;
  a.store.addSet(D, s('d', 10)); a.store.cross(D, [[1, 2], [3, 4]]); await a.store.sync(); await b.store.sync();
  Date.now = () => real() - 36e5;
  try { b.store.addSet(D, s('d', 11)); b.store.cross(D, null); await b.store.sync(); } finally { Date.now = real; }
  await a.store.sync();
  assert.deepEqual(seen(a.store), { [N]: 'd10,d11' });
});
