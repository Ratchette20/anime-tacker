const Helpers = (() => {
  const LOGOS = {
    'anime-sama': 'images/anime-sama.jpg',
    franime:      'images/franime.jpg',
    voiranime:    'images/voiranime.jpg',
    adn:          'images/adn.jpg',
    crunchyroll:  'images/crunchyroll.jpg'
  };

  const NAMES = {
    'anime-sama': 'Anime-Sama',
    franime:      'FRAnime',
    voiranime:    'Voir-Anime',
    adn:          'ADN',
    crunchyroll:  'Crunchyroll'
  };

  const DOMAIN_IDS = { 'anime-sama': 'anime-sama', voiranime: 'voir-anime' };

  const LANGS = {
    vf: 'VF', vf1: 'VF1', vf2: 'VF2', vf3: 'VF3', vf4: 'VF4', vf5: 'VF5',
    vostfr: 'VOSTFR', vo: 'VO', vj: 'VJ', voa: 'VOA', va: 'VA', 'vf-quad': 'VF Quad', default: '?'
  };

  const looksLikeLogo = url => {
    if (!url) return true;
    const low = url.toLowerCase();
    return low.includes('logo') || low.includes('favicon') || low.includes('brand') || low.includes('placeholder');
  };

  const normHost = h => (h || '').toLowerCase().replace(/^www\./, '');

  const urlHost = url => {
    try { return normHost(new URL(url).hostname); } catch (e) { return ''; }
  };

  const siteKey = host => {
    const h = normHost(host);
    if (h.includes('anime-sama')) return 'anime-sama';
    if (h.includes('voir-anime') || h.includes('voiranime')) return 'voiranime';
    if (h.includes('franime')) return 'franime';
    if (h.includes('animationdigitalnetwork')) return 'adn';
    if (h.includes('crunchyroll')) return 'crunchyroll';
    return '';
  };

  const siteName = key => NAMES[key] || '';

  const siteLogoUrl = key => chrome.runtime.getURL(LOGOS[key] || 'images/placeholder.jpg');

  const getLangLabel = lang => LANGS[lang] || (lang ? lang.toUpperCase() : '');

  const rebaseUrl = (url, host) => {
    try {
      const u = new URL(url);
      const key = siteKey(u.hostname);
      if (!DOMAIN_IDS[key] || siteKey(host) !== key || normHost(u.hostname) === normHost(host)) return url;
      u.hostname = normHost(host);
      return u.toString();
    } catch (e) { return url; }
  };

  const rehostUrl = (url, domains) => {
    const id = DOMAIN_IDS[siteKey(urlHost(url))];
    const domain = id && domains && domains[id];
    return domain ? rebaseUrl(url, domain) : url;
  };

  const relativeTime = ts => {
    if (!ts) return '';
    const diff = Date.now() - ts;
    const min = Math.floor(diff / 60000);
    if (min < 1) return "à l'instant";
    if (min < 60) return `il y a ${min} min`;
    const h = Math.floor(min / 60);
    if (h < 24) return `il y a ${h} h`;
    const d = Math.floor(h / 24);
    if (d === 1) return 'hier';
    if (d < 30) return `il y a ${d} j`;
    return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: d > 330 ? 'numeric' : undefined });
  };

  const fullDate = ts => ts
    ? new Date(ts).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';

  return { looksLikeLogo, normHost, urlHost, siteKey, siteName, siteLogoUrl, getLangLabel, rebaseUrl, rehostUrl, relativeTime, fullDate, DOMAIN_IDS };
})();
