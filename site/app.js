const API_KEY = FIREBASE_CONFIG.apiKey;
const DB = `projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents`;
const FS = `https://firestore.googleapis.com/v1/${DB}`;
const AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts';
const TOKEN = 'https://securetoken.googleapis.com/v1/token';
const SESSION_KEY = 'tm_mod_session';

const $ = id => document.getElementById(id);

const h = (tag, attrs, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter(x => x != null && x !== false));
  return n;
};

const state = { uid: '', email: '', token: '', refresh: '', expires: 0, isMod: false, profile: null, theme: Theme.sanitize({}), tab: 'theme', loaded: false };

const PRESETS = {
  'Sakura': {},
  'Minuit': { accent: '#6ea8ff', accent2: '#b58cff', bg: '#0c1020', surface: '#151a30', buttonStyle: 'gradient', radius: 'round' },
  'Forêt': { accent: '#5ed39a', accent2: '#c6e86b', bg: '#0f1a15', surface: '#18271f', radius: 'soft', font: 'rounded' },
  'Papier': { accent: '#c2410c', accent2: '#c2410c', bg: '#f7f3ea', surface: '#ffffff', text: '#2a2118', buttonStyle: 'outline', radius: 'square', font: 'serif' }
};

const LABELS = {
  radius: { square: 'Angles droits', soft: 'Doux', round: 'Arrondi', pill: 'Très arrondi' },
  buttonStyle: { solid: 'Plein', outline: 'Contour', soft: 'Teinté', gradient: 'Dégradé' },
  density: { compact: 'Compacte', comfy: 'Aérée' },
  font: { system: 'Système', serif: 'Avec empattements', rounded: 'Arrondie', mono: 'Monospace' }
};

const toast = (text, error) => {
  const t = $('toast');
  t.textContent = text;
  t.className = 'toast' + (error ? ' error' : '');
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
};

const fromV = v => {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('booleanValue' in v) return v.booleanValue;
  if (v.mapValue) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fromV(x)]));
  return null;
};
const fromDoc = d => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fromV(v)])) });
const V = v => typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(Math.trunc(v)) } : v;
const maskQ = f => f.map(x => `updateMask.fieldPaths=${x}`).join('&');

const saveSession = () => localStorage.setItem(SESSION_KEY, JSON.stringify({ refresh: state.refresh }));

const refreshToken = async () => {
  const res = await fetch(`${TOKEN}?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(state.refresh)}`
  });
  const d = await res.json();
  if (!res.ok) throw new Error('Session expirée, reconnecte-toi');
  state.token = d.id_token;
  state.refresh = d.refresh_token || state.refresh;
  state.uid = d.user_id;
  state.expires = Date.now() + Number(d.expires_in || 3600) * 1000;
  saveSession();
};

const api = async (url, opts = {}) => {
  if (!state.token || Date.now() > state.expires - 60000) await refreshToken();
  const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}key=${API_KEY}`, {
    method: opts.method || 'GET',
    headers: { Authorization: `Bearer ${state.token}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  if (res.status === 404 && opts.allow404) return null;
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    const err = j.error || j[0]?.error || {};
    throw new Error(res.status === 403 ? 'Accès refusé par les règles Firestore' : (err.message || `Erreur ${res.status}`));
  }
  return res.json();
};

const patch = (path, fields) => api(`${FS}/${path}?${maskQ(Object.keys(fields))}`, { method: 'PATCH', body: { fields } });

const query = async (parent, sq) => {
  const rows = await api(`${FS}${parent ? '/' + parent : ''}:runQuery`, { method: 'POST', body: { structuredQuery: sq } });
  return rows.filter(r => r.document).map(r => r.document);
};

