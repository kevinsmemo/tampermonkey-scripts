# Page Video Downloader

Version 3.5.0 (development). Import `scripts/page-video-downloader.user.js` into Tampermonkey, play the video, click the download arrow next to its duration and pick a quality. A video with a single quality starts at once. The downloader can fill PNG-only gaps from time-aligned renditions in the same HLS master. The TS filename identifies repaired segments and any remaining gaps. Alt-click opens the advanced source and quality menu.

## Architecture / 維護指南

The single userscript is self-contained. Its numbered section comments are the maintenance map.

| Section | Responsibility |
| --- | --- |
| 01 | Configuration, site opt-out, JSON and hash preference keys |
| 02 | Resolve actual HTML5 media URL, explicit HLS declarations, per-job manual source; reject detected protected media |
| 03 | Parse finite unencrypted HLS, pick highest declared resolution then bandwidth, bounded normal Fetch, retries and ordered concurrent batches |
| 04 | Bundled mux.js 7.1.0, remux compatible TS to fMP4 without re-encoding; keep TS when incompatible |
| 05 | Provenance, URL minimization, XMP serialization, MP4 box validation, JSON, optional SHA-256 and local file export |
| 06 | Visible video selection and per-player state |
| 07 | Download orchestration and cancellation |
| 08 | Isolated overlay, viewport positioning, event/observer lifecycle |
| 09 | Menu and local settings |

Do not hand-edit the minified mux.js vendor block. Source: cdnjs/cdnjs, `ajax/libs/mux.js/7.1.0/mux.min.js`, verified by GitHub blob SHA `d7eabf6eaf600b7346192519efdece6b19164f64`. License: `vendor/mux-js-7.1.0-LICENSE.txt`. No runtime CDN dependency.

## Overlay behavior / 按鈕位置

- The download control is a 36 × 36 CSS px circular icon, anchored inside the visible top-right corner (8 CSS px inset, 6 px for small visible rectangles). Thumbnails shrink to 30 × 30 px. Hover or keyboard focus reveals a read-only status panel; the button tooltip and accessible label retain the full status. Numeric download progress replaces the central icon while downloading. Direct MP4 sources still use one click; known HLS sources open an inline quality menu. During an active cancellable download, clicking the circle cancels it. Minimum visible rectangle is 80 × 60 CSS px. Nearby single-video poster/hover wrappers are accepted; unrelated overlays and shared feed wrappers are rejected. Position updates on scroll via animation frames. Observe initially small videos so their controls appear when they grow. The local diagnostic lists visible dimensions and reasons for hidden controls. The menu 選擇影片下載 supports explicit selection by number if controls are unavailable; existing source/protection checks still apply.
- Hide all download controls immediately on standard fullscreen entry; support WebKit fullscreen events/properties as a compatibility fallback. Restore on exit through the existing layout scheduler. Fullscreen does not cancel downloads. Browser F11 fullscreen without a fullscreen media element is not treated as video fullscreen.

## Same-origin frames / 同源 iframe

- The nearest document with its own script instance manages same-origin descendants. Traverse browser-accessible HTTP(S) documents with the same origin only (at most 4 levels and 32 documents including the root).
- Place each control in its own document using its viewport and hit testing. Register frame-local observers and media/fullscreen/scroll/load listeners, detach on navigation or disable, and reject detached frame videos before downloading.
- Sandboxed, cross-origin, not-yet-loaded and non-HTTP(S) frame documents are not traversed. Menus report accessible and inaccessible frame counts; browser security boundaries remain intact. Actual browser frame layout and navigation require manual acceptance.

## Manual Blob / 手動指定 Blob

- For the optional manual path, select 指定 Blob 網址下載 in Tampermonkey. Enter an exact same-origin blob: URL matching one connected HTML5 video in the accessible page documents. The prompt pre-fills a unique match. Recognize a single declared source only when currentSrc and explicit src are empty. Report local video, Blob and iframe counts without URLs for missing, ambiguous, protected and srcObject results.
- Only ordinary, complete, directly fetchable video/mp4 Blob objects (up to 512 MiB) are supported. Require a full response and bounded MP4 boxes, refuse known protected markers, MediaKeys, encrypted events and srcObject. Reuse the original bytes and existing XMP/JSON export without re-encoding.
- MediaSource object URLs, revoked handles, ambiguous matches, other origins, other containers and invalid/partial files are rejected with a local diagnostic. No playback interception, SourceBuffer capture, stream reconstruction or access-control bypass. A Blob URL alone does not identify a downloadable HTTP source.

