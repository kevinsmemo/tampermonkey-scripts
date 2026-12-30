// Media Downloader-only placement: Instagram and Threads home-feed cards
// keep the two download buttons at the bottom-right of the post, off the
// media. Every other Meta view, including opened posts and Stories, stays
// on the published Meta Media Downloader 8.6.1 layout.
function replaceOnce(source,from,to,label){
  const i=source.indexOf(from);
  if(i<0)throw Error('home-feed patch missed '+label);
  if(source.indexOf(from,i+from.length)>=0)throw Error('home-feed patch found duplicate '+label);
  return source.slice(0,i)+to+source.slice(i+from.length);
}

function applyHomeFeedPatch(metaBody){
  let src=metaBody;

  src=replaceOnce(src,
    "      '.'+CLASS+'-media-overlay[hidden],.'+CLASS+'-video-portal[hidden]{display:none!important}',",
    "      '.'+CLASS+'-media-overlay[hidden],.'+CLASS+'-video-portal[hidden]{display:none!important}',\n"+
    "      '.'+CLASS+'-home-feed{position:absolute!important;top:auto;right:auto;left:0;z-index:6;background:transparent;padding:0;border:0;border-radius:0;box-shadow:none;gap:8px}',\n"+
    "      '.'+CLASS+'-home-feed button{color:inherit;width:40px;height:40px;min-width:40px;padding:0}',\n"+
    "      '.'+CLASS+'-home-feed button:hover{background:rgba(128,128,128,.15)}',\n"+
    "      '.'+CLASS+'-home-feed svg{width:24px;height:24px}',\n"+
    "      '.'+CLASS+'-home-feed button:focus-visible{outline-color:currentColor}',\n"+
    "      '.'+CLASS+'-home-feed[hidden]{display:none!important}',",
    'Instagram home-feed CSS');

  src=replaceOnce(src,
    "    '.'+THUMB+' svg,.'+THUMB+' svg *{pointer-events:none}',",
    "    '.'+THUMB+' svg,.'+THUMB+' svg *{pointer-events:none}',\n"+
    "    '.'+BTN+'.tm-threads-home-feed{position:absolute!important;right:12px;top:auto;left:auto;z-index:6;color:inherit;background:transparent;padding:0;border:0;box-shadow:none;align-items:center}',\n"+
    "    '.'+BTN+'.tm-threads-home-feed button{width:36px;height:36px;min-width:36px;padding:8px}',\n"+
    "    '.'+BTN+'.tm-threads-home-feed svg{width:20px;height:20px}',\n"+
    "    '.'+BTN+'.tm-threads-home-feed[hidden]{display:none!important}',",
    'Threads home-feed CSS');

  src=replaceOnce(src,
    `    function controls(scope,key,resolver,owner,options={}){
      const {host=scope,floating=false,validate=()=>true,allResolver=null,more=null,portal=false,thumbnail=false,gridPortal=false,stillResolver=null}=options;
      if((thumbnail||key.startsWith('avatar:'))?!settings.thumbnails:!settings.fullMedia)return;
      const mediaOverlay=!floating&&!portal&&!gridPortal&&!key.startsWith('avatar:');
      // Post buttons belong to the media, never the native header menu.
      const slot=!mediaOverlay&&!gridPortal&&more?menuInsertion(more,scope):null;
      const existing=scope?bound.get(scope):null;
      if(existing?.key===key&&existing.group.isConnected&&existing.host===host&&(mediaOverlay||existing.more===more)&&
         (!slot||existing.group.parentElement===slot.parent))return existing.group;`,
    `    function igHomeFeedBrowsing(scope){
      if(storyIdentity())return false;
      const path=(location.pathname||'/').replace(/\\/+$/,'')||'/';
      if(path!=='/')return false;
      if(scope?.closest?.('[role="dialog"],[aria-modal="true"]'))return false;
      return true;
    }
    function controls(scope,key,resolver,owner,options={}){
      const {host=scope,floating=false,validate=()=>true,allResolver=null,more=null,portal=false,thumbnail=false,gridPortal=false,stillResolver=null}=options;
      if((thumbnail||key.startsWith('avatar:'))?!settings.thumbnails:!settings.fullMedia)return;
      const mediaOverlay=!floating&&!portal&&!gridPortal&&!key.startsWith('avatar:');
      const homeFeed=mediaOverlay&&igHomeFeedBrowsing(scope);
      // Post buttons belong to the media, never the native header menu.
      const slot=!mediaOverlay&&!gridPortal&&more?menuInsertion(more,scope):null;
      const existing=scope?bound.get(scope):null;
      if(existing?.key===key&&existing.group.isConnected&&existing.host===host&&(mediaOverlay||existing.more===more)&&
         (!slot||existing.group.parentElement===slot.parent)&&
         existing.group.classList.contains(CLASS+'-home-feed')===homeFeed)return existing.group;`,
    'Instagram home-feed controls guard');

  src=replaceOnce(src,
    "      group.className=CLASS+(gridPortal?' '+CLASS+'-grid-portal':portal?' '+CLASS+'-video-portal':floating?' '+CLASS+'-floating':mediaOverlay?' '+CLASS+'-media-overlay':slot?' '+CLASS+'-header':'');",
    "      group.className=CLASS+(gridPortal?' '+CLASS+'-grid-portal':portal?' '+CLASS+'-video-portal':floating?' '+CLASS+'-floating':homeFeed?' '+CLASS+'-home-feed':mediaOverlay?' '+CLASS+'-media-overlay':slot?' '+CLASS+'-header':'');",
    'Instagram home-feed class');

  src=replaceOnce(src,
    `      else{
        if(getComputedStyle(host).position==='static')host.classList.add('meta-media-ig-anchor');
        host.append(group);
      }`,
    `      else if(homeFeed){
        const article=scope.closest('article')||scope;
        if(getComputedStyle(article).position==='static')article.classList.add('meta-media-ig-anchor');
        article.append(group);
      }
      else{
        if(getComputedStyle(host).position==='static')host.classList.add('meta-media-ig-anchor');
        host.append(group);
      }`,
    'Instagram home-feed mount');

  src=replaceOnce(src,
    `    function positionMediaOverlay(entry){
      const {scope,host,group}=entry;
      if(!group.isConnected||!host.isConnected||!scope.isConnected){mediaToolbars.delete(group);group.remove();return;}
      if(!entry.validate()){group.hidden=true;return;}`,
    `    function positionHomeFeedButtons(entry){
      const {scope,host,group}=entry;
      if(!group.isConnected||!host.isConnected||!scope.isConnected){mediaToolbars.delete(group);group.remove();return;}
      if(!igHomeFeedBrowsing(scope)||!entry.validate()){group.hidden=true;return;}
      const article=scope.closest('article')||scope;
      let selected=captureCurrent(host);
      if(!selected){
        selected=(host.matches('a[href]')?[...host.querySelectorAll('img,video')]:mediaNodes(host)).map(node=>({node,rect:clippedRect(node,host)}))
          .sort((a,b)=>b.rect.width*b.rect.height-a.rect.width*a.rect.height)[0];
      }
      if(!selected){group.hidden=true;return;}
      const media=selected.node.getBoundingClientRect();
      if(media.width<80||media.height<45||media.bottom<=0||media.top>=innerHeight){group.hidden=true;return;}
      group.hidden=false;
      if(getComputedStyle(article).position==='static')article.classList.add('meta-media-ig-anchor');
      const box=article.getBoundingClientRect();
      const labels=new Set(['Like','讚','喜欢','Unlike','收回讚','Comment','留言','评论','Share','Share Post','分享','Save','Remove','收藏','儲存','取消收藏']);
      const actions=[];
      const seen=new Set();
      for(const node of article.querySelectorAll('[aria-label]')){
        const label=node.getAttribute('aria-label')||'';
        if(!labels.has(label))continue;
        const host=node.closest('[role="button"],button')||node;
        if(seen.has(host))continue;
        seen.add(host);
        const rect=host.getBoundingClientRect();
        if(rect.width<12||rect.height<12||rect.bottom<=0||rect.top<media.bottom-8)continue;
        const iconNode=node instanceof SVGElement?node:host.querySelector('svg');
        actions.push({label,rect,icon:iconNode});
      }
      actions.sort((a,b)=>a.rect.left-b.rect.left);
      const action=actions[0];
      const iconRect=action?.icon?.getBoundingClientRect();
      const iconSize=iconRect&&iconRect.width>=16&&iconRect.width<=32?Math.round(iconRect.width):24;
      const control=action&&action.rect.height>=24&&action.rect.height<=48?Math.round(action.rect.height):40;
      for(const button of group.querySelectorAll('button')){
        button.style.width=control+'px';
        button.style.height=control+'px';
        button.style.minWidth=control+'px';
        button.style.padding='0';
        const svg=button.querySelector('svg');
        if(svg){svg.style.width=iconSize+'px';svg.style.height=iconSize+'px';}
      }
      const save=actions.filter(item=>/^(?:Save|Remove|收藏|儲存|取消收藏)$/.test(item.label)&&item.rect.left>box.left+box.width/2).sort((a,b)=>b.rect.left-a.rect.left)[0];
      const leftIcons=actions.filter(item=>item.icon&&item.rect.left<box.left+box.width/2).map(item=>item.icon.getBoundingClientRect()).filter(rect=>rect.width>=16);
      const leftGap=leftIcons.length>1?Math.round(leftIcons[1].left-leftIcons[0].right):16;
      const iconGap=leftGap>=8&&leftGap<=40?leftGap:16;
      const buttons=[...group.querySelectorAll('button')];
      const icons=buttons.map(button=>button.querySelector('svg')).filter(Boolean);
      const buttonGap=Math.max(0,iconGap-(control-iconSize));
      if(group.style.gap!==buttonGap+'px')group.style.gap=buttonGap+'px';
      const w=group.offsetWidth||control*2+buttonGap,h=group.offsetHeight||control;
      const saveIcon=save?.icon?.getBoundingClientRect();
      const secondIcon=icons[1]||icons[0];
      let left;
      if(saveIcon&&secondIcon){
        const groupBox=group.getBoundingClientRect();
        const iconRight=secondIcon.getBoundingClientRect().right-groupBox.left;
        left=Math.round(saveIcon.left-iconGap-iconRight-box.left-(article.clientLeft||0)+(article.scrollLeft||0));
      }else{
        const rightEdge=save?save.rect.left-iconGap:Math.min(box.right,media.right)-12;
        left=Math.round(rightEdge-w-box.left-(article.clientLeft||0)+(article.scrollLeft||0));
      }
      const alignRect=save?.rect||action?.rect;
      const top=alignRect
        ?Math.round(alignRect.top+(alignRect.height-h)/2-box.top-(article.clientTop||0)+(article.scrollTop||0))
        :Math.round(media.bottom-box.top-(article.clientTop||0)+(article.scrollTop||0)+8);
      if(action?top+h<=Math.round(media.bottom-box.top):top<Math.round(media.bottom-box.top)+4){group.hidden=true;return;}
      if(group.style.right!=='auto')group.style.right='auto';
      if(group.style.left!==left+'px')group.style.left=left+'px';
      if(group.style.top!==top+'px')group.style.top=top+'px';
    }
    function positionMediaOverlay(entry){
      const {scope,host,group}=entry;
      if(!group.isConnected||!host.isConnected||!scope.isConnected){mediaToolbars.delete(group);group.remove();return;}
      if(group.classList.contains(CLASS+'-home-feed')){positionHomeFeedButtons(entry);return;}
      if(!entry.validate()){group.hidden=true;return;}`,
    'Instagram home-feed position');

  src=replaceOnce(src,
    `  function attach(anchor,visited){
    if(!settings.thumbnails||captureMode||anchor.closest('[role="dialog"],[aria-modal="true"]')||!isTimeLink(anchor))return;
    if(!nearViewport(anchor,innerHeight*2))return;
    const identity=identityFrom(anchor.href);
    let cached=threadCardCache.get(anchor),card=cached?.code===identity.code?cached.card:null;
    if(!card?.isConnected||!card.contains(anchor)||!validCard(card,identity)){
      card=findCard(anchor,identity);
      if(card)threadCardCache.set(anchor,{code:identity.code,card});
    }
    if(!validCard(card,identity)||visited.has(card))return;
    visited.add(card);`,
    `  const threadsHomeFeedEntries=new Map();
  function threadsHomeFeedBrowsing(){
    const path=(location.pathname||'/').replace(/\\/+$/,'')||'/';
    // Keep the fullscreen media viewer on its own controls. Every other
    // Threads post card, including opened posts, uses the action-row buttons.
    return !/\\/post\\/[A-Za-z0-9_-]+\\/media$/.test(path);
  }
  function clearThreadsHomeFeed(){
    for(const entry of threadsHomeFeedEntries.values())entry.group.remove();
    threadsHomeFeedEntries.clear();
  }
  function layoutThreadsHomeFeed(){
    if(!threadsHomeFeedBrowsing()){clearThreadsHomeFeed();return;}
    for(const [card,entry] of threadsHomeFeedEntries){
      if(!card.isConnected||!entry.group.isConnected||!validCard(card,entry.identity)||card.closest('[role="dialog"],[aria-modal="true"]')||viewerEntry){
        entry.group.remove();threadsHomeFeedEntries.delete(card);continue;
      }
      const media=[...card.querySelectorAll(MEDIA_SELECTOR)].map(node=>({node,rect:node.getBoundingClientRect()}))
        .filter(x=>x.rect.width>=80&&x.rect.height>=45)
        .sort((a,b)=>b.rect.width*b.rect.height-a.rect.width*a.rect.height)[0];
      if(!media||media.rect.bottom<=0||media.rect.top>=innerHeight){entry.group.hidden=true;continue;}
      entry.group.hidden=false;
      if(getComputedStyle(card).position==='static')card.style.position='relative';
      const box=card.getBoundingClientRect();
      const actionNodes=[...card.querySelectorAll('[aria-label="Like"],[aria-label="讚"],[aria-label="喜欢"],[aria-label="Comment"],[aria-label="回覆"],[aria-label="Reply"]')];
      const fallbackNodes=actionNodes.length?actionNodes:[...card.querySelectorAll('[role="button"],button')].filter(node=>node.querySelector('svg'));
      const action=fallbackNodes.map(node=>node.getBoundingClientRect())
        .filter(rect=>rect.width>=12&&rect.height>=12&&rect.top>=media.rect.bottom-4)
        .sort((a,b)=>a.left-b.left)[0];
      const groupH=entry.group.offsetHeight||36;
      const top=action?Math.round(action.top+(action.height-groupH)/2-box.top):Math.round(media.rect.bottom-box.top+8);
      if(entry.group.style.top!==top+'px')entry.group.style.top=top+'px';
      if(entry.group.style.right!=='12px')entry.group.style.right='12px';
    }
  }
  function bindThreadsHomeFeed(card,identity){
    const existing=threadsHomeFeedEntries.get(card);
    if(existing?.group.isConnected&&existing.identity.code===identity.code){layoutThreadsHomeFeed();return;}
    if(existing){existing.group.remove();threadsHomeFeedEntries.delete(card);}
    const group=document.createElement('div');
    group.className=BTN+' tm-threads-home-feed';
    group.dataset.metaMediaKey='post:'+identity.code;
    for(const mode of ['current','all']){
      const button=document.createElement('button');button.type='button';button.dataset.action=mode;
      const label=mode==='current'?'下載當前圖片／影片':'下載此貼文全部圖片／影片';
      button.title=label;button.setAttribute('aria-label',label);downloadIcon(button,mode);
      button.addEventListener('click',e=>downloadPost(e,card,identity,group,button,mode),true);
      group.appendChild(button);
    }
    if(getComputedStyle(card).position==='static')card.style.position='relative';
    card.appendChild(group);
    threadsHomeFeedEntries.set(card,{card,identity,group});
    layoutThreadsHomeFeed();
  }
  function attach(anchor,visited){
    if(captureMode||anchor.closest('[role="dialog"],[aria-modal="true"]')||!isTimeLink(anchor))return;
    if(!nearViewport(anchor,innerHeight*2))return;
    const identity=identityFrom(anchor.href);
    let cached=threadCardCache.get(anchor),card=cached?.code===identity.code?cached.card:null;
    if(!card?.isConnected||!card.contains(anchor)||!validCard(card,identity)){
      card=findCard(anchor,identity);
      if(card)threadCardCache.set(anchor,{code:identity.code,card});
    }
    if(!validCard(card,identity)||visited.has(card))return;
    visited.add(card);
    if(threadsHomeFeedBrowsing()&&!card.closest('[role="dialog"],[aria-modal="true"]')){
      if(settings.fullMedia)bindThreadsHomeFeed(card,identity);
      return;
    }
    if(!settings.thumbnails)return;`,
    'Threads home-feed attach');

  src=replaceOnce(src,
    `    for(const anchor of pending)if(anchor.isConnected)attach(anchor,visited);
    if(viewerMayBeOpen())syncViewer();
    scheduleThumbLayout();`,
    `    for(const anchor of pending)if(anchor.isConnected)attach(anchor,visited);
    if(viewerMayBeOpen())syncViewer();
    if(threadsHomeFeedBrowsing()){clearThumbLayer();layoutThreadsHomeFeed();}
    else clearThreadsHomeFeed();
    scheduleThumbLayout();`,
    'Threads home-feed scan');

  src=replaceOnce(src,
    `    if(!top||!card.contains(top)||top.closest('header,nav,aside,[role="menu"],[role="dialog"],[aria-modal="true"]'))return null;
    const control=top.closest('button,[role="button"],a[href]');
    if(control&&!control.contains(node)&&!node.contains(control))return null;
    // The image/video may have a native transparent click layer above it.
    // Require its own media to be in the hit stack or contain the hit.
    if(!stack.includes(node)&&!node.contains(top)&&!top.contains(node))return null;`,
    `    if(!top||top.closest('header,nav,aside,[role="menu"],[role="dialog"],[aria-modal="true"]'))return null;
    // Threads can paint a page-level layout wrapper above the post. That
    // wrapper is outside the card, so keep the button when this media or
    // its player is still in the hit stack and the wrapper is not a control.
    const cardTop=stack.find(el=>!el.closest('.'+THUMB_LAYER)&&card.contains(el));
    if(!cardTop)return null;
    if(!card.contains(top)&&!top.contains(card)&&top.closest('button,[role="button"],a[href]'))return null;
    const control=cardTop.closest('button,[role="button"],a[href]');
    if(control&&!control.contains(node)&&!node.contains(control))return null;
    // The image/video may have a native transparent click layer above it.
    // Threads video players also sit beside the video, so accept that player.
    const playerSel='[aria-label="Video player"],[aria-label="影片播放器"],[aria-label="视频播放器"]';
    const player=node.closest(playerSel)||[...card.querySelectorAll(playerSel)].find(el=>{
      const p=el.getBoundingClientRect();
      const overlap=Math.max(0,Math.min(p.right,rect.right)-Math.max(p.left,rect.left))*Math.max(0,Math.min(p.bottom,rect.bottom)-Math.max(p.top,rect.top));
      return overlap>=Math.min(p.width*p.height,rect.width*rect.height)*0.5;
    });
    const mediaHit=stack.includes(node)||node.contains(cardTop)||cardTop.contains(node)||
      !!(player&&card.contains(player)&&(stack.includes(player)||player.contains(cardTop)||cardTop.contains(player)));
    if(!mediaHit)return null;`,
    'Threads video player hit test');

  src=replaceOnce(src,
    `    document.querySelectorAll('.' + BTN+',.mmd-runtime-notice').forEach(button => button.remove());
    stopViewerObservation();
    clearThumbLayer();`,
    `    document.querySelectorAll('.' + BTN+',.mmd-runtime-notice').forEach(button => button.remove());
    stopViewerObservation();
    clearThumbLayer();
    clearThreadsHomeFeed();`,
    'Threads home-feed copy capture');

  return src;
}

module.exports={applyHomeFeedPatch};