const login = async (email, password) => {
  const res = await fetch(`${AUTH}:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const d = await res.json();
  if (!res.ok) {
    const code = String(d.error?.message || '');
    if (/EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/.test(code)) throw new Error('Email ou mot de passe incorrect pour ce projet Firebase');
    if (/OPERATION_NOT_ALLOWED/.test(code)) throw new Error("La connexion par email n'est pas activée dans Firebase Authentication");
    if (/TOO_MANY_ATTEMPTS/.test(code)) throw new Error('Trop de tentatives, réessaie dans quelques minutes');
    if (/USER_DISABLED/.test(code)) throw new Error('Ce compte est désactivé');
    if (/API key|API_KEY|referer|PERMISSION_DENIED/i.test(code + JSON.stringify(d.error || ''))) throw new Error('Clé API refusée : vérifie site/config.js et ses restrictions');
    throw new Error(code || `Erreur ${res.status}`);
  }
  Object.assign(state, { uid: d.localId, email: d.email, token: d.idToken, refresh: d.refreshToken, expires: Date.now() + Number(d.expiresIn || 3600) * 1000 });
  saveSession();
};

const loadMe = async () => {
  const mod = await api(`${FS}/moderators/${state.uid}`, { allow404: true }).catch(() => null);
  state.isMod = !!mod;
  const doc = await api(`${FS}/user/${state.uid}`, { allow404: true });
  state.profile = doc ? { ...fromDoc(doc), plan: fromV(doc.fields.plan) === 'premium' ? 'premium' : 'free' } : null;
  state.theme = Theme.fromFields(doc?.fields?.theme);
};

const canEdit = () => state.isMod || state.profile?.plan === 'premium';

window.addEventListener('message', e => {
  if (!e.data) return;
  if (e.data.ready) sendPreview();
  if (e.data.layout) { Object.assign(state.theme, e.data.layout); sendPreview(); refreshLayout(); }
});

let refreshLayout = () => {};

const sendPreview = () => {
  const f = $('pv');
  if (f && f.contentWindow) { f.contentWindow.postMessage({ theme: state.theme }, '*'); f.contentWindow.postMessage({ view: state.view || 'main' }, '*'); }
};

const colorField = (key, label, fallback) => {
  const input = h('input', { type: 'color', value: state.theme[key] || fallback });
  input.addEventListener('input', () => { state.theme[key] = input.value; sendPreview(); });
  const reset = h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { state.theme[key] = ''; input.value = fallback; sendPreview(); } }, 'Défaut');
  return h('label', {}, label, h('div', { class: 'color-row' }, input, reset));
};

const rangeField = (key, label, min, max) => {
  const out = h('span', {}, `${state.theme[key]}`);
  const input = h('input', { type: 'range', min, max, value: state.theme[key] });
  input.addEventListener('input', () => { state.theme[key] = Number(input.value); out.textContent = input.value; sendPreview(); });
  return h('label', {}, h('span', {}, label, ' : ', out), input);
};

const enumField = key => {
  const sel = h('select', {}, Theme.ENUMS[key].map(v => h('option', { value: v, selected: state.theme[key] === v }, LABELS[key][v])));
  sel.addEventListener('change', () => { state.theme[key] = sel.value; sendPreview(); });
  return sel;
};

const withLabel = (text, el) => h('label', {}, text, el);

const svgUri = svg => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;

const TEMPLATES = {
  play: [
    { name: 'Disque', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="${a}"/><path d="M25 19l20 13-20 13z" fill="#fff"/></svg>` },
    { name: 'Néon', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#10101a" stroke="${a}" stroke-width="4"/><path d="M26 20l19 12-19 12z" fill="${a}"/></svg>` },
    { name: 'Étoile', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 3l8 18 20 2-15 13 5 20-18-10-18 10 5-20L4 23l20-2z" fill="${a}"/><path d="M27 24l14 8-14 8z" fill="#fff"/></svg>` },
    { name: 'Carré', svg: (a, b) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect x="4" y="4" width="56" height="56" rx="14" fill="url(#g)"/><path d="M26 20l19 12-19 12z" fill="#fff"/></svg>` }
  ],
  flag: [
    { name: 'Drapeau', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M14 8v50" stroke="${a}" stroke-width="6" stroke-linecap="round"/><path d="M17 10h32l-8 12 8 12H17z" fill="${a}"/></svg>` },
    { name: 'Alerte', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="${a}"/><rect x="29" y="16" width="6" height="22" rx="3" fill="#fff"/><circle cx="32" cy="46" r="4" fill="#fff"/></svg>` },
    { name: 'Contour', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M16 56V8M16 10h32l-8 12 8 12H16" fill="none" stroke="${a}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>` }
  ],
  close: [
    { name: 'Rond', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="${a}"/><path d="M22 22l20 20M42 22L22 42" stroke="#fff" stroke-width="6" stroke-linecap="round"/></svg>` },
    { name: 'Carré', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="4" y="4" width="56" height="56" rx="10" fill="#1d1b29" stroke="${a}" stroke-width="4"/><path d="M22 22l20 20M42 22L22 42" stroke="${a}" stroke-width="6" stroke-linecap="round"/></svg>` },
    { name: 'Simple', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M14 14l36 36M50 14L14 50" stroke="${a}" stroke-width="8" stroke-linecap="round"/></svg>` }
  ],
  avatar: [
    { name: 'Dégradé', svg: (a, b) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><circle cx="32" cy="25" r="10" fill="#fff" opacity=".9"/><path d="M12 56c3-14 13-18 20-18s17 4 20 18z" fill="#fff" opacity=".9"/></svg>` },
    { name: 'Anneau', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#1d1b29" stroke="${a}" stroke-width="5"/><circle cx="32" cy="26" r="9" fill="${a}"/><path d="M14 52c3-12 12-15 18-15s15 3 18 15z" fill="${a}"/></svg>` },
    { name: 'Étoile', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${a}"/><path d="M32 12l6 14 15 1-11 10 4 15-14-8-14 8 4-15L11 27l15-1z" fill="#fff"/></svg>` }
  ],
  primary: [
    { name: 'Dégradé', svg: (a, b) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 40" preserveAspectRatio="none"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="200" height="40" fill="url(#g)"/></svg>` },
    { name: 'Rayures', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 40" preserveAspectRatio="none"><rect width="200" height="40" fill="${a}"/><path d="M0 40L40 0h20L20 40zM60 40L100 0h20L80 40zM120 40L160 0h20l-40 40z" fill="#fff" opacity=".15"/></svg>` },
    { name: 'Nuit', svg: (a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 40" preserveAspectRatio="none"><rect width="200" height="40" fill="#14122a"/><rect x="1" y="1" width="198" height="38" fill="none" stroke="${a}" stroke-width="2"/></svg>` }
  ]
};

const SLOTS = [
  { key: 'btnPlay', id: 'play', label: 'Bouton reprendre' },
  { key: 'btnFlag', id: 'flag', label: 'Bouton signaler' },
  { key: 'btnClose', id: 'close', label: 'Bouton fermer' },
  { key: 'btnAvatar', id: 'avatar', label: 'Bouton profil' },
  { key: 'btnPrimary', id: 'primary', label: 'Boutons principaux', wide: true }
];

const loadBitmap = async file => {
  try { return await createImageBitmap(file); } catch (e) {}
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth || 840, height: img.naturalHeight || 840 };
  } catch (e) { throw new Error("Impossible de lire cette image (format non pris en charge par ton navigateur)"); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
};

const toDataUri = async (file, { wide = false, bg = false } = {}) => {
  const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp|svg|ico|tiff?)$/i.test(file.name || '');
  if (!isImage) throw new Error("Ce fichier n'est pas une image");
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '');
  if (isSvg && !bg) {
    const uri = svgUri(await file.text());
    if (uri.length > 39000) throw new Error('Ce SVG est trop lourd');
    return uri;
  }
  const bmp = await loadBitmap(file);
  const limit = bg ? 440000 : 39000;
  const cfg = typeof IMAGE_HOSTING !== 'undefined' ? IMAGE_HOSTING : null;
  const hosted = !!(cfg && cfg.cloudName && cfg.uploadPreset);
  const sizes = bg ? [840, 720, 600, 480, 360] : (wide ? [400, 300, 200] : [128, 96, 64]);
  const qualities = bg ? [0.85, 0.72, 0.58] : [0.9];
  for (const max of sizes) {
    for (const q of qualities) {
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * scale));
      c.height = Math.max(1, Math.round(bmp.height * scale));
      c.getContext('2d').drawImage(bmp.source || bmp, 0, 0, c.width, c.height);
      const uri = c.toDataURL('image/webp', q);
      if (uri.length <= limit) return uri;
    }
  }
  if (hosted) {
    const scale = Math.min(1, (bg ? 1600 : 512) / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext('2d').drawImage(bmp.source || bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/webp', 0.85);
  }
  throw new Error('Image trop lourde ou trop détaillée, essaie une version plus simple');
};

const hostImage = async (dataUri, limit) => {
  const cfg = typeof IMAGE_HOSTING !== 'undefined' ? IMAGE_HOSTING : null;
  if (!cfg || !cfg.cloudName || !cfg.uploadPreset || dataUri.length <= limit) return dataUri;
  const body = new FormData();
  body.append('file', dataUri);
  body.append('upload_preset', cfg.uploadPreset);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`, { method: 'POST', body });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.secure_url) throw new Error(`Hébergement d'image : ${json.error?.message || res.status}`);
  return json.secure_url;
};

const testImage = src => new Promise(resolve => {
  const i = new Image();
  i.onload = () => resolve(true);
  i.onerror = () => resolve(false);
  i.src = src;
});

const wireDrop = (drop, picker, onFile, onLink) => {
  picker.addEventListener('change', () => { if (picker.files[0]) onFile(picker.files[0]); picker.value = ''; });
  drop.addEventListener('click', () => picker.click());
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); } });
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => {
    e.preventDefault();
    drop.classList.remove('over');
    const file = e.dataTransfer.files[0];
    const text = (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '').trim();
    if (file) onFile(file);
    else if (text.startsWith('https://')) onLink(text);
    else toast('Dépose un fichier image ou un lien https', true);
  });
};

