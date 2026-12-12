# Capture method: how an extension can get the media YouTube's desktop player already receives

Researched 2026-12-12. Nothing here was run against live YouTube; it rests on documentation, specs and reading project source. Ticket 03 (capture trial) is where it gets proven.

## Short answer

- **Does "read the network responses" work?** Partly. The extension network APIs (`webRequest`, `declarativeNetRequest`) cannot read response bodies at all. `chrome.debugger` can, at the cost of a warning bar. A page script that copies the player's `fetch`/XHR responses also can. In every case the response is not a video file: it is a UMP envelope with segments to be unpacked.
- **Recommendation:** a `world: "MAIN"`, `document_start` content script that copies what the player passes to `SourceBuffer.appendBuffer`. Keep a `fetch`/XHR copy with UMP decoding as the second option, or as a source of labels (video id, segment number) if the trial shows the first cannot tell videos and ads apart reliably. This is a judgement, not an established fact.

## Current delivery protocol: SABR over UMP

Google publishes no documentation for this. What follows comes from reverse-engineering projects.

- The web player sends a protobuf `VideoPlaybackAbrRequest` by POST to `googlevideo.com/videoplayback` and gets back a UMP stream; the server picks the segments ([piped-proxy PR, Oct 2026](https://github.com/noahbroyles/piped-proxy/pull/1); [googlevideo](https://github.com/LuanRT/googlevideo)).
- yt-dlp reports that the `web` client is offered SABR only, with no per-format URLs ([yt-dlp #12482](https://github.com/yt-dlp/yt-dlp/issues/12482)). Its SABR downloader was still an unmerged PR in the copy read ([#13515](https://github.com/yt-dlp/yt-dlp/pull/13515), copy dated late September 2026).
- UMP is a sequence of typed, length-prefixed parts. Media arrives as `MEDIA_HEADER` (20), `MEDIA` (21), `MEDIA_END` (22) ([part ids](https://github.com/LuanRT/googlevideo/blob/407a418/protos/video_streaming/ump_part_id.proto)). One segment can span several `MEDIA` parts, keyed by a header id.
- `MEDIA_HEADER` carries `video_id`, `itag`, `is_initialization_segment`, `segment_num`, `start_ms`, `duration_ms`, `compression_type` and more ([media_header.proto](https://github.com/LuanRT/googlevideo/blob/407a418/protos/video_streaming/media_header.proto)). Compression can be gzip or brotli ([common.proto](https://github.com/LuanRT/googlevideo/blob/407a418/protos/misc/common.proto)).
- There is also an encrypted variant: the "onesie" `/initplayback` path returns `ONESIE_ENCRYPTED_MEDIA` (12), with the key sent in another part of the protocol ([reverse-engineering notes](https://github.com/davidzeng0/innertube/blob/main/googlevideo/ump.md)). This is transport encryption, not DRM. Whether the desktop web player receives any media this way today is **unverified**.
- The protocol is still moving: `googlevideo` 5.2.0 (7 Dec 2026) added partial segments and changed request fields ([repo history](https://github.com/LuanRT/googlevideo/commits/main)).
- SABR also has server-side ad insertion messages ([ssap_playback_info.proto](https://github.com/LuanRT/googlevideo/blob/407a418/protos/video_streaming/ssap_playback_info.proto)), so ads cannot be assumed to arrive separately from the video.
- The player's requests depend on attestation (PO token) that only the real player or a re-implementation of it can satisfy ([youtube-downloader architecture](https://github.com/avi12/youtube-downloader/blob/09cf948/ARCHITECTURE.md)). Passive capture avoids this completely, because the player does that work itself.

## Routes compared

| Route | Response bytes? | Parsing needed | UX cost | Main fragility | MV3 limits |
|---|---|---|---|---|---|
| `webRequest` | No | n/a | none | n/a | observe only |
| `declarativeNetRequest` | No | n/a | none | n/a | rules only |
| `chrome.debugger` (CDP Network/Fetch) | Yes | UMP + protobuf | warning bar in every window | SABR/UMP changes | allowed |
| MAIN-world `appendBuffer` hook | Yes, what the player buffers | fMP4/WebM only | none visible | page code, ad/video attribution, workers | no `chrome.*` in MAIN world |
| MAIN-world `fetch`/XHR copy | Yes | UMP + protobuf | none visible | SABR/UMP changes, onesie | same |
| DevTools panel (`devtools.network`) | Yes | UMP + protobuf | DevTools must stay open | impractical | DevTools pages only |
| `tabCapture` / recording | No: re-captured picture and sound | n/a | click per tab | quality loss | needs user invocation |

### 1. `webRequest` and `declarativeNetRequest`: do not work

- `webRequest` events expose headers, status and similar, never a response body. It can expose the **request** body (`requestBody` in `onBeforeRequest`), and MV3 removes blocking listeners for most extensions ([docs](https://developer.chrome.com/docs/extensions/reference/api/webRequest)).
- `declarativeNetRequest` blocks, redirects and edits headers "without intercepting them and viewing their content" ([docs](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest)).
- Possible use: observing which tab is talking to `googlevideo.com`. Not needed for capture.

### 2. `chrome.debugger`, Network or Fetch domain: works, with a visible cost

- Both domains are available to extensions. Attaching shows a warning bar in every window of the profile, and pressing Cancel on it ends the session ([docs](https://developer.chrome.com/docs/extensions/reference/api/debugger)). The launch flag `--silent-debugger-extension-api` hides it ([Chrowned by an Extension, a paper](https://arxiv.org/html/2305.11506.pdf)), which means starting the browser that way every time.
- Bytes: `Network.getResponseBody` after a request finishes; `Network.streamResourceContent` (experimental) delivers chunks in `dataReceived`; `Fetch.takeResponseBodyAsStream` intercepts, after which the client must cancel the request or supply the body itself, so it is a poor fit for passive capture. Buffer size limits on `Network.enable` are experimental parameters ([protocol definition](https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json); [viewer](https://chromedevtools.github.io/devtools-protocol/tot/Network/)).
- Parsing: same UMP decoding as route 4.
- Strengths: invisible to page JavaScript, no patching of page objects, and the protocol includes worker targets, so it could follow the player into a worker.
- Fragility (inference, untested): large or cancelled SABR responses could be evicted or incomplete if only `getResponseBody` is used.
- MV3: an active debugger session keeps the service worker alive (Chrome 118+) ([lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)). Bytes arrive base64-encoded.

### 3. MAIN-world hook on `MediaSource` / `SourceBuffer.appendBuffer`: recommended

- How: a content script with `"world": "MAIN"`, `"run_at": "document_start"` wraps `addSourceBuffer` (to learn the MIME type) and `SourceBuffer.prototype.appendBuffer`, copies each buffer and passes the call through. `document_start` runs before any other script on the page ([RunAt](https://developer.chrome.com/docs/extensions/reference/api/extensionTypes)).
- Bytes: the plain container stream fed to the decoder, made of initialization segments and media segments ([MSE spec](https://www.w3.org/TR/media-source-2/)). No UMP, protobuf, attestation or decryption work.
- Parsing: fMP4 or WebM boxes/clusters, to order segments by timestamp and drop repeats. That work is likely needed anyway to write a file (ticket 02).
- What to handle (design inferences to test in ticket 03):
  - Copy the bytes at call time; the caller may reuse the buffer.
  - Track each `SourceBuffer` separately (audio and video), and record `timestampOffset`, `abort()`, `changeType()` and new initialization segments on quality switches.
  - Buffers carry no video id. It has to come from the page (the player's `getPlayerResponse()`, used by [cat-catch](https://github.com/xifangczy/cat-catch/blob/33b21ba/catch-script/ump.js)). Ads, hover previews and preloaded next videos must be kept out. An "ad is playing" CSS class check ([youtube-downloader](https://github.com/avi12/youtube-downloader/blob/09cf948/src/layers/youtube/entrypoints/sourcebuffer-capture/sourcebuffer-capture-patches.ts)) may mislabel data, because buffering runs ahead of playback. **This is the main risk of this route.**
  - Bytes received but never appended (for example, discarded on a seek or quality switch) are missed.
- Fragility: depends on a web standard, not on YouTube's private protocol. It breaks if the player runs MSE in a dedicated worker, which the spec allows ([MSE](https://www.w3.org/TR/media-source-2/); [`SourceBuffer` is exposed to workers](https://w3c.github.io/media-source/index.html)) and a main-thread hook does not cover ([Media Bridge README](https://github.com/vitroyfix/video-extension/blob/83a5215/README.md)). Current projects hook YouTube on the main thread, which suggests it does not do that today; **unverified**.
- MV3: MAIN-world scripts share the page's environment, so the page can see and interfere with them ([content scripts](https://developer.chrome.com/docs/extensions/reference/manifest/content-scripts)). They have no extension APIs, so data goes `window.postMessage` to an isolated-world script and then to the extension. Extension messaging is JSON-serialized with a 64 MiB cap ([messaging](https://developer.chrome.com/docs/extensions/develop/concepts/messaging)), so binary data needs encoding or another path (ticket 02).

### 4. MAIN-world copy of `fetch` / XHR responses: works, richer labels, more exposed to change

- How: wrap `window.fetch` and `XMLHttpRequest.send`, `response.clone()` the UMP responses and decode them in the page. [cat-catch added exactly this for YouTube in Nov 2026](https://github.com/xifangczy/cat-catch/blob/33b21ba/catch-script/ump.js): it makes no requests of its own, assembles tracks as playback progresses, and filters by video id.
- Bytes: everything the player receives, including data it never buffers.
- Parsing: UMP framing and protobuf; `googlevideo` (MIT) has a reader and the message definitions ([repo](https://github.com/LuanRT/googlevideo)).
- Advantage over route 3: each segment is labelled with video id, format, segment number and time, so gaps, repeats and ads are much easier to handle.
- Fragility: private, reverse-engineered protocol; compressed, partial and onesie-encrypted data are extra cases ([cat-catch decoder](https://github.com/xifangczy/cat-catch/blob/33b21ba/js/ump.js) rejects compression types above 1 and does not decrypt onesie media). A player that keeps its own reference to `fetch`, or uses one from another realm, would bypass the hook.
- MV3: as route 3.

### 5. Others

- **DevTools panel:** `getContent()` returns response bodies ([devtools.network](https://developer.chrome.com/docs/extensions/reference/api/devtools/network)), but those APIs exist only while the DevTools window is open ([docs](https://developer.chrome.com/docs/extensions/how-to/devtools/extend-devtools)).
- **`tabCapture` or `captureStream`:** records the played picture and sound ([tabCapture](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)). That is recording, not capture as defined in `CONTEXT.md`.
- **Reading the `blob:` URL or the HTTP cache:** not routes, as far as I know (inference): a MediaSource URL is not a fetchable file, and no extension API reads cached SABR POST responses.
- **A local HTTPS proxy:** outside "a browser extension"; it would need a trusted certificate. Not investigated.

## Existing open-source projects

Read at the commit linked. "Passive" means no extra media requests.

| Project | Method | Passive? | Licence |
|---|---|---|---|
| [cat-catch](https://github.com/xifangczy/cat-catch/tree/33b21ba) | UMP copy of fetch/XHR for YouTube; generic `appendBuffer` hook. Its UMP feature is switched off in store builds | UMP part: yes | GPL-3.0 |
| [Media Grabber](https://github.com/riponcm/media-grabber/tree/f6de0af) | generic MSE hook; not YouTube-specific | yes, except its "Capture whole video" speed-play | GPL-3.0 |
| [Media Bridge](https://github.com/vitroyfix/video-extension/tree/83a5215) | generic MSE hook; suggests it for UMP players | yes, except "Fast capture" | MIT |
| [avi12/youtube-downloader](https://github.com/avi12/youtube-downloader/tree/09cf948) | mainly makes its own SABR/CDN requests; `appendBuffer` hook as last fallback in a hidden iframe | **no** | Apache-2.0 |
| [StreamGrab](https://github.com/semsadekul/StreamGrab/tree/ae6b887) | copies the player's SABR request token, then requests streams itself | **no** | ISC |
| [googlevideo](https://github.com/LuanRT/googlevideo) | library: UMP/SABR parsing | n/a | MIT |

The closest matches to this tool are the cat-catch UMP decoder and the generic MSE hooks. None was tested here.

## YouTube's terms

From the [Terms of Service](https://www.youtube.com/static?template=terms) (effective 15 Dec 2023 in the copy read; wording differs by region, so check the local version):

- Restriction 1 says not to "access, reproduce, download, distribute, ..." any part of the Service or any Content except as specifically permitted by the Service, with written permission from YouTube and rights holders, or as permitted by applicable law.
- Other restrictions bar circumventing or interfering with parts of the Service, and access by automated means such as robots or scrapers.
- Personal, non-commercial viewing is allowed; that is permission to view, not to keep copies.

Plainly: keeping a saved copy is reproducing content, which the terms do not permit unless applicable law does. Passive capture and private use lower the practical exposure but do not change the wording. This is not legal advice. The sanctioned alternative is [YouTube Premium downloads in desktop Chrome](https://support.google.com/youtube/answer/11977233?hl=en&co=GENIE.Platform%3DDesktop), which plays back inside YouTube rather than giving ordinary files.

## Still unverified (for ticket 03)

1. Whether the desktop player runs any fetching or MSE in a worker.
2. Whether any media arrives onesie-encrypted or compressed on desktop web.
3. Whether video id and ads can be attributed reliably from `appendBuffer` alone, especially with server-side ad insertion.
4. Whether segment timestamps in appended data are enough to place segments after seeks and quality changes.
5. Whether the player uses `fetch` or XHR for SABR, and whether hooking changes playback behaviour or memory use.
6. Behaviour for live streams and Shorts.
