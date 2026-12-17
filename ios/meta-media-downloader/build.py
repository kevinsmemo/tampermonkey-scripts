#!/usr/bin/env python3
"""Build one native Instagram and Threads share shortcut."""
import plistlib
from pathlib import Path

ROOT=Path(__file__).resolve().parent

def action(name, **params):
    return {'WFWorkflowActionIdentifier':'is.workflow.actions.'+name,'WFWorkflowActionParameters':params}

def attachment(value):
    return {'Value':value,'WFSerializationType':'WFTextTokenAttachment'}

def token(value):
    return {'Value':{'string':'\ufffc','attachmentsByRange':{'{0, 1}':value}},'WFSerializationType':'WFTextTokenString'}

def output(uuid,name):
    return {'Type':'ActionOutput','OutputUUID':uuid,'OutputName':name}

workflow={
    'WFWorkflowName':'Meta Media Downloader 1.4.0',
    'WFWorkflowClientVersion':'3036.0.4',
    'WFWorkflowMinimumClientVersion':900,
    'WFWorkflowMinimumClientVersionString':'900',
    'WFWorkflowIcon':{'WFWorkflowIconStartColor':4282601983,'WFWorkflowIconGlyphNumber':59511},
    'WFWorkflowImportQuestions':[],
    'WFWorkflowTypes':['ActionExtension'],
    'WFWorkflowInputContentItemClasses':['WFSafariWebPageContentItem'],
    'WFWorkflowHasShortcutInputVariables':True,
}
from uuid import uuid5, NAMESPACE_URL
actions=[]
def uid():
    return str(uuid5(NAMESPACE_URL,'ig-share-v1.4.0/'+str(len(actions)))).upper()

def add(kind, label=None, **kw):
    key=uid()
    if label:
        kw.update(UUID=key,CustomOutputName=label)
    actions.append(action(kind,**kw))
    return output(key,label)

def match(src,pattern,label):
    return add('text.match',label,text=token(src),WFMatchTextPattern=pattern,
               WFMatchTextCaseSensitive=True)

def replace(src,pattern,replacement,label):
    return add('text.replace',label,WFInput=token(src),WFReplaceTextFind=pattern,
               WFReplaceTextReplace=replacement,WFReplaceTextRegularExpression=True,
               WFReplaceTextCaseSensitive=True)

def require(src,message):
    group=uid()
    add('conditional',WFControlFlowMode=0,GroupingIdentifier=group,WFCondition=101,
        WFInput={'Type':'Variable','Variable':attachment(src)})
    add('alert',WFAlertActionTitle='Meta Media Downloader',WFAlertActionMessage=message,
        WFAlertActionCancelButtonShown=False)
    add('exit')
    add('conditional',WFControlFlowMode=2,GroupingIdentifier=group)

def interpolate(prefix,value,suffix):
    return {'Value':{'string':prefix+'\ufffc'+suffix,
            'attachmentsByRange':{'{%d, 1}'%len(prefix):value}},
            'WFSerializationType':'WFTextTokenString'}

add('comment',WFCommentActionText='Meta Media Downloader 1.4.0 • 公開貼文預覽，僅限有權保存的內容。')
raw=add('gettext','分享內容',WFTextActionText=token({'Type':'ExtensionInput'}))
host=r'https://(?:(?:www|m)\.)?instagram\.com/'
route=r'(?:[A-Za-z0-9_.]{1,30}/)?(p|reels?|tv)/([A-Za-z0-9_-]{3,64})'
threads=r'https://(?:www\.)?threads\.(?:net|com)/'
thread_route=r'(@[A-Za-z0-9_.]{1,30}/post|t)/([A-Za-z0-9_-]{3,64})'
allowed='(?:'+host+route+'|'+threads+thread_route+')'
links=match(raw,r'(?<![\w:/?=&%])'+allowed+r'/?(?=[?#\s]|$)','貼文連結')
link=match(links,r'\A'+allowed+r'/?\z','單一網址')
require(link,'請分享一則 IG 或 Threads 公開貼文的完整連結。限時動態及多個網址不支援。')
# Each replacement leaves the other platform unchanged.
ig=replace(link,'^'+host+route+'/?$','https://www.instagram.com/$1/$2/','IG 標準網址')
page=replace(ig,'^'+threads+thread_route+'/?$','https://www.threads.com/$1/$2','貼文網址')
code=replace(page,r'^.*/([A-Za-z0-9_-]{3,64})/?$','$1','貼文代碼')
html=add('downloadurl','公開頁面',WFURL=token(page),WFHTTPMethod='GET')
# Restrict lookup to matching public Open Graph tags. Match attributes in either order.
def tag(prop):
    return r"""<meta(?=\s)(?=[^>]*?\bproperty\s*=\s*["']og:"""+prop+r"""["'])[^>]*?\scontent\s*=\s*["']"""
