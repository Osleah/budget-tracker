// Made-up data for the preview.
(() => {
  setup();
  const today = getState(Intl.DateTimeFormat().resolvedOptions().timeZone).today;
  const now = Date.now();
  [['Corner Grocer Supermarket', '64.20'], ['City Transit', '18.00'], ['Blue Door Cafe', '41.75'], ['Northside Pharmacy', '12.49']].forEach(([m, a], i) =>
    fakeEmail('s' + i, 'Purchase alert', `A purchase of $${a} at ${m} on ${today}.`, { time: now - (9 - i) * 1000 }));
  fakeEmail('s8', 'New transaction on your card', 'Sign in to see the details.', { time: now - 500 });
  fakeEmail('s9', 'Transaction Posted', 'A transaction was made. Posted credit for $1,850.00 at EXAMPLE CREDIT UNION, SPRINGFIELD, IL', { time: now - 400 });
  saveSettings({ sender: 'alerts@examplebank.com', importFrom: today, currency: '$', weekStart: 0, categories: '', tz: '' });
  saveTransaction({ amount: 22.5, merchant: 'Farmers market', category: 'Groceries', date: today });
  checkNow();
  const back = n => { const x = new Date(today + 'T12:00:00Z'); x.setUTCDate(5); x.setUTCMonth(x.getUTCMonth() - n); return x.toISOString().slice(0, 10); };
  [[1, 212.4, 'Groceries'], [1, 96.1, 'Eating out'], [1, 60, 'Fun'], [1, 1800, 'Income'], [2, 305, 'Groceries'], [2, 140, 'Shopping'], [2, 1800, 'Income']].forEach(([n, amount, category], i) =>
    append_('Transactions', [{ id: 'h' + i, date: back(n), amount, category, merchant: 'Sample', source: 'email', status: 'ok', time: 1 }]));
  saveBill({ name: 'Internet', amount: 55, category: 'Bills', repeat: 'monthly', due: today });
  saveBill({ name: 'Phone', amount: 35, category: 'Bills', repeat: 'monthly', due: addDays_(today, 9) });
  saveBudget({ limit: 400, category: 'Groceries', period: 'monthly', warnAt: 80 });
  saveBudget({ limit: 50, category: 'Eating out', period: 'weekly', warnAt: 80 });
  saveBudget({ limit: 150, category: 'All', name: 'Daily spending', period: 'daily', warnAt: 80 });
})();
