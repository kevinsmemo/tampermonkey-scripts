#!/usr/bin/env python3
"""Build the Instagram share shortcut as an unsigned binary plist."""
import plistlib
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

ROOT = Path(__file__).resolve().parent
NAME = "Instagram Media Downloader"
VERSION = "1.0.0"
FILENAME = "Instagram-Media-Downloader-1.0.0-unsigned.shortcut"


def action(name, **params):
    return {"WFWorkflowActionIdentifier": "is.workflow.actions." + name, "WFWorkflowActionParameters": params}


def attachment(value):
    return {"Value": value, "WFSerializationType": "WFTextTokenAttachment"}


def token(value):
    if isinstance(value, dict) and value.get("WFSerializationType") == "WFTextTokenString":
        return value
    return {"Value": {"string": "\ufffc", "attachmentsByRange": {"{0, 1}": value}}, "WFSerializationType": "WFTextTokenString"}


def output(uuid, name):
    return {"Type": "ActionOutput", "OutputUUID": uuid, "OutputName": name}


def interpolate(prefix, value, suffix=""):
    return {
        "Value": {
            "string": prefix + "\ufffc" + suffix,
            "attachmentsByRange": {"{%d, 1}" % len(prefix): value},
        },
        "WFSerializationType": "WFTextTokenString",
    }


workflow = {
    "WFWorkflowName": f"{NAME} {VERSION}",
    "WFWorkflowClientVersion": "3036.0.4",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 4282601983, "WFWorkflowIconGlyphNumber": 59511},
    "WFWorkflowImportQuestions": [],
    "WFWorkflowTypes": ["ActionExtension"],
    "WFWorkflowInputContentItemClasses": [
        "WFURLContentItem",
        "WFStringContentItem",
        "WFRichTextContentItem",
        "WFAppContentItem",
        "WFSafariWebPageContentItem",
    ],
    "WFWorkflowHasShortcutInputVariables": True,
}

actions = []


def uid():
    return str(uuid5(NAMESPACE_URL, f"ig-share-{VERSION}/" + str(len(actions)))).upper()


def add(kind, label=None, **kw):
    key = uid()
    if label:
        kw.update(UUID=key, CustomOutputName=label)
    actions.append(action(kind, **kw))
    return output(key, label)


def match(src, pattern, label):
    return add("text.match", label, text=token(src), WFMatchTextPattern=pattern, WFMatchTextCaseSensitive=True)


def replace(src, pattern, replacement, label):
    return add(
        "text.replace",
        label,
        WFInput=token(src),
        WFReplaceTextFind=pattern,
        WFReplaceTextReplace=replacement,
        WFReplaceTextRegularExpression=True,
        WFReplaceTextCaseSensitive=True,
    )


def require(src, message):
    group = uid()
    add("conditional", WFControlFlowMode=0, GroupingIdentifier=group, WFCondition=101,
        WFInput={"Type": "Variable", "Variable": attachment(src)})
    add("alert", WFAlertActionTitle=NAME, WFAlertActionMessage=message, WFAlertActionCancelButtonShown=False)
    add("exit")
    add("conditional", WFControlFlowMode=2, GroupingIdentifier=group)


def when(value):
    key = uid()
    add("conditional", WFControlFlowMode=0, GroupingIdentifier=key, WFCondition=100,
        WFInput={"Type": "Variable", "Variable": attachment(value)})
    return key


def otherwise(group):
    add("conditional", WFControlFlowMode=1, GroupingIdentifier=group)


def endif(group, label=None):
    kw = {"WFControlFlowMode": 2, "GroupingIdentifier": group}
    if label:
        return add("conditional", label, **kw)
    add("conditional", **kw)


def dict_value(source, key, label):
    return add(
        "getvalueforkey",
        label,
        WFInput=attachment(source),
        WFDictionaryKey=key,
        WFGetDictionaryValueType="Value",
    )


def append_url(value):
    add("appendvariable", WFVariableName="MediaURLs", WFInput=token(value))


