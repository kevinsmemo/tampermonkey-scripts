# Twitter Media Downloader 1.0.0

Standalone Tampermonkey userscript for x.com and twitter.com. No dependency on Meta Media Downloader.

- Thumbnail: one download button at the upper right, only if a safe native positioned media wrapper exists.
- Tweet action row: download all media belonging to the exact tweet.
- Photo/video viewer: current and all controls when the active media and a safe host can be identified.
- Original photos use the X image CDN's name=orig parameter. Video/GIF uses the highest available progressive MP4 bitrate; GIF is saved as MP4.
- Resolves exact tweet ID via X's own public syndication endpoint only on a user click. No third-party downloader, cookies, auth headers, fetch/XHR hooks, auto scrolling or account-wide bulk downloads. Protected/withheld/deleted posts and HLS-only media may not resolve. Direct verified CDN URLs from visible media are a fallback; partial all-downloads are reported explicitly.
- Filename: YYYYMMDD_X_username_tweetID_ordinal.ext; Taiwan date. Unknown ordinal gets a stable media hash, unknown date is labelled unknown-date.
- Optional embedded XMP, JPEG/PNG/MP4 only, using the existing Meta downloader's non-reencoding writer. Existing XMP, unsupported types, files larger than 64 MiB and failed metadata reads retain direct original download. No content is uploaded anywhere.
- Incremental DOM discovery, native CSS anchor, no modification to the site's positioning or layout styles; if no safe host exists the thumbnail control is omitted. No backdrop blur.
- Settings and bounded stage/status diagnostics through the Tampermonkey menu.
- Synthetic tests: 26 regression checks passed. Real X browser layout, endpoint availability and actual media download have not been verified.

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
