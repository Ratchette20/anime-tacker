const Theme = (() => {
  const HEX = /^#[0-9a-f]{6}$/i;
  const IMG = /^https:\/\/[^\s"'()<>\\]{3,480}$/i;
  const DATA = /^data:image\/(png|webp|jpeg|gif|svg\+xml);base64,[A-Za-z0-9+\/=]{16,40000}$/;
  const SLOTS = { btnPlay: 'imgPlay', btnFlag: 'imgFlag', btnClose: 'imgClose', btnAvatar: 'imgAvatar', btnPrimary: 'imgPrimary' };
  const DATA_BG = /^data:image\/(png|webp|jpeg|gif|svg\+xml);base64,[A-Za-z0-9+\/=]{16,450000}$/;
  const bgOk = v => typeof v === 'string' && (IMG.test(v) || DATA_BG.test(v));
  const imgOk = v => typeof v === 'string' && (IMG.test(v) || DATA.test(v));
  const ENUMS = {
    radius:      ['square', 'soft', 'round', 'pill'],
    buttonStyle: ['solid', 'outline', 'soft', 'gradient'],
    density:     ['compact', 'comfy'],
    font:        ['system', 'serif', 'rounded', 'mono'],
    noticePos:   ['tr', 'tl', 'br', 'bl']
  };
  const ORDERS = {
    layoutMain:     ['top', 'tools', 'seg', 'list', 'foot'],
    layoutSettings: ['stats', 'settings', 'accounts']
  };
  const COLORS = ['accent', 'accent2', 'bg', 'surface', 'text'];
  const DEFAULTS = { accent: '', accent2: '', bg: '', surface: '', text: '', bgImage: '', btnPlay: '', btnFlag: '', btnClose: '', btnAvatar: '', btnPrimary: '', bgDim: 55, bgBlur: 0, radius: 'soft', buttonStyle: 'solid', density: 'comfy', font: 'system', noticePos: 'tr', layoutMain: ORDERS.layoutMain.join(','), layoutSettings: ORDERS.layoutSettings.join(',') };
  const KEYS = Object.keys(DEFAULTS);

  const clamp = (v, min, max, d) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
  };

  const cleanOrder = (value, all) => {
    const seen = [];
    for (const id of String(value || '').split(',')) if (all.includes(id) && !seen.includes(id)) seen.push(id);
    for (const id of all) if (!seen.includes(id)) seen.push(id);
    return seen.join(',');
  };

  const sanitize = raw => {
    const r = raw && typeof raw === 'object' ? raw : {};
    const out = { ...DEFAULTS };
    for (const k of COLORS) out[k] = HEX.test(r[k] || '') ? r[k].toLowerCase() : '';
    out.bgImage = bgOk(r.bgImage) ? r.bgImage : '';
    for (const k of Object.keys(SLOTS)) out[k] = imgOk(r[k]) ? r[k] : '';
    out.bgDim = clamp(r.bgDim, 0, 90, DEFAULTS.bgDim);
    out.bgBlur = clamp(r.bgBlur, 0, 20, DEFAULTS.bgBlur);
    for (const [k, list] of Object.entries(ENUMS)) out[k] = list.includes(r[k]) ? r[k] : DEFAULTS[k];
    for (const [k, all] of Object.entries(ORDERS)) out[k] = cleanOrder(r[k], all);
    return out;
  };

  const fromFields = value => {
    const f = value?.mapValue?.fields;
    if (!f) return sanitize({});
    const raw = {};
    for (const [k, v] of Object.entries(f)) raw[k] = v.stringValue ?? (v.integerValue != null ? Number(v.integerValue) : undefined);
    return sanitize(raw);
  };

  const toFields = theme => {
    const t = sanitize(theme);
    const fields = {};
    for (const k of KEYS) {
      if (t[k] === DEFAULTS[k]) continue;
      fields[k] = typeof t[k] === 'number' ? { integerValue: String(t[k]) } : { stringValue: t[k] };
    }
    return { mapValue: { fields } };
  };

  const ink = hex => {
    const n = parseInt(hex.slice(1), 16);
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.6 ? '#1a1220' : '#ffffff';
  };

  const apply = (theme, root) => {
    const t = sanitize(theme);
    const s = root.style;
    const set = (k, v) => v ? s.setProperty(k, v) : s.removeProperty(k);
    const text = t.text || (t.bg ? ink(t.bg) : '');
    set('--accent', t.accent);
    set('--accent-ink', t.accent ? ink(t.accent) : '');
    set('--accent-2', t.accent2);
    set('--bg', t.bg);
    set('--text', text);
    set('--muted', text ? 'color-mix(in srgb, var(--text) 58%, var(--bg))' : '');
    set('--surface', t.surface);
    set('--surface-2', t.surface ? 'color-mix(in srgb, var(--surface) 82%, var(--text))' : '');
    set('--line', t.surface ? 'color-mix(in srgb, var(--surface) 68%, var(--text))' : '');
    set('--bg-image', t.bgImage ? `url("${t.bgImage}")` : '');
    set('--bg-dim', `${t.bgDim}%`);
    set('--bg-blur', `${t.bgBlur}px`);
    for (const [k, attr] of Object.entries(SLOTS)) {
      const name = attr.replace(/^img/, '').toLowerCase();
      set(`--img-${name}`, t[k] ? `url("${t[k]}")` : '');
      if (t[k]) root.dataset[attr] = '1'; else delete root.dataset[attr];
    }
    for (const [k, all] of Object.entries(ORDERS)) {
      const base = k === 'layoutMain' ? 0 : 1;
      t[k].split(',').forEach((id, i) => s.setProperty(`--o-${id}`, String(i + base)));
    }
    root.dataset.btn = t.buttonStyle;
    root.dataset.radius = t.radius;
    root.dataset.density = t.density;
    root.dataset.font = t.font;
    if (t.bg || t.text) root.dataset.theme = ink(t.bg || '#17151f') === '#ffffff' ? 'dark' : 'light';
    else delete root.dataset.theme;
  };

  return { sanitize, fromFields, toFields, apply, imgOk, DEFAULTS, ENUMS, ORDERS, COLORS, KEYS, SLOTS };
})();