const linkInput = (initial, apply) => {
  const input = h('input', { type: 'url', placeholder: 'ou colle un lien https://…', value: initial });
  let timer;
  const run = async () => {
    const v = input.value.trim();
    if (!v) return apply('');
    if (!Theme.imgOk(v) && !Theme.sanitize({ bgImage: v }).bgImage) { toast('Lien invalide : il doit commencer par https://', true); return; }
    if (!(await testImage(v))) { toast("Impossible de charger cette image : lien invalide ou bloqué par le site d'origine", true); return; }
    apply(v);
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 700); });
  input.addEventListener('change', run);
  return input;
};

const buttonCard = slot => {
  const thumb = h('div', { class: 'thumb' + (slot.wide ? ' wide' : '') });
  const paint = () => { thumb.style.backgroundImage = state.theme[slot.key] ? `url("${state.theme[slot.key]}")` : ''; };
  const set = v => { state.theme[slot.key] = v; paint(); sendPreview(); };
  const link = linkInput(state.theme[slot.key].startsWith('https://') ? state.theme[slot.key] : '', v => set(v));
  const fromFile = async file => {
    try { set(await hostImage(await toDataUri(file, { wide: slot.wide }), 39000)); link.value = ''; } catch (e) { toast(e.message, true); }
  };
  const picker = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const drop = h('div', { class: 'drop', tabindex: 0, role: 'button', 'aria-label': `Importer une image pour ${slot.label.toLowerCase()}` }, 'Glisse une image ici ou clique pour choisir');
  wireDrop(drop, picker, fromFile, v => { link.value = v; link.dispatchEvent(new Event('change')); });
  const card = h('div', { class: 'bcard' });
  card.addEventListener('paste', e => {
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); fromFile(file); }
  });
  const accent = () => state.theme.accent || '#ff5d8f';
  const accent2 = () => state.theme.accent2 || accent();
  const tpls = h('div', { class: 'tpls' }, TEMPLATES[slot.id].map(t => {
    const uri = svgUri(t.svg(accent(), accent2()));
    return h('button', { class: 'tpl' + (slot.wide ? ' wide' : ''), type: 'button', title: t.name, 'aria-label': `Modèle ${t.name}`,
      onclick: () => { const u = svgUri(t.svg(accent(), accent2())); set(u); link.value = ''; } }, h('img', { src: uri, alt: '' }));
  }));
  const remove = h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { set(''); link.value = ''; } }, 'Retirer');
  card.append(h('header', {}, h('strong', {}, slot.label), thumb), drop, picker, link, h('div', {}, h('p', { class: 'hint' }, 'Modèles'), tpls), remove);
  paint();
  return card;
};

