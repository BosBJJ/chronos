const test = require('node:test');
const assert = require('node:assert');
const E = require('../engine.js');

const preset = (id) => E.PRESETS.find((t) => t.id === id);
const MIN = 60000;

test('pomodoro takes a long break after the fourth round, then repeats', () => {
  const run = E.createRun(preset('pomodoro'), 0);
  const events = E.tick(run, 130 * MIN);
  assert.deepStrictEqual(events.filter((e) => e.to.name === 'Long break').length, 1);
  assert.strictEqual(run.index, 0);
  assert.strictEqual(run.cycle, 2);
});

test('pausing does not consume time', () => {
  const run = E.createRun(preset('timebox'), 0);
  E.pause(run, 5 * MIN);
  assert.deepStrictEqual(E.tick(run, 60 * MIN), []);
  E.resume(run, 60 * MIN);
  assert.strictEqual(E.remaining(run, 60 * MIN), 10 * MIN);
});

test('finite timers finish once', () => {
  const run = E.createRun(preset('tabata'), 0);
  const events = E.tick(run, 60 * MIN);
  assert.strictEqual(run.done, true);
  assert.strictEqual(events.at(-1).to, null);
  assert.strictEqual(events.at(-1).at, (10 + 8 * 30) * 1000);
  assert.deepStrictEqual(E.tick(run, 90 * MIN), []);
});

test('flowtime counts up and the break is a fifth of the focus time', () => {
  const run = E.createRun(preset('flowtime'), 0);
  assert.deepStrictEqual(E.tick(run, 50 * MIN), []);
  E.takeBreak(run, 50 * MIN);
  assert.strictEqual(E.remaining(run, 50 * MIN), 10 * MIN);
  E.tick(run, 60 * MIN);
  assert.strictEqual(E.isCountUp(run), true);
});

test('skip keeps a paused timer paused', () => {
  const run = E.createRun(preset('52-17'), 0);
  E.pause(run, MIN);
  E.skip(run, 2 * MIN);
  assert.strictEqual(E.current(run).name, 'Break');
  assert.strictEqual(E.remaining(run, 30 * MIN), 17 * MIN);
});

test('changing a run does not change the preset', () => {
  const run = E.createRun(preset('flowtime'), 0);
  E.takeBreak(run, 100 * MIN);
  assert.strictEqual(preset('flowtime').steps[1].secs, 300);
});

test('time formatting', () => {
  assert.strictEqual(E.format(61001, true), '01:02');
  assert.strictEqual(E.format(3600000), '1:00:00');
});

test('a stopwatch counts up, holds while paused, and never alerts', () => {
  const run = E.createRun({ flow: true, steps: [{ name: 'Elapsed', secs: 0 }], repeat: 1 }, 0);
  assert.deepStrictEqual(E.tick(run, 90 * MIN), []);
  E.pause(run, 2 * MIN);
  assert.strictEqual(E.elapsed(run, 9 * MIN), 2 * MIN);
});

test('an event alerts at the reminder and again at its time, once each', () => {
  const events = [{ at: 60 * MIN, before: 15 }];
  assert.deepStrictEqual(E.dueEvents(events, 44 * MIN), []);
  assert.strictEqual(E.dueEvents(events, 45 * MIN)[0].type, 'reminder');
  assert.deepStrictEqual(E.dueEvents(events, 50 * MIN), []);
  assert.strictEqual(E.dueEvents(events, 60 * MIN)[0].type, 'time');
  assert.deepStrictEqual(E.dueEvents(events, 90 * MIN), []);
});

test('after sleeping through both, only the event itself alerts', () => {
  assert.deepStrictEqual(E.dueEvents([{ at: MIN, before: 1 }], 5 * MIN).map((d) => d.type), ['time']);
});

test('shortening a block affects that round only', () => {
  const run = E.createRun(preset('52-17'), 0);
  run.shorten = { index: 0, cycle: 1, secs: 600 };
  assert.strictEqual(E.tick(run, 10 * MIN).length, 1);
  E.tick(run, 27 * MIN);
  assert.strictEqual(run.cycle, 2);
  assert.strictEqual(E.remaining(run, 27 * MIN), 52 * MIN);
});

test('focused time counts work, not breaks or pauses', () => {
  const run = E.createRun(preset('pomodoro'), 0);
  E.tick(run, 60 * MIN); // two full rounds
  assert.strictEqual(E.focused(run, 60 * MIN), 50 * MIN);
  E.pause(run, 67 * MIN);
  assert.strictEqual(E.focused(run, 90 * MIN), 57 * MIN);
  E.skip(run, 90 * MIN);
  assert.strictEqual(E.focused(run, 90 * MIN), 57 * MIN);
});

test('flowtime counts the focus stretch even if paused before the break', () => {
  const run = E.createRun(preset('flowtime'), 0);
  E.pause(run, 20 * MIN);
  E.takeBreak(run, 40 * MIN);
  assert.strictEqual(E.focused(run, 40 * MIN), 20 * MIN);
});

test("a focus timer holds after a long break until you're back", () => {
  const E = require('../engine.js');
  const run = E.createRun(E.PRESETS.find((t) => t.id === 'pomodoro'), 0);
  E.tick(run, 9 * 3600000);
  assert.deepStrictEqual([run.cycle, run.index, run.away], [2, 0, true]);
  assert.strictEqual(E.focused(run, 9 * 3600000), 100 * 60000);
  E.resume(run, 9 * 3600000);
  assert.strictEqual(run.away, undefined);
  assert.strictEqual(E.remaining(run, 9 * 3600000), 25 * 60000);
});

test('remembers when you really started, pauses and waiting aside', () => {
  const run = E.createRun(E.PRESETS.find((t) => t.id === 'pomodoro'), 0);
  E.pause(run, 0);
  E.resume(run, 5000); // waited before starting
  E.pause(run, 10000);
  E.resume(run, 60000);
  assert.strictEqual(run.began, 5000);
});
