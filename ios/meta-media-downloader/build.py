#!/usr/bin/env python3
"""Build an unsigned Apple Shortcuts workflow from reviewed local JS."""
import plistlib
from pathlib import Path

ROOT=Path(__file__).resolve().parent
JS_ID='2F8D1C03-99E9-4B7C-A991-34720409A101'
GET_ID='2F8D1C03-99E9-4B7C-A991-34720409A102'

def action(name, **params):
    return {'WFWorkflowActionIdentifier':'is.workflow.actions.'+name,'WFWorkflowActionParameters':params}

def attachment(value):
    return {'Value':value,'WFSerializationType':'WFTextTokenAttachment'}

def token(value):
    return {'Value':{'string':'\ufffc','attachmentsByRange':{'{0, 1}':value}},'WFSerializationType':'WFTextTokenString'}

def output(uuid,name):
    return {'Type':'ActionOutput','OutputUUID':uuid,'OutputName':name}

workflow={
    'WFWorkflowName':'Meta Safari 1.1.0',
    'WFWorkflowClientVersion':'3036.0.4',
    'WFWorkflowMinimumClientVersion':900,
    'WFWorkflowMinimumClientVersionString':'900',
    'WFWorkflowIcon':{'WFWorkflowIconStartColor':4282601983,'WFWorkflowIconGlyphNumber':59511},
    'WFWorkflowImportQuestions':[],
    'WFWorkflowTypes':['ActionExtension'],
    'WFWorkflowInputContentItemClasses':['WFSafariWebPageContentItem'],
    'WFWorkflowHasShortcutInputVariables':True,
    'WFWorkflowActions':[
        action('comment',WFCommentActionText='1.1.0 — Safari only. One visible authorized media per run. No third-party service, no private API. No automatic retries.'),
        action('runjavascriptonwebpage',UUID=JS_ID,WFInput=attachment({'Type':'ExtensionInput'}),WFJavaScript=(ROOT/'extract.js').read_text()),
        action('downloadurl',UUID=GET_ID,WFURL=token(output(JS_ID,'JavaScript Result')),WFHTTPMethod='GET'),
        action('savetocameraroll',WFInput=attachment(output(GET_ID,'Contents of URL'))),
    ]
}
path=ROOT/'Meta-Safari-1.1.0-unsigned.shortcut'
path.write_bytes(plistlib.dumps(workflow,fmt=plistlib.FMT_BINARY,sort_keys=False))
loaded=plistlib.loads(path.read_bytes())
assert loaded==workflow
assert loaded['WFWorkflowActions'][1]['WFWorkflowActionParameters']['WFJavaScript']==(ROOT/'extract.js').read_text()
assert [a['WFWorkflowActionIdentifier'] for a in loaded['WFWorkflowActions']]==['is.workflow.actions.'+n for n in ['comment','runjavascriptonwebpage','downloadurl','savetocameraroll']]
print('Plist round-trip, embedded source, four-action allowlist: OK')

# A separate extension keeps Safari-only actions out of the Instagram route.
from uuid import uuid5, NAMESPACE_URL
actions=[]
def uid():
    return str(uuid5(NAMESPACE_URL,'ig-share-v1.1.0/'+str(len(actions)))).upper()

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
    add('alert',WFAlertActionTitle='IG 儲存',WFAlertActionMessage=message,
        WFAlertActionCancelButtonShown=False)
    add('exit')
    add('conditional',WFControlFlowMode=2,GroupingIdentifier=group)

def interpolate(prefix,value,suffix):
    return {'Value':{'string':prefix+'\ufffc'+suffix,
            'attachmentsByRange':{'{%d, 1}'%len(prefix):value}},
            'WFSerializationType':'WFTextTokenString'}

