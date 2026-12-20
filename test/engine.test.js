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
