/**
 * Line: push-ups and pull-ups, kept in this Google Sheet.
 * Only answers requests that prove who they are. Setup steps are in SETUP.md.
 * It can open this one spreadsheet and nothing else in your Google account.
 * @OnlyCurrentDoc
 */
const VERSION = '1.0.0';
const SCHEMA_VERSION = '1';
// Add new columns at the end only: rows are read by position
const SCHEMAS = {
  Sets: ['id', 'day', 'kind', 'reps', 'shape', 'at', 'updated_at', 'deleted_at'],
  Crosses: ['day', 'cross', 'at', 'updated_at'],
  Preferences: ['key', 'value', 'updated_at'],
};
const NUMBERS = ['reps'];
const SESSION_SECONDS = 90 * 24 * 60 * 60;
const MAX_FAILURES = 10;
const MAX_OPS = 200;

/* ---------- run once by hand ---------- */

function setupLine() {
  const props = PropertiesService.getScriptProperties();
  ensureSchema_();
  ['SESSION_SECRET', 'API_TOKEN'].forEach(function (key) {
    if (!props.getProperty(key)) props.setProperty(key, Utilities.getUuid() + Utilities.getUuid());
  });
  Logger.log('Sheet ready: yes. APP_PASSPHRASE set: %s. Telegram set: %s.',
    Boolean(props.getProperty('APP_PASSPHRASE')),
    Boolean(props.getProperty('TELEGRAM_BOT_TOKEN') && props.getProperty('ALLOWED_TELEGRAM_USER_ID')));
}

function ensureSchema_() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SCHEMAS).forEach(function (name) {
    const want = SCHEMAS[name];
    const sheet = book.getSheetByName(name) || book.insertSheet(name);
    const wide = sheet.getLastColumn();
    const have = wide ? sheet.getRange(1, 1, 1, wide).getValues()[0].map(String) : [];
    have.slice(0, want.length).forEach(function (title, i) {
      if (title !== want[i]) throw new Error('Tab ' + name + ': column ' + (i + 1) + ' should be "' + want[i] + '" but is "' + title + '". Nothing was changed.');
    });
    if (have.length < want.length) {
      const extra = want.slice(have.length);
      sheet.getRange(1, have.length + 1, 1, extra.length).setValues([extra]);
      sheet.setFrozenRows(1);
    }
  });
  const prefs = readAll_('Preferences').filter(function (p) { return p.key === 'schema_version'; })[0];
  const row = { key: 'schema_version', value: SCHEMA_VERSION, updated_at: new Date().toISOString() };
  writeRows_('Preferences', [{ row: prefs ? prefs._row : 0, value: row }]);
}

/* ---------- the web app ---------- */

function doGet() {
  return json_({ ok: true, service: 'line', version: VERSION });
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.action === 'unlock') return json_(unlock_(body.passphrase));
    if (body.action === 'telegram') return json_(telegram_(body.initData));
    if (!signedIn_(body)) return json_({ ok: false, code: 'AUTH_REQUIRED', error: 'Please sign in again' });
    if (body.action === 'ping') return json_({ ok: true, version: VERSION });
    if (body.action === 'sync') return json_(sync_(body));
    return json_({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- who is asking ---------- */

function prop_(key) { return String(PropertiesService.getScriptProperties().getProperty(key) || ''); }

function safeEqual_(a, b) {
  const x = String(a || ''), y = String(b || '');
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

function signature_(text) {
  const secret = prop_('SESSION_SECRET');
  if (!secret) throw new Error('Run setupLine first');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, secret));
}

function newSession_(mode) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({ mode: mode, exp: exp }));
  return { ok: true, token: payload + '.' + signature_(payload), exp: exp };
}

function signedIn_(body) {
  const api = prop_('API_TOKEN');
  if (body.apiToken) return api.length >= 16 && safeEqual_(body.apiToken, api);
  const parts = String(body.token || '').split('.');
  if (parts.length !== 2 || !safeEqual_(signature_(parts[0]), parts[1])) return false;
  const data = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  return Number(data.exp) > Date.now() / 1000;
}

