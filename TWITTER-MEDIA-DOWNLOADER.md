# Twitter Media Downloader 1.2.18

Standalone Tampermonkey userscript for x.com and twitter.com. No dependency on Meta Media Downloader.

- Timeline: GIF, current, and all download buttons per tweet, fixed on the action row as their own group. The three buttons share one size and one gap. They are not sized, spaced, or aligned to Share. Current download saves the most visible photo or video. All download saves every attachment on that post. GIF stays available for the current video when applicable. Known ordinary videos and photos hide GIF. The GIF icon uses the same brightness as the other two icons.
- The timeline control is not placed on the video. X replaces the player subtree, which made a top-right overlay vanish and return.
- Photo/video viewer: current, optional GIF, and all controls when the active media and a safe host can be identified.
- Original photos use the X image CDN's name=orig parameter. Video/GIF uses the highest available progressive MP4 bitrate; animated GIFs are saved as the available MP4 without re-encoding.
- Resolves exact tweet ID via X's own public syndication endpoint only on a user click. No third-party downloader, cookies, auth headers, fetch/XHR hooks, auto scrolling or account-wide bulk downloads. Protected/withheld/deleted posts and HLS-only media may not resolve. Direct verified CDN URLs from visible media are a fallback; partial all-downloads are reported explicitly.
- Filename: YYYYMMDD_X_username_tweetID_ordinal.ext; Taiwan date. Unknown ordinal gets a stable media hash, unknown date is labelled unknown-date.
- Optional embedded XMP, JPEG/PNG/MP4 only, using the existing Meta downloader's non-reencoding writer. Existing XMP, unsupported types, files larger than 64 MiB and failed metadata reads retain direct original download. No content is uploaded anywhere.
- Incremental DOM discovery, native CSS anchor, no modification to the site's positioning or layout styles; if no safe host exists the thumbnail control is omitted. No backdrop blur.
- Settings and bounded stage/status diagnostics through the Tampermonkey menu.
- Synthetic regression tests cover media selection, direct MP4 downloads, metadata fallback and legacy preference handling. Real X browser layout, endpoint availability and actual media download have not been verified.

## 1.2.18: three-button group independent of Share

The timeline control is GIF, current download, and download all, arranged as those three buttons only. They keep their own size and gap, sit as a separate group after the native action controls, and are not matched to the Share button. The GIF icon uses the same brightness as the current and all icons. Buttons stay on the action row, not on the video. Reused GIF identity is unchanged. GIF conversion is unchanged. Viewer controls are unchanged. No new permissions.

## 1.2.17: reused GIF identity and Share spacing

Reused GIF posts keep GIF, current download, and download all. The card is identified by this post's own timestamp and Views permalink. A foreign `/status/` link on the GIF source label no longer drops the card. On the current X action row, GIF, current, and all stay the same size as Share, sit immediately after Share, and keep a small equal gap. The stretched space-between gaps from Reply, Repost, and Like are not copied. GIF conversion is unchanged. Viewer controls are unchanged. No new permissions.

## 1.2.16: gray GIF icon matching Share

The timeline GIF control is now a gray icon button instead of a text label. GIF, current download, and download all match the Share button size. The gap between Share and GIF equals the gaps between the three download buttons. Buttons stay on the action row beside Share, not on the video. GIF conversion is unchanged. Viewer controls keep the same order. No new permissions.

## 1.2.15: keep action-row buttons on GIF, quote, and reply posts

Some posts hid both action-row buttons. Reused GIFs keep the original post's `/video/` permalink, so the media was treated as foreign. GIF thumbnails without a player were not recognised as video. Quote tweets whose only media sits in the quoted post, including a nested quoted article, had no owned media. Reply rows labelled `Replies` were not recognised as the action bar. Those posts now keep current and all download buttons beside Share. GIF conversion is unchanged. Viewer controls are unchanged. No new permissions.

## 1.2.14: current and all action-row buttons

The timeline action row now matches the Instagram pair: download current saves the most visible photo or video, and download all saves every attachment on that post. Both buttons stay on the action row beside Share, reuse the same mounted control across re-renders, and are not placed on the video. Existing current-versus-all download matching is unchanged. Viewer controls are unchanged. No new permissions.

## 1.2.13: restore syndication video lookup

The action-row button stayed visible, but status-page video download failed. X's public `tweet-result` endpoint now returns 403 unless the request includes the embed signature parameters and `Origin: https://platform.twitter.com`. Timeline videos usually expose only a blob URL, so the direct DOM fallback could not supply an MP4. Lookup now sends those public embed parameters. The highest progressive MP4 is unchanged. No cookies, login headers, or new hosts. Viewer overlays are unchanged.

## 1.2.12: keep the action-row download button mounted

The 1.2.11 action-row button flashed on status pages. X can remove only the injected control, and the MutationObserver ignored that removal because the node belonged to the script. A later scan then created a new button. Temporary action-row hydration could also drop the reply button, which made the script delete the control. The timeline button now stays mounted: the same node is reattached beside Share, and a brief action-row gap does not remove it. Viewer overlays are unchanged. No new permissions.

