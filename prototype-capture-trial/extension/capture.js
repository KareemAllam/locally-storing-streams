// PROTOTYPE, throwaway. Answers: does copying SourceBuffer.appendBuffer give a usable saved copy?
// Holds everything in memory; reloading the page wipes it. Makes no network requests.
(() => {
  const t0 = performance.now();
  const tracks = [];             // one per SourceBuffer
  const sources = new WeakMap(); // MediaSource -> number
  let sourceCount = 0, errors = 0;

  const player = () => document.getElementById('movie_player');
  const context = () => {
    const p = player();
    return {
      videoId: p?.getVideoData?.()?.video_id ?? null,
      urlId: new URLSearchParams(location.search).get('v') ?? location.pathname.split('/shorts/')[1] ?? null,
      ad: !!p?.classList.contains('ad-showing'),
      playhead: +(document.querySelector('video')?.currentTime ?? 0).toFixed(1),
    };
  };
  const ranges = sb => {
    try {
      return Array.from({ length: sb.buffered.length }, (_, i) =>
        [+sb.buffered.start(i).toFixed(1), +sb.buffered.end(i).toFixed(1)]);
    } catch { return null; }
  };
  const isInit = b =>
    (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) || // MP4 'ftyp'
    (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3);   // WebM EBML

  const addSB = MediaSource.prototype.addSourceBuffer;
  MediaSource.prototype.addSourceBuffer = function (mime) {
    const sb = addSB.call(this, mime);
    if (!sources.has(this)) sources.set(this, ++sourceCount);
    const track = { id: tracks.length + 1, source: sources.get(this), mime, files: [], log: [] };
    tracks.push(track);
    sb.__trial = track;
    sb.addEventListener('updateend', () => {
      const last = track.log[track.log.length - 1];
      if (last) last.bufferedAfter = ranges(sb);
    });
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
      if (track && copy) {
        const init = isInit(copy);
        if (init || !track.files.length) track.files.push({ chunks: [], bytes: 0 });
        const file = track.files[track.files.length - 1];
        file.chunks.push(copy);
        file.bytes += copy.length;
        track.log.push({
          ms: Math.round(performance.now() - t0), file: track.files.length, init,
          bytes: copy.length, offset: this.timestampOffset, ...context(),
        });
      }
    } catch { errors++; } // never break playback
    return result;
  };

  const save = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  const saveAll = async () => {
    const stamp = `${context().urlId ?? 'page'}-${Date.now()}`;
    const report = {
      userAgent: navigator.userAgent, errors,
      videoHasSrcObject: !!document.querySelector('video')?.srcObject,
      tracks: tracks.map(t => ({ id: t.id, source: t.source, mime: t.mime, files: t.files.map(f => f.bytes), log: t.log })),
    };
    save(new Blob([JSON.stringify(report, null, 1)], { type: 'application/json' }), `trial-${stamp}-log.json`);
    for (const t of tracks) {
      for (const [i, f] of t.files.entries()) {
        const ext = t.mime.includes('webm') ? 'webm' : 'mp4';
        const kind = t.mime.startsWith('audio') ? 'audio' : 'video';
        await new Promise(r => setTimeout(r, 300));
        save(new Blob(f.chunks), `trial-${stamp}-track${t.id}-${kind}-part${i + 1}.${ext}`);
      }
    }
  };

  // On-page panel: shows the whole capture state, updated every second.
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
    box.append(text, button('Save files', saveAll), button('Hide', () => box.remove()));
    document.body.append(box);
    setInterval(() => {
      const c = context();
      const rows = tracks.filter(t => t.log.length).map(t => {
        const mb = (t.files.reduce((s, f) => s + f.bytes, 0) / 1048576).toFixed(1);
        const ads = t.log.filter(e => e.ad).length;
        const ids = [...new Set(t.log.map(e => e.videoId))].join(',');
        return `#${t.id} src${t.source} ${t.mime.split(';')[0]} ${mb}MB parts:${t.files.length} ad-chunks:${ads}\n   ids:${ids}`;
      });
      text.textContent = `CAPTURE TRIAL  now:${c.videoId} ad:${c.ad} t:${c.playhead}s errors:${errors}\n` +
        (rows.join('\n') || 'Nothing captured. If video is playing, that is a finding: tell Claude.');
    }, 1000);
  });
})();
