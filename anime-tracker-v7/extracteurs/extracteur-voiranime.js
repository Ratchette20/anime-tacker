const ExtractorVoiranime = (() => {
  const LANG_RX = /(?:^|[^a-z0-9])(vostfr|vf[1-5]?|voa|vo|va|vj)(?=$|[^a-z0-9])/i;
  const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
  const EP_PATTERNS = [
    /^(.*?)[\s\-–—:|]*(?:épisode|episode|ép\.?|ep\.?)\s*(\d{1,4})\b/i,
    /^(.*?)\s+[-–—]\s+(\d{1,4})(?=\s|$)/,
    /^(.*?)\s+(\d{1,4})\s+(?:vostfr|vf[1-5]?|voa|vo|va|vj)\b/i
  ];
  const BLOCKED = [/^\/?$/, /^\/page\//i, /\/search/i, /\/login/i, /\/register/i, /\/genre/i, /[?&]s=/i];

  const isTargetHost = () => {
    try { return /voir-?anime\./i.test(location.hostname); } catch (e) { return false; }
  };

  const isBlacklisted = () => BLOCKED.some(rx => rx.test(location.pathname + location.search));

  const waitForElement = (selector, timeout = 4000) => new Promise(resolve => {
    const found = document.querySelector(selector);
    if (found) return resolve(found);
    const obs = new MutationObserver(() => {
      const n = document.querySelector(selector);
      if (n) { obs.disconnect(); resolve(n); }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => { obs.disconnect(); resolve(null); }, timeout);
  });

  const cleanTitle = t => (t || '')
    .replace(/^\s*regarder\s+(gratuitement\s+)?/i, '')
    .replace(/\s*[-–—|]\s*voir-?anime.*$/i, '')
    .replace(/\s+(en\s+)?streaming\b.*$/i, '')
    .replace(/\s+en\s+hd\b.*$/i, '')
    .replace(/\(?\b(vostfr|vf[1-5]?|voa|vo|va|vj)\b\)?/gi, ' ')
    .replace(/[\s\-–—:|]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const splitSeason = raw => {
    const t = raw.trim();
    let m = t.match(/^(.+?)[\s:–-]+(?:saison|season)\s*(\d{1,2})$/i) || t.match(/^(.+?)\s+(\d{1,2})(?:st|nd|rd|th|e|ème)?\s+(?:saison|season)$/i);
    if (m) return { title: m[1].trim(), season: Number(m[2]) };
    m = t.match(/^(.+?)\s+S(\d{1,2})$/i);
    if (m) return { title: m[1].trim(), season: Number(m[2]) };
    m = t.match(/^(.+?)\s+(I{1,3}|IV|V|VI{0,3}|IX|X)$/);
    if (m && m[1].length > 2) return { title: m[1].trim(), season: ROMAN[m[2].toUpperCase()] || 1 };
    m = t.match(/^(.+?)\s+(\d{1,2})$/);
    if (m && Number(m[2]) <= 9 && m[1].length > 2) return { title: m[1].trim(), season: Number(m[2]) };
    return { title: t, season: 1 };
  };

  const parseText = raw => {
    const text = (raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const stripped = text.replace(/^\s*regarder\s+(gratuitement\s+)?/i, '').replace(/\s*[-–—|]\s*voir-?anime.*$/i, '');
    for (const rx of EP_PATTERNS) {
      const m = stripped.match(rx);
      if (!m) continue;
      const title = cleanTitle(m[1]);
      if (title) return { title, episode: Number(m[2]) };
    }
    return null;
  };

  const titleCase = s => s.replace(/\b[a-z]/g, c => c.toUpperCase());

  const parseSlug = () => {
    const segs = location.pathname.split('/').filter(Boolean);
    for (let i = segs.length - 1; i >= 0; i--) {
      const m = segs[i].match(/^(.*?)-(?:episode-|ep-)?(\d{1,4})(?:-(?:vostfr|vf[1-5]?|voa|vo|va|vj|fr))?(?:-.*)?$/i);
      if (!m || !m[1]) continue;
      const parent = segs[i - 1] && !/^(anime|animes|series|serie|watch|episode|episodes|streaming)$/i.test(segs[i - 1]) ? segs[i - 1] : '';
      const base = segs[i - 1] && /^(anime|animes|series|serie)$/i.test(segs[i - 2] || '') ? segs[i - 1] : (parent || m[1]);
      return { title: titleCase(base.replace(/-/g, ' ').trim()), episode: Number(m[2]) };
    }
    return null;
  };

  const detectLang = texts => {
    for (const t of texts) {
      const m = (t || '').match(LANG_RX);
      if (m) return m[1].toLowerCase();
    }
    return null;
  };

  const seasonFromTexts = texts => {
    for (const t of texts) {
      const m = (t || '').match(/(?:saison|season|\bs)[\s\-_]*(\d{1,2})\b/i);
      if (m) return Number(m[1]);
    }
    return null;
  };

  const extract = async () => {
    if (!isTargetHost() || isBlacklisted()) return null;
    await waitForElement('li.active, h1');
    await new Promise(r => setTimeout(r, 400));

    const activeText = document.querySelector('li.active')?.innerText || '';
    const h1 = document.querySelector('h1')?.innerText || '';
    const og = document.querySelector('meta[property="og:title"]')?.content || '';
    const docTitle = document.title || '';
    const slugText = decodeURIComponent(location.pathname);

    const parsed = parseText(activeText) || parseText(h1) || parseText(og) || parseText(docTitle) || parseSlug();
    if (!parsed) return null;
    const crumb = [...document.querySelectorAll('.breadcrumb li a')].filter(a => /\/anime\//.test(a.getAttribute('href') || '')).pop();
    const crumbTitle = crumb ? cleanTitle(crumb.textContent.replace(/\s+/g, ' ')) : '';
    if (crumbTitle) parsed.title = crumbTitle;
    const crumbText = crumb ? crumb.textContent : '';

    const { title, season: parsedSeason } = (() => {
      const s = splitSeason(parsed.title);
      return { title: s.title, season: s.season };
    })();
    const season = parsedSeason > 1 ? parsedSeason : (seasonFromTexts([slugText, h1, og]) || 1);
    const lang = detectLang([activeText, crumbText, h1, og, docTitle, slugText]);

    const domImage = document.querySelector('meta[property="og:image"]')?.content
      || document.querySelector('.summary_image img, .poster img, .thumb img')?.src || null;
    let image = domImage && !Helpers.looksLikeLogo(domImage) ? domImage : null;
    try { image = await JikanHelper.fetchCover(season > 1 ? `${title} ${season}` : title, image); } catch (e) {}

    return {
      title, image, episode: parsed.episode, season, lang,
      url: location.href, sourceSite: 'voiranime',
      totalEpisodes: null,
      isComplete: !!(title && parsed.episode !== null && lang)
    };
  };

  return { extract, isTargetHost };
})();