function unlock_(passphrase) {
  const cache = CacheService.getScriptCache();
  const failures = Number(cache.get('failures') || 0);
  if (failures >= MAX_FAILURES) return { ok: false, code: 'LOCKED', error: 'Too many tries. Wait 15 minutes.' };
  const right = prop_('APP_PASSPHRASE');
  if (right.length < 8) return { ok: false, code: 'NOT_SET', error: 'Set APP_PASSPHRASE (8 characters or more) in Script Properties first' };
  if (!safeEqual_(passphrase, right)) {
    cache.put('failures', String(failures + 1), 900);
    return { ok: false, code: 'WRONG', error: 'That passphrase is not right' };
  }
  cache.remove('failures');
  return newSession_('passphrase');
}

function telegram_(initData) {
  const refused = { ok: false, code: 'WRONG', error: 'Telegram sign-in was not accepted' };
  const bot = prop_('TELEGRAM_BOT_TOKEN'), allowed = prop_('ALLOWED_TELEGRAM_USER_ID');
  if (!bot || !allowed || !initData) return refused;
  const params = {};
  String(initData).split('&').forEach(function (part) {
    const at = part.indexOf('=');
    if (at > 0) params[decodeURIComponent(part.slice(0, at))] = decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' '));
  });
  const hash = params.hash;
  delete params.hash;
  const check = Object.keys(params).sort().map(function (key) { return key + '=' + params[key]; }).join('\n');
  const bytes = function (text) { return Utilities.newBlob(text).getBytes(); };
  const secret = Utilities.computeHmacSha256Signature(bytes(bot), bytes('WebAppData'));
  const hex = Utilities.computeHmacSha256Signature(bytes(check), secret).map(function (b) {
    return ('0' + (b & 255).toString(16)).slice(-2);
  }).join('');
  if (!safeEqual_(hex, hash)) return refused;
  const age = Date.now() / 1000 - Number(params.auth_date);
  if (!(age <= 86400 && age >= -300)) return refused;
  const user = JSON.parse(params.user || '{}');
  return String(user.id) === allowed ? newSession_('telegram') : refused;
}

/* ---------- the data ---------- */