const bgPicker = () => {
  const thumb = h('div', { class: 'thumb wide' });
  const paint = () => { thumb.style.backgroundImage = state.theme.bgImage ? `url("${state.theme.bgImage}")` : ''; thumb.style.backgroundSize = 'cover'; };
  const set = v => { state.theme.bgImage = v; paint(); sendPreview(); };
  const link = linkInput(state.theme.bgImage.startsWith('https://') ? state.theme.bgImage : '', set);
  const fromFile = async file => {
    try {
      const uri = await hostImage(await toDataUri(file, { bg: true }), 440000);
      set(uri); link.value = '';
      toast(uri.startsWith('data:') ? `Image importée (${Math.round(uri.length / 1024)} Ko)` : 'Image hébergée, seul le lien est enregistré');
    } catch (e) { toast(e.message, true); }
  };
  const picker = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const drop = h('div', { class: 'drop', tabindex: 0, role: 'button', 'aria-label': "Importer une image de fond" }, 'Glisse une image de fond ici ou clique pour choisir (PNG, JPG, WebP, GIF, AVIF, BMP, SVG…)');
  wireDrop(drop, picker, fromFile, v => { link.value = v; link.dispatchEvent(new Event('change')); });
  const card = h('div', { class: 'bcard' });
  card.addEventListener('paste', e => {
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); fromFile(file); }
  });
  const remove = h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { set(''); link.value = ''; } }, 'Retirer');
  card.append(h('header', {}, h('strong', {}, "Image de fond"), thumb), drop, picker, link, remove);
  paint();
  return card;
};

