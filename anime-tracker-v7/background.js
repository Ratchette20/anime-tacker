importScripts('config.js', 'utils/helpers.js', 'utils/theme.js');

const FIREBASE_API_KEY = Config.FIREBASE_CONFIG.apiKey;
const FIREBASE_PROJECT = Config.FIREBASE_CONFIG.projectId;
const DB        = `projects/${FIREBASE_PROJECT}/databases/(default)/documents`;
const FS        = `https://firestore.googleapis.com/v1/${DB}`;
const AUTH_URL  = 'https://identitytoolkit.googleapis.com/v1/accounts';
const TOKEN_URL = 'https://securetoken.googleapis.com/v1/token';

const USER_COL   = 'user';
const IMG_GLOBAL = 'image/globale/items';
const IMG_REPORT = 'image/signalee/items';
const URL_COL    = 'url';
const OLD_COL    = 'users_anime';

const SCHEMA_VERSION  = 3;
const SYNC_EVERY_MS   = 30 * 60 * 1000;
const IMG_CACHE_MS    = 10 * 60 * 1000;
const IMG_REQUEST_MS  = 24 * 60 * 60 * 1000;
const IMG_UPLOAD_MS   = 7 * 24 * 60 * 60 * 1000;
const REDIRECT_SITES  = ['anime-sama', 'voir-anime'];
const DEFAULT_DOMAINS = { 'anime-sama': 'anime-sama.to', 'voir-anime': 'voiranime.cx' };
const SITE_PREFIX     = { 'anime-sama': 'anime-sama', 'voir-anime': 'voir-?anime' };

const S = v => ({ stringValue: String(v ?? '') });
const I = v => ({ integerValue: String(Math.trunc(Number(v) || 0)) });
const B = v => ({ booleanValue: !!v });

let _chain = Promise.resolve();
const locked = fn => { const p = _chain.then(fn, fn); _chain = p.catch(() => {}); return p; };

const withKey = url => `${url}${url.includes('?') ? '&' : '?'}key=${FIREBASE_API_KEY}`;
const mask = fields => fields.map(f => `updateMask.fieldPaths=${f}`).join('&');

const pubFetch = (url, body, method) => fetch(withKey(url), {
  method: method || (body ? 'PATCH' : 'GET'),
  headers: body ? { 'Content-Type': 'application/json' } : undefined,
  body: body ? JSON.stringify(body) : undefined
});

const getLocal = keys => chrome.storage.local.get(keys);

function hashStr(s) { let h = 5381; for (const c of s) h = ((h << 5) + h + c.charCodeAt(0)) | 0; return Math.abs(h).toString(36); }

function titleToKey(title, season) {
  const raw = (title || '').toLowerCase().trim();
  let base = raw.replace(/\s+/g, '_').replace(/[^\w]/g, '').slice(0, 100);
  if (!base && raw) base = 't' + hashStr(raw);
  return season && season > 1 ? `${base}_s${season}` : base;
}

