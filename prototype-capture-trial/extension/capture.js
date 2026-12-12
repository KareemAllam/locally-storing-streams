// PROTOTYPE, throwaway. Copies what YouTube's player is given, keeps it across reloads and saves it.
// Makes no network requests.
(() => {
  const t0 = performance.now();
  const session = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const tracks = [];             // one per SourceBuffer, for the log
  const sources = new WeakMap(); // MediaSource -> number
  const pending = new Map();     // videoId -> { last, saved, title }: has unsaved data
  let sourceCount = 0, runCount = 0, errors = 0, note = '', folder = null, allowed = false, saving = false, lastSaved = '';

  const want = { video: true, audio: false };
  try { Object.assign(want, JSON.parse(localStorage.getItem('trial-want'))); } catch {}

  const player = () => document.getElementById('movie_player');
  const context = () => {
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
      open.result.createObjectStore('settings');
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

  async function writeToFolder(name, ext, data) {
    // Never replace a clearly bigger file, for example after the browser's stored data was cleared.
    let target = `${name}.${ext}`;
    const old = await folder.getFileHandle(target).then(h => h.getFile()).catch(() => null);
    if (old && old.size > data.length * 1.05) target = `${name} (new).${ext}`;
    const file = await folder.getFileHandle(target, { create: true });
    const out = await file.createWritable();
    await out.write(data);
    await out.close();
  }

  // Everything ever stored for this video, one byte stream per quality and visit.
  async function save(videoId, byHand) {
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
      const name = fileName(title, videoId) + o.suffix;
      if (folder && allowed) await writeToFolder(name, o.ext, o.data);
      else if (byHand) { download(new Blob([o.data]), `${name}.${o.ext}`); await new Promise(r => setTimeout(r, 300)); }
    }
    const mb = out.reduce((s, o) => s + o.data.length, 0) / 1048576;
    lastSaved = `${new Date().toLocaleTimeString()}, ${mb.toFixed(1)}MB, ${out.length} file(s)`;
    note = '';
  }

  async function guarded(videoId, byHand) {
    if (saving) return;
    saving = true;
    const entry = pending.get(videoId);
    const seen = entry?.last;
    try {
      await save(videoId, byHand);
      if (entry) { entry.saved = performance.now(); if (entry.last === seen) pending.delete(videoId); }
    } catch (e) {
      fail('Could not save')(e);
      if (entry) entry.saved = entry.last = performance.now(); // try again later
    }
    saving = false;
  }

  // Save when loading pauses for 10 s, and at least once a minute while it goes on.
  setInterval(() => {
    if (!folder || !allowed || (!want.video && !want.audio)) return;
    const now = performance.now();
    for (const [videoId, e] of pending) {
      if (now - e.last > 10000 || now - e.saved > 60000) { guarded(videoId, false); break; }
    }
  }, 2000);

  const loadFolder = async () => {
    folder = (await done((await store('settings', 'readonly')).get('folder'))) ?? null;
    allowed = !!folder && (await folder.queryPermission({ mode: 'readwrite' })) === 'granted';
  };
  loadFolder().catch(fail('Could not open the folder'));

  async function chooseFolder() {
    if (!window.showDirectoryPicker) { note = 'This browser blocks folder access. Use Save now.'; return; }
    try {
      if (folder && !allowed) allowed = (await folder.requestPermission({ mode: 'readwrite' })) === 'granted';
      else {
        folder = await window.showDirectoryPicker({ mode: 'readwrite' });
        allowed = true;
        await done((await store('settings', 'readwrite')).put(folder, 'folder'));
      }
    } catch (e) { if (e.name !== 'AbortError') fail('Could not open the folder')(e); }
  }

  async function forget(videoId) {
    if (!videoId || !confirm('Remove the stored data for this video? Saved files stay.')) return;
    const s = await store('chunks', 'readwrite');
    for (const key of await done(s.index('videoId').getAllKeys(videoId))) s.delete(key);
    pending.delete(videoId);
    lastSaved = '';
  }

  const saveLog = () => {
    const report = {
      userAgent: navigator.userAgent, errors, note,
      tracks: tracks.map(t => ({ id: t.id, source: t.source, mime: t.mime, bytes: t.bytes, log: t.log })),
    };
    download(new Blob([JSON.stringify(report, null, 1)], { type: 'application/json' }),
      `trial-${context().urlId ?? 'page'}-${Date.now()}-log.json`);
  };

  // ---------- panel ----------
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div');
    box.id = 'capture-trial';
    box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;background:#000d;color:#0f0;font:12px monospace;padding:8px;max-width:520px;white-space:pre-wrap';
    const text = document.createElement('div');
    const button = (label, fn) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = 'margin:4px 6px 0 0';
      b.onclick = fn;
      return b;
    };
    const check = (label, key) => {
      const l = document.createElement('label'), c = document.createElement('input');
      c.type = 'checkbox';
      c.id = `trial-${key}`;
      c.checked = want[key];
      c.onchange = () => {
        want[key] = c.checked;
        try { localStorage.setItem('trial-want', JSON.stringify(want)); } catch {}
      };
      l.style.cssText = 'margin-right:10px';
      l.append(c, ` ${label}`);
      return l;
    };
    const folderButton = button('Choose folder', chooseFolder);
    const videoId = () => context().videoId ?? context().urlId;
    box.append(text, check('Video', 'video'), check('Audio', 'audio'), document.createElement('br'),
      folderButton, button('Save now', () => guarded(videoId(), true)), button('Forget this video', () => forget(videoId())),
      button('Save log', saveLog), button('Hide', () => box.remove()));
    document.body.append(box);
    setInterval(() => {
      const c = context();
      const mb = (tracks.reduce((s, t) => s + t.bytes, 0) / 1048576).toFixed(1);
      folderButton.textContent = !folder ? 'Choose folder' : allowed ? 'Change folder' : 'Allow folder';
      text.textContent = [
        `CAPTURE TRIAL  now:${c.videoId} ad:${c.ad} errors:${errors}`,
        `copied since this page loaded: ${mb}MB`,
        folder && allowed ? `saving automatically to: ${folder.name}` : folder ? 'Press Allow folder to save automatically.' : 'Choose a folder to save automatically.',
        `last save: ${lastSaved || 'none yet'}${pending.size ? '  (new data waiting)' : ''}`,
        note,
      ].filter(Boolean).join('\n');
    }, 1000);
  });
})();
