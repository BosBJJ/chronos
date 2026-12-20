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
    { favorites: [], custom: [], sounds: {}, volume: 70, selected: 'pomodoro', soundTarget: 'pomodoro', tab: null, main: null, reminders: [], awake: false, seenGuide: false, videos: [], stepSounds: {} },
    saved
  );
  state.reminders = state.reminders.filter((r) => r.timer.id !== 'quick');
  state.tab = state.tab || (state.favorites.length ? 'favorites' : 'focus');

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      status("Your browser isn't saving settings, so they'll be lost when you close the page.");
    }
  }

  const allTimers = () => E.PRESETS.concat(state.custom);
  const find = (id) => allTimers().find((t) => t.id === id);
  const selected = () => find(state.selected) || E.PRESETS[0];
  const runs = () => (state.main ? [state.main] : []).concat(state.reminders);
  // The timer the sound menu applies to: the last one clicked, reminders included.
  const soundTimer = () => find(state.soundTarget) || selected();
  const soundFor = (id) => state.sounds[id] || 'bell';
  const volume = () => state.volume / 100;
  const stepKey = (id, step) => id + '|' + step;
  const soundForStep = (id, step) => state.stepSounds[stepKey(id, step)] || soundFor(id);

  function status(text) { $('status').textContent = text; }

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  // ---------- Cards and tabs ----------
  function renderPicker() {
    $('tabs').replaceChildren(...TABS.map(([id, label]) => {
      const button = el('button', { type: 'button', textContent: label, onclick: () => { state.tab = id; save(); renderPicker(); } });
      button.setAttribute('aria-pressed', String(state.tab === id));
      return button;
    }));

    const shown = allTimers().filter((t) =>
      state.tab === 'favorites' ? state.favorites.includes(t.id) : t.category === state.tab);
    const cards = shown.map((t) => {
      const fav = state.favorites.includes(t.id);
      const active = t.kind === 'reminder' ? state.reminders.some((r) => r.timer.id === t.id) : t.id === state.selected;
      const pick = el('button', { type: 'button', className: 'pick', onclick: () => choose(t) },
        el('span', { textContent: t.name }), el('small', { textContent: t.desc }));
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
    $('cards').replaceChildren(...cards);
  }

  function choose(t) {
    state.soundTarget = t.id;
    if (t.kind === 'main') {
      state.selected = t.id;
      const twin = state.reminders.find((r) => r.timer.id === t.id);
      if (twin && (!state.main || state.main.done)) takeFromList(twin);
    } else if (!runs().some((r) => r.timer.id === t.id)) state.reminders.push(waiting(t));
    changed();
  }

  // ---------- Controls ----------
  function unlockSound() {
    S.unlock().then(showResume, showResume);
  }

  function showResume() {
    $('resume').hidden = S.ready() || !runs().some((r) => !r.done && r.pausedAt === null);
  }

  // An added timer waits, paused at its full length, until it's started.
  function waiting(timer) {
    const now = Date.now();
    const run = E.createRun(timer, now);
    E.pause(run, now);
    return run;
  }
  const notStarted = (run) => run.pausedAt !== null && run.pausedAt === run.stepStart && run.index === 0 && run.cycle === 1;

  // The panel shows the running main timer, or a preview of the selected one.
  const mainIsSelected = () => state.main && state.main.timer.id === state.selected;

  function startPause() {
    unlockSound();
    const now = Date.now();
    const run = state.main;
    const t = selected();
    if (!run || run.done) {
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
      const twin = listed(selected());
      if (twin) takeFromList(twin);
      else state.main = E.createRun(selected(), now);
      E.resume(state.main, now);
    }
    state.reminders.forEach((r) => E.resume(r, now));
    changed();
  };
  $('reset').onclick = () => {
    state.main = state.main && !find(state.main.timer.id) ? waiting(state.main.timer) : null;
    stopAlert();
    changed();
  };
  $('remove').onclick = () => {
    const next = state.reminders.find((r) => !r.done);
    if (next) takeFromList(next);
    else {
      state.main = null;
      state.selected = '';
    }
    stopAlert();
    changed();
  };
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
  $('switch-btn').onclick = () => {
    unlockSound();
    state.main = E.createRun(selected(), Date.now());
    changed();
  };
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
    $('phase').textContent = done ? 'Finished' : step.name + (step.label ? ', ' + step.label.toLowerCase() : '') +
      (t.repeat !== 1 && view.cycle > 1 ? ' (cycle ' + view.cycle + ')' : '');
    $('time').textContent = done ? '00:00' : countUp ? E.format(run ? E.elapsed(run, now) : 0) : E.format(run ? E.remaining(run, now) : step.secs * 1000, true);
    const upcoming = t.steps[view.index + 1] || (t.repeat === 0 || view.cycle < t.repeat ? t.steps[0] : null);
    $('next').textContent = done ? '' : countUp ? (t.id === 'stopwatch' ? '' : 'Press "Take a break" when your focus fades') :
      upcoming ? 'Next: ' + upcoming.name + (upcoming.secs ? ', ' + E.format(upcoming.secs * 1000) : '') : 'Last step';
    $('start').textContent = !run || done || notStarted(run) ? 'Start' : run.pausedAt === null ? 'Pause' : 'Resume';
    $('break').hidden = !(run && countUp && !done && t.id !== 'stopwatch' && !notStarted(run));
    $('skip').hidden = !run || done || countUp;
    $('reset').hidden = !run;
    $('customize').hidden = Boolean(t.flow);

    const wanted = selected();
    $('switch').hidden = !(state.main && !state.main.done && find(state.selected) && wanted.id !== state.main.timer.id);
    $('switch-btn').textContent = 'Stop this and start ' + wanted.name;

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

  function renderReminders() {
    const now = Date.now();
    const list = $('reminders');
    $('no-reminders').hidden = state.reminders.length > 0;
    // Offered while something alongside is waiting or paused.
    $('start-all').hidden = !state.reminders.some((r) => !r.done && r.pausedAt !== null);
    // Rebuild only when the set of reminders or their buttons change, so clicks aren't lost.
    const shape = state.reminders.map((r) => [r.timer.id, r.stepStart, r.done, r.pausedAt === null].join()).join();
    if (list.dataset.shape !== shape) {
      list.dataset.shape = shape;
      list.replaceChildren(...state.reminders.map((r) => {
        const toggle = el('button', { type: 'button', textContent: r.done ? 'Restart' : r.pausedAt === null ? 'Pause' : notStarted(r) ? 'Start' : 'Resume', onclick: () => {
          unlockSound();
          if (r.done) Object.assign(r, E.createRun(r.timer, Date.now()));
          else if (r.pausedAt === null) E.pause(r, Date.now());
          else E.resume(r, Date.now());
          changed();
        } });
        const reset = el('button', { type: 'button', textContent: 'Reset', onclick: () => {
          Object.assign(r, waiting(r.timer));
          changed();
        } });
        const drop = el('button', { type: 'button', textContent: 'Remove', onclick: () => {
          state.reminders = state.reminders.filter((other) => other !== r);
          changed();
        } });
        const edit = el('button', { type: 'button', textContent: 'Edit', onclick: () => openBuilder(r.timer) });
        const rest = el('button', { type: 'button', textContent: 'Take a break', onclick: () => {
          unlockSound();
          announce([[r, E.takeBreak(r, Date.now())]], false);
          changed();
        } });
        const extra = r.timer.id === 'stopwatch' ? [reset] : r.timer.flow ? (E.isCountUp(r) && !notStarted(r) ? [rest] : []) : [edit];
        const move = el('button', { type: 'button', textContent: 'Move to clock', onclick: () => moveToClock(r) });
        return el('li', {}, el('span', {}), toggle, move, ...extra, drop);
      }));
    }
    state.reminders.forEach((r, i) => {
      if (E.isCountUp(r)) {
        list.children[i].firstChild.textContent = r.timer.name + ': ' + E.format(E.elapsed(r, now)) + (notStarted(r) ? ' (not started)' : '');
        return;
      }
      list.children[i].firstChild.textContent = r.timer.name + ': ' +
        (r.done ? 'finished' : E.current(r).name + ', ' + E.format(E.remaining(r, now), true) + (notStarted(r) ? ' (not started)' : ''));
    });
  }

  // ---------- Stopwatches ----------
  // A stopwatch is a single count-up step, so it never alerts.
  $('quick').onsubmit = (event) => {
    event.preventDefault();
    const name = $('q-name').value.trim() || 'Stopwatch';
    const t = { id: 'stopwatch', category: 'stopwatch', kind: 'reminder', name, flow: true, steps: [{ name: 'Elapsed', secs: 0 }], repeat: 1 };
    state.reminders.push(waiting(t));
    $('q-name').value = '';
    changed();
  };

  // ---------- Guide page ----------
  const GROUPS = [['focus', 'Focus'], ['health', 'Health reminders'], ['exercise', 'Exercise'], ['breathing', 'Breathing']];

  // "Add this timer" puts it in "Running alongside", waiting to be started. Any kind can go there.
  const listed = (t) => state.reminders.find((r) => r.timer.id === t.id);

  function togglePick(t) {
    const run = listed(t);
    if (run) state.reminders = state.reminders.filter((r) => r !== run);
    else {
      state.reminders.push(waiting(t));
      state.soundTarget = t.id;
    }
    changed();
    renderGuide();
  }

  function showGuide(show) {
    if (show) renderGuide();
    $('guide').hidden = !show;
    $('app').hidden = show;
    $('help').textContent = show ? 'Back to timers' : 'Help';
    window.scrollTo(0, 0);
  }

  function closeGuide() {
    state.seenGuide = true;
    if (!state.main || state.main.done) {
      const main = state.reminders.find((r) => find(r.timer.id) && find(r.timer.id).kind === 'main' && !r.done);
      if (main) takeFromList(main);
    }
    changed();
    showGuide(false);
  }

  function renderGuide() {
    const entry = (name, text, ...extra) => el('div', { className: 'box' }, el('h3', { textContent: name }), el('p', { textContent: text }), ...extra);
    const sections = GROUPS.flatMap(([category, title]) => [
      el('h2', { textContent: title }),
      ...E.PRESETS.filter((t) => t.category === category).map((t) => {
        const run = listed(t);
        // Once started, remove it from the timer list instead, so progress isn't lost by accident.
        const started = Boolean(run) && !notStarted(run);
        const label = started ? '✓ Added and started' : run ? '✓ Added' : 'Add this timer';
        const button = el('button', { type: 'button', textContent: label, disabled: started, onclick: () => {
          togglePick(t);
          // The list was redrawn, so put keyboard focus back on the same button.
          $('guide-list').querySelector('[data-id="' + t.id + '"]').focus({ preventScroll: true });
        } });
        button.dataset.id = t.id;
        button.setAttribute('aria-pressed', String(Boolean(run)));
        return entry(t.name, window.GUIDE[t.id], button);
      }),
    ]);
    sections.push(
      el('h2', { textContent: 'Your own' }),
      entry('Stopwatch', 'Counts up from zero alongside your other timers. Add one, then press Start or "Start all timers".'),
      entry('Custom timer', 'Build your own steps in the Custom tab, and choose whether it repeats.'));
    $('guide-list').replaceChildren(...sections);
    const count = E.PRESETS.filter(listed).length;
    $('picked').textContent = count === 1 ? '1 timer added' : count + ' timers added';
  }

  $('help').onclick = () => ($('guide').hidden ? showGuide(true) : closeGuide());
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
      messages.push(t.name + ': ' + (event.to ? 'time for ' + event.to.name.toLowerCase() : 'finished'));
      const id = soundForStep(t.id, step);
      if (id.startsWith('yt-')) video = video || { id, run };
      else soundId = soundId || id;
    }
    if (soundId && Date.now() - lastSound > 1500) {
      lastSound = Date.now();
      S.play(soundId, volume());
    } else if (cueOnly && !soundId && !video) {
      S.cue(volume());
    }
    if (video) playVideo(video.id, video.run);
    if (!messages.length) return;

    alertText = (away ? 'While you were away. ' : '') + messages.join('. ');
    $('alert-text').textContent = alertText;
    $('alert').hidden = false;
    $('dimmer').classList.add('ringing');
    if ('Notification' in window && Notification.permission === 'granted' && (document.hidden || !document.hasFocus())) {
      try {
        const note = new Notification('Ultimate Timer', { body: alertText, tag: 'ultimate-timer', renotify: true });
        note.onclick = () => { window.focus(); note.close(); };
      } catch { /* Some mobile browsers don't allow page notifications. */ }
    }
  }

  function stopAlert() {
    alertText = '';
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
      : 'Ultimate Timer';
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
    render();
  }

  function render() {
    renderPanel();
    renderReminders();
    updateTab();
    showResume();
  }

  function changed() {
    save();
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
    const title = step === 'Finished' ? 'When it finishes' : 'When "' + step + '" starts';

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
    $('sound-timer').replaceChildren(...allTimers().map((x) => el('option', { value: x.id, textContent: x.name })));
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
    if (runs().some((r) => !r.done && r.pausedAt === null)) event.preventDefault();
  });

  // ---------- Custom timer builder ----------
  let editing = null;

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

  function openBuilder(source) {
    editing = source && source.category === 'custom' ? source.id : null;
    $('b-name').value = source ? source.name + (editing ? '' : ' (mine)') : '';
    $('b-kind').value = source ? source.kind : 'main';
    $('b-repeat').value = source ? source.repeat : 0;
    $('b-steps').replaceChildren(...(source ? source.steps : [{ name: 'Work', secs: 1500 }, { name: 'Break', secs: 300 }]).map(stepRow));
    $('b-delete').hidden = !editing;
    $('b-error').textContent = '';
    $('builder').showModal();
  }

  $('b-add').onclick = () => $('b-steps').append(stepRow({ name: '', secs: 60 }));
  $('b-cancel').onclick = () => $('builder').close();
  $('b-delete').onclick = () => {
    state.custom = state.custom.filter((t) => t.id !== editing);
    state.favorites = state.favorites.filter((id) => id !== editing);
    state.reminders = state.reminders.filter((r) => r.timer.id !== editing);
    if (state.main && state.main.timer.id === editing) state.main = null;
    if (state.selected === editing) state.selected = 'pomodoro';
    state.soundTarget = state.selected;
    $('builder').close();
    changed();
  };
  $('builder-form').onsubmit = (event) => {
    const steps = [...$('b-steps').children].map((row) => {
      const [name, minutes, seconds] = row.querySelectorAll('input');
      return { name: name.value.trim(), secs: Number(minutes.value) * 60 + Number(seconds.value) };
    });
    const name = $('b-name').value.trim();
    if (!name || !steps.length || steps.some((s) => !s.name || s.secs < 1)) {
      event.preventDefault();
      $('b-error').textContent = 'Give the timer and each step a name, and each step at least 1 second.';
      return;
    }
    const kind = $('b-kind').value;
    const t = {
      id: editing || 'custom-' + Date.now(), category: 'custom', kind, name, steps,
      repeat: Number($('b-repeat').value),
      desc: steps.map((s) => E.format(s.secs * 1000)).join(' / ').slice(0, 40),
    };
    state.custom = editing ? state.custom.map((old) => (old.id === editing ? t : old)) : state.custom.concat(t);
    // A running copy of an edited timer is out of date, so stop it.
    // An edited timer stays in the list, ready to start again.
    state.reminders = state.reminders.map((r) => (r.timer.id === t.id ? waiting(t) : r));
    if (state.main && state.main.timer.id === t.id) state.main = null;
    if (kind === 'main') state.selected = t.id;
    state.soundTarget = t.id;
    state.tab = 'custom';
    changed();
  };

  // ---------- Start up ----------
  showGuide(!state.seenGuide);
  renderPicker();
  renderNotify();
  loadUploads();
  tick();
  keepAwake();
  startClock();
})();
