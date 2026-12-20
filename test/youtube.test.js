const test = require('node:test');
const assert = require('node:assert');
const { parse } = require('../youtube.js');

test('reads the video ID from common YouTube links', () => {
  for (const link of [
    'https://www.youtube.com/watch?v=jNQXAC9IVRw&t=4',
    'youtu.be/jNQXAC9IVRw?si=abc',
    'https://m.youtube.com/shorts/jNQXAC9IVRw',
    'https://music.youtube.com/watch?v=jNQXAC9IVRw',
  ]) assert.strictEqual(parse(link), 'jNQXAC9IVRw', link);
});

test('rejects anything else', () => {
  for (const link of ['', 'hello', 'https://example.com/watch?v=jNQXAC9IVRw', 'https://youtube.com.evil.test/watch?v=jNQXAC9IVRw',
    'javascript:alert(1)', 'https://youtube.com/watch?v=short']) assert.strictEqual(parse(link), null, link);
});
