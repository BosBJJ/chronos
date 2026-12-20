const test = require('node:test');
const assert = require('node:assert');
const L = require('../log.js');

const at = (y, m, d) => new Date(y, m - 1, d, 12).getTime();

test('a week runs Monday to Sunday, and months cross years', () => {
  const sunday = new Date(2026, 11, 20, 15).getTime();
  const [from, to] = L.period('week', 0, sunday);
  assert.strictEqual(L.day(from), '2026-12-14');
  assert.strictEqual(L.day(to), '2026-12-21');
  assert.strictEqual(L.day(L.period('month', 1, sunday)[0]), '2027-01-01');
});

test('a custom range includes both days and steps by its own length', () => {
  const range = { from: '2026-12-12', to: '2026-12-18' };
  const days = (offset) => L.period('custom', offset, 0, range).map(L.day);
  assert.deepStrictEqual(days(0), ['2026-12-12', '2026-12-19']);
  assert.deepStrictEqual(days(-1), ['2026-12-05', '2026-12-12']);
});

test('totals keep each currency separate and can group any way', () => {
  const list = [{ task: 'Logo', method: 'Stopwatch', secs: 5400, rate: 30, currency: 'USD' },
    { task: 'Logo', method: '52/17', secs: 1800, rate: 40, currency: 'EUR' }, { task: 'Email', method: '52/17', secs: 600, rate: null }];
  const sum = L.totals(list);
  assert.strictEqual(sum.secs, 7800);
  assert.deepStrictEqual(sum.money, { USD: 45, EUR: 20 });
  assert.deepStrictEqual(L.totals(list, (e) => e.method).tasks.map((g) => [g.task, g.secs]), [['Stopwatch', 5400], ['52/17', 2400]]);
});

test('several currencies convert into one total', () => {
  assert.strictEqual(L.convertTotal({ USD: 45, EUR: 20 }, 'USD', { EUR: 0.8 }), 70);
  assert.strictEqual(L.convertTotal({ GBP: 1 }, 'USD', {}), null);
});

test('hours over time go by week, then by month, keeping empty ones', () => {
  const short = L.overTime([{ date: at(2026, 1, 6), secs: 60 }, { date: at(2026, 1, 20), secs: 120 }], 0, at(2027, 1, 1));
  assert.strictEqual(short.unit, 'week');
  assert.deepStrictEqual(short.buckets.map((b) => b.secs), [60, 0, 120]);
  const long = L.overTime([{ date: at(2026, 1, 6), secs: 60 }, { date: at(2026, 7, 6), secs: 60 }], 0, at(2027, 1, 1));
  assert.strictEqual(long.unit, 'month');
  assert.strictEqual(long.buckets.length, 7);
});

test('earlier time and focus entries move into activities', () => {
  const data = L.migrate({ currency: '£', entries: [
    { id: 1, type: 'focus', category: 'Study', task: 'Math', secs: 60 },
    { id: 2, type: 'focus', category: 'Other', task: 'Chores', secs: 60 },
    { id: 3, task: 'Logo', secs: 60, rate: 20 },
  ] });
  assert.deepStrictEqual(data.entries.map((e) => [e.activity, e.task, e.currency]), [['study', 'Math', 'GBP'], ['personal', 'Chores', 'GBP'], ['work', 'Logo', 'GBP']]);
  assert.deepStrictEqual(data.activities.map((a) => [a.name, a.paid]), [['Work', true], ['Study', false], ['Personal', false]]);
});

test('renaming a subject onto another combines them', () => {
  const data = L.migrate({ entries: [{ activity: 'study', task: 'Maths' }, { activity: 'study', task: 'Math' }, { activity: 'work', task: 'Maths' }],
    subjects: [{ activity: 'study', name: 'Maths' }, { activity: 'study', name: 'Math', archived: true }] });
  L.renameSubject(data, 'study', 'Maths', 'Math');
  assert.deepStrictEqual(L.subjectNames(data, 'study', true), ['Math']);
  assert.deepStrictEqual(L.subjectNames(data, 'study'), []);
  assert.deepStrictEqual(L.subjectNames(data, 'work'), ['Maths']);
});