## Source discovery and large files / P0–P2

- P0: Pair a unique HLS candidate with the sole Blob video in its document. Ambiguous sources appear as choices beside the download button. Detect up to 20 recent candidates from Resource Timing and readable playlist text already consumed by the page. Omit query strings from source labels. Try reading an ordinary MP4 Blob when there is no known HLS candidate. Requests start after a download click and use ordinary Fetch/CORS.
- P1: Shift-click the existing overlay (or the large-file menu, if the browser grants activation) to choose a destination for finite unencrypted fMP4 HLS. One validated segment at a time, maximum 64 MiB per part and 8 GiB total, ordered writes, append XMP only when no existing XMP is found, abort writable on failure. No TS conversion or SHA-256 in disk mode. File picker is browser-dependent and requires a secure context and user activation. The existing buffered download remains the default.
- P2 assessment: detect DASH manifests but do not download them. Separate DASH/HLS tracks require representation selection, initialization/track ID reconciliation, timescale and decode timestamp normalization, fragment/data-offset rewriting, and A/V sync verification. Existing mux.js TS transmuxer is not a general two-track fMP4 muxer. Do not concatenate separate tracks or rename TS as MP4. Evaluate a pinned licensed ISO BMFF muxer against public clear A/V fixtures before enabling; reject ContentProtection, encryption, live/multi-period streams and unsupported segment addressing. Current highest-quality external-audio HLS refusal remains unchanged.
- References: MDN Performance.getEntriesByType / PerformanceResourceTiming and Window.showSaveFilePicker; DASH-IF dash.js track selection. No third-party dependency added. Manual browser acceptance and real media fixtures remain required.

## Provenance / 來源資料

- MP4: standard Adobe XMP top-level UUID box BE7ACFCB-97A9-42E8-9C71-999491E3AFAC, including dc:source, dc:title, dc:description, xmp:MetadataDate and xmp:CreatorTool. Append only after validating explicit box boundaries. Original bytes and offsets stay unchanged. Existing XMP is preserved; a JSON fallback is used instead of duplicating it.
- Source is the original webpage URL, with fragments and query parameters removed except simple identifier values for v, id, video, video_id, videoid, vid. Never store media/manifest URLs, cookies, authorization headers or known token/signature query parameters. URL paths and titles may still reveal browsing history; review before sharing.
- JSON is optional for embedded MP4 (default off), automatically generated when embedding is unavailable (including TS and native GM_download). Hash preference enables JSON and computes SHA-256 on the complete final Blob if at most 128 MiB and WebCrypto is available. Native downloads do not expose bytes for hashing. JSON describes the final output, plus separately labeled player and playlist measurements where available.
- Direct MP4 uses a bounded ordinary Fetch attempt, then established native download when appropriate, with a JSON fallback. Native downloads and browser-generated filenames may be handled differently by browser settings.
- Browser may prompt or block multiple downloads. A click submits data to the browser; it cannot guarantee disk persistence or a matching filename after browser collision handling. Some media viewers and LLM interfaces do not expose XMP; use ExifTool or the JSON sidecar.

Read source tags locally:

```sh
exiftool -XMP-dc:Source -XMP-dc:Title -XMP-xmp:MetadataDate video.mp4
```

Reference: Adobe XMP Specification Part 3, MPEG-4 placement; ExifTool QuickTime UUID tags.


## Automated regression baseline

Run offline with Node.js 20 or later (no npm install required):

```sh
node --check scripts/page-video-downloader.user.js
node --test tests/page-video-downloader.test.mjs
```

The test harness exposes internal helpers only in a VM copy, with network disabled and local site settings stubbed. It does not change the installed userscript. The scoped GitHub Actions workflow runs on changes to this script or its regression infrastructure on the feature branch. Synthetic tests do not establish real browser playback, real TS remux quality, ExifTool interoperability, or CORS compatibility. Those remain manual acceptance tasks. HTTP integrity regression cases cover full 200 responses with explicit supported Content-Encoding, unencoded length mismatch and unverifiable 206 rejection. Real browser/CORS fixtures remain necessary.

