/**
 * Budget app. Runs in your own Google account.
 * Run setup() once from the editor, then deploy as a web app.
 * Functions ending in _ are internal and cannot be called from the page.
 */

const APP_VERSION = 6; // must match PAGE_VERSION in Index.html

const TABLES = {
  Transactions: ['id', 'date', 'amount', 'merchant', 'category', 'source', 'note', 'status', 'time'],
  Budgets: ['id', 'name', 'category', 'period', 'limit', 'warnAt', 'start', 'end'],
  Rules: ['merchant', 'category'],
  Bills: ['id', 'name', 'amount', 'category', 'repeat', 'due'],
  EmailLog: ['emailId', 'date', 'subject', 'result'],
};
const FILTER_VERSION = 5; // raise this after changing which emails are skipped
const NOT_COUNTED = 'Transfers & withdrawals';
const INCOME = 'Income'; // counts as earned, never as spending
const SKIPPED = 'Skipped: not a transaction';
const OLD_SKIPPED = 'Skipped: not a charge'; // from before income was recorded; read again
const DEFAULT_CATEGORIES = ['Groceries', 'Eating out', 'Transport', 'Shopping', 'Bills', 'Health', 'Fun', 'Other'];
const GUESSES = [
  [/grocer|supermarket|walmart|aldi|kroger|safeway|trader joe|whole ?foods|costco|publix|lidl|tesco/i, 'Groceries'],
  [/restaurant|cafe|coffee|starbucks|mcdonald|pizza|burger|doordash|uber ?eats|grubhub|chipotle|taco|sushi|bakery/i, 'Eating out'],
  [/\buber\b|lyft|taxi|shell|exxon|chevron|\bbp\b|fuel|parking|transit|metro|\bgas\b/i, 'Transport'],
  [/pharmacy|cvs|walgreens|dental|doctor|clinic|hospital/i, 'Health'],
  [/netflix|spotify|hulu|disney|cinema|theat(er|re)|steam/i, 'Fun'],
  [/electric|water|internet|comcast|verizon|t-mobile|at&t|insurance|\brent\b|utility/i, 'Bills'],
  [/amazon|amzn|target|ebay|etsy|best ?buy|ikea/i, 'Shopping'],
];

/* ---------- Entry points ---------- */

function setup() {
  withLock_(function () {
    book_();
    settings_();
    ScriptApp.getProjectTriggers().forEach(function (t) {
      if (t.getHandlerFunction() === 'checkBank') ScriptApp.deleteTrigger(t);
    });
    ScriptApp.newTrigger('checkBank').timeBased().everyMinutes(5).create();
  });
  console.log('Setup finished. Next: Deploy > New deployment > Web app.');
}

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Budget')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Runs every 5 minutes. */
function checkBank() {
  importEmails_(150);
  withLock_(checkBudgets_);
}

function getState(browserTz) {
  // Reading needs no lock, so the app opens even in the middle of an import.
  if (!settings_().tz && browserTz) patch_({ tz: String(browserTz) });
  return state_();
}

function checkNow() {
  importEmails_(40);
  withLock_(checkBudgets_);
  return state_();
}

function saveTransaction(input) {
  return withLock_(function () {
    const amount = Math.round(Number(input.amount) * 100) / 100;
    if (!isFinite(amount) || amount === 0) throw new Error('Enter an amount.');
    if (!isDate_(input.date)) throw new Error('Choose a date.');
    const fields = {
      amount: amount,
      date: input.date,
      merchant: clean_(input.merchant, 80) || 'Cash purchase',
      category: clean_(input.category, 40) || 'Other',
      note: clean_(input.note, 200),
      status: 'ok',
    };
    if (input.id) {
      const row = find_('Transactions', input.id);
      if (fields.category === INCOME) fields.amount = Math.abs(fields.amount);
      if (row.source === 'email' && row.category !== fields.category) {
        // A credit moved to a spending category is a refund, so it comes off spending.
        if (row.category === INCOME && fields.category !== NOT_COUNTED && fields.amount === row.amount) fields.amount = -fields.amount;
        remember_(fields.merchant, fields.category, row.category === INCOME || fields.category === INCOME);
      }
      update_('Transactions', row, fields);
    } else {
      fields.id = Utilities.getUuid();
      fields.source = 'cash';
      fields.time = Date.now();
      append_('Transactions', [fields]);
    }
    checkBudgets_();
    return state_();
  });
}

function deleteTransaction(id) {
  return withLock_(function () {
    remove_('Transactions', id);
    checkBudgets_();
    return state_();
  });
}