const themeActions = () => {
  const msg = h('p', { class: 'msg', role: 'status' });
  const save = h('button', { class: 'btn primary', disabled: !canEdit(), onclick: async () => {
    try {
      await patch(`user/${state.uid}`, { theme: Theme.toFields(state.theme), updatedAt: V(Date.now()) });
      msg.className = 'msg'; msg.textContent = "Thème enregistré, l'extension le récupère en moins d'une minute.";
    } catch (e) { msg.className = 'msg error'; msg.textContent = e.message; }
  } }, 'Enregistrer le thème');
  const reset = h('button', { class: 'btn ghost', onclick: () => { state.theme = Theme.sanitize({}); renderPanel(); } }, 'Tout réinitialiser');
  return h('div', { class: 'actions' }, save, reset, msg);
};

const BLOCK_LABELS = { top: 'En-tête et logo', tools: 'Recherche et tri', seg: 'Filtres', list: 'Liste des animés', foot: 'Lien du site', stats: 'Statistiques', settings: 'Réglages', accounts: 'Comptes' };
const POS_LABELS = { tl: 'Haut gauche', tr: 'Haut droite', bl: 'Bas gauche', br: 'Bas droite' };

const orderList = key => {
  const ul = h('ul', { class: 'order' });
  const move = (i, d) => {
    const ids = state.theme[key].split(',');
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    state.theme[key] = ids.join(',');
    sendPreview(); refreshLayout();
  };
  const draw = () => ul.replaceChildren(...state.theme[key].split(',').map((id, i, all) => h('li', {},
    h('span', {}, BLOCK_LABELS[id]),
    h('span', { class: 'btns' },
      h('button', { class: 'btn ghost sm', type: 'button', disabled: i === 0, 'aria-label': 'Monter', onclick: () => move(i, -1) }, '↑'),
      h('button', { class: 'btn ghost sm', type: 'button', disabled: i === all.length - 1, 'aria-label': 'Descendre', onclick: () => move(i, 1) }, '↓')))));
  draw();
  ul.redraw = draw;
  return ul;
};

const layoutGroup = () => {
  const main = orderList('layoutMain');
  const sets = orderList('layoutSettings');
  const pos = h('div', { class: 'corners' });
  const drawPos = () => pos.replaceChildren(...Object.entries(POS_LABELS).map(([k, label]) =>
    h('button', { class: 'btn sm ' + (state.theme.noticePos === k ? '' : 'ghost'), type: 'button', onclick: () => { state.theme.noticePos = k; sendPreview(); refreshLayout(); } }, label)));
  drawPos();
  refreshLayout = () => { main.redraw(); sets.redraw(); drawPos(); };
  return h('div', { class: 'group' }, h('h3', {}, 'Disposition'),
    h('p', { class: 'hint' }, "Dans l'aperçu, glisse directement les blocs pour les déplacer : la recherche peut passer en bas, la liste en haut… Pour le rappel d'épisode, glisse la pop-up dans un coin. Les flèches font la même chose."),
    h('p', { class: 'hint' }, 'Écran principal'), main,
    h('p', { class: 'hint' }, 'Réglages'), sets,
    h('p', { class: 'hint' }, "Position du rappel d'épisode"), pos);
};

