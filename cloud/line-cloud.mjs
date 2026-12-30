#!/usr/bin/env node
// Talks to your Line sheet from the command line. Reads data/cloud.json: { "apiUrl": "...", "apiToken": "..." }
import fs from 'node:fs';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export async function call(conf, body, get = fetch) {
  const res = await get(conf.apiUrl, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, apiToken: conf.apiToken }) });
  const reply = await res.json();
  if (!reply.ok) throw new Error(reply.error || 'The sheet did not accept that');
  return reply;
}

export async function restore(conf, copy, force, get = fetch) {
  if (copy.app !== 'line' || !Array.isArray(copy.sets)) throw new Error('That file is not a copy made by Line');
  const now = await call(conf, { action: 'sync' }, get);
  if ((now.sets.length || now.crosses.length) && !force) throw new Error(`The sheet already has ${now.sets.length} sets. Add --force to add the copy to them.`);
  const uid = () => crypto.randomUUID();
  const ops = [...copy.sets.map((s) => ({ ...s, op: 'set', uid: uid() })), ...copy.crosses.map((c) => ({ ...c, op: 'cross', uid: uid() }))];
  const refused = [];
  for (let i = 0; i < ops.length; i += 100) refused.push(...(await call(conf, { action: 'sync', ops: ops.slice(i, i + 100) }, get)).refused);
  const after = await call(conf, { action: 'sync' }, get), have = new Set(after.sets.map((s) => s.id));
  return { sent: ops.length, refused: refused.length, missing: copy.sets.filter((s) => !have.has(s.id)).length };
}

async function main([command, ...rest]) {
  if (!['ping', 'list', 'restore'].includes(command)) { console.log('ping | list [--json] | restore <copy.json> [--force]'); return; }
  const conf = JSON.parse(fs.readFileSync(new URL('../data/cloud.json', import.meta.url), 'utf8'));
  if (command === 'ping') console.log(await call(conf, { action: 'ping' }));
  if (command === 'restore') console.log(await restore(conf, JSON.parse(fs.readFileSync(rest[0], 'utf8')), rest.includes('--force')));
  if (command === 'list') {
    const { sets, crosses } = await call(conf, { action: 'sync' });
    if (rest.includes('--json')) { console.log(JSON.stringify({ sets, crosses })); return; }
    const days = {};
    sets.sort((a, b) => a.at.localeCompare(b.at)).forEach((s) => { ((days[s.day] ||= {})[s.kind] ||= []).push(s.reps); });
    const done = new Set(crosses.map((c) => c.day));
    Object.keys(days).sort().forEach((d) => console.log(`${d} ${done.has(d) ? 'x' : ' '} ${Object.entries(days[d]).map(([k, n]) => `${k}s ${n.join('+')}`).join(', ')}`));
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exitCode = 1; });