## Regression checklist

- Check userscript syntax, automatic iframe detection, site opt-out, source selection and protected-source refusal.
- HLS: master resolution ranking, segment order, bounded concurrency, retry and cancellation, TS/fMP4 validation.
- Remux: real AVC/AAC TS fixture; verify original audio/video are not re-encoded and check fallback for unsupported codecs.
- Export: original MP4 byte arrays unchanged, XMP UUID and size valid, XML escapes special characters, strip token queries, reject malformed/open-ended boxes for append, preserve existing XMP, TS fallback JSON, hash on final bytes and size limit.
- Browser: test an actual player, inside top-right placement on wide and narrow thumbnails, scrolling, standard/WebKit fullscreen enter/exit, full download/playback, XMP extraction, optional sidecar and cancellation.

## HTTP response integrity

- Complete manifests and segments use ordinary GET without an unnecessary Range header. A 206 response is accepted only with an exposed, unencoded Content-Range proving that all bytes were returned. A full 200 response with explicitly supported Content-Encoding is read to a clean stream end; its encoded Content-Length is not compared to decoded bytes. Decoded byte limits still apply. Unknown or hidden encoding with a length mismatch fails closed. No access-denial retry, header spoofing, or partial-content reconstruction. Error diagnostics include status, lengths, recognized encoding and whether a range header is exposed, without request URLs or credentials.

## Feature integration roadmap

- Reimplement selected capabilities independently rather than copying complete third-party scripts. TM HLS/DASH Downloader and puemos/hls-downloader document MIT licensing; no third-party code from either project is included by this change. OmniFetch licensing was not verified, so do not copy its source.
- Optional quality selection: the "選擇 HLS 下載畫質" menu lists at most 50 sorted variants with declared resolution and bitrate, omitting URLs. Normal downloads keep the highest quality by default and never silently downgrade. The explicit selection path refuses independent audio and checks the selected playlist for protection before any segment requests. No automatic fallback on protected content.
- Remaining feature work: independently validate static clear DASH, separate clear audio/video tracks, disk-backed muxing, subtitle handling and real-media playback/synchronization. Keep the current grants, original-quality preference and provenance behavior.
- Acceptance: test with generated or openly licensed media; require actual playback, A/V sync, resolution, XMP and failure/cancellation behavior. Synthetic CI alone is not a browser acceptance test.

## Real media regression / 真實影音測試

- When FFmpeg and ffprobe are installed, the Node regression suite generates a short H.264/AAC test pattern and tone, performs an offline AES-128 round-trip using its own disposable key, verifies PVD rejects the protected fixture before any key or media request, then tests the clear HLS path through the actual mux.js remux, XMP export, ffprobe track/size/duration checks and decoder. No private media, external network or downloaded keys. If FFmpeg/ffprobe is unavailable, this integration test is explicitly skipped.
- The real-media test now also passes the owner-generated encrypted segment through the offline importer, compares the decoded TS bytes exactly, and checks the resulting lossless MP4. It does not test online AES-128 downloads, browser playback or precise A/V sync.

## Offline owner-supplied AES-128 import

- The local import menu is registered only on loopback HTTP(S) pages (localhost, 127.0.0.1, ::1). Open your local page and choose "匯入自有 AES-128 HLS 本機資料夾". Use the read-only picker to select a folder containing exactly one complete media .m3u8, its own legitimately held 16-byte .key, and the encrypted .ts segments, all as simple local basenames.
- The importer accepts identity AES-128, one key, explicit IV or media sequence IV, finite TS VOD; no rotation, discontinuities, separate tracks, fMP4, SAMPLE-AES, or DRM. Uses Web Crypto with a non-extractable key; wipes the raw key buffer and does not persist key or IV data. CBC does not authenticate data; TS and remux validations are not cryptographic authentication.
- 512 MiB total encrypted and decrypted limits, 64 MiB per segment, 4000 segments. The progress panel supports cancellation; fail closed on invalid input or remux. Exports MP4 with existing XMP/JSON options and no local path or website URL recorded. Requires secure context and File System Access API; no additional userscript grants.