function slug(s) {
  const raw = (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  let b = raw.replace(/\s+/g, '_').replace(/[^\w]/g, '').slice(0, 100);
  if (!b && raw) b = 't' + hashStr(raw);
  return b;
}

function animeKey(meta) {
  const b = slug(meta.baseTitle);
  if (!b) return '';
  if (meta.isFilm) return `${b}__${slug(meta.filmTitle) || 'film'}`;
  return meta.season > 1 ? `${b}_s${meta.season}` : b;
}

function metaFromData(data) {
  if (data.isFilm) {
    const base = (data.animeTitle || (data.title || '').split(' — ')[0]).trim();
    return { baseTitle: base, season: null, isFilm: true, filmTitle: (data.filmTitle || 'Film').trim() };
  }
  return { baseTitle: (data.title || '').trim(), season: Number(data.season) || 1, isFilm: false, filmTitle: null };
}

const maxEp = eps => Math.max(0, ...Object.values(eps || {}).map(d => d.episode || 0));
const imageKeyTitle  = r => r.isFilm ? `${r.baseTitle} — ${r.filmTitle || 'Film'}` : r.baseTitle;
const imageKeySeason = r => r.isFilm ? 1 : (r.season || 1);
const imageKeyOf     = r => titleToKey(imageKeyTitle(r), imageKeySeason(r));

function statsOf(items) {
  const list = Object.values(items || {});
  return {
    totalAnimes: new Set(list.map(r => (r.baseTitle || '').toLowerCase())).size,
    totalEpisodes: list.reduce((s, r) => s + (r.isFilm ? 0 : maxEp(r.episodes)), 0)
  };
}

function mergeRecords(a, b, { imageFrom = 'a' } = {}) {
  if (!a) return b;
  if (!b) return a;
  const episodes = { ...(a.episodes || {}) };
  for (const [lang, d] of Object.entries(b.episodes || {})) {
    const x = episodes[lang];
    const de = d.episode || 0, xe = x?.episode || 0;
    if (!x || de > xe || (de === xe && (d.lastSeen || 0) > (x.lastSeen || 0))) episodes[lang] = { ...(x || {}), ...d };
    else episodes[lang] = { ...x, lastSeen: Math.max(x.lastSeen || 0, d.lastSeen || 0) };
  }
  const newer  = (b.lastSeen || 0) > (a.lastSeen || 0) ? b : a;
  const totals = [a.totalEpisodes, b.totalEpisodes].filter(t => t != null);
  const imgs   = imageFrom === 'b' ? [b.image, a.image] : [a.image, b.image];
  return {
    ...a,
    title: newer.baseTitle || a.baseTitle, baseTitle: newer.baseTitle || a.baseTitle,
    filmTitle: a.filmTitle || b.filmTitle || null,
    image: imgs.find(Boolean) || '',
    sourceSite: newer.sourceSite || a.sourceSite || b.sourceSite || '',
    lastSeen: Math.max(a.lastSeen || 0, b.lastSeen || 0),
    totalEpisodes: totals.length ? Math.max(...totals) : null,
    episodes
  };
}

function parseLegacy(key, it) {
  if (it.isFilm || key.includes(' — ')) {
    const [b, ...rest] = key.split(' — ');
    const ft = Object.values(it.episodes || {}).find(e => e.filmTitle)?.filmTitle || rest[0] || 'Film';
    return { baseTitle: b.trim(), season: null, isFilm: true, filmTitle: ft };
  }
  const m = key.match(/^(.*?)\s+S(\d+)$/);
  if (m && Number(m[2]) > 1) return { baseTitle: m[1].trim(), season: Number(m[2]), isFilm: false, filmTitle: null };
  return { baseTitle: key.trim(), season: 1, isFilm: false, filmTitle: null };
}

function normEpisodes(eps, site) {
  const out = {};
  for (const [k, d] of Object.entries(eps || {})) {
    const s = d.site || site || Helpers.siteKey(Helpers.urlHost(d.url)) || 'unknown';
    const key = k.includes('__') ? k : `${s}__${k}`;
    const e = { ...d, site: key.split('__')[0] };
    const x = out[key];
    if (!x || (e.episode || 0) > (x.episode || 0) || ((e.episode || 0) === (x.episode || 0) && (e.lastSeen || 0) > (x.lastSeen || 0))) out[key] = e;
  }
  return out;
}

function migrateLocal(items) {
  const out = {};
  for (const [k, it] of Object.entries(items || {})) {
    if (!it || typeof it !== 'object') continue;
    const meta = (it.baseTitle && it.key)
      ? { baseTitle: it.baseTitle, season: it.season ?? null, isFilm: !!it.isFilm, filmTitle: it.filmTitle || null }
      : parseLegacy(k, it);
    const key = animeKey(meta);
    if (!key) continue;
    out[key] = mergeRecords(out[key], { ...it, ...meta, title: meta.baseTitle, key, episodes: normEpisodes(it.episodes, it.sourceSite), image: it.image || '' });
  }
  return out;
}

function docToRecord(doc) {
  const f = doc.fields || {};
  const docId = doc.name.split('/').pop();
  const str = k => f[k]?.stringValue || '';
  const int = (k, d = 0) => parseInt(f[k]?.integerValue ?? d, 10) || d;
  const isFilm = !!f.isFilm?.booleanValue;
  const episodes = {};
  for (const k of Object.keys(f)) {
    const m = k.match(/^ep_(.+)_episode$/);
    if (!m) continue;
    const lang = m[1];
    episodes[lang] = { episode: int(k), season: int(`ep_${lang}_season`, 1), url: str(`ep_${lang}_url`), lastSeen: int(`ep_${lang}_lastSeen`), isFilm };
  }
  const isNew = int('schemaVersion') >= 2;
  let baseTitle = str('title'), filmTitle = str('filmTitle') || null, season = null;
  if (isFilm) {
    if (!isNew) { const p = baseTitle.split(' — '); baseTitle = p[0]; filmTitle = filmTitle || p[1] || 'Film'; }
  } else {
    season = isNew ? int('season', 1) : (Object.values(episodes)[0]?.season || 1);
  }
  const meta = { baseTitle: baseTitle.trim(), season, isFilm, filmTitle };
  return {
    ...meta, key: animeKey(meta), title: meta.baseTitle, docId, legacy: int('schemaVersion') < SCHEMA_VERSION,
    image: str('image'), sourceSite: str('sourceSite'), lastSeen: int('lastSeen'),
    totalEpisodes: f.totalEpisodes ? (int('totalEpisodes') || null) : null, episodes: normEpisodes(episodes, str('sourceSite'))
  };
}

function recordToFields(r) {
  const f = {
    schemaVersion: I(SCHEMA_VERSION),
    key:        S(r.key),
    title:      S(r.baseTitle),
    isFilm:     B(r.isFilm),
    image:      S(r.image),
    sourceSite: S(r.sourceSite),
    lastSeen:   I(r.lastSeen || Date.now()),
    maxEpisode: I(maxEp(r.episodes)),
    langs:      { arrayValue: { values: Object.keys(r.episodes || {}).map(S) } }
  };
  if (r.isFilm) f.filmTitle = S(r.filmTitle || 'Film');
  else f.season = I(r.season || 1);
  if (r.totalEpisodes != null) f.totalEpisodes = I(r.totalEpisodes);
  for (const [lang, d] of Object.entries(r.episodes || {})) {
    f[`ep_${lang}_episode`]  = I(d.episode ?? 0);
    f[`ep_${lang}_season`]   = I(d.season ?? r.season ?? 1);
    f[`ep_${lang}_url`]      = S(d.url);
    f[`ep_${lang}_lastSeen`] = I(d.lastSeen || Date.now());
  }
  return f;
}

function docToProfile(doc) {
  const f = doc.fields || {};
  return {
    displayName: f.displayName?.stringValue || '',
    plan: f.plan?.stringValue === 'premium' ? 'premium' : 'free',
    createdAt: parseInt(f.createdAt?.integerValue || 0, 10) || 0,
    theme: Theme.fromFields(f.theme),
    totalAnimes: parseInt(f.totalAnimes?.integerValue || 0, 10) || 0,
    totalEpisodes: parseInt(f.totalEpisodes?.integerValue || 0, 10) || 0
  };
}

function getTokenEntry(uid) {
  return new Promise(r => {
    chrome.storage.local.get(['authTokens', 'authUser', 'authToken'], res => {
      const t = res.authTokens || {};
      if (t[uid]) return r(t[uid]);
      if (res.authUser?.uid === uid && res.authToken) {
        t[uid] = { user: res.authUser, token: res.authToken };
        chrome.storage.local.set({ authTokens: t });
        return r(t[uid]);
      }
      r(null);
    });
  });
}

async function setTokenEntry(uid, entry) {
  const { authTokens = {} } = await getLocal('authTokens');
  authTokens[uid] = entry;
  await chrome.storage.local.set({ authTokens });
}

async function saveToken(user, token, refresh, expiresIn) {
  await setTokenEntry(user.uid, { user, token, refreshToken: refresh || null, expiresAt: Date.now() + Number(expiresIn || 3600) * 1000 });
  await chrome.storage.local.set({ currentUser: user });
}

async function refreshToken(uid) {
  const e = await getTokenEntry(uid);
  if (!e?.refreshToken) return null;
  try {
    const res = await fetch(`${TOKEN_URL}?key=${FIREBASE_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(e.refreshToken)}`
    });
    const d = await res.json();
    if (!res.ok) return null;
    const entry = { ...e, token: d.id_token, refreshToken: d.refresh_token || e.refreshToken, expiresAt: Date.now() + Number(d.expires_in || 3600) * 1000 };
    await setTokenEntry(uid, entry);
    return entry.token;
  } catch (err) { return null; }
}

