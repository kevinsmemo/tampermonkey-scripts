#!/usr/bin/env python3
"""Resolve Instagram media URLs the same way Meta Media Downloader 8.6.1 does.

Only HTTPS fbcdn.net / cdninstagram.com assets are accepted. Videos must be
progressive MP4. Highest-area image_versions2 / display_resources candidates
win; video_versions win over video_url. No login cookies, GraphQL, or
third-party resolvers.
"""
from __future__ import annotations

import html as htmllib
import json
import re
from urllib.parse import urlparse

ALLOWED_HOSTS = ("fbcdn.net", "cdninstagram.com")
MAX_FILES = 20
SHARE_POST = re.compile(
    r"https://(?:(?:www|m)\.)?instagram\.com/"
    r"(?:[A-Za-z0-9._]{1,30}/)?(p|reel|reels|tv)/([A-Za-z0-9_-]{3,64})/?",
    re.I,
)
SHARE_STORY = re.compile(
    r"https://(?:(?:www|m)\.)?instagram\.com/stories/"
    r"(?:(highlights)/([0-9]{5,30})|([A-Za-z0-9._]{1,30})(?:/([0-9]{5,30}))?)/?",
    re.I,
)
OG_URL = re.compile(
    r"""<meta(?=[^>]*\bproperty\s*=\s*["']og:url["'])[^>]*\bcontent\s*=\s*["']([^"']+)["']"""
    r"""|<meta(?=[^>]*\bcontent\s*=\s*["']([^"']+)["'])[^>]*\bproperty\s*=\s*["']og:url["']""",
    re.I,
)
OG_VIDEO = re.compile(
    r"""<meta(?=[^>]*\bproperty\s*=\s*["']og:video(?::(?:secure_)?url)?["'])[^>]*\bcontent\s*=\s*["']([^"']+)["']"""
    r"""|<meta(?=[^>]*\bcontent\s*=\s*["']([^"']+)["'])[^>]*\bproperty\s*=\s*["']og:video(?::(?:secure_)?url)?["']""",
    re.I,
)
EMBED_IMAGE = re.compile(
    r"""<img\b(?=[^>]*\bclass\s*=\s*["'][^"']*EmbeddedMediaImage[^"']*["'])[^>]*>""",
    re.I,
)
PERMALINK = re.compile(r"""data-permalink\s*=\s*["']([^"']+)["']""", re.I)
LOGIN_MARKERS = (
    "/accounts/login",
    "loginForm",
    "checkpoint_required",
)


class ResolveError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def ig_asset(raw, kind):
    if not raw or not isinstance(raw, str):
        return None
    text = htmllib.unescape(raw.strip()).replace("\\/", "/")
    try:
        parsed = urlparse(text)
    except ValueError:
        return None
    if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port:
        return None
    host = (parsed.hostname or "").lower()
    if not any(host == item or host.endswith("." + item) for item in ALLOWED_HOSTS):
        return None
    path = parsed.path or ""
    if re.search(r"\.(?:m3u8|mpd|m4s|ts)$", path, re.I):
        return None
    if kind == "video" and not re.search(r"\.mp4$", path, re.I):
        return None
    if kind == "image" and not re.search(r"\.(?:jpe?g|png|webp)$", path, re.I):
        return None
    return parsed.geturl()


def _first(match):
    if not match:
        return None
    return next((group for group in match.groups() if group), None)


def parse_share(text):
    raw = text or ""
    posts = list(SHARE_POST.finditer(raw))
    stories = list(SHARE_STORY.finditer(raw))
    if len(posts) + len(stories) != 1:
        raise ResolveError("E01", "請分享一則 Instagram 貼文、Reel 或限時動態連結。")
    if posts:
        kind, code = posts[0].group(1).lower(), posts[0].group(2)
        route = "reel" if kind in ("reel", "reels") else "p" if kind == "p" else "tv"
        return {
            "kind": "reel" if route == "reel" else "post",
            "code": code,
            "page": f"https://www.instagram.com/{route}/{code}/",
            "embed": f"https://www.instagram.com/p/{code}/embed/captioned/",
        }
    highlight, highlight_id, owner, story_id = stories[0].groups()
    if highlight:
        page = f"https://www.instagram.com/stories/highlights/{highlight_id}/"
        return {"kind": "highlight", "code": highlight_id, "page": page, "embed": None, "owner": None}
    page = f"https://www.instagram.com/stories/{owner}/"
    if story_id:
        page += f"{story_id}/"
    return {"kind": "story", "code": story_id, "page": page, "embed": None, "owner": owner}


