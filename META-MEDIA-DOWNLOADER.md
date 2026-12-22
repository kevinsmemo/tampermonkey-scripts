# Meta Media Downloader 8.7.0

Single userscript for Threads, Instagram and Facebook videos. Built on the previously verified Threads 5.2.0 source (Git blob 99853fec54cef076c3a182958c848d5afc17d2f0). The original file and its branch are unchanged. The site dispatcher activates just one platform module.

## Installation
Install scripts/meta-media-downloader.user.js. Disable the older Threads downloader, IG Helper and Instagram Download Button before testing to avoid duplicate controls. Keep them installed for rollback. Auto-update remains disabled.

## 8.7.0: Facebook videos and Reels
- New Facebook adapter for `www.facebook.com` and `facebook.com`. Each visible player whose exact numeric video ID is known gets one download button. The ID comes from `data-video-id`, from the route when the page has a single player, or from the only video link around the player. Otherwise no button is shown.
- Reads embedded page JSON and passively captured same-origin responses. No requests go to facebook.com. Media is read anonymously from fbcdn.net, with no new `@connect` host.
- Saves the highest DASH video and best audio merged into one MP4 without re-encoding. The direct HD or SD MP4 is the fallback, and the notice says when it was used.
- Live check (signed out, 2026-12-22): a public group Reel gave 1920×1080 AV1 + AAC, 2,692,810 bytes. ffmpeg decoded it, and packets and timestamps matched both sources. The adapter's button placement, click and resolution were checked by injecting it into the page; the save itself was mocked. AV1 in MP4 may not play in older players; the direct fallback is H.264 at a lower resolution.
- Pending: Tampermonkey save, signed-in feed, and swiping between Reels. Facebook stories, photos and albums are not covered.
- Regression checks: 198 passing.

## 8.6.1: Threads `/media` viewer & video thumbnail resolution
- Match Threads SSR `<script>` and passively captured Relay/GraphQL payloads by exact 19-digit numeric `pk`/`id` decoded from the post shortcode (via `metaMediaIdFromCode` + `parseMetaJSON`), fixing `/post/<code>/media` and feed fragments that omit `code` on the inner media node. Raise post-matched `<script>` scan bounds to 20 MB / depth 80 / 250k nodes so large Comet `ScheduledServerJS` bundles do not truncate early.
- Support DASH-only (`video_dash_manifest` / `dash_manifest`), Comet `progressive_urls` / `playable_url*`, `edge_sidecar_to_children`, and `image_versions2.additional_candidates` (`first_frame`) posters on Threads.
- Inherit `<video>` poster paths from sibling/overlapping cover `<img>` nodes inside the same single-slide wrapper (`inferThreadVideoPoster` & `chooseThreadMedia`), match poster filenames across CDN size directories, select the sole video unambiguously in complete multi-item carousels (1 video + N photos), and use exact mounted slide ordinals only when all `total` slides are mounted.
- Broaden passive same-origin `/api/`, `/graphql`, `/ajax/` response inspection to non-binary Comet streaming responses regardless of `text/html` / `text/javascript` `Content-Type`, and record non-sensitive `threads-resolve` stage counts in local diagnostics on resolution failure.
- Regression checks: 187 passing.

## 8.6.0: passive response capture, Threads viewer & thumbnail video fix
- Run at `document-start` with `unsafeWindow` to passively observe same-origin JSON responses already loaded by Instagram and Threads (`fetch` via `response.clone()`, and `XMLHttpRequest` via passive `load` listeners). Zero extra requests, no new `@connect` hosts, no cookies/headers/bodies read or modified. UI bootstrap still waits for `DOMContentLoaded`.
- Instagram carousel "download all" prefers complete passively captured records (`carousel_media` / `edge_sidecar_to_children`) before falling back to carousel auto-advance, avoiding unnecessary slide jumping.
- Instagram Stories consult the passive story cache (keyed by exact numeric ID, plus single-item owner reel fallback) and add a fallback regex in `parseStoryJSON` for engines without `JSON.parse` `ctx.source`, fixing SPA-navigated stories (including 19-digit IDs and photo-with-music stories).
- Threads connects to the same passive response capture (`video_versions`, `carousel_media`, `image_versions2`, `linked_inline_media`) so SPA-loaded feed video thumbnails resolve without relying solely on SSR `<script>` tags.
- Threads split-panel media viewer now allows the inline Reply editor on `/media` routes or when the media itself dominates the viewport (height >= 45% of viewport and width >= 200 px), while continuing to reject compose dialogs with small attachment previews.
- Regression checks: 179 passing. Live browser verification pending on Instagram carousel download-all, SPA story download, Threads split-panel viewer controls, and Threads thumbnail video downloads.