function saveBudget(input) {
  return withLock_(function () {
    const limit = Number(input.limit);
    const warnAt = Number(input.warnAt);
    if (!(limit > 0) || !isFinite(limit)) throw new Error('Enter a limit above zero.');
    if (!(warnAt >= 1 && warnAt <= 99)) throw new Error('The early warning must be between 1 and 99 percent.');
    if (['daily', 'weekly', 'monthly', 'yearly', 'custom'].indexOf(input.period) < 0) throw new Error('Choose a period.');
    if (input.period === 'custom' && (!isDate_(input.start) || !isDate_(input.end) || input.end < input.start)) {
      throw new Error('Choose a start date and a later end date.');
    }
    const category = clean_(input.category, 40) || 'All';
    const fields = {
      name: clean_(input.name, 40) || (category === 'All' ? 'All spending' : category),
      category: category,
      period: input.period,
      limit: limit,
      warnAt: warnAt,
      start: input.period === 'custom' ? input.start : '',
      end: input.period === 'custom' ? input.end : '',
    };
    if (input.id) update_('Budgets', find_('Budgets', input.id), fields);
    else { fields.id = Utilities.getUuid(); append_('Budgets', [fields]); }
    checkBudgets_();
    return state_();
  });
}

function deleteBudget(id) {
  return withLock_(function () { remove_('Budgets', id); return state_(); });
}

function saveBill(input) {
  return withLock_(function () {
    const amount = Math.round(Number(input.amount) * 100) / 100;
    const name = clean_(input.name, 80);
    if (!name) throw new Error('Enter a name for the bill.');
    if (!(amount > 0) || !isFinite(amount)) throw new Error('Enter an amount above zero.');
    if (['weekly', 'biweekly', 'monthly', 'yearly'].indexOf(input.repeat) < 0) throw new Error('Choose how often it repeats.');
    if (!isDate_(input.due)) throw new Error('Choose the next due date.');
    const fields = { name: name, amount: amount, category: clean_(input.category, 40) || 'Other', repeat: input.repeat, due: input.due };
    if (input.id) update_('Bills', find_('Bills', input.id), fields);
    else { fields.id = Utilities.getUuid(); append_('Bills', [fields]); }
    return state_();
  });
}

function deleteBill(id) {
  return withLock_(function () { remove_('Bills', id); return state_(); });
}

/** Records a bill the bank doesn't email about. The new transaction is what marks it as paid. */
function payBill(input) {
  return withLock_(function () {
    const bill = find_('Bills', input.id);
    const today = today_(settings_());
    if (!isDate_(input.due)) throw new Error('That bill has no due date.');
    append_('Transactions', [{
      id: Utilities.getUuid(), date: input.due < today ? input.due : today, amount: bill.amount, merchant: bill.name,
      category: bill.category, source: 'bill', note: 'Bill', status: 'ok', time: Date.now(),
    }]);
    checkBudgets_();
    return state_();
  });
}

function saveSettings(input) {
  return withLock_(function () {
    const s = settings_();
    const senders = String(input.sender || '').toLowerCase().split(/[\s,;]+/).filter(String);
    senders.forEach(function (a) {
      if (!/^([\w.+-]+@)?[\w-]+(\.[\w-]+)+$/.test(a)) throw new Error('"' + a + '" is not an email address.');
    });
    if (!isDate_(input.importFrom)) throw new Error('Choose the date to import from.');
    const sender = senders.join(', ');
    if (sender !== s.sender || input.importFrom !== s.importFrom) s.lastScan = 0;
    s.sender = sender;
    s.importFrom = input.importFrom;
    s.currency = clean_(input.currency, 4) || '$';
    s.weekStart = Number(input.weekStart) === 1 ? 1 : 0;
    if (input.tz) s.tz = String(input.tz);
    const cats = String(input.categories || '').split(/[,\n]/).map(function (c) { return clean_(c, 40); })
      .filter(function (c) { return c && c !== 'All' && c !== NOT_COUNTED && c !== INCOME; });
    s.categories = cats.length ? cats.filter(function (c, i) { return cats.indexOf(c) === i; }) : DEFAULT_CATEGORIES;
    saveSettings_(s);
    return state_(); // the page starts the import separately
  });
}

function sendTest() {
  if (!notify_('Budget app', 'Notifications are working.', 3)) {
    throw new Error('The notification service did not accept the test. Try again in a few minutes.');
  }
  return true;
}

/* ---------- State sent to the page ---------- */

function state_() {
  const s = settings_();
  const today = today_(s);
  const all = read_('Transactions');
  const month = today.slice(0, 7);
  const counted = all.filter(function (t) { return counts_(t) && t.date.slice(0, 7) === month && t.date <= today; });
  const earned = all.filter(function (t) { return t.status === 'ok' && t.category === INCOME && t.date.slice(0, 7) === month && t.date <= today; });
  all.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.time - a.time; });
  const months = months_(all, today);
  return {
    version: APP_VERSION,
    today: today,
    months: months.totals,
    lastMonthByNow: months.lastMonthByNow,
    bills: billStatus_(read_('Bills'), all, today),
    monthTotal: sum_(counted),
    monthEarned: sum_(earned),
    monthCash: sum_(counted.filter(function (t) { return t.source === 'cash'; })),
    budgets: read_('Budgets').map(function (b) { return budgetStatus_(b, all, today, s.weekStart); }),
    transactions: all.slice(0, 500),
    review: all.filter(function (t) { return t.status === 'review'; }),
    categories: s.categories.concat([INCOME, NOT_COUNTED]),
    settings: {
      sender: s.sender, currency: s.currency, weekStart: s.weekStart, importFrom: s.importFrom,
      categories: s.categories.join(', '), topic: s.topic, lastCheck: s.lastCheck || 0,
      scanError: s.scanError || '', pending: s.pending || 0, notifyError: s.notifyError || '',
    },
    emails: read_('EmailLog').filter(function (e) { return e.result !== OLD_SKIPPED; }).slice(-15).reverse(),
  };
}