markup=match(html,r'(?i)<(?:html|head|meta|link)\b','檢查頁面格式')
require(markup,'M01：未取得可解析的 HTML。可能是回應格式或捷徑文字轉換問題。')
og=match(html,tag('url'),'公開網址標籤')
fallback=r"""<link(?=\s)(?=[^>]*?\srel\s*=\s*["']canonical["'])[^>]*?\shref\s*=\s*["']"""
available=match(html,'(?:'+tag('url')+'|'+fallback+')','可用貼文標籤')
require(available,'M02：回應缺少貼文網址，可能是登入頁或內容不公開。請停止重試。')
# Prefer og:url. Never override a conflicting OG identity with a canonical URL.
def verify(prefix, label):
    group=uid()
    add('conditional',WFControlFlowMode=0,GroupingIdentifier=group,WFCondition=100,
        WFInput={'Type':'Variable','Variable':attachment(og)})
    for index,tag_pattern in enumerate([tag('url'),fallback]):
        if index:
            add('conditional',WFControlFlowMode=1,GroupingIdentifier=group)
        found=match(html,interpolate(tag_pattern+prefix,code,r"""(?=[/?#"' ])"""),label+str(index))
        require(found,'M03：回傳的貼文網址與分享連結不符，已停止下載。')
    add('conditional',WFControlFlowMode=2,GroupingIdentifier=group)

is_thread=match(page,'^'+threads,'Threads 來源')
platform=uid()
add('conditional',WFControlFlowMode=0,GroupingIdentifier=platform,WFCondition=100,
    WFInput={'Type':'Variable','Variable':attachment(is_thread)})
verify(threads+r'(?:@[A-Za-z0-9_.]+/post|t)/','核對 Threads')
add('conditional',WFControlFlowMode=1,GroupingIdentifier=platform)
verify(host+r'(?:[\w.]+/)?(?:p|reels?|tv)/','核對 IG')
add('conditional',WFControlFlowMode=2,GroupingIdentifier=platform)
def media(prop,label):
    pattern=tag(prop)+r"""(https://(?:[A-Za-z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s"'<>\\]+)["'][^>]*>"""
    extensions = 'mp4' if prop.startswith('video') else '(?:jpg|jpeg|png|webp)'
    pattern=pattern.replace(r"""[^\s"'<>\\]+""",r"""[^\s"'<>\\?#]+\."""+extensions+r"""(?:\?[^\s"'<>\\#]*)?""")
    found=match(html,pattern,label+'標籤')
    return replace(found,pattern,'$1',label+'網址')

video=media(r'video(?::(?:secure_)?url)?','影片')
# Avoid silently substituting a Reel thumbnail for a movie.
group=uid()
add('conditional',WFControlFlowMode=0,GroupingIdentifier=group,WFCondition=100,
    WFInput={'Type':'Variable','Variable':attachment(video)})
add('gettext','影片來源',WFTextActionText=token(video))
add('conditional',WFControlFlowMode=1,GroupingIdentifier=group)
photo_route=match(page,r'^https://www\.(?:instagram\.com/p|threads\.com)/','圖片貼文')
require(photo_route,'公開頁面沒有影片直連，未儲存封面。')
image=media('image','圖片')
# Only request an embed for a single numeric Instagram photo, never a Reel or Threads.
def when(value):
    key=uid()
    add('conditional',WFControlFlowMode=0,GroupingIdentifier=key,WFCondition=100,
        WFInput={'Type':'Variable','Variable':attachment(value)})
    return key

