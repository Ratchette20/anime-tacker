const ResumeNotice = (() => {
  const DURATION_MS = 9000;
  let host = null;

  const CSS = `
    :host { all: initial; }
    .toast {
      position: fixed; top: var(--ty, 16px); bottom: var(--by, auto); left: var(--lx, auto); right: var(--rx, 16px); width: 320px; max-width: calc(100vw - 32px);
      box-sizing: border-box; overflow: hidden; cursor: pointer;
      font: 14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif;
      color: var(--tx, #ece9f5); background: var(--bgc, #201d2b); border: 1px solid #3a3550; border-left: 4px solid var(--ac, #ff5d8f);
      border-radius: var(--rad, 10px); padding: 12px 36px 16px 14px; box-shadow: 0 10px 30px rgba(0, 0, 0, .45);
      animation: enter .28s ease-out;
    }
    .num { font-size: 26px; font-weight: 800; line-height: 1; color: var(--ac, #ff5d8f); font-variant-numeric: tabular-nums; }
    .head { font-weight: 600; margin-bottom: 4px; }
    .sub { color: #a9a4bd; font-size: 12.5px; margin-top: 4px; }
    .row { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .close {
      position: absolute; top: 6px; right: 6px; width: 24px; height: 24px; border: 0; border-radius: 6px;
      background: transparent; color: #a9a4bd; font-size: 16px; line-height: 1; cursor: pointer;
    }
    .close:hover, .close:focus-visible { background: #342f47; color: #fff; outline: none; }
    .bar { position: absolute; left: 0; bottom: 0; height: 3px; width: 100%; background: var(--ac, #ff5d8f); transform-origin: left; animation: shrink ${DURATION_MS}ms linear forwards; }
    .toast:hover .bar, .toast:focus-within .bar { animation-play-state: paused; }
    .toast.out { animation: leave .22s ease-in forwards; }
    @keyframes enter { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
    @keyframes leave { to { opacity: 0; transform: translateY(-8px); } }
    @keyframes shrink { to { transform: scaleX(0); } }
    @media (prefers-reduced-motion: reduce) { .toast, .toast.out { animation: none; } }
  `;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const dismiss = h => {
    if (!h || h.dataset.leaving) return;
    h.dataset.leaving = '1';
    if (host === h) host = null;
    const toast = h.shadowRoot.querySelector('.toast');
    if (toast) { toast.classList.add('out'); setTimeout(() => h.remove(), 240); }
    else h.remove();
  };

  const RADII = { square: '2px', soft: '10px', round: '18px', pill: '22px' };

  const paint = (toast, theme) => {
    const t = Theme.sanitize(theme);
    const set = (k, v) => { if (v) toast.style.setProperty(k, v); };
    set('--ac', t.accent);
    set('--bgc', t.surface || t.bg);
    set('--tx', t.text);
    set('--rad', RADII[t.radius]);
    const top = t.noticePos[0] === 't';
    const right = t.noticePos[1] === 'r';
    toast.style.setProperty('--ty', top ? '16px' : 'auto');
    toast.style.setProperty('--by', top ? 'auto' : '16px');
    toast.style.setProperty('--lx', right ? 'auto' : '16px');
    toast.style.setProperty('--rx', right ? '16px' : 'auto');
    return t;
  };

  const show = ({ episode, season, lang, current, theme }) => {
    dismiss(host);
    const mine = host = document.createElement('div');
    mine.id = 'at-resume-host';
    const root = mine.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;

    const toast = el('div', 'toast');
    toast.setAttribute('role', 'status');
    const t = paint(toast, theme);
    toast.append(el('div', 'head', "Attention, tu t'étais arrêté à"));
    const row = el('div', 'row');
    row.append(el('span', 'num', `Épisode ${episode}`));
    toast.append(row);
    const detail = [season ? `Saison ${season}` : '', lang ? Helpers.getLangLabel(lang) : ''].filter(Boolean).join(', ');
    toast.append(el('div', 'sub', current != null ? `${detail ? detail + '. ' : ''}Tu es sur l'épisode ${current}.` : detail));
    toast.append(el('div', 'sub', "Le site a changé d'adresse, ta progression est conservée."));

    const close = el('button', 'close', t.btnClose ? '' : '×');
    if (t.btnClose) { close.style.backgroundImage = `url("${t.btnClose}")`; close.style.backgroundSize = 'cover'; }
    close.setAttribute('aria-label', 'Fermer');
    close.addEventListener('click', e => { e.stopPropagation(); dismiss(mine); });
    const bar = el('div', 'bar');
    bar.addEventListener('animationend', () => dismiss(mine));
    toast.addEventListener('click', () => dismiss(mine));
    toast.append(close, bar);

    root.append(style, toast);
    document.documentElement.appendChild(mine);
  };

  const shouldShow = (resume, data) => {
    if (!resume || !resume.url || data.isFilm) return false;
    if (data.episode == null) return false;
    const current = Number(data.episode);
    if (!Number.isFinite(current) || resume.episode <= current) return false;
    const before = Helpers.urlHost(resume.url);
    const now = Helpers.normHost(location.hostname);
    return !!before && before !== now && Helpers.siteKey(before) === Helpers.siteKey(now);
  };

  return { show, shouldShow };
})();
