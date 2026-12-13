const PopupUI = (() => {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const screens = { pseudo: $('pseudoScreen'), login: $('loginScreen'), main: $('mainScreen') };
  const listEl = $('list'), searchEl = $('search'), sortEl = $('sort'), filtersEl = $('filters');
  const profileModal = $('profileModal'), reportModal = $('reportModal');
  const forms = { login: $('loginForm'), register: $('registerForm'), forgot: $('forgotForm') };

  const HEX = /^#[0-9a-f]{6}$/i;
  let currentUser = null;
  let allAccounts = [];
  let reportingItem = null;
  let filter = 'all';
  let profile = null;

  const send = msg => new Promise(r => chrome.runtime.sendMessage(msg, res => r(chrome.runtime.lastError ? null : res)));
  const getLocal = keys => new Promise(r => chrome.storage.local.get(keys, r));
  const setLocal = obj => new Promise(r => chrome.storage.local.set(obj, r));

  function makeAvatar(name, size = 36) {
    const str = name || 'U';
    const hash = [...str].reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0);
    const colors = ['#ff5d8f', '#8b6cff', '#2fbf9b', '#f5a524', '#4aa8ff', '#e0569f'];
    const c = document.createElement('canvas');
    c.width = c.height = size * 2;
    const ctx = c.getContext('2d');
    ctx.fillStyle = colors[Math.abs(hash) % colors.length];
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${Math.round(size * 0.9)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(str[0].toUpperCase(), size, size + 2);
    return c.toDataURL();
  }

  const baseTitleOf = it => it.baseTitle || it.title || '';
  const seasonOf = it => it.isFilm ? null : (it.season ?? Object.values(it.episodes || {})[0]?.season ?? 1);
  const maxEpOf = eps => Math.max(0, ...Object.values(eps || {}).map(d => d.episode || 0));
  const isDone = it => !it.isFilm && !!it.totalEpisodes && maxEpOf(it.episodes) >= it.totalEpisodes;
  const pctOf = it => it.totalEpisodes ? Math.min(1, maxEpOf(it.episodes) / it.totalEpisodes) : 0;
  const reportTitleOf = it => it.isFilm ? `${baseTitleOf(it)} — ${it.filmTitle || 'Film'}` : baseTitleOf(it);
  const reportSeasonOf = it => it.isFilm ? 1 : (seasonOf(it) || 1);
  const displayTitle = it => {
    const b = baseTitleOf(it) || '(sans titre)';
    if (it.isFilm) return `${b}, ${it.filmTitle || 'Film'}`;
    const s = seasonOf(it);
    return `${b}, saison ${s}`;
  };
  const latestEpisode = it => {
    const langs = Object.keys(it.episodes || {});
    if (!langs.length) return null;
    return it.episodes[langs.reduce((a, b) => (it.episodes[a].lastSeen || 0) > (it.episodes[b].lastSeen || 0) ? a : b)];
  };

  const statsOf = items => ({
    animes: new Set(items.map(it => baseTitleOf(it).toLowerCase())).size,
    episodes: items.reduce((s, it) => s + (it.isFilm ? 0 : maxEpOf(it.episodes)), 0)
  });

  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

  const show = name => {
    for (const [k, s] of Object.entries(screens)) s.hidden = k !== name;
  };

  const showPseudoScreen = () => {
    show('pseudo');
    $('pseudoInput').value = '';
    $('pseudoError').textContent = '';
    const locals = allAccounts.filter(a => a.isLocal);
    $('pseudoExistingWrap').hidden = !locals.length;
    if (locals.length) renderAccounts($('pseudoAccountsList'), locals, switchAccount);
    setTimeout(() => $('pseudoInput').focus(), 50);
  };

  const showForm = name => {
    for (const [k, f] of Object.entries(forms)) f.hidden = k !== name;
  };

  const showLoginScreen = () => {
    show('login');
    for (const id of ['loginEmail', 'loginPassword', 'loginError', 'registerEmail', 'registerPassword', 'registerDisplayName', 'registerError', 'forgotEmail', 'forgotMsg']) {
      const n = $(id);
      if ('value' in n && n.tagName === 'INPUT') n.value = ''; else n.textContent = '';
    }
    showForm('login');
    const remotes = allAccounts.filter(a => !a.isLocal);
    $('loginExistingWrap').hidden = !remotes.length;
    if (remotes.length) renderAccounts($('loginAccountsList'), remotes, switchAccount);
  };

  let pollTimer = null;
  const startPolling = () => {
    clearInterval(pollTimer);
    send({ type: 'poll-images' });
    pollTimer = setInterval(() => send({ type: 'poll-images' }), 5000);
  };

  const showMainScreen = () => {
    show('main');
    startPolling();
    refresh();
    send({ type: 'sync-from-db' }).then(refresh);
  };

  const switchAccount = acc => {
    currentUser = acc;
    setLocal({ currentUser: acc }).then(showMainScreen);
  };

  function renderAccounts(container, accounts, onSelect) {
    container.replaceChildren();
    for (const acc of accounts) {
      const row = el('button', 'account-row');
      row.type = 'button';
      const img = el('img');
      img.alt = '';
      img.src = makeAvatar(acc.displayName, 32);
      const info = el('span');
      info.append(el('b', '', acc.displayName || 'Compte'), el('small', '', acc.email || (acc.isLocal ? 'Profil local' : '')));
      row.append(img, info);
      row.addEventListener('click', () => onSelect(acc));
      container.append(row);
    }
  }

  const storeAccount = acc => {
    const i = allAccounts.findIndex(a => a.uid === acc.uid);
    if (i >= 0) allAccounts[i] = acc; else allAccounts.push(acc);
    return setLocal({ accounts: allAccounts });
  };

  const initAuth = async () => {
    const s = await getLocal(['accounts', 'currentUser', 'authUser', 'authToken']);
    allAccounts = s.accounts || [];
    const known = s.currentUser && allAccounts.find(a => a.uid === s.currentUser.uid);
    if (known) { currentUser = s.currentUser; return showMainScreen(); }
    if (Config.isConnected() && s.authUser && s.authToken) {
      currentUser = s.authUser;
      await storeAccount(s.authUser);
      await setLocal({ currentUser: s.authUser });
      return showMainScreen();
    }
    if (allAccounts.length) return switchAccount(allAccounts[0]);
    Config.isConnected() ? showLoginScreen() : showPseudoScreen();
  };

  const doLogout = async () => {
    if (currentUser && !currentUser.isLocal) await send({ type: 'firebase-logout', uid: currentUser.uid });
    if (currentUser) allAccounts = allAccounts.filter(a => a.uid !== currentUser.uid);
    currentUser = null;
    await setLocal({ accounts: allAccounts, currentUser: null });
    closeProfile();
    const remaining = allAccounts[0];
    if (remaining) return switchAccount(remaining);
    Config.isConnected() ? showLoginScreen() : showPseudoScreen();
  };

  const fetchItems = async () => {
    const key = currentUser ? `items_${currentUser.uid}` : 'items';
    const res = await getLocal([key]);
    return Object.entries(res[key] || {}).map(([k, d]) => ({ title: k, ...d }));
  };

  const inkFor = hex => {
    const n = parseInt(hex.slice(1), 16);
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.6 ? '#1a1220' : '#ffffff';
  };

  const applyTheme = () => {
    const root = document.documentElement.style;
    const accent = profile?.plan === 'premium' && HEX.test(profile.theme?.accent || '') ? profile.theme.accent : '';
    if (accent) { root.setProperty('--accent', accent); root.setProperty('--accent-ink', inkFor(accent)); }
    else { root.removeProperty('--accent'); root.removeProperty('--accent-ink'); }
  };

  const loadProfile = async () => {
    profile = null;
    if (currentUser && !currentUser.isLocal) profile = (await getLocal([`profile_${currentUser.uid}`]))[`profile_${currentUser.uid}`] || null;
    applyTheme();
  };

  async function refresh() {
    await loadProfile();
    const items = await fetchItems();
    render(items);
    const st = statsOf(items);
    $('headStats').textContent = st.animes ? `${plural(st.animes, 'animé', 'animés')}, ${plural(st.episodes, 'épisode vu', 'épisodes vus')}` : 'Rien de suivi pour le moment';
    if (currentUser) $('profileImg').src = makeAvatar(currentUser.displayName, 38);
    if (!profileModal.hidden) fillProfile(items);
  }

  let refreshTimer = null;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !currentUser) return;
    if (!changes[`items_${currentUser.uid}`] && !changes.items && !changes[`profile_${currentUser.uid}`]) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 150);
  });

  const buildStrip = it => {
    if (it.isFilm || !it.totalEpisodes) return null;
    const total = it.totalEpisodes;
    const strip = el('div', 'strip' + (isDone(it) ? ' done' : ''));
    const segments = total <= 60 ? total : Math.ceil(total / 10);
    strip.style.setProperty('--tick', `calc(100% / ${segments} - 1px)`);
    const fill = el('div', 'strip-fill');
    fill.style.width = `${Math.round(pctOf(it) * 100)}%`;
    strip.append(fill);
    strip.setAttribute('role', 'img');
    strip.setAttribute('aria-label', `Épisode ${maxEpOf(it.episodes)} sur ${total}`);
    return strip;
  };

  const buildRow = it => {
    const row = el('article', 'row');
    const poster = el('img', 'poster');
    poster.alt = '';
    poster.loading = 'lazy';
    poster.src = it.image || 'images/placeholder.jpg';
    poster.onerror = () => { poster.onerror = null; poster.src = 'images/placeholder.jpg'; };
    const latest = latestEpisode(it);
    const open = () => { if (latest?.url) send({ type: 'focus-or-open', url: latest.url }); };
    poster.addEventListener('click', open);

    const body = el('div', 'body');
    const base = baseTitleOf(it) || '(sans titre)';
    body.append(el('h2', 'name', base));
    const s = seasonOf(it);
    const sub = it.isFilm ? (it.filmTitle || 'Film') : `Saison ${s}`;
    if (sub) body.append(el('div', 'sub', sub));
    const groups = {};
    for (const [key, d] of Object.entries(it.episodes || {})) {
      const [site, lang] = key.includes('__') ? key.split('__') : [d.site || it.sourceSite || '', key];
      (groups[site] ||= []).push({ lang, d });
    }
    for (const [site, entries] of Object.entries(groups)) {
      const line = el('div', 'chips');
      const logo = el('img', 'site-logo sm');
      logo.alt = Helpers.siteName(site);
      logo.title = Helpers.siteName(site);
      logo.src = Helpers.siteLogoUrl(site);
      line.append(logo);
      for (const { lang, d } of entries) {
        const chip = el('button', 'chip', Helpers.getLangLabel(lang));
        chip.type = 'button';
        chip.title = `Ouvrir sur ${Helpers.siteName(site) || 'le site'}`;
        if (!it.isFilm && !d.isFilm) chip.append(el('b', '', d.episode != null ? String(d.episode) : '?'));
        chip.addEventListener('click', () => { if (d.url) send({ type: 'focus-or-open', url: d.url }); });
        line.append(chip);
      }
      body.append(line);
    }
    const strip = buildStrip(it);
    if (strip) body.append(strip);

    const side = el('div', 'side');
    const big = el('div', 'big');
    if (it.isFilm) big.textContent = 'Film';
    else {
      big.textContent = String(maxEpOf(it.episodes) || '?');
      big.append(el('small', '', it.totalEpisodes ? `sur ${it.totalEpisodes}` : 'épisode'));
    }
    const actions = el('div', 'actions');
    const flag = el('button', 'icon-btn flag', '⚑');
    flag.type = 'button';
    flag.title = 'Signaler un problème';
    flag.setAttribute('aria-label', `Signaler un problème sur ${displayTitle(it)}`);
    flag.addEventListener('click', e => { e.stopPropagation(); openReport(it); });
    actions.append(flag);
    if (latest?.url) {
      const play = el('button', 'icon-btn play');
      play.type = 'button';
      play.title = `Reprendre, ${Helpers.relativeTime(it.lastSeen)}`;
      play.setAttribute('aria-label', `Reprendre ${displayTitle(it)}`);
      play.innerHTML = '<svg viewBox="0 0 10 12" aria-hidden="true"><path d="M0 0l10 6-10 6z" fill="currentColor"/></svg>';
      play.addEventListener('click', open);
      actions.append(play);
    }
    side.append(big, actions);

    const when = el('div', 'sub', Helpers.relativeTime(it.lastSeen));
    const foot = when;
    body.append(foot);

    row.append(poster, body, side);
    return row;
  };

  const emptyState = (hasItems) => {
    const box = el('div', 'empty');
    if (hasItems) box.append(el('b', '', 'Aucun résultat'), document.createTextNode('Essaie un autre filtre ou une autre recherche.'));
    else box.append(el('b', '', 'Ta liste est vide'), document.createTextNode("Regarde un épisode sur Anime-Sama, FRAnime, Voir-Anime, ADN ou Crunchyroll : il apparaîtra ici."));
    return box;
  };

  const render = all => {
    const q = searchEl.value.trim().toLowerCase();
    let list = all.filter(it => {
      if (q && !displayTitle(it).toLowerCase().includes(q)) return false;
      if (filter === 'film') return !!it.isFilm;
      if (filter === 'done') return isDone(it);
      if (filter === 'ongoing') return !it.isFilm && !isDone(it);
      return true;
    });
    const byName = (a, b) => baseTitleOf(a).localeCompare(baseTitleOf(b))
      || (!!a.isFilm - !!b.isFilm) || ((seasonOf(a) || 0) - (seasonOf(b) || 0)) || (a.filmTitle || '').localeCompare(b.filmTitle || '');
    const sort = sortEl.value;
    if (sort === 'alpha') list.sort(byName);
    else if (sort === 'alpha-desc') list.sort((a, b) => byName(b, a));
    else if (sort === 'oldest') list.sort((a, b) => (a.lastSeen || 0) - (b.lastSeen || 0));
    else if (sort === 'progress') list.sort((a, b) => pctOf(b) - pctOf(a) || byName(a, b));
    else list.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));

    const scroll = listEl.scrollTop;
    listEl.replaceChildren(...(list.length ? list.map(buildRow) : [emptyState(all.length > 0)]));
    listEl.scrollTop = scroll;
  };

  const rerender = async () => render(await fetchItems());

  const openReport = it => {
    reportingItem = it;
    $('reportAnimeTitle').textContent = displayTitle(it);
    $('reportMsg').textContent = '';
    $('reportMsg').className = 'msg';
    $('reportIssueForm').hidden = true;
    $('reportIssueDetails').value = '';
    reportModal.hidden = false;
    $('reportBtnImage').focus();
  };
  const closeReport = () => { reportModal.hidden = true; reportingItem = null; };

  const reportResult = (ok, text) => {
    const m = $('reportMsg');
    m.className = ok ? 'msg' : 'msg error';
    m.textContent = text;
    if (ok) setTimeout(closeReport, 2200);
  };

  $('reportCloseBtn').addEventListener('click', closeReport);
  reportModal.addEventListener('click', e => { if (e.target === reportModal) closeReport(); });

  $('reportBtnImage').addEventListener('click', async e => {
    if (!reportingItem) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    const r = await send({ type: 'report-image', title: reportTitleOf(reportingItem), season: reportSeasonOf(reportingItem), currentImage: reportingItem.image || '' });
    btn.disabled = false;
    reportResult(!!r?.success, r?.success ? "Signalement envoyé, l'image sera vérifiée." : (r?.error || "Le signalement n'a pas pu être envoyé"));
  });

  $('reportBtnIssue').addEventListener('click', () => {
    const f = $('reportIssueForm');
    f.hidden = !f.hidden;
    if (!f.hidden) $('reportIssueDetails').focus();
  });

  $('reportIssueSend').addEventListener('click', async e => {
    if (!reportingItem) return;
    const details = $('reportIssueDetails').value.trim();
    if (!details) return reportResult(false, 'Décris le problème avant d\'envoyer.');
    const btn = e.currentTarget;
    btn.disabled = true;
    const r = await send({ type: 'report-issue', title: reportTitleOf(reportingItem), season: reportSeasonOf(reportingItem), details });
    btn.disabled = false;
    reportResult(!!r?.success, r?.success ? 'Signalement envoyé, merci.' : (r?.error || "Le signalement n'a pas pu être envoyé"));
  });

  const submitAuth = async (btn, errEl, label, run) => {
    errEl.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Un instant…';
    try {
      const r = await run();
      if (!r?.success) throw new Error(r?.error || 'Une erreur est survenue');
      currentUser = r.user;
      await storeAccount(r.user);
      await setLocal({ currentUser: r.user });
      showMainScreen();
    } catch (e) { errEl.textContent = e.message; }
    finally { btn.disabled = false; btn.textContent = label; }
  };

  $('pseudoBtn').addEventListener('click', async () => {
    const p = $('pseudoInput').value.trim();
    if (!p) { $('pseudoError').textContent = 'Choisis un pseudo pour continuer.'; return; }
    const acc = { uid: `local_${Date.now()}`, displayName: p, isLocal: true };
    currentUser = acc;
    await storeAccount(acc);
    await setLocal({ currentUser: acc });
    showMainScreen();
  });
  $('pseudoInput').addEventListener('keydown', e => { if (e.key === 'Enter') $('pseudoBtn').click(); });

  forms.login.addEventListener('submit', e => {
    e.preventDefault();
    const email = $('loginEmail').value.trim(), password = $('loginPassword').value.trim();
    if (!email || !password) { $('loginError').textContent = 'Renseigne ton email et ton mot de passe.'; return; }
    submitAuth($('loginBtn'), $('loginError'), 'Se connecter', () => send({ type: 'firebase-login', email, password }));
  });

  forms.register.addEventListener('submit', e => {
    e.preventDefault();
    const email = $('registerEmail').value.trim(), password = $('registerPassword').value.trim(), displayName = $('registerDisplayName').value.trim();
    if (!email || !password) { $('registerError').textContent = 'Renseigne ton email et un mot de passe.'; return; }
    submitAuth($('registerBtn'), $('registerError'), 'Créer le compte', () => send({ type: 'firebase-register', email, password, displayName }));
  });

  forms.forgot.addEventListener('submit', async e => {
    e.preventDefault();
    const email = $('forgotEmail').value.trim(), msg = $('forgotMsg'), btn = $('forgotSendBtn');
    if (!email) { msg.className = 'msg error'; msg.textContent = 'Renseigne ton email.'; return; }
    btn.disabled = true;
    const r = await send({ type: 'firebase-reset-password', email });
    btn.disabled = false;
    msg.className = r?.success ? 'msg' : 'msg error';
    msg.textContent = r?.success ? 'Lien envoyé, vérifie ta boîte mail.' : (r?.error || "Le lien n'a pas pu être envoyé");
  });

  $('registerToggleBtn').addEventListener('click', () => showForm('register'));
  $('loginToggleBtn').addEventListener('click', () => showForm('login'));
  $('forgotPasswordBtn').addEventListener('click', () => { $('forgotEmail').value = $('loginEmail').value; $('forgotMsg').textContent = ''; showForm('forgot'); });
  $('forgotBackBtn').addEventListener('click', () => showForm('login'));

  searchEl.addEventListener('input', rerender);
  sortEl.addEventListener('change', rerender);
  $('siteBtn').addEventListener('click', () => chrome.tabs.create({ url: Config.SITE_URL }));

  filtersEl.addEventListener('click', e => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    filter = btn.dataset.filter;
    for (const b of filtersEl.querySelectorAll('.seg-btn')) {
      const on = b === btn;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    rerender();
  });

  const fillProfile = items => {
    const st = statsOf(items);
    $('statAnimes').textContent = st.animes;
    $('statEpisodes').textContent = st.episodes;
  };

  const showProfile = async () => {
    profileModal.hidden = false;
    $('profileCloseBtn').focus();
    if (currentUser) {
      $('profileName').textContent = currentUser.displayName || 'Utilisateur';
      $('profileEmail').textContent = currentUser.email || (currentUser.isLocal ? 'Profil local' : '');
      $('profileImgLarge').src = makeAvatar(currentUser.displayName, 64);
      const premium = profile?.plan === 'premium';
      const badge = $('planBadge');
      badge.hidden = !!currentUser.isLocal;
      badge.textContent = premium ? 'Premium' : 'Gratuit';
      badge.classList.toggle('premium', premium);
      $('memberSince').textContent = profile?.createdAt ? `Membre depuis ${new Date(profile.createdAt).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}` : '';
      fillProfile(await fetchItems());
    }
    const others = allAccounts.filter(a => a.uid !== currentUser?.uid);
    renderAccounts($('profileAccountsList'), others, acc => { closeProfile(); switchAccount(acc); });
    const s = await getLocal(['urlRedirectEnabled', 'resumeNoticeEnabled']);
    $('settingUrlRedirect').checked = s.urlRedirectEnabled !== false;
    $('settingResumeNotice').checked = s.resumeNoticeEnabled !== false;
  };
  const closeProfile = () => { profileModal.hidden = true; };

  $('profileCircle').addEventListener('click', showProfile);
  $('profileCloseBtn').addEventListener('click', closeProfile);
  profileModal.addEventListener('click', e => { if (e.target === profileModal) closeProfile(); });
  $('profileDisconnectBtn').addEventListener('click', doLogout);
  $('profileAddAccountBtn').addEventListener('click', () => { closeProfile(); Config.isConnected() ? showLoginScreen() : showPseudoScreen(); });
  $('settingUrlRedirect').addEventListener('change', e => setLocal({ urlRedirectEnabled: e.target.checked }));
  $('settingResumeNotice').addEventListener('change', e => setLocal({ resumeNoticeEnabled: e.target.checked }));
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!reportModal.hidden) closeReport(); else if (!profileModal.hidden) closeProfile();
  });

  initAuth();
})();