## 8.5.3: Instagram Stories
- Restore the active media's upper-right inset with room for native controls. Retain exact ID parsing and retry behavior from 8.5.2.
- Confirm changed positions after 120 ms before showing controls. Ignore up to 2 CSS pixels of jitter, with at most six timed retries per layout event.
- Pending live checks: resize, advance, pause and switch between photo and video Stories. Confirm alignment with the media, away from the window Close button.

## 8.5.2: Instagram Stories
- Pin controls to the viewport below Close. Media geometry only determines visibility.
- Preserve exact numeric story IDs where JSON source is available. Retry unresolved ID-based stories once after 650 ms on the same route. No API requests. If still unavailable, open the exact story URL directly and pause it.
- Live verification of this build pending.

## 8.5.1: isolate the Instagram Reel toolbar
- On Reel routes, select the largest visible player crossing the viewport midpoint, including paused video. Suppress background grid, media and fallback controls. Recompute on layout and navigation. No new requests or grants.
- Manual checks pending: open from a populated grid, pause, advance, go back and verify grid controls return.

## 8.5.0: save a photo-with-music story as an image
- Instagram stores a photo story with music as a video (`media_type: 2`) and has no field marking it as a photo. Its image version is at most 640×1136.
- Detection: the DASH video runs at 1 fps (`frameRate="16384/16384"`, about 25 kbps at 1080p). Real stories run at 24–60 fps. The frame rate decides when present; without it, a bitrate under 150 kbps counts only together with a music sticker.
- A detected story gets a third button, 「存成圖片」. It reads the highest DASH video track anonymously from the CDN (the progressive MP4 is the fallback), decodes one frame at 0.5 s with the browser's own decoder, and saves it as a lossless PNG (1080×1920). Metadata, when enabled, is written into the PNG. The existing download button still saves the MP4 with music.
- Live check (2026-12-18): the frame captured in Chrome was 1080×1920, 2.6 MB PNG, and its luma statistics matched an ffmpeg extract of the same frame. The toolbar button itself still needs a check in Tampermonkey.

## 8.4.0: highest-quality story video (DASH merge)
- For a story resolved from the embedded reel, pick the highest DASH video representation (by height, then bandwidth) and the best audio from `video_dash_manifest`. Both must be direct CDN MP4 files.
- On download, read both anonymously from the CDN (the files the native player loads; 64 MiB cap, 25 s timeout; 401/403/429 stops the job) and merge them locally into one two-track MP4 without re-encoding: fragments are copied byte-for-byte; only track IDs, fragment sequence numbers, durations and the audio edit-list timescale are rewritten; `sidx` is dropped. Any read or merge failure falls back to the progressive MP4.
- The merger refuses layouts it cannot prove safe: absolute base data offsets, more than one track per file, non-fragmented input, and composition offsets without an edit list (B-frame H.264 would otherwise shift A/V sync).
- Live check (signed-in, 2026-12-18): 1080×1920 VP9 + HE-AAC story merged to 592,879 bytes; ffmpeg packet MD5s and timestamps identical to both sources; Chrome decoded audio and video. Output is VP9 in MP4: plays in Chrome, VLC and current browsers; some players (for example older Apple Photos/QuickTime) may not play VP9.

## 8.3.0: story video from the embedded reel
- Photo+music stories are played as `blob:` video. When the visible target has no direct URL, use the owner's reel already embedded in the page JSON (`{user.username, items}`) and its progressive MP4 (720p, with audio). Only an exact single match is used: one item, or the item whose pk equals the story id in the URL; several items without an id stay unresolved. Highlights never use the owner reel.
- Live check (signed-in, 2026-12-18): the story page embedded one item with original 1080×1920, cover up to 640×1136, three progressive MP4 versions tagged 720 and DASH up to 1080p with a separate audio track. DASH merging is not implemented.
- Still passive: no requests; reached from the feed (SPA) the reel may not be embedded and the story stays unresolved.

