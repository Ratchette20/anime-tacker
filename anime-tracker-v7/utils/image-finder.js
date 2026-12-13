const JikanHelper = (() => {
  const OMDB_KEY = '6204fdc0';
  const HIT_TTL  = 14 * 86400000;
  const MISS_TTL = 86400000;
  const mem = new Map();

  const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]/gu, '');

  const bigrams = s => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
    return m;
  };

  const similarity = (a, b) => {
    a = norm(a); b = norm(b);
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a))) return 0.8;
    if (a.length < 2 || b.length < 2) return 0;
    const A = bigrams(a), B = bigrams(b);
    let inter = 0;
    for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0);
    return (2 * inter) / (a.length + b.length - 2);
  };

  const getJson = async (url, opts = {}) => {
    const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(5000) });
    return res.ok ? res.json() : null;
  };

  const tryOMDB = async title => {
    for (const type of ['&type=series', '']) {
      try {
        const d = await getJson(`https://www.omdbapi.com/?t=${encodeURIComponent(title)}&apikey=${OMDB_KEY}${type}`);
        if (d?.Response === 'True' && d.Poster && d.Poster !== 'N/A' && similarity(title, d.Title) >= 0.6) return d.Poster;
      } catch (e) {}
    }
    return null;
  };

  const tryAniList = async title => {
    try {
      const query = 'query($s:String){Media(search:$s,type:ANIME){coverImage{large medium}title{romaji english}}}';
      const d = await getJson('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables: { s: title } })
      });
      const media = d?.data?.Media;
      if (!media) return null;
      const names = [media.title?.romaji, media.title?.english].filter(Boolean);
      if (Math.max(0, ...names.map(n => similarity(title, n))) >= 0.6) return media.coverImage?.large || media.coverImage?.medium || null;
    } catch (e) {}
    return null;
  };

  const cacheKey = title => `_cover_${norm(title).slice(0, 80)}`;

  const readCache = key => new Promise(resolve => {
    try { chrome.storage.local.get([key], res => resolve(chrome.runtime.lastError ? null : (res[key] || null))); }
    catch (e) { resolve(null); }
  });

  const writeCache = (key, url) => {
    try { chrome.storage.local.set({ [key]: { url: url || '', ts: Date.now() } }); } catch (e) {}
  };

  const fetchCover = async (title, domFallback = null) => {
    if (!title) return domFallback || null;
    const key = cacheKey(title);
    let entry = mem.get(key) || await readCache(key);
    if (entry && Date.now() - entry.ts < (entry.url ? HIT_TTL : MISS_TTL)) {
      mem.set(key, entry);
      return entry.url || domFallback || null;
    }
    const url = (await tryOMDB(title)) || (await tryAniList(title)) || null;
    entry = { url: url || '', ts: Date.now() };
    mem.set(key, entry);
    writeCache(key, url);
    return url || domFallback || null;
  };

  return { fetchCover, similarity };
})();