const themeTab = () => {
  state.view = 'main';
  const frame = h('iframe', { id: 'pv', src: 'preview.html', title: "Aperçu de l'extension" });
  const VIEWS = { main: 'Liste', settings: 'Réglages', notice: 'Rappel d\'épisode' };
  const views = h('div', { class: 'views' });
  const drawViews = () => views.replaceChildren(...Object.entries(VIEWS).map(([k, label]) =>
    h('button', { class: 'btn sm ' + (state.view === k ? '' : 'ghost'), type: 'button', onclick: () => { state.view = k; sendPreview(); drawViews(); } }, label)));
  drawViews();
  frame.addEventListener('load', sendPreview);
  const notice = !state.profile
    ? h('p', { class: 'notice' }, "Ce compte n'a pas encore de profil. Ouvre l'extension une fois connecté avec ce compte pour le créer.")
    : !canEdit()
      ? h('p', { class: 'notice' }, "L'enregistrement du thème est réservé aux comptes premium. L'aperçu reste utilisable.")
      : null;
  const form = h('div', { class: 'form' },
    notice,
    h('div', { class: 'group' }, h('h3', {}, 'Préréglages'),
      h('div', { class: 'presets' }, Object.entries(PRESETS).map(([name, t]) =>
        h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { state.theme = Theme.sanitize(t); renderPanel(); } }, name)))),
    h('div', { class: 'group' }, h('h3', {}, 'Couleurs'),
      h('div', { class: 'fields' },
        colorField('accent', 'Couleur principale', '#ff5d8f'),
        colorField('accent2', 'Couleur secondaire', '#ff5d8f'),
        colorField('bg', 'Fond', '#17151f'),
        colorField('surface', 'Surfaces', '#201d2b'),
        colorField('text', 'Texte', '#ece9f5'))),
    h('div', { class: 'group' }, h('h3', {}, 'Image de fond'),
      bgPicker(),
      h('div', { class: 'fields' }, rangeField('bgDim', 'Assombrir le fond (%)', 0, 90), rangeField('bgBlur', 'Flou (px)', 0, 20))),
    h('div', { class: 'group' }, h('h3', {}, 'Forme'),
      h('div', { class: 'fields' },
        withLabel('Arrondis', enumField('radius')),
        withLabel('Boutons', enumField('buttonStyle')),
        withLabel('Liste', enumField('density')),
        withLabel('Police', enumField('font')))),
    layoutGroup(),
    h('div', { class: 'group' }, h('h3', {}, 'Boutons'),
      h('p', { class: 'hint' }, "Remplace chaque bouton par ta propre image : génère-la avec une IA (fond transparent, format carré), enregistre-la, puis glisse-la dans la zone. Tu peux aussi coller une image ou un lien, ou partir d'un modèle."),
      h('div', { class: 'btn-grid' }, SLOTS.map(buttonCard))),
    themeActions());
  return h('div', { class: 'theme-grid' }, form,
    h('div', { class: 'preview' }, views, frame, h('p', {}, "Aperçu en direct. Glisse les blocs pour les réorganiser. Le bouton principal et le bouton fermer montrent le style de tous les boutons de l'extension.")));
};

const planPill = p => h('span', { class: 'pill' + (p === 'premium' ? ' on' : '') }, p === 'premium' ? 'Premium' : 'Gratuit');

const userCard = u => {
  const act = (label, fn, cls = '') => h('button', { class: `btn sm ${cls}`, onclick: async () => {
    try { await fn(); toast('Fait'); usersTab.reload(); } catch (e) { toast(e.message, true); }
  } }, label);
  return h('div', { class: 'item user' },
    h('div', {}, h('strong', {}, u.displayName || '(sans pseudo)'), ' ', planPill(u.plan),
      h('div', { class: 'sub' }, u.email || ''), h('div', { class: 'sub' }, u.id)),
    h('div', { class: 'btns' },
      act(u.plan === 'premium' ? 'Passer en gratuit' : 'Passer en premium', () => patch(`user/${u.id}`, { plan: V(u.plan === 'premium' ? 'free' : 'premium') })),
      act("Appliquer l'éditeur", () => patch(`user/${u.id}`, { theme: Theme.toFields(state.theme) })),
      act('Effacer le thème', () => patch(`user/${u.id}`, { theme: Theme.toFields({}) }), 'ghost')));
};

