import test from 'node:test';
import assert from 'node:assert/strict';
import { gas, initData } from './gas-mock.mjs';

const props = { APP_PASSPHRASE: 'correct horse', TELEGRAM_BOT_TOKEN: '1:bot', ALLOWED_TELEGRAM_USER_ID: '42' };
const start = (o) => { const g = gas({ props: { ...props }, ...o }); g.setup(); return { g, token: g.post({ action: 'unlock', passphrase: 'correct horse' }).token }; };
let n = 0;
const set = (o = {}) => ({ uid: `u${++n}`, op: 'set', id: `set-${++n}`, day: '2027-01-05', kind: 'push-up', reps: 10, shape: '0 0|1 1', at: '2027-01-05T06:00:00.000Z', ...o });

test('the public address gives nothing away', () => { assert.deepEqual(Object.keys(start().g.get()).sort(), ['ok', 'service', 'version']); });

test('nothing works without signing in', () => {
  const { g } = start();
  for (const body of [{ action: 'sync' }, { action: 'ping' }, { action: 'sync', token: 'a.b' }, { action: 'sync', apiToken: 'x' }, { action: 'sync', apiToken: ' ' }, '{}', 'not json']) {
    const r = g.post(body);
    assert.equal(r.ok, false); assert.equal(r.sets, undefined);
  }
});

test('an empty API token never matches', () => { const g = gas({ props }); g.setup(); g.props.API_TOKEN = ''; assert.equal(g.post({ action: 'sync', apiToken: '' }).ok, false); });

test('passphrase: right, wrong, locked out, and open again after 15 minutes', () => {
  let t = Date.now();
  const { g } = start({ now: () => t });
  for (let i = 0; i < 10; i++) assert.equal(g.post({ action: 'unlock', passphrase: 'no' }).code, 'WRONG');
  assert.equal(g.post({ action: 'unlock', passphrase: 'correct horse' }).code, 'LOCKED');
  t += 901000;
  assert.equal(g.post({ action: 'unlock', passphrase: 'correct horse' }).ok, true);
});

test('a session ends after 90 days and cannot be edited', () => {
  let t = Date.now();
  const { g, token } = start({ now: () => t });
  assert.equal(g.post({ action: 'ping', token }).ok, true);
  const forged = `${Buffer.from(JSON.stringify({ exp: 9e9 })).toString('base64url')}.${token.split('.')[1]}`;
  assert.equal(g.post({ action: 'ping', token: forged }).ok, false);
  t += 91 * 864e5;
  assert.equal(g.post({ action: 'ping', token }).code, 'AUTH_REQUIRED');
});

test('Telegram: only the owner, only fresh, only genuine', () => {
  const { g } = start(), s = Math.floor(Date.now() / 1000);
  const ask = (d) => g.post({ action: 'telegram', initData: d });
  const good = ask(initData('1:bot', 42, s));
  assert.equal(good.ok, true);
  assert.equal(g.post({ action: 'ping', token: good.token }).ok, true);
  assert.equal(ask(initData('1:bot', 43, s)).ok, false);
  assert.equal(ask(initData('2:other', 42, s)).ok, false);
  assert.equal(ask(initData('1:bot', 42, s - 90000)).ok, false);
  assert.equal(ask(initData('1:bot', 42, s + 9000)).ok, false);
  assert.equal(ask(initData('1:bot', 43, s).replace('43', '42')).ok, false);
  assert.equal(ask('').ok, false);
});

test('sets and marks come back exactly as sent', () => {
  const { g, token } = start();
  const a = set(), b = set({ kind: 'pull-up', reps: 3 });
  const r = g.post({ action: 'sync', token, ops: [a, b, { uid: 'c', op: 'cross', day: a.day, cross: '20 366,196 298', at: a.at }] });
  assert.equal(r.ok, true); assert.equal(r.refused.length, 0);
  const back = g.post({ action: 'sync', token, since: '' });
  const { uid, op, ...plain } = a;
  assert.deepEqual(back.sets[0], plain);
  assert.equal(back.sets.length, 2);
  assert.deepEqual(back.crosses, [{ day: a.day, cross: '20 366,196 298', at: a.at }]);
});