/** Spent, cash, earned and category totals for every month with data. */
function months_(all, today) {
  const groups = {};
  all.forEach(function (t) {
    if (t.status !== 'ok' || t.category === NOT_COUNTED || t.date > today) return;
    const key = t.date.slice(0, 7);
    (groups[key] = groups[key] || []).push(t);
  });
  const totals = {};
  Object.keys(groups).forEach(function (key) {
    const out = groups[key].filter(counts_);
    const byCategory = {};
    out.forEach(function (t) { (byCategory[t.category] = byCategory[t.category] || []).push(t); });
    totals[key] = {
      spent: sum_(out),
      cash: sum_(out.filter(function (t) { return t.source === 'cash'; })),
      earned: sum_(groups[key].filter(function (t) { return t.category === INCOME; })),
      categories: Object.keys(byCategory).map(function (c) { return { name: c, spent: sum_(byCategory[c]) }; })
        .sort(function (a, b) { return b.spent - a.spent; }),
    };
  });
  // This month is unfinished, so compare it with the same number of days last month.
  const last = groups[addDays_(today.slice(0, 8) + '01', -1).slice(0, 7)];
  return {
    totals: totals,
    lastMonthByNow: last ? sum_(last.filter(function (t) { return counts_(t) && t.date.slice(8) <= today.slice(8); })) : null,
  };
}

/* ---------- Bills ---------- */

/** Due dates that fall in one month (yyyy-MM), never before the first due date. */
function dueDates_(bill, month) {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  if (bill.due > last) return [];
  if (bill.repeat === 'monthly' || bill.repeat === 'yearly') {
    if (bill.repeat === 'yearly' && bill.due.slice(5, 7) !== month.slice(5)) return [];
    const date = month + '-' + (bill.due.slice(8) < last.slice(8) ? bill.due.slice(8) : last.slice(8));
    return date >= bill.due ? [date] : [];
  }
  const step = bill.repeat === 'weekly' ? 7 : 14;
  const gap = Math.round((Date.parse(month + '-01') - Date.parse(bill.due)) / 864e5);
  const dates = [];
  for (let d = addDays_(bill.due, Math.max(0, Math.ceil(gap / step)) * step); d <= last; d = addDays_(d, step)) dates.push(d);
  return dates;
}

/** A due date is paid once a matching charge turns up near it. Each charge pays one due date. */
function billStatus_(bills, all, today) {
  const month = today.slice(0, 7);
  const next = addDays_(month + '-28', 7).slice(0, 7);
  const dues = [];
  bills.forEach(function (b) {
    [month, next].forEach(function (m) {
      dueDates_(b, m).forEach(function (d) { dues.push({ bill: b, date: d, paid: false }); });
    });
  });
  dues.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  const used = {};
  const charges = all.filter(function (t) { return counts_(t) && t.amount > 0; });
  [true, false].forEach(function (byName) { // the name is the stronger clue, so try it first
    dues.forEach(function (d) {
      if (d.paid) return;
      const days = d.bill.repeat === 'weekly' ? 3 : 7;
      const key = merchantKey_(d.bill.name);
      const hit = charges.filter(function (t) {
        if (used[t.id] || t.date < addDays_(d.date, -days) || t.date > addDays_(d.date, days)) return false;
        if (!byName) return t.amount === d.bill.amount;
        const name = merchantKey_(t.merchant);
        return key.length > 2 && name.length > 2 && (name.indexOf(key) >= 0 || key.indexOf(name) >= 0);
      })[0];
      if (hit) { used[hit.id] = true; d.paid = true; }
    });
  });
  return bills.map(function (b) {
    const mine = dues.filter(function (d) { return d.bill === b; });
    const unpaid = mine.filter(function (d) { return !d.paid; });
    let upcoming = unpaid[0] ? unpaid[0].date : '';
    for (let i = 0, m = next; !upcoming && i < 24; i++) {
      m = addDays_(m + '-28', 7).slice(0, 7);
      upcoming = dueDates_(b, m)[0] || '';
    }
    return Object.assign({}, b, {
      next: upcoming,
      thisMonth: unpaid.filter(function (d) { return d.date.slice(0, 7) === month; }).map(function (d) { return d.date; }),
      paidThisMonth: mine.some(function (d) { return d.paid && d.date.slice(0, 7) === month; }),
    });
  });
}

/* ---------- Budgets ---------- */

function counts_(t) { return t.status === 'ok' && t.category !== NOT_COUNTED && t.category !== INCOME; }