def resolve_node(node):
    video = dict_value(node, "video_url", "節點影片")
    video_ok = match(video, r"https://(?:[A-Za-z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s\"']+\.mp4(?:\?[^\s\"']*)?", "有效影片")
    group = when(video_ok)
    append_url(video_ok)
    otherwise(group)
    image = dict_value(node, "display_url", "節點圖片")
    image_ok = match(image, r"https://(?:[A-Za-z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s\"']+\.(?:jpg|jpeg|png|webp)(?:\?[^\s\"']*)?", "有效圖片")
    image_group = when(image_ok)
    append_url(image_ok)
    endif(image_group)
    endif(group)


add("comment", WFCommentActionText=f"{NAME} {VERSION} • 只下載已公開、且你有權保存的 Instagram 媒體。")
raw = add("gettext", "分享內容", WFTextActionText=token({"Type": "ExtensionInput"}))
host = r"https://(?:(?:www|m)\.)?instagram\.com/"
post_route = r"(?:[A-Za-z0-9._]{1,30}/)?(p|reels?|tv)/([A-Za-z0-9_-]{3,64})"
story_route = r"stories/(?:highlights/[0-9]{5,30}|[A-Za-z0-9._]{1,30}(?:/[0-9]{5,30})?)"
allowed = "(?:" + host + "(?:" + post_route + "|" + story_route + "))"
links = match(raw, allowed + r"/?", "找到的連結")
require(links, "請分享一則 Instagram 貼文、Reel 或限時動態連結。")
counted = match(links, r"\A(?:https://[^\s]+\n?){1}\z", "單一連結檢查")
require(counted, "一次只接受一則 Instagram 連結。")
single = match(links, allowed + r"/?", "單一網址")

story = match(single, host + story_route, "限時動態連結")
story_group = when(story)
add("alert", WFAlertActionTitle=NAME,
    WFAlertActionMessage="限時動態需要登入 Instagram 才能讀取。這個捷徑不會帶入登入狀態，因此無法下載需登入或私人的限動。",
    WFAlertActionCancelButtonShown=False)
add("exit")
otherwise(story_group)

code = replace(single, r"^.*/(?:p|reels?|tv)/([A-Za-z0-9_-]{3,64})/?$", "$1", "貼文代碼")
page = replace(single, r"^" + host + r"(?:[A-Za-z0-9._]{1,30}/)?(p|reels?|tv)/([A-Za-z0-9_-]{3,64})/?$",
               "https://www.instagram.com/$1/$2/", "標準網址")
html = add("downloadurl", "公開頁面", WFURL=token(page), WFHTTPMethod="GET")
html_text = add("detect.text", "頁面文字", WFInput=attachment(html))
og = match(html_text, r"""(?i)property=["']og:url["']""", "公開網址標籤")
require(og, "這則內容需要登入、不是公開貼文，或頁面沒有可核對的網址。")
verified = match(html_text, interpolate(r"(?:p|reel|reels|tv)/", code, r"(?:/|[?\"'])"), "核對代碼")
require(verified, "回傳的貼文網址與分享連結不符，已停止下載。")

embed_url = interpolate("https://www.instagram.com/p/", code, "/embed/captioned/")
embed = add("downloadurl", "公開嵌入頁", WFURL=token(embed_url), WFHTTPMethod="GET")
embed_text = add("detect.text", "嵌入文字", WFInput=attachment(embed))
add("setvariable", WFVariableName="MediaURLs", WFInput=token(add("gettext", "空白清單", WFTextActionText=" ")))

