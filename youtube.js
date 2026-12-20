// Plays a YouTube video as an alarm, using YouTube's embedded player.
// Nothing is loaded from YouTube until you add or use a video.
(function (root) {
  'use strict';

  // Returns the 11-character video ID, or null if this isn't a YouTube video link.
  function parse(link) {
    let url;
    try {
      const text = String(link).trim();
      url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text);
    } catch {
      return null;
    }
    const host = url.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = url.pathname.split('/')[1];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const [, first, second] = url.pathname.split('/');
      id = first === 'watch' ? url.searchParams.get('v') : ['shorts', 'embed', 'live'].includes(first) ? second : null;
    }
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  }

  let loading = null;

  // Creates the player ahead of time, so it's ready when an alarm is due.
  function prepare() {
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const fail = () => { loading = null; reject(new Error('YouTube did not load')); };
      const timeout = setTimeout(fail, 10000);
      const create = () => {
        const player = new root.YT.Player('player', {
          host: 'https://www.youtube-nocookie.com',
          width: '100%',
          height: '240',
          playerVars: { playsinline: 1, rel: 0 },
          events: {
            onReady: () => { clearTimeout(timeout); resolve(player); },
            onStateChange: (event) => {
              if (event.data === root.YT.PlayerState.PLAYING) started = true;
              if (event.data === root.YT.PlayerState.ENDED) next(player);
              if (event.data === root.YT.PlayerState.CUED && cued) cued(player.getVideoData().title);
            },
            onError: (event) => {
              if (!problem) return;
              problem(event.data, queue[position]);
              // Carry on with the rest of the list, without going round a list of broken videos.
              failures++;
              if (failures < queue.length) next(player);
            },
          },
        });
      };
      if (root.YT && root.YT.Player) return create();
      root.onYouTubeIframeAPIReady = create;
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.onerror = () => { clearTimeout(timeout); script.remove(); fail(); };
      document.head.append(script);
    });
    return loading;
  }

  let queue = [];
  let position = 0;
  let failures = 0;
  let looping = false;
  let started = false;
  let problem = null;
  let cued = null;
  let request = 0;

  // Move to the next video in the list, going back to the first one if looping.
  function next(player) {
    if (position + 1 >= queue.length && !looping) return;
    position = (position + 1) % queue.length;
    player.loadVideoById(queue[position]);
  }

  // Plays the videos in order. onProblem(code, videoId) reports trouble:
  // YouTube's error number, or "blocked" or "offline".
  async function play(ids, volume, loop, onProblem) {
    const mine = ++request;
    cued = null;
    problem = (code, id) => { if (mine === request) onProblem(code, id); };
    try {
      const player = await prepare();
      if (mine !== request) return;
      queue = ids;
      position = 0;
      failures = 0;
      looping = loop;
      started = false;
      player.setVolume(Math.round(volume * 100));
      player.loadVideoById(queue[0]);
      // Browsers can block autoplay without saying so.
      setTimeout(() => { if (!started && !failures) problem('blocked', queue[0]); }, 6000);
    } catch {
      problem('offline', ids[0]);
    }
  }

  // Loads a video without playing it, so YouTube can report one that won't work.
  async function check(id, onProblem, onTitle) {
    const mine = ++request;
    looping = false;
    queue = [id];
    position = 0;
    failures = 0;
    problem = (code) => { if (mine === request) onProblem(code, id); };
    cued = (title) => { if (mine === request && title) onTitle(title); };
    try {
      const player = await prepare();
      if (mine === request) player.cueVideoById(id);
    } catch {
      problem('offline');
    }
  }

  function stop() {
    request++;
    looping = false;
    problem = null;
    if (loading) loading.then((player) => player.stopVideo(), () => {});
  }

  const api = { parse, prepare, play, check, stop };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Video = api;
})(this);