function sum_(list) {
  return Math.round(list.reduce(function (n, t) { return n + t.amount * 100; }, 0)) / 100;
}

function addDays_(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** First and last day (inclusive) of the period containing today. */
function periodRange_(b, today, weekStart) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  if (b.period === 'daily') return [today, today];
  if (b.period === 'weekly') {
    const day = new Date(today + 'T00:00:00Z').getUTCDay();
    const start = addDays_(today, -((day - weekStart + 7) % 7));
    return [start, addDays_(start, 6)];
  }
  if (b.period === 'yearly') return [y + '-01-01', y + '-12-31'];
  if (b.period === 'custom') return [b.start, b.end];
  return [today.slice(0, 8) + '01', new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
}

function budgetStatus_(b, transactions, today, weekStart) {
  const range = periodRange_(b, today, weekStart);
  const spent = sum_(transactions.filter(function (t) {
    return counts_(t) && t.date >= range[0] && t.date <= range[1] && (b.category === 'All' || t.category === b.category);
  }));
  const share = spent / b.limit * 100;
  return Object.assign({}, b, {
    from: range[0], to: range[1], spent: spent,
    percent: Math.floor(share + 1e-9),
    level: share >= 100 - 1e-9 ? 100 : share >= b.warnAt - 1e-9 ? b.warnAt : 0,
    active: today >= range[0] && today <= range[1],
  });
}

/** Sends one alert each time a budget crosses its warning or its limit. */
function checkBudgets_() {
  const s = settings_();
  const today = today_(s);
  const transactions = read_('Transactions');
  const sent = s.alerts || {};
  const next = {};
  read_('Budgets').forEach(function (raw) {
    const b = budgetStatus_(raw, transactions, today, s.weekStart);
    if (!b.active) return;
    const key = [b.from, b.to, b.limit, b.warnAt, b.category].join('|');
    const old = sent[b.id] && sent[b.id].key === key ? sent[b.id].level : 0;
    let level = b.level;
    if (level > old) {
      // Amounts stay out of the message: it passes through a third-party service.
      const ok = level === 100
        ? notify_(b.name + ': limit reached', 'You have used ' + b.percent + '% of this ' + b.period + ' budget.', 5)
        : notify_(b.name + ': getting close', 'You have used ' + b.percent + '% of this ' + b.period + ' budget.', 4);
      if (!ok) level = old; // try again on the next check
    }
    next[b.id] = { key: key, level: level };
  });
  const latest = settings_();
  latest.alerts = next;
  saveSettings_(latest);
}

function notify_(title, message, priority) {
  const s = settings_();
  let error = '';
  try {
    const res = UrlFetchApp.fetch('https://ntfy.sh/', {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ topic: s.topic, title: title, message: message, priority: priority }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) error = 'Notification service returned ' + res.getResponseCode();
  } catch (e) {
    error = 'Notification service could not be reached';
  }
  s.notifyError = error;
  saveSettings_(s);
  return !error;
}

/* ---------- Bank emails ---------- */

/**
 * Imports for a limited time, saving as it goes, and carries on in the next run.
 * It holds its own lock, so the app stays usable while a big import is running.
 */
function importEmails_(seconds) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(100)) return; // another run is already importing
  try { runImport_(Date.now() + seconds * 1000); } finally { lock.releaseLock(); }
}

function runImport_(deadline) {
  const started = Date.now();
  let s = settings_();
  if (!s.sender) return;
  const done = { scanError: '', pending: 0 };
  try {
    removeNoAmount_();
    if (s.filter !== FILTER_VERSION) {
      if (s.cleaning !== FILTER_VERSION) patch_({ cleaning: FILTER_VERSION, cleanedTo: 0, lastScan: 0 });
      done.pending = removeNonCharges_(deadline);
      if (!done.pending) patch_({ filter: FILTER_VERSION });
      s = settings_();
    }
    if (!done.pending) {
      done.pending = importNew_(s, deadline);
      const now = settings_();
      if (!done.pending && now.sender === s.sender && now.importFrom === s.importFrom) done.lastScan = started;
    }
  } catch (e) {
    done.scanError = String(e.message || e).slice(0, 200);
  }
  done.lastCheck = Date.now();
  patch_(done);
}

/** Clears emails with no amount that earlier versions held for review. */
function removeNoAmount_() {
  const empty = function (t) { return t.source === 'email' && t.status === 'review' && t.amount === 0; };
  if (!read_('Transactions').some(empty)) return;
  withLock_(function () {
    const gone = {};
    read_('Transactions').filter(empty).reverse().forEach(function (t) { // bottom up, so row numbers stay right
      gone[t.id] = true;
      table_('Transactions').deleteRow(t._row);
    });
    read_('EmailLog').forEach(function (e) { if (gone[e.emailId]) update_('EmailLog', e, { result: SKIPPED }); });
  });
}

/** Changes some settings without overwriting others saved in the meantime. */
function patch_(fields) {
  withLock_(function () { saveSettings_(Object.assign(settings_(), fields)); });
}

