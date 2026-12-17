"""Offline simulation of the generated action graph, not an iOS runtime."""
import re
from build import share,actions

def run(text,html,embed=''):
    values={}
    stack=[True]
    gets=[]
    def read(t):
        t=t['Value']
        if 'string' not in t:
            return values[t['OutputUUID']]
        s=t['string']
        for v in t['attachmentsByRange'].values():
            s=s.replace('\ufffc',text if v['Type']=='ExtensionInput' else item if v['Type']=='Variable' else values[v['OutputUUID']])
        return s
    i=0
    while i<len(actions):
        a=actions[i]
        i+=1
        k=a['WFWorkflowActionIdentifier'].split('actions.')[-1]
        p=a['WFWorkflowActionParameters']
        if k=='conditional':
            m=p['WFControlFlowMode']
            if m==0:
                stack.append(stack[-1] and bool(read(p['WFInput']['Variable']))==(p['WFCondition']==100))
            elif m==1:
                stack[-1]=stack[-2] and not stack[-1]
            else:
                stack.pop()
                if 'UUID' in p: values[p['UUID']]=result
            continue
        if not stack[-1]: continue
        if k=='repeat.each':
            if p['WFControlFlowMode']==0:
                queue=read(p['WFInput']).splitlines();start=i;item=queue.pop(0)
            elif queue:
                i=start;item=queue.pop(0)
            else:return gets,True
            continue
        if k=='exit':return gets,False
        if k=='gettext':result=read(p['WFTextActionText'])
        elif k=='text.match':
            pattern=p['WFMatchTextPattern']
            if isinstance(pattern,dict): pattern=read(pattern)
            result='\n'.join(m[0] for m in re.finditer(pattern.replace(r'\z',r'\Z'),read(p['text'])))
        elif k=='text.replace':
            result=re.sub(p['WFReplaceTextFind'].replace(chr(92)+'z',chr(92)+'Z'),p['WFReplaceTextReplace'].replace('$',chr(92)),read(p['WFInput']))
        elif k=='downloadurl':
            gets.append(read(p['WFURL']))
            result=html if len(gets)==1 else embed if gets[-1].endswith('/embed/') else 'binary'
        elif k=='savetocameraroll':
            assert read(p['WFInput'])=='binary' and len(stack)==1
            continue
        else:assert k in ['comment','alert','previewdocument']
        if 'UUID' in p: values[p['UUID']]=result
    raise AssertionError

assert {'WFURLContentItem','WFStringContentItem'}<=set(share['WFWorkflowInputContentItemClasses'])
assert 'ActionExtension' in share['WFWorkflowTypes']
post='https://www.instagram.com/p/AbC_12/'
reel=post.replace('/p/','/reel/')
canonical='<meta property="og:url" content="'+post+'">'
pic='https://s.cdninstagram.com/a.jpg?a=1&b=2'
movie='https://v.fbcdn.net/v.mp4'
img='<meta content="'+pic.replace('&','&amp;')+'" property="og:image">'
vid='<meta property="og:video" content="'+movie+'">'
for bad in ['','https://instagram.com.example.org/p/AbC_12/',post+'\n'+post,post+'other',post.replace('https','http'),post.replace('p/','stories/'),'https://example.org/?u='+post]:
    assert run(bad,canonical+img)==([],False),bad
for good in [post,'看這篇 '+post+'?igsh=example',post.rstrip('/'),post.replace('www.',''),post.replace('/p/','/demo/p/')]:
    assert run(good,canonical+img)==([post,pic],True),good
for bad in ['',img,canonical,canonical.replace('AbC','abc')+img,canonical+img.replace('.com/','.com.example.org/'),canonical+img.replace('jpg','exe'),canonical+img.replace('jpg','html')]:
    assert run(post,bad)==([post],False),bad
assert run(reel,canonical+img)==([reel],False)
assert run(reel,canonical+img+vid)==([reel,movie],True)
assert run(post,canonical+vid+img)==([post,movie],True)
second=pic.replace('a.jpg','b.jpg')
assert run(post,canonical+img+img.replace('a.jpg','b.jpg'))==([post,pic,second],True)
assert run(post,canonical+img*21)==([post],False)
assert run(reel,canonical+vid.replace("mp4","jpg"))==([reel],False)
print('25 offline workflow scenarios OK')
thread='https://www.threads.com/@demo/post/AbC_12'
meta=canonical.replace(post,thread)
short=thread.replace('@demo/post','t')
for source in [thread,thread.replace('.com','.net'),thread.replace('www.','')]:
    assert run('分享 '+source+'/?xmt=demo',meta+img)==([thread,pic],True)
    assert run(source,meta+vid+img)==([thread,movie],True)
    assert run(source,meta+img+img.replace('a.jpg','b.jpg'))==([thread,pic,second],True)
assert run(short,meta+img)==([short,pic],True)
assert run(thread,canonical+img)==([thread],False)
assert run(post,meta+img)==([post],False)
assert run(thread,meta.replace('AbC','XYZ')+img)==([thread],False)
assert run(thread,meta)==([thread],False)
for bad in [thread+' '+post,thread.replace('.com','.com.invalid'),thread.replace('@demo','..'),thread.replace('https:','http:')]:
    assert run(bad,meta+img)==([],False)
print('18 additional Threads and cross-platform cases OK')
def canonical_link(u):
    return '<link href="'+u+'" rel="canonical">'
assert run(post,canonical_link(post)+img)==([post,pic],True)
assert run(thread,canonical_link(thread)+img)==([thread,pic],True)
assert run(post,canonical_link(post)+meta+img)==([post],False)
assert run(post,canonical_link(thread)+img)==([post],False)
assert run(post,'Plain text')==([post],False)
assert run(post,canonical.replace('/p/','/demo/p/')+img)==([post,pic],True)
print('6 metadata cases OK')
base='https://s.cdninstagram.com/v/123456_7891011_a.jpg'
preview=base+'?crop=640'
primary=base+'?size=large'
page_html=canonical+img.replace(pic.replace('&','&amp;'),preview)
perma='<div data-permalink="'+post+'?utm_source=demo">'
photo='<img class="EmbeddedMediaImage" src="'+primary+'">'
probe=post+'embed/'
assert run(post,page_html,perma+photo)==([post,probe,primary],True)
for invalid in ['',perma,perma+photo.replace('123456','123457'),perma+photo.replace('EmbeddedMediaImage','Avatar'),perma+photo.replace('.com/','.com.invalid/'),perma.replace('AbC','BAD')+photo]:
    assert run(post,page_html,invalid)==([post,probe,preview],True)
assert run(post,page_html,perma+photo+photo.replace('123456','223456'))==([post,probe,primary,primary.replace('123456','223456')],True)
assert run(thread,page_html.replace(post,thread),perma+photo)==([thread,preview],True)
assert run(post,page_html+vid,perma+photo)==([post,movie],True)
print('10 embed cases OK')