test('the spreadsheet file quotes text, names activities and defuses formulas', () => {
  const file = L.csv([{ activity: 'work', task: '=SUM(A1) "x", y', method: 'Stopwatch', secs: 3600, rate: 20, currency: 'GBP', date: at(2026, 1, 5) }], () => 'Work');
  assert.strictEqual(file.split('\r\n')[1], '"2026-01-05","","","Work","\'=SUM(A1) ""x"", y","Stopwatch","1.0000","GBP","20","20.00"');
});

test('the spreadsheet file can leave the method column out', () => {
  const file = L.csv([{ activity: 'study', task: 'Math', method: 'Pomodoro', secs: 3600, date: at(2026, 1, 5) }], () => 'Study', false);
  assert.ok(!/Method|Pomodoro/.test(file));
  assert.strictEqual(file.split('\r\n')[1], '"2026-01-05","","","Study","Math","1.0000","","",""');
});

test('only real currencies are used', () => {
  assert.strictEqual(L.currencyCode('#'), 'USD');
  assert.strictEqual(L.currencyCode('JPY'), 'JPY');
});

test('deleting an activity keeps its sessions and subjects', () => {
  const data = L.migrate({ activities: [{ id: 'a1', name: 'Gym', paid: false }], entries: [{ activity: 'a1', task: 'Legs' }],
    subjects: [{ activity: 'a1', name: 'Legs' }, { activity: 'personal', name: 'Legs' }] });
  L.removeActivity(data, 'a1', 'personal');
  assert.deepStrictEqual(data.activities.map((a) => a.id), ['work', 'study', 'personal']);
  assert.strictEqual(data.entries[0].activity, 'personal');
  assert.deepStrictEqual(data.subjects, [{ activity: 'personal', name: 'Legs' }]);
});

test('a backup can add, update or replace', () => {
  const mine = L.migrate({ activities: [{ id: 'a1', name: 'Gym' }], entries: [{ id: 'x', activity: 'a1', task: 'old', secs: 60, date: 1 }] });
  const file = JSON.stringify({ app: 'chronos', settings: {}, log: { activities: [{ id: 'a2', name: 'gym' }],
    entries: [{ id: 'x', activity: 'a2', task: 'new', secs: 60, date: 1 }, { id: 'y', activity: 'a2', secs: 60, date: 1 }, { id: 'bad' }] } });
  const theirs = L.readBackup(file).log;
  const tasks = (mode) => L.mergeLog(mine, theirs, mode).entries.map((e) => e.task);
  assert.deepStrictEqual(tasks('add'), ['old', 'General']);
  assert.deepStrictEqual(tasks('update'), ['new', 'General']);
  assert.deepStrictEqual(L.mergeLog(mine, theirs, 'add').entries.map((e) => e.activity), ['a1', 'a1']);
  assert.ok(!L.mergeLog(mine, theirs, 'replace').activities.some((a) => a.id === 'a1'));
  assert.strictEqual(L.readBackup('{"hello":1}'), null);
  assert.strictEqual(L.readBackup('not json'), null);
});

test('finds sessions that ran at the same time', () => {
  const at = (min) => Date.UTC(2026, 0, 5, 12, min);
  const e = (id, end, secs) => ({ id, activity: 'study', date: at(0), end, secs });
  const mine = L.migrate({ entries: [e('a', at(25), 1500), e('same', at(59), 600), e('untimed', null, 600)] });
  const theirs = L.migrate({ entries: [e('b', at(30), 1500), e('c', at(48), 1200), e('same', at(59), 600), e('d', null, 600)] });
  assert.deepStrictEqual(L.overlaps(mine, theirs).map((c) => [c.theirs.id, c.mine.map((m) => m.id)]),
    [['b', ['a']]]);
});

test('the spreadsheet file has start and end times for timed sessions', () => {
  const end = new Date(2026, 0, 5, 13, 5).getTime();
  const file = L.csv([{ activity: 'study', task: 'Math', method: 'Pomodoro', secs: 1500, end, date: end - 1500000 }]);
  assert.ok(file.split('\r\n')[1].startsWith('"2026-01-05","12:40","13:05",'));
});