/** Adds new emails, newest first. Returns how many are left. */
function importNew_(s, deadline) {
  const senders = s.sender.split(', ');
  const from = Math.max(Date.parse(s.importFrom + 'T00:00:00Z') - 864e5, (s.lastScan || 0) - 2 * 864e5);
  const seen = {};
  read_('EmailLog').forEach(function (e) { if (e.result !== OLD_SKIPPED) seen[e.emailId] = true; });
  const ids = [];
  let page;
  do {
    const res = Gmail.Users.Messages.list('me', {
      q: 'from:(' + senders.join(' OR ') + ') after:' + Math.floor(from / 1000), maxResults: 500, pageToken: page,
    });
    (res.messages || []).forEach(function (m) { if (!seen[m.id]) ids.push(m.id); });
    page = res.nextPageToken;
  } while (page);

  const existing = read_('Transactions');
  const rules = {};
  read_('Rules').forEach(function (r) { rules[r.merchant] = r.category; });
  let batch = [], failed = 0, inARow = 0, i = 0;
  const save = function () {
    if (!batch.length) return;
    const items = batch;
    batch = [];
    withLock_(function () {
      const have = {};
      read_('Transactions').forEach(function (t) { have[t.id] = true; });
      const add = items.map(function (x) { return x.transaction; }).filter(function (t) { return t && !have[t.id]; });
      if (add.length) append_('Transactions', add);
      append_('EmailLog', items.map(function (x) { return x.log; }));
    });
  };
  for (; i < ids.length && Date.now() < deadline; i++) {
    let msg;
    try { msg = Gmail.Users.Messages.get('me', ids[i], { format: 'full' }); inARow = 0; } catch (e) {
      failed++;
      if (++inARow >= 5) { save(); throw e; } // a real outage, not one bad email
      continue;
    }
    const item = readEmail_(ids[i], msg, s, senders, existing, rules);
    if (item) batch.push(item);
    if (batch.length >= 25) save();
  }
  save();
  return ids.length - i + failed;
}

/** After a filter change, removes imported emails that aren't transactions and corrects dates. Returns how many are left. */
function removeNonCharges_(deadline) {
  const s = settings_();
  const tz = s.tz || 'UTC';
  const left = read_('Transactions')
    .filter(function (t) { return t.source === 'email' && t.time > (s.cleanedTo || 0); })
    .sort(function (a, b) { return a.time - b.time; });
  let i = 0;
  for (; i < left.length && Date.now() < deadline; i++) {
    const t = left[i];
    let msg = null;
    try { msg = Gmail.Users.Messages.get('me', t.id, { format: 'full' }); } catch (e) { /* the email was deleted */ }
    if (msg) {
      const p = parseAlert_(header_(msg, 'subject'), bodyText_(msg.payload));
      const emailDate = Utilities.formatDate(new Date(Number(msg.internalDate)), tz, 'yyyy-MM-dd');
      const date = chargeDate_(p.date, emailDate);
      if (p.kind === 'ignore' || (t.date === emailDate && date !== emailDate)) {
        withLock_(function () {
          const row = read_('Transactions').filter(function (r) { return r.id === t.id; })[0];
          if (!row) return; // deleted by hand in the meantime
          // A date that differs from the email's was edited by hand, so only untouched ones change.
          if (p.kind !== 'ignore') return update_('Transactions', row, { date: date });
          table_('Transactions').deleteRow(row._row);
          const entry = read_('EmailLog').filter(function (e) { return e.emailId === t.id; })[0];
          if (entry) update_('EmailLog', entry, { result: SKIPPED });
        });
      }
    }
    if (i % 25 === 24) patch_({ cleanedTo: t.time });
  }
  if (i) patch_({ cleanedTo: left[i - 1].time });
  return left.length - i;
}

/** Turns one email into a log entry and, if it is one, a transaction. */
function readEmail_(id, msg, s, senders, existing, rules) {
  const time = Number(msg.internalDate);
  const date = Utilities.formatDate(new Date(time), s.tz || 'UTC', 'yyyy-MM-dd');
  const subject = header_(msg, 'subject');
  const result = function (text, transaction) {
    return { log: { emailId: id, date: date, subject: clean_(subject, 120), result: text }, transaction: transaction };
  };
  if (date < s.importFrom) return null;
  if (!fromBank_(header_(msg, 'from'), senders)) return result('Skipped: different sender');

  const p = parseAlert_(subject, bodyText_(msg.payload));
  if (p.kind === 'ignore') return result(SKIPPED);
  if (existing.some(function (t) { return t.id === id; })) return result('Added');

  const merchant = clean_(p.merchant, 80) || (p.income ? 'Money in' : 'Unknown merchant');
  const twin = existing.some(function (t) {
    return t.source === 'email' && Math.abs(t.time - time) < 10 * 60000 && Math.abs(t.amount) === Math.abs(p.amount)
      && (t.category === INCOME) === !!p.income && t.merchant === merchant;
  });
  let category = p.withdrawal ? NOT_COUNTED : categorize_(merchant, rules, s.categories);
  let amount = p.amount;
  if (p.income) {
    category = rules[merchantKey_(merchant, true)] || INCOME;
    if (category !== INCOME && category !== NOT_COUNTED) amount = -amount; // a store you marked as refunds
  }
  const review = p.kind === 'review' || (twin && p.amount !== 0);
  const t = {
    // The email ID is the transaction ID, so an interrupted run can't add it twice.
    id: id, date: chargeDate_(p.date, date), amount: amount, merchant: merchant,
    category: category,
    source: 'email', time: time, status: review ? 'review' : 'ok',
    note: twin ? 'Possible duplicate alert' : p.kind === 'review' ? clean_(subject, 120) : '',
  };
  existing.push(t);
  return result(review ? 'Needs your review' : 'Added', t);
}