async function getValidToken(uid) {
  const e = await getTokenEntry(uid);
  if (!e) return null;
  if (e.refreshToken && e.expiresAt && Date.now() > e.expiresAt - 120000) return (await refreshToken(uid)) || e.token;
  return e.token;
}

async function authFetch(uid, url, opts = {}, retry = true) {
  const token = await getValidToken(uid);
  if (!token) throw new Error('Non authentifié');
  const res = await fetch(withKey(url), {
    method: opts.method || 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  if (res.status === 401 && retry) {
    if (await refreshToken(uid)) return authFetch(uid, url, opts, false);
    throw new Error('Session expirée, reconnecte-toi');
  }
  return res;
}

async function getCurrentAuth() {
  const { currentUser: cu } = await getLocal('currentUser');
  if (!cu?.uid) return { user: null, token: null };
  const e = await getTokenEntry(cu.uid);
  return { user: cu, token: e?.token || null };
}

async function accountCreatedAt(uid) {
  try {
    const token = await getValidToken(uid);
    const res = await fetch(`${AUTH_URL}:lookup?key=${FIREBASE_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token })
    });
    const d = await res.json();
    return parseInt(d.users?.[0]?.createdAt || 0, 10) || 0;
  } catch (e) { return 0; }
}

async function ensureProfile(user) {
  const url = `${FS}/${USER_COL}/${user.uid}`;
  const now = Date.now();
  try {
    const r = await authFetch(user.uid, url);
    let profile;
    if (r.status === 404) {
      const createdAt = (await accountCreatedAt(user.uid)) || now;
      const w = await authFetch(user.uid, url, { method: 'PATCH', body: { fields: {
        displayName: S(user.displayName), email: S(user.email), plan: S('free'), createdAt: I(createdAt),
        totalAnimes: I(0), totalEpisodes: I(0), updatedAt: I(now)
      } } });
      if (!w.ok) return null;
      profile = { displayName: user.displayName || '', plan: 'free', createdAt, theme: Theme.sanitize({}), totalAnimes: 0, totalEpisodes: 0 };
    } else if (r.ok) {
      profile = docToProfile(await r.json());
      const displayName = user.displayName || profile.displayName;
      const fields = { displayName: S(displayName), email: S(user.email), updatedAt: I(now) };
      const fieldMask = ['displayName', 'email', 'updatedAt'];
      if (!profile.createdAt) {
        profile.createdAt = (await accountCreatedAt(user.uid)) || now;
        fields.createdAt = I(profile.createdAt);
        fieldMask.push('createdAt');
      }
      await authFetch(user.uid, `${url}?${mask(fieldMask)}`, { method: 'PATCH', body: { fields } });
      profile.displayName = displayName;
    } else return null;
    await chrome.storage.local.set({ [`profile_${user.uid}`]: profile });
    ensureUserTemplates(user.uid).catch(() => {});
    return profile;
  } catch (e) { return null; }
}

async function refreshProfile() {
  const { currentUser: u } = await getLocal('currentUser');
  if (!u?.uid || u.isLocal) return { ok: false };
  try {
    const r = await authFetch(u.uid, `${FS}/${USER_COL}/${u.uid}`);
    if (!r.ok) return { ok: false };
    await chrome.storage.local.set({ [`profile_${u.uid}`]: docToProfile(await r.json()) });
    return { ok: true };
  } catch (e) { return { ok: false }; }
}

async function pushStats(uid, items) {
  const s = statsOf(items);
  const pk = `profile_${uid}`;
  const p = (await getLocal(pk))[pk];
  if (!p || (p.totalAnimes === s.totalAnimes && p.totalEpisodes === s.totalEpisodes)) return;
  const r = await authFetch(uid, `${FS}/${USER_COL}/${uid}?${mask(['totalAnimes', 'totalEpisodes', 'updatedAt'])}`, {
    method: 'PATCH', body: { fields: { totalAnimes: I(s.totalAnimes), totalEpisodes: I(s.totalEpisodes), updatedAt: I(Date.now()) } }
  });
  if (r.ok) await chrome.storage.local.set({ [pk]: { ...p, ...s } });
}

async function firebaseLogin(email, password) {
  const res = await fetch(`${AUTH_URL}:signInWithPassword?key=${FIREBASE_API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const d = await res.json();
  if (!res.ok) throw new Error(d.error?.message || 'Erreur de connexion');
  const user = { uid: d.localId, email: d.email, displayName: d.displayName || '' };
  await saveToken(user, d.idToken, d.refreshToken, d.expiresIn);
  return { success: true, user, token: d.idToken };
}

async function firebaseRegister(email, password, displayName) {
  const res = await fetch(`${AUTH_URL}:signUp?key=${FIREBASE_API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, displayName: displayName || '', returnSecureToken: true })
  });
  const d = await res.json();
  if (!res.ok) throw new Error(d.error?.message || "Erreur d'inscription");
  const user = { uid: d.localId, email: d.email, displayName: displayName || '' };
  await saveToken(user, d.idToken, d.refreshToken, d.expiresIn);
  await ensureProfile(user);
  return { success: true, user, token: d.idToken };
}

async function firebaseResetPassword(email) {
  const res = await fetch(`${AUTH_URL}:sendOobCode?key=${FIREBASE_API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestType: 'PASSWORD_RESET', email })
  });
  const d = await res.json();
  if (!res.ok) throw new Error(d.error?.message || 'Erreur de réinitialisation');
  return { success: true };
}

const cleanDomain = (site, raw) => {
  const d = String(raw || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  return new RegExp(`^${SITE_PREFIX[site]}\\.[a-z]{2,24}$`).test(d) ? d : '';
};

async function loadDomains() {
  return (await getLocal('siteDomains')).siteDomains || null;
}

async function fetchUrlSite() {
  try {
    const res = await pubFetch(`${FS}/${URL_COL}`);
    if (!res.ok) return null;
    const domains = {};
    const seen = new Set();
    for (const doc of (await res.json()).documents || []) {
      const site = doc.name.split('/').pop();
      seen.add(site);
      const domain = cleanDomain(site, doc.fields?.domain?.stringValue);
      if (REDIRECT_SITES.includes(site) && domain) domains[site] = domain;
    }
    for (const site of REDIRECT_SITES) {
      if (seen.has(site)) continue;
      domains[site] = DEFAULT_DOMAINS[site];
      pubFetch(`${FS}/${URL_COL}/${site}?currentDocument.exists=false`, { fields: { domain: S(DEFAULT_DOMAINS[site]), updatedAt: I(Date.now()) } }).catch(() => {});
    }
    await chrome.storage.local.set({ siteDomains: domains });
    return domains;
  } catch (e) { return null; }
}

async function refreshRedirect(domains) {
  const { urlRedirectEnabled } = await getLocal('urlRedirectEnabled');
  const enabled = urlRedirectEnabled !== false;
  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets(
      enabled ? { enableRulesetIds: ['ruleset_redirect'] } : { disableRulesetIds: ['ruleset_redirect'] });
    if (enabled && !domains) return;
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const addRules = [];
    if (enabled) {
      let id = 100;
      for (const site of REDIRECT_SITES) {
        const domain = domains[site];
        if (!domain) continue;
        addRules.push({ id: id++, priority: 10, action: { type: 'allow' },
          condition: { regexFilter: `^https?:\\/\\/(www\\.)?${domain.replace(/\./g, '\\.')}(\\/.*)?$`, resourceTypes: ['main_frame'] } });
        addRules.push({ id: id++, priority: 8,
          action: { type: 'redirect', redirect: { regexSubstitution: `https://${domain}\\2` } },
          condition: { regexFilter: `^https?:\\/\\/(www\\.)?${SITE_PREFIX[site]}\\.[^\\/]+(\\/.*)$`, resourceTypes: ['main_frame'] } });
      }
    }
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: existing.map(r => r.id), addRules });
  } catch (e) { console.warn('[BG] Redirect rules error:', e.message); }
}

async function getDbImage(title, season = 1, force = false) {
  if (!title) return null;
  const key = titleToKey(title, season);
  if (!key) return null;
  const ck = `_imgcache_${key}`;
  if (!force) {
    const cached = (await getLocal(ck))[ck];
    if (cached && Date.now() - cached.ts < IMG_CACHE_MS) return cached.image || null;
  }
  try {
    const res = await pubFetch(`${FS}/${IMG_GLOBAL}/${key}`);
    const image = res.ok ? ((await res.json()).fields?.image?.stringValue || null) : null;
    if (res.ok || res.status === 404) chrome.storage.local.set({ [ck]: { image, ts: Date.now() } });
    return image;
  } catch (e) { return null; }
}

async function applyImageUpdates(updates) {
  const keys = Object.keys(updates);
  if (!keys.length) return;
  const cache = {};
  for (const k of keys) cache[`_imgcache_${k}`] = { image: updates[k], ts: Date.now() };
  await chrome.storage.local.set(cache);
  const { currentUser: u } = await getLocal('currentUser');
  if (!u?.uid) return;
  const itemsKey = `items_${u.uid}`;
  await locked(async () => {
    const items = (await getLocal([itemsKey]))[itemsKey];
    if (!items) return;
    let dirty = false;
    for (const r of Object.values(items)) {
      const img = updates[imageKeyOf(r)];
      if (img && r.image !== img) { r.image = img; dirty = true; }
    }
    if (dirty) await chrome.storage.local.set({ [itemsKey]: items });
  });
}

let polling = false;

async function pollImages() {
  if (polling) return { skipped: true };
  polling = true;
  try {
    const { imgWatermark } = await getLocal('imgWatermark');
    if (!imgWatermark) { await chrome.storage.local.set({ imgWatermark: Date.now() }); return { changed: 0 }; }
    let mark = imgWatermark;
    const updates = {};
    for (let page = 0; page < 5; page++) {
      const res = await pubFetch(`${FS}/image/globale:runQuery`, { structuredQuery: {
        from: [{ collectionId: 'items' }],
        where: { fieldFilter: { field: { fieldPath: 'updatedAt' }, op: 'GREATER_THAN', value: { integerValue: String(mark) } } },
        orderBy: [{ field: { fieldPath: 'updatedAt' }, direction: 'ASCENDING' }],
        limit: 200
      } }, 'POST');
      if (!res.ok) break;
      const rows = (await res.json()).filter(r => r.document);
      for (const r of rows) {
        const f = r.document.fields || {};
        const img = f.image?.stringValue;
        const ts = parseInt(f.updatedAt?.integerValue || 0, 10) || 0;
        if (img) updates[r.document.name.split('/').pop()] = img;
        if (ts > mark) mark = ts;
      }
      if (rows.length < 200) break;
    }
    await applyImageUpdates(updates);
    if (mark !== imgWatermark) await chrome.storage.local.set({ imgWatermark: mark });
    return { changed: Object.keys(updates).length };
  } catch (e) { return { changed: 0 }; }
  finally { polling = false; }
}

async function batchGetImages(keys) {
  const out = {};
  for (let i = 0; i < keys.length; i += 100) {
    const chunk = keys.slice(i, i + 100);
    try {
      const res = await pubFetch(`${FS}:batchGet`, { documents: chunk.map(k => `${DB}/${IMG_GLOBAL}/${k}`) }, 'POST');
      if (!res.ok) continue;
      const found = {};
      for (const row of await res.json()) {
        if (!row.found) continue;
        const img = row.found.fields?.image?.stringValue;
        if (img) found[row.found.name.split('/').pop()] = img;
      }
      const cache = {};
      for (const k of chunk) cache[`_imgcache_${k}`] = { image: found[k] || null, ts: Date.now() };
      await chrome.storage.local.set(cache);
      Object.assign(out, found);
    } catch (e) {}
  }
  return out;
}

async function bumpImageReport(title, season, currentImage, reason) {
  const key = titleToKey(title, season);
  if (!key) return false;
  const path = `${FS}/${IMG_REPORT}/${key}`;
  const now = Date.now();
  const check = await pubFetch(path);
  let res;
  if (check.ok) {
    const f = (await check.json()).fields || {};
    const fields = { requestCount: I((parseInt(f.requestCount?.integerValue, 10) || 0) + 1), lastRequestAt: I(now) };
    const fieldMask = ['requestCount', 'lastRequestAt'];
    if (reason === 'wrong') {
      Object.assign(fields, { reason: S('wrong'), currentImage: S(currentImage), status: S('pending') });
      fieldMask.push('reason', 'currentImage', 'status');
    }
    res = await pubFetch(`${path}?${mask(fieldMask)}`, { fields });
  } else if (check.status !== 404) {
    return false;
  } else {
    res = await pubFetch(path, { fields: {
      title: S(title), season: I(season), currentImage: S(currentImage), reason: S(reason), status: S('pending'),
      requestCount: I(1), requestedAt: I(now), lastRequestAt: I(now)
    } });
  }
  return res.ok;
}

async function requestDbImage(title, season, currentImage) {
  const key = titleToKey(title, season);
  if (!key) return;
  const tk = `_imgreq_${key}`;
  const last = (await getLocal(tk))[tk];
  if (last && Date.now() - last < IMG_REQUEST_MS) return;
  await chrome.storage.local.set({ [tk]: Date.now() });
  await bumpImageReport(title, season, currentImage, 'missing').catch(() => {});
}

async function autoUploadAnimeSamaImage(title, season, image) {
  if (!title || !image || Helpers.looksLikeLogo(image) || !/^https:\/\//.test(image)) return;
  const key = titleToKey(title, season);
  if (!key) return;
  const tk = `_imgup_${key}`;
  const last = (await getLocal(tk))[tk];
  if (last && Date.now() - last < IMG_UPLOAD_MS) return;
  await chrome.storage.local.set({ [tk]: Date.now() });
  try {
    await pubFetch(`${FS}/${IMG_GLOBAL}/${key}?currentDocument.exists=false`, { fields: {
      title: S(title), season: I(season), image: S(image), autoSource: S('anime-sama'), uploadedAt: I(Date.now()), updatedAt: I(Date.now())
    } });
    chrome.storage.local.remove([`_imgcache_${key}`]);
  } catch (e) {}
}

async function logSignalement(type, data) {
  const { user } = await getCurrentAuth();
  if (!user?.uid || user.isLocal) return false;
  try {
    const r = await authFetch(user.uid, `${FS}/${USER_COL}/${user.uid}/signalements/${Date.now()}`, { method: 'PATCH', body: { fields: {
      type: S(type), title: S(data.title), season: I(data.season), details: S(data.details),
      imageKey: S(data.imageKey), currentImage: S(data.currentImage), status: S('pending'), createdAt: I(Date.now())
    } } });
    return r.ok;
  } catch (e) { return false; }
}

async function reportImageDb(title, season, currentImage) {
  if (!title) return { success: false, error: 'Titre manquant' };
  try {
    const ok = await bumpImageReport(title, season, currentImage || '', 'wrong');
    if (!ok) return { success: false, error: "Le signalement n'a pas pu être envoyé" };
    logSignalement('image', { title, season, details: '', imageKey: titleToKey(title, season), currentImage: currentImage || '' });
    return { success: true };
  } catch (e) { return { success: false, error: e.message }; }
}

async function reportIssue(title, season, details) {
  const { user } = await getCurrentAuth();
  if (!user?.uid || user.isLocal) return { success: false, error: 'Connecte-toi avec un compte pour envoyer ce signalement' };
  const ok = await logSignalement('issue', { title, season, details, imageKey: titleToKey(title, season), currentImage: '' });
  return ok ? { success: true } : { success: false, error: "Le signalement n'a pas pu être envoyé" };
}

async function listDocs(uid, collectionUrl) {
  const out = [];
  let pageToken = '';
  do {
    const r = await authFetch(uid, `${collectionUrl}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
    if (r.status === 404) break;
    if (!r.ok) throw new Error(`Erreur de synchronisation (${r.status})`);
    const j = await r.json();
    out.push(...(j.documents || []));
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}

async function writeRecord(uid, rec) {
  const r = await authFetch(uid, `${FS}/${USER_COL}/${uid}/animes/${rec.key}`, { method: 'PATCH', body: { fields: recordToFields(rec) } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error?.message || 'Erreur Firestore');
}

async function pushRecord(uid, rec) {
  let merged = rec;
  const r = await authFetch(uid, `${FS}/${USER_COL}/${uid}/animes/${rec.key}`);
  if (r.ok) merged = mergeRecords(rec, docToRecord(await r.json()));
  else if (r.status !== 404) throw new Error(`Firestore ${r.status}`);
  await writeRecord(uid, merged);
  return merged;
}

function pickResume(prev, epKey, site) {
  const eps = prev?.episodes || {};
  let key = epKey, d = eps[epKey];
  if (!d) {
    const entries = Object.entries(eps).filter(([k]) => k.startsWith(`${site}__`));
    if (!entries.length) return null;
    [key, d] = entries.reduce((a, b) => (a[1].lastSeen || 0) >= (b[1].lastSeen || 0) ? a : b);
  }
  return { lang: key.split('__')[1], episode: d.episode || 0, season: d.season || 1, url: d.url || '', lastSeen: d.lastSeen || 0 };
}

function applyView(prev, data, meta, key) {
  const host  = Helpers.urlHost(data.url);
  const site  = data.sourceSite || Helpers.siteKey(host) || 'unknown';
  const lang  = data.lang || 'default';
  const epKey = `${site}__${lang}`;
  const resume = pickResume(prev, epKey, site);
  const eps   = { ...(prev?.episodes || {}) };
  const prevD = eps[epKey];
  const newEp = data.episode != null ? Number(data.episode) : null;
  const now   = Date.now();
  let status;
  if (!prevD || (newEp !== null && newEp > (prevD.episode || 0))) {
    eps[epKey] = { site, lang, season: meta.season ?? 1, episode: newEp ?? (prevD?.episode ?? 0), isFilm: meta.isFilm, filmTitle: meta.filmTitle, lastSeen: now, url: data.url };
    status = 'saved';
  } else {
    eps[epKey] = { ...prevD, site, lang, lastSeen: now, url: newEp === prevD.episode ? data.url : prevD.url };
    status = 'updated';
  }
  for (const [l, d] of Object.entries(eps)) {
    const url = Helpers.rebaseUrl(d.url, host);
    if (url !== d.url) eps[l] = { ...d, url };
  }
  const newTotal = data.totalEpisodes != null ? Number(data.totalEpisodes) : null;
  const totals = [prev?.totalEpisodes, newTotal].filter(t => t != null);
  return {
    status, resume,
    record: {
      ...(prev || {}), ...meta, key, title: meta.baseTitle,
      image: data.image || prev?.image || '',
      sourceSite: data.sourceSite || prev?.sourceSite || '',
      lastSeen: now, totalEpisodes: totals.length ? Math.max(...totals) : null, episodes: eps
    }
  };
}

async function saveAnime(data) {
  const { currentUser: user } = await getLocal('currentUser');
  const itemsKey = user?.uid ? `items_${user.uid}` : 'items';
  const meta = metaFromData(data);
  const key = animeKey(meta);
  if (!key) return { error: 'no key' };

  const { status, record, resume, items } = await locked(async () => {
    const items = migrateLocal((await getLocal([itemsKey]))[itemsKey] || {});
    const res = applyView(items[key], data, meta, key);
    items[key] = res.record;
    await chrome.storage.local.set({ [itemsKey]: items });
    return { ...res, items };
  });

  if (user?.uid && !user.isLocal) {
    try {
      const merged = await pushRecord(user.uid, record);
      if (merged !== record) {
        await locked(async () => {
          const cur = (await getLocal([itemsKey]))[itemsKey] || {};
          cur[key] = mergeRecords(cur[key], merged);
          await chrome.storage.local.set({ [itemsKey]: cur });
        });
      }
      pushStats(user.uid, items).catch(() => {});
    } catch (e) { console.warn('[BG] Push Firebase échoué:', e.message); }
    const last = (await getLocal(`lastSync_${user.uid}`))[`lastSync_${user.uid}`] || 0;
    if (Date.now() - last > SYNC_EVERY_MS) syncUser(user.uid).catch(() => {});
  }
  if (data.sourceSite === 'anime-sama' && data.image)
    autoUploadAnimeSamaImage(imageKeyTitle(record), imageKeySeason(record), data.image).catch(() => {});
  return { [status]: true, key, resume };
}

const syncing = new Set();

function needsPush(local, remote, hasLegacy) {
  if (!remote || remote.legacy || hasLegacy) return true;
  for (const [lang, d] of Object.entries(local.episodes || {})) {
    const r = remote.episodes?.[lang];
    if (!r || (d.episode || 0) > (r.episode || 0)) return true;
  }
  if (local.image && local.image !== remote.image) return true;
  if ((local.totalEpisodes || 0) > (remote.totalEpisodes || 0)) return true;
  return false;
}

async function syncUser(uid) {
  if (syncing.has(uid)) return { skipped: true };
  syncing.add(uid);
  try {
    const itemsKey = `items_${uid}`;
    const { currentUser } = await getLocal('currentUser');
    await ensureProfile(currentUser?.uid === uid ? currentUser : { uid, email: '', displayName: '' });

    const docs = await listDocs(uid, `${FS}/${USER_COL}/${uid}/animes`);
    const oldFlag = `oldCloud_${uid}`;
    let oldDone = !!(await getLocal(oldFlag))[oldFlag];
    let oldDocs = [];
    if (!oldDone) {
      try { oldDocs = await listDocs(uid, `${FS}/${OLD_COL}/${uid}/animes`); oldDone = true; }
      catch (e) { oldDone = /\(403\)/.test(e.message); }
    }
    const exact = {}, all = {}, legacyIds = {};
    for (const doc of oldDocs) {
      if (doc.name.split('/').pop().startsWith('_')) continue;
      const rr = docToRecord(doc);
      if (rr.baseTitle && rr.key) all[rr.key] = mergeRecords(all[rr.key], rr, { imageFrom: 'b' });
    }
    for (const doc of docs) {
      if (doc.name.split('/').pop().startsWith('_')) continue;
      const rr = docToRecord(doc);
      if (!rr.baseTitle || !rr.key) continue;
      all[rr.key] = mergeRecords(all[rr.key], rr, { imageFrom: 'b' });
      if (rr.docId === rr.key) exact[rr.key] = rr; else (legacyIds[rr.key] ||= []).push(rr.docId);
    }

    const union = migrateLocal((await getLocal([itemsKey]))[itemsKey] || {});
    for (const rr of Object.values(all)) union[rr.key] = mergeRecords(union[rr.key], rr);
    const images = await batchGetImages([...new Set(Object.values(union).map(imageKeyOf).filter(Boolean))]);

    const merged = await locked(async () => {
      const items = migrateLocal((await getLocal([itemsKey]))[itemsKey] || {});
      for (const rr of Object.values(all)) items[rr.key] = mergeRecords(items[rr.key], rr, { imageFrom: 'b' });
      for (const r of Object.values(items)) { const img = images[imageKeyOf(r)]; if (img) r.image = img; }
      await chrome.storage.local.set({ [itemsKey]: items });
      return items;
    });

    const toPush = Object.values(merged).filter(r => needsPush(r, exact[r.key], !!legacyIds[r.key]?.length));
    let pushed = 0;
    for (let i = 0; i < toPush.length; i += 5) {
      await Promise.all(toPush.slice(i, i + 5).map(async rec => {
        try {
          await writeRecord(uid, rec);
          pushed++;
          for (const oldId of (legacyIds[rec.key] || []))
            await authFetch(uid, `${FS}/${USER_COL}/${uid}/animes/${oldId}`, { method: 'DELETE' }).catch(() => {});
        } catch (e) { console.warn('[BG] Push échoué:', rec.key, e.message); }
      }));
    }

    await pushStats(uid, merged).catch(() => {});
    await chrome.storage.local.set({ [`lastSync_${uid}`]: Date.now(), ...(oldDone ? { [oldFlag]: true } : {}) });
    return { total: Object.keys(merged).length, pushed };
  } finally { syncing.delete(uid); }
}

async function syncCurrent() {
  const { user, token } = await getCurrentAuth();
  if (!user) return { success: false, error: 'Aucun compte' };
  if (user.isLocal || !token) {
    const itemsKey = user.uid ? `items_${user.uid}` : 'items';
    await locked(async () => {
      const items = migrateLocal((await getLocal([itemsKey]))[itemsKey] || {});
      await chrome.storage.local.set({ [itemsKey]: items });
    });
    return { success: true, localOnly: true };
  }
  await syncUser(user.uid);
  return { success: true };
}

const TEMPLATE_RECORD = {
  key: '_template', baseTitle: 'Titre exemple', season: 1, isFilm: false, image: 'https://exemple.com/couverture.jpg',
  sourceSite: 'anime-sama', lastSeen: 0, totalEpisodes: 12,
  episodes: {
    'anime-sama__vostfr': { site: 'anime-sama', lang: 'vostfr', episode: 3, season: 1, url: 'https://anime-sama.to/catalogue/exemple/saison1/vostfr/', lastSeen: 0 },
    'franime__vf': { site: 'franime', lang: 'vf', episode: 1, season: 1, url: 'https://franime.fr/anime/exemple', lastSeen: 0 }
  }
};

const createOnly = (path, fields, uid) => {
  const url = `${path}?currentDocument.exists=false`;
  const p = uid ? authFetch(uid, url, { method: 'PATCH', body: { fields } }) : pubFetch(url, { fields });
  return p.then(r => r.ok || r.status === 409).catch(() => false);
};

async function ensureTemplates() {
  const { templatesOk } = await getLocal('templatesOk');
  if (templatesOk) return;
  const results = await Promise.all([
    createOnly(`${FS}/${IMG_GLOBAL}/_template`, {
      title: S('Titre exemple'), season: I(1), image: S('https://exemple.com/couverture.jpg'), autoSource: S('template'), updatedAt: I(0)
    }),
    createOnly(`${FS}/${IMG_REPORT}/_template`, {
      title: S('Titre exemple'), season: I(1), currentImage: S(''), reason: S('wrong'), status: S('template'),
      requestCount: I(0), requestedAt: I(0), lastRequestAt: I(0)
    })
  ]);
  if (results.every(Boolean)) await chrome.storage.local.set({ templatesOk: true });
}

async function ensureUserTemplates(uid) {
  const flag = `userTpl_${uid}`;
  if ((await getLocal(flag))[flag]) return;
  const base = `${FS}/${USER_COL}/${uid}`;
  const results = await Promise.all([
    createOnly(`${base}/animes/_template`, recordToFields(TEMPLATE_RECORD), uid),
    createOnly(`${base}/signalements/_template`, {
      type: S('image'), title: S('Titre exemple'), season: I(1), details: S(''), imageKey: S('titre_exemple'),
      currentImage: S(''), status: S('template'), createdAt: I(0)
    }, uid)
  ]);
  if (results.every(Boolean)) await chrome.storage.local.set({ [flag]: true });
}

async function refreshAll() {
  ensureTemplates().catch(() => {});
  await refreshRedirect(await fetchUrlSite() || await loadDomains());
  await syncCurrent().catch(() => {});
}

function ensureAlarm() {
  chrome.alarms.get('periodic', a => { if (!a) chrome.alarms.create('periodic', { periodInMinutes: 30 }); });
  chrome.alarms.get('images', a => { if (!a) chrome.alarms.create('images', { periodInMinutes: 1 }); });
}

chrome.runtime.onInstalled.addListener(() => { ensureAlarm(); refreshAll(); });
chrome.runtime.onStartup.addListener(() => { ensureAlarm(); refreshAll(); });
chrome.alarms.onAlarm.addListener(a => {
  if (a.name === 'periodic') refreshAll();
  else if (a.name === 'images') pollImages();
});
const redirectTarget = async rawUrl => {
  let u;
  try { u = new URL(rawUrl); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\./, '');
  const { urlRedirectEnabled } = await getLocal('urlRedirectEnabled');
  if (urlRedirectEnabled === false) return null;
  for (const site of REDIRECT_SITES) {
    if (!new RegExp(`^${SITE_PREFIX[site]}\\.[a-z]{2,24}$`).test(host)) continue;
    const domains = await loadDomains() || await fetchUrlSite() || DEFAULT_DOMAINS;
    const target = domains[site] || DEFAULT_DOMAINS[site];
    if (!target || host === target) return null;
    return `https://${target}${u.pathname}${u.search}${u.hash}`;
  }
  return null;
};

const redirectTab = async (tabId, url) => {
  const target = await redirectTarget(url);
  if (target) chrome.tabs.update(tabId, { url: target }).catch(() => {});
};

chrome.webNavigation.onBeforeNavigate.addListener(d => { if (d.frameId === 0) redirectTab(d.tabId, d.url); });
chrome.webNavigation.onErrorOccurred.addListener(d => { if (d.frameId === 0) redirectTab(d.tabId, d.url); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.urlRedirectEnabled) loadDomains().then(refreshRedirect);
});
ensureAlarm();

async function focusOrOpen(url) {
  const target = Helpers.rehostUrl(url, await loadDomains());
  const tabs = await chrome.tabs.query({});
  const found = tabs.find(t => t.url?.split('#')[0] === target.split('#')[0]);
  if (found) {
    await chrome.tabs.update(found.id, { active: true });
    await chrome.windows.update(found.windowId, { focused: true });
    return { focused: true };
  }
  const t = await chrome.tabs.create({ url: target });
  return { opened: true, id: t.id };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const reply = p => { p.then(sendResponse).catch(e => sendResponse({ success: false, error: e.message })); return true; };

  switch (msg.type) {
    case 'save-anime': return reply(saveAnime(msg.data));
    case 'get-items':
      return reply((async () => {
        const { currentUser: u } = await getLocal('currentUser');
        const k = u?.uid ? `items_${u.uid}` : 'items';
        return migrateLocal((await getLocal([k]))[k] || {});
      })());
    case 'get-db-image':     return reply(getDbImage(msg.title, msg.season || 1).then(image => ({ image })));
    case 'request-db-image': return reply(requestDbImage(msg.title, msg.season || 1, msg.currentImage || '').then(() => ({ ok: true })));
    case 'report-image':     return reply(reportImageDb(msg.title, msg.season || 1, msg.currentImage));
    case 'report-issue':     return reply(reportIssue(msg.title, msg.season || 1, msg.details));
    case 'focus-or-open':    return reply(focusOrOpen(msg.url));
    case 'poll-images':      return reply(pollImages());
    case 'refresh-profile':  return reply(refreshProfile());
    case 'firebase-login':
      return reply((async () => {
        const result = await firebaseLogin(msg.email, msg.password);
        await ensureProfile(result.user);
        try { await syncUser(result.user.uid); } catch (e) { console.warn('[BG] Sync login:', e.message); }
        return result;
      })());
    case 'firebase-register': return reply(firebaseRegister(msg.email, msg.password, msg.displayName));
    case 'firebase-logout':
      return reply((async () => {
        const { authTokens = {} } = await getLocal('authTokens');
        if (msg.uid && authTokens[msg.uid]) { delete authTokens[msg.uid]; await chrome.storage.local.set({ authTokens }); }
        return { ok: true };
      })());
    case 'firebase-reset-password': return reply(firebaseResetPassword(msg.email));
    case 'sync-from-db':     return reply(syncCurrent());
    case 'refresh-url-site': return reply(fetchUrlSite().then(async d => { await refreshRedirect(d || await loadDomains()); return { ok: true }; }));
  }
});
