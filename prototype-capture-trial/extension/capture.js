// PROTOTYPE, throwaway. Copies what YouTube's player is given, keeps it across reloads and saves it.
// Makes no network requests.
(() => {
  const t0 = performance.now();
  const session = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const tracks = [];             // one per SourceBuffer, for the log
  const sources = new WeakMap(); // MediaSource -> number
  const pending = new Map();     // videoId -> { last, saved, title }: has unsaved data
  let sourceCount = 0, runCount = 0, errors = 0, note = '', saving = false, savedAt = '', savedMB = '', savedTo = '';

  const want = { video: true, audio: false, badge: true, minutes: 5 }; // sent by bridge.js

  const player = () => document.getElementById('movie_player');
  // The page's video: a <video>, or Database School's <hls-video> element, which acts like one.
  const mediaElement = () => document.querySelector('video, hls-video');
  const school = location.hostname === 'databaseschool.com';
  const context = () => {
    if (school) {
      // Lessons live at /series/<series>/videos/<number>. The page title is "<lesson> - <series> - Database School".
      const id = location.pathname.match(/\/videos\/(\d+)/)?.[1];
      return {
        videoId: id ? `databaseschool-${id}` : null,
        title: id ? document.title.replace(/\s*-\s*Database School$/, '') : null,
        urlId: id ? `databaseschool-${id}` : null,
        ad: false,
        playhead: +(mediaElement()?.currentTime ?? 0).toFixed(1),
      };
    }
    const p = player();
    return {
      videoId: p?.getVideoData?.()?.video_id ?? null,
      title: p?.getVideoData?.()?.title ?? null,
      urlId: new URLSearchParams(location.search).get('v') ?? location.pathname.split('/shorts/')[1] ?? null,
      ad: !!p?.classList.contains('ad-showing'),
      playhead: +(document.querySelector('video')?.currentTime ?? 0).toFixed(1),
    };
  };

  // ---------- storage that survives reloads ----------
  const done = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  const dbReady = new Promise((res, rej) => {
    const open = indexedDB.open('trial-capture', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('chunks', { autoIncrement: true }).createIndex('videoId', 'videoId');
    };
    open.onsuccess = () => res(open.result);
    open.onerror = () => rej(open.error);
  });
  const store = async (name, mode) => (await dbReady).transaction(name, mode).objectStore(name);
  const fail = what => e => { errors++; note = `${what}: ${e.message}`; };

  // ---------- capture ----------
  const isInit = b =>
    (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) || // MP4 'ftyp'
    (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3);   // WebM EBML

  const addSB = MediaSource.prototype.addSourceBuffer;
  MediaSource.prototype.addSourceBuffer = function (mime) {
    const sb = addSB.call(this, mime);
    if (!sources.has(this)) sources.set(this, ++sourceCount);
    const track = { id: tracks.length + 1, source: sources.get(this), mime, bytes: 0, log: [] };
    tracks.push(track);
    sb.__trial = track;
    return sb;
  };

  const append = SourceBuffer.prototype.appendBuffer;
  SourceBuffer.prototype.appendBuffer = function (data) {
    let copy = null;
    try {
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      copy = view.slice(); // copy before the player can reuse the memory
    } catch { errors++; }
    const result = append.call(this, data); // if the player's call throws, record nothing
    try {
      const track = this.__trial;
      if (track && copy) keep(track, copy);
    } catch (e) { fail('Capture failed')(e); } // never break playback
    return result;
  };

  function keep(track, bytes) {
    const { title, ...now } = context();
    const init = isInit(bytes);
    track.log.push({ ms: Math.round(performance.now() - t0), init, bytes: bytes.length, ...now });
    if (now.ad) { if (init) track.run = null; return; }
    if (init) {
      const videoId = now.videoId ?? now.urlId;
      track.run = videoId && { id: `${session}-${++runCount}`, videoId, kind: track.mime.split('/')[0] };
    }
    const run = track.run;
    if (!run || (!want.video && !want.audio)) return;
    track.bytes += bytes.length;
    const entry = pending.get(run.videoId) ?? { saved: performance.now() };
    entry.last = performance.now();
    if (title && now.videoId === run.videoId) entry.title = title;
    pending.set(run.videoId, entry);
    store('chunks', 'readwrite')
      .then(s => done(s.add({ videoId: run.videoId, run: run.id, kind: run.kind, title: entry.title, bytes })))
      .catch(fail('Could not store'));
  }

  // ---------- saving ----------
  const fileName = (title, id) =>
    `${(title || 'video').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '').trim().slice(0, 120)} [${id}]`;

  const download = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };

  // Hands a file to the extension, which writes it into the folder chosen in its settings.
  const waiting = new Map();
  let saveId = 0;
  addEventListener('message', e => {
    if (e.source !== window || e.data?.trial !== 'saved') return;
    waiting.get(e.data.id)?.(e.data);
  });
  const toFolder = (name, ext, data) => new Promise((resolve, reject) => {
    const id = ++saveId;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('the extension did not answer. Reload the page')); }, 30000);
    waiting.set(id, reply => {
      clearTimeout(timer);
      waiting.delete(id);
      reply.error ? reject(new Error(reply.error)) : resolve(reply.path);
    });
    window.postMessage({ trial: 'save', id, name, ext, blob: new Blob([data]) }, location.origin);
  });

  // Everything ever stored for this video, one byte stream per quality and visit.
  async function save(videoId) {
    const rows = await done((await store('chunks', 'readonly')).index('videoId').getAll(videoId));
    if (!rows.length) { note = 'Nothing stored for this video yet.'; return; }
    const runs = new Map();
    for (const r of rows) {
      if (!runs.has(r.run)) runs.set(r.run, { kind: r.kind, parts: [] });
      runs.get(r.run).parts.push(r.bytes);
    }
    const files = async kind => Promise.all([...runs.values()].filter(r => r.kind === kind)
      .map(async r => new Uint8Array(await new Blob(r.parts).arrayBuffer())));
    const out = trialMux.build(await files('video'), await files('audio'), want);
    const title = [...rows].reverse().find(r => r.title)?.title;
    for (const o of out) {
      savedTo = await toFolder(fileName(title, videoId) + o.suffix, o.ext, o.data);
    }
    savedMB = (out.reduce((s, o) => s + o.data.length, 0) / 1048576).toFixed(1);
    savedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    note = '';
  }

  async function guarded(videoId) {
    if (saving) return;
    saving = true;
    const entry = pending.get(videoId);
    const seen = entry?.last;
    try {
      await save(videoId);
      if (entry) { entry.saved = performance.now(); if (entry.last === seen) pending.delete(videoId); }
    } catch (e) {
      fail('Could not save')(e);
    }
    saving = false;
  }

  // ---------- when to save ----------
  // Only time during which the main video really plays is counted: not pauses, loading or ads.
  const due = new Set(); // videos to save as soon as possible
  const watchedKey = id => `trial-watched:${id}`;
  const watched = id => { try { return Number(localStorage.getItem(watchedKey(id))) || 0; } catch { return 0; } };
  const setWatched = (id, s) => {
    try { s ? localStorage.setItem(watchedKey(id), s.toFixed(1)) : localStorage.removeItem(watchedKey(id)); } catch {}
  };
  let lastTick = null;

  function tick() {
    const c = context(), id = c.videoId ?? c.urlId;
    const v = (school ? mediaElement() : player()?.querySelector('video')) ?? null;
    const now = { id, v, time: v?.currentTime ?? 0, wall: performance.now(),
      ended: !!v && (v.ended || (v.duration > 0 && v.currentTime >= v.duration - 0.5)) };
    const last = lastTick;
    lastTick = now;
    if (last?.id && last.id !== id && pending.has(last.id)) due.add(last.id); // moved to another video
    if (id && v && !c.ad && last?.id === id && last.v === v) {
      // Real seconds of playback since the last look. A pause or a stall moves the position less.
      const played = Math.min((now.wall - last.wall) / 1000, Math.max(0, now.time - last.time) / (v.playbackRate || 1));
      const total = watched(id) + played;
      if (total >= want.minutes * 60) {
        setWatched(id, 0);
        if (pending.has(id)) due.add(id);
      } else if (played > 0) setWatched(id, total);
      if (now.ended && !last.ended && pending.has(id)) due.add(id); // finished
    }
    if (saving || (!want.video && !want.audio)) return;
    const next = due.values().next().value;
    if (next) { due.delete(next); setWatched(next, 0); guarded(next); }
  }
  setInterval(tick, 1000);

  async function forget(videoId) {
    if (!videoId) return;
    const s = await store('chunks', 'readwrite');
    for (const key of await done(s.index('videoId').getAllKeys(videoId))) s.delete(key);
    pending.delete(videoId);
    savedAt = savedMB = savedTo = '';
  }

  const saveLog = () => {
    const report = {
      userAgent: navigator.userAgent, errors, note,
      tracks: tracks.map(t => ({ id: t.id, source: t.source, mime: t.mime, bytes: t.bytes, log: t.log })),
    };
    download(new Blob([JSON.stringify(report, null, 1)], { type: 'application/json' }),
      `trial-${context().urlId ?? 'page'}-${Date.now()}-log.json`);
  };

  // ---------- popup and on-page label ----------
  const currentId = () => context().videoId ?? context().urlId;
  addEventListener('message', e => {
    if (e.source !== window) return;
    if (e.data?.trial === 'settings') Object.assign(want, { video: e.data.video, audio: e.data.audio, badge: e.data.badge, minutes: e.data.minutes });
    if (e.data?.trial !== 'command') return;
    if (e.data.command === 'save') guarded(currentId());
    if (e.data.command === 'forget') forget(currentId()).catch(fail('Could not forget'));
    if (e.data.command === 'log') saveLog();
  });
  window.postMessage({ trial: 'hello' }, location.origin);

  let shownFor = null;
  addEventListener('DOMContentLoaded', () => {
    const badge = document.createElement('div');
    badge.id = 'video-keeper';
    badge.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99999;display:none;align-items:center;gap:7px;padding:5px 11px;border-radius:14px;background:#000c;color:#fff;font:12px system-ui,sans-serif;pointer-events:none';
    const dot = document.createElement('span');
    dot.style.cssText = 'width:8px;height:8px;border-radius:50%';
    const label = document.createElement('span');
    badge.append(dot, label);
    document.body.append(badge);
    setInterval(() => {
      const c = context(), videoId = c.videoId ?? c.urlId;
      if (videoId !== shownFor) { shownFor = videoId; savedAt = savedMB = savedTo = note = ''; }
      const waiting = pending.has(videoId);
      const left = Math.max(0, Math.ceil(want.minutes * 60 - watched(videoId)));
      const nextSave = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      window.postMessage({ trial: 'state', state: {
        videoId, title: c.title, ad: c.ad, waiting, nextSave, saving, savedAt, savedMB, savedTo, error: note,
      } }, location.origin);
      const on = want.video || want.audio;
      badge.style.display = want.badge && on && videoId && !document.fullscreenElement ? 'flex' : 'none';
      const [colour, text] = note ? ['#f55', 'Could not save. Open Video Keeper']
        : saving ? ['#fb0', 'Saving…'] : waiting ? ['#fb0', `Capturing · save in ${nextSave}`]
        : savedAt ? ['#3c6', `Saved ${savedAt}`] : ['#999', 'Waiting for video'];
      dot.style.background = colour;
      label.textContent = text;
    }, 1000);
  });
})();
