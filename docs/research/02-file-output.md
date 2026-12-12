# File output: from captured pieces to a Saved copy

Research for ticket [02](../issues/02-file-output.md). Checked December 2026. Terms follow [CONTEXT.md](../../../CONTEXT.md).

Nothing here was run in a browser. Statements marked **(source)** come from the linked page. **(inference)** marks my own reasoning. Most pages were read through a fetch tool that summarises them, so check exact wording before relying on it.

## Answer

**An extension alone is enough. No companion program is needed**, on these conditions (inference):

1. Saved copies are **remuxed only** (packets copied into a new container, never re-encoded).
2. A change of video configuration mid-watch may **start a new file**.
3. The browser supports the File System Access API and Chrome 148+ messaging.

A companion (native messaging host running ffmpeg) becomes necessary if you insist on one uniform file across resolution or codec changes (needs transcoding at practical speed), or if your browser lacks the folder APIs.

### Recommended pipeline

```
page (MAIN world): copy each appendBuffer() chunk, plus SourceBuffer events
  -> postMessage -> content script (isolated world)
  -> runtime port, structured clone, chunks of a few MB
  -> offscreen document -> dedicated worker
  -> OPFS: raw append per track and per initialization segment, plus an event log
On finalize: parse, drop duplicates and partial fragments, cut at keyframes,
  remux with Mediabunny, stream into the user's folder, then delete the OPFS data
```

How the chunks are obtained is ticket 01. This document assumes an `appendBuffer`-style tap.

## 1. Writing large files

### File System Access API (recommended for the final file)

