// ==UserScript==
// @name         Meta Media Downloader
// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts
// @version      7.0.5
// @description  Download photos and videos from Threads and Instagram with isolated site adapters.
// @author       StevenJon0826 (original); kevinsmemo (maintenance)
// @homepageURL  https://github.com/kevinsmemo/tampermonkey-scripts
// @match        https://www.threads.com/*
// @match        https://threads.com/*
// @match        https://www.threads.net/*
// @match        https://threads.net/*
// @match        https://www.instagram.com/*
// @match        https://instagram.com/*
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      fbcdn.net
// @connect      cdninstagram.com
// @noframes
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/meta-media-downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/meta-media-downloader.user.js
// @license      MIT
// ==/UserScript==

/*
 * Based on Threads.net Media Downloader v5, original script 508541
 * https://greasyfork.org/en/scripts/508541-threads-net-media-downloader-v5
 *
 * Original author (script metadata): StevenJon0826
 * Greasy Fork publisher: d1 shakeyou
 * Maintained adaptation: Copyright (c) 2026 kevinsmemo
 *
 * Released under the MIT License.
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to
 * deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
 * sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

(() => {
  'use strict';

  const CONFIG = Object.freeze({
    autoLikeAfterDownload: false,
    autoRevealSpoilers: false,
    scanDelayMs: 170,
  });
  const BTN = 'tm-threads-v5-download';
  const POST_LINK = 'a[href*="/post/"]';
  const MEDIA_SELECTOR = 'picture img, a[href*="/media"] img, video';
  const ALLOWED_HOSTS = ['fbcdn.net', 'cdninstagram.com', 'threads.com', 'threads.net'];
  const installed = new WeakMap();
  const MORE_GAP = 8;
  const VIEWER='tm-threads-media-viewer',THUMB='tm-threads-media-thumb';
  const thumbnailEntries=new Map();
  const THUMB_ANCHOR='tm-threads-thumbnail-anchor';
  let scrollDiscovery=null;
  const watchedThreadAnchors=new Set(),pendingThreadAnchors=new Set();
  const threadCardCache=new WeakMap(),threadEntriesByCard=new WeakMap();
  let threadObserver=null,fullThreadDiscovery=true;
  let viewerEntry=null, viewerOrigin=null, viewerTimer=null;
  let viewerResizeObserver=null, observedViewerMedia=null;
