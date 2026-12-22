  const isInstagramHost=/^(?:www\.)?instagram\.com$/i.test(location.hostname);
  const isFacebookHost=/^(?:www\.)?facebook\.com$/i.test(location.hostname);
  try{igEarlyCapture.install(typeof unsafeWindow!=='undefined'?unsafeWindow:window);}catch(_){}
  function bootMetaMedia(){
    registerSettings();applyMediaPreferences();
    if(isInstagramHost)initInstagram();
    else if(isFacebookHost)initFacebook();
    else initThreads();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bootMetaMedia,{once:true});
  else bootMetaMedia();
})();
