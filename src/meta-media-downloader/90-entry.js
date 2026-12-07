  registerSettings();applyMediaPreferences();
  if (/^(?:www\.)?instagram\.com$/i.test(location.hostname)) initInstagram();
  else initThreads();
})();
