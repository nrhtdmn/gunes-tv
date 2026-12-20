/*!
 * Çocuk Kanalım — ebeveyn kontrollü, kilitli çocuk TV'si (çoklu profil)
 * Tüm veriler yalnızca bu tarayıcının localStorage alanında tutulur.
 */
(() => {
  'use strict';

  /* =========================================================
     SABİTLER
     ========================================================= */
  const STORE_KEY = 'ck.data.v1';
  const APP_ID = 'cocuk-kanalim';
  const VIDEO_RE = /^[A-Za-z0-9_-]{11}$/;
  const LIST_RE = /^[A-Za-z0-9_-]{12,64}$/;
  const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const ICONS = ['star', 'music', 'book', 'paw', 'car', 'rocket', 'palette', 'ball', 'heart', 'globe', 'sun', 'puzzle'];
  const COLORS = ['#ff5a3c', '#ff3d6e', '#b44dff', '#5b6cff', '#1fa8ff', '#13c4a3', '#5fbf3f', '#ffb21a', '#ff8a1f', '#8d6e63'];
  const AVATARS = ['bear', 'cat', 'bunny', 'panda', 'fox', 'frog', 'owl', 'lion', 'chick', 'whale'];
  const YT_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtube-nocookie.com', 'youtube-nocookie.com'];
  const EMBED_HOST = 'https://www.youtube-nocookie.com';
  const PBKDF2_ITER = 150000;
  const PARENT_IDLE_MS = 3 * 60 * 1000;   // ebeveyn paneli 3 dk işlem yapılmazsa kapanır
  const MAX_VIDEOS_PER_CHANNEL = 500;
  const MAX_PROFILES = 12;
  const MAX_CHANNELS = 40;
  const HISTORY_MAX = 30;

  /* =========================================================
     YARDIMCILAR
     ========================================================= */
  const $ = (id) => document.getElementById(id);
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style') Object.assign(el.style, v);
        else if (k.startsWith('--')) el.style.setProperty(k, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  function icon(id) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#' + id);
    svg.append(use);
    return svg;
  }
  const avatarEl = (p) => h('span', { class: 'avatar', '--c': p.color }, icon('a-' + p.avatar));

  const thumb = (id, q = 'hqdefault') => `https://i.ytimg.com/vi/${id}/${q}.jpg`;
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const fmtTime = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
  };
  const clampStr = (s, n) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n) : '');
  const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
  const fileSafe = (s) => s.toLocaleLowerCase('tr').replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'profil';

  let toastTimer;
  function toast(msg, ms = 2600) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  /* =========================================================
     DEPOLAMA
     ========================================================= */
  function newProfile(name = 'Çocuğum', i = 0) {
    return {
      id: uid(), name, avatar: AVATARS[i % AVATARS.length], color: COLORS[(i * 3) % COLORS.length],
      channels: [], dailyLimitMin: 0, hours: { from: '', to: '' },
      usage: { date: today(), seconds: 0 }, history: [],
    };
  }

  function defaults() {
    const p = newProfile();
    return {
      version: 2,
      pin: null,
      profiles: [p],
      activeProfileId: p.id,
      settings: { autoplay: true, wakeLock: true, switchNeedsPin: true },
      lockout: { fails: 0, until: 0 },
    };
  }

  function cleanVideo(v) {
    if (!v || !VIDEO_RE.test(v.id)) return null;
    return { id: v.id, title: clampStr(v.title, 200) || 'Video' };
  }

  function cleanChannel(c, keepId = true) {
    if (!c || typeof c !== 'object') return null;
    const seen = new Set();
    const videos = (Array.isArray(c.videos) ? c.videos : [])
      .map(cleanVideo)
      .filter((v) => v && !seen.has(v.id) && seen.add(v.id))
      .slice(0, MAX_VIDEOS_PER_CHANNEL);
    const sources = (Array.isArray(c.sources) ? c.sources : [])
      .filter((s) => s && ((s.type === 'playlist' && LIST_RE.test(s.id)) || (s.type === 'video' && VIDEO_RE.test(s.id))))
      .map((s) => ({ type: s.type, id: s.id }));
    const hidden = (Array.isArray(c.hidden) ? c.hidden : []).filter((id) => VIDEO_RE.test(id));
    return {
      id: keepId && typeof c.id === 'string' && /^[a-z0-9]{4,40}$/.test(c.id) ? c.id : uid(),
      name: clampStr(c.name, 24) || 'Videolar',
      icon: ICONS.includes(c.icon) ? c.icon : 'star',
      color: COLOR_RE.test(c.color) ? c.color : COLORS[0],
      sources, videos, hidden,
    };
  }

  function cleanProfile(p, i = 0, keepIds = true) {
    if (!p || typeof p !== 'object') return null;
    const base = newProfile('', i);
    const hours = p.hours || {};
    const usage = p.usage || {};
    return {
      id: keepIds && typeof p.id === 'string' && /^[a-z0-9]{4,40}$/.test(p.id) ? p.id : base.id,
      name: clampStr(p.name, 20) || `Çocuk ${i + 1}`,
      avatar: AVATARS.includes(p.avatar) ? p.avatar : base.avatar,
      color: COLOR_RE.test(p.color) ? p.color : base.color,
      channels: (Array.isArray(p.channels) ? p.channels : []).map((c) => cleanChannel(c, keepIds)).filter(Boolean).slice(0, MAX_CHANNELS),
      dailyLimitMin: Math.min(600, Math.max(0, Math.round(Number(p.dailyLimitMin) || 0))),
      hours: { from: TIME_RE.test(hours.from) ? hours.from : '', to: TIME_RE.test(hours.to) ? hours.to : '' },
      usage: { date: today(), seconds: usage.date === today() ? Math.max(0, Number(usage.seconds) || 0) : 0 },
      history: (Array.isArray(p.history) ? p.history : [])
        .filter((x) => x && VIDEO_RE.test(x.id) && Number.isFinite(x.at))
        .map((x) => ({ id: x.id, title: clampStr(x.title, 200) || 'Video', at: x.at }))
        .slice(0, HISTORY_MAX),
    };
  }

  function cleanSettings(s = {}) {
    return { autoplay: s.autoplay !== false, wakeLock: s.wakeLock !== false, switchNeedsPin: s.switchNeedsPin !== false };
  }

  function cleanDb(raw) {
    const d = defaults();
    if (!raw || typeof raw !== 'object') return d;
    if (raw.pin && typeof raw.pin.hash === 'string' && typeof raw.pin.salt === 'string') {
      d.pin = { hash: raw.pin.hash, salt: raw.pin.salt, iter: Number(raw.pin.iter) || PBKDF2_ITER };
    }
    d.settings = cleanSettings(raw.settings);
    if (raw.lockout) {
      d.lockout.fails = Math.max(0, Number(raw.lockout.fails) || 0);
      d.lockout.until = Math.max(0, Number(raw.lockout.until) || 0);
    }
    let profiles;
    if (Array.isArray(raw.profiles)) {
      profiles = raw.profiles.map((p, i) => cleanProfile(p, i)).filter(Boolean).slice(0, MAX_PROFILES);
    } else if (Array.isArray(raw.channels)) {
      // Eski sürüm (tek liste) → ilk profile taşı
      profiles = [cleanProfile({
        name: 'Çocuğum', channels: raw.channels,
        dailyLimitMin: raw.settings?.dailyLimitMin, usage: raw.usage,
      }, 0)];
    }
    if (profiles && profiles.length) d.profiles = profiles;
    d.activeProfileId = d.profiles.some((p) => p.id === raw.activeProfileId) ? raw.activeProfileId : d.profiles[0].id;
    return d;
  }

  function loadDb() {
    try { return cleanDb(JSON.parse(localStorage.getItem(STORE_KEY))); }
    catch { return defaults(); }
  }
  function saveDb() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); }
    catch { toast('Kaydedilemedi: tarayıcı depolaması dolu veya kapalı.'); }
  }

  let db = loadDb();
  saveDb(); // eski sürümden geçişi kalıcı yap

  try { navigator.storage?.persist?.(); } catch { /* yok say */ }

  const profileById = (id) => db.profiles.find((p) => p.id === id);
  const activeProfile = () => profileById(db.activeProfileId) || db.profiles[0];

  /* =========================================================
     PIN (PBKDF2-SHA256 + tuz)
     ========================================================= */
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const unhex = (s) => new Uint8Array(s.match(/../g).map((x) => parseInt(x, 16)));

  async function derive(pin, saltHex, iter) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations: iter }, key, 256);
    return hex(bits);
  }
  async function setPin(pin) {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    db.pin = { salt, iter: PBKDF2_ITER, hash: await derive(pin, salt, PBKDF2_ITER) };
    db.lockout = { fails: 0, until: 0 };
    saveDb();
  }
  async function checkPin(pin) {
    if (!db.pin) return false;
    const got = await derive(pin, db.pin.salt, db.pin.iter);
    let diff = got.length ^ db.pin.hash.length;
    for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ (db.pin.hash.charCodeAt(i) || 0);
    return diff === 0;
  }

  /* =========================================================
     GÖRÜNÜMLER
     ========================================================= */
  const views = ['start', 'picker', 'home', 'player', 'timeup', 'unlocked'];
  let currentView = 'start';
  function showView(name) {
    currentView = name;
    for (const v of views) $('view-' + v).hidden = v !== name;
    requestAnimationFrame(() => focusFirst());
  }
  const isOpen = (id) => !$(id).hidden;

  /* =========================================================
     KİLİT (TAM EKRAN) MODU
     ========================================================= */
  let locked = false;
  const fsSupported = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  const isStandaloneFs = () => matchMedia('(display-mode: fullscreen)').matches;

  async function goFullscreen() {
    const el = document.documentElement;
    try {
      if (fsSupported && !fsElement()) {
        if (el.requestFullscreen) await withTimeout(el.requestFullscreen({ navigationUI: 'hide' }), 1200);
        else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      }
    } catch { /* tarayıcı reddetti */ }
    // Chrome/Edge: tam ekranda Esc, Alt+Tab, Win, Ctrl+W gibi tuşları sayfaya yönlendirir
    try { if (navigator.keyboard?.lock) await withTimeout(navigator.keyboard.lock(), 800); } catch { /* yok say */ }
    try { await withTimeout(screen.orientation?.lock?.('landscape'), 800); } catch { /* yok say */ }
  }

  async function exitFullscreen() {
    try { navigator.keyboard?.unlock?.(); } catch { /* */ }
    try { screen.orientation?.unlock?.(); } catch { /* */ }
    try {
      if (fsElement()) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      }
    } catch { /* */ }
  }

  async function enterKidMode() {
    locked = true;
    document.body.classList.add('locked');
    $('resume').hidden = true;
    if (!db.settings.switchNeedsPin && db.profiles.length > 1) showPicker();
    else goHome();
    // Ekranı beklemeden değiştir; bazı tarayıcılarda tam ekran sözü hiç dönmeyebilir
    await withTimeout(goFullscreen(), 1500);
  }

  async function unlockAndExit() {
    locked = false;
    document.body.classList.remove('locked');
    stopPlayer();
    closeParent(false);
    $('resume').hidden = true;
    await exitFullscreen();
    releaseWakeLock();
    showView('unlocked');
  }

  function onFullscreenChange() {
    if (!locked) return;
    if (!fsElement() && fsSupported && !isStandaloneFs()) {
      pausePlayer();
      $('resume').hidden = false;
      $('btn-resume').focus();
    }
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);

  $('btn-resume').addEventListener('click', async () => {
    await goFullscreen();
    $('resume').hidden = true;
    focusFirst();
  });
  $('btn-resume-parent').addEventListener('click', () => openParentGate());

  window.addEventListener('beforeunload', (e) => {
    if (!locked) return;
    e.preventDefault();
    e.returnValue = '';
  });

  // Geri tuşu tuzağı
  history.replaceState({ ck: 0 }, '', location.href);
  history.pushState({ ck: 1 }, '', location.href);
  window.addEventListener('popstate', () => {
    history.pushState({ ck: 1 }, '', location.href);
    if (!locked) return;
    if (isOpen('pin')) { closePin(false); return; }
    if (currentView === 'player') goHome();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { pausePlayer(); releaseWakeLock(); }
    else if (locked && fsSupported && !fsElement() && !isStandaloneFs()) $('resume').hidden = false;
  });

  const inEditable = (t) => t && (t.closest?.('input, textarea, select, [contenteditable]'));
  document.addEventListener('contextmenu', (e) => { if (!inEditable(e.target)) e.preventDefault(); });
  document.addEventListener('selectstart', (e) => { if (!inEditable(e.target) && !e.target.closest?.('.parent')) e.preventDefault(); });
  document.addEventListener('dragstart', (e) => e.preventDefault());
  document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = Date.now();
    if (now - lastTouchEnd < 300 && !inEditable(e.target)) e.preventDefault();
    lastTouchEnd = now;
  }, { passive: false });

  const BLOCK_CTRL = new Set(['r', 'w', 'n', 't', 'p', 's', 'u', 'o', 'l', 'f', 'g', 'h', 'j', 'd', 'e', 'k', 'q', '+', '-', '=', '0', 'tab', 'pageup', 'pagedown']);
  window.addEventListener('keydown', (e) => {
    const k = (e.key || '').toLowerCase();
    if (['f3', 'f5', 'f6', 'f7', 'f11', 'f12', 'browserback', 'browserforward', 'browserhome', 'browsersearch'].includes(k)) { e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && (BLOCK_CTRL.has(k) || e.shiftKey)) {
      if (inEditable(e.target) && ['a', 'c', 'v', 'x', 'z', 'y'].includes(k)) return;
      e.preventDefault(); return;
    }
    if (e.altKey && (k === 'arrowleft' || k === 'arrowright' || k === 'home' || k === 'f4')) { e.preventDefault(); return; }
    if (locked && (k === 'escape' || k === 'meta' || k === 'os')) e.preventDefault();
  }, true);

  /* =========================================================
     EKRANI AÇIK TUT
     ========================================================= */
  let wakeLock = null;
  async function requestWakeLock() {
    if (!db.settings.wakeLock || wakeLock || !('wakeLock' in navigator) || document.hidden) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { wakeLock = null; }
  }
  function releaseWakeLock() {
    try { wakeLock?.release(); } catch { /* */ }
    wakeLock = null;
  }

  /* =========================================================
     PROFİL SEÇİMİ
     ========================================================= */
  function showPicker() {
    stopPlayer();
    $('picker-list').replaceChildren(...db.profiles.map((p, i) => h('button', {
      class: 'pick', type: 'button', style: { animationDelay: i * 60 + 'ms' },
      onclick: () => selectProfile(p.id),
    }, avatarEl(p), h('span', { text: p.name }))));
    showView('picker');
  }

  function selectProfile(id) {
    if (!profileById(id)) return;
    if (db.activeProfileId !== id) { db.activeProfileId = id; currentChannelId = null; saveDb(); }
    goHome();
  }

  async function requestProfileSwitch() {
    if (db.profiles.length < 2) return;
    pausePlayer();
    if (db.settings.switchNeedsPin) {
      const ok = await askPin('check', 'Profil değiştirmek için PIN girin');
      if (!ok) return;
    }
    showPicker();
  }
  $('btn-profile').addEventListener('click', requestProfileSwitch);
  $('btn-timeup-switch').addEventListener('click', requestProfileSwitch);
  $('btn-picker-parent').addEventListener('click', () => openParentGate());

  /* =========================================================
     ÇOCUK ANA EKRANI
     ========================================================= */
  let currentChannelId = null;
  const channelById = (id) => activeProfile().channels.find((c) => c.id === id);
  const visibleChannels = () => activeProfile().channels.filter((c) => c.videos.length);

  function goHome() {
    stopPlayer();
    if (timeBlock()) { showTimeUp(); return; }
    renderHome();
    showView('home');
    layoutShelf();
  }

  function renderHome() {
    const p = activeProfile();
    const pb = $('btn-profile');
    pb.hidden = db.profiles.length < 2;
    pb.replaceChildren(avatarEl(p));
    pb.setAttribute('aria-label', `${p.name} — profil değiştir`);

    const chans = visibleChannels();
    if (!chans.find((c) => c.id === currentChannelId)) currentChannelId = chans[0]?.id || null;
    const cats = $('cats');
    cats.setAttribute('role', 'tablist');
    cats.replaceChildren(...chans.map((c) => h('button', {
      class: 'cat', type: 'button', role: 'tab',
      'aria-selected': String(c.id === currentChannelId),
      '--c': c.color,
      onclick: () => selectChannel(c.id),
    }, h('span', { class: 'cat-bubble' }, icon('c-' + c.icon)), h('span', { class: 'cat-label', text: c.name }))));
    renderShelf();
  }

  function selectChannel(id) {
    if (id === currentChannelId) return;
    currentChannelId = id;
    renderHome();
    $('shelf').scrollTo({ left: 0, top: 0 });
    const sel = $('cats').querySelector('[aria-selected="true"]');
    sel?.focus({ preventScroll: true });
    sel?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }

  function renderShelf() {
    const shelf = $('shelf');
    const ch = channelById(currentChannelId);
    $('empty').hidden = !!ch;
    const col = ch ? ch.color : activeProfile().color;
    $('view-home').style.setProperty('--cat', col);
    document.documentElement.style.setProperty('--cat', col);
    if (!ch) { shelf.replaceChildren(); return; }
    shelf.replaceChildren(...ch.videos.map((v, i) => h('button', {
      class: 'card', type: 'button',
      style: { animationDelay: Math.min(i, 12) * 30 + 'ms' },
      onclick: () => openPlayer(ch.id, i),
    },
      h('div', { class: 'card-thumb' },
        h('img', { src: thumb(v.id), alt: '', loading: i < 12 ? 'eager' : 'lazy', decoding: 'async', draggable: 'false' }),
        h('span', { class: 'card-play' }, icon('i-play'))),
      h('div', { class: 'card-title', text: v.title }))));
  }

  function layoutShelf() {
    const s = $('shelf');
    if (!s || currentView !== 'home') return;
    if (matchMedia('(orientation: portrait) and (max-width: 760px)').matches) { s.style.removeProperty('--colw'); return; }
    const cs = getComputedStyle(s);
    const rows = parseInt(cs.getPropertyValue('--rows'), 10) || 2;
    const inner = s.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const gap = parseFloat(cs.rowGap) || 20;
    const cardH = (inner - gap * (rows - 1)) / rows;
    const thumbH = cardH - 68;
    const w = Math.max(200, Math.min(560, thumbH * 16 / 9));
    s.style.setProperty('--colw', Math.round(w) + 'px');
  }
  window.addEventListener('resize', () => layoutShelf());

  $('shelf').addEventListener('wheel', (e) => {
    const s = e.currentTarget;
    if (s.scrollWidth > s.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      s.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }, { passive: false });

  $('btn-lock').addEventListener('click', () => openParentGate());

  /* =========================================================
     YOUTUBE IFRAME API
     ========================================================= */
  let ytPromise = null;
  function loadYT() {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    if (ytPromise) return ytPromise;
    ytPromise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => { ytPromise = null; reject(new Error('YouTube yüklenemedi')); };
      document.head.append(s);
      setTimeout(() => { if (!(window.YT && window.YT.Player)) { ytPromise = null; reject(new Error('YouTube zaman aşımı')); } }, 20000);
    });
    return ytPromise;
  }

  /* =========================================================
     OYNATICI
     ========================================================= */
  let player = null;
  let playerReady = false;
  let playQueue = [];
  let playIndex = 0;
  let errorStreak = 0;
  let controlsTimer = null;
  let progressTimer = null;
  let pendingVideo = null;
  let lastLogged = null;

  function embedSrc(videoId) {
    const p = new URLSearchParams({
      enablejsapi: '1', autoplay: '1', controls: '0', disablekb: '1', fs: '0', rel: '0',
      iv_load_policy: '3', modestbranding: '1', playsinline: '1', cc_load_policy: '0',
      origin: location.origin, widget_referrer: location.origin,
    });
    return `${EMBED_HOST}/embed/${videoId}?${p}`;
  }

  async function openPlayer(channelId, index) {
    if (timeBlock()) { showTimeUp(); return; }
    const ch = channelById(channelId);
    if (!ch || !ch.videos.length) return;
    playQueue = ch.videos.slice();
    playIndex = Math.max(0, Math.min(index, playQueue.length - 1));
    errorStreak = 0;
    document.documentElement.style.setProperty('--accent', ch.color);
    showView('player');
    renderUpNext();
    await playCurrent();
  }

  async function playCurrent() {
    const v = playQueue[playIndex];
    if (!v) return;
    $('now-title').textContent = v.title;
    $('player-loading').classList.remove('done');
    $('paused-cover').hidden = true;
    markUpNext();
    showControls();

    try { await loadYT(); }
    catch {
      toast('Videolar yüklenemedi. İnternet bağlantısını kontrol edin.', 4000);
      $('player-loading').classList.add('done');
      return;
    }

    if (!player) {
      const iframe = h('iframe', {
        src: embedSrc(v.id),
        title: 'Video',
        allow: 'autoplay; encrypted-media',
        // allow-popups YOK: YouTube logosuna/başlığa tıklanıp dışarı çıkılamaz
        sandbox: 'allow-scripts allow-same-origin',
        referrerpolicy: 'strict-origin-when-cross-origin',
        tabindex: '-1',
      });
      $('yt-host').replaceChildren(iframe);
      playerReady = false;
      player = new YT.Player(iframe, {
        events: {
          onReady: () => {
            playerReady = true;
            if (pendingVideo) { const id = pendingVideo; pendingVideo = null; player.loadVideoById(id); }
            else player.playVideo();
            startProgress();
          },
          onStateChange: onPlayerState,
          onError: onPlayerError,
        },
      });
      autoplayWatch();
    } else if (playerReady) {
      player.loadVideoById(v.id);
      autoplayWatch();
    } else {
      pendingVideo = v.id;
    }
  }

  let autoplayTimer;
  function autoplayWatch() {
    clearTimeout(autoplayTimer);
    autoplayTimer = setTimeout(() => {
      if (currentView !== 'player') return;
      const st = player?.getPlayerState?.();
      if (st !== 1 && st !== 3) {
        $('player-loading').classList.add('done');
        $('paused-cover').hidden = false;
        $('btn-big-play').focus();
      }
    }, 4000);
  }

  function logHistory() {
    const v = playQueue[playIndex];
    if (!v || lastLogged === v.id + ':' + playIndex) return;
    lastLogged = v.id + ':' + playIndex;
    const p = activeProfile();
    p.history = [{ id: v.id, title: v.title, at: Date.now() }, ...p.history.filter((x) => x.id !== v.id)].slice(0, HISTORY_MAX);
    saveDb();
  }

  function onPlayerState(e) {
    const S = YT.PlayerState;
    if (e.data === S.PLAYING) {
      errorStreak = 0;
      $('player-loading').classList.add('done');
      $('paused-cover').hidden = true;
      setPlayIcon(true);
      requestWakeLock();
      logHistory();
      if (currentView !== 'player' || (locked && !$('resume').hidden) || isOpen('pin') || isOpen('parent')) pausePlayer();
    } else if (e.data === S.PAUSED) {
      setPlayIcon(false);
      $('paused-cover').hidden = false;
      releaseWakeLock();
    } else if (e.data === S.ENDED) {
      setPlayIcon(false);
      releaseWakeLock();
      if (db.settings.autoplay && playQueue.length > 1) next();
      else if (db.settings.autoplay && playQueue.length === 1) { player.seekTo(0, true); player.playVideo(); }
      else $('paused-cover').hidden = false;
    }
  }

  function onPlayerError(e) {
    errorStreak++;
    if (errorStreak >= Math.min(playQueue.length, 8)) {
      toast('Bu kategorideki videolar şu an oynatılamıyor.', 3500);
      setTimeout(goHome, 1200);
      return;
    }
    const msg = (e.data === 101 || e.data === 150 || e.data === 153) ? 'Bu video burada oynatılamıyor, sıradakine geçiliyor…' : 'Video açılamadı, sıradakine geçiliyor…';
    toast(msg);
    setTimeout(() => { if (currentView === 'player') next(); }, 1200);
  }

  function setPlayIcon(playing) {
    $('btn-play').querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play');
  }

  function togglePlay() {
    if (!player || !playerReady) return;
    const st = player.getPlayerState();
    if (st === 1 || st === 3) player.pauseVideo();
    else {
      if (timeBlock()) { showTimeUp(); return; }
      if (st === 0) player.seekTo(0, true);
      player.playVideo();
    }
    showControls();
  }
  function pausePlayer() { try { if (player && playerReady) player.pauseVideo(); } catch { /* */ } }
  function stopPlayer() {
    clearTimeout(autoplayTimer);
    try { if (player && playerReady) player.stopVideo(); } catch { /* */ }
    releaseWakeLock();
  }
  function next() { if (!playQueue.length) return; playIndex = (playIndex + 1) % playQueue.length; playCurrent(); }
  function prev() {
    if (!playQueue.length) return;
    if (playerReady && player.getCurrentTime() > 5) { player.seekTo(0, true); return; }
    playIndex = (playIndex - 1 + playQueue.length) % playQueue.length;
    playCurrent();
  }

  function renderUpNext() {
    $('upnext').replaceChildren(...playQueue.map((v, i) => h('button', {
      class: 'up-card', type: 'button', 'data-i': String(i),
      onclick: () => { playIndex = i; playCurrent(); },
    }, h('img', { src: thumb(v.id, 'mqdefault'), alt: '', loading: 'lazy', draggable: 'false' }), h('span', { text: v.title }))));
  }
  function markUpNext() {
    const cards = $('upnext').children;
    for (const c of cards) c.classList.toggle('current', Number(c.dataset.i) === playIndex);
    cards[playIndex]?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }

  function showControls() {
    $('controls').classList.add('show');
    clearTimeout(controlsTimer);
    controlsTimer = setTimeout(hideControls, 4000);
  }
  function hideControls() {
    const st = player?.getPlayerState?.();
    if (st === 2 || st === 0) return;
    if ($('controls').contains(document.activeElement) && lastKeyNav > Date.now() - 4000) {
      controlsTimer = setTimeout(hideControls, 4000);
      return;
    }
    $('controls').classList.remove('show');
  }
  function hideControlsNow() {
    const st = player?.getPlayerState?.();
    if (st === 2 || st === 0) return;
    $('controls').classList.remove('show');
  }

  function startProgress() {
    clearInterval(progressTimer);
    progressTimer = setInterval(() => {
      if (!playerReady || currentView !== 'player') return;
      const cur = player.getCurrentTime?.() || 0;
      const dur = player.getDuration?.() || 0;
      const pct = dur ? (cur / dur) * 100 : 0;
      $('progress-fill').style.width = pct + '%';
      $('progress-knob').style.left = pct + '%';
      $('time-cur').textContent = fmtTime(cur);
      $('time-dur').textContent = fmtTime(dur);
    }, 300);
  }

  function seekFromEvent(e) {
    if (!playerReady) return;
    const r = $('progress').getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const dur = player.getDuration() || 0;
    if (dur) player.seekTo(frac * dur, true);
    showControls();
  }
  let seeking = false;
  $('progress').addEventListener('pointerdown', (e) => { seeking = true; $('progress').setPointerCapture(e.pointerId); seekFromEvent(e); });
  $('progress').addEventListener('pointermove', (e) => { if (seeking) seekFromEvent(e); });
  $('progress').addEventListener('pointerup', () => { seeking = false; });

  $('shield').addEventListener('click', () => {
    if ($('controls').classList.contains('show')) hideControlsNow();
    else showControls();
  });
  $('controls').addEventListener('pointerdown', () => showControls());
  $('btn-play').addEventListener('click', togglePlay);
  $('btn-big-play').addEventListener('click', togglePlay);
  $('btn-next').addEventListener('click', () => { next(); showControls(); });
  $('btn-prev').addEventListener('click', () => { prev(); showControls(); });
  $('btn-home').addEventListener('click', goHome);
  $('btn-lock-player').addEventListener('click', () => { pausePlayer(); openParentGate(); });

  /* =========================================================
     SÜRE SINIRI VE İZLEME SAATLERİ (profil başına)
     ========================================================= */
  const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  function rollUsage(p) { if (p.usage.date !== today()) p.usage = { date: today(), seconds: 0 }; }

  // 'limit' | 'hours' | null
  function timeBlock() {
    if (!locked) return null;
    const p = activeProfile();
    rollUsage(p);
    const { from, to } = p.hours;
    if (from && to && from !== to) {
      const n = nowHM();
      const inside = from < to ? (n >= from && n < to) : (n >= from || n < to);
      if (!inside) return 'hours';
    }
    if (p.dailyLimitMin > 0 && p.usage.seconds >= p.dailyLimitMin * 60) return 'limit';
    return null;
  }

  function showTimeUp() {
    stopPlayer();
    const why = timeBlock();
    const p = activeProfile();
    if (why === 'hours') {
      $('timeup-title').textContent = 'Şimdi dinlenme zamanı';
      $('timeup-text').textContent = `${p.name}, izleme saatin ${p.hours.from} – ${p.hours.to} arası.`;
    } else {
      $('timeup-title').textContent = 'Bugünlük bu kadar!';
      $('timeup-text').textContent = `Aferin ${p.name}! Gözlerin biraz dinlensin. Yarın yine izleriz.`;
    }
    $('btn-timeup-switch').hidden = db.profiles.length < 2;
    showView('timeup');
  }

  let usageTick = 0;
  setInterval(() => {
    // izleme saati bittiyse oynatırken bile kapat
    if (locked && (currentView === 'home' || currentView === 'player') && timeBlock() === 'hours') { showTimeUp(); return; }
    if (!player || !playerReady || document.hidden || currentView !== 'player') return;
    if (player.getPlayerState?.() !== 1) return;
    const p = activeProfile();
    rollUsage(p);
    p.usage.seconds += 1;
    if (++usageTick % 10 === 0) saveDb();
    if (timeBlock()) { saveDb(); showTimeUp(); }
  }, 1000);
  $('btn-timeup-parent').addEventListener('click', () => openParentGate());

  /* =========================================================
     PIN EKRANI
     ========================================================= */
  let pinState = null;
  const PIN_MIN = 4, PIN_MAX = 8;

  function buildPad() {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'];
    $('pin-pad').replaceChildren(...keys.map((k) => {
      if (k === 'del') return h('button', { class: 'pin-key', type: 'button', 'aria-label': 'Sil', onclick: () => pinInput('del') }, icon('i-backspace'));
      if (k === 'ok') return h('button', { class: 'pin-key ok', type: 'button', text: 'Tamam', onclick: () => pinInput('ok') });
      return h('button', { class: 'pin-key', type: 'button', text: k, onclick: () => pinInput(k) });
    }));
  }
  buildPad();

  function renderPinDots() {
    const n = Math.max(PIN_MIN, pinState.buf.length);
    $('pin-dots').replaceChildren(...Array.from({ length: n }, (_, i) => h('i', { class: i < pinState.buf.length ? 'on' : '' })));
  }
  function setPinHint(text, err = false) {
    const el = $('pin-hint');
    el.textContent = text;
    el.classList.toggle('err', err);
  }

  function askPin(mode, hint) {
    return new Promise((resolve) => {
      if (!window.crypto?.subtle) {
        toast('PIN için güvenli bağlantı (https) gerekli.', 4000);
        resolve(false);
        return;
      }
      if (pinState) closePin(false);
      pinState = { mode, buf: '', first: '', resolve, busy: false, hint: hint || 'Devam etmek için PIN girin' };
      $('pin-title').textContent = mode === 'check' ? "Ebeveyn PIN'i" : 'Yeni PIN oluştur';
      setPinHint(mode === 'check' ? pinState.hint : `${PIN_MIN}-${PIN_MAX} haneli bir PIN seçin`);
      renderPinDots();
      $('pin').hidden = false;
      $('pin-pad').classList.remove('locked');
      checkLockout();
      requestAnimationFrame(() => $('pin-pad').querySelector('.pin-key')?.focus());
    });
  }

  function closePin(result) {
    if (!pinState) return;
    const r = pinState.resolve;
    pinState = null;
    $('pin').hidden = true;
    clearInterval(lockoutTimer);
    r(result);
    if (!result) focusFirst();
  }

  let lockoutTimer;
  function checkLockout() {
    clearInterval(lockoutTimer);
    const tick = () => {
      const left = Math.ceil((db.lockout.until - Date.now()) / 1000);
      if (left > 0 && pinState?.mode === 'check') {
        $('pin-pad').classList.add('locked');
        setPinHint(`Çok fazla hatalı deneme. ${left} sn bekleyin.`, true);
        return true;
      }
      if ($('pin-pad').classList.contains('locked')) {
        $('pin-pad').classList.remove('locked');
        setPinHint(pinState?.hint || 'Devam etmek için PIN girin');
      }
      clearInterval(lockoutTimer);
      return false;
    };
    if (tick()) lockoutTimer = setInterval(tick, 500);
  }

  function shakeDots() {
    const d = $('pin-dots');
    d.classList.remove('shake');
    void d.offsetWidth;
    d.classList.add('shake');
  }

  async function pinInput(k) {
    if (!pinState || pinState.busy) return;
    if ($('pin-pad').classList.contains('locked')) return;
    if (k === 'del') { pinState.buf = pinState.buf.slice(0, -1); renderPinDots(); return; }
    if (k !== 'ok') {
      if (pinState.buf.length >= PIN_MAX) return;
      pinState.buf += k;
      renderPinDots();
      return;
    }
    const pin = pinState.buf;
    if (pin.length < PIN_MIN) { setPinHint(`En az ${PIN_MIN} hane girin`, true); shakeDots(); return; }

    if (pinState.mode === 'create') {
      if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
        setPinHint('Çok kolay bir PIN. Başka bir tane seçin.', true); shakeDots();
        pinState.buf = ''; renderPinDots(); return;
      }
      pinState.first = pin; pinState.buf = ''; pinState.mode = 'confirm';
      setPinHint('PIN’i tekrar girin'); renderPinDots();
      return;
    }
    if (pinState.mode === 'confirm') {
      if (pin !== pinState.first) {
        setPinHint('PIN’ler eşleşmedi. Baştan başlayın.', true); shakeDots();
        pinState.mode = 'create'; pinState.first = ''; pinState.buf = ''; renderPinDots(); return;
      }
      pinState.busy = true;
      await setPin(pin);
      toast('PIN kaydedildi');
      closePin(true);
      return;
    }
    pinState.busy = true;
    setPinHint('Kontrol ediliyor…');
    const ok = await checkPin(pin);
    if (!pinState) return;
    pinState.busy = false;
    if (ok) {
      db.lockout = { fails: 0, until: 0 }; saveDb();
      closePin(true);
    } else {
      db.lockout.fails++;
      if (db.lockout.fails >= 5) {
        const secs = Math.min(15 * 60, 30 * 2 ** (db.lockout.fails - 5));
        db.lockout.until = Date.now() + secs * 1000;
      }
      saveDb();
      pinState.buf = ''; renderPinDots(); shakeDots();
      setPinHint('Yanlış PIN', true);
      checkLockout();
    }
  }

  $('pin-close').addEventListener('click', () => closePin(false));
  window.addEventListener('keydown', (e) => {
    if (!pinState) return;
    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      if (document.activeElement?.classList.contains('pin-key')) document.activeElement.blur();
      pinInput(e.key);
    } else if (e.key === 'Backspace') { e.preventDefault(); pinInput('del'); }
    else if (e.key === 'Enter' && !(document.activeElement?.classList.contains('pin-key'))) { e.preventDefault(); pinInput('ok'); }
  });

  async function openParentGate() {
    pausePlayer();
    if (!db.pin) {
      const created = await askPin('create');
      if (!created) return;
    } else {
      const ok = await askPin('check');
      if (!ok) return;
    }
    openParent();
  }

  /* =========================================================
     EBEVEYN PANELİ
     ========================================================= */
  let parentIdle;
  let addIcon = ICONS[0];
  let addColor = COLORS[0];
  let editProfileId = null;
  const addAlso = new Set();
  const expanded = new Set();
  const editProfile = () => profileById(editProfileId) || activeProfile();

  function bumpParentIdle() {
    clearTimeout(parentIdle);
    parentIdle = setTimeout(() => {
      if (isOpen('parent')) { closeParent(true); toast('Ebeveyn paneli güvenlik için kapatıldı.'); }
    }, PARENT_IDLE_MS);
  }
  ['pointerdown', 'keydown', 'input'].forEach((ev) => $('parent').addEventListener(ev, bumpParentIdle, true));

  function openParent() {
    $('resume').hidden = true;
    editProfileId = activeProfile().id;
    addAlso.clear();
    $('import-box').hidden = true;
    renderParent();
    $('parent').hidden = false;
    $('parent').querySelector('.parent-body').scrollTop = 0;
    bumpParentIdle();
  }

  function closeParent(backToKid = true) {
    clearTimeout(parentIdle);
    if (!isOpen('parent')) return;
    $('parent').hidden = true;
    if (!backToKid) return;
    if (locked) {
      if (fsSupported && !fsElement() && !isStandaloneFs()) $('resume').hidden = false;
      goHome();
    } else {
      showView(db.pin ? 'unlocked' : 'start');
      updateStart();
    }
  }

  $('parent-done').addEventListener('click', async () => {
    if (!locked) { closeParent(false); await enterKidMode(); return; }
    closeParent(true);
    if (fsSupported && !fsElement() && !isStandaloneFs()) {
      await goFullscreen();
      if (fsElement()) $('resume').hidden = true;
    }
  });
  $('unlock-exit').addEventListener('click', unlockAndExit);

  function renderParent() {
    renderProfiles();
    renderPickers();
    renderAddAlso();
    renderTargets();
    renderChanList();
    renderTimeSettings();
    renderHistory();
    renderGeneral();
    for (const el of document.querySelectorAll('[data-prof-name]')) el.textContent = db.profiles.length > 1 ? editProfile().name : '';
  }

  /* ---------- profiller ---------- */
  function renderProfiles() {
    const ep = editProfile();
    $('prof-tabs').replaceChildren(
      ...db.profiles.map((p) => h('button', {
        class: 'prof-tab', type: 'button', 'aria-pressed': String(p.id === ep.id), '--c': p.color,
        onclick: () => { editProfileId = p.id; expanded.clear(); addAlso.clear(); renderParent(); },
      }, avatarEl(p), h('span', { text: p.name }), p.id === db.activeProfileId ? h('span', { class: 'badge', text: 'İzleyen' }) : null)),
      db.profiles.length < MAX_PROFILES ? h('button', {
        class: 'prof-tab add', type: 'button',
        onclick: () => {
          const p = newProfile(`Çocuk ${db.profiles.length + 1}`, db.profiles.length);
          db.profiles.push(p);
          editProfileId = p.id;
          saveDb(); renderParent();
          $('prof-name').focus(); $('prof-name').select();
          toast('Yeni profil eklendi. Adını ve avatarını seçin.');
        },
      }, icon('i-plus'), 'Yeni profil') : null,
    );

    $('prof-name').value = ep.name;
    $('prof-avatar').replaceChildren(...AVATARS.map((a) => h('button', {
      class: 'avatar-opt', type: 'button', 'aria-label': a, 'aria-pressed': String(a === ep.avatar), '--c': ep.color,
      onclick: () => { ep.avatar = a; saveDb(); renderProfiles(); renderAddAlso(); },
    }, h('span', { class: 'avatar', '--c': ep.color }, icon('a-' + a)))));
    $('prof-color').replaceChildren(...COLORS.map((c) => h('button', {
      class: 'color-opt', type: 'button', 'aria-label': c, 'aria-pressed': String(c === ep.color), '--c': c,
      onclick: () => { ep.color = c; saveDb(); renderProfiles(); renderAddAlso(); },
    })));
    $('prof-activate').disabled = ep.id === db.activeProfileId;
    $('prof-activate').textContent = ep.id === db.activeProfileId ? 'Şu an bu profil izliyor' : 'Bu profille izlet';

    const slot = $('prof-delete-slot');
    slot.replaceChildren(db.profiles.length > 1
      ? confirmBtn('Profili sil', `“${ep.name}” silinsin mi?`, 'ghost', () => {
        db.profiles = db.profiles.filter((p) => p.id !== ep.id);
        if (db.activeProfileId === ep.id) db.activeProfileId = db.profiles[0].id;
        editProfileId = db.activeProfileId;
        currentChannelId = null;
        saveDb(); renderParent();
        toast('Profil silindi');
      })
      : '');
  }

  $('prof-name').addEventListener('change', () => {
    const ep = editProfile();
    ep.name = clampStr($('prof-name').value, 20) || ep.name;
    $('prof-name').value = ep.name;
    saveDb(); renderParent();
  });
  $('prof-activate').addEventListener('click', () => {
    db.activeProfileId = editProfile().id;
    currentChannelId = null;
    saveDb(); renderParent();
    toast(`Artık “${editProfile().name}” izliyor`);
  });

  /* ---------- ekleme formu ---------- */
  function renderPickers() {
    $('icon-pick').replaceChildren(...ICONS.map((ic) => h('button', {
      class: 'icon-opt', type: 'button', 'aria-label': ic, 'aria-pressed': String(ic === addIcon), '--pick': addColor,
      onclick: () => { addIcon = ic; renderPickers(); },
    }, icon('c-' + ic))));
    $('color-pick').replaceChildren(...COLORS.map((c) => h('button', {
      class: 'color-opt', type: 'button', 'aria-label': c, 'aria-pressed': String(c === addColor), '--c': c,
      onclick: () => { addColor = c; renderPickers(); },
    })));
  }

  function renderAddAlso() {
    const others = db.profiles.filter((p) => p.id !== editProfile().id);
    $('add-also-wrap').hidden = !others.length;
    for (const id of [...addAlso]) if (!others.some((p) => p.id === id)) addAlso.delete(id);
    $('add-also').replaceChildren(...others.map((p) => h('button', {
      class: 'chip', type: 'button', 'aria-pressed': String(addAlso.has(p.id)), '--c': p.color,
      onclick: () => { addAlso.has(p.id) ? addAlso.delete(p.id) : addAlso.add(p.id); renderAddAlso(); },
    }, avatarEl(p), p.name)));
  }

  function renderTargets() {
    const sel = $('add-target');
    const cur = sel.value;
    const chans = editProfile().channels;
    sel.replaceChildren(h('option', { value: '', text: 'Yeni kategori' }), ...chans.map((c) => h('option', { value: c.id, text: c.name })));
    sel.value = chans.some((c) => c.id === cur) ? cur : '';
    syncTarget();
  }
  function syncTarget() {
    const isNew = !$('add-target').value;
    $('add-name').disabled = !isNew;
    for (const id of ['icon-pick', 'color-pick']) {
      const f = $(id).closest('.field');
      f.style.opacity = isNew ? '1' : '.4';
      f.style.pointerEvents = isNew ? '' : 'none';
    }
  }
  $('add-target').addEventListener('change', syncTarget);

  /* ---------- süre ---------- */
  function renderTimeSettings() {
    const p = editProfile();
    rollUsage(p);
    $('limit-val').textContent = p.dailyLimitMin ? `${p.dailyLimitMin} dk` : 'Sınırsız';
    $('usage-text').textContent = `${Math.floor(p.usage.seconds / 60)} dk ${p.usage.seconds % 60} sn`;
    $('hours-from').value = p.hours.from;
    $('hours-to').value = p.hours.to;
  }
  const LIMIT_STEPS = [0, 15, 30, 45, 60, 75, 90, 120, 150, 180, 240];
  function stepLimit(dir) {
    const p = editProfile();
    const cur = p.dailyLimitMin;
    let i = LIMIT_STEPS.findIndex((s) => s >= cur);
    if (i < 0) i = LIMIT_STEPS.length - 1;
    if (LIMIT_STEPS[i] !== cur && dir < 0) i++;
    i = Math.max(0, Math.min(LIMIT_STEPS.length - 1, i + dir));
    p.dailyLimitMin = LIMIT_STEPS[i];
    saveDb(); renderTimeSettings();
  }
  $('limit-minus').addEventListener('click', () => stepLimit(-1));
  $('limit-plus').addEventListener('click', () => stepLimit(1));
  $('usage-reset').addEventListener('click', () => {
    editProfile().usage = { date: today(), seconds: 0 };
    saveDb(); renderTimeSettings(); toast('Bugünkü süre sıfırlandı');
  });
  function saveHours() {
    const p = editProfile();
    const f = $('hours-from').value, t = $('hours-to').value;
    p.hours = { from: TIME_RE.test(f) ? f : '', to: TIME_RE.test(t) ? t : '' };
    saveDb();
    if ((p.hours.from && !p.hours.to) || (!p.hours.from && p.hours.to)) toast('Başlangıç ve bitiş saatinin ikisini de girin.');
  }
  $('hours-from').addEventListener('change', saveHours);
  $('hours-to').addEventListener('change', saveHours);
  $('hours-clear').addEventListener('click', () => { editProfile().hours = { from: '', to: '' }; saveDb(); renderTimeSettings(); });

  /* ---------- geçmiş ---------- */
  function renderHistory() {
    const p = editProfile();
    const box = $('history');
    if (!p.history.length) { box.replaceChildren(h('div', { class: 'muted', text: 'Henüz izlenen video yok.' })); return; }
    const fmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    box.replaceChildren(
      ...p.history.map((x) => h('div', { class: 'vid-row' },
        h('img', { src: thumb(x.id, 'mqdefault'), alt: '', loading: 'lazy' }),
        h('div', { class: 't', text: x.title }),
        h('small', { text: fmt.format(x.at) }))),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn small', type: 'button', text: 'Geçmişi temizle', onclick: () => { p.history = []; saveDb(); renderHistory(); } })),
    );
  }

  /* ---------- genel ---------- */
  function renderGeneral() {
    $('set-autoplay').checked = db.settings.autoplay;
    $('set-wakelock').checked = db.settings.wakeLock;
    $('set-switchpin').checked = db.settings.switchNeedsPin;
  }
  $('set-autoplay').addEventListener('change', (e) => { db.settings.autoplay = e.target.checked; saveDb(); });
  $('set-wakelock').addEventListener('change', (e) => { db.settings.wakeLock = e.target.checked; saveDb(); if (!e.target.checked) releaseWakeLock(); });
  $('set-switchpin').addEventListener('change', (e) => { db.settings.switchNeedsPin = e.target.checked; saveDb(); });
  $('pin-change').addEventListener('click', async () => {
    const ok = await askPin('check');
    if (!ok) return;
    const created = await askPin('create');
    if (created) toast('PIN değiştirildi');
  });

  /* ---------- kategori listesi ---------- */
  function confirmBtn(label, confirmLabel, cls, onConfirm) {
    let armed = false, t;
    const b = h('button', { class: `btn small ${cls}`, type: 'button', text: label });
    b.addEventListener('click', () => {
      if (!armed) {
        armed = true; b.textContent = confirmLabel; b.classList.add('danger');
        t = setTimeout(() => { armed = false; b.textContent = label; b.classList.remove('danger'); }, 3000);
        return;
      }
      clearTimeout(t);
      onConfirm();
    });
    return b;
  }

  function renderChanList() {
    const list = $('chan-list');
    const ep = editProfile();
    if (!ep.channels.length) {
      list.replaceChildren(h('div', { class: 'chan-empty', text: `${ep.name} için henüz kategori yok. Yukarıdan bir YouTube oynatma listesi bağlantısı ekleyin.` }));
      return;
    }
    list.replaceChildren(...ep.channels.map((c, idx) => {
      const hasPl = c.sources.some((s) => s.type === 'playlist');
      const open = expanded.has(c.id);
      const row = h('div', { class: 'chan-row' },
        h('span', { class: 'chan-ico', '--c': c.color }, icon('c-' + c.icon)),
        h('div', { class: 'chan-info' },
          h('div', { class: 'chan-name', text: c.name }),
          h('div', { class: 'chan-meta', text: `${c.videos.length} video · ${c.sources.filter((s) => s.type === 'playlist').length} liste` })),
        h('div', { class: 'chan-actions' },
          h('button', { class: 'btn small', type: 'button', 'aria-label': 'Yukarı', text: '▲', disabled: idx === 0, onclick: () => moveChan(idx, -1) }),
          h('button', { class: 'btn small', type: 'button', 'aria-label': 'Aşağı', text: '▼', disabled: idx === ep.channels.length - 1, onclick: () => moveChan(idx, 1) }),
          h('button', { class: 'btn small', type: 'button', text: open ? 'Kapat' : 'Düzenle', onclick: () => { open ? expanded.delete(c.id) : expanded.add(c.id); renderChanList(); } }),
          hasPl ? h('button', { class: 'btn small', type: 'button', text: 'Yenile', onclick: (e) => refreshChannel(c.id, e.currentTarget) }) : null,
          confirmBtn('Sil', 'Emin misiniz?', '', () => { ep.channels = ep.channels.filter((x) => x.id !== c.id); saveDb(); renderParent(); toast('Kategori silindi'); })));
      const box = h('div', { class: 'chan' }, row);
      if (open) box.append(renderChanEditor(c));
      return box;
    }));
  }

  // Kategoriyi başka bir profile ekler (aynı adda kategori varsa videoları birleştirir)
  function mergeChannelInto(profile, src) {
    let dst = profile.channels.find((x) => x.name.toLocaleLowerCase('tr') === src.name.toLocaleLowerCase('tr'));
    if (!dst) {
      if (profile.channels.length >= MAX_CHANNELS) return 0;
      dst = cleanChannel({ ...src, videos: [], hidden: [] }, false);
      profile.channels.push(dst);
    }
    const have = new Set(dst.videos.map((v) => v.id));
    let n = 0;
    for (const v of src.videos) {
      if (have.has(v.id) || dst.hidden.includes(v.id) || dst.videos.length >= MAX_VIDEOS_PER_CHANNEL) continue;
      dst.videos.push({ ...v }); have.add(v.id); n++;
    }
    for (const s of src.sources) if (!dst.sources.some((x) => x.type === s.type && x.id === s.id)) dst.sources.push({ ...s });
    return n;
  }

  function renderChanEditor(c) {
    const nameInput = h('input', { type: 'text', maxlength: '24', value: c.name });
    nameInput.addEventListener('change', () => {
      c.name = clampStr(nameInput.value, 24) || c.name;
      saveDb(); renderChanList(); renderTargets();
    });
    const icons = h('div', { class: 'icon-pick' }, ICONS.map((ic) => h('button', {
      class: 'icon-opt', type: 'button', 'aria-pressed': String(ic === c.icon), '--pick': c.color,
      onclick: () => { c.icon = ic; saveDb(); renderChanList(); },
    }, icon('c-' + ic))));
    const colors = h('div', { class: 'color-pick' }, COLORS.map((col) => h('button', {
      class: 'color-opt', type: 'button', 'aria-pressed': String(col === c.color), '--c': col,
      onclick: () => { c.color = col; saveDb(); renderChanList(); },
    })));

    const others = db.profiles.filter((p) => p.id !== editProfile().id);
    let copyRow = null;
    if (others.length) {
      const sel = h('select', { 'aria-label': 'Hedef profil' },
        h('option', { value: '*', text: 'Tüm diğer profiller' }),
        ...others.map((p) => h('option', { value: p.id, text: p.name })));
      copyRow = h('div', { class: 'field' }, h('span', { text: 'Başka profile kopyala' }),
        h('div', { class: 'copy-row' }, sel, h('button', {
          class: 'btn small', type: 'button', text: 'Kopyala',
          onclick: () => {
            const targets = sel.value === '*' ? others : [profileById(sel.value)].filter(Boolean);
            let total = 0;
            for (const p of targets) total += mergeChannelInto(p, c);
            saveDb();
            toast(`“${c.name}” → ${targets.map((p) => p.name).join(', ')} (${total} video)`, 3500);
          },
        })));
    }

    const vids = c.videos.length
      ? c.videos.map((v) => h('div', { class: 'vid-row' },
        h('img', { src: thumb(v.id, 'mqdefault'), alt: '', loading: 'lazy' }),
        h('div', { class: 't', text: v.title }),
        h('button', {
          class: 'btn small ghost', type: 'button', text: 'Kaldır',
          onclick: () => {
            c.videos = c.videos.filter((x) => x.id !== v.id);
            if (!c.hidden.includes(v.id)) c.hidden.push(v.id);
            saveDb(); renderChanList();
          },
        })))
      : [h('div', { class: 'muted', text: 'Bu kategoride video yok.' })];
    const restore = c.hidden.length
      ? h('button', { class: 'btn small', type: 'button', text: `Kaldırılan ${c.hidden.length} videoyu yenilemede geri getir`, onclick: () => { c.hidden = []; saveDb(); renderChanList(); toast('“Yenile” ile kaldırılan videolar geri gelir'); } })
      : null;
    return h('div', { class: 'chan-videos' },
      h('label', { class: 'field' }, h('span', { text: 'Ad' }), nameInput),
      h('div', { class: 'field' }, h('span', { text: 'Simge' }), icons),
      h('div', { class: 'field' }, h('span', { text: 'Renk' }), colors),
      copyRow,
      h('div', { class: 'field' }, h('span', { text: 'Videolar' })),
      ...vids, restore);
  }

  function moveChan(i, d) {
    const chans = editProfile().channels;
    const j = i + d;
    if (j < 0 || j >= chans.length) return;
    [chans[i], chans[j]] = [chans[j], chans[i]];
    saveDb(); renderChanList(); renderTargets();
  }

  /* ---------- bağlantı çözümleme ---------- */
  function parseLink(input) {
    let s = String(input || '').trim();
    if (!s) return { error: 'Bir bağlantı yapıştırın.' };
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    let u;
    try { u = new URL(s); } catch { return { error: 'Geçerli bir bağlantı değil.' }; }
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'Geçerli bir bağlantı değil.' };
    if (!YT_HOSTS.includes(host)) return { error: 'Yalnızca YouTube bağlantıları kabul edilir.' };

    const list = u.searchParams.get('list');
    if (list) {
      if (/^(RD|UL|LL|WL|FL)/.test(list)) return { error: 'Otomatik “Mix/Radyo” listeleri eklenemez (içeriği YouTube seçer). Normal bir oynatma listesi kullanın.' };
      if (LIST_RE.test(list)) return { type: 'playlist', id: list };
    }
    let vid = null;
    if (host === 'youtu.be') vid = u.pathname.split('/')[1];
    else if (u.searchParams.get('v')) vid = u.searchParams.get('v');
    else {
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
      if (m) vid = m[1];
    }
    if (vid && VIDEO_RE.test(vid)) return { type: 'video', id: vid };
    if (/^\/(@|c\/|channel\/|user\/)/.test(u.pathname)) return { error: 'Kanal bağlantısı eklenemez. Kanalın bir oynatma listesini veya tek bir videoyu ekleyin.' };
    return { error: 'Bu bağlantıda video veya oynatma listesi bulunamadı.' };
  }

  async function oembed(url) {
    const eps = ['https://www.youtube.com/oembed?format=json&url=', 'https://noembed.com/embed?url='];
    for (const ep of eps) {
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 6000);
        const r = await fetch(ep + encodeURIComponent(url), { credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal });
        clearTimeout(t);
        if (!r.ok) continue;
        const j = await r.json();
        if (j && typeof j.title === 'string' && !j.error) return j;
      } catch { /* sıradakini dene */ }
    }
    return null;
  }

  // Oynatma listesindeki video kimliklerini YouTube oynatıcısı üzerinden okur (API anahtarı gerektirmez)
  async function fetchPlaylistIds(listId) {
    await loadYT();
    return new Promise((resolve, reject) => {
      const host = $('fetcher');
      const el = document.createElement('div');
      host.replaceChildren(el);
      let done = false, poll, p;
      const finish = (ids, err) => {
        if (done) return;
        done = true;
        clearInterval(poll); clearTimeout(timeout);
        try { p?.destroy(); } catch { /* */ }
        host.replaceChildren();
        if (err) reject(err); else resolve(ids);
      };
      const timeout = setTimeout(() => finish(null, new Error('timeout')), 25000);
      p = new YT.Player(el, {
        host: EMBED_HOST, width: 200, height: 120,
        playerVars: { listType: 'playlist', list: listId, autoplay: 0, controls: 0, mute: 1 },
        events: {
          onReady: () => {
            let stable = 0, lastLen = -1;
            poll = setInterval(() => {
              const ids = (p.getPlaylist?.() || []).filter((x) => VIDEO_RE.test(x));
              if (ids.length && ids.length === lastLen) { if (++stable >= 3) finish(ids); }
              else { stable = 0; lastLen = ids.length; }
            }, 400);
          },
          onError: (e) => finish(null, new Error('yt-' + e.data)),
        },
      });
    });
  }

  async function fetchTitles(ids, onProgress) {
    const out = new Map();
    let i = 0, done = 0;
    const worker = async () => {
      while (i < ids.length) {
        const id = ids[i++];
        const j = await oembed(`https://www.youtube.com/watch?v=${id}`);
        out.set(id, j ? clampStr(j.title, 200) : null);
        onProgress?.(++done, ids.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, ids.length) }, worker));
    return out;
  }

  function setStatus(text, kind = '') {
    const el = $('add-status');
    el.textContent = text;
    el.className = 'form-status' + (kind ? ' ' + kind : '');
  }

  let nameAuto = true;
  $('add-name').addEventListener('input', () => { nameAuto = !$('add-name').value; });
  $('add-url').addEventListener('change', async () => {
    const p = parseLink($('add-url').value);
    if (p.error) { setStatus(p.error, 'err'); return; }
    setStatus(p.type === 'playlist' ? 'Oynatma listesi bulundu ✓' : 'Video bulundu ✓', 'ok');
    if (!$('add-target').value && (nameAuto || !$('add-name').value)) {
      const url = p.type === 'playlist' ? `https://www.youtube.com/playlist?list=${p.id}` : `https://www.youtube.com/watch?v=${p.id}`;
      const j = await oembed(url);
      if (j && (nameAuto || !$('add-name').value)) { $('add-name').value = clampStr(j.title, 24); nameAuto = true; }
    }
  });

  let adding = false;
  $('add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (adding) return;
    const p = parseLink($('add-url').value);
    if (p.error) { setStatus(p.error, 'err'); return; }
    const prof = editProfile();
    adding = true;
    $('add-submit').disabled = true;
    try {
      let ids;
      if (p.type === 'playlist') {
        setStatus('Oynatma listesi okunuyor…');
        try { ids = await fetchPlaylistIds(p.id); }
        catch { setStatus('Liste okunamadı. Listenin “Herkese açık” veya “Liste dışı” olduğundan emin olun.', 'err'); return; }
      } else {
        ids = [p.id];
      }
      if (!ids.length) { setStatus('Listede video bulunamadı.', 'err'); return; }

      let ch = prof.channels.find((c) => c.id === $('add-target').value);
      const isNew = !ch;
      if (isNew) {
        if (prof.channels.length >= MAX_CHANNELS) { setStatus(`Bir profilde en fazla ${MAX_CHANNELS} kategori olabilir.`, 'err'); return; }
        ch = cleanChannel({
          name: clampStr($('add-name').value, 24) || (p.type === 'playlist' ? 'Oynatma listesi' : 'Videolar'),
          icon: addIcon, color: addColor, sources: [], videos: [], hidden: [],
        });
      }
      const existing = new Set(ch.videos.map((v) => v.id));
      const newIds = ids.filter((id) => !existing.has(id) && !ch.hidden.includes(id)).slice(0, MAX_VIDEOS_PER_CHANNEL - ch.videos.length);
      const titles = await fetchTitles(newIds, (d, t) => setStatus(`Video bilgileri alınıyor… ${d}/${t}`));
      for (const id of newIds) ch.videos.push({ id, title: titles.get(id) || 'Video' });
      if (!ch.sources.some((s) => s.type === p.type && s.id === p.id)) ch.sources.push({ type: p.type, id: p.id });
      if (isNew) prof.channels.push(ch);

      // seçilen diğer profillere de ekle
      const alsoNames = [];
      for (const id of addAlso) {
        const other = profileById(id);
        if (!other) continue;
        mergeChannelInto(other, ch);
        alsoNames.push(other.name);
      }
      saveDb();
      setStatus(`${newIds.length} video eklendi → ${prof.name} / “${ch.name}”${alsoNames.length ? ' + ' + alsoNames.join(', ') : ''}`, 'ok');
      $('add-url').value = ''; $('add-name').value = ''; nameAuto = true;
      renderTargets(); renderChanList();
    } finally {
      adding = false;
      $('add-submit').disabled = false;
    }
  });

  async function refreshChannel(id, btn) {
    const ch = editProfile().channels.find((c) => c.id === id);
    if (!ch) return;
    btn.disabled = true;
    btn.textContent = 'Yenileniyor…';
    try {
      const existing = new Set(ch.videos.map((v) => v.id));
      const fresh = [];
      for (const s of ch.sources) {
        if (s.type !== 'playlist') continue;
        try { fresh.push(...await fetchPlaylistIds(s.id)); }
        catch { toast('Bir liste okunamadı (silinmiş veya gizli olabilir).'); }
      }
      const newIds = [...new Set(fresh)].filter((x) => !existing.has(x) && !ch.hidden.includes(x)).slice(0, MAX_VIDEOS_PER_CHANNEL - ch.videos.length);
      const titles = await fetchTitles(newIds);
      for (const x of newIds) ch.videos.push({ id: x, title: titles.get(x) || 'Video' });
      saveDb();
      toast(newIds.length ? `${newIds.length} yeni video eklendi` : 'Yeni video yok');
    } finally {
      renderChanList();
    }
  }

  /* =========================================================
     DIŞA / İÇE AKTARMA
     ========================================================= */
  // Dışa aktarılan profil: geçmiş ve günlük kullanım cihaza özeldir, dosyaya yazılmaz
  const exportProfile = (p) => ({
    name: p.name, avatar: p.avatar, color: p.color,
    dailyLimitMin: p.dailyLimitMin, hours: { ...p.hours },
    channels: p.channels.map((c) => ({ name: c.name, icon: c.icon, color: c.color, sources: c.sources, videos: c.videos, hidden: c.hidden })),
  });

  function download(name, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  $('export-all').addEventListener('click', () => {
    download(`cocuk-kanalim-tumu-${today()}.json`, {
      app: APP_ID, kind: 'full', version: 2, exportedAt: new Date().toISOString(),
      settings: db.settings, profiles: db.profiles.map(exportProfile),
    });
    toast('Tüm site dışa aktarıldı');
  });
  $('prof-export').addEventListener('click', () => {
    const p = editProfile();
    download(`cocuk-kanalim-${fileSafe(p.name)}-${today()}.json`, {
      app: APP_ID, kind: 'profile', version: 2, exportedAt: new Date().toISOString(), profile: exportProfile(p),
    });
    toast(`“${p.name}” profili dışa aktarıldı`);
  });

  // Dosyayı okur ve türünü belirler → { kind: 'full', profiles, settings } | { kind: 'profile', profile }
  async function readBackup(file) {
    if (!file) return null;
    if (file.size > 5 * 1024 * 1024) throw new Error('Dosya çok büyük.');
    let raw;
    try { raw = JSON.parse(await file.text()); } catch { throw new Error('Dosya okunamadı (JSON değil).'); }
    if (!raw || raw.app !== APP_ID) throw new Error('Bu dosya bir Çocuk Kanalım yedeği değil.');
    if (Array.isArray(raw.profiles)) {
      const profiles = raw.profiles.map((p, i) => cleanProfile(p, i, false)).filter(Boolean).slice(0, MAX_PROFILES);
      if (!profiles.length) throw new Error('Dosyada profil yok.');
      return { kind: 'full', profiles, settings: cleanSettings(raw.settings) };
    }
    if (raw.profile) return { kind: 'profile', profile: cleanProfile(raw.profile, db.profiles.length, false) };
    if (Array.isArray(raw.channels)) {
      // eski tek listeli sürümün yedeği
      return { kind: 'profile', profile: cleanProfile({ name: 'İçe aktarılan', channels: raw.channels, dailyLimitMin: raw.settings?.dailyLimitMin }, db.profiles.length, false) };
    }
    throw new Error('Dosyada içe aktarılacak veri bulunamadı.');
  }

  const countVideos = (profiles) => profiles.reduce((n, p) => n + p.channels.reduce((m, c) => m + c.videos.length, 0), 0);

  function addProfiles(list) {
    let added = 0;
    for (const p of list) {
      if (db.profiles.length >= MAX_PROFILES) break;
      p.id = uid();
      p.history = [];
      p.usage = { date: today(), seconds: 0 };
      db.profiles.push(p);
      added++;
    }
    return added;
  }

  function showImportBox(data) {
    const box = $('import-box');
    const close = () => { box.hidden = true; box.replaceChildren(); };
    const ep = editProfile();
    let title, actions;
    if (data.kind === 'full') {
      title = `Tüm site yedeği: ${data.profiles.length} profil (${data.profiles.map((p) => p.name).join(', ')}), ${countVideos(data.profiles)} video.`;
      actions = [
        confirmBtn('Mevcut her şeyi bununla değiştir', 'Emin misiniz? Mevcut profiller silinir', 'primary', () => {
          db.profiles = data.profiles.map((p) => ({ ...p, id: uid() }));
          db.settings = data.settings;
          db.activeProfileId = db.profiles[0].id;
          editProfileId = db.activeProfileId;
          currentChannelId = null;
          saveDb(); close(); renderParent();
          toast(`${db.profiles.length} profil yüklendi`);
        }),
        h('button', {
          class: 'btn small', type: 'button', text: 'Mevcut profillere ekle',
          onclick: () => { const n = addProfiles(data.profiles); saveDb(); close(); renderParent(); toast(`${n} profil eklendi`); },
        }),
      ];
    } else {
      const p = data.profile;
      title = `Profil yedeği: “${p.name}” — ${p.channels.length} kategori, ${countVideos([p])} video.`;
      actions = [
        h('button', {
          class: 'btn small primary', type: 'button', text: 'Yeni profil olarak ekle',
          disabled: db.profiles.length >= MAX_PROFILES,
          onclick: () => { addProfiles([p]); editProfileId = p.id; saveDb(); close(); renderParent(); toast(`“${p.name}” profili eklendi`); },
        }),
        h('button', {
          class: 'btn small', type: 'button', text: `Kategorilerini “${ep.name}” profiline ekle`,
          onclick: () => {
            let n = 0;
            for (const c of p.channels) n += mergeChannelInto(ep, c);
            saveDb(); close(); renderParent(); toast(`${n} video “${ep.name}” profiline eklendi`);
          },
        }),
      ];
    }
    box.replaceChildren(h('b', { text: title }), h('div', { class: 'btn-row' }, ...actions, h('button', { class: 'btn small ghost', type: 'button', text: 'Vazgeç', onclick: close })));
    box.hidden = false;
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  $('import-file').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    try { const d = await readBackup(f); if (d) showImportBox(d); }
    catch (err) { toast(err.message || 'Geçersiz yedek dosyası.', 3500); }
  });

  // Profil bölümündeki "Bu profile içe aktar": dosyadaki kategoriler seçili profile eklenir
  $('prof-import').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    try {
      const d = await readBackup(f);
      if (!d) return;
      const ep = editProfile();
      const sources = d.kind === 'full' ? d.profiles : [d.profile];
      let n = 0;
      for (const p of sources) for (const c of p.channels) n += mergeChannelInto(ep, c);
      saveDb(); renderParent();
      toast(`${n} video “${ep.name}” profiline eklendi`, 3000);
    } catch (err) { toast(err.message || 'Geçersiz yedek dosyası.', 3500); }
  });

  $('wipe-all').replaceWith(confirmBtn('Tüm verileri sil', 'Emin misiniz? Geri alınamaz', 'ghost', () => {
    localStorage.removeItem(STORE_KEY);
    locked = false;
    location.reload();
  }));

  /* =========================================================
     BAŞLANGIÇ EKRANI
     ========================================================= */
  function updateStart() {
    if (!db.pin) {
      $('start-sub').textContent = 'Hoş geldiniz! Önce bir ebeveyn PIN’i oluşturun, çocuklarınız için profil ve video listesi ekleyin.';
      $('btn-start').querySelector('span').textContent = 'Kurulumu başlat';
      $('btn-start-parent').hidden = true;
    } else {
      const any = db.profiles.some((p) => p.channels.some((c) => c.videos.length));
      $('start-sub').textContent = any ? 'Hazır mısın?' : 'Henüz video eklenmedi. Ebeveyn panelinden ekleyebilirsiniz.';
      $('btn-start').querySelector('span').textContent = 'Başla';
      $('btn-start-parent').hidden = false;
    }
  }
  $('btn-start').addEventListener('click', async () => {
    if (!db.pin) { await openParentGate(); return; }
    await enterKidMode();
  });
  $('btn-start-parent').addEventListener('click', () => openParentGate());
  $('btn-relock').addEventListener('click', () => enterKidMode());
  $('btn-unlocked-parent').addEventListener('click', () => openParentGate());

  /* =========================================================
     KUMANDA / KLAVYE İLE GEZİNME (TV)
     ========================================================= */
  let lastKeyNav = 0;
  function activeLayer() {
    if (isOpen('pin')) return $('pin');
    if (isOpen('install-help')) return $('install-help');
    if (isOpen('parent')) return $('parent');
    if (!$('resume').hidden) return $('resume');
    return $('view-' + currentView);
  }
  function focusables(root) {
    return [...root.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]')]
      .filter((el) => {
        if (el.closest('[hidden]')) return false;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        if (root === $('view-player') && el.closest('.controls') && !$('controls').classList.contains('show')) return false;
        return true;
      });
  }
  function focusFirst() {
    const layer = activeLayer();
    if (!layer || (layer.contains(document.activeElement) && document.activeElement !== document.body)) return;
    const prefer = layer.querySelector('.cat[aria-selected="true"], #btn-start, #btn-resume, #btn-relock, .pick, .card');
    (prefer && !prefer.closest('[hidden]') ? prefer : focusables(layer)[0])?.focus({ preventScroll: true });
  }

  function spatialMove(dir) {
    const items = focusables(activeLayer());
    if (!items.length) return;
    const cur = document.activeElement;
    if (!cur || !items.includes(cur)) { items[0].focus(); return; }
    const a = cur.getBoundingClientRect();
    const ac = { x: a.left + a.width / 2, y: a.top + a.height / 2 };
    let best = null, bestScore = Infinity;
    for (const el of items) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const dx = b.left + b.width / 2 - ac.x, dy = b.top + b.height / 2 - ac.y;
      let main, cross;
      if (dir === 'right') { if (b.left < a.right - 4 && dx <= 4) continue; main = dx; cross = dy; }
      else if (dir === 'left') { if (b.right > a.left + 4 && dx >= -4) continue; main = -dx; cross = dy; }
      else if (dir === 'down') { if (b.top < a.bottom - 4 && dy <= 4) continue; main = dy; cross = dx; }
      else { if (b.bottom > a.top + 4 && dy >= -4) continue; main = -dy; cross = dx; }
      if (main <= 0) continue;
      const score = main + Math.abs(cross) * 2.5;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) {
      best.focus({ preventScroll: true });
      best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    }
  }

  window.addEventListener('keydown', (e) => {
    if (pinState && /^[0-9]$/.test(e.key)) return;
    const typing = inEditable(e.target) && e.target.type !== 'checkbox';
    const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    if (currentView === 'player' && !isOpen('pin') && !isOpen('parent') && $('resume').hidden) {
      if (!$('controls').classList.contains('show') && (map[e.key] || e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); showControls(); $('btn-play').focus(); lastKeyNav = Date.now(); return;
      }
      if (e.key === ' ' || e.key === 'MediaPlayPause' || e.key === 'k') { e.preventDefault(); togglePlay(); return; }
      if (e.key === 'MediaTrackNext') { next(); return; }
      if (e.key === 'MediaTrackPrevious') { prev(); return; }
      if (e.key === 'Backspace' || e.key === 'GoBack') { e.preventDefault(); goHome(); return; }
      showControls();
    }
    if (map[e.key] && !typing) {
      e.preventDefault();
      lastKeyNav = Date.now();
      spatialMove(map[e.key]);
    }
  });

  /* =========================================================
     UYGULAMAYI YÜKLE (PWA)
     ========================================================= */
  let installEvt = null;
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafariMac = !isIOS && /Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua);
  const isFirefox = /Firefox/.test(ua);
  const isInstalled = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui), (display-mode: window-controls-overlay)').matches || navigator.standalone === true;

  function updateInstallUi() {
    const installed = isInstalled();
    $('btn-install-start').hidden = installed;
    $('install-row').hidden = installed;
    $('install-text').textContent = installEvt
      ? 'Ana ekrana / masaüstüne simge olarak ekler; tarayıcı çubukları olmadan tam ekran açılır.'
      : 'Ana ekrana / masaüstüne simge olarak ekler. Tarayıcınız için adımları göstereceğiz.';
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();          // tarayıcının kendi küçük çubuğunu değil, bizim düğmemizi kullan
    installEvt = e;
    updateInstallUi();
  });
  window.addEventListener('appinstalled', () => {
    installEvt = null;
    updateInstallUi();
    $('install-help').hidden = true;
    toast('Uygulama yüklendi! Artık ana ekrandaki simgeden açabilirsiniz.', 4000);
  });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', updateInstallUi);

  function installSteps() {
    const share = h('span', { class: 'inline-ico' }, icon('i-share'));
    if (isIOS) return [
      ['Safari ile açın (Chrome değil, iPhone/iPad’de yalnızca Safari yükleyebilir).'],
      ['Alttaki / üstteki ', share, ' Paylaş düğmesine dokunun.'],
      ['Listeyi kaydırıp “Ana Ekrana Ekle”yi seçin, sonra “Ekle”ye dokunun.'],
      ['Ana ekranda çıkan Çocuk Kanalım simgesinden açın.'],
      ['Tam kilit için: Ayarlar → Erişilebilirlik → Rehberli Erişim’i açın, uygulamadayken yan tuşa 3 kez basın.'],
    ];
    if (isSafariMac) return [
      ['Safari menüsünden Dosya → “Dock’a Ekle…” seçin.'],
      ['“Ekle”ye basın; uygulama Dock’ta ve Launchpad’de görünür.'],
    ];
    if (isFirefox) return [
      ['Firefox masaüstünde uygulama yüklemeyi desteklemez. Chrome veya Edge ile açın.'],
      ['Android’de Firefox: ⋮ menü → “Ana ekrana ekle” / “Yükle”.'],
    ];
    return [
      ['Adres çubuğunun sağındaki yükle simgesine (⊕ veya bilgisayar/ok) basın, ya da'],
      ['⋮ menüsünden “Uygulamayı yükle” / “Ana ekrana ekle”yi seçin.'],
      ['Seçenek görünmüyorsa sayfayı yenileyip birkaç saniye bekleyin (site https ile açılmış olmalı).'],
    ];
  }

  async function doInstall() {
    if (installEvt) {
      const evt = installEvt;
      installEvt = null;
      try {
        await evt.prompt();
        const choice = await evt.userChoice;
        if (choice?.outcome !== 'accepted') toast('Yükleme iptal edildi. İsterseniz tekrar deneyebilirsiniz.');
      } catch { showInstallHelp(); }
      updateInstallUi();
      return;
    }
    showInstallHelp();
  }

  function showInstallHelp() {
    $('install-steps').replaceChildren(...installSteps().map((parts) => h('li', null, ...parts)));
    $('install-help').hidden = false;
    $('install-ok').focus();
  }
  const closeInstallHelp = () => { $('install-help').hidden = true; focusFirst(); };
  $('install-close').addEventListener('click', closeInstallHelp);
  $('install-ok').addEventListener('click', closeInstallHelp);
  $('btn-install-start').addEventListener('click', doInstall);
  $('btn-install').addEventListener('click', doInstall);
  updateInstallUi();

  /* =========================================================
     BAŞLAT
     ========================================================= */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* yok say */ }));
  }

  window.addEventListener('storage', (e) => {
    if (e.key !== STORE_KEY) return;
    db = loadDb();
    if (currentView === 'home') renderHome();
    if (isOpen('parent')) renderParent();
    updateStart();
  });

  updateStart();
  showView('start');
  loadYT().catch(() => { /* çevrimdışı olabilir */ });
})();