## 8.2.0: story download follows the toolbar target
- Story "download" now resolves the same centred media the button is anchored to. Before, it required exactly one large section and one image on the page, so desktop side previews of other stories made even photo stories fail.
- Photo stories and direct-MP4 video stories download from the visible element. `blob:` video stories remain unresolved in passive mode (no poster substitution, no API fallback).
- Synthetic checks pass; live signed-in story acceptance is pending.

## 8.1.0: carousel auto-advance for "download all"
- Instagram mounts only about three carousel slides at a time. When the page has no complete embedded record, "download all" now rewinds to the first slide, steps through the post's own Next control, records each visible slide, and returns to the slide the user was viewing.
- Completeness is proved only by reaching the end (Next disappears). Embedded variants are preferred per slide when they match; slides with no downloadable URL (for example a `blob:` video without an exposed MP4) are reported by slide number.
- Still passive: the script issues no requests. The clicks only trigger Instagram's own lazy loading. Toolbar rescans pause during collection. "Download current" never moves the carousel.
- Synthetic merge checks pass; live Instagram acceptance (signed-in, zh-TW labels, mixed video carousels) is pending.

## 8.0.0: safety-focused simplification
- Removes global Alt+I/Alt+K shortcuts, opening original media via new tabs, and entire-account story/highlight group downloads. Current story/highlight, single media, and per-post carousel downloads remain.
- A trusted user click is required; one download job per document, at most 20 files per post, sequentially. Any save error stops that job; known HTTP 401/403/429 blocks new jobs in that document until reload. These limits are local safeguards, not Meta detection thresholds.
- XMP is off by default, including legacy settings; manually opt in via the existing menu. Other preferences remain. Optional anonymous CDN reads save the same bytes locally, with no automatic network retry on read/save failure. Files over 64 MiB require disabling XMP and a new deliberate download. Unsupported XMP formats use the direct path.
- No new permissions or remote dependencies. No authenticated API requests. Auto-update stays disabled; browser acceptance is pending.

## Instagram features (current)
- Download all identifiable attachments of one post, including mixed carousels and Reels; select the highest-resolution exposed variant.
- Upper-right media overlay: download arrow saves the current visible attachment; cloud download saves the entire post. The overlay uses IG Helper-style dimensions (26px controls, 18px glyphs) and translucent dark background.
- Current story and highlight, and profile image, when a uniquely identifiable source is exposed. Not bulk story archiving.
- Stories, highlights and profile images have only the current-media button. Global shortcuts are removed.
- Sequential file saving with per-post filename; stop on first save failure.
- Direct post/reel route, and feed articles with unambiguous identity. Unidentified items on the continuous Reels feed are deliberately skipped.
- No implementation of all IG Helper extras (video controls, settings, tagging, locale packages, caching, audio/video stream remux, etc.). Direct MP4 only.

## Security
Since 7.1.0 the script enforces passive safety mode: no authenticated API or permalink/HTML requests. It reads already-loaded DOM and embedded JSON, and downloads only from HTTPS fbcdn.net / cdninstagram.com hosts. Grants: GM_download, anonymous CDN-only GM_xmlhttpRequest for optional metadata, and private Tampermonkey settings/menu grants. No credential export, third-party downloader, remote libraries, analytics, or auto-like.

## Source and attribution
Threads implementation retains its original MIT attribution. Reviewed user-exported IG Helper 5.4.6 (GPL-3.0-only) and Instagram Download Button 1.17.18 (MIT) for feature coverage and data-format compatibility. The Instagram adapter is independently implemented; neither IG script nor its bundled dependencies is included.

## Verification
6.0.0: 14 synthetic parser/security/core-comparison checks and two-host startup smoke checks passed. 6.1.0: 13 current-slide, media matching, ambiguity, UI dimension and Threads core comparison tests passed. Source is valid JavaScript. These are not live browser end-to-end tests. Check native single/mixed posts, Reels, stories, highlights, avatars, and Threads Copy as image before treating the integration as a full replacement.

## 6.2.0: unified controls
- Threads and Instagram post headers use current-media download and all-media cloud download icons, in that order, before the native More menu where identifiable. Threads no longer translates the native menu. Existing Instagram fallback toolbars are preserved.
- Threads current-media selection snapshots visible, clipped media at click time, prefers an overlapping video over its poster, and matches exact media paths or known variants/posters. Ambiguous slides or unknown video sources are not guessed. All-media parsing and post/reply scoping remain unchanged; optional matching metadata is added to records.
- Copy as image still physically removes the entire custom Threads toolbar before capture. No new grants. Shared icon renderer and both platform startup paths tested with synthetic fixtures; live browser confirmation remains necessary.