def page_identity_ok(html, identity):
    found = _first(OG_URL.search(html or ""))
    if not found:
        return False
    found = htmllib.unescape(found)
    code = identity["code"]
    return bool(re.search(rf"/(?:p|reel|reels|tv)/{re.escape(code)}(?:/|$|\?)", found))


def looks_like_login(html, final_url=""):
    blob = f"{final_url}\n{html or ''}"
    return any(marker in blob for marker in LOGIN_MARKERS)


def _best_image(item):
    variants = []
    versions = item.get("image_versions2") or {}
    candidates = versions.get("candidates") if isinstance(versions, dict) else None
    resources = item.get("display_resources")
    for entry in list(candidates or []) + list(resources or []):
        if not isinstance(entry, dict):
            continue
        url = ig_asset(entry.get("url") or entry.get("src"), "image")
        if not url:
            continue
        width = Number(entry.get("width") or entry.get("config_width"))
        height = Number(entry.get("height") or entry.get("config_height"))
        variants.append((width * height, url))
    variants.sort(key=lambda pair: pair[0], reverse=True)
    if variants:
        return variants[0][1]
    return ig_asset(item.get("display_url") or item.get("display_uri"), "image")


def Number(value):
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _best_video(item):
    variants = []
    for entry in item.get("video_versions") or []:
        if not isinstance(entry, dict):
            continue
        url = ig_asset(entry.get("url") or entry.get("src"), "video")
        if not url:
            continue
        width = Number(entry.get("width"))
        height = Number(entry.get("height"))
        variants.append((width * height, url))
    variants.sort(key=lambda pair: pair[0], reverse=True)
    if variants:
        return variants[0][1]
    return ig_asset(item.get("video_url"), "video")


def _is_video(item):
    typename = str(item.get("__typename") or "")
    return (
        item.get("is_video") is True
        or Number(item.get("media_type")) == 2
        or "Video" in typename
        or bool(item.get("video_url"))
        or bool(item.get("video_versions"))
    )


def parse_media_record(record):
    if not isinstance(record, dict):
        return []
    root = record.get("media") if isinstance(record.get("media"), dict) else record
    sidecar = ((root.get("edge_sidecar_to_children") or {}).get("edges")
               if isinstance(root.get("edge_sidecar_to_children"), dict) else None)
    if isinstance(root.get("carousel_media"), list) and root.get("carousel_media"):
        attachments = root["carousel_media"]
    elif isinstance(sidecar, list) and sidecar:
        attachments = [edge.get("node") if isinstance(edge, dict) else None for edge in sidecar]
    else:
        attachments = [root]
    files, seen = [], set()
    for raw in attachments[:MAX_FILES]:
        item = raw.get("node") if isinstance(raw, dict) and isinstance(raw.get("node"), dict) else raw
        if not isinstance(item, dict):
            continue
        url = _best_video(item) if _is_video(item) else _best_image(item)
        if not url:
            continue
        key = urlparse(url).path
        if key in seen:
            continue
        seen.add(key)
        files.append(url)
    return files


def extract_context(html):
    marker = '"contextJSON":'
    start = (html or "").find(marker)
    if start < 0:
        return None
    payload = html[start + len(marker):].lstrip()
    if payload.startswith("null"):
        return None
    try:
        value, _ = json.JSONDecoder().raw_decode(payload)
    except json.JSONDecodeError:
        return None
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except json.JSONDecodeError:
            return None
    return value if isinstance(value, dict) else None


