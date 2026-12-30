// A stand-in for Google Sheets and Apps Script, strict where the real one is strict.
import vm from 'node:vm';
import fs from 'node:fs';
import crypto from 'node:crypto';

const buf = (v) => (Array.isArray(v) ? Buffer.from(v.map((b) => b & 255)) : Buffer.from(String(v), 'utf8'));
const signed = (b) => [...b].map((n) => (n > 127 ? n - 256 : n));

class Sheet {
  constructor(name, zone) { Object.assign(this, { name, zone, rows: 1000, cells: [], formats: [] }); }
  getLastRow() { let n = 0; this.cells.forEach((r, i) => { if ((r || []).some((c) => c !== '' && c !== undefined)) n = i + 1; }); return n; }
  getLastColumn() { return Math.max(0, ...this.cells.map((r) => { let n = 0; (r || []).forEach((c, i) => { if (c !== '' && c !== undefined) n = i + 1; }); return n; })); }
  getMaxRows() { return this.rows; }
  insertRowsAfter(_, n) { this.rows += n; }
  setFrozenRows() {}
  getRange(row, col, h = 1, w = 1) {
    if (row < 1 || col < 1 || h < 1 || w < 1 || row + h - 1 > this.rows) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    const each = (fn) => Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => fn(row - 1 + r, col - 1 + c, r, c)));
    return {
      getValues: () => each((r, c) => this.cells[r]?.[c] ?? ''),
      setNumberFormats: (f) => { each((r, c, i, j) => { (this.formats[r] ||= [])[c] = f[i][j]; }); },
      setValues: (v) => {
        if (v.length !== h || v.some((l) => l.length !== w)) throw new Error('The number of rows or columns does not match');
        each((r, c, i, j) => { (this.cells[r] ||= [])[c] = this.store(v[i][j], this.formats[r]?.[c]); });
      },
    };
  }
  store(v, format) {
    if (typeof v !== 'string') return v;
    if (v[0] === "'") return v.slice(1);
    if (/^[=+]/.test(v)) return '#ERROR!'; // runs as a formula, even in a text cell
    if (format === '@') return v;
    if (/^\d{4}-\d\d-\d\d$/.test(v)) return new Date(`${v}T00:00:00+05:00`); // plain cells turn days into dates
    return v !== '' && !Number.isNaN(Number(v)) ? Number(v) : v;
  }
}

export function gas({ props = {}, now = () => Date.now() } = {}) {
  const sheets = new Map(), cache = new Map(), stored = { ...props }, zone = 'Asia/Qyzylorda';
  const world = { sheets, props: stored, locked: false, logs: [], formulas: 0 };
  const book = {
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => { sheets.set(n, new Sheet(n, zone)); return sheets.get(n); },
    getSpreadsheetTimeZone: () => zone,
  };
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } }
  const context = vm.createContext({
    Date: FakeDate, JSON, Math, Object, String, Number, Array, Boolean, Error, decodeURIComponent, RegExp,
    Logger: { log: (...a) => world.logs.push(a.join(' ')) },
    SpreadsheetApp: { getActiveSpreadsheet: () => book, flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => stored[k] ?? null, setProperty: (k, v) => { stored[k] = String(v); } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => { const e = cache.get(k); return e && e.until > now() ? e.v : null; }, put: (k, v, s) => cache.set(k, { v, until: now() + s * 1000 }), remove: (k) => cache.delete(k) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => (world.locked ? false : (world.locked = true)), releaseLock: () => { world.locked = false; } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', buf(k)).update(buf(v)).digest()),
      base64EncodeWebSafe: (v) => buf(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64DecodeWebSafe: (t) => signed(Buffer.from(t.replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: (v) => ({ getBytes: () => signed(buf(v)), getDataAsString: () => buf(v).toString('utf8') }),
      formatDate: (d, z) => new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d),
    },
  });
  vm.runInContext(fs.readFileSync(new URL('../backend/Code.gs', import.meta.url), 'utf8'), context);
  world.setup = () => vm.runInContext('setupLine()', context);
  world.get = () => JSON.parse(vm.runInContext('doGet()', context).text);
  world.post = (body) => { context.__e = { postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }; return JSON.parse(vm.runInContext('doPost(__e)', context).text); };
  world.rows = (n) => sheets.get(n).cells.slice(1).filter(Boolean);
  return world;
}

export function initData(token, id, at, extra = {}) {
  const p = { auth_date: String(at), query_id: 'AAE+x/y', user: JSON.stringify({ id, first_name: 'Тест & Co' }), ...extra };
  const check = Object.keys(p).sort().map((k) => `${k}=${p[k]}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  return new URLSearchParams({ ...p, hash: crypto.createHmac('sha256', secret).update(check).digest('hex') }).toString();
}
