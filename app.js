(function () {
  'use strict';

  const E = window.Engine;
  const S = window.Sounds;
  const V = window.Video;
  const $ = (id) => document.getElementById(id);
  const KEY = 'ultimate-timer';
  const TABS = [['favorites', 'Favorites'], ['focus', 'Focus'], ['health', 'Health'], ['exercise', 'Exercise'], ['breathing', 'Breathing'], ['custom', 'Custom']];

  // ---------- Saved state ----------
  const saved = (() => {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
  })();
  const state = Object.assign(
    { favorites: [], custom: [], sounds: {}, volume: 70, selected: 'pomodoro', soundTarget: 'pomodoro', tab: null, main: null, reminders: [], awake: false, seenGuide: false, videos: [], stepSounds: {}, events: [], activity: 'study', subjects: {}, edits: {} },
    saved
  );
  state.reminders = state.reminders.filter((r) => r.timer.id !== 'quick');
  state.tab = state.tab || (state.favorites.length ? 'favorites' : 'focus');

  let wiping = false; // set while erasing, so nothing gets saved again on the way out

  function save() {
    if (wiping) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      status("Your browser isn't saving settings, so they'll be lost when you close the page.");
    }
  }

  // Built-in timers, with any changes you've made to them.
  const presets = () => E.PRESETS.map((t) => (state.edits[t.id] ? Object.assign({}, t, state.edits[t.id]) : t));
  const allTimers = () => presets().concat(state.custom);
  // True for a built-in timer (or a running copy of one) whose settings aren't the original ones.
  const isEdited = (t) => {
    const original = E.PRESETS.find((p) => p.id === t.id);
    return Boolean(original) && (t.name !== original.name || t.repeat !== original.repeat ||
      JSON.stringify(t.steps) !== JSON.stringify(original.steps));
  };
  const EDITED = 'Edited, not the default';
  const find = (id) => allTimers().find((t) => t.id === id);
  const EVENTS = { id: 'events', name: 'Events', steps: [{ name: 'Reminder' }, { name: 'Event time' }], repeat: 0 };
  const selected = () => find(state.selected) || presets()[0];
  const runs = () => (state.main ? [state.main] : []).concat(state.reminders);
  // The timer the sound menu applies to: the last one clicked, reminders included.
  const soundTimer = () => (state.soundTarget === EVENTS.id ? EVENTS : find(state.soundTarget) || selected());
  const soundFor = (id) => state.sounds[id] || 'bell';
  const volume = () => state.volume / 100;
  const stepKey = (id, step) => id + '|' + step;
  const soundForStep = (id, step) => state.stepSounds[stepKey(id, step)] || soundFor(id);

  // Shown on the page and in the sounds window, whichever is in front.
  function status(text) {
    $('status').textContent = text;
    $('s-status').textContent = text;
  }

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  // ---------- Cards and tabs ----------
  function renderPicker() {
    $('tabs').replaceChildren(...TABS.map(([id, label]) => {
      const button = el('button', { type: 'button', textContent: label, onclick: () => {
        state.tab = state.tab === id ? 'closed' : id; // clicking the open tab again hides its timers
        save();
        renderPicker();
      } });
      button.setAttribute('aria-pressed', String(state.tab === id));
      button.setAttribute('aria-expanded', String(state.tab === id));
      return button;
    }));

    const shown = allTimers().filter((t) =>
      state.tab === 'favorites' ? state.favorites.includes(t.id) : t.category === state.tab);
    const cards = shown.map((t) => {
      const fav = state.favorites.includes(t.id);
      const active = t.kind === 'reminder' ? state.reminders.some((r) => r.timer.id === t.id) : t.id === state.selected;
      const pick = el('button', { type: 'button', className: 'pick', onclick: () => choose(t) },
        el('span', { textContent: t.name }), el('small', { textContent: t.desc }),
        ...(isEdited(t) ? [el('small', { className: 'edited', textContent: EDITED })] : []));
      const star = el('button', { type: 'button', className: 'star', textContent: fav ? '★' : '☆', onclick: () => {
        state.favorites = fav ? state.favorites.filter((id) => id !== t.id) : state.favorites.concat(t.id);
        save();
        renderPicker();
      } });
      star.setAttribute('aria-label', (fav ? 'Remove from favorites: ' : 'Add to favorites: ') + t.name);
      return el('div', { className: 'card' + (active ? ' selected' : '') }, pick, star);
    });
    if (!cards.length) {
      cards.push(el('p', { className: 'muted', textContent: state.tab === 'favorites' ? 'Star a timer to keep it here.' : 'No custom timers yet.' }));
    }
    if (state.tab === 'custom') cards.push(el('button', { type: 'button', textContent: 'New timer', onclick: () => openBuilder() }));
    $('cards').replaceChildren(...(state.tab === 'closed' ? [] : cards));
    $('cards').hidden = state.tab === 'closed';
  }

  function choose(t) {
    state.soundTarget = t.id;
    if (isFocus(t)) dropIdleFocus(t.id);
    if (t.kind === 'main') {
      // A stopped timer with nothing to lose makes way for the one just picked.
      const old = state.main;
      if (old && old.timer.id !== t.id && !atRisk(old)) {
        state.main = null;
        if (old.timer.kind === 'reminder') state.reminders.push(old);
      }
      state.selected = t.id;
      const twin = state.reminders.find((r) => r.timer.id === t.id);
      if (twin && (!state.main || state.main.done)) takeFromList(twin);
    } else if (!runs().some((r) => r.timer.id === t.id)) {
      const run = waiting(t);
      state.reminders.push(run);
      changed();
      return offerStart(run);
    }
    changed();
  }

  // ---------- Joining timers that are already running ----------
  let joining = null;
  const isRunning = (run) => !run.done && run.pausedAt === null;

  // Asks how a newly added timer should join, if anything else is running.
  function offerStart(run) {
    const others = runs().filter((r) => r !== run && isRunning(r));
    if (!others.length) return;
    // In step with the clock's timer, or else the first one alongside. A stopwatch can't be backdated.
    const lead = others[0];
    const gone = E.elapsed(lead, Date.now());
    const first = run.timer.steps[0].secs * 1000;
    const canSync = !run.timer.flow && gone < first;
    joining = { run, lead };
    $('add-title').textContent = 'Start ' + run.timer.name + ' too?';
    $('add-sync').hidden = !canSync;
    $('add-sync').textContent = 'In step with ' + lead.timer.name + (canSync ? ' (' + E.format(first - gone, true) + ' left)' : '');
    $('add-now').textContent = run.timer.flow ? 'Start now' : 'Start now from ' + E.format(first);
    $('add-dialog').showModal();
  }

  function join(inStep) {
    const { run, lead } = joining;
    $('add-dialog').close();
    unlockSound();
    const now = Date.now();
    E.resume(run, now);
    if (inStep) run.stepStart = now - E.elapsed(lead, now);
    changed();
  }
  $('add-sync').onclick = () => join(true);
  $('add-now').onclick = () => join(false);
  $('add-later').onclick = () => $('add-dialog').close();
  const dontAdd = () => {
    state.reminders = state.reminders.filter((r) => r !== joining.run);
    $('add-dialog').close();
    changed();
  };
  $('add-cancel').onclick = dontAdd;
  $('add-dialog').addEventListener('cancel', (event) => { event.preventDefault(); dontAdd(); }); // the Escape key

  // ---------- Controls ----------
  function unlockSound() {
    S.unlock().then(showResume, showResume);
  }

  function showResume() {
    $('resume').hidden = S.ready() || !(runs().some((r) => !r.done && r.pausedAt === null) || state.events.some((e) => !e.done));
  }

  // An added timer waits, paused at its full length, until it's started.
  function waiting(timer) {
    const now = Date.now();
    const run = E.createRun(find(timer.id) || timer, now);
    E.pause(run, now);
    return run;
  }
  const notStarted = (run) => run.pausedAt !== null && run.pausedAt === run.stepStart && run.index === 0 && run.cycle === 1;

  // Only one focus timer at a time, on the clock or in the list. Health reminders can stack.
  const isFocus = (t) => t.category === 'focus';
  const busyFocus = (id) => runs().find((r) => isFocus(r.timer) && r.timer.id !== id && !r.done && !notStarted(r));

  // Focus timers that haven't started (or have finished, with nothing left to save) make way for a new one.
  function dropIdleFocus(keepId) {
    const idle = (r) => isFocus(r.timer) && r.timer.id !== keepId && (notStarted(r) || (r.done && !canSave(r)));
    state.reminders = state.reminders.filter((r) => !idle(r));
    if (state.main && idle(state.main)) state.main = null;
  }

  // The panel shows the running main timer, or a preview of the selected one.
  const mainIsSelected = () => state.main && state.main.timer.id === state.selected;

  function startPause() {
    unlockSound();
    const now = Date.now();
    const run = state.main;
    const t = selected();
    if (!run || run.done) {
      if (isFocus(t)) {
        if (busyFocus(t.id)) return;
        dropIdleFocus(t.id);
      }
      state.main = E.createRun(t, now);
    } else if (run.pausedAt === null) {
      E.pause(run, now);
    } else {
      E.resume(run, now);
    }
    changed();
  }

  function takeFromList(run) {
    state.reminders = state.reminders.filter((r) => r !== run);
    state.main = run;
    state.selected = run.timer.id;
  }

  // Whatever was on the clock swaps into the list, so nothing is lost.
  function moveToClock(run) {
    const old = state.main && !state.main.done ? state.main : null;
    const at = state.reminders.indexOf(run);
    takeFromList(run);
    if (old) state.reminders.splice(at, 0, old);
    changed();
    $('panel').scrollIntoView({ block: 'nearest' });
  }

  $('start').onclick = startPause;
  $('start-all').onclick = () => {
    unlockSound();
    const now = Date.now();
    if (state.main && !state.main.done) E.resume(state.main, now);
    else if (state.selected) {
      // If the clock's timer is also in the list, move that one up instead of running two.
      // Another focus timer in the list takes the place of a focus timer that was only previewed.
      const twin = listed(selected()) || (isFocus(selected()) && state.reminders.find((r) => isFocus(r.timer)));
      if (twin) takeFromList(twin);
      else state.main = E.createRun(selected(), now);
      E.resume(state.main, now);
    }
    state.reminders.forEach((r) => E.resume(r, now));
    changed();
  };
  // Does it straight away, unless there's something to lose.
  function guard(run, verb, action) {
    if (!run || !atRisk(run)) return action(run);
    ask({
      title: verb + ' ' + run.timer.name + '?', runs: [run], verb: verb.toLowerCase(), keep: 'Cancel',
      save: () => finishSession(run, action), go: () => action(run),
    });
  }

  $('reset').onclick = () => guard(state.main, 'Reset', () => {
    state.main = state.main && !find(state.main.timer.id) ? waiting(state.main.timer) : null;
    stopAlert();
    changed();
  });
  $('remove').onclick = () => guard(state.main, 'Remove', () => {
    const next = state.reminders.find((r) => !r.done);
    if (next) takeFromList(next);
    else {
      state.main = null;
      state.selected = '';
    }
    stopAlert();
    changed();
  });
  $('skip').onclick = () => {
    if (!state.main || state.main.done) return;
    unlockSound();
    announce([[state.main, E.skip(state.main, Date.now())]], false);
    changed();
  };
  $('break').onclick = () => {
    if (!state.main) return;
    unlockSound();
    announce([[state.main, E.takeBreak(state.main, Date.now())]], false);
    changed();
  };
  function switchNow(wanted) {
    if (isFocus(wanted)) {
      state.reminders = state.reminders.filter((r) => !isFocus(r.timer));
      // A health reminder that was on the clock goes back to the list.
      const old = state.main;
      if (old && !old.done && old.timer.kind === 'reminder') state.reminders.push(old);
    }
    state.main = E.createRun(wanted, Date.now());
    changed();
  }

  // The timers that switching would throw away: ones part way through, or with time not yet logged.
  function lostBySwitching(wanted) {
    const gone = state.main && !(isFocus(wanted) && state.main.timer.kind === 'reminder' && !state.main.done) ? [state.main] : [];
    if (isFocus(wanted)) gone.push(...state.reminders.filter((r) => isFocus(r.timer)));
    return gone.filter(atRisk);
  }

  let answer = {};

  function ask({ title, runs: lost, verb, keep, save: onSave, go }) {
    answer = { save: onSave, go };
    const unlogged = lost.filter(canSave);
    const ms = unlogged.reduce((sum, r) => sum + unsaved(r), 0);
    $('sw-title').textContent = title;
    $('sw-text').textContent = unlogged.length
      ? 'You have ' + L.duration(Math.floor(ms / 1000)) + " that isn't in your log yet."
      : 'Progress will be lost.';
    $('sw-save').hidden = !unlogged.length;
    $('sw-save').textContent = 'Save time and ' + verb;
    const plain = unlogged.length ? verb + ' without saving' : 'yes, ' + verb;
    $('sw-go').textContent = plain[0].toUpperCase() + plain.slice(1);
    $('sw-keep').textContent = keep;
    $('switch-dialog').showModal();
  }

  $('sw-save').onclick = () => { $('switch-dialog').close(); answer.save(); };
  $('sw-go').onclick = () => { $('switch-dialog').close(); answer.go(); };
  $('sw-keep').onclick = () => $('switch-dialog').close();

  $('switch-btn').onclick = () => {
    unlockSound();
    const wanted = selected();
    const lost = lostBySwitching(wanted);
    if (!lost.length) return switchNow(wanted);
    const names = lost.map((r) => r.timer.name).join(' and ');
    ask({
      title: 'Stop ' + names + ' and start ' + wanted.name + '?', runs: lost, verb: 'switch', keep: 'Keep ' + names,
      save: () => saveThenSwitch(wanted), go: () => switchNow(wanted),
    });
  };

  // Each unlogged timer gets the usual "Finish session" form, then the switch happens.
  function saveThenSwitch(wanted) {
    const next = lostBySwitching(wanted).find(canSave);
    if (next) finishSession(next, () => saveThenSwitch(wanted));
    else switchNow(wanted);
  }

  // ---------- Stop all ----------
  // Every timer stays where it is, back at the start.
  function stopAllNow() {
    runs().filter(atRisk).forEach(restart);
    stopAlert();
    status('All timers stopped.');
    changed();
  }
  function saveThenStopAll() {
    const next = runs().find(canSave);
    if (next) finishSession(next, saveThenStopAll);
    else stopAllNow();
  }
  $('stop-all').onclick = () => ask({
    title: 'Stop all timers?', runs: runs().filter(atRisk), verb: 'stop all', keep: 'Cancel',
    save: saveThenStopAll, go: stopAllNow,
  });

  $('customize').onclick = () => openBuilder(shownTimer());
  $('resume-btn').onclick = unlockSound;
  $('alert-ok').onclick = stopAlert;

  function shownTimer() {
    const t = selected();
    if (state.main && (mainIsSelected() || !state.main.done)) return state.main.timer;
    return t;
  }

  // ---------- Drawing ----------
  let breathKey = '';

  function renderPanel() {
    const empty = !state.selected && !(state.main && !state.main.done);
    $('panel-empty').hidden = !empty;
    $('panel-body').hidden = empty;
    if (empty) {
      $('dim-time').textContent = '';
      $('dim-phase').textContent = alertText;
      return;
    }
    const now = Date.now();
    const t = shownTimer();
    const run = state.main && state.main.timer.id === t.id ? state.main : null;
    const view = run || E.createRun(t, now);
    const step = E.current(view);
    const countUp = E.isCountUp(view);
    const done = view.done;

    $('timer-name').textContent = t.name;
    if (isEdited(t)) $('timer-name').append(el('span', { className: 'edited', textContent: ' · ' + EDITED }));
    $('phase').textContent = done ? 'Finished' : step.name + (step.label ? ', ' + step.label.toLowerCase() : '') +
      (t.repeat !== 1 && view.cycle > 1 ? ' (cycle ' + view.cycle + ')' : '');
    $('time').textContent = done ? '00:00' : countUp ? E.format(run ? E.elapsed(run, now) : 0) : E.format(run ? E.remaining(run, now) : step.secs * 1000, true);
    const upcoming = t.steps[view.index + 1] || (t.repeat === 0 || view.cycle < t.repeat ? t.steps[0] : null);
    $('next').textContent = done ? '' : countUp ? (t.id === 'stopwatch' ? '' : 'Press "Take a break" when your focus fades') :
      upcoming ? 'Next: ' + upcoming.name + (upcoming.secs ? ', ' + E.format(upcoming.secs * 1000) : '') : 'Last step';
    $('start').textContent = !run || done || notStarted(run) ? 'Start' : run.pausedAt === null ? 'Pause' : run.away ? "I'm back" : 'Resume';
    if (run && run.away) $('phase').textContent = 'Break over. Are you back?';
    $('break').hidden = !(run && countUp && !done && t.id !== 'stopwatch' && !notStarted(run));
    $('skip').hidden = !run || done || countUp;
    $('reset').hidden = !run;
    $('save-time').hidden = !(run && canSave(run));
    const worked = run && tracks(run) && t.id !== 'stopwatch' ? E.focused(run, now) : 0;
    $('focused').hidden = worked < 1000;
    $('focused').textContent = 'Focused this session: ' + window.TimeLog.duration(Math.floor(worked / 1000));
    $('customize').hidden = Boolean(t.flow);

    const wanted = selected();
    const other = state.selected && isFocus(wanted) ? busyFocus(wanted.id) : null;
    const replacing = other || (state.main && !state.main.done && find(state.selected) && wanted.id !== state.main.timer.id ? state.main : null);
    $('switch').hidden = !replacing;
    if (replacing) $('switch-btn').textContent = 'Stop ' + replacing.timer.name + ' and start ' + wanted.name;
    // No plain Start for a second focus timer: use the switch button instead.
    $('start').hidden = !run && isFocus(t) && Boolean(busyFocus(t.id));

    // Breathing circle: grow on the in-breath, shrink on the out-breath, stay put on holds.
    const circle = $('circle');
    circle.hidden = !t.breathing;
    const key = run && !done && run.pausedAt === null ? [t.id, run.cycle, run.index, run.stepStart].join() : '';
    if (key !== breathKey) {
      breathKey = key;
      if (!key) {
        circle.style.transition = 'none';
        circle.style.transform = 'scale(.5)';
      } else if (step.name !== 'Hold') {
        circle.style.transition = 'transform ' + E.remaining(run, now) + 'ms linear';
        circle.style.transform = step.name === 'Breathe in' ? 'scale(1)' : 'scale(.5)';
      }
    }

    $('dim-time').textContent = $('time').textContent;
    $('dim-phase').textContent = alertText || $('phase').textContent;
  }

  // The timer a health or exercise card can line up with: the one on the clock, or else another
  // running alongside. Not offered for timers whose time goes in the log, or once it's too late to match.
  function syncLead(run) {
    if (tracks(run) || run.timer.flow) return null;
    const lead = runs().find((r) => r !== run && isRunning(r) && !r.timer.flow);
    return lead && E.elapsed(lead, Date.now()) < run.timer.steps[0].secs * 1000 ? lead : null;
  }

  function syncUp(run) {
    const lead = syncLead(run);
    if (!lead) return;
    unlockSound();
    const now = Date.now();
    Object.assign(run, E.createRun(find(run.timer.id) || run.timer, now));
    run.stepStart = now - E.elapsed(lead, now);
    status(run.timer.name + ' is in step with ' + lead.timer.name + '.');
    changed();
  }

  function renderReminders() {
    const now = Date.now();
    const list = $('reminders');
    $('no-reminders').hidden = state.reminders.length > 0;
    // Offered while something alongside is waiting or paused.
    $('stop-all').hidden = $('app').hidden || !runs().some(inProgress);
    $('start-all').hidden = $('app').hidden || !state.reminders.some((r) => !r.done && r.pausedAt !== null);
    // Rebuild only when the set of reminders or their buttons change, so clicks aren't lost.
    const shape = state.reminders.map((r) => [r.timer.id, r.stepStart, r.done, r.pausedAt === null, canSave(r), Boolean(syncLead(r))].join()).join();
    if (list.dataset.shape !== shape) {
      list.dataset.shape = shape;
      list.replaceChildren(...state.reminders.map((r) => {
        const toggle = el('button', { type: 'button', textContent: r.done ? 'Restart' : r.pausedAt === null ? 'Pause' : notStarted(r) ? 'Start' : r.away ? "I'm back" : 'Resume', onclick: () => {
          unlockSound();
          if (isFocus(r.timer) && (r.done || notStarted(r))) {
            if (busyFocus(r.timer.id)) return status('Stop your current focus timer first.');
            dropIdleFocus(r.timer.id);
          }
          if (r.done) Object.assign(r, E.createRun(find(r.timer.id) || r.timer, Date.now()));
          else if (r.pausedAt === null) E.pause(r, Date.now());
          else E.resume(r, Date.now());
          changed();
        } });
        const reset = el('button', { type: 'button', textContent: 'Reset', onclick: () => guard(r, 'Reset', (run) => {
          Object.assign(run, waiting(run.timer));
          changed();
        }) });
        const drop = el('button', { type: 'button', textContent: 'Remove', onclick: () => guard(r, 'Remove', (run) => {
          state.reminders = state.reminders.filter((other) => other !== run);
          changed();
        }) });
        const edit = el('button', { type: 'button', textContent: 'Edit', onclick: () => openBuilder(r.timer) });
        const rest = el('button', { type: 'button', textContent: 'Take a break', onclick: () => {
          unlockSound();
          announce([[r, E.takeBreak(r, Date.now())]], false);
          changed();
        } });
        const skip = el('button', { type: 'button', textContent: 'Skip', onclick: () => {
          unlockSound();
          announce([[r, E.skip(r, Date.now())]], false);
          changed();
        } });
        const keep = el('button', { type: 'button', textContent: 'Finish session', onclick: () => finishSession(r) });
        // Skip needs a step to leave: not before starting, after finishing, or while counting up.
        const extra = [
          ...(canSave(r) ? [keep] : []),
          ...(r.done || notStarted(r) || E.isCountUp(r) ? [] : [skip]),
          reset,
          ...(r.timer.flow && E.isCountUp(r) && r.timer.id !== 'stopwatch' && !notStarted(r) ? [rest] : []),
          ...(r.timer.flow ? [] : [edit]),
        ];
        const move = el('button', { type: 'button', textContent: 'Move to clock', onclick: () => moveToClock(r) });
        toggle.className = 'primary';
        const lead = syncLead(r);
        const sync = lead ? [el('button', { type: 'button', textContent: 'Sync', title: 'Count in step with ' + lead.timer.name, onclick: () => syncUp(r) })] : [];
        // Name, step and a big time on top; the buttons underneath.
        return el('li', {},
          el('div', { className: 'info' }, el('strong', {}), el('span', { className: 'muted' }), el('em', {}), el('b', {})),
          el('div', { className: 'row center' }, toggle, ...sync, ...extra, move, drop));
      }));
    }
    state.reminders.forEach((r, i) => {
      const [name, step, coming, time] = list.children[i].firstChild.children;
      const countUp = E.isCountUp(r);
      name.textContent = r.timer.name;
      const where = r.done ? 'Finished' : notStarted(r) ? 'Not started' : r.away ? 'Are you back?' : r.pausedAt !== null ? 'Paused' : '';
      step.textContent = [countUp ? 'Counting up' : r.done ? '' : E.current(r).name, where, isEdited(r.timer) ? EDITED : '']
        .filter(Boolean).join(' · ');
      // Read together with the countdown under it: "Stand in 19:59".
      const next = r.timer.steps[r.index + 1] || (r.timer.repeat === 0 || r.cycle < r.timer.repeat ? r.timer.steps[0] : null);
      coming.textContent = countUp || r.done ? '' : (next ? next.name : 'Done') + ' in';
      // Breathing is followed moment by moment, so it shows what to do now instead of what's next.
      if (r.timer.breathing && !r.done) {
        coming.textContent = E.current(r).name;
        step.textContent = [E.current(r).label, where, isEdited(r.timer) ? EDITED : ''].filter(Boolean).join(' · ');
      }
      time.textContent = countUp ? E.format(E.elapsed(r, now)) : r.done ? '00:00' : E.format(E.remaining(r, now), true);
    });
  }

  // ---------- Stopwatches ----------
  // A stopwatch is a single count-up step, so it never alerts.
  $('quick').onsubmit = (event) => {
    event.preventDefault();
    const name = $('q-name').value.trim() || 'Stopwatch';
    const t = { id: 'stopwatch', category: 'stopwatch', kind: 'reminder', name, flow: true, steps: [{ name: 'Elapsed', secs: 0 }], repeat: 1 };
    const run = waiting(t);
    state.reminders.push(run);
    $('q-name').value = '';
    changed();
    offerStart(run);
  };

  // ---------- Sessions ----------
  // Time from focus timers, your own main timers and stopwatches is filed under the current activity.
  const L = window.TimeLog;
  const tracks = (run) => run.timer.category === 'focus' || run.timer.category === 'stopwatch' ||
    (run.timer.category === 'custom' && run.timer.kind === 'main');
  const unsaved = (run) => (run.timer.id === 'stopwatch' ? E.elapsed(run, Date.now()) : E.focused(run, Date.now())) - (run.savedMs || 0);
  const canSave = (run) => tracks(run) && unsaved(run) >= 1000;
  const currentSubject = () => state.subjects[state.activity] || '';

  // Stops a timer and puts it back at the start.
  function restart(run) {
    const clean = waiting(run.timer);
    if (state.main === run) state.main = clean;
    else state.reminders = state.reminders.map((r) => (r === run ? clean : r));
    return clean;
  }

  // Running, paused or holding time that isn't logged: not something to throw away without asking.
  const inProgress = (run) => !run.done && !notStarted(run);
  const atRisk = (run) => inProgress(run) || canSave(run);

  // Marks time as dealt with. A stopwatch goes back to zero; a focus timer keeps its place in its rounds.
  function clearTime(run, ms) {
    if (run.timer.id === 'stopwatch') restart(run);
    else {
      run.savedMs = (run.savedMs || 0) + ms;
      run.began = run.pausedAt === null ? Date.now() : null; // the next session starts from here
    }
  }

  // Saves the time and stops the timer, unless "keepGoing" is set. The timer is frozen while
  // the form is open, and "after" runs once the time is saved or discarded.
  function finishSession(run, after, keepGoing) {
    const wasRunning = !run.done && run.pausedAt === null;
    E.pause(run, Date.now());
    changed();
    const ms = unsaved(run);
    // When it stopped, which may be before you pressed finish.
    const end = run.done ? run.stepStart : run.pausedAt || Date.now();
    // Timers already running before this was recorded have no true start, so it's left for the log to work out.
    const start = run.began && end - run.began >= ms - 1000 ? run.began : null;
    const stopwatch = run.timer.id === 'stopwatch';
    const label = stopwatch && run.timer.name !== 'Stopwatch' ? run.timer.name : '';
    const settle = (message) => {
      let current = run;
      if (keepGoing) {
        if (wasRunning && !stopwatch) E.resume(run, Date.now());
        clearTime(run, ms);
      } else current = restart(run);
      status(message);
      changed();
      if (after) after(current);
    };
    L.open({
      title: keepGoing ? 'Save your time' : 'Finish session',
      session: { activity: state.activity, task: currentSubject() || label, method: stopwatch ? 'Stopwatch' : run.timer.name, secs: Math.floor(ms / 1000), start, end },
      onSaved: () => settle('Saved to your log.'),
      onDiscard: () => settle('Time discarded.'),
      onCancel: () => { if (wasRunning) E.resume(run, Date.now()); changed(); },
    });
  }
  $('save-time').onclick = () => finishSession(state.main);

  // Changing activity first asks about time already tracked, so it isn't filed in the wrong place.
  function switchActivity(next) {
    const pending = runs().filter((r) => canSave(r) && unsaved(r) >= 60000);
    if (pending.length) return finishSession(pending[0], () => switchActivity(next), true); // the timer carries on
    // Under a minute isn't worth asking about.
    runs().filter(canSave).forEach((r) => clearTime(r, unsaved(r)));
    state.activity = next;
    changed();
  }

  function renderDoing() {
    const list = L.activities();
    if (!list.some((a) => a.id === state.activity)) state.activity = list[0].id;
    // A subject that has since been archived stops being selected.
    if (currentSubject() && !L.subjects(state.activity).includes(currentSubject())) state.subjects[state.activity] = '';
    $('activity').replaceChildren(...list.map((a) => el('option', { value: a.id, textContent: a.name })));
    $('activity').value = state.activity;
    const select = $('subject');
    L.fillSubjects(select, $('subject-new'), state.activity, currentSubject());
    select.onchange = () => {
      if (select.value === L.NEW) {
        $('subject-new').hidden = false;
        $('subject-new').focus();
        return;
      }
      $('subject-new').hidden = true;
      state.subjects[state.activity] = select.value;
      save();
    };
  }

  $('activity').onchange = () => {
    const next = $('activity').value;
    $('activity').value = state.activity; // stays until any tracked time is dealt with
    switchActivity(next);
  };
  const addSubject = () => {
    const name = $('subject-new').value.trim();
    if (!name) return renderDoing();
    L.addSubject(state.activity, name);
    state.subjects[state.activity] = name;
    save();
    renderDoing();
  };
  $('subject-new').onchange = addSubject;
  $('subject-new').onkeydown = (event) => { if (event.key === 'Enter') addSubject(); };
  $('manage').onclick = () => L.manageActivities(changed);

  // ---------- Events ----------
  const clockTime = (time) => new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const when = (time) => (window.TimeLog.day(time) === window.TimeLog.day(Date.now()) ? '' :
    new Date(time).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' ') + clockTime(time);
  const upcoming = () => state.events.filter((e) => !e.done).sort((a, b) => a.at - b.at);

  function checkEvents(now, away) {
    const due = E.dueEvents(state.events, now);
    if (!due.length) return;
    const messages = due.map(({ event, type }) => {
      if (type !== 'time') return event.name + ' is at ' + clockTime(event.at) + ', in ' + Math.max(1, Math.ceil((event.at - now) / 60000)) + ' min';
      // The page may only be catching up on it some time later.
      return event.name + (now - event.at < 60000 ? ' is now (' + clockTime(event.at) + ')' : ' was at ' + when(event.at));
    });
    const sound = soundForStep(EVENTS.id, due.some((d) => d.type === 'time') ? 'Event time' : 'Reminder');
    if (sound.startsWith('yt-')) playVideo(sound);
    else S.play(sound, volume());
    eventText = (away ? 'While you were away. ' : '') + messages.join('. ');
    showAlert();
    save();
  }

  function renderEvents() {
    const now = Date.now();
    const next = upcoming()[0];
    $('next-event').hidden = !next;
    if (next) {
      const left = next.at - now;
      $('next-event').textContent = next.name + ' at ' + when(next.at) + ', in ' +
        (left < 60000 ? 'under a minute' : window.TimeLog.duration(Math.ceil(left / 60000) * 60).replace(/ 0s$/, '').replace(/ 0m$/, '')) +
        (next.before && !next.warned ? '. Reminder at ' + clockTime(E.warnAt(next)) + '.' : '.');
    }
    const list = $('events');
    const sorted = [...state.events].sort((a, b) => a.done - b.done || a.at - b.at);
    const shape = sorted.map((e) => e.id + e.done).join();
    if (list.dataset.shape === shape) return;
    list.dataset.shape = shape;
    list.replaceChildren(...sorted.map((e) => el('li', {},
      el('span', { textContent: e.name + ' · ' + when(e.at) + (e.done ? ' · passed' : e.before ? ' · reminder ' + e.before + ' min before' : '') }),
      el('button', { type: 'button', textContent: 'Remove', onclick: () => {
        state.events = state.events.filter((other) => other !== e);
        changed();
      } }))));
  }

  $('event-form').oninput = () => { $('v-note').textContent = ''; };
  $('event-form').onsubmit = (event) => {
    event.preventDefault();
    const name = $('v-name').value.trim();
    const at = new Date($('v-date').value + 'T' + $('v-time').value).getTime();
    if (!name || !(at > Date.now())) {
      $('v-note').textContent = 'Give the event a name and a time that is still ahead.';
      return;
    }
    $('v-note').textContent = '';
    unlockSound();
    state.events.push({ id: 'e' + Date.now(), name, at, before: Math.max(0, Number($('v-before').value) || 0) });
    $('v-name').value = '';
    $('v-time').value = '';
    changed();
    tick(); // the reminder time may already have passed
  };

  // ---------- Fitting a work block in before an event ----------
  const isBreak = (step) => /break|episode/i.test(step.name);
  const declined = new Set();

  // Offered during a break (for the next block) or before starting (for the first one).
  function fit() {
    const now = Date.now();
    const next = upcoming().find((e) => E.warnAt(e) > now);
    if (!next) return null;
    const t = shownTimer();
    const run = state.main && state.main.timer.id === t.id ? state.main : null;
    if (!run && !state.selected) return null;
    if (t.quiet || t.flow || (run && run.done)) return null;
    if (!run && isFocus(t) && busyFocus(t.id)) return null;
    let index = run ? run.index : 0;
    let cycle = run ? run.cycle : 1;
    let start = now;
    if (run && !notStarted(run)) {
      if (!isBreak(E.current(run))) return null;
      start = now + E.remaining(run, now);
      if (++index === t.steps.length) {
        if (t.repeat !== 0 && cycle >= t.repeat) return null;
        index = 0;
        cycle++;
      }
    }
    const block = t.steps[index];
    const cut = run && run.shorten;
    const length = cut && cut.index === index && cut.cycle === cycle ? cut.secs : block.secs;
    const room = Math.floor((E.warnAt(next) - start) / 60000) * 60;
    if (isBreak(block) || room < 60 || length <= room) return null;
    const key = [next.id, t.id, index, cycle].join();
    return declined.has(key) ? null : { next, t, run, index, cycle, room, length, key };
  }

  function renderFit() {
    const offer = fit();
    $('fit').hidden = !offer;
    if (!offer) return;
    const { next, room, length } = offer;
    $('fit-text').textContent = (next.before ? 'Your reminder for ' + next.name : next.name) + ' is at ' + clockTime(E.warnAt(next)) +
      '. Shorten your next block from ' + Math.round(length / 60) + ' to ' + room / 60 + ' minutes?';
  }

  $('fit-yes').onclick = () => {
    const offer = fit();
    if (!offer) return;
    if (!offer.run) state.main = waiting(offer.t);
    state.main.shorten = { index: offer.index, cycle: offer.cycle, secs: offer.room };
    changed();
  };
  $('fit-no').onclick = () => {
    const offer = fit();
    if (offer) declined.add(offer.key);
    renderFit();
  };

  // ---------- Guide page ----------
  const GROUPS = [['focus', 'Focus'], ['health', 'Health reminders'], ['exercise', 'Exercise'], ['breathing', 'Breathing']];

  // "Add this timer" puts it in "Running alongside", waiting to be started. Any kind can go there.
  // A timer counts as added whether it's in the list or has been moved to the clock.
  const listed = (t) => runs().find((r) => r.timer.id === t.id);

  function togglePick(t) {
    let added = null;
    const run = listed(t);
    if (run) {
      state.reminders = state.reminders.filter((r) => r !== run);
      if (state.main === run) state.main = null;
    } else {
      if (isFocus(t)) {
        dropIdleFocus(t.id);
        state.selected = t.id;
      }
      added = waiting(t);
      state.reminders.push(added);
      state.soundTarget = t.id;
    }
    changed();
    renderGuide();
    if (added) offerStart(added);
  }

  function showView(view) {
    if (view === 'app') renderDoing(); // the log may have renamed or archived a subject
    if (view === 'guide') renderGuide();
    if (view === 'log') window.TimeLog.render();
    $('guide').hidden = view !== 'guide';
    $('log').hidden = view !== 'log';
    $('app').hidden = view !== 'app';
    $('help').textContent = view === 'guide' ? 'Back to timers' : 'Help';
    $('log-open').textContent = view === 'log' ? 'Back to timers' : 'Log';
    window.scrollTo(0, 0);
  }

  function closeGuide() {
    state.seenGuide = true;
    if (!state.main || state.main.done) {
      const main = state.reminders.find((r) => find(r.timer.id) && find(r.timer.id).kind === 'main' && !r.done);
      if (main) takeFromList(main);
    }
    changed();
    showView('app');
  }

  function renderGuide() {
    const entry = (name, text, ...extra) => el('div', { className: 'box' }, el('h3', { textContent: name }), el('p', { textContent: text }), ...extra);
    const sections = GROUPS.flatMap(([category, title]) => [
      el('h2', { textContent: title }),
      ...presets().filter((t) => t.category === category).map((t) => {
        const run = listed(t);
        // Once started, remove it from the timer list instead, so progress isn't lost by accident.
        const started = Boolean(run) && !notStarted(run);
        const blocked = !run && isFocus(t) && Boolean(busyFocus(t.id));
        const label = started ? '✓ Added and started' : run ? '✓ Added' : blocked ? 'Stop your current focus timer first' : 'Add this timer';
        const button = el('button', { type: 'button', textContent: label, disabled: started || blocked, onclick: () => {
          togglePick(t);
          // The list was redrawn, so put keyboard focus back on the same button.
          $('guide-list').querySelector('[data-id="' + t.id + '"]').focus({ preventScroll: true });
        } });
        button.dataset.id = t.id;
        button.setAttribute('aria-pressed', String(Boolean(run)));
        const note = isEdited(t) ? [el('p', { className: 'edited', textContent: EDITED + ': ' + t.steps.map((s) => s.name + ' ' + E.format(s.secs * 1000)).join(', ') })] : [];
        return entry(t.name, window.GUIDE[t.id], ...note, button);
      }),
    ]);
    sections.push(
      el('h2', { textContent: 'Your own' }),
      entry('Stopwatch', 'Counts up from zero alongside your other timers. Add one, then press Start or "Start all timers".'),
      entry("I'm back", 'After a break of 15 minutes or more, a focus timer waits until you press "I\'m back", so time away from your desk isn\'t counted.'),
      entry('Activities and your log', 'Choose Work, Study, Personal or your own under "I\'m doing", and a subject if you like. Focus timers and stopwatches track your work time, leaving out breaks. Press "Finish session" to stop the timer and file it, then look back under "Log".'),
      entry('Events', 'Add a meeting or appointment with a reminder beforehand. If your next work block would run past the reminder, you\'ll be offered a shorter one.'),
      entry('Custom timer', 'Build your own steps in the Custom tab, and choose whether it repeats.'));
    $('guide-list').replaceChildren(...sections);
    const count = presets().filter(listed).length;
    $('picked').textContent = count === 1 ? '1 timer added' : count + ' timers added';
  }

  $('help').onclick = () => ($('guide').hidden ? showView('guide') : closeGuide());
  $('log-open').onclick = () => {
    if (!$('log').hidden) return showView('app');
    state.seenGuide = true;
    save();
    showView('log');
  };
  document.querySelectorAll('.back').forEach((button) => { button.onclick = closeGuide; });

  // ---------- Alerts ----------
  let alertText = '';
  let lastSound = 0;

  function announce(events, away) {
    if (!events.length) return;
    // One message per timer: only its latest change matters.
    const latest = new Map(events.map(([run, event]) => [run, event]));
    const messages = [];
    let soundId = null;
    let video = null;
    let cueOnly = false;
    for (const [run, event] of latest) {
      const t = run.timer;
      const step = event.to ? event.to.name : 'Finished';
      // A short cue between steps of quiet timers, unless you gave the step its own sound.
      if (t.quiet && event.to && !state.stepSounds[stepKey(t.id, step)]) { cueOnly = true; continue; }
      messages.push(t.name + ': ' + (event.wait ? 'break is over. Press "I\'m back" to carry on' : event.to ? 'time for ' + event.to.name.toLowerCase() : 'finished'));
      const id = soundForStep(t.id, step);
      if (id.startsWith('yt-')) video = video || { id, run: event.wait ? undefined : run }; // a held timer would cut it off
      else soundId = soundId || id;
    }
    if (soundId && Date.now() - lastSound > 1500) {
      lastSound = Date.now();
      S.play(soundId, volume());
    } else if (cueOnly && !soundId && !video) {
      S.cue(volume());
    }
    if (video) playVideo(video.id, video.run);
    if (messages.length) showAlert(messages, away);
  }

  // Kept apart, so a timer and an event going off together are both shown.
  let eventText = '';
  let timerText = '';

  function showAlert(messages, away) {
    if (messages) timerText = (away ? 'While you were away. ' : '') + messages.join('. ');
    const prefix = 'While you were away. ';
    alertText = [eventText, eventText.startsWith(prefix) ? timerText.replace(prefix, '') : timerText].filter(Boolean).join('. ');
    $('alert-text').textContent = alertText;
    $('alert').hidden = false;
    $('dimmer').classList.add('ringing');
    if ('Notification' in window && Notification.permission === 'granted' && (document.hidden || !document.hasFocus())) {
      try {
        const note = new Notification('Chronos', { body: alertText, tag: 'ultimate-timer', renotify: true });
        note.onclick = () => { window.focus(); note.close(); };
      } catch { /* Some mobile browsers don't allow page notifications. */ }
    }
  }

  function stopAlert() {
    alertText = eventText = timerText = '';
    $('alert').hidden = true;
    $('dimmer').classList.remove('ringing');
    updateTab();
  }

  // ---------- YouTube alarms ----------
  // The video plays for as long as its timer stays on the step that started it.
  let playing = null;

  // A video sound is "yt-" followed by one or more video IDs, separated by commas.
  const videoIds = (sound) => (sound && sound.startsWith('yt-') ? sound.slice(3).split(',') : []);
  const videoName = (id) => (state.videos.find((v) => v.id === 'yt-' + id) || { name: 'That video' }).name;

  // Take one video out of every timer and step that uses it.
  function forgetVideo(id) {
    state.videos = state.videos.filter((v) => v.id !== 'yt-' + id);
    for (const map of [state.sounds, state.stepSounds]) {
      for (const [key, sound] of Object.entries(map)) {
        if (!sound.startsWith('yt-')) continue;
        const rest = videoIds(sound).filter((other) => other !== id);
        if (rest.length) map[key] = 'yt-' + rest.join(',');
        else delete map[key];
      }
    }
  }

  function videoProblem(code, id, adding) {
    const name = '"' + videoName(id) + '"';
    const unusable = [2, 100, 101, 150].includes(code);
    let text = code === 101 || code === 150 ? name + " can't be embedded here. Its owner may only allow it on YouTube, or it's private or removed."
      : code === 2 || code === 100 ? name + " wasn't found. It may be private or removed, or the link is wrong."
      : code === 'blocked' ? name + " didn't start on its own. Press play on it."
      : code === 'offline' ? "Couldn't reach YouTube. Check your internet connection."
      : name + " couldn't be played.";
    // A video that can never work isn't worth keeping if it was only just added.
    if (adding && unusable) {
      forgetVideo(id);
      save();
      text += " It wasn't added.";
    }
    if (adding) {
      rowNote = { step: adding.step, text };
      renderSounds();
    }
    $('video-note').textContent = text;
    if (!adding) status(text);
    if (!adding) S.play('bell', volume());
  }

  function playVideo(sound, run) {
    playing = run ? { run, stepStart: run.stepStart, done: run.done } : {};
    $('sound-dialog').close(); // the video is on the page, behind the sounds window
    $('video-box').hidden = false;
    $('video-note').textContent = '';
    $('dimmer').hidden = true; // YouTube videos must stay visible while playing.
    V.play(videoIds(sound), volume(), Boolean(run) && !run.done, (code, id) => videoProblem(code, id));
  }

  function stopVideo() {
    playing = null;
    V.stop();
    $('video-box').hidden = true;
  }

  // Stop when the step ends, or the timer is paused, reset or removed.
  function checkVideo() {
    const run = playing && playing.run;
    if (run && (!runs().includes(run) || run.stepStart !== playing.stepStart || run.done !== playing.done || run.pausedAt !== null)) stopVideo();
  }

  // Load the player on a click, ahead of the first video alarm.
  function prepareVideo() {
    const used = Object.values(state.sounds).concat(Object.values(state.stepSounds));
    if (used.some((id) => id.startsWith('yt-'))) V.prepare().catch(() => status("Couldn't reach YouTube. Video alarms will chime instead."));
  }

  $('stop-video').onclick = stopVideo;
  document.addEventListener('click', prepareVideo);

  // Add a video to one alert. It's checked, not played.
  function addVideo(step, link) {
    const videoId = V.parse(link);
    if (!videoId) {
      rowNote = { step, text: "That doesn't look like a YouTube video link." };
      renderSounds();
      return;
    }
    const t = soundTimer();
    const id = 'yt-' + videoId;
    let video = state.videos.find((v) => v.id === id);
    if (!video) {
      video = { id, name: 'YouTube video ' + (state.videos.length + 1), unnamed: true };
      state.videos.push(video);
    }
    // If this alert already plays videos, the new one joins the list.
    const list = videoIds(alertSound(t, step)).filter((other) => other !== videoId).concat(videoId);
    drafts.delete(t.id + '|' + step);
    rowNote = { step, text: 'Video added.' };
    setSound(step, 'yt-' + list.join(','));
    stopVideo();
    V.check(videoId, (code, bad) => videoProblem(code, bad, { step }), (title) => {
      if (!video.unnamed) return;
      video.name = title;
      delete video.unnamed;
      save();
      renderSounds();
    });
  }

  // ---------- Tab title and icon ----------
  const canvas = el('canvas', { width: 64, height: 64 });
  let iconNow = '';

  function setIcon(color) {
    if (color === iconNow) return;
    iconNow = color;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, 64, 64);
    g.fillStyle = color;
    g.beginPath();
    g.arc(32, 32, 30, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(32, 14);
    g.lineTo(32, 33);
    g.lineTo(46, 40);
    g.stroke();
    $('favicon').href = canvas.toDataURL();
  }

  function updateTab() {
    // While a report is printing, the title is the PDF's file name.
    if (document.body.classList.contains('printing')) return;
    const now = Date.now();
    if (alertText) {
      // Switches once a second: visible among many tabs without rapid flashing.
      const on = Math.floor(now / 1000) % 2 === 0;
      document.title = (on ? '🔔 ' : '⏰ ') + alertText;
      setIcon(on ? '#ffb000' : '#e11d48');
      return;
    }
    const active = runs().filter((r) => !r.done && r.pausedAt === null);
    const run = active[0];
    setIcon(run ? '#2563eb' : '#777');
    document.title = run
      ? E.format(E.isCountUp(run) ? E.elapsed(run, now) : E.remaining(run, now), !E.isCountUp(run)) + ' · ' + E.current(run).name
      : 'Chronos';
  }

  // ---------- Clock ----------
  let lastTick = Date.now();

  function tick() {
    const now = Date.now();
    const away = now - lastTick > 90000;
    lastTick = now;
    const events = [];
    for (const run of runs()) {
      for (const event of E.tick(run, now)) events.push([run, event]);
    }
    checkVideo();
    if (events.length) {
      announce(events, away);
      save();
    }
    checkEvents(now, away);
    render();
  }

  function render() {
    renderPanel();
    renderReminders();
    renderEvents();
    renderFit();
    updateTab();
    showResume();
  }

  function changed() {
    save();
    renderDoing();
    renderPicker();
    renderSounds();
    render();
    keepAwake();
    checkVideo();
  }

  // A worker keeps ticking in background tabs, where page timers are slowed down.
  function startClock() {
    try {
      const code = 'setInterval(() => postMessage(0), 250)';
      new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))).onmessage = tick;
    } catch {
      setInterval(tick, 250);
    }
  }

  // ---------- Sound settings ----------
  let uploaded = [];

  // One row for each moment a timer can alert, each with its own sound.
  const drafts = new Map(); // half-typed links, kept while the rows are redrawn
  let rowNote = null;

  function alertSteps(t) {
    // A timer that runs once never alerts for its first step: pressing Start begins it.
    const names = [...new Set((t.repeat === 1 ? t.steps.slice(1) : t.steps).map((x) => x.name))];
    if (t.repeat > 0) names.push('Finished');
    return names;
  }

  // Tabata and breathing only beep between steps unless you choose something.
  const beeps = (t, step) => t.quiet && step !== 'Finished';
  const alertSound = (t, step) => (beeps(t, step) ? state.stepSounds[stepKey(t.id, step)] || '' : soundForStep(t.id, step));

  function setSound(step, sound) {
    const t = soundTimer();
    if (sound) state.stepSounds[stepKey(t.id, step)] = sound;
    else delete state.stepSounds[stepKey(t.id, step)];
    save();
    renderSounds();
    prepareVideo();
  }

  function testSound(sound) {
    S.unlock().then(() => {
      if (sound.startsWith('yt-')) {
        playVideo(sound);
        $('video-box').scrollIntoView({ block: 'nearest' });
      } else if (sound) S.play(sound, volume());
      else S.cue(volume());
      showResume();
    });
  }

  function alertRow(t, step) {
    const option = ([value, textContent]) => el('option', { value, textContent });
    const sound = alertSound(t, step);
    const list = videoIds(sound);
    const title = t === EVENTS ? (step === 'Reminder' ? 'At your reminder, before an event' : 'At the event time')
      : step === 'Finished' ? 'When it finishes' : 'When "' + step + '" starts';

    const options = Object.entries(S.BUILT_IN).map(([id, x]) => [id, x.name])
      .concat(uploaded.map((u) => [u.id, u.name]), state.videos.map((v) => [v.id, '▶ ' + v.name]));
    if (beeps(t, step)) options.unshift(['', 'Short beep']);
    if (list.length > 1) options.push([sound, '▶ ' + list.length + ' videos in order']);
    const select = el('select', { ariaLabel: 'Sound: ' + title }, ...options.map(option));
    select.value = sound;
    if (select.selectedIndex < 0) select.value = 'bell';
    select.onchange = () => { rowNote = null; setSound(step, select.value); };

    const buttons = [
      el('button', { type: 'button', textContent: 'Test', onclick: () => testSound(select.value) }),
      el('button', { type: 'button', textContent: 'Upload file', onclick: () => { uploadStep = step; $('upload').click(); } }),
    ];
    if (sound.startsWith('upload-')) {
      buttons.push(el('button', { type: 'button', textContent: 'Delete upload', onclick: () => deleteUpload(sound) }));
    }

    const key = t.id + '|' + step;
    const link = el('input', { value: drafts.get(key) || '', placeholder: 'Paste a YouTube link', ariaLabel: 'YouTube link: ' + title });
    link.oninput = () => drafts.set(key, link.value);
    const form = el('form', { className: 'row', onsubmit: (event) => { event.preventDefault(); addVideo(step, link.value); } },
      link, el('button', { textContent: 'Add video' }));

    const row = el('li', {}, el('h3', { textContent: title }), el('div', { className: 'row' }, select, ...buttons), form);
    row.dataset.step = step;
    if (list.length) {
      row.append(el('ol', {}, ...list.map((id) => el('li', {},
        el('span', { textContent: videoName(id) }),
        el('button', { type: 'button', textContent: '✕', ariaLabel: 'Remove ' + videoName(id), onclick: () => {
          const rest = list.filter((other) => other !== id);
          rowNote = null;
          stopVideo();
          setSound(step, rest.length ? 'yt-' + rest.join(',') : beeps(t, step) ? '' : 'bell');
        } })))));
    }
    if (rowNote && rowNote.step === step) row.append(el('p', { textContent: rowNote.text, role: 'status' }));
    return row;
  }

  function renderSounds() {
    const t = soundTimer();
    $('sound-timer').replaceChildren(...allTimers().concat(EVENTS).map((x) => el('option', { value: x.id, textContent: x.name })));
    $('sound-timer').value = t.id;
    $('alerts').replaceChildren(...alertSteps(t).map((step) => alertRow(t, step)));
  }

  async function loadUploads() {
    try { uploaded = await S.uploads(); } catch { uploaded = []; }
    renderSounds();
  }

  $('sound-timer').onchange = () => { state.soundTarget = $('sound-timer').value; rowNote = null; save(); renderSounds(); };
  $('volume').value = state.volume;
  $('volume').oninput = () => { state.volume = Number($('volume').value); save(); };

  let uploadStep = null;
  $('upload').onchange = async () => {
    const file = $('upload').files[0];
    $('upload').value = '';
    if (!file) return;
    const step = uploadStep;
    try {
      const id = await S.add(file);
      uploaded = await S.uploads();
      rowNote = { step, text: 'Sound added.' };
      setSound(step, id);
    } catch (error) {
      rowNote = { step, text: error.message };
      renderSounds();
    }
  };

  async function deleteUpload(id) {
    await S.remove(id);
    for (const map of [state.sounds, state.stepSounds]) {
      for (const key of Object.keys(map)) if (map[key] === id) delete map[key];
    }
    rowNote = null;
    save();
    await loadUploads();
  }

  // ---------- Notifications ----------
  function renderNotify() {
    const permission = 'Notification' in window ? Notification.permission : 'unsupported';
    $('notify').textContent = permission === 'granted' ? 'Notifications are on' :
      permission === 'denied' ? 'Notifications are blocked' : 'Turn on notifications';
    $('notify').hidden = permission === 'unsupported';
  }

  $('notify').onclick = async () => {
    if (Notification.permission === 'denied') {
      status('Allow notifications for this page in your browser settings.');
      return;
    }
    await Notification.requestPermission();
    renderNotify();
  };

  // ---------- Keep screen awake ----------
  let wakeLock = null;
  let wakePending = false;

  async function keepAwake() {
    if (!state.awake) {
      if (wakeLock) wakeLock.release();
      wakeLock = null;
      return;
    }
    if (wakeLock || wakePending || document.hidden) return;
    if (!navigator.wakeLock) {
      status("This browser can't keep the screen awake. Change your screen timeout instead.");
      return;
    }
    wakePending = true;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch {
      status("Couldn't keep the screen awake. Low battery mode can block this.");
    }
    wakePending = false;
  }

  $('awake').checked = state.awake;
  $('awake').onchange = () => { state.awake = $('awake').checked; save(); keepAwake(); };
  $('sounds-open').onclick = () => {
    status('');
    renderSounds();
    $('sound-dialog').showModal();
  };
  $('sounds-close').onclick = () => $('sound-dialog').close();
  $('dim').onclick = () => {
    state.awake = true;
    $('awake').checked = true;
    $('dimmer').hidden = false;
    unlockSound();
    save();
    keepAwake();
  };
  $('dimmer').onclick = () => { $('dimmer').hidden = true; stopAlert(); };

  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); keepAwake(); } });
  // Flashing stops on the first click or key press after you come back.
  document.addEventListener('keydown', () => { if (alertText) stopAlert(); });
  document.addEventListener('pointerdown', (event) => {
    if (alertText && !event.target.closest('#dimmer')) setTimeout(stopAlert, 300);
  });
  window.addEventListener('beforeunload', (event) => {
    if (runs().some((r) => !r.done && r.pausedAt === null) || state.events.some((e) => !e.done)) event.preventDefault();
  });

  // ---------- Custom timer builder ----------
  let editing = null;
  let opened = null; // the timer the form was filled from

  function stepRow(step) {
    const number = (value, max, label) => {
      const input = el('input', { type: 'number', min: 0, max, value, required: true });
      input.setAttribute('aria-label', label);
      return input;
    };
    const name = el('input', { type: 'text', maxLength: 40, value: step.name, required: true });
    name.setAttribute('aria-label', 'Step name');
    const row = el('div', { className: 'step-row' }, name,
      number(Math.floor(step.secs / 60), 1440, 'Minutes'), 'm',
      number(step.secs % 60, 59, 'Seconds'), 's');
    row.append(el('button', { type: 'button', textContent: '✕', ariaLabel: 'Remove step', onclick: () => row.remove() }));
    return row;
  }

  const isBuiltIn = (id) => E.PRESETS.some((t) => t.id === id);
  const started = (run) => !run.done && !notStarted(run);

  // Editing changes the timer itself. With no timer given, it makes a new one.
  function openBuilder(source) {
    source = source && (find(source.id) || source);
    editing = source && (source.category === 'custom' || isBuiltIn(source.id)) ? source.id : null;
    const builtIn = isBuiltIn(editing);
    $('b-title').textContent = source ? 'Edit timer' : 'New timer';
    $('b-name').value = source ? source.name : '';
    $('b-kind').value = source ? source.kind : 'main';
    $('b-kind-label').hidden = builtIn; // built-in timers keep their type; "Move to clock" still works
    $('b-repeat').value = source ? source.repeat : 0;
    $('b-steps').replaceChildren(...(source ? source.steps : [{ name: 'Work', secs: 1500 }, { name: 'Break', secs: 300 }]).map(stepRow));
    $('b-delete').hidden = !editing || builtIn;
    $('b-restore').hidden = !state.edits[editing];
    $('b-save').textContent = source ? 'Update' : 'Save';
    $('b-copy').hidden = !source;
    opened = source || null;
    $('b-error').textContent = '';
    $('builder').showModal();
  }

  // A timer that's part way through keeps its old times until Reset, so no tracked time is lost.
  function refresh(t) {
    state.reminders = state.reminders.map((r) => (r.timer.id === t.id && !started(r) ? waiting(t) : r));
    if (state.main && state.main.timer.id === t.id) {
      if (!started(state.main)) state.main = waiting(t);
    }
    if (runs().some((r) => r.timer.id === t.id && started(r))) status('Saved. The new times apply after you Reset the running timer.');
  }

  $('b-restore').onclick = () => {
    delete state.edits[editing];
    $('builder').close();
    refresh(find(editing));
    changed();
  };
  $('b-add').onclick = () => $('b-steps').append(stepRow({ name: '', secs: 60 }));
  $('b-cancel').onclick = () => $('builder').close();
  function deleteTimer(id) {
    state.custom = state.custom.filter((t) => t.id !== id);
    state.favorites = state.favorites.filter((other) => other !== id);
    state.reminders = state.reminders.filter((r) => r.timer.id !== id);
    if (state.main && state.main.timer.id === id) state.main = null;
    if (state.selected === id) state.selected = 'pomodoro';
    state.soundTarget = state.selected;
    changed();
  }
  $('b-delete').onclick = () => {
    const id = editing;
    const name = find(id).name;
    const lost = () => runs().filter((r) => r.timer.id === id && atRisk(r));
    $('builder').close();
    // Each unlogged copy gets the "Finish session" form before the timer goes.
    const saveThenDelete = () => {
      const next = lost().find(canSave);
      if (next) finishSession(next, saveThenDelete);
      else deleteTimer(id);
    };
    ask({ title: 'Delete ' + name + '?', runs: lost(), verb: 'delete', keep: 'Cancel', save: saveThenDelete, go: () => deleteTimer(id) });
    if (!lost().length) $('sw-text').textContent = 'This removes the timer for good.';
  };
  $('builder-form').onsubmit = (event) => {
    const steps = [...$('b-steps').children].map((row) => {
      const [name, minutes, seconds] = row.querySelectorAll('input');
      return { name: name.value.trim(), secs: Number(minutes.value) * 60 + Number(seconds.value) };
    });
    let name = $('b-name').value.trim();
    if (!name || !steps.length || steps.some((s) => !s.name || s.secs < 1)) {
      event.preventDefault();
      $('b-error').textContent = 'Give the timer and each step a name, and each step at least 1 second.';
      return;
    }
    const repeat = Number($('b-repeat').value);
    const summary = steps.map((s) => E.format(s.secs * 1000)).join(' / ').slice(0, 40);
    // "Save as custom" leaves the timer you opened as it was and makes a separate one.
    const copy = Boolean(event.submitter) && event.submitter.value === 'copy';
    if (copy && name === opened.name) name = (name + ' (mine)').slice(-40);
    if (!copy && isBuiltIn(editing)) {
      const original = E.PRESETS.find((t) => t.id === editing);
      // Saving without changing anything keeps the original description.
      const same = name === original.name && repeat === original.repeat && JSON.stringify(steps) === JSON.stringify(original.steps);
      if (same) delete state.edits[editing];
      else state.edits[editing] = { name, steps, repeat, desc: original.keepDesc ? original.desc : summary };
      refresh(find(editing));
      state.soundTarget = editing;
      return changed();
    }
    const kind = $('b-kind').value;
    const id = (!copy && editing) || 'custom-' + Date.now();
    const t = { id, category: 'custom', kind, name, steps, repeat, desc: summary };
    // Breathing and exercise timers keep their short cues and breathing circle.
    if (opened && opened.quiet) t.quiet = true;
    if (opened && opened.breathing) t.breathing = true;
    state.custom = state.custom.some((old) => old.id === id) ? state.custom.map((old) => (old.id === id ? t : old)) : state.custom.concat(t);
    refresh(t);
    if (kind === 'main' && !state.reminders.some((r) => r.timer.id === t.id)) state.selected = t.id;
    state.soundTarget = t.id;
    state.tab = 'custom';
    changed();
  };

  // ---------- Backup ----------
  const KEPT = ['favorites', 'custom', 'edits', 'sounds', 'stepSounds', 'videos', 'events', 'volume', 'activity', 'subjects'];
  const settings = () => Object.fromEntries(KEPT.map((name) => [name, state[name]]));
  const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  let incoming = null;
  let clashes = [];

  $('backup-save').onclick = () => {
    const file = { app: 'chronos', saved: Date.now(), log: L.data(), settings: settings() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
    el('a', { href: url, download: 'chronos-backup-' + L.day(Date.now()) + '.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('backup-note').textContent = 'Backup downloaded.';
  };

  $('backup-load').onclick = () => $('backup-file').click();
  $('backup-file').onchange = async () => {
    const file = $('backup-file').files[0];
    $('backup-file').value = '';
    if (!file) return;
    incoming = file.size < 20e6 ? L.readBackup(await file.text().catch(() => '')) : null;
    if (!incoming) {
      $('backup-note').textContent = "That isn't a Chronos backup file.";
      return;
    }
    $('backup-note').textContent = '';
    $('r-text').textContent = (incoming.saved ? 'Saved ' + new Date(incoming.saved).toLocaleString() + '. ' : '') + 'It has ' +
      [count(incoming.log.entries.length, 'session'), count(incoming.settings.custom.length, 'custom timer'),
        count(incoming.settings.events.length, 'event')].join(', ') + '.';
    clashes = L.overlaps(L.data(), incoming.log);
    $('r-warn').hidden = !clashes.length;
    $('r-warn').textContent = 'Warning: ' + count(clashes.length, 'session') + ' in the file ran at the same time as ' +
      'something already here. If you add or update, you can choose which to keep.';
    $('r-replace').textContent = 'Replace';
    $('restore').showModal();
  };

  function restore(mode, drop) {
    const before = new Set(L.data().entries.map((e) => e.id));
    $('restore').close();
    if (!L.restore(incoming.log, mode, drop)) {
      $('backup-note').textContent = "Your browser couldn't save this. Its storage may be full or turned off.";
      return;
    }
    Object.assign(state, L.mergeSettings(settings(), incoming.settings, mode));
    // Events that have gone by shouldn't all go off now.
    for (const e of state.events) if (e.at <= Date.now()) e.done = e.warned = true;
    $('volume').value = state.volume;
    incoming = null;
    changed();
    L.render();
    const after = L.data().entries;
    $('backup-note').textContent = mode === 'replace' ? 'Replaced with the backup: ' + count(after.length, 'session') + '.'
      : 'Done. ' + count(after.filter((e) => !before.has(e.id)).length, 'new session') + ' brought in.';
  }

  // One line per overlap, each with its own choice.
  let picking = 'add';
  const describe = (who, e) => el('div', {}, who + ': ' + e.task + ', ' + e.method + ', ' +
    L.span(e) + ' (' + L.duration(e.secs) + ')');
  function pickOverlaps(mode) {
    if (!clashes.length) return restore(mode);
    picking = mode;
    $('restore').close();
    $('o-list').replaceChildren(...clashes.map((clash) => {
      const pick = el('select', {}, ...[['both', 'Keep both'], ['mine', 'Keep what\'s here'], ['theirs', "Keep the file's"]]
        .map(([value, textContent]) => el('option', { value, textContent })));
      pick.setAttribute('aria-label', 'Which to keep');
      return el('li', {}, el('strong', { textContent: new Date(clash.theirs.end).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) }),
        ...clash.mine.map((m) => describe('Here', m)), describe('File', clash.theirs), pick);
    }));
    $('overlap').showModal();
  }
  const picks = () => [...$('o-list').querySelectorAll('select')];
  for (const value of ['both', 'mine', 'theirs']) $('o-' + value).onclick = () => picks().forEach((p) => { p.value = value; });
  $('o-go').onclick = () => {
    const drop = { mine: new Set(), theirs: new Set() };
    picks().forEach((p, i) => {
      if (p.value === 'mine') drop.theirs.add(clashes[i].theirs.id);
      if (p.value === 'theirs') for (const m of clashes[i].mine) drop.mine.add(m.id);
    });
    $('overlap').close();
    restore(picking, drop);
  };
  $('o-cancel').onclick = () => $('overlap').close();
  $('r-add').onclick = () => pickOverlaps('add');
  $('r-update').onclick = () => pickOverlaps('update');
  // Replacing can't be undone, so it takes a second press.
  $('r-replace').onclick = () => {
    if ($('r-replace').textContent === 'Replace') $('r-replace').textContent = 'Confirm replace';
    else restore('replace');
  };
  $('r-cancel').onclick = () => $('restore').close();

  // Removing many things can't be undone, so each choice takes a second press.
  const WIPES = { 'w-log': 'Clear log', 'w-all': 'Erase everything' };
  const unconfirmed = () => { for (const id in WIPES) $(id).textContent = WIPES[id]; };
  const confirmed = (id, action) => {
    $(id).onclick = () => {
      if ($(id).textContent === WIPES[id]) {
        unconfirmed();
        $(id).textContent = 'Press again';
      } else action();
    };
  };
  $('wipe-open').onclick = () => {
    unconfirmed();
    $('w-text').textContent = 'You have ' + count(L.data().entries.length, 'session') + " in your log. This can't be undone.";
    $('wipe').showModal();
  };
  confirmed('w-log', () => {
    $('wipe').close();
    if (!L.clear()) {
      $('backup-note').textContent = "Your browser couldn't save this. Its storage may be full or turned off.";
      return;
    }
    state.subjects = {};
    changed();
    L.render();
    $('backup-note').textContent = 'Log cleared.';
  });
  confirmed('w-all', () => {
    wiping = true;
    state.main = null;
    state.reminders = [];
    state.events = [];
    localStorage.removeItem(KEY);
    localStorage.removeItem(KEY + '-log');
    location.reload();
  });
  $('w-backup').onclick = () => $('backup-save').click();
  $('w-cancel').onclick = () => $('wipe').close();

  // ---------- Start up ----------
  $('v-date').value = window.TimeLog.day(Date.now());
  window.TimeLog.init();
  window.TimeLog.onRename = (activity, before, next) => {
    if (state.subjects[activity] === before) state.subjects[activity] = next;
    save();
  };
  renderDoing();
  showView(state.seenGuide ? 'app' : 'guide');
  renderPicker();
  renderNotify();
  loadUploads();
  tick();
  keepAwake();
  startClock();
})();