const usersTab = () => {
  const list = h('div', { class: 'list' });
  const search = h('input', { type: 'search', placeholder: 'Email exact' });
  const load = async email => {
    list.replaceChildren(h('p', { class: 'muted' }, 'Chargement…'));
    try {
      const sq = { from: [{ collectionId: 'user' }], limit: 30 };
      if (email) sq.where = { fieldFilter: { field: { fieldPath: 'email' }, op: 'EQUAL', value: { stringValue: email } } };
      const docs = (await query('', sq)).map(fromDoc);
      list.replaceChildren(...(docs.length ? docs.map(userCard) : [h('p', { class: 'muted' }, 'Aucun compte trouvé.')]));
    } catch (e) { list.replaceChildren(h('p', { class: 'msg error' }, e.message)); }
  };
  usersTab.reload = () => load(search.value.trim());
  load('');
  return h('div', {},
    h('div', { class: 'card' }, h('div', { class: 'inline' }, h('label', {}, 'Rechercher un compte', search),
      h('button', { class: 'btn primary', onclick: () => load(search.value.trim()) }, 'Rechercher'))),
    list);
};

function hashStr(s) { let x = 5381; for (const c of s) x = ((x << 5) + x + c.charCodeAt(0)) | 0; return Math.abs(x).toString(36); }
function titleToKey(title, season) {
  const raw = (title || '').toLowerCase().trim();
  let base = raw.replace(/\s+/g, '_').replace(/[^\w]/g, '').slice(0, 100);
  if (!base && raw) base = 't' + hashStr(raw);
  return season && season > 1 ? `${base}_s${season}` : base;
}

const setImage = async (key, title, season, image) => {
  if (!Theme.sanitize({ bgImage: image }).bgImage) throw new Error('Le lien doit commencer par https://');
  await patch(`image/globale/items/${key}`, {
    title: V(title || key), season: V(season || 1), image: V(image), autoSource: V('moderateur'), updatedAt: V(Date.now())
  });
};

const imagesTab = () => {
  const list = h('div', { class: 'list' });
  const title = h('input', { type: 'text', placeholder: 'Titre exact' });
  const season = h('input', { type: 'number', min: 1, value: 1 });
  const url = h('input', { type: 'url', placeholder: 'https://…' });

  const card = d => {
    const input = h('input', { type: 'url', placeholder: 'Nouvelle image (https://…)' });
    const resolve = () => patch(`image/signalee/items/${d.id}`, { status: V('resolved'), resolvedAt: V(Date.now()) });
    return h('div', { class: 'item' },
      h('img', { src: d.currentImage || '', alt: '' }),
      h('div', {}, h('strong', {}, d.title || d.id), h('div', { class: 'sub' }, `Saison ${d.season || 1}, ${d.reason === 'missing' ? 'image absente' : 'mauvaise image'}, ${d.requestCount || 1} signalement(s)`),
        h('div', { class: 'row' }, input)),
      h('div', { class: 'btns' },
        h('button', { class: 'btn primary sm', onclick: async () => {
          try { await setImage(d.id, d.title, d.season, input.value.trim()); await resolve(); toast('Image corrigée, visible dans l’extension'); load(); }
          catch (e) { toast(e.message, true); }
        } }, 'Corriger'),
        h('button', { class: 'btn ghost sm', onclick: async () => { try { await resolve(); toast('Ignoré'); load(); } catch (e) { toast(e.message, true); } } }, 'Ignorer')));
  };

  const load = async () => {
    list.replaceChildren(h('p', { class: 'muted' }, 'Chargement…'));
    try {
      const docs = (await query('image/signalee', { from: [{ collectionId: 'items' }], where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'pending' } } }, limit: 50 }))
        .map(fromDoc).filter(d => !d.id.startsWith('_'));
      list.replaceChildren(...(docs.length ? docs.map(card) : [h('p', { class: 'muted' }, 'Aucune image à vérifier.')]));
    } catch (e) { list.replaceChildren(h('p', { class: 'msg error' }, e.message)); }
  };
  load();

  return h('div', {},
    h('div', { class: 'card' }, h('h3', {}, 'Modifier une image directement'),
      h('div', { class: 'inline' }, h('label', {}, 'Titre', title), h('label', {}, 'Saison', season), h('label', {}, 'Lien de l’image', url),
        h('button', { class: 'btn primary', onclick: async () => {
          try { await setImage(titleToKey(title.value, Number(season.value) || 1), title.value.trim(), Number(season.value) || 1, url.value.trim()); toast('Image enregistrée'); }
          catch (e) { toast(e.message, true); }
        } }, 'Enregistrer'))),
    h('h3', {}, 'Signalements en attente'), list);
};

