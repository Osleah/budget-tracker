// Stand-ins for Google's services so the real Code.gs can run in a browser.
const Fake = { emails: [], pushes: [], pushStatus: 200, gmailCalls: 0, props: {}, triggers: [] };

const Utilities = {
  getUuid: () => crypto.randomUUID(),
  formatDate: (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d),
  base64DecodeWebSafe: s => [...atob(s.replace(/-/g, '+').replace(/_/g, '/'))].map(c => c.charCodeAt(0)),
  newBlob: bytes => ({ getDataAsString: () => new TextDecoder().decode(new Uint8Array(bytes)) }),
};
const PropertiesService = { getScriptProperties: () => ({
  getProperty: k => Fake.props[k] ?? null, setProperty: (k, v) => { Fake.props[k] = String(v); },
}) };
Fake.clock = 0;
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + Fake.clock;
const LockService = { getUserLock: () => ({ tryLock: () => !Fake.importing && (Fake.importing = true), releaseLock: () => { Fake.importing = false; } }), getScriptLock: () => ({ tryLock: () => !Fake.locked && (Fake.locked = true), releaseLock: () => { Fake.locked = false; } }) };

class FakeSheet {
  constructor(name) { this.name = name; this.rows = []; }
  getMaxRows() { return 1000; }
  getLastRow() { return this.rows.length; }
  setFrozenRows() {}
  deleteRow(n) { this.rows.splice(n - 1, 1); }
  getDataRange() { return { getValues: () => this.rows.map(r => [...r]) }; }
  getRange(r, c, nr) {
    const range = {
      setNumberFormat: () => range,
      setValues: v => { if (v.length !== nr) throw Error('size'); v.forEach((x, i) => this.rows[r - 1 + i] = [...x]); return range; },
    };
    return range;
  }
}
const fakeBook = {
  sheets: [new FakeSheet('Sheet1')],
  getId: () => 'book', getSpreadsheetTimeZone: () => 'UTC',
  getSheets() { return this.sheets; },
  getSheetByName(n) { return this.sheets.find(s => s.name === n); },
  insertSheet(n) { const s = new FakeSheet(n); this.sheets.push(s); return s; },
  deleteSheet(s) { this.sheets.splice(this.sheets.indexOf(s), 1); },
};
const SpreadsheetApp = { create: () => fakeBook, openById: () => fakeBook };
const UrlFetchApp = { fetch: (url, o) => {
  if (Fake.pushStatus === 200) Fake.pushes.push(JSON.parse(o.payload));
  return { getResponseCode: () => Fake.pushStatus };
} };
const ScriptApp = {
  getProjectTriggers: () => [...Fake.triggers],
  deleteTrigger: t => { Fake.triggers.splice(Fake.triggers.indexOf(t), 1); },
  newTrigger: f => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => Fake.triggers.push({ getHandlerFunction: () => f }) }) }) }),
};

const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_');
function fakeEmail(id, subject, body, more = {}) {
  const data = more.bytes ? [...new TextEncoder().encode(body)] : b64(body);
  Fake.emails.unshift({ id, internalDate: String(more.time ?? Date.now()), payload: {
    mimeType: 'multipart/alternative', headers: [{ name: 'Subject', value: subject }, { name: 'From', value: more.from ?? 'Example Bank <alerts@examplebank.com>' }],
    parts: [{ mimeType: more.html ? 'text/html' : 'text/plain', filename: '', body: { data } }],
  } });
}
const Gmail = { Users: { Messages: {
  list: (_, o) => {
    if (Fake.gmailError) throw Error(Fake.gmailError);
    const at = Number(o.pageToken || 0);
    return { messages: Fake.emails.slice(at, at + 2).map(m => ({ id: m.id })), nextPageToken: at + 2 < Fake.emails.length ? String(at + 2) : undefined };
  },
  get: (_, id) => { Fake.gmailCalls++; Fake.clock += Fake.slow || 0; if (Fake.locked) throw Error('fetching while the app is locked'); if (Fake.broken === id) throw Error('bad email'); return Fake.emails.find(m => m.id === id); },
} } };

const google = { script: { get run() {
  let ok = () => {}, bad = () => {};
  const p = new Proxy({}, { get: (_, k) => {
    if (k === 'withSuccessHandler') return f => (ok = f, p);
    if (k === 'withFailureHandler') return f => (bad = f, p);
    return (...a) => setTimeout(() => {
      let r;
      try { r = JSON.parse(JSON.stringify(window[k](...a) ?? null)); } catch (e) { return bad(e); }
      ok(r);
    }, 60);
  } });
  return p;
} } };
