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
    const short = a.length < b.length ? a : b, long = short === a ? b : a;
    if (short.length >= 4 && short.length / long.length >= 0.5 && long.includes(short)) return 0.8;
    if (a.length < 2 || b.length < 2) return 0;
    const A = bigrams(a), B = bigrams(b);
    let inter = 0;
    for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0);
    return (2 * inter) / (a.length + b.length - 2);
  };

  const state = { failed: false };

  const getJson = async (url, opts = {}) => {
    const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(5000) });
    if (!res.ok) { if (res.status !== 404) state.failed = true; return null; }
    return res.json();
  };

  const tryOMDB = async title => {
    for (const type of ['&type=series', '']) {
      try {
        const d = await getJson(`https://www.omdbapi.com/?t=${encodeURIComponent(title)}&apikey=${OMDB_KEY}${type}`);
        if (d?.Response === 'True' && d.Poster && d.Poster !== 'N/A' && similarity(title, d.Title) >= 0.6) return d.Poster;
      } catch (e) { state.failed = true; }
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
    } catch (e) { state.failed = true; }
    return null;
  };

  const hash = s => { let h = 5381; for (const c of s) h = ((h << 5) + h + c.codePointAt(0)) | 0; return Math.abs(h).toString(36); };

  const cacheKey = title => {
    const n = norm(title);
    return `_cover_${n.length > 60 ? `${n.slice(0, 60)}_${hash(n)}` : n}`;
  };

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
    state.failed = false;
    const url = (await tryOMDB(title)) || (await tryAniList(title)) || null;
    if (url || !state.failed) {
      entry = { url: url || '', ts: Date.now() };
      mem.set(key, entry);
      writeCache(key, url);
    }
    return url || domFallback || null;
  };

  return { fetchCover, similarity };
})();