function header_(msg, name) {
  const h = (msg.payload.headers || []).filter(function (x) { return x.name.toLowerCase() === name; })[0];
  return h ? h.value : '';
}

function fromBank_(from, senders) {
  const bracket = from.match(/<([^<>]+)>\s*$/);
  const address = (bracket ? bracket[1] : from).trim().toLowerCase();
  const domain = address.split('@').pop();
  return senders.some(function (s) {
    return s.indexOf('@') > 0 ? address === s : domain === s || domain.slice(-s.length - 1) === '.' + s;
  });
}

function bodyText_(payload) {
  const found = { plain: '', html: '' };
  (function walk(part) {
    if (part.filename) return;
    const data = part.body && part.body.data;
    if (data && data.length && /^text\/(plain|html)/.test(part.mimeType)) {
      // Apps Script can hand this back as text or as already-decoded bytes.
      const bytes = typeof data === 'string' ? Utilities.base64DecodeWebSafe(data) : data;
      found[part.mimeType.slice(5, 10).replace(/[^a-z]/g, '')] += Utilities.newBlob(bytes).getDataAsString('UTF-8') + '\n';
    }
    (part.parts || []).forEach(walk);
  })(payload);
  const html = htmlToText_(found.html);
  // Some banks send a plain version that only says "view this in a browser".
  return MONEY.test(found.plain) || !html ? found.plain : html;
}

function htmlToText_(html) {
  const named = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", pound: '£', euro: '€', dollar: '$', zwnj: '' };
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(br|\/p|\/div|\/td|\/th|\/tr|\/li|\/h\d|\/table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(x?)([0-9a-f]+);/gi, function (_, x, n) {
      const code = parseInt(n, x ? 16 : 10);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-z]+);/gi, function (m, n) { n = n.toLowerCase(); return n in named ? named[n] : m; });
}

const NUM = '\\d{1,3}(?:[,. ]\\d{3})+(?:[.,]\\d{2})?|\\d+(?:[.,]\\d{1,2})?';
const CODES = 'USD|CAD|AUD|NZD|GBP|EUR|INR|ILS|CHF|SEK|NOK|DKK|ZAR|SGD|HKD|MXN|BRL|JPY';
const MONEY_SOURCE = '(?:[$£€₹₪¥]|\\b(?:' + CODES + ')\\b)\\s?(' + NUM + ')(?!\\d)|\\b(' + NUM + ')\\s?(?:[£€₹₪]|(?:' + CODES + ')\\b)';
const MONEY = new RegExp(MONEY_SOURCE, 'i');

// Money moved between your own accounts. Transfers to or from other people and banks still count.
const OWN_TRANSFER = new RegExp([
  '\\binternal (?:funds )?(?:transfer|xfer)', '\\b(?:transfer|xfer)(?:red)? between\\b',
  '\\b(?:transfer|xfer)(?:red)?(?: of [$][\\d.,]+)? (?:to|from) (?:your |my )?(?:\\w+ )?(?:savings|checking|share|money market|account)\\b',
  '\\b(?:share|account) (?:to|2) (?:share|account) (?:transfer|xfer)',
].join('|'), 'i');

// Paychecks, deposits and credits. "Credit" needs context, so "credit card purchase" still counts as a charge.
const MONEY_IN = new RegExp([
  '\\bpay ?(?:roll|check|cheque)s?\\b', '\\bsalary\\b',
  '\\b(?:direct|ach|mobile|cash|check|cheque|payroll) deposits?\\b', '\\bdeposited\\b', '\\bdeposit (?:of|was|has|posted|received|alert)\\b',
  '\\bcredited\\b', '\\bposted credit\\b', '\\bcredit (?:for \\$|of|alert|transaction|posted|received|was|has been|amount|memo)\\b',
  '\\b(?:a|an|ach|account|direct|new|statement) credit\\b(?! (?:card|union|limit|line|account|one)\\b)',
  '\\btype\\s*:?\\s*credit\\b(?! card)',
  '\\byou(?:\'ve|’ve| have)? received\\b(?! this)', '\\bsent you\\b(?! this)', '\\bincoming (?:wire|transfer|payment)\\b',
].join('|'), 'i');

