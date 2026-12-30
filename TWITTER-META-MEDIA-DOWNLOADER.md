# Twitter and Meta Media Downloader (temporary)

Temporary combined preview of:

- Twitter Media Downloader 1.2.18 (`scripts/twitter-media-downloader.user.js`)
- Meta Media Downloader 8.6.1 (`scripts/meta-media-downloader.user.js`)

The display name **Twitter and Meta Media Downloader (temporary)** is temporary. The user has not chosen a final name. This preview does not replace or delete the two published scripts.

Installable preview file: `scripts/twitter-meta-media-downloader.user.js`. Rebuild with `node tools/build-twitter-meta-media-downloader.cjs`. There is no published update or download URL in this pass.

## What it does

On x.com and twitter.com it keeps Twitter Media Downloader 1.2.18:

- Timeline GIF, current download, and download all stay their own three-button group.
- The three buttons keep their own size and gap. They are not aligned to Share.
- The GIF icon uses the same brightness as the other two.
- Reused GIF posts still get the buttons.
- Buttons stay on the action row, not on the video.

On Instagram, Threads, and threads.net it keeps Meta Media Downloader 8.6.1, including Instagram's two buttons: download current, and download all.

Each site still uses its original settings keys, menus, and download rules. The combined file starts at `document-start` so Meta can keep its passive response capture. Twitter then waits until the document is ready.

## Try this preview

1. Leave the published Twitter and Meta scripts installed if you still need them, but disable them while trying this combined file so two copies do not draw duplicate buttons.
2. In Tampermonkey, create a new script and paste `scripts/twitter-meta-media-downloader.user.js` from this branch.
3. Open an X/Twitter post with media and confirm GIF / current / all.
4. Open an Instagram post and confirm the two download buttons.

Do not treat this preview as a published install channel.

## Development

```sh
node --check scripts/twitter-meta-media-downloader.user.js
node tools/build-twitter-meta-media-downloader.cjs --check
node tests/twitter-meta-media-downloader.test.cjs
node tests/twitter-media-downloader.test.cjs
node tests/twitter-media-downloader-buttons.test.cjs
node tests/meta-media-downloader.test.cjs
```