## HLS protection diagnostics

- Classify EXT-X-KEY and EXT-X-SESSION-KEY before requesting segments: distinguish identity AES-128, sample encryption, known DRM key-format declarations (FairPlay, Widevine, PlayReady), unknown protection and malformed declarations. The format declaration is not independent proof of a particular DRM implementation. METHOD=NONE is accepted only for an otherwise valid EXT-X-KEY with no extra attributes.
- The website downloader never fetches a key URI, decrypts protected streams, retrieves licenses or bypasses access controls. The independent local import mode processes only user-selected local files with owner-supplied key material. A protected HLS failure shows its type and diagnostic tooltip directly on the visible video overlay rather than opening a blocking alert. The menu-only path retains a single error message when no overlay is visible. The current video diagnostic includes the last displayed protection error. No raw key attributes, URLs, IVs or unknown server-controlled strings in diagnostics. All non-clear cases remain unsupported, even if a later tag declares NONE. Regression fixtures are synthetic and verify that protected playlists stop before key/media requests. Reference: RFC 8216 sections 4.3.2.4 and 4.3.4.5.

## Limits

No DRM or encrypted website HLS downloads (separate local owner-supplied AES-128 TS import only), live HLS, separate audio renditions, discontinuity/byte-range manifests, or MediaSource extraction. Ordinary complete MP4 Blob files are attempted on explicit download clicks or manual selection. HLS, local Blob and direct-MP4 buffered export cap 512 MiB (parallel in-flight buffers and remux can add memory overhead). Optional fMP4 HLS disk streaming has an 8 GiB total limit and 64 MiB per-part limit; no persistent partial downloads, TS disk remux, or incremental SHA-256. Current source may not expose the highest site-wide quality; selection is limited to the available authorized master playlist. No site-specific domain in the script.

## v2.0.0 development refactor

- Separate bounded resource discovery from download transport. Enabled documents observe browser-exposed Resource Timing metadata (including MIME where available), with a maximum of 20 candidates per document; clear on observed URL change, disable or frame detach. No page API monkey patches, response interception, request probes, third-party services or new grants. A resource entry is not proof of association; explicit selection remains required. Browser availability of contentType varies; extensionless URLs without exposed MIME require an explicit authorized clear HLS URL, checked by the existing playlist parser. Protected manifests still stop before segment or key requests.
- Existing local export, remux, allowlist, offline import and stable update URL remain unchanged. No code copied from the reference detector. The existing parser and mux.js remain; a mature replacement parser and DASH remain future evaluation work.
- The scoped CI requires FFmpeg/ffprobe and adds a generated three-segment H.264/AAC clear HLS integration case. This checks ordered original segment bytes, remux and complete decoding, not exact A/V synchronization or real browser acceptance. No external fixture or private media.

## v2.0.1 parser and integrity fixes

- Share a strict attribute-list parser between HLS variant, rendition, initialization and protection declarations. Accept ordinary comments before a variant URI; reject duplicate/malformed attributes, missing variant URIs, invalid bandwidth/resolution, and media data after ENDLIST. This avoids silently choosing a lower quality when a variant is malformed. Existing protected-manifest refusal and owner-supplied offline import remain unchanged.
- Require explicitly bounded fMP4 initialization and media boxes in buffered and disk paths, including protection-marker checks on fragments. Reject detected protected direct MP4 payloads. No new permissions, external services, or network access methods.
- Add generated clear three-segment fMP4 fixture and negative parser/container tests. Compare disk and buffered export bytes and decode the actual output. Exact A/V synchronization and browser acceptance remain open.

## v2.0.2 compact overlay

- Reduce the standard download button from 132 × 54 to 96 × 40 CSS px. Keep the existing icon, labels, progress indicator, cancel action, Shift-click disk mode, tooltip and fullscreen behavior. Update positioning regressions for clipped and small videos.
- User-facing installation guidance focuses on the pinned development build. Retain the existing stable release branch and automatic update source for rollback and to avoid distributing unverified builds automatically. No other script or release branch is changed.

## v2.0.3 circular overlay