test('sending twice changes nothing, and a removed set stays removed', () => {
  const { g, token } = start(), a = set(), send = (ops) => g.post({ action: 'sync', token, ops });
  send([a]); send([a]);
  assert.equal(g.rows('Sets').length, 1);
  send([{ uid: 'x', op: 'unset', id: a.id }]); send([a]);
  assert.equal(g.post({ action: 'sync', token }).sets.length, 0);
  assert.equal(g.rows('Sets').length, 1, 'kept in the sheet, marked as deleted');
});

test('another device only gets what is new, including removals', () => {
  let t = Date.now();
  const { g, token } = start({ now: () => t }), a = set(), b = set();
  const first = g.post({ action: 'sync', token, ops: [a] });
  t += 120000;
  g.post({ action: 'sync', token, ops: [set({ id: 'old-one' })] });
  t += 120000;
  const mid = new Date(t).toISOString();
  g.post({ action: 'sync', token, ops: [b, { uid: 'y', op: 'unset', id: a.id }] });
  const next = g.post({ action: 'sync', token, since: mid });
  assert.equal(g.post({ action: 'sync', token, since: first.now }).sets.length, 3);
  assert.deepEqual(next.sets.map((r) => [r.id, Boolean(r.deleted)]), [[a.id, true], [b.id, false]]);
});

test('an older mark never replaces a newer one', () => {
  const { g, token } = start(), day = '2027-01-05';
  g.post({ action: 'sync', token, ops: [{ uid: '1', op: 'cross', day, cross: '1 1,2 2', at: '2027-01-05T10:00:00.000Z' }] });
  g.post({ action: 'sync', token, ops: [{ uid: '2', op: 'cross', day, cross: '', at: '2027-01-05T09:00:00.000Z' }] });
  assert.equal(g.post({ action: 'sync', token }).crosses[0].cross, '1 1,2 2');
});

test('bad changes are refused one by one, good ones still land', () => {
  const { g, token } = start();
  const bad = [set({ reps: 0 }), set({ reps: 2.5 }), set({ kind: 'squat' }), set({ day: '5 Jan' }), set({ shape: 'x'.repeat(501) }), set({ id: '=1' }), { uid: 'z', op: 'drop' }];
  const r = g.post({ action: 'sync', token, ops: [...bad, set()] });
  assert.equal(r.refused.length, bad.length); assert.equal(r.sets.length, 1);
});

test('text that looks like a formula stays text', () => {
  const { g, token } = start();
  g.post({ action: 'sync', token, ops: [set({ shape: '=1+1' }), set({ shape: '+5' })] });
  assert.deepEqual(g.post({ action: 'sync', token }).sets.map((r) => r.shape), ['=1+1', '+5']);
});

test('a day retyped by hand in the sheet still reads as the same day', () => {
  const { g, token } = start();
  g.post({ action: 'sync', token, ops: [set()] });
  g.sheets.get('Sets').cells[1][1] = new Date('2027-01-05T00:00:00+05:00');
  assert.equal(g.post({ action: 'sync', token }).sets[0].day, '2027-01-05');
});

test('more than a thousand sets fit', () => {
  const { g, token } = start();
  for (let i = 0; i < 6; i++) assert.equal(g.post({ action: 'sync', token, ops: Array.from({ length: 200 }, () => set()) }).ok, true);
  assert.equal(g.post({ action: 'sync', token }).sets.length, 1200);
});

test('setup twice keeps data and secrets, adds missing columns, and stops at a wrong one', () => {
  const { g, token } = start(), secret = g.props.SESSION_SECRET;
  g.post({ action: 'sync', token, ops: [set()] });
  g.sheets.get('Sets').cells.forEach((r) => { r.length = 7; });
  g.setup();
  assert.equal(g.props.SESSION_SECRET, secret);
  assert.equal(g.sheets.get('Sets').cells[0][7], 'deleted_at');
  assert.equal(g.post({ action: 'sync', token }).sets.length, 1);
  g.sheets.get('Sets').cells[0][2] = 'mine';
  assert.throws(() => g.setup(), /Nothing was changed/);
  assert.ok(!g.logs.join().includes(secret));
});

test('a busy sheet says so instead of losing the change', () => {
  const { g, token } = start();
  g.locked = true;
  assert.deepEqual(g.post({ action: 'sync', token, ops: [set()] }), { ok: false, error: 'Busy, try again' });
});
