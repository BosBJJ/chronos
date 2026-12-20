// The log: finished sessions, filed under an activity (Work, Study, Personal or your own) and a subject.
// Kept apart from the timers, with its own storage, so it could become its own app.
(function (root) {
  'use strict';

  // ---------- Sums, dates and CSV (no page code) ----------
  // A week runs Monday to Sunday. "offset" is how many weeks or months back (negative) to look.
  // "custom" runs from one chosen day to another, both included ("YYYY-MM-DD"), and steps by its own length.
  function period(kind, offset, now, range) {
    const d = new Date(now);
    if (kind === 'custom') {
      const [y1, m1, d1] = range.from.split('-').map(Number);
      const [y2, m2, d2] = range.to.split('-').map(Number);
      const days = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000) + 1;
      return [new Date(y1, m1 - 1, d1 + offset * days).getTime(), new Date(y2, m2 - 1, d2 + 1 + offset * days).getTime()];
    }
    if (kind === 'month') {
      return [new Date(d.getFullYear(), d.getMonth() + offset, 1).getTime(), new Date(d.getFullYear(), d.getMonth() + offset + 1, 1).getTime()];
    }
    const monday = d.getDate() - ((d.getDay() + 6) % 7) + offset * 7;
    return [new Date(d.getFullYear(), d.getMonth(), monday).getTime(), new Date(d.getFullYear(), d.getMonth(), monday + 7).getTime()];
  }

  const earned = (entry) => (entry.rate ? Math.round((entry.secs / 3600) * entry.rate * 100) / 100 : 0);

  // Money is kept per currency, because different currencies can't simply be added up.
  function totals(entries, keyOf = (e) => e.task) {
    let secs = 0;
    const money = {};
    const groups = new Map();
    const add = (sums, e) => {
      if (e.rate) sums[e.currency] = Math.round(((sums[e.currency] || 0) + earned(e)) * 100) / 100;
    };
    for (const e of entries) {
      secs += e.secs;
      add(money, e);
      const key = keyOf(e);
      const group = groups.get(key) || { task: key, secs: 0, money: {}, count: 0 };
      group.secs += e.secs;
      add(group.money, e);
      group.count++;
      groups.set(key, group);
    }
    return { secs, money, tasks: [...groups.values()].sort((a, b) => b.secs - a.secs) };
  }

  // Add up amounts in several currencies as one, using rates based on the target currency.
  function convertTotal(money, target, rates) {
    let sum = 0;
    for (const [currency, amount] of Object.entries(money)) {
      const rate = currency === target ? 1 : rates[currency];
      if (!(rate > 0)) return null;
      sum += amount / rate;
    }
    return sum;
  }

  // Hours per week (or per month for long stretches), oldest first, including empty ones.
  function overTime(entries, from, to) {
    if (!entries.length) return { unit: 'week', buckets: [] };
    const first = Math.max(from, Math.min(...entries.map((e) => e.date)));
    const last = Math.min(to - 1, Math.max(...entries.map((e) => e.date)));
    const unit = last - first > 120 * 86400000 ? 'month' : 'week';
    const buckets = [];
    for (let offset = 0; ; offset++) {
      const [start, end] = period(unit, offset, first);
      if (start > last) break;
      buckets.push({ start, secs: entries.filter((e) => e.date >= start && e.date < end).reduce((sum, e) => sum + e.secs, 0) });
    }
    return { unit, buckets };
  }

  function duration(secs) {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return h ? h + 'h ' + m + 'm' : m ? m + 'm ' + (secs % 60) + 's' : secs + 's';
  }

  const day = (time) => {
    const d = new Date(time);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };

  // Text that a spreadsheet would run as a formula gets a leading apostrophe.
  const cell = (value) => {
    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };

  const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'JPY', 'CNY', 'HKD', 'SGD', 'INR', 'KRW', 'PHP',
    'MXN', 'BRL', 'ARS', 'COP', 'ZAR', 'NGN', 'KES', 'EGP', 'AED', 'SAR', 'ILS', 'TRY', 'PLN', 'SEK', 'NOK', 'DKK'];
  // Earlier versions saved a typed symbol.
  const currencyCode = (saved) => (CURRENCIES.includes(saved) ? saved : { '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR' }[saved] || 'USD');

  // When a timed session began. Sessions saved without it work it back from the end.
  const started = (e) => e.start || e.end - e.secs * 1000;
  const hhmm = (time) => {
    const d = new Date(time);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };
  const clock = (time) => new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const span = (e) => {
    if (!e.end) return '';
    // Say which day it ended if that wasn't the day it started.
    const later = new Date(e.end).toDateString() !== new Date(started(e)).toDateString()
      ? new Date(e.end).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' : '';
    return clock(started(e)) + ' to ' + later + clock(e.end);
  };

  function csv(entries, activityName = (id) => id, showMethod = true) {
    let rows = [['Date', 'Start', 'End', 'Activity', 'Subject', 'Method', 'Hours', 'Currency', 'Hourly rate', 'Amount']].concat(
      [...entries].sort((a, b) => a.date - b.date).map((e) => [day(e.date), e.end ? hhmm(started(e)) : '', e.end ? hhmm(e.end) : '', activityName(e.activity), e.task, e.method,
        (e.secs / 3600).toFixed(4), e.rate ? e.currency : '', e.rate || '', e.rate ? earned(e).toFixed(2) : '']));
    if (!showMethod) rows = rows.map((row) => row.filter((_, column) => column !== 5)); // the Method column
    return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  const DEFAULTS = [
    { id: 'work', name: 'Work', paid: true },
    { id: 'study', name: 'Study', paid: false },
    { id: 'personal', name: 'Personal', paid: false },
  ];

  // Turns whatever was saved, including the earlier two-log layout, into the current shape.
  function migrate(saved) {
    saved = saved || {};
    const currency = currencyCode(saved.currency);
    const activities = DEFAULTS.map((d) => Object.assign({ rate: null, currency }, d));
    for (const a of Array.isArray(saved.activities) ? saved.activities : []) {
      const known = activities.find((x) => x.id === a.id);
      if (known) Object.assign(known, a);
      else activities.push(Object.assign({}, a));
    }
    const entries = (Array.isArray(saved.entries) ? saved.entries : []).map((e) => {
      const activity = e.activity || (e.type === 'focus' ? { Study: 'study', Work: 'work' }[e.category] || 'personal' : 'work');
      return {
        id: e.id, activity, task: e.task || 'General', date: e.date, start: Number.isFinite(e.start) ? e.start : null, end: Number.isFinite(e.end) ? e.end : null, secs: e.secs,
        method: e.method || (e.type === 'focus' ? 'Focus timer' : 'Stopwatch'),
        rate: e.rate || null, currency: CURRENCIES.includes(e.currency) ? e.currency : currency,
      };
    });
    const range = saved.range;
    return {
      currency, activities, entries,
      subjects: Array.isArray(saved.subjects) ? saved.subjects : [],
      convert: CURRENCIES.includes(saved.convert) ? saved.convert : '',
      range: range && range.from && range.to && range.from <= range.to ? range : null,
    };
  }

  // Every subject used or added for an activity, A to Z.
  function subjectNames(data, activity, archivedToo) {
    const names = new Set(data.entries.filter((e) => e.activity === activity).map((e) => e.task));
    for (const s of data.subjects) if (s.activity === activity) names.add(s.name);
    const archived = new Set(data.subjects.filter((s) => s.activity === activity && s.archived).map((s) => s.name));
    return [...names].filter((name) => archivedToo || !archived.has(name)).sort((a, b) => a.localeCompare(b));
  }

  // Renaming onto an existing subject combines the two.
  function renameSubject(data, activity, from, to) {
    for (const e of data.entries) if (e.activity === activity && e.task === from) e.task = to;
    const mine = (name) => data.subjects.find((s) => s.activity === activity && s.name === name);
    const old = mine(from);
    if (old && mine(to)) data.subjects = data.subjects.filter((s) => s !== old);
    else if (old) old.name = to;
    return data;
  }

  // Deleting an activity keeps its time: sessions and subjects move to another one.
  function removeActivity(data, id, to) {
    for (const e of data.entries) if (e.activity === id) e.activity = to;
    const there = new Set(data.subjects.filter((s) => s.activity === to).map((s) => s.name));
    data.subjects = data.subjects.filter((s) => s.activity !== id || !there.has(s.name));
    for (const s of data.subjects) if (s.activity === id) s.activity = to;
    data.activities = data.activities.filter((a) => a.id !== id);
    return data;
  }

  // ----- Backups -----
  // mode "add" keeps yours where both have something, "update" takes the file's, "replace" drops yours.
  function mergeList(mine, theirs, key, mode) {
    if (mode === 'replace') return theirs.slice();
    const result = new Map(mine.map((x) => [key(x), x]));
    for (const x of theirs) if (mode === 'update' || !result.has(key(x))) result.set(key(x), x);
    return [...result.values()];
  }
  const mergeMap = (mine, theirs, mode) => (mode === 'replace' ? Object.assign({}, theirs)
    : mode === 'update' ? Object.assign({}, mine, theirs) : Object.assign({}, theirs, mine));

  function mergeLog(mine, theirs, mode) {
    // The same activity made on two devices has two ids, so match those by name.
    const ids = new Map();
    for (const a of theirs.activities) {
      const same = mode !== 'replace' && mine.activities.find((m) => m.name.toLowerCase() === a.name.toLowerCase());
      if (same) ids.set(a.id, same.id);
    }
    const local = (id) => ids.get(id) || id;
    const moved = (list, field) => list.map((x) => Object.assign({}, x, { [field]: local(x[field]) }));
    const keep = mode === 'add' ? mine : theirs;
    return migrate({
      currency: keep.currency, convert: keep.convert, range: keep.range,
      activities: mergeList(mine.activities, moved(theirs.activities, 'id'), (a) => a.id, mode),
      subjects: mergeList(mine.subjects, moved(theirs.subjects, 'activity'), (s) => s.activity + '|' + s.name, mode),
      entries: mergeList(mine.entries, moved(theirs.entries, 'activity'), (e) => e.id, mode),
    });
  }

  function mergeSettings(mine, theirs, mode) {
    const result = {};
    for (const name of ['custom', 'videos', 'events']) result[name] = mergeList(mine[name], theirs[name], (x) => x.id, mode);
    for (const name of ['edits', 'sounds', 'stepSounds', 'subjects']) result[name] = mergeMap(mine[name], theirs[name], mode);
    result.favorites = mergeList(mine.favorites, theirs.favorites, (id) => id, mode);
    result.volume = mode === 'add' ? mine.volume : theirs.volume;
    result.activity = mode === 'add' ? mine.activity : theirs.activity;
    return result;
  }

  // Sessions from the file that ran at the same time as different ones here. Only timed sessions can
  // be compared: "end" is when the timer stopped. Under a minute in common doesn't count.
  function overlaps(mine, theirs) {
    const have = new Set(mine.entries.map((e) => e.id));
    const timed = mine.entries.filter((e) => e.end);
    const shared = (a, b) => Math.min(a.end, b.end) - Math.max(started(a), started(b));
    return theirs.entries.filter((t) => t.end && !have.has(t.id))
      .map((t) => ({ theirs: t, mine: timed.filter((m) => shared(m, t) >= 60000) }))
      .filter((clash) => clash.mine.length)
      .sort((a, b) => a.theirs.end - b.theirs.end);
  }

  // Reads a backup file, keeping only what has the right shape. Returns null if it isn't one.
  function readBackup(text) {
    let file;
    try { file = JSON.parse(text); } catch { return null; }
    if (!file || file.app !== 'chronos' || !file.log || !file.settings) return null;
    const list = (value, ok) => (Array.isArray(value) ? value.filter((x) => x && ok(x)) : []);
    const map = (value, ok) => Object.fromEntries(Object.entries(value || {}).filter(([, v]) => ok(v)));
    const str = (v) => typeof v === 'string' && v.length > 0;
    const num = (v) => Number.isFinite(v);
    const named = (x) => str(x.id) && str(x.name);
    const steps = (x) => Array.isArray(x.steps) && x.steps.length > 0 && x.steps.every((s) => s && str(s.name) && num(s.secs) && s.secs > 0);
    const s = file.settings;
    const log = migrate({
      currency: file.log.currency, convert: file.log.convert, range: file.log.range,
      activities: list(file.log.activities, named),
      subjects: list(file.log.subjects, (x) => str(x.activity) && str(x.name)),
      entries: list(file.log.entries, (e) => str(e.id) && str(e.activity) && num(e.date) && num(e.secs) && e.secs > 0),
    });
    return {
      saved: num(file.saved) ? file.saved : null,
      log,
      settings: {
        custom: list(s.custom, (t) => named(t) && steps(t) && num(t.repeat) && (t.kind === 'main' || t.kind === 'reminder'))
          .map((t) => Object.assign({}, t, { category: 'custom', desc: str(t.desc) ? t.desc : '' })),
        videos: list(s.videos, (v) => named(v) && /^yt-[\w-]+$/.test(v.id)),
        events: list(s.events, (e) => named(e) && num(e.at) && num(e.before)),
        edits: map(s.edits, (t) => t && str(t.name) && steps(t) && num(t.repeat)),
        sounds: map(s.sounds, str), stepSounds: map(s.stepSounds, str), subjects: map(s.subjects, str),
        favorites: list(s.favorites, str),
        volume: num(s.volume) ? s.volume : 70,
        activity: str(s.activity) ? s.activity : 'study',
      },
    };
  }

  const api = { span, overlaps, mergeLog, mergeSettings, readBackup, removeActivity, period, earned, totals, overTime, duration, day, csv, currencyCode, convertTotal, migrate, subjectNames, renameSubject, onRename: () => {} };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }

  // ---------- Page ----------
  const KEY = 'ultimate-timer-log';
  const $ = (id) => document.getElementById(id);
  const NEW = '__new';

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }
  const option = ([value, textContent]) => el('option', { value, textContent });

  function load() {
    try {
      return migrate(JSON.parse(localStorage.getItem(KEY)));
    } catch {
      return migrate(null);
    }
  }

  // Returns false if the browser refused to save.
  function store(data, key = KEY) {
    try {
      localStorage.setItem(key, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  function change(edit) {
    const data = load();
    edit(data);
    return store(data);
  }

  const activities = () => load().activities;
  const activity = (id, data = load()) => data.activities.find((a) => a.id === id) || data.activities[0];
  const nameOf = (id) => activity(id).name;

  function addSubject(activityId, name) {
    change((data) => {
      if (!subjectNames(data, activityId, true).includes(name)) data.subjects.push({ activity: activityId, name });
    });
  }

  // A subject menu with a "new subject" choice that reveals a text box.
  function fillSubjects(select, input, activityId, value) {
    const names = subjectNames(load(), activityId);
    if (value && !names.includes(value)) names.push(value);
    select.replaceChildren(...[['', 'No subject'], ...names.map((n) => [n, n]), [NEW, '+ New subject…']].map(option));
    select.value = value || '';
    input.hidden = true;
    input.value = '';
    select.onchange = () => {
      input.hidden = select.value !== NEW;
      if (!input.hidden) input.focus();
    };
  }

  // ----- Filters and period -----
  let pick = { activity: '', task: '' }; // '' means all
  let kind = 'week';
  let offset = 0;
  let limit = 30;
  let editing = null;
  let confirming = null;

  const money = (amount, currency = load().currency) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);

  // Exchange rates: fetched only when a conversion is chosen, and kept for a day.
  // Only the currency code is sent, never your amounts or tasks.
  const RATES_KEY = 'ultimate-timer-rates';

  async function rates(base) {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(RATES_KEY)); } catch { /* fetch again */ }
    if (kept && kept.base !== base) kept = null;
    if (kept && Date.now() - kept.fetched < 24 * 3600000) return kept;
    try {
      const reply = await fetch('https://open.er-api.com/v6/latest/' + base);
      const body = await reply.json();
      if (!reply.ok || body.result !== 'success') throw new Error('no rates');
      const fresh = { base, fetched: Date.now(), updated: body.time_last_update_unix * 1000, rates: body.rates };
      store(fresh, RATES_KEY);
      return fresh;
    } catch (error) {
      if (kept) return kept; // older rates, shown with their date
      throw error;
    }
  }

  let asked = 0;

  // "$60.00 + €45.00"
  const amounts = (sums) => Object.entries(sums).map(([currency, amount]) => money(amount, currency)).join(' + ');

  async function renderConverted(sums) {
    const mine = ++asked;
    const { convert } = load();
    const active = Boolean(convert) && Object.keys(sums).some((currency) => currency !== convert);
    $('log-rate-note').hidden = !active;
    $('log-converted').textContent = active ? 'Getting the rate…' : '';
    if (!active) return;
    try {
      const data = await rates(convert);
      if (mine !== asked) return; // something changed while waiting
      const total = convertTotal(sums, convert, data.rates);
      if (total === null) throw new Error('no rate');
      $('log-converted').textContent = '≈ ' + money(total, convert) + ' (rate from ' +
        new Date(data.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ')';
    } catch {
      if (mine === asked) $('log-converted').textContent = "Couldn't get exchange rates. Check your connection and try again.";
    }
  }

  const subjectInfo = (data) => (pick.task ? data.subjects.find((s) => s.activity === pick.activity && s.name === pick.task) : null);
  const classDates = (data) => {
    const info = subjectInfo(data);
    return info && info.from && info.to && info.from <= info.to ? { from: info.from, to: info.to } : null;
  };

  function bounds(data) {
    if (kind === 'all') return [-8.64e15, 8.64e15];
    if (kind === 'class') return period('custom', 0, 0, classDates(data));
    return period(kind, offset, Date.now(), data.range);
  }

  const matches = (e) => (!pick.activity || e.activity === pick.activity) && (!pick.task || e.task === pick.task);

  function shown(data = load()) {
    const [from, to] = bounds(data);
    return data.entries.filter((e) => matches(e) && e.date >= from && e.date < to).sort((a, b) => b.date - a.date);
  }

  const format = (time, options) => new Date(time).toLocaleDateString(undefined, options);
  const short = { month: 'short', day: 'numeric' };
  const dated = { month: 'short', day: 'numeric', year: 'numeric' }; // a log can span several years

  function periodLabel(data) {
    if (kind === 'all') return 'All dates';
    const [from, to] = bounds(data);
    if (kind === 'month') return format(from, { month: 'long', year: 'numeric' });
    return format(from, dated) + ' to ' + format(to - 1, dated);
  }

  const groupLines = (groups) => groups.map((g) => el('li', {},
    el('span', { textContent: g.task + ' (' + g.count + ')' }),
    el('b', { textContent: duration(g.secs) + (amounts(g.money) ? ', ' + amounts(g.money) : '') })));

  function renderSubjectTools(data) {
    const box = $('log-subject-tools');
    box.hidden = !pick.task;
    if (!pick.task) return;
    const info = subjectInfo(data) || {};
    $('s-title').textContent = pick.task;
    $('s-from').value = info.from || '';
    $('s-to').value = info.to || '';
    $('s-archived').checked = Boolean(info.archived);
    $('s-name').value = pick.task;
  }

  function saveSubject(values) {
    change((data) => {
      let info = subjectInfo(data);
      if (!info) data.subjects.push(info = { activity: pick.activity, name: pick.task });
      Object.assign(info, values);
    });
  }

  function render() {
    const data = load();
    if (kind === 'class' && !classDates(data)) kind = 'all';
    const [from, to] = bounds(data);
    const entries = shown(data);
    const sum = totals(entries);

    $('log-activity').replaceChildren(...[['', 'All activities'], ...data.activities.map((a) => [a.id, a.name])].map(option));
    $('log-activity').value = pick.activity;
    // Current subjects first, then archived ones under their own heading.
    const archived = data.subjects.filter((s) => s.archived);
    const isArchived = (activityId, name) => archived.some((s) => s.activity === activityId && s.name === name);
    const names = pick.activity ? subjectNames(data, pick.activity, true) : [];
    const oldNames = names.filter((n) => isArchived(pick.activity, n));
    $('log-subject').replaceChildren(...[['', 'All subjects'], ...names.filter((n) => !oldNames.includes(n)).map((n) => [n, n])].map(option));
    if (oldNames.length) $('log-subject').append(el('optgroup', { label: 'Archived' }, ...oldNames.map((n) => option([n, n]))));
    $('log-subject').value = pick.task;
    $('log-subject-label').hidden = !pick.activity;

    for (const name of ['week', 'month', 'custom', 'class', 'all']) $('log-' + name).setAttribute('aria-pressed', String(kind === name));
    $('log-class').hidden = !classDates(data);
    $('log-prev').hidden = $('log-next').hidden = kind === 'all' || kind === 'class';
    $('log-range').hidden = kind !== 'custom';
    if (kind === 'custom') {
      // Show the dates for the period on screen, including after using the arrows.
      $('log-from').value = day(from);
      $('log-to').value = day(to - 1);
    }
    $('log-period').textContent = periodLabel(data);
    $('log-hours').textContent = duration(sum.secs);
    $('log-count').textContent = entries.length;

    const paid = (pick.activity && activity(pick.activity, data).paid) || Object.keys(sum.money).length > 0;
    for (const node of document.querySelectorAll('#log .money-only')) node.hidden = !paid;
    $('log-money').textContent = amounts(sum.money) || money(0);
    $('log-convert').value = data.convert;
    renderConverted(sum.money);
    if (!paid) $('log-rate-note').hidden = true;

    renderSubjectTools(data);
    const all = !pick.activity;
    $('log-tasks-title').textContent = pick.task ? 'Total' : all ? 'By activity' : 'By subject';
    // In the subject breakdown, archived ones are added together so the total still adds up.
    const split = !all && !pick.task;
    const old = split ? entries.filter((e) => isArchived(e.activity, e.task)) : [];
    const rest = split ? entries.filter((e) => !isArchived(e.activity, e.task)) : entries;
    const lines = groupLines(totals(rest, all ? (e) => activity(e.activity, data).name : (e) => e.task).tasks);
    if (old.length) lines.push(...groupLines(totals(old, () => 'Archived subjects').tasks));
    $('log-tasks').replaceChildren(...lines);
    $('log-methods').replaceChildren(...groupLines(totals(entries, (e) => e.method).tasks));

    const time = overTime(entries, from, to);
    const most = Math.max(1, ...time.buckets.map((b) => b.secs));
    $('log-over-title').textContent = time.unit === 'month' ? 'By month' : 'By week';
    $('log-over').replaceChildren(...time.buckets.map((b) => {
      const bar = el('i', {});
      bar.style.width = (b.secs / most) * 100 + '%';
      return el('li', {},
        el('span', { textContent: time.unit === 'month' ? format(b.start, { month: 'short', year: 'numeric' }) : 'Week of ' + format(b.start, short) }),
        el('div', {}, bar), el('b', { textContent: duration(b.secs) }));
    }));

    $('log-empty').hidden = entries.length > 0;
    $('log-entries').replaceChildren(...entries.slice(0, limit).map((e) => el('li', {},
      el('span', { textContent: [format(e.date, dated), span(e), all ? activity(e.activity, data).name : '', e.task, e.method, duration(e.secs),
        e.rate ? money(earned(e), e.currency) + ' at ' + money(e.rate, e.currency) + '/h' : ''].filter(Boolean).join(' · ') }),
      el('button', { type: 'button', textContent: 'Edit', onclick: () => open({ entry: e }) }),
      el('button', { type: 'button', textContent: confirming === e.id ? 'Confirm delete' : 'Delete', onclick: () => {
        if (confirming !== e.id) confirming = e.id;
        else {
          change((d) => { d.entries = d.entries.filter((other) => other.id !== e.id); });
          confirming = null;
        }
        render();
      } }))));
    $('log-more').hidden = entries.length <= limit;
  }

  // ----- The session form -----
  // Activity decides whether money is asked for, and which subjects are offered.
  function showActivity(subject, rate, currency) {
    const a = activity($('e-activity').value);
    for (const node of document.querySelectorAll('.e-money')) node.hidden = !a.paid;
    fillSubjects($('e-task'), $('e-new'), a.id, subject);
    $('e-rate').value = (rate !== undefined ? rate : a.rate) || '';
    $('e-currency').value = currency || a.currency || load().currency;
  }

  // Opens the form for a saved entry, a session from a timer, or a blank one.
  function open({ entry, session, title, onSaved, onDiscard, onCancel } = {}) {
    const data = load();
    const secs = entry ? entry.secs : session ? session.secs : 0;
    const source = entry || Object.assign({ activity: pick.activity || data.activities[0].id, task: pick.task, method: 'Added by hand' },
      session, { date: (session && session.start) || Date.now() - secs * 1000 });
    editing = { id: entry && entry.id, method: source.method, start: source.start, end: source.end, secs, onSaved, onDiscard, onCancel };
    $('e-title').textContent = session ? title || 'Finish session' : entry ? 'Edit session' : 'Add session';
    $('e-activity').replaceChildren(...data.activities.map((a) => [a.id, a.name]).map(option));
    $('e-activity').value = activity(source.activity, data).id;
    showActivity(source.task, entry ? entry.rate : undefined, entry ? entry.currency : undefined);
    $('e-date').value = day(source.date);
    $('e-hours').value = Math.floor(secs / 3600);
    $('e-mins').value = Math.floor((secs % 3600) / 60);
    $('e-secs').value = secs % 60;
    $('e-discard').hidden = !onDiscard;
    $('e-error').textContent = '';
    $('entry').showModal();
  }

  function submit(event) {
    const task = ($('e-task').value === NEW ? $('e-new').value.trim() : $('e-task').value) || 'General';
    const secs = Number($('e-hours').value) * 3600 + Number($('e-mins').value) * 60 + Number($('e-secs').value);
    const [y, m, d] = $('e-date').value.split('-').map(Number);
    const fail = (text) => { event.preventDefault(); $('e-error').textContent = text; };
    if (!y || secs < 1) return fail('Enter a date and at least 1 second.');
    if ($('e-date').value > day(Date.now())) return fail("That date hasn't happened yet.");
    const data = load();
    const a = activity($('e-activity').value, data);
    // The time of day only still applies if the date wasn't moved.
    const end = editing.end && [day(editing.end), day(started(editing))].includes($('e-date').value)
      ? editing.end : null;
    // A length longer than the gap between them can't belong to that start time.
    const start = end && editing.start && end - editing.start >= secs * 1000 - 1000 ? editing.start : null;
    const item = { start, end,
      id: editing.id || Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      activity: a.id, task, secs, method: editing.method,
      date: new Date(y, m - 1, d, 12).getTime(),
      rate: a.paid && Number($('e-rate').value) > 0 ? Number($('e-rate').value) : null,
      currency: $('e-currency').value,
    };
    data.entries = data.entries.filter((e) => e.id !== item.id).concat(item);
    // Keep the form (and the timer) as they are if the session couldn't be saved.
    if (!store(data)) return fail("Your browser couldn't save this. Its storage may be full or turned off.");
    const done = editing.onSaved;
    editing = null;
    render();
    // Run after the form has closed, because the next step may open it again.
    if (done) setTimeout(() => done(item));
  }

  function finish(callback) {
    const action = editing && editing[callback];
    editing = null;
    $('entry').close();
    if (action) setTimeout(action);
  }

  // ----- Activities -----
  let onActivities = null;

  function activityRow(a) {
    const name = el('input', { value: a.name, maxLength: 30, required: true, ariaLabel: 'Activity name' });
    const paid = el('input', { type: 'checkbox', checked: a.paid });
    const rate = el('input', { type: 'number', min: 0, step: '0.01', value: a.rate || '', placeholder: 'Hourly rate', ariaLabel: 'Hourly rate' });
    const currency = el('select', { ariaLabel: 'Currency' }, ...[...$('log-currency').options].map((o) => o.cloneNode(true)));
    currency.value = a.currency || load().currency;
    const money = el('span', { className: 'row' }, rate, currency);
    money.hidden = !a.paid;
    paid.onchange = () => { money.hidden = !paid.checked; };
    const settings = el('span', { className: 'row' }, name, el('label', {}, paid, ' Paid'), money);
    const row = el('li', {}, settings);
    let moveTo = null;
    row.read = () => ({ id: a.id, moveTo, name: name.value.trim() || a.name, paid: paid.checked, rate: Number(rate.value) || null, currency: currency.value });
    // Work, Study and Personal stay; the ones you added can go.
    if (!DEFAULTS.some((d) => d.id === a.id)) {
      const count = load().entries.filter((e) => e.activity === a.id).length;
      const text = el('span', {});
      const target = el('select', { ariaLabel: 'Move its sessions to' }, ...DEFAULTS.map((d) => option([d.id, activity(d.id).name])));
      target.value = 'personal';
      target.onchange = () => { moveTo = target.value; };
      const asking = el('span', { className: 'row', hidden: true }, text, target,
        el('button', { type: 'button', textContent: 'Keep it', onclick: () => mark(false) }));
      const remove = el('button', { type: 'button', textContent: 'Delete', onclick: () => {
        if (!load().activities.some((x) => x.id === a.id)) return row.remove(); // added just now, never saved
        mark(true);
      } });
      const mark = (on) => {
        moveTo = on ? target.value : null;
        text.textContent = 'Delete ' + a.name + (count ? '? Move its ' + count + (count === 1 ? ' session' : ' sessions') + ' to' : ' when you press Save.');
        target.hidden = !count;
        asking.hidden = !on;
        settings.hidden = on;
        name.disabled = on; // so a blank name can't block Save
      };
      settings.append(remove);
      row.append(asking);
    }
    return row;
  }

  function manageActivities(done) {
    onActivities = done;
    $('a-list').replaceChildren(...activities().map(activityRow));
    $('activities').showModal();
  }

  // ----- Export -----
  function download(entries, showMethod) {
    // The leading mark tells spreadsheet programs the file is UTF-8.
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv(entries, nameOf, showMethod)], { type: 'text/csv' }));
    el('a', { href: url, download: 'log-' + day(Date.now()) + '.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Leaves columns out of a table by their headings.
  const withoutColumns = (skip, heads, rows) => [heads.filter((name) => !skip.includes(name)),
    rows.map((row) => row.filter((_, column) => !skip.includes(heads[column])))];

  // ----- What goes in the file -----
  const subjectKey = (e) => JSON.stringify([e.activity, e.task]);
  const chosen = (data) => ($('x-range').value === 'all' ? data.entries.filter(matches) : shown(data));

  // A tick box for each subject and method among the chosen sessions. Unticked ones stay unticked.
  function fillChoices() {
    const data = load();
    const entries = chosen(data);
    const fill = (id, keyOf, labelOf) => {
      const off = new Set(unticked(id));
      const items = [...new Map(entries.map((e) => [keyOf(e), labelOf(e)]))].sort((a, b) => a[1].localeCompare(b[1]));
      $(id).replaceChildren(...items.map(([value, label]) =>
        el('label', {}, el('input', { type: 'checkbox', value, checked: !off.has(value) }), ' ' + label)));
    };
    fill('x-subjects', subjectKey, (e) => activity(e.activity, data).name + ': ' + e.task);
    fill('x-methods', (e) => e.method, (e) => e.method);
    showAll('subjects');
    showAll('methods');
  }
  // The "All" box is ticked, empty or half-ticked to match the list under it.
  function showAll(name) {
    const boxes = [...$('x-' + name).querySelectorAll('input')];
    const on = boxes.filter((box) => box.checked).length;
    $('x-all-' + name).checked = on > 0 && on === boxes.length;
    $('x-all-' + name).indeterminate = on > 0 && on < boxes.length;
  }
  const unticked = (id) => [...$(id).querySelectorAll('input:not(:checked)')].map((box) => box.value);

  // The PDF is made by printing this report with the browser's "Save as PDF".
  function print(entries, label, showMethod) {
    const sum = totals(entries);
    const table = (heads, rows) => el('table', {},
      el('thead', {}, el('tr', {}, ...heads.map((textContent) => el('th', { textContent })))),
      el('tbody', {}, ...rows.map((row) => el('tr', {}, ...row.map((textContent) => el('td', { textContent }))))));
    const summary = (heading, keyOf) => [el('h2', { textContent: 'By ' + heading.toLowerCase() }),
      table([heading, 'Time', 'Amount'], totals(entries, keyOf).tasks.map((g) => [g.task, duration(g.secs), amounts(g.money)]))];
    const title = [pick.activity ? nameOf(pick.activity) : 'All activities', pick.task, label].filter(Boolean).join(', ');
    $('report').replaceChildren(
      el('h1', { textContent: 'Log: ' + title }),
      el('p', { textContent: 'Total time: ' + duration(sum.secs) + '.' + (amounts(sum.money) ? ' Earned: ' + amounts(sum.money) + '.' : '') }),
      ...summary('Subject', (e) => nameOf(e.activity) + ': ' + e.task),
      ...(showMethod ? summary('Method', (e) => e.method) : []),
      el('h2', { textContent: 'Sessions' }),
      table(...withoutColumns([showMethod ? '' : 'Method', entries.some((e) => e.end) ? '' : 'When'],
        ['Date', 'When', 'Activity', 'Subject', 'Method', 'Time', 'Amount'], [...entries].sort((a, b) => a.date - b.date).map((e) =>
        [day(e.date), span(e), nameOf(e.activity), e.task, e.method, duration(e.secs), e.rate ? money(earned(e), e.currency) : '']))));
    document.body.classList.add('printing');
    document.title = 'log-' + day(Date.now()); // the suggested file name
    window.print();
  }

  function exportLog(event) {
    const all = $('x-range').value === 'all';
    const data = load();
    const noSubject = new Set(unticked('x-subjects'));
    const noMethod = new Set(unticked('x-methods'));
    const entries = chosen(data).filter((e) => !noSubject.has(subjectKey(e)) && !noMethod.has(e.method));
    const showMethod = $('x-show-method').checked;
    if (!entries.length) {
      event.preventDefault();
      $('x-error').textContent = 'There is nothing to export for that choice.';
      return;
    }
    const type = $('x-format').value;
    $('export').close();
    if (type !== 'pdf') {
      download(entries, showMethod);
      $('log-note').textContent = 'Spreadsheet file downloaded.';
    }
    if (type !== 'csv') print(entries, all ? 'All dates' : periodLabel(data), showMethod);
  }

  function init() {
    const names = Intl.DisplayNames ? new Intl.DisplayNames(undefined, { type: 'currency' }) : null;
    $('log-currency').replaceChildren(...CURRENCIES.map((code) => option([code, code + (names ? ' · ' + names.of(code) : '')])));
    const copies = () => [...$('log-currency').options].map((o) => o.cloneNode(true));
    $('e-currency').replaceChildren(...copies());
    $('log-convert').replaceChildren(option(['', 'No conversion']), ...copies());
    $('log-convert').onchange = () => { change((d) => { d.convert = $('log-convert').value; }); render(); };

    const view = (nextKind, nextOffset = 0) => {
      kind = nextKind;
      offset = nextOffset;
      limit = 30;
      confirming = null;
      $('log-note').textContent = '';
      render();
    };
    $('log-week').onclick = () => view('week');
    $('log-month').onclick = () => view('month');
    $('log-class').onclick = () => view('class');
    $('log-all').onclick = () => view('all');
    $('log-custom').onclick = () => {
      if (!load().range) {
        const [from, to] = period('week', 0, Date.now());
        change((d) => { d.range = { from: day(from), to: day(to - 1) }; });
      }
      view('custom');
    };
    const setRange = () => {
      const range = { from: $('log-from').value, to: $('log-to').value };
      if (!range.from || !range.to || range.from > range.to) {
        $('log-range-error').textContent = 'The "From" day must be on or before the "To" day.';
        return;
      }
      $('log-range-error').textContent = '';
      change((d) => { d.range = range; });
      view('custom');
    };
    $('log-from').onchange = setRange;
    $('log-to').onchange = setRange;
    $('log-prev').onclick = () => view(kind, offset - 1);
    $('log-next').onclick = () => view(kind, offset + 1);
    $('log-more').onclick = () => { limit += 50; render(); };

    $('log-activity').onchange = () => { pick = { activity: $('log-activity').value, task: '' }; view(kind === 'class' ? 'all' : kind, offset); };
    $('log-subject').onchange = () => {
      pick.task = $('log-subject').value;
      // A subject with saved dates opens on them.
      view(classDates(load()) ? 'class' : kind === 'class' ? 'all' : kind, offset);
    };
    const dates = () => { saveSubject({ from: $('s-from').value, to: $('s-to').value }); view(classDates(load()) ? 'class' : 'all'); };
    $('s-from').onchange = dates;
    $('s-to').onchange = dates;
    $('s-archived').onchange = () => { saveSubject({ archived: $('s-archived').checked }); render(); };
    $('s-rename').onclick = () => {
      const next = $('s-name').value.trim();
      if (!next || next === pick.task) return;
      const combined = subjectNames(load(), pick.activity, true).includes(next);
      const before = pick.task;
      change((d) => { renameSubject(d, pick.activity, before, next); });
      api.onRename(pick.activity, before, next);
      pick.task = next;
      view(kind, offset);
      $('log-note').textContent = combined ? 'Combined with ' + next + '.' : 'Renamed.';
    };

    $('log-add').onclick = () => open();
    $('log-export').onclick = () => {
      $('x-error').textContent = '';
      $('x-show-method').checked = true;
      $('x-subjects').replaceChildren();
      $('x-methods').replaceChildren();
      fillChoices();
      $('export').showModal();
    };
    $('x-range').onchange = fillChoices;
    for (const name of ['subjects', 'methods']) {
      $('x-all-' + name).onchange = () => {
        for (const box of $('x-' + name).querySelectorAll('input')) box.checked = $('x-all-' + name).checked;
      };
      $('x-' + name).onchange = () => showAll(name);
    }
    $('x-cancel').onclick = () => $('export').close();
    $('export-form').onsubmit = exportLog;
    // Phones can return from print() early, so the report stays ready until the next tap.
    document.addEventListener('pointerdown', () => document.body.classList.remove('printing'));
    $('log-currency').onchange = () => { change((d) => { d.currency = $('log-currency').value; }); render(); };

    $('e-activity').onchange = () => showActivity('');
    $('entry-form').onsubmit = submit;
    $('e-cancel').onclick = () => finish('onCancel');
    $('e-discard').onclick = () => finish('onDiscard');
    $('entry').addEventListener('cancel', (event) => { event.preventDefault(); finish('onCancel'); }); // the Escape key

    const readRows = () => [...$('a-list').children].map((row) => row.read());
    $('a-add').onclick = () => {
      const row = activityRow({ id: 'a' + Date.now(), name: '', paid: false });
      $('a-list').append(row);
      row.querySelector('input').focus();
    };
    $('activities-form').onsubmit = () => {
      const rows = readRows().filter((a) => a.name);
      // Two activities with one name couldn't be told apart, so the second gets a number.
      const taken = new Set();
      for (const a of rows) {
        let name = a.name;
        for (let n = 2; taken.has(name.toLowerCase()); n++) name = a.name + ' ' + n;
        a.name = name;
        taken.add(name.toLowerCase());
      }
      change((d) => {
        d.activities = rows.map(({ moveTo, ...a }) => a);
        for (const a of rows) if (a.moveTo) removeActivity(d, a.id, a.moveTo);
      });
      if (rows.some((a) => a.moveTo && a.id === pick.activity)) pick = { activity: '', task: '' };
      render();
      if (onActivities) setTimeout(onActivities);
    };
    $('a-cancel').onclick = () => $('activities').close();
  }

  // The saved log, for backups. "restore" returns false if the browser couldn't save.
  // "drop" holds the ids of overlapping sessions you chose not to keep, on each side.
  function restore(theirs, mode, drop) {
    const without = (log, ids) => Object.assign({}, log, { entries: log.entries.filter((e) => !ids || !ids.has(e.id)) });
    return store(mergeLog(without(load(), drop && drop.mine), without(theirs, drop && drop.theirs), mode));
  }

  const clear = () => change((data) => { data.entries = []; data.subjects = []; });

  root.TimeLog = Object.assign(api, { data: load, restore, clear, init, render, open, activities, activity, subjects: (id) => subjectNames(load(), id), addSubject, fillSubjects, manageActivities, NEW });
})(this);