function toNumber_(text) {
  const m = text.match(/[.,](\d{1,2})$/);
  const whole = (m ? text.slice(0, m.index) : text).replace(/\D/g, '');
  return Number(whole + (m ? '.' + m[1] : ''));
}

/** Reads one alert. kind: charge | income | review | ignore. Refunds come back negative. */
function parseAlert_(subject, body) {
  const tidy = function (t) {
    return String(t || '').replace(/[\u200b-\u200f\u034f\ufeff\u00ad]/g, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').trim();
  };
  subject = tidy(subject);
  const text = subject + '\n' + tidy(body);
  const top = text.slice(0, 600);
  if (/declined|payment (?:was |has been )?(?:received|posted|due|scheduled|reminder)|payment is due|thank you for your payment|statement|passcode|(?:security|verification|one-time) code|password|sign(?:ed)?[- ]?in|log[- ]?in|(?:low|available) balance|balance (?:alert|summary)|paperless/i.test(subject)
      || /\b(?:was|has been|were) declined\b/i.test(top)) {
    return { kind: 'ignore' };
  }

  if (OWN_TRANSFER.test(top)) return { kind: 'ignore' };

  // Store refunds lower your spending. All other incoming money is income.
  const refund = /\brefund(?:ed)?\b|\breversal\b|\breversed\b/i.test(text.slice(0, 400));
  const amount = findAmount_(text);
  if (!refund && (MONEY_IN.test(top) || /\bdeposit\b/i.test(subject))) {
    const promo = /\b(?:earn|bonus|offers?|up to [$]|eligible|sign up|set ?up|enroll|switch your)\b/i.test(top);
    if (!amount || promo) return { kind: 'ignore' };
    return { kind: 'income', income: true, amount: amount, merchant: findMerchant_(text, true), date: findDate_(text) };
  }
  const chargeWord = /purchase|transaction|\bcharge[ds]?\b|\bspent\b|\bdebit(?:ed)?\b|withdraw|authori[sz]|\bpaid\b|payment to|you sent|card was used/i;
  if (!amount) return { kind: 'ignore' };

  return {
    kind: refund || chargeWord.test(top) ? 'charge' : 'review',
    amount: refund ? -amount : amount,
    merchant: findMerchant_(text),
    date: findDate_(text),
    withdrawal: /\bATM\b|cash withdrawal|withdrawal/i.test(top),
  };
}

/** Reads "made on 01/15/2026" (month first). Empty if the email doesn't say. */
function findDate_(text) {
  const m = text.match(/\bmade on (\d{1,2})\/(\d{1,2})\/(\d{4})\b/i);
  if (!m) return '';
  const iso = m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2);
  return isDate_(iso) && addDays_(iso, 0) === iso ? iso : '';
}

/** The purchase date if it's believable, otherwise the day the email arrived. */
function chargeDate_(found, emailDate) {
  return found && found <= emailDate && found >= addDays_(emailDate, -14) ? found : emailDate;
}

function findAmount_(text) {
  const re = new RegExp(MONEY_SOURCE, 'gi');
  const notThis = /balance|limit|available|remaining|minimum|threshold|more than|greater than|\bover\b|above|exceed|cash ?back|reward|\bfee\b/i;
  const good = /amount|total|charge|purchase|transaction|spent|paid|debit|withdr|refund|made an?|payment|\bfor\b/i;
  let best = 0, bestScore = 0, last = 0, m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(last, m.index - 45), m.index);
    last = re.lastIndex;
    const value = toNumber_(m[1] || m[2]);
    if (!value || notThis.test(before)) continue;
    const score = good.test(before) ? 2 : 1;
    if (score > bestScore) { best = value; bestScore = score; }
  }
  return best;
}

function findMerchant_(text, incoming) {
  const stop = '(?=[,;\\n]|\\.(?:\\s|$)| on (?:\\w{3,9} \\d|\\d|your)| for [$£€]| was | has | is | using | ending |$)';
  const patterns = [
    /^(?:merchant(?: name| details?)?|where|payee|description|vendor|store)\s*(?::\s*|\n)([^\n]{2,60})/im,
    new RegExp('(?:transaction|purchase|charge|payment|refund)\\s+(?:with|at|to|from)\\s+([^\\n]{2,60}?)' + stop, 'i'),
    new RegExp('\\b(?:at|to)\\s+([A-Z0-9][^\\n]{1,60}?)' + stop, 'g'),
    /^([A-Z0-9][^\n$£€]{2,40}?)\s+[$£€]\s?\d/gm,
  ];
  if (incoming) patterns.splice(1, 0, new RegExp('\\bfrom\\s+([A-Z0-9][^\\n]{1,60}?)' + stop, 'g'));
  const bad = /^(?:\d{1,2}:\d|\d+$|your\b|you\b|a\b|an\b|the amount|amount|total|date\b|merchant\b|[$£€])|account|alert|\b(?:card|limit|balance)\b/i;
  for (let i = 0; i < patterns.length; i++) {
    const re = new RegExp(patterns[i].source, patterns[i].flags.replace('g', '') + 'g');
    let m;
    while ((m = re.exec(text))) {
      const name = m[1].trim().replace(/[.*,:;]+$/, '');
      if (name.length > 1 && !bad.test(name)) return name;
    }
  }
  return '';
}