def fallback(key,label,notice=False):
    add('conditional',WFControlFlowMode=1,GroupingIdentifier=key)
    if notice:
        add('alert',WFAlertActionTitle='僅取得貼文預覽',WFAlertActionMessage='公開嵌入頁沒有可核對的照片。繼續可預覽縮圖，取消則停止。',WFAlertActionCancelButtonShown=True)
    add('gettext',label+'預覽',WFTextActionText=token(image))
    add('conditional',label,WFControlFlowMode=2,GroupingIdentifier=key)

ig_photo=match(page,r'^https://www\.instagram\.com/p/','IG 圖片來源')
ig_group=when(ig_photo)
single_pattern=r"""\Ahttps://(?:[a-zA-Z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s"'<>\\?#]*/([0-9]{5,30}_[0-9]{5,30})_[^/\s"'<>\\?#]+\.jpg(?:\?[^\s"'<>\\#]*)?\z"""
single=match(image,single_pattern,'單張預覽')
single_group=when(single)
stem=replace(single,single_pattern,'$1','媒體編號')
embed_url=replace(page,r'/$','/embed/','公開嵌入網址')
embed=add('downloadurl','公開嵌入頁',WFURL=token(embed_url),WFHTTPMethod='GET')
verified=match(embed,interpolate(r"""data-permalink=["']https://www\.instagram\.com/p/""",code,r"""/(?:\?|["'])"""),'核對嵌入頁')
verified_group=when(verified)
# Exclude avatars, related thumbnails and srcset variants.
photo_pattern=r"""<img\s+(?=[^>]*?\bclass=["']EmbeddedMediaImage["'])[^>]*?\bsrc=["'](https://(?:[a-zA-Z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s"'<>\\?#]+\.jpg(?:\?[^\s"'<>\\#]*)?)["']"""
photos=match(embed,photo_pattern,'嵌入照片')
direct=replace(photos,photo_pattern,'$1','公開照片網址')
same=match(direct,interpolate(r'\Ahttps://[^\s?#]+/',stem,'_'),'核對首張照片')
same_group=when(same)
add('gettext','已核對的公開照片',WFTextActionText=token(direct))
fallback(same_group,'媒體核對結果',True)
fallback(verified_group,'貼文核對結果',True)
fallback(single_group,'照片來源')
fallback(ig_group,'圖片來源')

chosen=add('conditional','預覽來源',WFControlFlowMode=2,GroupingIdentifier=group)
decoded=replace(chosen,r'&(?:amp|#38|#x26);','&','還原網址')
urls=match(decoded,r"""(?m)^https://(?:[a-zA-Z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s"'<>\\?#]+\.(?:jpg|jpeg|png|webp|mp4)(?:\?[^\s"'<>\\#]*)?$""",'驗證媒體')
require(urls,'找不到支援的媒體直連。')
limit=match(decoded,r"\A(?:[^\r\n]+\r?\n){0,19}[^\r\n]+\z","檢查數量")
require(limit,"媒體清單格式異常或超過 20 項，已停止。")
loop=uid()
add("repeat.each",WFControlFlowMode=0,GroupingIdentifier=loop,WFInput=attachment(urls))
url={"Type":"Variable","VariableName":"Repeat Item"}
file=add('downloadurl','媒體檔案',WFURL=token(url),WFHTTPMethod='GET')
add('previewdocument',WFInput=attachment(file))
add('alert',WFAlertActionTitle='儲存至照片？',WFAlertActionMessage='公開媒體可能是封面或部分輪播。確認內容正確後再儲存。',WFAlertActionCancelButtonShown=True)
add('savetocameraroll',WFInput=attachment(file))
add("repeat.each",WFControlFlowMode=2,GroupingIdentifier=loop,UUID=uid())
share=dict(workflow,WFWorkflowName='Meta Media Downloader 1.4.0',WFWorkflowActions=actions,
           WFWorkflowInputContentItemClasses=['WFURLContentItem','WFStringContentItem',
           'WFRichTextContentItem','WFAppContentItem','WFSafariWebPageContentItem'])
dest=ROOT/'Meta-Media-Downloader-1.4.0-unsigned.shortcut'
dest.write_bytes(plistlib.dumps(share,fmt=plistlib.FMT_BINARY,sort_keys=False))
assert plistlib.loads(dest.read_bytes())==share
print('Share workflow round trip OK',len(actions))
