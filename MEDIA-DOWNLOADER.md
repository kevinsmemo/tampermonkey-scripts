# Media Downloader 1.0.2

Combined userscript for:

- Twitter Media Downloader 1.2.18 (`scripts/twitter-media-downloader.user.js`)
- Meta Media Downloader 8.6.1 (`scripts/meta-media-downloader.user.js`)

The display name is **Media Downloader**. The two published scripts stay available at their original paths and URLs.

Installable file: `scripts/media-downloader.user.js`. Rebuild with `node tools/build-media-downloader.cjs`.

## What it does

On x.com and twitter.com it keeps Twitter Media Downloader 1.2.18:

- Timeline GIF, current download, and download all stay their own three-button group.
- The three buttons keep their own size and gap. They are not aligned to Share.
- The GIF icon uses the same brightness as the other two.
- Reused GIF posts still get the buttons.
- Buttons stay on the action row, not on the video.

On Instagram, Threads, and threads.net it keeps Meta Media Downloader 8.6.1 download rules, including the two buttons: download current, and download all.

Home-feed placement in this combined script:

- Instagram home feed (`/`) and Threads home feed (`/`) put those two buttons at the bottom-right of each post, below the media.
- Threads home-feed buttons align with the post action icons and use the same 20px icon size.
- Opened Threads video posts keep the media download button even when a page overlay sits above the post card.
- Opened posts, Instagram Stories, profile, explore, reels, saved, and other non-home views keep the current Meta Media Downloader 8.6.1 placement.

Each site still uses its original settings keys, menus, and download rules. The combined file starts at `document-start` so Meta can keep its passive response capture. Twitter then waits until the document is ready.

## Installation

Disable Twitter Media Downloader and Meta Media Downloader while using Media Downloader, so two copies do not draw duplicate buttons. Keep the older scripts installed if you still need them separately.

## Development

```sh
node --check scripts/media-downloader.user.js
node tools/build-media-downloader.cjs --check
node tests/media-downloader.test.cjs
node tests/media-downloader-buttons.test.cjs
node tests/twitter-media-downloader.test.cjs
node tests/twitter-media-downloader-buttons.test.cjs
node tests/meta-media-downloader.test.cjs
```