/** Money in and money out keep separate rules for the same name. */
function merchantKey_(name, incoming) { return (incoming ? 'income:' : '') + String(name).toLowerCase().replace(/[^\p{L}]/gu, ''); }

function categorize_(merchant, rules, categories) {
  const known = rules[merchantKey_(merchant)];
  if (known) return known;
  const guess = GUESSES.filter(function (g) { return g[0].test(merchant); })[0];
  if (guess && categories.indexOf(guess[1]) >= 0) return guess[1];
  return categories.indexOf('Other') >= 0 ? 'Other' : categories[0];
}

function remember_(merchant, category, incoming) {
  const key = merchantKey_(merchant, incoming);
  if (['', 'unknownmerchant', 'income:', 'income:moneyin'].indexOf(key) >= 0) return;
  const row = read_('Rules').filter(function (r) { return r.merchant === key; })[0];
  if (row) update_('Rules', row, { category: category });
  else append_('Rules', [{ merchant: key, category: category }]);
}

/* ---------- Storage: one private Google Sheet ---------- */

function props_() { return PropertiesService.getScriptProperties(); }

function settings_() {
  const saved = props_().getProperty('settings');
  if (saved) return JSON.parse(saved);
  const s = {
    sender: '', currency: '$', weekStart: 0, tz: '', categories: DEFAULT_CATEGORIES,
    importFrom: new Date().toISOString().slice(0, 8) + '01',
    topic: 'budget-' + Utilities.getUuid().replace(/-/g, ''), lastScan: 0, alerts: {},
  };
  saveSettings_(s);
  return s;
}

function saveSettings_(s) { props_().setProperty('settings', JSON.stringify(s)); }

function today_(s) { return Utilities.formatDate(new Date(), s.tz || 'UTC', 'yyyy-MM-dd'); }

let openBook = null; // opened once per run, because opening is slow

function book_() {
  if (openBook) return openBook;
  const id = props_().getProperty('sheetId');
  if (id) return (openBook = SpreadsheetApp.openById(id));
  const book = SpreadsheetApp.create('Budget app data');
  const blank = book.getSheets()[0];
  Object.keys(TABLES).forEach(function (name) {
    addSheet_(book, name);
  });
  book.deleteSheet(blank);
  props_().setProperty('sheetId', book.getId());
  return book;
}

function addSheet_(book, name) {
  const sheet = book.insertSheet(name);
  // Plain text stops Sheets from reformatting dates and merchant names.
  sheet.getRange(1, 1, sheet.getMaxRows(), TABLES[name].length).setNumberFormat('@');
  sheet.getRange(1, 1, 1, TABLES[name].length).setValues([TABLES[name]]);
  sheet.setFrozenRows(1);
  return sheet;
}

/** Adds the sheet if this version of the app introduced it. */
function table_(name) {
  const book = book_();
  return book.getSheetByName(name) || addSheet_(book, name);
}

function read_(name) {
  const numeric = ['amount', 'time', 'limit', 'warnAt'];
  return table_(name).getDataRange().getValues().slice(1).map(function (values, i) {
    const row = { _row: i + 2 };
    TABLES[name].forEach(function (col, c) {
      let v = values[c];
      if (v instanceof Date) v = Utilities.formatDate(v, book_().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
      row[col] = numeric.indexOf(col) >= 0 ? Number(v) || 0 : String(v === undefined ? '' : v);
    });
    return row;
  });
}

function toRow_(name, item) {
  return TABLES[name].map(function (c) { return item[c] === undefined ? '' : String(item[c]); });
}

function append_(name, items) {
  const sheet = table_(name), cols = TABLES[name].length, at = sheet.getLastRow() + 1;
  if (at + items.length > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 500);
  sheet.getRange(at, 1, items.length, cols).setNumberFormat('@')
    .setValues(items.map(function (i) { return toRow_(name, i); }));
}

function update_(name, row, fields) {
  table_(name).getRange(row._row, 1, 1, TABLES[name].length).setValues([toRow_(name, Object.assign({}, row, fields))]);
}

function find_(name, id) {
  const row = read_(name).filter(function (r) { return r.id === id; })[0];
  if (!row) throw new Error('That item no longer exists. Refresh the app.');
  return row;
}

function remove_(name, id) { table_(name).deleteRow(find_(name, id)._row); }

/** Trims text and removes leading characters a spreadsheet could run as a formula. */
function clean_(text, max) {
  return String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').replace(/^[\s=+\-@']+/, '').trim().slice(0, max);
}

function isDate_(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v)); }

function withLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw new Error('Still checking your email. Try again in a moment.');
  try { return work(); } finally { lock.releaseLock(); }
}