## 1.2.11: action-row timeline download button

The 1.2.10 timeline control sat on the top-right of the video. X re-renders replace the player subtree, so that overlay kept disappearing and returning. Timeline tweets now keep a single download control on the action row beside Share. Player replacements leave that control in place. If X replaces the action row, the same control is restored immediately. Viewer overlays are unchanged. No new permissions.

## 1.2.10: single timeline download button

X re-renders replace the video player or action row and remove the injected control. The script then rebound both the top-right media overlay and the action-row button beside Share, so one control vanished and two returned. Timeline tweets now keep a single download control: the media overlay when a positioned host exists, otherwise the action-row fallback. After a player or action-row replacement, the same control is restored. Viewer controls are unchanged. No new permissions.

## Development

```sh
node --check scripts/twitter-media-downloader.user.js
node tests/twitter-media-downloader.test.cjs
```

## References

- https://github.com/AlttiRi/twitter-click-and-save — media-local control and naming design.
- https://github.com/vercel/react-tweet/blob/main/packages/react-tweet/src/api/fetch-tweet.ts — first-party public syndication route/token convention and data types.
- https://github.com/vercel/react-tweet/blob/main/packages/react-tweet/src/api/types/media.ts — MP4 variants and media types.
- https://www.tampermonkey.net/documentation.php — GM download and request APIs.

Original implementation; XMP writer reused from this repository's Meta Media Downloader. Third-party projects are references, not bundled dependencies.

## Historical GIF mode (1.1.0–1.1.1; removed in 1.1.2)

Tampermonkey menu cycles GIF (default), MP4 + GIF, MP4. Only exact records classified as `animated_gif` are converted. Normal videos remain MP4. Local GIF89a encoder uses a 256-color RGB332 palette; up to 480px on the longest side, 12 fps, 160 frames, 30 seconds, 24 MiB input, 32 MiB output, one conversion at a time. Longer, busy or failed conversions fall back to MP4. GIF is a lossy conversion of the available MP4 and does not have embedded XMP in this release. No external dependencies or extra permissions. Live browser video decoding and downloads still require acceptance testing.

References: https://giflib.sourceforge.net/gifstandard/GIF89a.html and https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/seeked_event

## 1.1.1: stable update migration

Update URLs and version identifiers only; download logic unchanged. Stable channel: https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/twitter-media-downloader.user.js. Old branches and commits retained. Live browser acceptance remains separate.

## 1.1.2: source MP4 only

Removed GIF conversion, canvas frame sampling, the local encoder, and the format menu. Old `gifMode` settings are ignored; other preferences are preserved. X animated GIFs use the existing highest available progressive MP4 path, with optional non-reencoding XMP. Original GIF image files are unchanged. No change to permissions or stable update URLs. Actual browser acceptance remains separate.

## 1.2.0: explicit GIF button

Normal and all-media download always use source MP4 for animated media. A separate GIF button beside current download invokes the previous bounded local GIF encoder only on click. Positive GIF CDN hints or an unclassified video show the button; exact animated media or a verified direct GIF CDN URL is required to convert. Known ordinary videos and photos hide the button. The original encoder limits remain (12 fps target, 480px, 160 frames, 30s, 24 MiB input, 32 MiB output); conversion is lossy and GIF has no XMP. Click the button again during conversion to cancel; failures do not silently download MP4. No extra background requests, permissions, or dependencies. Browser UI and actual GIF encoding require live acceptance.

## 1.2.1: GIF button order

GIF appears to the left of the regular download control in thumbnail and viewer. Download behavior and conversion limits remain unchanged.

## 1.2.2: adaptive GIF palettes

Replaces RGB332 with weighted median-cut adaptive local color tables, preserving exact RGB colors for frames with at most 256 colors. Each frame has its own palette; minor temporal color changes remain possible. Maximum side increases to 720px, with the existing 22 million sampled pixel budget, 12 fps target, 160-frame cap and input/output limits unchanged. MP4 path and button order are unchanged. Synthetic palette-error and GIF structure tests cover the new encoder; live browser playback remains separate.

## 1.2.3: source cadence and GIF compression

Reads the bounded video-track MP4 mdhd/stts timing table to estimate source cadence; matching constant-rate streams use their sample count, with midpoint seeks. Variable-rate streams use average cadence, and unsupported or fragmented MP4s fall back to 12 fps. Maximum target 30 fps, 240 frames, 720px and 22 million sampled pixels; 24/32 MiB input/output limits remain. Long or high-resolution animations may trade resolution or frame rate for the budget. GIF centisecond timing and browser seeking cannot guarantee exact presentation timestamps. Standard variable-width 9–12 bit LZW retains the same quantized pixel indices and improves compression for structured images; size is content-dependent. Adaptive palette, MP4 download, UI order, cancellation and permissions unchanged.

## 1.2.4: presentation-timeline GIF delays