## 6.3.0: filenames and embedded provenance
- Shared naming: YYYYMMDD_IG-or-Threads_account_ordinal.ext, Taiwan UTC+8 publication date. Unknown dates use unknown-date, unknown ordinal NA with a short media-path hash. Known source data is not fabricated; posts on the same date may still have the same name.
- Lossless XMP for JPEG APP1, PNG iTXt, MP4 top-level Adobe UUID. The original compressed content is not re-encoded. Exact post data, when available, supplies account, caption, published time, shortcode, post URL and ordinal/total; download time and tool version are recorded separately. Some metadata is unavailable on certain pages. Finder may not display custom XMP fields.
- New GM_xmlhttpRequest permission restricted to fbcdn.net and cdninstagram.com, anonymous read only on a user download action, no third-party calls. 64 MiB limit and 25-second timeout for metadata reads. Existing XMP, unsupported types, oversized media, failed reads and failed Blob saves retain direct original download. Metadata writer does not merge existing XMP or write WebP/GIF/AVIF in this version. GM_download Blob support depends on Tampermonkey version.
- Synthetic binary tests and mock download/fallback checks passed; actual browser and file-viewer interoperability is not yet verified.

## 6.4.0: Threads feed and media viewer
- Feed/post headers expose only download all. The media viewer exposes current and all (left to right), with a compact top-right floating toolbar that avoids the native close button when identified.
- Viewer identity comes from the exact /media route, a unique viewer link, or a recent explicit click on media in a single identified post. Current media is sampled at click time in the actual viewer, with viewport/clipping/hit-test checks. No ordinal is invented if exact file matching fails.
- Copy as image removes feed and viewer controls. Instagram and the 6.3.0 filename/XMP implementations remain intact (version provenance updated). No new permissions.
- Synthetic identity/route and isolation checks passed. The current browser tab showed the ordinary feed, not the opened viewer; live viewer layout and download verification remain outstanding.


## 7.0.0 cumulative optimization release

- 6.7.0: Threads observes timestamps with IntersectionObserver, discovers added subtrees, invalidates cached card associations on native mutations, and indexes entries per card. Native thumbnail-relative CSS is retained. Instagram excludes its own mutations, limits work to near-viewport entries, and anchors regular media controls to local media geometry instead of the browser viewport. Instagram discovery still performs bounded-frequency scans; special viewer/story/fallback positioning remains dynamic.
- 6.8.0: 30-second, 32-record in-memory cache for complete exact post responses, coalesced requests, per-action job locks, item-count progress notifications, and local stage/status diagnostics. Filenames include the original post ID (or a stable source/path hash when unavailable). The XMP writer supplies Blob parts instead of an additional concatenated full-size array; 64 MiB metadata limit and original-file fallback remain. Filenames are now YYYYMMDD_platform_account_postID_ordinal.ext.
- 6.9.0: Tampermonkey menu toggles for metadata, thumbnails, full media, progress, debug, thumbnail hover-only display and larger icons. Settings require refresh and are stored in Tampermonkey's private per-script storage. New GM_getValue, GM_setValue and GM_registerMenuCommand grants; no additional network hosts. Diagnostic records are bounded, local, and contain only timestamps and stage/status codes.
- 7.0.0: five ordered source fragments under src/meta-media-downloader; common runtime/media/metadata helpers and independent site adapters. The generated scripts/meta-media-downloader.user.js remains the sole installable script, without remote dependencies.

### Developer workflow

Edit the source fragments, then regenerate and check:

```sh
node tools/build-meta-media-downloader.cjs
node tools/build-meta-media-downloader.cjs --check
node tests/meta-media-downloader.test.cjs
```

The generated script was verified to equal the concatenated source fragments, with 32 synthetic regression checks passing in the JavaScript test harness. Live browser acceptance, performance measurements and download interoperability still require verification. No main-branch merge. Stable rollback baseline: 6.6.3 commit 846d028c06fc9c486137204624438685508e3d7f.

