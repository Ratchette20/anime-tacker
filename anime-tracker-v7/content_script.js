const ContentScript = (() => {
  let currentAnimeData = null;
  let lastSignature = null;
  let attempts = 0;
  let running = false;

  const selectExtractor = () => {
    const h = location.hostname.toLowerCase();
    if (h.includes('anime-sama'))              return ExtractorAnimeSama;
    if (h.includes('franime'))                 return ExtractorFranime;
    if (/voir-?anime/.test(h))                 return ExtractorVoiranime;
    if (h.includes('animationdigitalnetwork')) return ExtractorADN;
    if (h.includes('crunchyroll'))             return ExtractorCrunchyroll;
    return null;
  };

  const safeSend = (msg, cb) => {
    try {
      if (!chrome?.runtime?.id) return;
      chrome.runtime.sendMessage(msg, res => {
        if (chrome.runtime.lastError) return;
        if (cb) cb(res);
      });
    } catch (e) {}
  };

  const isValid = d => !!(d && d.title && (d.isFilm || (d.episode !== null && d.episode !== undefined)));

  const signature = () => `${location.href}|${document.querySelector('#selectEpisodes')?.value || ''}`;

  const maybeNotify = async (resume, data) => {
    if (!ResumeNotice.shouldShow(resume, data)) return;
    try {
      const { resumeNoticeEnabled } = await chrome.storage.local.get('resumeNoticeEnabled');
      if (resumeNoticeEnabled === false) return;
      const { currentUser } = await chrome.storage.local.get('currentUser');
      const key = currentUser?.uid ? `profile_${currentUser.uid}` : null;
      const profile = key ? (await chrome.storage.local.get(key))[key] : null;
      const theme = profile?.plan === 'premium' ? profile.theme : null;
      ResumeNotice.show({ episode: resume.episode, season: resume.season, lang: resume.lang, current: data.episode == null ? null : Number(data.episode), theme });
    } catch (e) {}
  };

  const processExtractedData = async extracted => {
    if (!isValid(extracted)) return false;
    currentAnimeData = { ...extracted, detectedAt: Date.now() };
    const imgTitle  = currentAnimeData.title;
    const imgSeason = currentAnimeData.isFilm ? 1 : (currentAnimeData.season || 1);
    await new Promise(resolve => {
      safeSend({ type: 'get-db-image', title: imgTitle, season: imgSeason }, res => {
        if (res?.image) currentAnimeData.image = res.image;
        else if (Helpers.looksLikeLogo(currentAnimeData.image))
          safeSend({ type: 'request-db-image', title: imgTitle, season: imgSeason, currentImage: currentAnimeData.image || '' });
        resolve();
      });
      setTimeout(resolve, 4000);
    });
    const data = currentAnimeData;
    safeSend({ type: 'save-anime', data }, res => maybeNotify(res?.resume, data));
    return true;
  };

  const run = async () => {
    if (running) return;
    const extractor = selectExtractor();
    if (!extractor || !extractor.isTargetHost()) return;
    running = true;
    const sig = signature();
    try {
      let extracted = null;
      try { extracted = await extractor.extract(); } catch (e) { console.warn('[Tracker] Extraction error:', e); }
      const ok = extracted ? await processExtractedData(extracted) : false;
      if (ok) { lastSignature = sig; attempts = 0; }
      else if (++attempts >= 3) { lastSignature = sig; attempts = 0; }
    } finally { running = false; }
  };

  const init = () => {
    run();
    const timer = setInterval(() => {
      if (!chrome?.runtime?.id) { clearInterval(timer); return; }
      if (!running && signature() !== lastSignature) run();
    }, 2000);
  };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'get-current-anime') sendResponse({ data: currentAnimeData });
  });

  return { init };
})();

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => ContentScript.init());
else ContentScript.init();