For bounded, non-fragmented MP4 video tracks, expands stts decode times, applies unsigned/signed ctts composition offsets, sorts by presentation time and supports a single normal-speed nonempty elst edit (v0/v1). GIF frame delays follow actual presentation intervals when browser duration agrees and the 30 fps average, 240 frame and minimum 2-centisecond constraints are satisfied. Each frame is sampled at its display interval midpoint; cumulative rounding preserves total duration to GIF's centisecond precision. Complex edits, fragmented streams, malformed timing tables and over-budget cadence fall back to the existing bounded uniform sampling. This is timing-aware seeking, not guaranteed frame-exact decoding on every browser. Palette, LZW, download buttons and limits unchanged. No dependencies or permissions added.

## 1.2.5: quality-first GIF conversion

Preserves source video display dimensions rather than resizing to 720px. Rejects instead of silently downscaling when a source exceeds 4096px on either side, 4,194,304 pixels per frame or 160 million total sampled pixels. Input/output caps are 64/96 MiB and conversion timeout is 180 seconds; a single conversion remains active at a time. The 30 fps average/240 frame/30 second timing limits remain. Palette refinement uses the existing weighted median-cut seed, a bounded 6-bit histogram (up to 32,768 occupied bins, otherwise the 5-bit histogram) and one weighted Lloyd iteration. Exact colors remain unchanged when <=256 unique colors. GIF is still limited to 256 colors per frame, browser-decoded SDR RGB and GIF timing; use the original MP4 for source fidelity or when resource limits are reached. No new dependencies, permissions, automatic conversion or UI changes. High-quality GIFs can be larger and slower to encode.

## 1.2.6: exact color mapping and temporal stability

Uses nearest-palette matching for each distinct 24-bit RGB color when the frame has at most 32,768 distinct colors; denser scenes retain the existing bounded histogram mapping. The exact <=256-color path is unchanged. A previous-frame palette is considered only when a bounded scene-similarity preflight passes. Reuse requires at least 25% near-static pixels, at least 5% reduction in temporal residual error (weighted RGB error change on pixels whose source channels change by at most four levels), and no increase in current-frame weighted RGB squared error. Retains at most one previous raw frame and index buffer. Dithering is not enabled: it may improve perceived gradients but can raise pixel error and flicker. No change to resolution, timing, resource caps, LZW, UI or source MP4 download. Additional color mapping can increase conversion CPU time; actual browser timing and perceptual improvement depend on the clip.

## 1.2.7: isolated GIF encoding worker

Moves adaptive palette analysis, temporal matching and LZW frame encoding into a dedicated local Blob Web Worker, created only for an explicit GIF download. Video seeking and canvas pixel extraction remain on the main thread. Each RGBA frame is transferred rather than cloned; one frame is processed at a time, with previous color state retained in the worker. Output uses the exact same encoder functions as 1.2.6. Cancellation, timeout, error and completion terminate the worker and revoke its object URL. Unsupported or CSP-blocked workers fall back to main-thread encoding if the first frame fails; later failures are reported rather than silently losing temporal state. No new grants, network endpoints or runtime dependencies. Real Node worker-thread parity tests complement mocked lifecycle checks; browser-specific worker availability and responsiveness require live acceptance.

## 1.2.8: worker startup handshake

The GIF worker now posts a readiness handshake before any frame is transferred. Only a missing handshake (5 s, bounded by the 180 s conversion deadline) falls back to main-thread encoding, so an unsupported, CSP-blocked or silent worker no longer consumes the whole conversion budget. After the handshake, encoder errors are reported as `gif-encode`, `gif-frame-size` or `gif-empty`, and worker crashes as `gif-worker`; neither falls back, so a real encoding fault is not hidden behind a main-thread retry and temporal palette state is never lost silently. Output bytes, resolution, colour mapping, timing and resource caps are unchanged from 1.2.7. A local Chromium harness with a synthetic clip produced identical GIF bytes on the worker, main-thread, silent-worker and CSP-blocked paths; live x.com acceptance under Tampermonkey is still required.

## 1.2.9: exact-pixel delta frames

After the first frame, each GIF frame is cropped to the pixels whose quantized RGB differs from what is already displayed. Unchanged pixels inside that rectangle use a transparent index (disposal 1, do not dispose) when the frame leaves a palette slot free; otherwise they keep their identical-colour index. A frame with no change keeps its delay as one transparent pixel. Quantization, palettes, resolution, timing and resource caps are unchanged, so every composited frame is pixel-identical to 1.2.8. This was verified by a full decode-and-composite test, Chromium's ImageDecoder and ffmpeg frame hashes. Only the encoded bytes change. Savings depend on content: about 41% on a flat-colour animation, about 5–6% on a synthetic video and about 0.1% on a real X camera GIF, where source noise and a full 256-colour palette change nearly every pixel. The change adds a per-frame comparison pass. Lossy size reductions (shared palette, noise threshold, lower frame rate) are intentionally not used.