- Independently implement the compact round visual style inspired by the reference M3U8 detector, without copying its SVG, CSS or source code. Keep per-video controls rather than a global source-count popup; hover/focus exposes the existing label and details, numeric progress is displayed in the circle, and state colors remain. Preserve direct-click download, cancel and Shift-click disk mode, per-video positioning, fullscreen hiding and all existing transport/security checks. No source count, drag-to-reposition or expandable global list added; multiple-video selection remains in the existing menu.
- Update positioning and state tests; actual browser appearance, keyboard focus and third-party site compatibility still require acceptance.

## v2.1.0 per-video quality menu

- Keep the 36 px per-video circle (30 px for thumbnails). An explicit click on a known HLS source reads only its bounded manifest using the normal Fetch/CORS transport and shows up to 50 declared quality options in descending order. Unknown resolution and unavailable separate-audio options are labeled; no guessed file size or child-playlist duration. The selected variant is revalidated against the freshly fetched master before the existing download engine reads media. Changed or nested master choices fail closed rather than silently choosing another quality.
- Direct files retain one-click download. Blob videos offer a local-file attempt or existing explicit candidate confirmation; do not automatically assign unrelated Resource Timing entries. No keys, credentials, or protected content are acquired. No new grants, external services, or runtime dependencies. Shift-click remains available for fMP4 disk mode.
- At most one quality panel open. Close on outside pointer, Escape, fullscreen, invalidated source, disable or removal; abort pending manifest inspection and detach listeners. Constrain panel to the current document viewport. Browser keyboard/iframe/layout acceptance remains pending.

## v2.1.1 independent page diagnostics

- Enabled sites without visible per-video controls now have a 36 px circular diagnostic-only i button in the lower-right viewport corner. Hide it while a video control is visible, on fullscreen entry, and when the site is disabled. The existing Tampermonkey diagnostic command provides the same page-level report.
- Count accessible videos, visible overlays, accessible/inaccessible/limited iframes, and HLS/DASH Resource Timing candidates per accessible document independently of player detection. Include reasons for hidden overlays; report no resource URLs or credentials. Counts are per-document, not proof of attribution or downloadability. An inaccessible iframe does not establish encryption or DRM.
- No new network requests, hooks, host permissions, polling, cross-origin iframe access, or download paths. Actual site-specific cause and browser acceptance remain unverified. Tests cover diagnostic visibility conditions, counts without videos, and privacy.

## v3.0.0 independent document architecture

- Replace the top-document-only restriction with independent execution in explicitly authorized HTTP(S) player documents, using document-start Resource Timing discovery and deferred DOM setup. Same-origin descendants remain owned by the nearest eligible document root, avoiding duplicate controls. Chromium browser-provided ancestorOrigins is required for independent frame roots; opaque sandboxed origins and browsers without ancestry evidence fail closed.
- Top-site enablement remains unchanged. Use 管理已授權的獨立播放器來源 to view locally declared iframe origins and explicitly approve/revoke an exact origin for an authorized player. No wildcard approval, implicit authorization from embedding, referrer trust or cross-origin DOM access. Nested cross-origin ancestors also require explicit approval. Revocation updates running roots via GM storage change listeners; page refresh is advised after changing settings. The top diagnostic cannot claim access to a separately running player frame.
- Per-document controls, quality menu, transport, protection checks and lossless remux stay intact. The original reference has no explicit license and uses request interception and an external downloader; neither code nor those mechanisms were copied. No additional network grant, request/header interception, or third-party service is added. Extensionless resources remain detectable only if browser-exposed MIME is available. This is not guaranteed compatibility with the reference script.
- Chromium fixture test uses synthetic HTTP origins and userscript API stubs, not the Tampermonkey extension. Actual browser extension and authorized real-site acceptance remain separate.

## v3.1.0 owned/public HLS discovery

