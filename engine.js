// Timer logic with no page code, so it runs in the browser and in Node tests.
// All times come from the clock (milliseconds), never from counting ticks.
(function (root) {
  'use strict';

  const MIN = 60;
  const step = (name, secs, label) => (label ? { name, secs, label } : { name, secs });

  function pomodoro() {
    const steps = [];
    for (let i = 1; i <= 4; i++) {
      const label = 'Round ' + i + ' of 4';
      steps.push(step('Work', 25 * MIN, label));
      steps.push(i < 4 ? step('Short break', 5 * MIN, label) : step('Long break', 15 * MIN, label));
    }
    return steps;
  }

  function rounds(count, parts, leadIn) {
    const steps = leadIn ? [step('Get ready', leadIn)] : [];
    for (let i = 1; i <= count; i++) {
      for (const [name, secs] of parts) steps.push(step(name, secs, 'Round ' + i + ' of ' + count));
    }
    return steps;
  }

  // kind: "main" timers run one at a time, "reminder" timers run alongside.
  // quiet: short cues between steps, full alert only when it finishes.
  const timer = (id, category, name, desc, steps, repeat, extra) =>
    Object.assign({ id, category, name, desc, steps, repeat, kind: category === 'health' ? 'reminder' : 'main' }, extra);

  const PRESETS = [
    timer('pomodoro', 'focus', 'Pomodoro', '25 / 5, long break after 4', pomodoro(), 0),
    timer('52-17', 'focus', '52/17', '52 work / 17 break', [step('Work', 52 * MIN), step('Break', 17 * MIN)], 0),
    timer('ultradian', 'focus', '90-minute block', '90 work / 20 break', [step('Deep work', 90 * MIN), step('Break', 20 * MIN)], 0),
    timer('flowtime', 'focus', 'Flowtime', 'Count up, break is 1/5', [step('Focus', 0), step('Break', 5 * MIN)], 0, { flow: true }),
    timer('timebox', 'focus', 'Timebox', 'One 15 minute block', [step('Timebox', 15 * MIN)], 1),
    timer('10-2', 'focus', '10+2', '10 work / 2 break, 5 times', rounds(5, [['Work', 10 * MIN], ['Break', 2 * MIN]]), 1),
    timer('animedoro', 'focus', 'Animedoro', '45 work / 20 episode', [step('Work', 45 * MIN), step('Watch an episode', 20 * MIN)], 0),
    timer('20-20-20', 'health', '20-20-20', 'Rest your eyes every 20 min', [step('Screen time', 20 * MIN), step('Look 20 feet away', 20)], 0),
    timer('20-8-2', 'health', '20-8-2', 'Sit, stand, move', [step('Sit', 20 * MIN), step('Stand', 8 * MIN), step('Move and stretch', 2 * MIN)], 0),
    timer('microbreak', 'health', 'Microbreak', '45 sec every 20 min', [step('Working', 20 * MIN), step('Microbreak', 45)], 0),
    timer('tabata', 'exercise', 'Tabata', '20 on / 10 off, 8 rounds', rounds(8, [['Go hard', 20], ['Rest', 10]], 10), 1, { quiet: true }),
    timer('emom', 'exercise', 'EMOM', 'Every minute, 10 minutes', rounds(10, [['Do your reps', 60]], 10), 1, { quiet: true }),
    timer('amrap', 'exercise', 'AMRAP', 'As many rounds as you can, 12 min', [step('Get ready', 10), step('Go', 12 * MIN)], 1, { quiet: true }),
    timer('snack', 'health', 'Exercise snack', '2-5 minutes of light movement after eating', [step('Light movement', 5 * MIN)], 1, { keepDesc: true }),
    timer('box', 'breathing', 'Box breathing', '4-4-4-4', rounds(8, [['Breathe in', 4], ['Hold', 4], ['Breathe out', 4], ['Hold', 4]]), 1, { quiet: true, breathing: true }),
    timer('478', 'breathing', '4-7-8 breathing', 'In 4, hold 7, out 8', rounds(4, [['Breathe in', 4], ['Hold', 7], ['Breathe out', 8]]), 1, { quiet: true, breathing: true }),
  ];

  const copy = (value) => JSON.parse(JSON.stringify(value));

  function createRun(source, now) {
    return { timer: copy(source), index: 0, cycle: 1, stepStart: now, pausedAt: null, done: false, began: now };
  }

  // One block can be shortened (to finish before an event) without changing later rounds.
  function current(run) {
    const step = run.timer.steps[run.index];
    const cut = run.shorten;
    return cut && cut.index === run.index && cut.cycle === run.cycle ? Object.assign({}, step, { secs: cut.secs }) : step;
  }
  const isCountUp = (run) => Boolean(run.timer.flow) && run.index === 0;
  const clockNow = (run, now) => (run.pausedAt === null ? now : run.pausedAt);
  const elapsed = (run, now) => Math.max(0, clockNow(run, now) - run.stepStart);
  const remaining = (run, now) => Math.max(0, current(run).secs * 1000 - elapsed(run, now));

  const isWork = (step) => !/break|episode|get ready/i.test(step.name);

  // Total work time so far, including the block in progress.
  const focused = (run, now) => (run.focused || 0) + (!run.done && isWork(current(run)) ? elapsed(run, now) : 0);

  // Move to the next step, starting it at time "at". Returns what happened.
  function advance(run, at) {
    const from = current(run);
    // Keep a tally of work time: breaks don't count, and neither does time spent paused.
    if (isWork(from)) run.focused = (run.focused || 0) + Math.min(elapsed(run, at), from.secs ? from.secs * 1000 : Infinity);
    if (run.index + 1 < run.timer.steps.length) {
      run.index++;
    } else if (run.timer.repeat === 0 || run.cycle < run.timer.repeat) {
      run.index = 0;
      run.cycle++;
    } else {
      run.done = true;
    }
    run.stepStart = at;
    return { from, to: run.done ? null : current(run), at };
  }

  const endsLongBreak = (timer, step) => (timer.category === 'focus' || (timer.category === 'custom' && timer.kind === 'main')) &&
    /break|episode/i.test(step.name) && step.secs >= 15 * 60;

  // Catch the run up to "now". After sleep this can return many events.
  function tick(run, now) {
    const events = [];
    while (!run.done && run.pausedAt === null && !isCountUp(run) && events.length < 100000) {
      const end = run.stepStart + current(run).secs * 1000;
      if (now < end) break;
      const event = advance(run, end);
      events.push(event);
      // After a long break, a work timer holds until you say you're back, so an empty chair isn't counted.
      if (!run.done && endsLongBreak(run.timer, event.from)) {
        run.pausedAt = end;
        run.away = event.wait = true;
      }
    }
    return events;
  }

  // "began" is when you really started, for the log. Waiting on the clock beforehand doesn't count.
  const untouched = (run) => run.pausedAt === run.stepStart && run.index === 0 && run.cycle === 1;

  function pause(run, now) {
    if (run.pausedAt === null) run.pausedAt = now;
  }

  function resume(run, now) {
    if (run.pausedAt === null) return;
    if (!run.began || untouched(run)) run.began = now;
    run.stepStart += now - run.pausedAt;
    run.pausedAt = null;
    delete run.away;
  }

  function skip(run, now) {
    const wasPaused = run.pausedAt !== null;
    if (untouched(run)) run.began = null;
    const event = advance(run, now);
    if (wasPaused) run.pausedAt = now;
    return event;
  }

  // Flowtime: end the focus stretch and start a break one fifth as long.
  function takeBreak(run, now) {
    if (!isCountUp(run)) return null;
    const secs = Math.max(60, Math.round(elapsed(run, now) / 5000));
    run.timer.steps[1].secs = secs;
    resume(run, now);
    return advance(run, now);
  }

  const warnAt = (event) => event.at - event.before * 60000;

  // Which events need an alert now. Marks them, so each alert happens once.
  function dueEvents(events, now) {
    const due = [];
    for (const event of events) {
      if (event.done) continue;
      if (now >= event.at) {
        event.done = event.warned = true;
        due.push({ event, type: 'time' });
      } else if (!event.warned && event.before > 0 && now >= warnAt(event)) {
        event.warned = true;
        due.push({ event, type: 'reminder' });
      }
    }
    return due;
  }

  function format(ms, roundUp) {
    const total = roundUp ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h ? h + ':' + String(m).padStart(2, '0') + ':' + s : String(m).padStart(2, '0') + ':' + s;
  }

  const api = { PRESETS, createRun, current, isCountUp, elapsed, remaining, tick, pause, resume, skip, takeBreak, focused, warnAt, dueEvents, format };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(this);
