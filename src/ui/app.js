/* ============ FluentPhoto · 交互逻辑 ============ */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const api = () => window.pywebview.api;

  const els = {};
  [
    'app', 'stage', 'photo', 'loading', 'empty', 'dock', 'titleText', 'zoomVal', 'infoPane', 'toast', 'overlay',
    'iName', 'iDims', 'iSize', 'iExt', 'iTime', 'iPath', 'iIndex', 'slideBadgeText',
    'dlgTitle', 'dlgBody', 'dlgOk', 'dlgCancel',
    'btnOpen', 'btnOpenBig', 'btnSlideshow', 'btnInfo', 'btnSettings', 'btnFull',
    'btnZoomIn', 'btnZoomOut', 'btnRotL', 'btnRotR', 'btnFlip', 'btnDelete',
    'btnInfoClose', 'btnReveal', 'btnCopyPath', 'icoFull', 'icoSlideshow',
    'topbar', 'brand', 'toolsLeft', 'toolsRight', 'titleWrap', 'winControls', 'winMin', 'winMax', 'winClose',
    'edgePrev', 'edgeNext', 'settingsPane', 'btnSettingsClose', 'swatches', 'accentPicker',
    'accentLabel', 'accentDot', 'barSeg', 'aboutVer',
    'galleryPane', 'galleryGrid', 'galleryCount', 'galleryTab', 'btnGalleryClose'
  ].forEach((k) => (els[k] = $(k)));

  /* ---------- 状态 ---------- */
  let files = [];
  let idx = -1;
  let currentPath = '';
  let loadToken = 0;
  let themeKey = '';
  const st = { fit: true, scale: 1, rot: 0, flip: false, px: 0, py: 0, w: 0, h: 0 };
  let isFs = false;
  let slideshow = false;
  let slideTimer = null;
  let uiTimer = null;
  let drag = null;
  let toastTimer = null;
  let dialogResolve = null;
  let saveTimer = null;
  let winStateTimer = null;
  let lastPointer = { x: -1, y: -1 };
  let stageRect = { left: 0, top: 0, width: 0, height: 0 };

  /* 右侧图片切换栏状态 */
  let galleryDirty = true;
  let galleryCards = [];
  let galleryIO = null;
  const thumbs = new Map();          // 原图路径 -> 缓存缩略图 url
  const thumbQueue = [];
  let thumbActive = 0;
  const THUMB_CONCURRENCY = 3;

  /* 相邻图片预加载缓存（仅保留前后各一张，切图更跟手且不占内存） */
  const preloadCache = new Map();

  const state = {
    sys: { dark: true, accent: '#0078d4' },
    settings: { accent: '', bar: 'top' },
    bootlog: false,
  };

  const PRESET_NAMES = {
    '#0078d4': '流光蓝', '#038387': '湖水青', '#498205': '苔原绿', '#986f0b': '琥珀金',
    '#ca5010': '落日橙', '#c42b1c': '绯红', '#e3008c': '霓虹玫', '#8764b8': '暮光紫',
  };

  /* ---------- 主题配色 ---------- */
  function normHex(hex) {
    hex = String(hex || '').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
    if (/^#[0-9a-f]{3}$/.test(hex)) return '#' + hex.slice(1).split('').map((c) => c + c).join('');
    return '#0078d4';
  }
  function hexToRgb(hex) {
    hex = normHex(hex).replace('#', '');
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
  }
  function mix(a, b, t) { return a.map((v, i) => Math.round(v + (b[i] - v) * t)); }
  function rgb(arr) { return `rgb(${arr[0]}, ${arr[1]}, ${arr[2]})`; }

  function effectiveAccent() { return state.settings.accent || state.sys.accent; }

  function renderTheme(force) {
    const dark = state.sys.dark;
    const eff = effectiveAccent();
    const key = (dark ? 'd' : 'l') + eff;
    if (!force && key === themeKey) return;
    themeKey = key;
    document.body.dataset.theme = dark ? 'dark' : 'light';
    const base = hexToRgb(eff);
    const root = document.documentElement.style;
    root.setProperty('--accent', rgb(base));
    root.setProperty('--accent-rgb', base.join(', '));
    const soft = dark ? mix(base, [255, 255, 255], 0.52) : mix(base, [0, 0, 0], 0.08);
    root.setProperty('--accent-soft', rgb(soft));
    root.setProperty('--accent-soft-rgb', soft.join(', '));
    root.setProperty('--accent-hover', rgb(mix(base, [255, 255, 255], 0.12)));
    root.setProperty('--accent-press', rgb(mix(base, [0, 0, 0], 0.12)));
    // 根据主题色亮度决定“主题色底上的文字”用深色还是白色，避免浅色主题色下文字看不清
    const lum = (0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2]) / 255;
    root.setProperty('--accent-fg', lum > 0.62 ? '#141414' : '#ffffff');
  }

  function setSystemTheme(dark, accent) {
    const nAcc = normHex(accent);
    const changed = !!dark !== state.sys.dark || nAcc !== state.sys.accent;
    state.sys.dark = !!dark;
    state.sys.accent = nAcc;
    if (changed) {
      renderTheme(true);
      syncSettingsUI();
    }
  }

  /* ---------- 设置 ---------- */
  function syncSettingsUI() {
    if (!els.swatches) return;
    const acc = state.settings.accent;
    const eff = effectiveAccent();
    els.swatches.querySelectorAll('.swatch[data-color]').forEach((b) => {
      b.classList.toggle('active', (b.dataset.color || '') === acc);
    });
    const custom = els.swatches.querySelector('.swatch.custom');
    if (custom) custom.classList.toggle('active', acc !== '' && !PRESET_NAMES[acc]);
    els.accentPicker.value = eff;
    els.accentDot.style.background = eff;
    if (!acc) els.accentLabel.textContent = `跟随系统（${state.sys.accent}）`;
    else if (PRESET_NAMES[acc]) els.accentLabel.textContent = `${PRESET_NAMES[acc]} ${acc}`;
    else els.accentLabel.textContent = `自定义 ${acc}`;
    els.barSeg.querySelectorAll('.segbtn').forEach((b) => {
      b.classList.toggle('active', b.dataset.bar === state.settings.bar);
    });
    els.aboutVer.textContent = state.version ? `FluentPhoto ${state.version}` : 'FluentPhoto';
  }

  function persistSettings() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      safeCall(() => api().save_settings({ accent: state.settings.accent, bar: state.settings.bar }));
    }, 120);
  }

  function setAccent(color) {
    color = (color || '').toLowerCase();
    if (color && !/^#[0-9a-f]{6}$/.test(color)) return;
    if (state.settings.accent === color) return;
    state.settings.accent = color;
    renderTheme(true);
    syncSettingsUI();
    persistSettings();
  }

  function placeTools(pos) {
    if (pos === 'bottom') {
      els.dock.appendChild(els.toolsLeft);
      els.dock.appendChild(els.toolsRight);
    } else {
      els.topbar.insertBefore(els.toolsLeft, els.titleWrap);
      els.topbar.insertBefore(els.toolsRight, els.winControls);
    }
  }

  function setBar(pos) {
    if (pos !== 'top' && pos !== 'bottom') return;
    if (state.settings.bar === pos) { syncSettingsUI(); return; }
    state.settings.bar = pos;
    document.body.dataset.bar = pos;
    placeTools(pos);
    syncSettingsUI();
    persistSettings();
    hideEdgeNav();
    requestAnimationFrame(() => {
      if (idx >= 0) { if (st.fit) layout(); else paint(); }
    });
  }

  /* ---------- 小工具 ---------- */
  function fmtSize(n) {
    if (n == null) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
    return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2000);
  }
  async function safeCall(fn, ...args) {
    try { return await fn(...args); } catch (e) { return undefined; }
  }

  /* ---------- 打开与列表 ---------- */
  function adoptListing(res) {
    files = res.files;
    idx = Math.max(0, Math.min(res.index || 0, files.length - 1));
    preloadCache.clear();
    if (thumbs.size > 3000) thumbs.clear();
    invalidateGallery();
    showImage(idx);
  }

  async function openPath(path) {
    const res = await safeCall(() => api().list_folder(path));
    if (!res || !res.ok) { toast('无法打开：' + ((res && res.error) || '路径无效')); return; }
    if (!res.files || !res.files.length) { toast('这个文件夹里没有可查看的图片'); return; }
    adoptListing(res);
  }

  async function doOpen() {
    const path = await safeCall(() => api().dialog_open());
    if (path) openPath(path);
  }

  function resetEmpty() {
    loadToken++;
    files = [];
    idx = -1;
    currentPath = '';
    els.photo.classList.remove('ready');
    els.photo.removeAttribute('src');
    els.loading.classList.remove('show');
    els.app.classList.add('empty-mode');
    els.titleText.textContent = 'FluentPhoto';
    safeCall(() => api().set_title('FluentPhoto'));
    toggleInfo(false);
    toggleSettings(false);
    toggleGallery(false);
    invalidateGallery();
    if (slideshow) stopSlideshow();
    hideEdgeNav();
    updateNav();
  }

  /* ---------- 显示图片 ---------- */
  function showImage(i) {
    if (i < 0 || i >= files.length) return;
    idx = i;
    const f = files[i];
    currentPath = f.path;

    st.rot = 0; st.flip = false; st.fit = true; st.px = 0; st.py = 0;

    els.titleText.textContent = f.name;
    safeCall(() => api().set_title(f.name + ' — FluentPhoto'));
    els.app.classList.remove('empty-mode');
    els.loading.classList.add('show');
    els.photo.classList.remove('ready');

    const token = ++loadToken;
    const img = els.photo;
    const tShown = performance.now();
    img.onload = () => {
      if (token !== loadToken) return;
      st.w = img.naturalWidth || 1;
      st.h = img.naturalHeight || 1;
      // 固定为原始像素尺寸，之后缩放/平移全部走 GPU 合成的 transform，不再逐帧触发布局重排
      img.style.width = `${st.w}px`;
      img.style.height = `${st.h}px`;
      els.loading.classList.remove('show');
      img.classList.add('ready');
      updateStageRect();
      layout();
      updateInfo();
      preload(i);
      recheckEdge();
      if (state.bootlog) safeCall(() => api().front_log(`img "${f.name}" shown in ${Math.round(performance.now() - tShown)} ms`));
    };
    img.onerror = () => {
      if (token !== loadToken) return;
      els.loading.classList.remove('show');
      img.classList.remove('ready');
      toast('无法显示这张图片');
    };
    img.src = f.url;

    updateNav();
    if (els.infoPane.classList.contains('open')) updateInfo();
    if (galleryOpen()) syncGalleryActive(true);
    if (slideshow) restartSlideTimer();
  }

  function preload(i) {
    const want = new Set();
    [i + 1, i - 1].forEach((n) => {
      if (n >= 0 && n < files.length) {
        const p = files[n].path;
        want.add(p);
        if (!preloadCache.has(p)) {
          const im = new Image();
          im.decoding = 'async';
          im.src = files[n].url;
          preloadCache.set(p, im);
        }
      }
    });
    for (const k of preloadCache.keys()) {
      if (!want.has(k)) preloadCache.delete(k);
    }
  }

  function updateNav() {
    const none = idx < 0 || els.app.classList.contains('empty-mode');
    const canPrev = !none && idx > 0;
    const canNext = !none && idx < files.length - 1;
    els.edgePrev.disabled = !canPrev;
    els.edgeNext.disabled = !canNext;
    if (!canPrev) els.edgePrev.classList.remove('show');
    if (!canNext) els.edgeNext.classList.remove('show');
    updateGalleryTab();
  }
  function prev() { if (idx > 0) showImage(idx - 1); }
  function next() { if (idx >= 0 && idx < files.length - 1) showImage(idx + 1); }

  /* ---------- 左右边缘悬停切换按钮（微信风格） ---------- */
  function paneOpen() {
    return els.infoPane.classList.contains('open') || els.settingsPane.classList.contains('open');
  }
  function hideEdgeNav() {
    els.edgePrev.classList.remove('show');
    els.edgeNext.classList.remove('show');
  }
  function recheckEdge() {
    const x = lastPointer.x;
    if (x < 0 || slideshow || paneOpen() || galleryOpen() || els.app.classList.contains('empty-mode')) {
      hideEdgeNav(); return;
    }
    const w = window.innerWidth;
    els.edgePrev.classList.toggle('show', x <= 124 && !els.edgePrev.disabled);
    els.edgeNext.classList.toggle('show', x >= w - 124 && !els.edgeNext.disabled);
  }

  /* ---------- 右侧图片切换栏（缩略图网格 + 贴边标签按钮） ---------- */
  function galleryOpen() { return document.body.classList.contains('gallery-open'); }

  function invalidateGallery() {
    galleryDirty = true;
    if (galleryIO) { galleryIO.disconnect(); galleryIO = null; }
    thumbQueue.length = 0;
  }

  function galleryAvailable() {
    return files.length > 0 && !els.app.classList.contains('empty-mode');
  }

  function updateGalleryTab() {
    const x = lastPointer.x;
    const nearRight = x >= 0 && x >= window.innerWidth - 64;
    const blocked = slideshow || isFs || !els.overlay.hidden || !galleryAvailable();
    const show = !galleryOpen() && !blocked && nearRight;
    els.galleryTab.classList.toggle('show', show);
  }

  function buildGallery() {
    const grid = els.galleryGrid;
    if (galleryIO) { galleryIO.disconnect(); galleryIO = null; }
    thumbQueue.length = 0;
    grid.textContent = '';
    galleryCards = [];
    galleryDirty = false;
    if (!files.length) {
      const empty = document.createElement('div');
      empty.className = 'gallery-empty';
      empty.textContent = '打开一张图片后，这里会列出同一文件夹里的其他图片';
      grid.appendChild(empty);
      els.galleryCount.textContent = '0 张';
      return;
    }
    const frag = document.createDocumentFragment();
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'gitem' + (i === idx ? ' active' : '');
      b.dataset.i = String(i);
      b.title = f.name;
      b.setAttribute('aria-label', f.name);
      const im = document.createElement('img');
      im.alt = '';
      im.draggable = false;
      im.decoding = 'async';
      b.appendChild(im);
      frag.appendChild(b);
      galleryCards.push(b);
    }
    grid.appendChild(frag);
    els.galleryCount.textContent = files.length > 1 ? `${Math.max(0, idx) + 1} / ${files.length}` : '1 张';

    if ('IntersectionObserver' in window) {
      galleryIO = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            galleryIO.unobserve(en.target);
            loadThumbFor(en.target);
          }
        }
      }, { root: grid, rootMargin: '160px' });
      galleryCards.forEach((b) => galleryIO.observe(b));
    } else {
      galleryCards.forEach((b) => loadThumbFor(b));
    }
    const cur = galleryCards[idx];
    if (cur) {
      requestAnimationFrame(() => {
        if (galleryCards[idx] === cur) cur.scrollIntoView({ block: 'nearest' });
      });
    }
  }

  function loadThumbFor(btn) {
    const i = Number(btn.dataset.i);
    const f = files[i];
    if (!f) return;
    const img = btn.querySelector('img');
    if (!img) return;
    const cached = thumbs.get(f.path);
    if (cached) {
      img.onload = () => img.classList.add('loaded');
      img.src = cached;
      if (img.complete) img.classList.add('loaded');
      return;
    }
    thumbQueue.push({ btn, img, path: f.path, url: f.url });
    pumpThumbs();
  }

  function pumpThumbs() {
    while (thumbActive < THUMB_CONCURRENCY && thumbQueue.length) {
      const job = thumbQueue.shift();
      if (!job.btn.isConnected) continue;
      thumbActive++;
      (async () => {
        const res = await safeCall(() => api().get_thumb(job.path));
        if (!job.btn.isConnected) return;
        let src = job.url;
        if (res && res.ok && res.url) {
          src = res.url;
          thumbs.set(job.path, src);
        }
        job.img.onload = () => job.img.classList.add('loaded');
        job.img.onerror = () => job.img.classList.add('loaded');
        job.img.src = src;
      })().then(() => {
        thumbActive--;
        pumpThumbs();
      }, () => {
        thumbActive--;
        pumpThumbs();
      });
    }
  }

  function syncGalleryActive(scroll) {
    if (!galleryCards.length) return;
    galleryCards.forEach((b, i) => b.classList.toggle('active', i === idx));
    els.galleryCount.textContent = files.length > 1 ? `${idx + 1} / ${files.length}` : '1 张';
    const cur = galleryCards[idx];
    if (cur && scroll) cur.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function toggleGallery(force) {
    const open = force === undefined ? !galleryOpen() : !!force;
    if (open) {
      if (slideshow || isFs) return;
      if (!galleryAvailable()) { toast('先打开一张图片'); return; }
      toggleInfo(false);
      toggleSettings(false);
      hideEdgeNav();
      els.edgePrev.classList.remove('show');
      els.edgeNext.classList.remove('show');
    }
    document.body.classList.toggle('gallery-open', open);
    els.galleryPane.classList.toggle('open', open);
    els.galleryPane.setAttribute('aria-hidden', open ? 'false' : 'true');
    els.galleryTab.setAttribute('aria-expanded', open ? 'true' : 'false');
    els.galleryTab.classList.toggle('show', false);
    if (open) {
      if (galleryDirty || !galleryCards.length) buildGallery();
      else syncGalleryActive(true);
    }
  }

  /* ---------- 缩放 / 平移 / 旋转 ---------- */
  function updateStageRect() {
    const r = els.stage.getBoundingClientRect();
    stageRect = { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  function paint() {
    const img = els.photo;
    if (!st.w) return;
    // 只改 transform（GPU 合成层），不改变元素的 width/height，避免每次滚轮/拖动都重排
    img.style.transform =
      `translate(-50%, -50%) translate3d(${st.px}px, ${st.py}px, 0) rotate(${st.rot}deg) ` +
      `scale(${st.scale}) scaleX(${st.flip ? -1 : 1})`;
    els.zoomVal.textContent = `${Math.round(st.scale * 100)}%`;
    img.style.cursor = 'grab';
  }

  function layout() {
    if (!st.w) return;
    const sw = stageRect.width || els.stage.clientWidth;
    const sh = stageRect.height || els.stage.clientHeight;
    const rotOdd = st.rot % 180 !== 0;
    const effW = rotOdd ? st.h : st.w;
    const effH = rotOdd ? st.w : st.h;
    if (st.fit) {
      const pad = 28;
      let s = Math.min((sw - pad * 2) / effW, (sh - pad * 2) / effH);
      if (!isFinite(s) || s <= 0) s = 1;
      s = Math.min(s, 1);
      st.scale = s;
      st.px = 0;
      st.py = 0;
    }
    paint();
  }

  function zoomAt(factor, clientX, clientY) {
    if (!st.w) return;
    if (!stageRect.width) updateStageRect();
    const rect = stageRect;
    const cx = clientX === undefined ? rect.left + rect.width / 2 : clientX;
    const cy = clientY === undefined ? rect.top + rect.height / 2 : clientY;
    const old = st.scale;
    let ns = old * factor;
    ns = Math.max(0.02, Math.min(ns, 32));
    if (Math.abs(ns - old) < 1e-6) return;
    const px = st.fit ? 0 : st.px;
    const py = st.fit ? 0 : st.py;
    const mx = cx - rect.left - rect.width / 2;
    const my = cy - rect.top - rect.height / 2;
    const ratio = ns / old;
    st.px = mx - (mx - px) * ratio;
    st.py = my - (my - py) * ratio;
    st.scale = ns;
    st.fit = false;
    paint();
  }

  function setFit() { st.fit = true; layout(); }
  function setActual() { st.fit = false; st.scale = 1; st.px = 0; st.py = 0; paint(); }

  function rotate(deg) {
    if (!st.w) return;
    st.rot = (st.rot + deg + 360) % 360;
    st.px = 0; st.py = 0;
    layout();
  }
  function flip() {
    if (!st.w) return;
    st.flip = !st.flip;
    paint();
  }

  /* ---------- 信息面板 / 设置面板 ---------- */
  async function updateInfo() {
    if (idx < 0) return;
    const f = files[idx];
    els.iName.textContent = f.name;
    els.iDims.textContent = st.w ? `${st.w} × ${st.h} 像素` : '—';
    els.iIndex.textContent = `${idx + 1} / ${files.length}`;
    els.iPath.textContent = f.path;
    els.iSize.textContent = '…';
    els.iTime.textContent = '…';
    els.iExt.textContent = '…';
    const info = await safeCall(() => api().file_info(f.path));
    if (currentPath !== f.path || !info) return;
    els.iSize.textContent = fmtSize(info.size);
    els.iTime.textContent = info.mtime;
    els.iExt.textContent = info.ext;
  }
  function toggleInfo(force) {
    const open = force === undefined ? !els.infoPane.classList.contains('open') : force;
    if (open) { toggleSettings(false); toggleGallery(false); }
    els.infoPane.classList.toggle('open', open);
    if (open) { updateInfo(); hideEdgeNav(); }
  }
  function toggleSettings(force) {
    const open = force === undefined ? !els.settingsPane.classList.contains('open') : force;
    if (open) { toggleInfo(false); toggleGallery(false); }
    els.settingsPane.classList.toggle('open', open);
    if (open) { syncSettingsUI(); hideEdgeNav(); }
  }

  /* ---------- 窗口按钮 / 拖动 / 缩放 ---------- */
  function setMaxed(v) {
    document.body.classList.toggle('maxed', !!v);
    els.winMax.title = v ? '还原' : '最大化';
    els.winMax.setAttribute('aria-label', v ? '还原' : '最大化');
  }
  async function refreshWinState() {
    if (isFs) return;
    const m = await safeCall(() => api().is_maximized());
    if (typeof m === 'boolean') setMaxed(m);
  }
  async function toggleMax() {
    const r = await safeCall(() => api().toggle_maximize());
    if (typeof r === 'boolean') setMaxed(r);
  }
  function minimizeWindow() { safeCall(() => api().minimize_app()); }
  function closeWindow() { safeCall(() => api().close_app()); }

  const NO_DRAG = 'button, input, label, .tgroup, .wincontrols, .zoomval';
  let lastTitleDown = 0;
  function onTitlePointerDown(e) {
    if (e.button !== 0) return;
    lastPointer = { x: e.clientX, y: e.clientY };
    if (e.target.closest(NO_DRAG)) return;
    if (isFs || slideshow) return;
    const now = performance.now();
    if (now - lastTitleDown < 350) {
      // 双击标题栏空白处：最大化 / 还原
      lastTitleDown = 0;
      toggleMax();
      return;
    }
    lastTitleDown = now;
    safeCall(() => api().start_drag());
  }

  /* ---------- 删除确认 ---------- */
  function confirmDialog(title, body, okText) {
    els.dlgTitle.textContent = title;
    els.dlgBody.textContent = body;
    els.dlgOk.textContent = okText || '确定';
    els.overlay.hidden = false;
    document.body.classList.add('modal');
    hideEdgeNav();
    els.dlgCancel.focus();
    return new Promise((resolve) => { dialogResolve = resolve; });
  }
  function closeDialog(result) {
    if (els.overlay.hidden) return;
    els.overlay.hidden = true;
    document.body.classList.remove('modal');
    const r = dialogResolve;
    dialogResolve = null;
    if (r) r(result);
  }
  els.dlgOk.addEventListener('click', () => closeDialog(true));
  els.dlgCancel.addEventListener('click', () => closeDialog(false));
  els.overlay.addEventListener('pointerdown', (e) => { if (e.target === els.overlay) closeDialog(false); });

  async function requestDelete() {
    if (idx < 0) return;
    const f = files[idx];
    const ok = await confirmDialog('删除这张图片？', `“${f.name}” 将被移到回收站，之后可以随时还原。`, '删除');
    if (!ok) return;
    const res = await safeCall(() => api().delete_file(f.path));
    if (res && res.ok) {
      toast('已移到回收站');
      files.splice(idx, 1);
      if (!files.length) { resetEmpty(); return; }
      if (idx >= files.length) idx = files.length - 1;
      invalidateGallery();
      if (galleryOpen()) buildGallery();
      showImage(idx);
    } else {
      toast('删除失败' + (res && res.error ? '：' + res.error : ''));
    }
  }

  /* ---------- 全屏 / 幻灯片 ---------- */
  function syncFsUi() {
    document.body.classList.toggle('fs', isFs);
    els.icoFull.innerHTML = isFs ? '&#xE73F;' : '&#xE740;';
    els.btnFull.title = isFs ? '退出全屏 (F11)' : '全屏 (F11)';
    if (!isFs) {
      document.body.classList.remove('show-ui');
      setMaxed(false);
      setTimeout(refreshWinState, 260);
    }
  }
  async function toggleFs() {
    const res = await safeCall(() => api().toggle_fullscreen());
    if (typeof res === 'boolean') isFs = res;
    syncFsUi();
    if (isFs) { toggleGallery(false); flashUi(); }
    hideEdgeNav();
    els.galleryTab.classList.remove('show');
    // 全屏切换后重新适配一下尺寸（ResizeObserver 会在过渡结束后再校准一次）
    setTimeout(() => { updateStageRect(); if (idx >= 0) layout(); }, 120);
    setTimeout(() => { updateStageRect(); if (idx >= 0 && st.fit) layout(); }, 420);
  }
  function flashUi() {
    if (!isFs && !slideshow) return;
    document.body.classList.add('show-ui');
    clearTimeout(uiTimer);
    uiTimer = setTimeout(() => document.body.classList.remove('show-ui'), 2200);
  }

  function startSlideshow() {
    if (!files.length) { toast('先打开一张图片'); return; }
    if (slideshow) return;
    slideshow = true;
    document.body.classList.add('slides');
    els.icoSlideshow.innerHTML = '&#xE769;';
    els.btnSlideshow.title = '停止幻灯片 (F5)';
    toggleInfo(false);
    toggleSettings(false);
    toggleGallery(false);
    hideEdgeNav();
    if (!isFs) toggleFs();
    restartSlideTimer();
    flashUi();
  }
  function stopSlideshow() {
    slideshow = false;
    clearTimeout(slideTimer);
    slideTimer = null;
    document.body.classList.remove('slides');
    document.body.classList.remove('show-ui');
    els.icoSlideshow.innerHTML = '&#xE768;';
    els.btnSlideshow.title = '幻灯片播放 (F5)';
    if (isFs) toggleFs();
  }
  function restartSlideTimer() {
    clearTimeout(slideTimer);
    if (!slideshow) return;
    const ms = 3000;
    els.slideBadgeText.textContent = `幻灯片播放中 · ${Math.round(ms / 1000)} 秒/张`;
    slideTimer = setTimeout(() => {
      if (!slideshow || !files.length) return;
      showImage((idx + 1) % files.length);
    }, ms);
  }
  function toggleSlideshow() { slideshow ? stopSlideshow() : startSlideshow(); }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    els.btnOpen.addEventListener('click', doOpen);
    els.btnOpenBig.addEventListener('click', doOpen);

    els.btnZoomIn.addEventListener('click', () => zoomAt(1.25));
    els.btnZoomOut.addEventListener('click', () => zoomAt(1 / 1.25));
    els.zoomVal.addEventListener('click', setFit);
    els.btnRotL.addEventListener('click', () => rotate(-90));
    els.btnRotR.addEventListener('click', () => rotate(90));
    els.btnFlip.addEventListener('click', flip);
    els.btnDelete.addEventListener('click', requestDelete);

    els.btnInfo.addEventListener('click', () => toggleInfo());
    els.btnSettings.addEventListener('click', () => toggleSettings());
    els.btnInfoClose.addEventListener('click', () => toggleInfo(false));
    els.btnSettingsClose.addEventListener('click', () => toggleSettings(false));
    els.btnReveal.addEventListener('click', () => { if (currentPath) safeCall(() => api().reveal_in_folder(currentPath)); });
    els.btnCopyPath.addEventListener('click', async () => {
      if (!currentPath) return;
      const ok = await safeCall(() => api().copy_path(currentPath));
      toast(ok ? '已复制文件路径' : '复制失败');
    });

    els.btnFull.addEventListener('click', toggleFs);
    els.btnSlideshow.addEventListener('click', toggleSlideshow);

    // 边缘切换按钮
    els.edgePrev.addEventListener('click', prev);
    els.edgeNext.addEventListener('click', next);

    // 右侧图片切换栏：贴边标签开关 + 缩略图点击切换
    els.galleryTab.addEventListener('click', () => toggleGallery());
    els.btnGalleryClose.addEventListener('click', () => toggleGallery(false));
    els.galleryGrid.addEventListener('click', (e) => {
      const b = e.target.closest('.gitem');
      if (!b) return;
      const i = Number(b.dataset.i);
      if (Number.isInteger(i) && i >= 0 && i < files.length && i !== idx) showImage(i);
    });

    // 设置：主题色与导航栏位置
    els.swatches.addEventListener('click', (e) => {
      const b = e.target.closest('.swatch[data-color]');
      if (!b) return;
      setAccent(b.dataset.color || '');
    });
    els.accentPicker.addEventListener('input', () => setAccent(els.accentPicker.value));
    els.barSeg.addEventListener('click', (e) => {
      const b = e.target.closest('.segbtn');
      if (b) setBar(b.dataset.bar);
    });

    // 窗口控制
    els.winMin.addEventListener('click', minimizeWindow);
    els.winMax.addEventListener('click', toggleMax);
    els.winClose.addEventListener('click', closeWindow);
    els.topbar.addEventListener('pointerdown', onTitlePointerDown);
    document.querySelectorAll('.rz').forEach((el) => {
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        if (isFs) return;
        safeCall(() => api().start_resize(el.dataset.edge));
      });
    });

    // 滚轮缩放
    els.stage.addEventListener('wheel', (e) => {
      if (idx < 0) return;
      e.preventDefault();
      zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY);
    }, { passive: false });

    // 拖动平移：任何状态下（包括刚切图后的适应窗口状态）都可以直接拖动，
    // 拖动超过 3px 才退出“适应窗口”，避免影响双击在适应窗口与 1:1 间切换
    els.stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || idx < 0) return;
      drag = { x: e.clientX - st.px, y: e.clientY - st.py, sx: e.clientX, sy: e.clientY, active: false, pid: e.pointerId };
    });
    els.stage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (!drag.active) {
        if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) < 3) return;
        drag.active = true;
        if (st.fit) st.fit = false;
        document.body.classList.add('dragging');
        try { els.stage.setPointerCapture(drag.pid); } catch (_) {}
      }
      st.px = e.clientX - drag.x;
      st.py = e.clientY - drag.y;
      paint();
    });
    const endDrag = () => {
      if (!drag) return;
      drag = null;
      document.body.classList.remove('dragging');
    };
    els.stage.addEventListener('pointerup', endDrag);
    els.stage.addEventListener('pointercancel', endDrag);

    // 双击：适应窗口 <-> 1:1
    els.photo.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (st.fit) setActual(); else setFit();
    });

    // 鼠标移动：边缘切换按钮与侧栏标签显隐；全屏时唤出界面
    document.addEventListener('mousemove', (e) => {
      lastPointer = { x: e.clientX, y: e.clientY };
      const w = window.innerWidth;
      const blocked = slideshow || paneOpen() || galleryOpen() || els.app.classList.contains('empty-mode') || !els.overlay.hidden;
      els.edgePrev.classList.toggle('show', !blocked && e.clientX <= 124 && !els.edgePrev.disabled);
      els.edgeNext.classList.toggle('show', !blocked && e.clientX >= w - 124 && !els.edgeNext.disabled);
      updateGalleryTab();
      if (isFs || slideshow) flashUi();
    });
    document.documentElement.addEventListener('mouseleave', () => {
      hideEdgeNav();
      if (!galleryOpen()) els.galleryTab.classList.remove('show');
    });

    // 尺寸变化：用 ResizeObserver 精确跟踪舞台区域（含全屏/最大化过渡结束后的最终尺寸）
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(() => {
        updateStageRect();
        if (idx >= 0 && st.fit) layout();
      });
      ro.observe(els.stage);
    }
    window.addEventListener('resize', () => {
      updateStageRect();
      if (idx >= 0) { if (st.fit) layout(); else paint(); }
      clearTimeout(winStateTimer);
      winStateTimer = setTimeout(refreshWinState, 140);
    });
    window.addEventListener('focus', refreshWinState);

    // 键盘
    document.addEventListener('keydown', (e) => {
      if (!els.overlay.hidden) {
        if (e.key === 'Escape') { e.preventDefault(); closeDialog(false); }
        else if (e.key === 'Enter') { e.preventDefault(); closeDialog(true); }
        return;
      }
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); doOpen(); return; }
      if (ctrl && e.key === ',') { e.preventDefault(); toggleSettings(); return; }
      if (ctrl || e.altKey) return;

      switch (e.key) {
        case 'ArrowLeft': case 'PageUp': e.preventDefault(); prev(); break;
        case 'ArrowRight': case 'PageDown': case ' ': e.preventDefault(); next(); break;
        case 'Home': e.preventDefault(); if (files.length) showImage(0); break;
        case 'End': e.preventDefault(); if (files.length) showImage(files.length - 1); break;
        case '+': case '=': e.preventDefault(); zoomAt(1.25); break;
        case '-': case '_': e.preventDefault(); zoomAt(1 / 1.25); break;
        case '0': setFit(); break;
        case '1': setActual(); break;
        case 'r': rotate(90); break;
        case 'R': rotate(-90); break;
        case 'f': case 'F': flip(); break;
        case 'Delete': case 'Backspace': if (idx >= 0) { e.preventDefault(); requestDelete(); } break;
        case 'i': case 'I': toggleInfo(); break;
        case 'F11': e.preventDefault(); toggleFs(); break;
        case 'F5': e.preventDefault(); toggleSlideshow(); break;
        case 'Escape':
          if (els.settingsPane.classList.contains('open')) toggleSettings(false);
          else if (els.infoPane.classList.contains('open')) toggleInfo(false);
          else if (galleryOpen()) toggleGallery(false);
          else if (slideshow) stopSlideshow();
          else if (isFs) toggleFs();
          break;
        default: break;
      }
    });

    // 屏蔽默认右键菜单与文件拖入导航
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => e.preventDefault());
  }

  /* ---------- 启动 ---------- */
  async function boot() {
    const data = await safeCall(() => api().get_boot());
    if (data) {
      if (data.settings) {
        state.settings.accent = typeof data.settings.accent === 'string' ? data.settings.accent.toLowerCase() : '';
        state.settings.bar = data.settings.bar === 'bottom' ? 'bottom' : 'top';
      }
      state.version = data.version || '';
      state.bootlog = !!data.bootlog;
      setSystemTheme(data.dark, data.accent);
    }
    document.body.dataset.bar = state.settings.bar;
    placeTools(state.settings.bar);
    renderTheme(true);
    syncSettingsUI();
    // 先把首张图片挂上去开始解码，再绑定其余 UI 事件，缩短首图出现时间
    const bootFolder = data && data.folder;
    if (bootFolder && bootFolder.ok && bootFolder.files && bootFolder.files.length) {
      adoptListing(bootFolder);
    }
    bind();
    updateNav();
    updateStageRect();
    if (bootFolder && bootFolder.ok && bootFolder.files && bootFolder.files.length) {
      // 图片尺寸到达后需要重新测量一次舞台矩形再适配
      updateStageRect();
      if (st.w) layout();
    } else if (data && data.arg) {
      await openPath(data.arg);
    }
    // 首屏图片显示后再做非关键工作，避免和首图解码抢主线程
    setTimeout(() => { refreshWinState(); updateStageRect(); }, 80);
    setTimeout(() => {
      setInterval(async () => {
        const t = await safeCall(() => api().get_theme());
        if (t) setSystemTheme(t.dark, t.accent);
      }, 2000);
    }, 1200);
  }

  let started = false;
  async function startOnce() {
    if (started) return;
    started = true;
    await boot();
  }
  window.addEventListener('pywebviewready', startOnce);
  // 若 pywebview 的注入脚本在本脚本之前就绪，事件已经错过，直接启动
  if (window.pywebview && window.pywebview.api) startOnce();
  else setTimeout(() => { if (window.pywebview && window.pywebview.api) startOnce(); }, 300);
})();