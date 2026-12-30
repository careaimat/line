import test from 'node:test';
import assert from 'node:assert/strict';
import { gas } from './gas-mock.mjs';
import { call, restore } from '../cloud/line-cloud.mjs';
await import('../store.js');

const sheet = () => { const g = gas({ props: { APP_PASSPHRASE: 'correct horse' } }); g.setup(); const conf = { apiUrl: 'x', apiToken: g.props.API_TOKEN }; return { g, conf, get: async (_, o) => ({ json: async () => g.post(o.body) }) }; };

test('a downloaded copy restores into an empty sheet exactly', async () => {
  const one = sheet(), two = sheet(), m = new Map();
  const store = new globalThis.LineStore.Store({ storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem() {} }, connected: () => true, onChange() {}, send: async (action, p) => one.g.post({ action, apiToken: one.conf.apiToken, ...p }) });
  for (let i = 1; i <= 130; i++) store.addSet(`2027-01-${String(i % 28 + 1).padStart(2, '0')}`, { k: i % 3 ? 'd' : 'u', n: i % 20 + 1, lat: Array(12).fill(i / 10), wid: Array(12).fill(12) });
  store.cross('2027-01-02', [[1, 2], [3, 4]]);
  await store.sync();
  const copy = JSON.parse(JSON.stringify(store.export()));
  assert.deepEqual(await restore(two.conf, copy, false, two.get), { sent: 131, refused: 0, missing: 0 });
  const sort = (r) => r.sets.sort((a, b) => a.id.localeCompare(b.id));
  const a = await call(one.conf, { action: 'sync' }, one.get), b = await call(two.conf, { action: 'sync' }, two.get);
  assert.deepEqual(sort(b), sort(a)); assert.deepEqual(b.crosses, a.crosses);
  await assert.rejects(restore(two.conf, copy, false, two.get), /already has 130/);
  await restore(two.conf, copy, true, two.get);
  assert.equal((await call(two.conf, { action: 'sync' }, two.get)).sets.length, 130, 'twice changes nothing');
});