/** Applies changes that may arrive twice, then returns every row changed since the last time. */
function sync_(body) {
  const ops = Array.isArray(body.ops) ? body.ops : [];
  if (ops.length > MAX_OPS) return { ok: false, error: 'Too many changes at once' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { ok: false, error: 'Busy, try again' };
  try {
    const now = new Date().toISOString();
    const sets = readAll_('Sets'), crosses = readAll_('Crosses');
    const refused = ops.length ? apply_(ops, sets, crosses, now) : [];
    // One minute of overlap: Google's machines do not share one exact clock
    const asked = Date.parse(body.since || ''), since = asked ? new Date(asked - 60000).toISOString() : '';
    const fresh = function (r) { return !since || r.updated_at >= since; };
    return {
      ok: true, now: now, refused: refused,
      sets: sets.filter(function (r) { return r.id && fresh(r) && (since || !r.deleted_at); }).map(function (r) {
        return r.deleted_at ? { id: r.id, deleted: true } : { id: r.id, day: r.day, kind: r.kind, reps: Number(r.reps), shape: r.shape, at: r.at };
      }),
      crosses: crosses.filter(function (r) { return r.day && fresh(r) && (since || r.cross); }).map(function (r) {
        return { day: r.day, cross: r.cross, at: r.at };
      }),
    };
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function apply_(ops, sets, crosses, now) {
  const refused = [], byId = {}, byDay = {};
  sets.forEach(function (r) { byId[r.id] = r; });
  crosses.forEach(function (r) { byDay[r.day] = r; });
  ops.forEach(function (op) {
    const problem = check_(op);
    if (problem) { refused.push({ uid: op && op.uid, error: problem }); return; }
    if (op.op === 'set') {
      if (byId[op.id]) return; // already here, or already removed on another device
      const row = { id: op.id, day: op.day, kind: op.kind, reps: op.reps, shape: op.shape, at: op.at, updated_at: now, deleted_at: '', _new: true };
      byId[op.id] = row;
      sets.push(row);
    } else if (op.op === 'unset') {
      const row = byId[op.id];
      if (!row || row.deleted_at) return;
      row.deleted_at = now;
      row.updated_at = now;
      row._changed = true;
    } else {
      let row = byDay[op.day];
      if (row && row.at > op.at) return; // a later mark from another device wins
      if (!row) { row = { day: op.day, _new: true }; byDay[op.day] = row; crosses.push(row); }
      row.cross = op.cross || '';
      row.at = op.at;
      row.updated_at = now;
      row._changed = true;
    }
  });
  [['Sets', sets], ['Crosses', crosses]].forEach(function (pair) {
    writeRows_(pair[0], pair[1].filter(function (r) { return r._new || r._changed; }).map(function (r) {
      return { row: r._row || 0, value: r };
    }));
  });
  return refused;
}

function check_(op) {
  if (!op || !op.uid) return 'Unreadable change';
  const day = /^\d{4}-\d\d-\d\d$/, id = /^[\w-]{4,64}$/;
  if (op.op === 'unset') return id.test(op.id) ? '' : 'Unreadable set';
  if (!day.test(op.day) || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(op.at)) return 'Unreadable date';
  if (op.op === 'cross') return typeof op.cross === 'string' && op.cross.length <= 2000 ? '' : 'Unreadable mark';
  if (op.op !== 'set') return 'Unknown change';
  if (!id.test(op.id)) return 'Unreadable set';
  if (op.kind !== 'push-up' && op.kind !== 'pull-up') return 'Unknown exercise';
  if (!(op.reps >= 1 && op.reps <= 999 && Math.floor(op.reps) === op.reps)) return 'Unreadable number of reps';
  return typeof op.shape === 'string' && op.shape.length <= 500 ? '' : 'Unreadable drawing';
}

/** Cells as text. A day that Sheets or a person turned into a real date is read in the sheet's own time zone. */
function text_(value, title, zone) {
  if (Object.prototype.toString.call(value) !== '[object Date]') return value === null || value === undefined ? '' : String(value);
  return title === 'day' ? Utilities.formatDate(value, zone, 'yyyy-MM-dd') : value.toISOString();
}

function readAll_(name) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName(name);
  if (!sheet) throw new Error('Run setupLine first');
  const titles = SCHEMAS[name], last = sheet.getLastRow();
  if (last < 2) return [];
  const zone = book.getSpreadsheetTimeZone();
  return sheet.getRange(2, 1, last - 1, titles.length).getValues().map(function (cells, i) {
    const row = { _row: i + 2 };
    titles.forEach(function (title, c) { row[title] = text_(cells[c], title, zone); });
    return row;
  });
}

/** Sheets runs text that starts with = or + as a formula, even in text cells. */
function literal_(value) {
  return typeof value === 'string' && /^[='+]/.test(value) ? "'" + value : value;
}

function writeRows_(name, items) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  const titles = SCHEMAS[name];
  const formats = titles.map(function (t) { return NUMBERS.indexOf(t) === -1 ? '@' : '0'; });
  const cells = function (v) {
    return titles.map(function (t) {
      return NUMBERS.indexOf(t) === -1 ? literal_(String(v[t] === undefined ? '' : v[t])) : Number(v[t]);
    });
  };
  const put = function (row, list) {
    const range = sheet.getRange(row, 1, list.length, titles.length);
    range.setNumberFormats(list.map(function () { return formats; }));
    range.setValues(list.map(cells));
  };
  items.filter(function (i) { return i.row; }).forEach(function (i) { put(i.row, [i.value]); });
  const fresh = items.filter(function (i) { return !i.row; }).map(function (i) { return i.value; });
  if (!fresh.length) return;
  // A new tab has 1000 rows, about a year of sets. Writing below the last one is an error.
  const start = sheet.getLastRow() + 1, short = start + fresh.length - 1 - sheet.getMaxRows();
  if (short > 0) sheet.insertRowsAfter(sheet.getMaxRows(), short + 500);
  put(start, fresh);
}