- `showDirectoryPicker()` gives a folder anywhere the user chooses, subject to a blocklist. Chromium's list blocks the home and default Downloads directories themselves but not their subfolders (`kDontBlockChildren`) ([Chromium source](https://chromium.googlesource.com/chromium/src/+/refs/heads/master/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc)).
- `createWritable()` writes are not visible until `close()`; typically a temporary file replaces the target then. With `keepExistingData: true` the existing file is first copied. It works in workers. It can fail with `AbortError` if a safe-browsing or malware check fails ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable)).
- So it is a poor live-capture log (inference): a crash before `close()` loses that write, and repeated reopen-and-append copies the whole file each time.
- `showDirectoryPicker()` cannot be used from an offscreen document ([Chromium issue 347647398](https://issues.chromium.org/issues/347647398)). Pick the folder in an options page and store the handle in IndexedDB.

### OPFS (recommended as the staging area)

- Private to the extension, invisible to the user, and offers in-place writes ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system)). It therefore cannot be the final destination.
- `createSyncAccessHandle()` works only in dedicated workers, only on OPFS files ([MDN](https://developer.mozilla.org/docs/Web/API/FileSystemFileHandle/createSyncAccessHandle)). `flush()` after each segment (design choice).
- Declare `unlimitedStorage`: it exempts the extension from quota and eviction ([Chrome: storage](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)).
- Peak disk use is about twice the video size while raw data and final file both exist (inference).

### chrome.downloads (fallback only)

- `filename` is relative to the Downloads directory; absolute paths and `..` are errors. So it cannot write to an arbitrary folder. `conflictAction` offers uniquify, overwrite or prompt ([API reference](https://developer.chrome.com/docs/extensions/reference/api/downloads)).
- Service workers have no `URL.createObjectURL`; create blob URLs in an offscreen document ([Chrome DevRel answer](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/5kmauz9qKJs), [offscreen `BLOBS` reason](https://developer.chrome.com/docs/extensions/reference/api/offscreen)).

## 2. Permission persistence across restarts

- Since Chrome 122, the prompt can offer **Allow this time / Allow on every visit / Don't allow**. "Allow on every visit" grants access until revoked. The three-way prompt appears when `requestPermission()` is called on a handle stored from an earlier grant ([Chrome blog](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api)).
- `requestPermission()` needs a user gesture, so an offscreen document or service worker cannot ask. Without the persistent choice, `queryPermission()` returns `prompt` after a restart ([third-party extension author's report](https://dev.to/ashimanski/file-system-access-api-in-a-chrome-extension-8-things-that-broke-326m); secondary source).
- Chromium source ([same file](https://chromium.googlesource.com/chromium/src/+/refs/heads/master/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc)) shows:
  - automatic re-grant requires the "extended permission" state (content setting allowed, or an installed web app);
  - in `RequestPermissionImpl`, an extension context that has no permission-prompt UI (the comment names popup and side panel) is granted without a prompt and the grant is recorded. This follows the user-activation check.
- **Unverified:** that a `chrome-extension://` origin gets the three-way prompt and keeps the grant after restart, with the offscreen document writing and no extension tab open. Test this first.
- Design consequence (inference): never depend on folder access at capture time. Capture into OPFS; if access is `prompt`, show a badge and finalize after one click.

## 3. Service worker lifetime and offscreen documents

Service worker ([lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)):

- Stopped after 30 s idle, when one event or API call runs over 5 minutes, or when a `fetch()` response takes over 30 s.
- Events and extension API calls reset the idle timer. So do messages from an offscreen document (109+) and messages on long-lived ports (114+). A `connectNative()` port keeps it alive (105+).
- It can still die (browser closed, crash), so it should hold no capture state.

Offscreen document ([API reference](https://developer.chrome.com/docs/extensions/reference/api/offscreen)):

- Only `AUDIO_PLAYBACK` has a lifetime limit; other reasons have none.
- One per extension per profile (split-mode incognito gets its own). One document must therefore serve all tabs.
- Only `chrome.runtime` among extension APIs. No reason is named for file writing; `WORKERS` and `BLOBS` describe what this design does.

So (inference): the service worker only ensures the offscreen document exists; the offscreen document and its worker do the storing and muxing. On `runtime.onStartup`, finalize sessions left over from a closed browser.

## 4. Moving binary data from page to extension

- Messaging is JSON by default. Chrome 148+ lets the manifest opt in with `"message_serialization": "structured_clone"`. ArrayBuffers are copied, not transferred ([Chrome blog](https://developer.chrome.com/blog/structured-clone-messaging)).
- One message may be at most 64 MiB ([messaging](https://developer.chrome.com/docs/extensions/develop/concepts/messaging)).
- Before 148, binary had to be base64 or similar (about 33% larger).
- Page (MAIN world) to content script uses `window.postMessage`. **Copy the buffer first, then transfer the copy**, or you detach the player's own data (inference).
- Alternative: inject an extension-origin iframe and transfer buffers to it. Chrome says an extension page embedded in a site is not storage-partitioned ([storage](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)), so it could write to the same OPFS. It is visible to the page and dies with the tab.
- Content scripts' web storage is the page's, not the extension's ([same page](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)), so do not buffer in IndexedDB or OPFS from the content script.
- Treat page messages as untrusted input.
- **Unverified:** that a port opened by a content script reaches the offscreen document directly, and that throughput is comfortable at 4K.

## 5. Muxing options

| Option | Fits? | Notes |
|---|---|---|
| **In-browser library (Mediabunny)** | Yes, recommended | Pure TypeScript, no dependencies, reads and writes MP4, WebM, MKV, streams large files ([repo](https://github.com/Vanilagy/mediabunny)). Its `StreamTarget` takes a File System Access writable ([migration guide](https://vanilagy.github.io/mp4-muxer/MIGRATION-GUIDE.html)). No transcoding needed for packet copy. |
| ffmpeg.wasm | No | 2 GB input limit and much slower than native ([FAQ](https://ffmpegwasm.netlify.app/docs/faq)). Also needs `'wasm-unsafe-eval'` in the CSP ([CSP](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy)). At an assumed 20 Mbit/s, one hour is about 9 GB. |
| Native host + ffmpeg | Only for transcoding | Needs a program plus a host manifest. JSON over stdio; at most 64 MiB to the host, 1 MB back; content scripts cannot call it ([native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)). The host cannot read OPFS, so bytes must be sent or staged as files (inference). |

Mediabunny details:

- `fastStart: false` puts the MP4 index at the end and uses the least memory; `'fragmented'` also stays low but some players seek it poorly; `'in-memory'` holds all media in RAM. Avoid WebM/MKV `appendOnly` for files you keep, as it affects duration and seeking ([output formats](https://mediabunny.dev/guide/output-formats)). Use `false` with MP4 (inference: a local file does not need the index first).
- It keeps **one decoder configuration per track**. A proposed fix for H.264 parameter changes was closed unmerged on 30 October 2026, and it states dimension changes remain unsupported ([PR 603](https://github.com/Vanilagy/mediabunny/pull/603), open [issue 602](https://github.com/Vanilagy/mediabunny/issues/602)). Release [1.66.0](https://newreleases.io/project/npm/mediabunny/release/1.66.0) notes mention no change to this; later releases were not checked.

Container choice (inference): H.264 or AV1 with AAC to MP4; VP9 with Opus to WebM. Remuxing cannot make a codec playable where no decoder exists, so "any player" really means any current player with VP9/AV1/Opus support, unless capture can be steered to H.264 + AAC (ticket 01).

## 6. Gaps, seeks and quality switches

### What the raw stream looks like

Media Source Extensions ([spec](https://w3.org/TR/media-source-2/)) means a plain concatenation of chunks is **not** a valid file:

- Appends can be partial; the parser waits for more data.
- A `changeType()` call requires a new initialization segment.
- `timestampOffset` shifts timestamps, and the append window drops frames. Both must be logged and applied.
- A new append overlapping buffered time **replaces** the old frames, including dependent frames up to the next keyframe. A re-fetch at higher quality or a rewind therefore yields duplicates that you must remove the same way.
- `abort()` starts a new coded frame group; expect truncated fragments around seeks. Keep only complete fragments.

So: start a new OPFS segment file at every initialization segment, and build the timeline from each fragment's timestamps, not from arrival order (inference).

### Gaps

Both MP4 and Matroska can hold timestamp jumps. Choices (a product decision for ticket [04](../issues/04-imperfect-playback.md)):

| Choice | Result | Risk |
|---|---|---|
| **Close up gaps** (recommended default) | Jump cut, shorter file | Original times lost unless kept as chapters or a note |
| Keep the original timeline | Duration matches the video | Players may freeze, stall or drift through a gap (untested) |
| One file per continuous stretch | Simplest and most faithful | Many files |

In every case cut video at keyframes and trim audio to the same interval, or sync drifts (inference).

### Resolution and codec switches

- **Matroska/WebM:** track values such as width and height must hold for the whole Segment, and AV1 allows only one sequence header per Segment ([codec mappings](https://www.matroska.org/technical/codec_specs.html)). A mid-file AV1 resolution change that alters the sequence header is non-conformant.
- **MP4:** AV1 tracks may use multiple sample entries ([AV1-ISOBMFF](https://aomediacodec.github.io/av1-isobmff/v1.3.0.html)). The format can express a switch, but Mediabunny does not write it, and player support is untested.
- **ffmpeg concat (stream copy):** expects the same streams across inputs ([docs](https://ffmpeg.org/ffmpeg-formats.html#concat-1)), so a companion does not solve switching without re-encoding.

Recommendation (inference): **one file per run of identical video configuration** (`Title [part 2, 720p].mp4`). If a later rewatch or buffered re-fetch gives the same time range at a better quality, prefer the better one. The first seconds of a video often start at a lower quality, so test how many parts real playback produces; if it is annoying, the options are dropping short low-quality runs where a better copy overlaps, or a transcoding companion.

## 7. Browsers

- Brave disables the File System Access pickers by default; a flag enables them ([Brave change](https://github.com/brave/brave-core/pull/10785), [2025 issue](https://github.com/brave/brave-browser/issues/44411)).
- Other Chromium browsers were not checked, including whether each is at the Chrome 148 level.

## Still unverified (for prototype 03)

1. Folder permission for the extension surviving a restart, and offscreen writes without any extension tab.
2. Direct content-script to offscreen ports, and message throughput at high bitrate.
3. Mediabunny on YouTube's actual fragments: WebM input, VP9 resolution changes, overlapping and discontinuous timestamps.
4. How VLC, mpv and OS default players handle gaps and mid-file configuration changes.
5. What YouTube really delivers: codecs, switch frequency, use of `timestampOffset` and `changeType`.
6. Behaviour on a full disk (affects ticket 06).