## 7.0.5: expanded viewer side toolbar
- Threads media viewer and Instagram Reel pages/video dialogs prefer a toolbar 12 px outside the painted media's right edge. Native controls are avoided when identifiable. Left/bottom/top margins are alternatives; the existing inset is the last fallback if the viewport has no free margin.
- Ordinary posts, thumbnails, Stories, media resolution and permissions remain unchanged. Instagram moves the existing expanded toolbar to the document body only while external placement is available, and restores the local host otherwise. No native media resizing or network changes. Browser-native fullscreen (Fullscreen API) is not verified.
- Synthetic regression checks: 73. Live website layout still needs acceptance.

## 7.0.6: scroll-safe media anchors
- Expanded viewer toolbars align exactly with the original painted media top, 12 px to the right when possible. Stack buttons vertically when the right margin is narrow; prefer the left margin before the existing inset fallback. Do not move down to dodge native controls.
- IG regular media and video fallback use unclipped painted bounds; hide when the top/right anchor is clipped rather than pinning controls to the viewport. Prevent redundant fallback for an intentionally hidden normal toolbar. Thumbnail and Story layouts and download resolution are unchanged.
- 78 synthetic regression checks passed. Live site scroll and layout acceptance remain outstanding.

## 7.0.7: Threads thumbnail click isolation
- Register thumbnail actions in a WeakMap and dispatch clicks from window capture, ahead of React root/ancestor handlers. Only registered toolbar targets are intercepted; normal media clicks, scrolling and Tab navigation remain native. Pointer and keyboard defaults are preserved. Raise the local toolbar stacking priority and make SVGs non-interactive so the button receives the click.
- Thumbnail position, expanded viewer, download resolver, Instagram and permissions remain unchanged. 90 synthetic checks passed; actual Threads browser hit-testing and download acceptance remain outstanding.

## 7.0.8: Threads carousel thumbnail hit testing
- Prefer the outermost already-positioned single-slide wrapper; preserve fixed 12 px local inset. A scoped hit-stack fallback handles transparent native media surfaces over a registered toolbar, only when the point is inside the actual visible toolbar and associated media. Explicit native controls and unrelated cards are excluded.
- Download resolver, Instagram, expanded layout and permissions unchanged. 98 synthetic checks passed. Live carousel hit testing and download acceptance remain outstanding.

## 7.0.9: unified thumbnail UI
- Threads thumbnails use the Instagram grid's isolated body-level portal, shared loaded-media and original-corner checks, and direct per-button click handlers. No native thumbnail positioning class, no window capture click routing, no coordinate-based click redirection. Hit testing is limited to layout visibility. Hide during scroll and reveal after a fresh layout; preserve one button per visible thumbnail and original 12 px inset. Expanded viewer retains two buttons and existing exterior top alignment. Instagram behavior and media resolution/permissions unchanged.
- 91 synthetic regression checks passed. Real Threads carousel rendering and download acceptance remain outstanding.

## 7.0.10: unified upper-right media placement
- Both platform expanded media viewers now use the shared right-inset geometry (12 px on normal-sized media), horizontal buttons, and original painted bounds. Remove external-side layout, left-side fallback, vertical stacking, and IG toolbar reparenting. If necessary, move slightly below a native close/menu at the same right edge; hide if the complete toolbar cannot fit or the original corner is clipped. Ordinary IG media shares this helper. Grid thumbnails keep their existing isolated portals and single button. Stories retain their upper-right header clearance and both actions.
- Media selection, downloads, metadata, settings, and permissions unchanged. 94 synthetic regression checks passed; live browser acceptance pending. Development branch only.


## 7.1.0: enforced passive safety mode
- Remove all Instagram internal API calls and both platforms' same-origin HTML fallback requests, including story-group lookups. No opt-out or remote fallback. Only already-loaded page data and identifiable direct CDN assets are used. Unsupported/unloaded media may require manually opening the post or playing the video; do not mistake a cover for a video.
- Restrict direct media URLs to HTTPS fbcdn.net / cdninstagram.com; preserve sequential original-byte downloads, existing controls, local XMP, filenames and private settings. Known CDN 401/403/429 responses during metadata reads stop the current batch rather than retrying the original URL. No new permissions.
- Generated script matches source fragments; 102 synthetic regression checks passed, including forbidden network paths and mocked CDN restriction responses. Live browser download and network acceptance and Meta account-lock causation remain unverified. Development branch only; manual update required.