def _embed_photo(html, code):
    permalink = _first(PERMALINK.search(html or ""))
    if not permalink or code not in htmllib.unescape(permalink):
        raise ResolveError("E04", "嵌入頁與分享連結不符，已停止下載。")
    tag = EMBED_IMAGE.search(html or "")
    if not tag:
        raise ResolveError("E05", "嵌入頁沒有可核對的照片。")
    blob = tag.group(0)
    best = None
    srcset = re.search(r"""\bsrcset\s*=\s*["']([^"']+)["']""", blob, re.I)
    if srcset:
        for part in htmllib.unescape(srcset.group(1)).split(","):
            bits = part.strip().split()
            if len(bits) != 2 or not bits[1].endswith("w"):
                continue
            url = ig_asset(bits[0], "image")
            width = Number(bits[1][:-1])
            if url and (best is None or width > best[0]):
                best = (width, url)
    if best:
        return [best[1]]
    src = re.search(r"""\bsrc\s*=\s*["']([^"']+)["']""", blob, re.I)
    url = ig_asset(_first(src) if src else None, "image")
    if not url:
        raise ResolveError("E05", "嵌入頁沒有可核對的照片。")
    return [url]


def resolve_post(page_html, embed_html, identity):
    if looks_like_login(page_html):
        raise ResolveError("E02", "這則內容需要登入或目前無法公開讀取，已停止。")
    if not page_identity_ok(page_html, identity):
        raise ResolveError("E03", "回傳的貼文網址與分享連結不符，已停止下載。")
    context = extract_context(embed_html)
    media = None
    if context:
        media = ((context.get("gql_data") or {}).get("shortcode_media")
                 or context.get("shortcode_media"))
        shortcode = (media or {}).get("shortcode") or ((context.get("context") or {}).get("shortcode"))
        if shortcode and shortcode != identity["code"]:
            raise ResolveError("E04", "嵌入頁與分享連結不符，已停止下載。")
    files = parse_media_record(media) if media else []
    if not files and identity["kind"] != "reel":
        files = _embed_photo(embed_html, identity["code"])
    if not files:
        video = ig_asset(_first(OG_VIDEO.search(page_html or "")), "video")
        if video:
            files = [video]
    if identity["kind"] == "reel" and not any(urlparse(url).path.lower().endswith(".mp4") for url in files):
        raise ResolveError("E06", "公開頁面沒有這則 Reel 的影片直連，未儲存封面。")
    if not files:
        raise ResolveError("E05", "找不到支援的媒體直連。")
    if len(files) > MAX_FILES:
        raise ResolveError("E07", "單次超過 20 個檔案，已停止。")
    return files


def _walk_story_items(node, found):
    if isinstance(node, list):
        for child in node:
            _walk_story_items(child, found)
        return
    if not isinstance(node, dict):
        return
    if (node.get("product_type") == "story" or node.get("expiring_at")) and (
        node.get("image_versions2") or node.get("video_versions") or node.get("video_url") or node.get("display_url")
    ):
        found.append(node)
    for key, value in node.items():
        if key in ("video_versions", "image_versions2"):
            continue
        _walk_story_items(value, found)


def resolve_story(page_html, identity, final_url=""):
    if looks_like_login(page_html, final_url) or not page_html:
        raise ResolveError("E08", "限時動態需要登入 Instagram 才能讀取。這個捷徑不會帶入登入狀態，因此無法下載私人或需登入的限動。")
    items = []
    for match in re.finditer(r'<script[^>]*type="application/json"[^>]*>(.*?)</script>', page_html, re.I | re.S):
        text = match.group(1)
        if "image_versions2" not in text and "video_versions" not in text:
            continue
        try:
            _walk_story_items(json.loads(text), items)
        except json.JSONDecodeError:
            continue
    if identity.get("code"):
        items = [item for item in items if str(item.get("pk") or item.get("id") or "").split("_")[0] == identity["code"]]
    unique = []
    seen = set()
    for item in items:
        key = str(item.get("pk") or item.get("id") or id(item))
        if key in seen:
            continue
        seen.add(key)
        unique.append(item)
    if len(unique) != 1:
        raise ResolveError("E08", "找不到可唯一辨識的限時動態媒體。請改用已登入的瀏覽器腳本，或確認連結仍有效。")
    files = parse_media_record(unique[0])
    if not files:
        raise ResolveError("E05", "找不到支援的媒體直連。")
    return files


def resolve(share_text, page_html, embed_html="", final_url=""):
    identity = parse_share(share_text)
    if identity["kind"] in ("story", "highlight"):
        return identity, resolve_story(page_html, identity, final_url)
    return identity, resolve_post(page_html, embed_html, identity)