const SITES = { 'anime-sama': /^anime-sama\.[a-z]{2,24}$/, 'voir-anime': /^voir-?anime\.[a-z]{2,24}$/ };

const sitesTab = () => {
  const box = h('div', {});
  (async () => {
    for (const [site, rx] of Object.entries(SITES)) {
      const doc = await api(`${FS}/url/${site}`, { allow404: true }).catch(() => null);
      const input = h('input', { type: 'text', value: doc ? fromDoc(doc).domain || '' : '' });
      box.append(h('div', { class: 'card' }, h('div', { class: 'inline' }, h('label', {}, site, input),
        h('button', { class: 'btn primary', onclick: async () => {
          const d = input.value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
          if (!rx.test(d)) return toast('Domaine invalide pour ce site', true);
          try { await patch(`url/${site}`, { domain: V(d), updatedAt: V(Date.now()) }); toast('Adresse mise à jour'); }
          catch (e) { toast(e.message, true); }
        } }, 'Enregistrer'))));
    }
  })();
  return box;
};

const TABS = [
  { id: 'theme', label: 'Thème', render: themeTab },
  { id: 'users', label: 'Comptes', render: usersTab, mod: true },
  { id: 'images', label: 'Images signalées', render: imagesTab, mod: true },
  { id: 'sites', label: 'Adresses des sites', render: sitesTab, mod: true }
];

const renderPanel = () => {
  const tab = TABS.find(t => t.id === state.tab && (!t.mod || state.isMod)) || TABS[0];
  state.tab = tab.id;
  $('panel').replaceChildren(tab.render());
  for (const b of $('tabs').children) b.setAttribute('aria-selected', String(b.dataset.id === tab.id));
};

const showApp = () => {
  $('loginView').hidden = true;
  $('appView').hidden = false;
  $('whoName').textContent = state.profile?.displayName || state.email || '';
  const role = $('whoRole');
  role.textContent = state.isMod ? 'Modérateur' : (state.profile?.plan === 'premium' ? 'Premium' : 'Gratuit');
  role.className = 'pill' + (state.isMod || state.profile?.plan === 'premium' ? ' on' : '');
  $('tabs').replaceChildren(...TABS.filter(t => !t.mod || state.isMod).map(t =>
    h('button', { class: 'tab', role: 'tab', 'data-id': t.id, onclick: () => { state.tab = t.id; renderPanel(); } }, t.label)));
  renderPanel();
};

const showLogin = () => {
  $('appView').hidden = true;
  $('loginView').hidden = false;
};

$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('loginError');
  err.textContent = '';
  try {
    await login($('email').value.trim(), $('password').value.trim());
    await loadMe();
    showApp();
  } catch (ex) { err.textContent = ex.message; }
});

$('logout').addEventListener('click', () => {
  localStorage.removeItem(SESSION_KEY);
  Object.assign(state, { uid: '', token: '', refresh: '', isMod: false, profile: null, theme: Theme.sanitize({}) });
  showLogin();
});

$('projectId').textContent = FIREBASE_CONFIG.projectId;

(async () => {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (!saved?.refresh) return showLogin();
    state.refresh = saved.refresh;
    await refreshToken();
    await loadMe();
    showApp();
  } catch (e) { showLogin(); }
})();