- Explicit opt-in via 管理自有／公開授權 HLS 內容偵測, scoped to an exact enabled top/player origin pair. Default discovery unchanged; the new unsafeWindow grant is used solely to observe already-consumed same-origin successful Response.text and text XHR responses. Only bounded HLS text signatures with unsigned same-origin URLs are retained as candidates; no body cloning, extra probes, credentials capture, or third-party transmission. Restore wrappers and clear the content cache on opt-out. Reload after changes. Binary response readers and inaccessible realms are not supported.
- On an opted-in document with no video or iframe, recognized HLS candidates change the lower-right diagnostic button to a standalone download control. The user must select a candidate and confirm permission. Every standalone request uses ordinary credential-free, same-origin, no-referrer fetch with redirects rejected. Queries, fragments, cross-origin URLs, encrypted HLS, unsupported audio tracks and incomplete/live streams are rejected. Existing per-video path remains separate. The independent control is not an attribution or downloadability guarantee.
- CI tests use synthetic loopback origin fixtures and mocked GM APIs. These tests cannot establish installed Tampermonkey or real-site compatibility.

## v3.2.0 embedded player setup

- On an enabled top-level page with no visible download control, the gear lists visible iframe origins that still need frame approval or HLS content detection. Setup confirms the exact top-page and player pair. The player runs in its own document.
- On opted-in documents the response observer recognizes HLS text already consumed by the player, including a browser-readable CDN response or a URL with query parameters. The choices omit query strings. A user selects the candidate for the current Blob video. Downloads still use the browser's normal Fetch and CORS checks.
- A standalone same-origin HLS control can appear on a document without a video even when the document contains unrelated frames. Its credential-free, unsigned, same-origin download checks still apply.

## v3.3.0 automatic detection

- Ordinary embedded players start automatically. A site opt-out removes controls and restores the native response APIs in its frames. Opaque sandboxed frames remain excluded.
- Playback reveals a download button. Source or quality choices appear when several options exist. The Chromium regression exercises an embedded CORS playlist and a standalone playlist through to browser download submission using generated local fixture data.

## v3.3.1 PNG-wrapped transport streams

- Accept a bounded PNG prefix followed by complete, clear MPEG-TS packets. Walk the PNG chunk lengths through IEND before validating the TS bytes.
- If a segment contains only the PNG, the complete download stops and offers 「下載可讀片段」 on the video button. The resulting TS retains the available packets in playlist order and marks the number of missing segments in the filename. The JSON sidecar records their one-based indices. Invalid, scrambled or protected media still stops the download.

## v3.3.2 one-click video download

- Show the duration beside one download button per visible video. Prefer the master playlist when several renditions are detected for a single Blob player. Use the advertised bitrate and duration to find a compatible rendition within the buffered download budget.
- The download skips confirmed PNG-only gaps in the same job. Partial output is labeled in the TS filename, and a JSON sidecar with gap indices is available through the existing JSON option. Malformed, scrambled and protected payloads still fail.

## v3.3.3 repair from alternate renditions

- Retry the original rendition once with a fresh fetch when a segment contains only PNG. If it is still unavailable, only sibling clear AVC/AAC MPEG-TS VOD renditions from the same master qualify. Repair requires matching segment boundaries, program PIDs and audio/video timestamps near the original neighbors, and an IDR at the replacement boundary.
- Preserve the original media bytes and DTS/PTS, adjust MPEG-TS continuity counters at segment joins, and keep the result in TS when multiple renditions contribute. The JSON sidecar can list repaired and unrecoverable segment indices.

## v3.4.0 quality menu on click

- A normal click on the player control lists the qualities in the detected master playlist, with an upper size estimate, and one choice starts the download. A single quality starts immediately, as does a player too small for the panel. Alt-click keeps the source list and disk mode. The control for pages without a video element still selects automatically.
- The menu retries transient playlist errors and offers a retry row. The chosen download reuses the master response that the menu read, then applies the same protection and variant checks.

## v3.4.1 larger website downloads

- Raise the buffered website HLS limit from 512 MiB to 2 GiB so long 1080p videos can finish. Results above 512 MiB are saved as the original TS, because an MP4 remux would hold a second copy in memory. Direct files, Blob files and the local AES import keep the 512 MiB limit.

## v3.5.0 MP4 by default

- Remux website HLS above 512 MiB, and downloads with unrecovered gaps, to MP4 without re-encoding. Large outputs move each finished fragment into a browser-managed Blob. Gaps keep their position on the timeline and the filename still counts them.
- Results that combine several renditions stay in TS because one MP4 initialization segment cannot describe them. A failed remux also falls back to the original TS.