add('comment',WFCommentActionText='IG 儲存 1.1.0 • 公開貼文預覽，僅限有權保存的內容。')
raw=add('gettext','分享內容',WFTextActionText=token({'Type':'ExtensionInput'}))
host=r'https://(?:(?:www|m)\.)?instagram\.com/'
route=r'(?:[A-Za-z0-9_.]{1,30}/)?(p|reels?|tv)/([A-Za-z0-9_-]{3,64})'
# Only extract an Instagram path. Never interpolate arbitrary shared text into a request.
links=match(raw,r'(?<![\w:/?=&%])'+host+route+r'/?(?=[?#\s]|$)','貼文連結')
link=match(links,r'\A'+host+route+r'/?\z','單一網址')
require(link,'請從 IG 分享一則公開貼文或 Reel 的完整連結。短連結、限時動態及多個網址不支援。')
code=replace(link,'^'+host+route+'/?$','$2','貼文代碼')
page=replace(link,'^'+host+route+'/?$','https://www.instagram.com/$1/$2/','移除追蹤參數')
html=add('downloadurl','公開頁面',WFURL=token(page),WFHTTPMethod='GET')
# Restrict lookup to matching public Open Graph tags. Match attributes in either order.
def tag(prop):
    return r"""<meta(?=\s)(?=[^>]*?\bproperty\s*=\s*["']og:"""+prop+r"""["'])[^>]*?\scontent\s*=\s*["']"""
identity=match(html,interpolate(tag('url')+host+r'(?:[\w.]+/)?(?:p|reels?|tv)/',code,
                              r"""(?=[/?#"' ])"""),'核對貼文')
require(identity,'無法核對公開貼文，可能需要登入。已停止，請改用 Safari 版。')
def media(prop,label):
    pattern=tag(prop)+r"""(https://(?:[A-Za-z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s"'<>\\]+)["'][^>]*>"""
    found=match(html,pattern,label+'標籤')
    return replace(found,pattern,'$1',label+'網址')

video=media(r'video(?::(?:secure_)?url)?','影片')
# Avoid silently substituting a Reel thumbnail for a movie.
group=uid()
add('conditional',WFControlFlowMode=0,GroupingIdentifier=group,WFCondition=100,
    WFInput={'Type':'Variable','Variable':attachment(video)})
add('gettext','影片來源',WFTextActionText=token(video))
add('conditional',WFControlFlowMode=1,GroupingIdentifier=group)
photo_route=match(page,r'^https://www\.instagram\.com/p/','圖片貼文')
require(photo_route,'公開頁面沒有影片直連，未儲存封面。請改用 Safari 版。')
image=media('image','圖片')
add('gettext','圖片來源',WFTextActionText=token(image))
chosen=add('conditional','預覽來源',WFControlFlowMode=2,GroupingIdentifier=group)
decoded=replace(chosen,r'&(?:amp|#38|#x26);','&','還原網址')
url=match(decoded,r"""\Ahttps://(?:[a-zA-Z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)/[^\s"'<>\\?#]+\.(?:jpg|jpeg|png|webp|mp4)(?:\?[^\s"'<>\\#]*)?\z""",'驗證媒體')
require(url,'找不到唯一支援的媒體直連。請改用 Safari 版。')
file=add('downloadurl','媒體檔案',WFURL=token(url),WFHTTPMethod='GET')
add('previewdocument',WFInput=attachment(file))
add('alert',WFAlertActionTitle='儲存至照片？',WFAlertActionMessage='僅取得一個公開預覽，可能是封面。確認內容正確後再儲存。',WFAlertActionCancelButtonShown=True)
add('savetocameraroll',WFInput=attachment(file))
share=dict(workflow,WFWorkflowName='IG 儲存 1.1.0',WFWorkflowActions=actions,
           WFWorkflowInputContentItemClasses=['WFURLContentItem','WFStringContentItem',
           'WFRichTextContentItem','WFAppContentItem','WFSafariWebPageContentItem'])
dest=ROOT/'IG-Share-1.1.0-unsigned.shortcut'
dest.write_bytes(plistlib.dumps(share,fmt=plistlib.FMT_BINARY,sort_keys=False))
assert plistlib.loads(dest.read_bytes())==share
print('Share workflow round trip OK',len(actions))