context_hit = match(embed_text, r'"contextJSON":"\{', "嵌入資料")
context_group = when(context_hit)
escaped = match(embed_text, r'"contextJSON":"((?:\\.|[^"\\])*)"', "嵌入字串")
require(escaped, "嵌入頁資料無法解析。")
json_text = replace(escaped, r'^"contextJSON":"', "", "去掉前綴")
json_text = replace(json_text, r'"$', "", "去掉後綴")
json_text = replace(json_text, r'\\"', '"', "還原引號")
json_text = replace(json_text, r"\\/", "/", "還原斜線")
parsed = add("detect.dictionary", "嵌入字典", WFInput=attachment(json_text))
media = dict_value(parsed, "gql_data.shortcode_media", "貼文資料")
shortcode = dict_value(media, "shortcode", "嵌入代碼")
code_ok = match(shortcode, interpolate(r"\A", code, r"\z"), "核對嵌入代碼")
require(code_ok, "嵌入頁與分享連結不符，已停止下載。")
sidecar = dict_value(media, "edge_sidecar_to_children.edges", "輪播項目")
sidecar_group = when(sidecar)
loop = uid()
add("repeat.each", WFControlFlowMode=0, GroupingIdentifier=loop, WFInput=attachment(sidecar))
node = dict_value({"Type": "Variable", "VariableName": "Repeat Item"}, "node", "輪播媒體")
resolve_node(node)
add("repeat.each", WFControlFlowMode=2, GroupingIdentifier=loop, UUID=uid())
otherwise(sidecar_group)
resolve_node(media)
endif(sidecar_group)
otherwise(context_group)
permalink = match(embed_text, interpolate(r'data-permalink="https://www\.instagram\.com/(?:p|reel|reels|tv)/', code, r'/'), "核對嵌入頁")
require(permalink, "嵌入頁與分享連結不符，已停止下載。")
srcset = match(embed_text, r'class="EmbeddedMediaImage"[^>]*srcset="(https://[^"\s]+)', "嵌入照片")
photo = replace(srcset, r'^.*?srcset="(https://[^"\s]+).*$', "$1", "嵌入照片網址")
photo_ok = match(photo, r"https://(?:[A-Za-z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s\"']+\.(?:jpg|jpeg|png|webp)(?:\?[^\s\"']*)?", "有效嵌入照片")
require(photo_ok, "找不到支援的媒體直連。")
append_url(photo_ok)
endif(context_group)

raw_urls = add("getvariable", "媒體清單原文", WFVariableName="MediaURLs")
urls = match(
    raw_urls,
    r"https://(?:[A-Za-z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s\"']+\.(?:jpg|jpeg|png|webp|mp4)(?:\?[^\s\"']*)?",
    "媒體清單",
)
require(urls, "找不到支援的媒體直連。")
limit = match(urls, r"\A(?:[^\r\n]+\r?\n){0,19}[^\r\n]+\z", "檢查數量")
require(limit, "媒體清單格式異常或超過 20 項，已停止。")

reel = match(page, r"/reels?/", "Reel 路徑")
reel_group = when(reel)
reel_video = match(urls, r"\.mp4(?:\?|$)", "Reel 影片")
require(reel_video, "公開頁面沒有這則 Reel 的影片直連，未儲存封面。")
endif(reel_group)

download_loop = uid()
add("repeat.each", WFControlFlowMode=0, GroupingIdentifier=download_loop, WFInput=attachment(urls))
item = {"Type": "Variable", "VariableName": "Repeat Item"}
file = add("downloadurl", "媒體檔案", WFURL=token(item), WFHTTPMethod="GET")
add("savetocameraroll", WFInput=attachment(file))
add("repeat.each", WFControlFlowMode=2, GroupingIdentifier=download_loop, UUID=uid())
add("alert", WFAlertActionTitle=NAME, WFAlertActionMessage="已儲存可辨識的公開媒體到照片。", WFAlertActionCancelButtonShown=False)
endif(story_group)

share = dict(workflow, WFWorkflowActions=actions)
dest = ROOT / FILENAME
dest.write_bytes(plistlib.dumps(share, fmt=plistlib.FMT_BINARY, sort_keys=False))
assert plistlib.loads(dest.read_bytes())["WFWorkflowName"] == share["WFWorkflowName"]
print("Share workflow round trip OK", len(actions), dest.name)
