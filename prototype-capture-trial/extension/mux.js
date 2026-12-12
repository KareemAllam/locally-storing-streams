// PROTOTYPE, throwaway. Joins captured fMP4/WebM tracks into one Matroska/WebM file, no re-encoding.
(() => {
  const cat = list => {
    const out = new Uint8Array(list.reduce((s, a) => s + a.length, 0));
    let at = 0;
    for (const a of list) { out.set(a, at); at += a.length; }
    return out;
  };

  // ---------- fragmented MP4 reader ----------
  const boxes = (b, from, to) => {
    const out = [];
    const v = new DataView(b.buffer, b.byteOffset);
    while (from + 8 <= to) {
      let size = v.getUint32(from), head = 8;
      if (size === 1 && from + 16 <= to) { size = Number(v.getBigUint64(from + 8)); head = 16; }
      if (size < head || from + size > to) break; // truncated tail
      out.push({ type: String.fromCharCode(...b.subarray(from + 4, from + 8)), at: from, start: from + head, end: from + size });
      from += size;
    }
    return out;
  };
  const child = (b, box, ...path) => path.reduce((x, t) => x && boxes(b, x.start, x.end).find(c => c.type === t), box);

  // Reads one descriptor of an esds box, returns the AudioSpecificConfig.
  const audioConfig = d => {
    let i = 4; // version and flags
    while (i < d.length) {
      const tag = d[i++];
      let len = 0, c;
      do { c = d[i++]; len = (len << 7) | (c & 0x7f); } while (c & 0x80);
      if (tag === 3) i += 3; else if (tag === 4) i += 13; else if (tag === 5) return d.slice(i, i + len); else i += len;
    }
    return null;
  };

  function readMp4(b) {
    const v = new DataView(b.buffer, b.byteOffset);
    const top = boxes(b, 0, b.length);
    const moov = top.find(x => x.type === 'moov');
    if (!moov) return null;
    const trak = child(b, moov, 'trak');
    const mdhd = child(b, trak, 'mdia', 'mdhd');
    const scale = v.getUint32(mdhd.start + (b[mdhd.start] === 1 ? 20 : 12));
    const stsd = child(b, trak, 'mdia', 'minf', 'stbl', 'stsd');
    const entry = boxes(b, stsd.start + 8, stsd.end)[0];
    const info = { samples: [] };
    if (entry.type === 'mp4a') {
      const esds = boxes(b, entry.start + 28, entry.end).find(x => x.type === 'esds');
      Object.assign(info, {
        kind: 'audio', codec: 'A_AAC', channels: v.getUint16(entry.start + 16),
        rate: v.getUint16(entry.start + 24), priv: audioConfig(b.subarray(esds.start, esds.end)),
      });
    } else {
      const map = { av01: ['V_AV1', 'av1C'], avc1: ['V_MPEG4/ISO/AVC', 'avcC'], vp09: ['V_VP9', null] };
      const [codec, conf] = map[entry.type] ?? [];
      if (!codec) throw new Error('unsupported codec ' + entry.type);
      const c = conf && boxes(b, entry.start + 78, entry.end).find(x => x.type === conf);
      Object.assign(info, {
        kind: 'video', codec, width: v.getUint16(entry.start + 24), height: v.getUint16(entry.start + 26),
        priv: c ? b.slice(c.start, c.end) : null,
      });
    }
    const trex = child(b, moov, 'mvex', 'trex');
    const base = trex
      ? { dur: v.getUint32(trex.start + 12), size: v.getUint32(trex.start + 16), flags: v.getUint32(trex.start + 20) }
      : { dur: 0, size: 0, flags: 0 };

    for (const moof of top.filter(x => x.type === 'moof')) {
      const traf = child(b, moof, 'traf');
      const tfhd = child(b, traf, 'tfhd'), tfdt = child(b, traf, 'tfdt');
      const hf = v.getUint32(tfhd.start) & 0xffffff;
      let p = tfhd.start + 8;
      const d = { ...base };
      if (hf & 0x01) p += 8;
      if (hf & 0x02) p += 4;
      if (hf & 0x08) { d.dur = v.getUint32(p); p += 4; }
      if (hf & 0x10) { d.size = v.getUint32(p); p += 4; }
      if (hf & 0x20) { d.flags = v.getUint32(p); p += 4; }
      let time = b[tfdt.start] === 1 ? Number(v.getBigUint64(tfdt.start + 4)) : v.getUint32(tfdt.start + 4);
      let data = moof.at;
      for (const trun of boxes(b, traf.start, traf.end).filter(x => x.type === 'trun')) {
        const f = v.getUint32(trun.start) & 0xffffff, count = v.getUint32(trun.start + 4);
        let q = trun.start + 8, first = null;
        if (f & 0x001) { data = moof.at + v.getInt32(q); q += 4; }
        if (f & 0x004) { first = v.getUint32(q); q += 4; }
        for (let i = 0; i < count; i++) {
          let dur = d.dur, size = d.size, flags = i === 0 && first !== null ? first : d.flags, cts = 0;
          if (f & 0x100) { dur = v.getUint32(q); q += 4; }
          if (f & 0x200) { size = v.getUint32(q); q += 4; }
          if (f & 0x400) { flags = v.getUint32(q); q += 4; }
          if (f & 0x800) { cts = v.getInt32(q); q += 4; }
          if (data + size > b.length) return info; // media data cut off
          info.samples.push({
            dts: time / scale, t: (time + cts) / scale,
            key: info.kind === 'audio' || !(flags & 0x10000), data: b.subarray(data, data + size),
          });
          data += size;
          time += dur;
        }
      }
    }
    return info;
  }

  // ---------- WebM reader ----------
  const MASTERS = new Set([0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0xe1, 0x1f43b675, 0xa0]);
  const vint = (b, p, keepMarker) => {
    const first = b[p];
    if (!first) return null;
    let len = 1;
    while (!(first & (0x80 >> (len - 1)))) len++;
    let value = keepMarker ? first : first & (0xff >> len);
    for (let i = 1; i < len; i++) value = value * 256 + b[p + i];
    return { value, len, unknown: !keepMarker && value === 2 ** (7 * len) - 1 };
  };

  function readWebm(b) {
    const info = { samples: [] };
    let scale = 1e6, cluster = 0, group = null;
    const uint = d => d.reduce((s, x) => s * 256 + x, 0);
    let p = 0;
    while (p < b.length) {
      const id = vint(b, p, true);
      const size = id && vint(b, p + id.len, false);
      if (!size) break;
      const start = p + id.len + size.len;
      if (MASTERS.has(id.value)) {
        if (id.value === 0xa0) group = { end: start + size.value, sample: null };
        p = start;
        continue;
      }
      const end = start + size.value;
      if (end > b.length) break;
      const d = b.subarray(start, end);
      switch (id.value) {
        case 0x2ad7b1: scale = uint(d); break;
        case 0x86: info.codec = String.fromCharCode(...d).replace(/\0+$/, ''); info.kind = info.codec[0] === 'A' ? 'audio' : 'video'; break;
        case 0x63a2: info.priv = d.slice(); break;
        case 0x9f: info.channels = uint(d); break;
        case 0xb5: info.rate = new DataView(d.slice().buffer)[d.length === 4 ? 'getFloat32' : 'getFloat64'](0); break;
        case 0xb0: info.width = uint(d); break;
        case 0xba: info.height = uint(d); break;
        case 0x56aa: info.codecDelay = uint(d); break;
        case 0x56bb: info.seekPreRoll = uint(d); break;
        case 0xe7: cluster = uint(d); break;
        case 0xa3: case 0xa1: {
          const n = vint(d, 0, false).len;
          const t = (cluster + new DataView(d.buffer, d.byteOffset).getInt16(n)) * scale / 1e9;
          const s = { t, dts: t, key: id.value === 0xa3 ? !!(d[n + 2] & 0x80) : true, data: d.subarray(n + 3) };
          info.samples.push(s);
          if (id.value === 0xa1 && group) group.sample = s;
          break;
        }
        case 0xfb: if (group?.sample) group.sample.key = false; break; // ReferenceBlock
      }
      p = end;
    }
    return info.codec ? info : null;
  }

  // A jump cuts off the piece being loaded. So each fragment (MP4) or cluster (WebM) is read
  // on its own, and a cut-off one cannot spoil the ones after it.
  const startsPiece = (b, i, webm) => webm
    ? b[i] === 0x1f && b[i + 1] === 0x43 && b[i + 2] === 0xb6 && b[i + 3] === 0x75 &&
      (() => { const size = vint(b, i + 4, false); return !!size && b[i + 4 + size.len] === 0xe7; })()
    : b[i + 4] === 0x6d && b[i + 5] === 0x6f && b[i + 6] === 0x6f && b[i + 7] === 0x66 && // 'moof'
      b[i + 12] === 0x6d && b[i + 13] === 0x66 && b[i + 14] === 0x68 && b[i + 15] === 0x64; // 'mfhd'

  function read(bytes) {
    const webm = bytes[0] === 0x1a && bytes[1] === 0x45;
    const one = webm ? readWebm : readMp4;
    const at = [];
    for (let i = 0; i + 16 < bytes.length; i++) if (startsPiece(bytes, i, webm)) at.push(i);
    if (!at.length) return null;
    const init = bytes.subarray(0, at[0]);
    let out = null;
    at.forEach((from, k) => {
      const info = one(cat([init, bytes.subarray(from, at[k + 1] ?? bytes.length)]));
      if (!info) return;
      if (!out) out = info; else for (const s of info.samples) out.samples.push(s);
    });
    return out;
  }

  // ---------- missing stretches ----------
  // Unbroken stretches of a track, as [from, to). Video stretches begin at a keyframe.
  function stretches(samples, isVideo) {
    const sorted = [...samples].sort((a, b) => a.t - b.t);
    const out = [];
    let run = null;
    for (const s of sorted) {
      if (!run || s.t - run.last > 0.5) out.push(run = { from: null, last: s.t });
      if (run.from === null && (!isVideo || s.key)) run.from = s.t;
      run.last = s.t;
    }
    // A stretch ends one frame after its last sample.
    const steps = sorted.slice(1).map((s, i) => s.t - sorted[i].t).sort((a, b) => a - b);
    const step = steps[steps.length >> 1] ?? 0.04;
    return out.filter(r => r.from !== null).map(r => [r.from, r.last + step]);
  }

  // Keeps only the times every track has, and closes the holes, so playback jumps over them.
  function closeGaps(tracks) {
    const video = tracks.find(t => t.kind === 'video');
    let keep = null;
    for (const t of tracks) {
      const own = stretches(t.samples, t.kind === 'video');
      keep = keep === null ? own : keep.flatMap(([a, b]) =>
        own.map(([c, d]) => [Math.max(a, c), Math.min(b, d)]).filter(([x, y]) => y - x > 0.05));
    }
    const out = tracks.map(t => ({ ...t, samples: [] }));
    let at = 0;
    for (let [from, to] of keep) {
      if (video) {
        const key = video.samples.find(s => s.key && s.t >= from - 0.05 && s.t < to);
        if (!key) continue;
        from = key.t;
      }
      tracks.forEach((t, i) => {
        for (const s of t.samples) {
          if (s.t >= from - 0.001 && s.t < to) out[i].samples.push({ ...s, t: s.t - from + at, dts: s.dts - from + at });
        }
      });
      at += to - from;
    }
    return out;
  }

  // ---------- join parts, drop repeats ----------
  const same = (a, b) => a.codec === b.codec && a.width === b.width && a.height === b.height &&
    String(a.priv) === String(b.priv);

  // files: one Uint8Array per init segment. Returns one entry per run of identical settings.
  function collect(files) {
    const groups = [];
    for (const f of files) {
      const info = read(f);
      if (!info || !info.samples.length) continue;
      let g = groups.find(x => same(x, info));
      if (!g) groups.push(g = { ...info, samples: [] });
      for (const s of info.samples) g.samples.push(s);
    }
    for (const g of groups) {
      const byTime = new Map();
      for (const s of g.samples) byTime.set(Math.round(s.t * 1000), s); // a later copy replaces an earlier one
      g.samples = [...byTime.values()].sort((x, y) => x.dts - y.dts);
    }
    return groups;
  }

  // ---------- Matroska writer ----------
  const bytesOf = n => { const a = []; do { a.unshift(n % 256); n = Math.floor(n / 256); } while (n); return a; };
  const el = (id, payload) => {
    const len = payload.length;
    const size = new Uint8Array(8);
    let n = len;
    for (let i = 7; i > 0; i--) { size[i] = n % 256; n = Math.floor(n / 256); }
    size[0] = 0x01;
    return cat([Uint8Array.from(bytesOf(id)), size, payload]);
  };
  const master = (id, ...kids) => el(id, cat(kids));
  const num = (id, n) => el(id, Uint8Array.from(bytesOf(n)));
  const wide = (id, n) => { const a = new Uint8Array(8); new DataView(a.buffer).setBigUint64(0, BigInt(n)); return el(id, a); };
  const str = (id, s) => el(id, new TextEncoder().encode(s));
  const float = (id, n) => { const a = new Uint8Array(8); new DataView(a.buffer).setFloat64(0, n); return el(id, a); };

  const trackEntry = (t, n) => master(0xae,
    num(0xd7, n), num(0x73c5, n), num(0x83, t.kind === 'video' ? 1 : 2), str(0x86, t.codec),
    ...(t.priv ? [el(0x63a2, t.priv)] : []),
    ...(t.codecDelay ? [num(0x56aa, t.codecDelay)] : []),
    ...(t.seekPreRoll ? [num(0x56bb, t.seekPreRoll)] : []),
    t.kind === 'video'
      ? master(0xe0, num(0xb0, t.width), num(0xba, t.height))
      : master(0xe1, float(0xb5, t.rate || 48000), num(0x9f, t.channels || 2)));

  // tracks: results of collect(), video first.
  function writeMkv(input) {
    const tracks = closeGaps(input);
    const video = tracks.find(t => t.kind === 'video');
    const blocks = [];
    tracks.forEach((t, i) => {
      for (const s of t.samples) {
        blocks.push({ n: i + 1, ms: Math.round(s.t * 1000), order: s.dts, key: s.key, data: s.data, video: t.kind === 'video' });
      }
    });
    blocks.sort((a, b) => a.order - b.order);

    const clusters = [];
    let c = null;
    for (const b of blocks) {
      if (!c || b.ms - c.ms > 30000 || b.ms - c.ms < -30000 || (b.video && b.key) || (!video && b.ms - c.ms >= 5000))
        clusters.push(c = { ms: b.ms, parts: [] });
      const head = new Uint8Array(4);
      head[0] = 0x80 | b.n;
      new DataView(head.buffer).setInt16(1, b.ms - c.ms);
      head[3] = b.key ? 0x80 : 0;
      c.parts.push(el(0xa3, cat([head, b.data])));
    }
    const built = clusters.map(k => master(0x1f43b675, num(0xe7, k.ms), ...k.parts));

    const webm = tracks.every(t => ['V_AV1', 'V_VP9', 'V_VP8', 'A_OPUS', 'A_VORBIS'].includes(t.codec));
    const duration = blocks.reduce((m, b) => Math.max(m, b.ms), 0) + 40;
    const info = master(0x1549a966, num(0x2ad7b1, 1000000), float(0x4489, duration), str(0x4d80, 'trial'), str(0x5741, 'trial'));
    const trackList = master(0x1654ae6b, ...tracks.map((t, i) => trackEntry(t, i + 1)));

    // Cues use fixed-width numbers, so their size is known before positions are.
    const cues = positions => master(0x1c53bb6b, ...clusters.map((k, i) =>
      master(0xbb, wide(0xb3, k.ms), master(0xb7, num(0xf7, 1), wide(0xf1, positions[i])))));
    let at = info.length + trackList.length + cues(clusters.map(() => 0)).length;
    const positions = built.map(x => { const here = at; at += x.length; return here; });

    const header = master(0x1a45dfa3, num(0x4286, 1), num(0x42f7, 1), num(0x42f2, 4), num(0x42f3, 8),
      str(0x4282, webm ? 'webm' : 'matroska'), num(0x4287, 4), num(0x4285, 2));
    return { data: cat([header, master(0x18538067, info, trackList, cues(positions), ...built)]), webm };
  }

  // video, audio: arrays of Uint8Array (one per init segment). want: {video, audio}.
  // Returns [{suffix, ext, data}].
  function build(video, audio, want) {
    const v = collect(video), a = collect(audio), out = [];
    if (want.video) {
      v.forEach((vg, i) => {
        const tracks = [vg, ...(a[0] ? [a[0]] : [])];
        const { data, webm } = writeMkv(tracks);
        out.push({ suffix: v.length > 1 ? ` part${i + 1}` : '', ext: webm ? 'webm' : 'mkv', data });
      });
    }
    if (want.audio) {
      a.forEach((ag, i) => {
        const { data, webm } = writeMkv([ag]);
        out.push({ suffix: ` audio${a.length > 1 ? ` part${i + 1}` : ''}`, ext: webm ? 'webm' : 'mka', data });
      });
    }
    return out;
  }

  globalThis.trialMux = { build, read };
})();
