// Built-in sounds are generated in the browser. Uploaded sounds are kept in IndexedDB.
(function (root) {
  'use strict';

  // Each note: [frequency in Hz, start in seconds, length in seconds, wave]
  const BUILT_IN = {
    bell: { name: 'Soft bell', notes: [[880, 0, 1.4, 'sine'], [1320, 0, 1, 'sine']] },
    chime: { name: 'Chime', notes: [[523, 0, 0.5, 'sine'], [659, 0.18, 0.5, 'sine'], [784, 0.36, 0.9, 'sine']] },
    beep: { name: 'Digital beep', notes: [[1000, 0, 0.12, 'square'], [1000, 0.2, 0.12, 'square'], [1000, 0.4, 0.12, 'square']] },
    marimba: { name: 'Marimba', notes: [[392, 0, 0.35, 'triangle'], [587, 0.15, 0.35, 'triangle'], [784, 0.3, 0.5, 'triangle']] },
    gong: { name: 'Gong', notes: [[196, 0, 2.5, 'sine'], [294, 0, 1.8, 'sine'], [415, 0, 1, 'sine']] },
    none: { name: 'Silent', notes: [] },
  };

  let ctx = null;
  const buffers = new Map();

  // Must first be called from a click, or the browser keeps audio blocked.
  function unlock() {
    const Ctx = root.AudioContext || root.webkitAudioContext;
    if (!Ctx) return Promise.resolve();
    ctx = ctx || new Ctx();
    return ctx.state === 'running' ? Promise.resolve() : ctx.resume();
  }

  const ready = () => Boolean(ctx) && ctx.state === 'running';

  function tone(freq, start, length, wave, volume) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const at = ctx.currentTime + start;
    osc.type = wave;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume), at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + length);
  }

  function cue(volume) {
    if (ready() && volume > 0) tone(660, 0, 0.15, 'sine', volume * 0.3);
  }

  function database() {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('ultimate-timer', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('sounds', { keyPath: 'id' });
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
  }

  async function store(mode, action) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('sounds', mode);
      const request = action(tx.objectStore('sounds'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
    }).finally(() => db.close());
  }

  const uploads = () => store('readonly', (s) => s.getAll());
  const remove = (id) => store('readwrite', (s) => s.delete(id));

  async function add(file) {
    if (file.size > 2 * 1024 * 1024) throw new Error('That file is over 2 MB. Pick a shorter clip.');
    await unlock();
    const data = await file.arrayBuffer();
    try {
      await ctx.decodeAudioData(data.slice(0));
    } catch {
      throw new Error("Your browser can't play that file. Try an MP3 or WAV.");
    }
    const id = 'upload-' + Date.now();
    await store('readwrite', (s) => s.put({ id, name: file.name, data }));
    return id;
  }

  async function play(id, volume) {
    if (!ready() || volume <= 0 || id === 'none') return;
    if (BUILT_IN[id]) {
      for (const [f, start, length, wave] of BUILT_IN[id].notes) {
        tone(f, start, length, wave, volume * (wave === 'square' ? 0.2 : 0.5));
      }
      return;
    }
    try {
      if (!buffers.has(id)) {
        const saved = await store('readonly', (s) => s.get(id));
        buffers.set(id, await ctx.decodeAudioData(saved.data.slice(0)));
      }
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffers.get(id);
      gain.gain.value = volume;
      source.connect(gain).connect(ctx.destination);
      source.start();
      source.stop(ctx.currentTime + 10);
    } catch {
      play('bell', volume);
    }
  }

  root.Sounds = { BUILT_IN, unlock, ready, play, cue, uploads, add, remove };
})(this);
