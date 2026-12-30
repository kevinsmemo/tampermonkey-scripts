#!/usr/bin/env python3
"""Offline checks for the Instagram share resolver."""
import json
import unittest

from resolve import ResolveError, parse_share, resolve, resolve_post, resolve_story


PHOTO = "https://scontent.cdninstagram.com/v/t51/full.jpg?sig=1"
THUMB = "https://scontent.cdninstagram.com/v/t51/thumb.jpg?sig=1"
VIDEO = "https://scontent.cdninstagram.com/o1/v/t2/clip.mp4?sig=1"
COVER = "https://scontent.cdninstagram.com/v/t51/cover.jpg?sig=1"
EVIL = "https://evil.example/v/t51/full.jpg"


def og(code, kind="p"):
    return (
        f'<meta property="og:url" content="https://www.instagram.com/nasa/{kind}/{code}/" />'
        f'<meta property="og:image" content="{COVER}" />'
    )


def embed_json(media):
    payload = json.dumps({"context": {"shortcode": media["shortcode"]}, "gql_data": {"shortcode_media": media}})
    return '<html><script>{"contextJSON":%s}</script></html>' % json.dumps(payload)


def embed_photo(code, src=PHOTO, srcset=None):
    srcset = srcset or f"{THUMB} 640w, {src} 1152w"
    return (
        f'<div data-permalink="https://www.instagram.com/p/{code}/?utm_source=ig_embed">'
        f'<img class="EmbeddedMediaImage" src="{src}" srcset="{srcset}"></div>'
    )


class ShareParseTests(unittest.TestCase):
    def test_post_reel_and_story_links(self):
        post = parse_share("看這篇 https://www.instagram.com/p/AbC_12/?igsh=demo")
        self.assertEqual(post["code"], "AbC_12")
        self.assertEqual(post["page"], "https://www.instagram.com/p/AbC_12/")
        reel = parse_share("https://instagram.com/reel/AbC_12/")
        self.assertEqual(reel["kind"], "reel")
        story = parse_share("https://www.instagram.com/stories/nasa/12345678901/?igsh=demo")
        self.assertEqual(story["kind"], "story")
        self.assertEqual(story["code"], "12345678901")

    def test_rejects_multiple_or_foreign_links(self):
        with self.assertRaises(ResolveError):
            parse_share("https://www.instagram.com/p/AbC_12/ https://www.instagram.com/p/ZzZ_99/")
        with self.assertRaises(ResolveError):
            parse_share("https://instagram.com.example.org/p/AbC_12/")
        with self.assertRaises(ResolveError):
            parse_share("http://www.instagram.com/p/AbC_12/")


class PostResolveTests(unittest.TestCase):
    def test_photo_embed_picks_largest_srcset(self):
        identity = parse_share("https://www.instagram.com/p/AbC_12/")
        files = resolve_post(og("AbC_12"), embed_photo("AbC_12"), identity)
        self.assertEqual(files, [PHOTO])

    def test_reel_uses_embed_video_not_cover(self):
        identity = parse_share("https://www.instagram.com/reel/AbC_12/")
        media = {
            "shortcode": "AbC_12",
            "__typename": "GraphVideo",
            "is_video": True,
            "video_url": VIDEO,
            "display_url": COVER,
            "display_resources": [{"src": COVER, "config_width": 720, "config_height": 1280}],
        }
        files = resolve_post(og("AbC_12", "reel"), embed_json(media), identity)
        self.assertEqual(files, [VIDEO])

    def test_carousel_returns_each_sidecar_child(self):
        identity = parse_share("https://www.instagram.com/p/AbC_12/")
        second = PHOTO.replace("full.jpg", "second.jpg")
        media = {
            "shortcode": "AbC_12",
            "__typename": "GraphSidecar",
            "display_url": PHOTO,
            "edge_sidecar_to_children": {
                "edges": [
                    {"node": {"display_url": PHOTO, "display_resources": [
                        {"src": THUMB, "config_width": 640, "config_height": 640},
                        {"src": PHOTO, "config_width": 1152, "config_height": 1152},
                    ]}},
                    {"node": {"is_video": True, "video_url": VIDEO, "display_url": COVER}},
                    {"node": {"display_url": second}},
                ]
            },
        }
        files = resolve_post(og("AbC_12"), embed_json(media), identity)
        self.assertEqual(files, [PHOTO, VIDEO, second])

    def test_rejects_cover_only_reel_and_mismatched_identity(self):
        identity = parse_share("https://www.instagram.com/reel/AbC_12/")
        with self.assertRaises(ResolveError) as raised:
            resolve_post(og("AbC_12", "reel"), embed_photo("AbC_12"), identity)
        self.assertEqual(raised.exception.code, "E06")
        with self.assertRaises(ResolveError) as raised:
            resolve_post(og("Other1"), embed_photo("AbC_12"), identity)
        self.assertEqual(raised.exception.code, "E03")

    def test_rejects_non_cdn_and_login_wall(self):
        identity = parse_share("https://www.instagram.com/p/AbC_12/")
        media = {"shortcode": "AbC_12", "display_url": EVIL}
        with self.assertRaises(ResolveError):
            resolve_post(og("AbC_12"), embed_json(media), identity)
        with self.assertRaises(ResolveError) as raised:
            resolve_post(og("AbC_12") + "/accounts/login", embed_photo("AbC_12"), identity)
        self.assertEqual(raised.exception.code, "E02")


class StoryResolveTests(unittest.TestCase):
    def test_login_wall(self):
        identity = parse_share("https://www.instagram.com/stories/nasa/12345678901/")
        with self.assertRaises(ResolveError) as raised:
            resolve_story("", identity, "https://www.instagram.com/accounts/login/?next=/stories/nasa/")
        self.assertEqual(raised.exception.code, "E08")

    def test_exact_story_item(self):
        identity = parse_share("https://www.instagram.com/stories/nasa/12345678901/")
        item = {
            "pk": "12345678901",
            "product_type": "story",
            "expiring_at": 1,
            "image_versions2": {"candidates": [
                {"url": THUMB, "width": 640, "height": 1136},
                {"url": PHOTO, "width": 1080, "height": 1920},
            ]},
        }
        html = '<script type="application/json">%s</script>' % json.dumps({"items": [item]})
        self.assertEqual(resolve_story(html, identity), [PHOTO])


class EndToEndTests(unittest.TestCase):
    def test_share_text_resolves_photo(self):
        identity, files = resolve(
            "分享 https://www.instagram.com/p/AbC_12/?igsh=x",
            og("AbC_12"),
            embed_photo("AbC_12"),
        )
        self.assertEqual(identity["code"], "AbC_12")
        self.assertEqual(files, [PHOTO])


if __name__ == "__main__":
    unittest.main()
