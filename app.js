/*! DIXIGRAM v1.7.0 — English Grammar & Vocabulary (CEFR A1–C2) */
(function () {
'use strict';
var APP_VERSION = '1.7.0';
/* DIXIGRAM — tiny, safe Markdown renderer (shared by server PDF and browser).
   Supports: ### headings, paragraphs, **bold**, *italic*, `code`, ~~strike~~,
   - bullet lists, 1. numbered lists, | tables |, > callouts. All HTML is escaped first. */
function dxEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function dxInline(s) {
  return dxEscape(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>');
}
function dxMarkdown(md) {
  var lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
  var out = [], i = 0, para = [];
  function flush() { if (para.length) { out.push('<p>' + dxInline(para.join(' ')) + '</p>'); para = []; } }
  function cells(row) { return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); }); }
  while (i < lines.length) {
    var line = lines[i], t = line.trim();
    if (!t) { flush(); i++; continue; }
    var h = /^(#{1,4})\s+(.*)$/.exec(t);
    if (h) { flush(); var lv = Math.min(h[1].length + 1, 5); out.push('<h' + lv + '>' + dxInline(h[2]) + '</h' + lv + '>'); i++; continue; }
    if (/^\|/.test(t)) {
      flush(); var rows = [];
      while (i < lines.length && /^\|/.test(lines[i].trim())) { rows.push(lines[i].trim()); i++; }
      var html = '<div class="md-table"><table>';
      var head = cells(rows[0]); var start = 1;
      if (rows.length > 1 && /^\|?\s*:?-{2,}/.test(rows[1])) { html += '<thead><tr>' + head.map(function (c) { return '<th>' + dxInline(c) + '</th>'; }).join('') + '</tr></thead>'; start = 2; } else { start = 0; }
      html += '<tbody>';
      for (var r = start; r < rows.length; r++) html += '<tr>' + cells(rows[r]).map(function (c) { return '<td>' + dxInline(c) + '</td>'; }).join('') + '</tr>';
      out.push(html + '</tbody></table></div>'); continue;
    }
    if (/^>\s?/.test(t)) {
      flush(); var q = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) { q.push(lines[i].trim().replace(/^>\s?/, '')); i++; }
      out.push('<div class="md-callout">' + dxInline(q.join(' ')) + '</div>'); continue;
    }
    if (/^[-*]\s+/.test(t)) {
      flush(); var items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) { items.push('<li>' + dxInline(lines[i].trim().replace(/^[-*]\s+/, '')) + '</li>'); i++; }
      out.push('<ul>' + items.join('') + '</ul>'); continue;
    }
    if (/^\d+[.)]\s+/.test(t)) {
      flush(); var ol = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) { ol.push('<li>' + dxInline(lines[i].trim().replace(/^\d+[.)]\s+/, '')) + '</li>'); i++; }
      out.push('<ol>' + ol.join('') + '</ol>'); continue;
    }
    para.push(t); i++;
  }
  flush();
  return out.join('\n');
}

/* ============================================================
 * DIXIGRAM — frontend core (config, API, state, UI helpers, protection, router)
 * ============================================================ */
var CFG = window.DIXI_CONFIG || {};
var VERSION = (typeof APP_VERSION !== 'undefined') ? APP_VERSION : '1.7.0';
var IS_GAS = !!(window.google && google.script && google.script.run);
/* Android app (WebView): the native side injects window.DixigramAndroid before the page loads */
var NATIVE = (window.DixigramAndroid && typeof window.DixigramAndroid.savePdf === 'function') ? window.DixigramAndroid : null;
var IS_ANDROID = !!NATIVE;
var LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
var LEVEL_NAMES = { A1: 'Beginner', A2: 'Elementary', B1: 'Intermediate', B2: 'Upper Intermediate', C1: 'Advanced', C2: 'Proficiency' };
var LEVEL_DESC = {
  A1: 'Memperkenalkan diri, rutinitas, dan hal-hal di sekitar.',
  A2: 'Bercerita masa lalu, membandingkan, dan membuat rencana.',
  B1: 'Bercerita runtut, berandai-andai, dan topik umum.',
  B2: 'Berargumen lancar dan memahami topik abstrak.',
  C1: 'Bahasa akademik & profesional yang fleksibel.',
  C2: 'Nuansa, gaya, dan register setara penutur asli.'
};
var esc = dxEscape;

var S = {
  token: null, adminToken: null, user: null, settings: { theme: 'system', show_timer: true }, pub: null,
  modules: null, route: { name: '', params: [] }, history: [], quiz: null, result: null, placement: null,
  listFilter: { Grammar: { level: 'all', q: '', status: 'all' }, Vocabulary: { level: 'all', q: '', status: 'all' } },
  timers: [], adminTab: 'overview'
};

/* ---------- storage (safe) ---------- */
var store = {
  get: function (k, session) { try { return (session ? sessionStorage : localStorage).getItem('dx_' + k); } catch (e) { return null; } },
  set: function (k, v, session) { try { (session ? sessionStorage : localStorage).setItem('dx_' + k, v); } catch (e) {} },
  del: function (k, session) { try { (session ? sessionStorage : localStorage).removeItem('dx_' + k); } catch (e) {} }
};

/* ---------- API ---------- */
function apiConfigured() { return IS_GAS || (CFG.API_URL && /^https:\/\/script\.google(usercontent)?\.com\//.test(CFG.API_URL)) || CFG.API_URL_ALLOW_ANY; }

function api(action, data, opts) {
  opts = opts || {};
  var req = { action: action, token: opts.token || (opts.admin ? S.adminToken : S.token), data: data || {} };
  return new Promise(function (resolve, reject) {
    function handle(res) {
      if (res && res.ok) return resolve(res.data);
      var err = new Error((res && res.error) || 'Terjadi kesalahan.');
      err.code = res && res.code;
      if (err.code === 'AUTH') { opts.admin ? adminSessionExpired() : sessionExpired(err.message); }
      reject(err);
    }
    function fail() { reject(new Error('Tidak dapat terhubung ke server. Periksa koneksi internet Anda.')); }
    if (IS_GAS) {
      google.script.run.withSuccessHandler(function (s) { try { handle(JSON.parse(s)); } catch (e) { fail(); } }).withFailureHandler(fail).api(req);
    } else {
      fetch(CFG.API_URL, { method: 'POST', body: JSON.stringify(req), redirect: 'follow' })
        .then(function (r) { return r.json(); }).then(handle).catch(fail);
    }
  });
}

function sessionExpired(msg) {
  if (!S.token) return;
  S.token = null; S.user = null; S.modules = null; store.del('token');
  S.loginNotice = msg || 'Sesi Anda berakhir. Silakan masuk lagi.';
  Guard.setEnabled(false);
  updateWatermark();
  toast(S.loginNotice, 'warn');
  go('login');
}

/* ---------- heartbeat (single login) ----------
   While the app is open, tell the server every minute that this session is still running.
   The server refuses a login from another device during that time. */
var Heartbeat = {
  timer: null,
  start: function () {
    if (this.timer) return;
    var beat = function () { if (S.token && !document.hidden) api('heartbeat').catch(function () {}); };
    this.timer = setInterval(beat, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) beat(); });
  }
};
function adminSessionExpired() { S.adminToken = null; store.del('admin', true); if (S.route.name === 'admin') { toast('Sesi admin berakhir.', 'warn'); go(S.token ? 'dashboard' : ''); } }

/* ---------- small helpers ---------- */
function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function fmtDate(iso, withTime) {
  if (!iso) return '-';
  var d = new Date(iso); if (isNaN(d)) return '-';
  var o = { day: 'numeric', month: 'short', year: 'numeric' };
  if (withTime) { o.hour = '2-digit'; o.minute = '2-digit'; }
  try { return d.toLocaleString('id-ID', o); } catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
}
function timeAgo(iso) {
  var s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (isNaN(s)) return '';
  if (s < 60) return 'baru saja';
  if (s < 3600) return Math.floor(s / 60) + ' menit lalu';
  if (s < 86400) return Math.floor(s / 3600) + ' jam lalu';
  if (s < 604800) return Math.floor(s / 86400) + ' hari lalu';
  return fmtDate(iso);
}
function fmtClock(sec) { sec = Math.max(0, Math.floor(sec)); var m = Math.floor(sec / 60), s = sec % 60; return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s; }
function fmtDuration(sec) { sec = Math.round(sec || 0); if (sec < 60) return sec + ' dtk'; var m = Math.floor(sec / 60), s = sec % 60; return m + ' mnt' + (s ? ' ' + s + ' dtk' : ''); }
function rupiah(n) { return 'Rp ' + Number(n || 0).toLocaleString('id-ID'); }
function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function initials(name) { return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(function (w) { return w[0].toUpperCase(); }).join(''); }
function scoreClass(s) { return s >= 90 ? 'excellent' : s >= 80 ? 'vgood' : s >= 70 ? 'good' : s >= 60 ? 'improve' : 'practice'; }
function scoreLabelId(label) { return { 'Excellent': 'Luar biasa', 'Very Good': 'Sangat baik', 'Good': 'Baik', 'Needs Improvement': 'Perlu peningkatan', 'Needs More Practice': 'Perlu banyak latihan' }[label] || label; }
function catKey(c) { return c === 'Vocabulary' ? 'vocab' : 'grammar'; }
function statusLabel(s) { return { completed: 'Selesai', in_progress: 'Sedang dipelajari', available: 'Tersedia', locked: 'Terkunci' }[s] || s; }
function clearTimers() { S.timers.forEach(function (t) { clearInterval(t); clearTimeout(t); }); S.timers = []; }
function every(ms, fn) { var t = setInterval(fn, ms); S.timers.push(t); return t; }
function later(ms, fn) { var t = setTimeout(fn, ms); S.timers.push(t); return t; }

/* ---------- icons (inline SVG, stroke-based) ---------- */
var ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  grammar: '<path d="M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3z"/><path d="M4 17a3 3 0 0 1 3-3h11"/><path d="M8 8h6"/>',
  vocab: '<path d="M4 20 9 4h2l5 16"/><path d="M6.5 13h7"/><path d="M16 9h4M18 7v4"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.2-4.4A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/>',
  download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  dots: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  max: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  min: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.7-4.3L3 9"/><path d="M3 4v5h5"/><path d="M4 13a8 8 0 0 0 14.7 4.3L21 15"/><path d="M21 20v-5h-5"/>',
  logout: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4"/><path d="M6 12h10"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  award: '<circle cx="12" cy="9" r="6"/><path d="M8.5 14 7 22l5-3 5 3-1.5-8"/>',
  fire: '<path d="M12 22c4 0 7-2.7 7-7 0-3-2-5.5-3.5-7-.4 2-1.5 3-2.5 3 0-3-1-6-4-8 .5 3-3 5.5-3 10 0 5 3 9 6 9z"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a3.5 3.5 0 0 1 0 6M18.5 6.5a7 7 0 0 1 0 11"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  upload: '<path d="M12 20V9"/><path d="m7 13 5-5 5 5"/><path d="M5 4h14"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  pin: '<path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  pen: '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/><path d="M14 7l3 3"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  send: '<path d="M21 3 10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M16 15h2"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 0 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.5 14H3a2 2 0 0 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 3.5V3a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z"/>'
};
function icon(name, cls) { return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || '') + '</svg>'; }
function logoImg(cls) { return '<img class="' + (cls || 'logo') + '" src="' + esc((CFG.ASSETS && CFG.ASSETS.logo) || 'logo.svg') + '" alt="DIXIGRAM" draggable="false">'; }

/* ---------- toasts, modals, confirm ---------- */
function toast(msg, type) {
  var box = $('#toasts');
  if (!box) return;
  var t = document.createElement('div');
  t.className = 'toast ' + (type || 'info');
  t.innerHTML = icon(type === 'error' ? 'alert' : type === 'success' ? 'check' : type === 'warn' ? 'alert' : 'info') + '<span>' + esc(msg) + '</span>';
  box.appendChild(t);
  setTimeout(function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 300); }, type === 'error' ? 5200 : 3400);
}

function modal(opts) {
  closeModal();
  var wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.id = 'modal';
  wrap.innerHTML = '<div class="modal ' + (opts.size || '') + '" role="dialog" aria-modal="true">' +
    '<div class="modal-head"><h3>' + esc(opts.title || '') + '</h3><button class="icon-btn" data-close aria-label="Tutup">' + icon('x') + '</button></div>' +
    '<div class="modal-body">' + (opts.body || '') + '</div>' +
    (opts.foot ? '<div class="modal-foot">' + opts.foot + '</div>' : '') + '</div>';
  document.body.appendChild(wrap);
  requestAnimationFrame(function () { wrap.classList.add('show'); });
  wrap.addEventListener('click', function (e) {
    if (e.target === wrap && opts.dismissable !== false) closeModal();
    if (e.target.closest('[data-close]')) closeModal();
  });
  if (opts.onOpen) opts.onOpen(wrap);
  return wrap;
}
function closeModal() { var m = $('#modal'); if (m) m.remove(); }

/* Android back button: the app asks first; true = handled here (menu or dialog closed, quiz asks before leaving) */
window.dxAndroidBack = function () {
  if ($('#dot-menu')) { closeMenu(); return true; }
  var m = $('#modal');
  if (m) { var x = m.querySelector('.modal-head [data-close]'); if (x) x.click(); return true; }
  var quit = $('#q-quit');
  if (S.route && S.route.name === 'quiz' && quit) { quit.click(); return true; }
  return false;
};

function confirmBox(title, message, okText, danger) {
  return new Promise(function (resolve) {
    var m = modal({
      title: title, size: 'sm', body: '<p>' + message + '</p>',
      foot: '<button class="btn ghost" data-close>Batal</button><button class="btn ' + (danger ? 'danger' : 'primary') + '" id="cfm-ok">' + esc(okText || 'Ya') + '</button>'
    });
    var done = false;
    $('#cfm-ok', m).addEventListener('click', function () { done = true; closeModal(); resolve(true); });
    var obs = new MutationObserver(function () { if (!document.body.contains(m)) { obs.disconnect(); if (!done) resolve(false); } });
    obs.observe(document.body, { childList: true });
  });
}

function setBusy(btn, busy, text) {
  if (!btn) return;
  if (busy) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin"></span>' + (text ? ' ' + esc(text) : ''); }
  else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
}

function loadingView(text) { return '<div class="loading-view"><div class="loader"></div><p>' + esc(text || 'Memuat...') + '</p></div>'; }
function errorView(msg, retry) {
  return '<div class="empty-state">' + icon('alert', 'big') + '<h3>Ups, ada masalah</h3><p>' + esc(msg) + '</p>' +
    (retry ? '<button class="btn primary" data-refresh>' + icon('refresh') + ' Coba lagi</button>' : '') + '</div>';
}

/* ---------- theme ---------- */
function applyTheme(pref) {
  pref = pref || store.get('theme') || 'system';
  // in the Android app "system" means light: the app opens in light mode unless the user picks dark
  var dark = pref === 'dark' || (pref === 'system' && !IS_ANDROID && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  store.set('theme', pref);
  if (NATIVE && typeof NATIVE.setDarkTheme === 'function') { try { NATIVE.setDarkTheme(dark); } catch (e) {} } // status bar colours
}
function toggleTheme() {
  var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  S.settings.theme = next;
  if (S.token) api('saveSettings', { theme: next }).catch(function () {});
}

/* ---------- fullscreen ---------- */
function isFullscreen() {
  if (NATIVE) { try { return !!NATIVE.isFullscreen(); } catch (e) { return false; } }
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}
function toggleFullscreen() {
  if (NATIVE) { try { NATIVE.setFullscreen(!isFullscreen()); } catch (e) {} closeMenu(); return; }
  var el = document.documentElement;
  try {
    if (isFullscreen()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); }
    else {
      var p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
      if (p && p.catch) p.catch(function () { toast('Mode layar penuh tidak didukung di sini. Tekan F11 di komputer.', 'warn'); });
    }
  } catch (e) { toast('Mode layar penuh tidak didukung di sini. Tekan F11 di komputer.', 'warn'); }
}

/* ---------- content protection (anti-copy, anti right-click, anti screenshot, anti tab switch) ---------- */
var Guard = {
  enabled: false, lastToast: 0,
  say: function (msg) { var now = Date.now(); if (now - this.lastToast > 2500) { this.lastToast = now; toast(msg, 'warn'); } }, quiz: false, switches: 0, maxSwitches: 3, onLimit: null, onSwitch: null,
  allowed: function (t) { return !!(t && t.closest && t.closest('[data-allow-clipboard], .admin-area')); },
  isField: function (t) { return !!(t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]')); },
  init: function () {
    var g = this;
    document.addEventListener('contextmenu', function (e) { if (g.enabled && !g.allowed(e.target)) { e.preventDefault(); } });
    ['copy', 'cut', 'paste'].forEach(function (ev) {
      document.addEventListener(ev, function (e) {
        if (!g.enabled || g.allowed(e.target)) return;
        e.preventDefault();
        g.say('Menyalin dan menempel dinonaktifkan untuk melindungi materi.');
      });
    });
    document.addEventListener('selectstart', function (e) { if (g.enabled && !g.isField(e.target) && !g.allowed(e.target)) e.preventDefault(); });
    document.addEventListener('dragstart', function (e) { if (g.enabled && !g.allowed(e.target)) e.preventDefault(); });
    document.addEventListener('keydown', function (e) {
      if (!g.enabled || g.allowed(e.target)) return;
      var k = (e.key || '').toLowerCase();
      var mod = e.ctrlKey || e.metaKey;
      var blocked = (mod && ['c', 'x', 'v', 'a', 's', 'p', 'u'].indexOf(k) >= 0) || k === 'f12' ||
        (mod && e.shiftKey && ['i', 'j', 'c', 'k', 's', 'e', 'm'].indexOf(k) >= 0) || (e.metaKey && e.altKey && ['i', 'j', 'c', 'u'].indexOf(k) >= 0) || (e.metaKey && e.shiftKey && ['3', '4', '5'].indexOf(k) >= 0);
      if (blocked) { e.preventDefault(); e.stopPropagation(); g.say('Pintasan ini dinonaktifkan.'); }
      if (k === 'printscreen') { e.preventDefault(); g.flash(); }
    }, true);
    document.addEventListener('keyup', function (e) {
      if (g.enabled && (e.key || '').toLowerCase() === 'printscreen') { g.flash(); try { navigator.clipboard.writeText(''); } catch (x) {} }
    });
    document.addEventListener('visibilitychange', function () {
      if (!g.enabled) return;
      if (document.hidden) { g.shield(true); g.leave(); } else g.shield(false);
    });
    window.addEventListener('blur', function () { if (g.enabled) g.shield(true); });
    window.addEventListener('focus', function () { if (g.enabled) setTimeout(function () { g.shield(false); }, 250); });
    window.addEventListener('beforeprint', function () { if (g.enabled) document.body.classList.add('no-print'); });
    window.addEventListener('afterprint', function () { document.body.classList.remove('no-print'); });
  },
  leave: function () {
    if (!this.quiz) return;
    this.switches++;
    if (this.onSwitch) this.onSwitch(this.switches);
    if (this.maxSwitches > 0 && this.switches >= this.maxSwitches && this.onLimit) this.onLimit();
  },
  shield: function (on) { var s = $('#shield'); if (s) s.classList.toggle('show', !!on); },
  flash: function () { this.shield(true); var g = this; setTimeout(function () { g.shield(false); }, 1500); this.say('Tangkapan layar tidak diizinkan.'); },
  startQuiz: function (max, onSwitch, onLimit) { this.quiz = true; this.switches = 0; this.maxSwitches = max; this.onSwitch = onSwitch; this.onLimit = onLimit; },
  stopQuiz: function () { this.quiz = false; this.onLimit = null; this.onSwitch = null; },
  setEnabled: function (on) { this.enabled = !!on; document.body.classList.toggle('protected', this.enabled); }
};

function updateWatermark() {
  var wm = $('#watermark');
  if (!wm) return;
  if (!S.user || !S.pub || !S.pub.watermark || S.route.name === 'admin') { wm.style.backgroundImage = 'none'; return; }
  var c = document.createElement('canvas');
  c.width = 360; c.height = 200;
  var x = c.getContext('2d');
  x.translate(180, 100); x.rotate(-0.42);
  x.font = '600 13px "Plus Jakarta Sans", Arial, sans-serif';
  x.fillStyle = document.documentElement.getAttribute('data-theme') === 'dark' ? 'rgba(255,255,255,0.055)' : 'rgba(0,40,120,0.055)';
  x.textAlign = 'center';
  x.fillText(S.user.email, 0, -6);
  x.fillText('DIXIGRAM · ' + new Date().toLocaleDateString('id-ID'), 0, 14);
  wm.style.backgroundImage = 'url(' + c.toDataURL() + ')';
}

/* ---------- secret admin entry: tap the logo 5 times within 3 seconds ---------- */
var logoTaps = [];
function logoTapped() {
  var now = Date.now();
  logoTaps = logoTaps.filter(function (t) { return now - t < 3000; });
  logoTaps.push(now);
  if (logoTaps.length >= 5) { logoTaps = []; openAdminLogin(); }
}

/* ---------- text to speech for pronunciation ---------- */
function speak(text) {
  var say = String(text).replace(/\/.*?\//g, '');
  // Android app: the WebView has no speechSynthesis, so Android's own text-to-speech reads it
  if (NATIVE && typeof NATIVE.speak === 'function') { try { NATIVE.speak(say, 'en-GB', 0.92); } catch (e) {} return; }
  try {
    if (!window.speechSynthesis) return toast('Perangkat ini tidak mendukung suara.', 'warn');
    speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(say);
    u.lang = 'en-GB'; u.rate = 0.92;
    var v = speechSynthesis.getVoices().filter(function (x) { return /^en(-|_)/i.test(x.lang); });
    if (v.length) u.voice = v.filter(function (x) { return /GB/i.test(x.lang); })[0] || v[0];
    speechSynthesis.speak(u);
  } catch (e) {}
}

/* ---------- header info: digital clock, day + date, location ----------
   The location is read on this device only (GPS, or the network when GPS is not allowed)
   and is never sent to the DIXIGRAM server. */
var HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
var BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
function tzLabel(d) {
  var off = -(d || new Date()).getTimezoneOffset() / 60;
  return off === 7 ? 'WIB' : off === 8 ? 'WITA' : off === 9 ? 'WIT' : 'GMT' + (off >= 0 ? '+' : '') + off;
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function headerInfo() {
  return '<div class="hinfo" role="group" aria-label="Waktu dan lokasi">' +
    '<span class="hi-clock" title="Jam sekarang">' + icon('clock') + '<b data-hi="time">--:--:--</b><small data-hi="tz"></small></span>' +
    '<span class="hi-date" title="Hari dan tanggal">' + icon('calendar') + '<b class="long" data-hi="date"></b><b class="short" data-hi="dshort"></b></span>' +
    '<button type="button" class="hi-loc" data-loc title="Lokasi Anda (ketuk untuk memperbarui)">' + icon('pin') + '<b class="long" data-hi="loc">' + esc(Geo.text()) + '</b><b class="short" data-hi="city">' + esc(Geo.text().split(', ')[0]) + '</b></button>' +
  '</div>';
}
var HeaderInfo = {
  timer: null,
  start: function () {
    if (this.timer) return;
    var self = this;
    setTimeout(function () { self.paint(); self.timer = setInterval(function () { self.paint(); }, 1000); }, 1000 - (Date.now() % 1000));
  },
  paint: function () {
    var d = new Date();
    var set = function (k, v) { $$('[data-hi="' + k + '"]').forEach(function (el) { if (el.textContent !== v) el.textContent = v; }); };
    set('time', pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()));
    set('tz', tzLabel(d));
    set('date', HARI[d.getDay()] + ', ' + d.getDate() + ' ' + BULAN[d.getMonth()] + ' ' + d.getFullYear());
    set('dshort', HARI[d.getDay()].slice(0, 3) + ', ' + d.getDate() + ' ' + BULAN[d.getMonth()].slice(0, 3));
    set('loc', Geo.text());
    set('city', Geo.text().split(', ')[0]);
    $$('[data-loc]').forEach(function (b) { b.title = Geo.title(); });
  }
};
var Geo = {
  st: null, busy: false,
  text: function () { return this.st ? this.st.label : (this.busy ? 'Mencari lokasi...' : 'Lokasi'); },
  title: function () {
    if (!this.st) return 'Ketuk untuk menampilkan lokasi Anda';
    return (this.st.src === 'gps' ? 'Lokasi dari GPS perangkat' : this.st.src === 'ip' ? 'Perkiraan lokasi dari jaringan (izin GPS tidak diberikan)' : 'Zona waktu perangkat') + '. Ketuk untuk memperbarui. Lokasi tidak dikirim ke server DIXIGRAM.';
  },
  set: function (label, src) { this.st = { label: label, src: src }; this.busy = false; store.set('geo', JSON.stringify(this.st), true); HeaderInfo.paint(); },
  init: function () {
    var c = store.get('geo', true);
    if (c) { try { this.st = JSON.parse(c); return; } catch (e) {} }
    this.locate();
  },
  refresh: function () { store.del('geo', true); this.st = null; this.locate(true); HeaderInfo.paint(); },
  locate: function (manual) {
    var self = this;
    if (self.busy) return;
    self.busy = true;
    var viaGps = function () {
      navigator.geolocation.getCurrentPosition(function (p) { self.reverse(p.coords.latitude, p.coords.longitude); },
        function () { self.viaIp(); }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 600000 });
    };
    if (!navigator.geolocation || !window.isSecureContext) return self.viaIp();
    if (navigator.permissions && navigator.permissions.query && !manual) {
      navigator.permissions.query({ name: 'geolocation' }).then(function (r) { if (r.state === 'denied') self.viaIp(); else viaGps(); }).catch(viaGps);
    } else viaGps();
  },
  place: function (j) {
    var city = j.city || j.locality || '', region = j.principalSubdivision || '';
    city = city.replace(/^(Kota|Kabupaten)\s+/i, '');
    var parts = [city, region].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    if (!parts.length && j.countryName) parts.push(j.countryName);
    return parts.join(', ');
  },
  reverse: function (lat, lon) {
    var self = this;
    fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=' + lat + '&longitude=' + lon + '&localityLanguage=id')
      .then(function (r) { return r.json(); })
      .then(function (j) { self.set(self.place(j) || (lat.toFixed(3) + ', ' + lon.toFixed(3)), 'gps'); })
      .catch(function () { self.set(lat.toFixed(3) + ', ' + lon.toFixed(3), 'gps'); });
  },
  viaIp: function () {
    var self = this;
    fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?localityLanguage=id')
      .then(function (r) { return r.json(); })
      .then(function (j) { var p = self.place(j); self.set(p ? '± ' + p : self.zone(), p ? 'ip' : 'tz'); })
      .catch(function () { self.set(self.zone(), 'tz'); });
  },
  zone: function () { var t = tzLabel(); return t === 'WIB' ? 'Indonesia Barat' : t === 'WITA' ? 'Indonesia Tengah' : t === 'WIT' ? 'Indonesia Timur' : t; }
};

/* ---------- small celebration when a quiz is passed (skipped for reduced motion) ---------- */
function confetti() {
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var c = document.createElement('canvas');
  c.id = 'confetti'; document.body.appendChild(c);
  var w = c.width = innerWidth, h = c.height = innerHeight, x = c.getContext('2d');
  var colors = ['#003CB4', '#FFD84D', '#E8590C', '#0F9D6B', '#2F6FE4'];
  var parts = [];
  for (var i = 0; i < 90; i++) parts.push({ x: w / 2 + (Math.random() - .5) * w * .3, y: h * .35, vx: (Math.random() - .5) * 9, vy: -Math.random() * 9 - 3, r: Math.random() * 6 + 3, a: Math.random() * 6, c: colors[i % colors.length] });
  var t0 = performance.now();
  (function frame(t) {
    var k = (t - t0) / 1000;
    x.clearRect(0, 0, w, h);
    parts.forEach(function (p) { p.vy += .32; p.x += p.vx; p.y += p.vy; p.a += .1; x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.globalAlpha = Math.max(0, 1 - k / 1.8); x.fillStyle = p.c; x.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); x.restore(); });
    if (k < 1.8) requestAnimationFrame(frame); else c.remove();
  })(t0);
}

/* ---------- router ---------- */
var ROUTES_PUBLIC = ['', 'login', 'register', 'setup'];
function parseHash() {
  var h = (location.hash || '').replace(/^#\/?/, '');
  var parts = h.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || '', params: parts.slice(1) };
}
function go(path, replace) {
  path = String(path || '');
  if (IS_GAS) {
    if (!replace && S.route.name) S.history.push((S.route.name ? S.route.name : '') + (S.route.params.length ? '/' + S.route.params.join('/') : ''));
    var parts = path.split('/').filter(Boolean);
    S.route = { name: parts[0] || '', params: parts.slice(1) };
    render();
  } else {
    var target = '#/' + path;
    if (location.hash === target) render();
    else if (replace) { history.replaceState(null, '', target); render(); }
    else location.hash = target;
  }
}
function back(fallback) {
  if (IS_GAS) { var p = S.history.pop(); if (p !== undefined) { var parts = p.split('/'); S.route = { name: parts[0] || '', params: parts.slice(1) }; render(); } else go(fallback || 'dashboard', true); }
  else if (history.length > 1) history.back(); else go(fallback || 'dashboard', true);
}

function render() {
  clearTimers();
  closeModal();
  closeMenu();
  if (!IS_GAS) S.route = parseHash();
  var r = S.route;
  if (S.quiz && S.quiz.active && r.name !== 'quiz') { Guard.stopQuiz(); S.quiz.active = false; }
  if (!apiConfigured()) { renderSetupNeeded(); return; }
  if (r.name === 'admin') { if (!S.adminToken) { go(S.token ? 'dashboard' : '', true); later(50, openAdminLogin); return; } renderAdmin(); return; }
  if (!S.token && ROUTES_PUBLIC.indexOf(r.name) < 0) { go('login', true); return; }
  if (S.token && (r.name === '' || r.name === 'login' || r.name === 'register')) { go('dashboard', true); return; }
  Guard.setEnabled(!!(S.pub && S.pub.anti_cheat) && r.name !== 'admin');
  updateWatermark();
  var page = PAGES[r.name];
  if (!page) { go(S.token ? 'dashboard' : '', true); return; }
  window.scrollTo(0, 0);
  page.apply(null, r.params);
}

/* ---------- app shell ---------- */
var NAV = [
  { r: 'dashboard', label: 'Dashboard', icon: 'home' },
  { r: 'grammar', label: 'Grammar', icon: 'grammar' },
  { r: 'vocabulary', label: 'Vocabulary', icon: 'vocab' },
  { r: 'discussion', label: 'Diskusi', icon: 'chat' },
  { r: 'pdf', label: 'Unduh PDF', icon: 'download' }
];

function shell(content, opts) {
  opts = opts || {};
  var r = S.route.name;
  var active = function (n) { return r === n || (n === 'grammar' && opts.section === 'Grammar') || (n === 'vocabulary' && opts.section === 'Vocabulary') || (n === 'discussion' && r === 'thread'); };
  var nav = NAV.filter(function (n) { return n.r !== 'discussion' || (S.pub && S.pub.discussion_enabled); });
  var u = S.user || {};
  var html =
    '<div class="app-shell' + (opts.focus ? ' focus' : '') + '">' +
    (opts.focus ? '' :
      '<aside class="sidebar">' +
        '<div class="side-brand"><button class="brand-btn" data-logo aria-label="DIXIGRAM">' + logoImg('logo') + '<span class="brand-name">DIXIGRAM</span></button></div>' +
        '<nav class="side-nav">' + nav.map(function (n) {
          return '<a href="javascript:void(0)" data-go="' + n.r + '" class="nav-item ' + (active(n.r) ? 'active' : '') + '">' + icon(n.icon) + '<span>' + n.label + '</span></a>';
        }).join('') + '</nav>' +
        (u.placement_level ? '<div class="side-level lv-' + u.placement_level + '"><small>Level awal Anda</small><span class="lv-dot">' + u.placement_level + '</span> <b>' + LEVEL_NAMES[u.placement_level] + '</b></div>' : '<div class="side-level"><small>Level awal</small><a href="javascript:void(0)" data-go="placement" class="link-btn">' + icon('target') + ' Ikuti placement test</a></div>') +
        '<div class="side-foot"><a href="javascript:void(0)" data-go="profile" class="nav-item ' + (r === 'profile' ? 'active' : '') + '"><span class="avatar sm">' + esc(initials(u.name)) + '</span><span class="truncate">' + esc(u.name || '') + '</span></a></div>' +
      '</aside>') +
    '<div class="main-col">' +
      '<header class="topbar">' +
        (opts.focus ? '' : '<button class="brand-btn mobile-only" data-logo aria-label="DIXIGRAM">' + logoImg('logo') + '</button>') +
        (opts.back ? '<button class="icon-btn" data-back aria-label="Kembali">' + icon('left') + '</button>' : '') +
        '<div class="topbar-title"><h1>' + esc(opts.title || '') + '</h1>' + (opts.subtitle ? '<p>' + esc(opts.subtitle) + '</p>' : '') + '</div>' +
        headerInfo() +
        '<div class="topbar-actions">' + (opts.actions || '') +
          '<button class="icon-btn" id="menu-btn" aria-label="Menu">' + icon('dots') + '</button></div>' +
      '</header>' +
      '<main class="page" id="page">' + content + '</main>' +
    '</div>' +
    (opts.focus ? '' : '<nav class="bottom-nav">' + nav.map(function (n) {
      return '<a href="javascript:void(0)" data-go="' + n.r + '" class="' + (active(n.r) ? 'active' : '') + '">' + icon(n.icon) + '<span>' + n.label.replace('Unduh ', '') + '</span></a>';
    }).join('') + '</nav>') +
    '</div>';
  $('#app').innerHTML = html;
  bindShell();
}

function publicShell(content) {
  $('#app').innerHTML =
    '<div class="public-shell">' +
      '<header class="public-top glass">' +
        '<button class="brand-btn" data-logo aria-label="DIXIGRAM">' + logoImg('logo') + '<span class="brand-name">DIXIGRAM</span></button>' +
        headerInfo() +
        '<div class="topbar-actions">' +
          (S.route.name !== 'login' ? '<button class="btn ghost sm" data-go="login">Masuk</button>' : '') +
          (S.route.name !== 'register' && (!S.pub || S.pub.registration_open) ? '<button class="btn primary sm" data-go="register">Daftar gratis</button>' : '') +
          '<button class="icon-btn" id="menu-btn" aria-label="Menu">' + icon('dots') + '</button>' +
        '</div>' +
      '</header>' + content +
      '<footer class="public-foot">' + logoImg('logo xs') + '<span>DIXIGRAM v' + VERSION + '</span><span class="muted">BeeComp Group, ' + new Date().getFullYear() + '</span></footer>' +
    '</div>';
  bindShell();
}

function bindShell() {
  // pages call this again after their content loads; bind each element only once,
  // otherwise a button gets two handlers (the three-dot menu would open and close at once)
  var once = function (sel, fn) { $$(sel).forEach(function (el) { if (el._dxBound) return; el._dxBound = true; fn(el); }); };
  once('[data-go]', function (a) { a.addEventListener('click', function (e) { e.preventDefault(); go(a.getAttribute('data-go')); }); });
  once('[data-logo]', function (b) { b.addEventListener('click', logoTapped); });
  once('[data-back]', function (b) { b.addEventListener('click', function () { back(); }); });
  once('[data-refresh]', function (b) { b.addEventListener('click', function () { DX.refresh(); }); });
  once('[data-loc]', function (b) { b.addEventListener('click', function () { Geo.refresh(); }); });
  once('#menu-btn', function (mb) { mb.addEventListener('click', function (e) { e.stopPropagation(); toggleMenu(mb); }); });
  HeaderInfo.paint();
}

/* ---------- three-dot menu ---------- */
function closeMenu() { var m = $('#dot-menu'); if (m) m.remove(); }
function toggleMenu(anchor) {
  if ($('#dot-menu')) return closeMenu();
  var dark = document.documentElement.getAttribute('data-theme') === 'dark';
  var items = [
    ['fullscreen', isFullscreen() ? 'min' : 'max', isFullscreen() ? 'Keluar layar penuh' : 'Layar penuh'],
    ['theme', dark ? 'sun' : 'moon', dark ? 'Mode terang' : 'Mode gelap'],
    ['refresh', 'refresh', 'Muat ulang data']
  ];
  if (S.token) {
    items.push(['sep']);
    items.push(['profile', 'user', 'Profil & pengaturan']);
    items.push(['placement', 'target', 'Placement test']);
    items.push(['pdf', 'download', 'Unduh PDF']);
    if (S.pub && S.pub.discussion_enabled) items.push(['discussion', 'chat', 'Panel diskusi']);
  }
  items.push(['sep']);
  items.push(['about', 'info', 'Tentang DIXIGRAM']);
  if (S.token) items.push(['logout', 'logout', 'Keluar']);
  items.push(['ver']);
  var m = document.createElement('div');
  m.id = 'dot-menu';
  m.className = 'dot-menu glass';
  m.innerHTML = items.map(function (it) {
    if (it[0] === 'sep') return '<div class="sep"></div>';
    if (it[0] === 'ver') return '<div class="ver">DIXIGRAM v' + VERSION + '</div>';
    return '<button data-m="' + it[0] + '" class="' + (it[0] === 'logout' ? 'danger' : '') + '">' + icon(it[1]) + '<span>' + it[2] + '</span></button>';
  }).join('');
  document.body.appendChild(m);
  var rect = anchor.getBoundingClientRect();
  m.style.top = (rect.bottom + 8) + 'px';
  m.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';
  m.addEventListener('click', function (e) {
    var b = e.target.closest('[data-m]');
    if (!b) return;
    var a = b.getAttribute('data-m');
    closeMenu();
    if (a === 'fullscreen') toggleFullscreen();
    else if (a === 'theme') { toggleTheme(); updateWatermark(); }
    else if (a === 'refresh') DX.refresh();
    else if (a === 'logout') logout();
    else if (a === 'about') showAbout();
    else go(a);
  });
  setTimeout(function () { document.addEventListener('click', closeMenu, { once: true }); }, 0);
}

function showAbout() {
  modal({
    title: 'Tentang DIXIGRAM', size: 'sm',
    body: '<div class="about">' + logoImg('logo lg') + '<h2>DIXIGRAM</h2><p>Platform belajar Grammar & Vocabulary bahasa Inggris dari CEFR A1 sampai C2: 120 modul, kuis interaktif, dan pelacakan progres.</p>' +
      '<span class="ver-tag">Versi ' + VERSION + '</span><p class="muted small" style="margin-top:.8rem">BeeComp Group</p></div>'
  });
}

function logout() {
  var t = S.token;
  S.token = null; S.user = null; S.modules = null; store.del('token');
  if (t) api('logout', {}, { token: t }).catch(function () {});
  Guard.setEnabled(false);
  updateWatermark();
  go('login');
  toast('Anda telah keluar.', 'info');
}

/* ---------- global refresh ---------- */
var DX = window.DX = {
  refresh: function () {
    S.modules = null;
    loadPublicConfig().then(function () {
      if (S.token) return api('me').then(function (r) { S.user = r.user; S.settings = r.settings; });
    }).then(function () { render(); toast('Data diperbarui.', 'success'); }).catch(function (e) { toast(e.message, 'error'); render(); });
  }
};

function loadPublicConfig() {
  return api('getPublicConfig').then(function (c) { S.pub = c; return c; });
}

function ensureModules(force) {
  if (S.modules && !force) return Promise.resolve(S.modules);
  return api('getModules').then(function (r) { S.modules = r.modules; S.passing = r.passing_score; return S.modules; });
}

function renderSetupNeeded() {
  $('#app').innerHTML = '<div class="setup-needed"><div class="card">' + logoImg('logo lg') +
    '<h2>Hubungkan DIXIGRAM ke server</h2><p>File <code>config.js</code> belum berisi URL Web App Google Apps Script.</p>' +
    '<ol><li>Deploy <b>Code.gs</b> sebagai Web App (Execute as: <i>Me</i>, Who has access: <i>Anyone</i>).</li>' +
    '<li>Salin URL yang berakhiran <code>/exec</code>.</li><li>Buka <code>config.js</code>, tempel URL tersebut pada <code>API_URL</code>, lalu unggah ulang ke GitHub.</li></ol>' +
    '<p class="muted">Panduan lengkap ada di README.md.</p></div></div>';
}

/* ---------- boot ---------- */
function boot() {
  // refuse to run inside someone else's frame (clickjacking); the Apps Script frame is Google's own
  if (!IS_GAS && window.top !== window.self) {
    try { window.top.location.href = window.location.href; } catch (e) { document.body.innerHTML = ''; return; }
  }
  if (IS_ANDROID) document.documentElement.classList.add('is-android');
  applyTheme();
  HeaderInfo.start();
  Geo.init();
  if (window.matchMedia) {
    try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { if (!IS_ANDROID && (store.get('theme') || 'system') === 'system') { applyTheme('system'); updateWatermark(); } }); } catch (e) {}
  }
  Guard.init();
  document.addEventListener('fullscreenchange', closeMenu);
  if (!IS_GAS) window.addEventListener('hashchange', render);
  S.token = store.get('token');
  S.adminToken = store.get('admin', true);
  if (!apiConfigured()) { renderSetupNeeded(); return; }
  $('#app').innerHTML = loadingView('Menyiapkan DIXIGRAM...');
  Heartbeat.start();
  loadPublicConfig().then(function () {
    if (!S.token) return null;
    return api('me').then(function (r) { S.user = r.user; S.settings = r.settings; applyTheme(r.settings.theme); })
      .catch(function (e) { if (S.token && e.code === 'AUTH') S.loginNotice = e.message; S.token = null; store.del('token'); });
  }).then(function () {
    if (IS_GAS) S.route = { name: S.token ? 'dashboard' : '', params: [] };
    render();
  }).catch(function (e) {
    $('#app').innerHTML = '<div class="setup-needed">' + errorView(e.message, false) + '<button class="btn primary" id="boot-reload">Muat ulang</button></div>';
    $('#boot-reload').addEventListener('click', function () { location.reload(); });
  });
}

/* ============================================================
 * DIXIGRAM — learner pages
 * ============================================================ */
var PAGES = {};

/* ---------------- LANDING ---------------- */
PAGES[''] = function () {
  var per = (S.pub && S.pub.modules_per_level) || {};
  var total = (S.pub && S.pub.total_modules) || 120;
  var stairs = LEVELS.map(function (l, i) {
    var n = per[l] || 0;
    return '<li class="stair lv-' + l + '" style="--i:' + i + '"><b>' + l + '</b><span>' + LEVEL_NAMES[l] + '</span><p>' + LEVEL_DESC[l] + '</p><small>' + (n ? n + ' modul' : 'Segera hadir') + '</small></li>';
  }).join('');
  var features = [
    ['target', 'Mulai dari level yang tepat', 'Placement test singkat menentukan level awal, jadi Anda tidak mengulang materi yang sudah dikuasai.'],
    ['grammar', 'Penjelasan yang mudah diikuti', 'Materi dalam bahasa Inggris sederhana, lengkap dengan catatan bahasa Indonesia dan contoh kalimat.'],
    ['pen', 'Latihan yang langsung dinilai', 'Setiap modul punya minimal 10 soal dari 8 jenis, dengan pembahasan setelah Anda lulus.'],
    ['volume', 'Dengar pelafalannya', 'Ketuk ikon suara di daftar kata dan contoh kalimat untuk mendengar cara mengucapkannya.'],
    ['chart', 'Progres yang terlihat', 'Nilai, waktu belajar, hari beruntun, dan progres per level tercatat di dashboard.'],
    ['chat', 'Tanya sesama pelajar', 'Diskusikan soal yang membingungkan di panel diskusi per modul.']
  ].map(function (b) { return '<div class="feature">' + icon(b[0]) + '<div><h4>' + b[1] + '</h4><p>' + b[2] + '</p></div></div>'; }).join('');
  var open = !S.pub || S.pub.registration_open;
  publicShell(
    '<section class="hero">' +
      '<div class="hero-text">' +
        '<h1>Belajar <span class="hl-g">grammar</span> dan <span class="hl-v">vocabulary</span> bahasa Inggris, dari A1 sampai C2.</h1>' +
        '<p class="lead">' + total + ' modul bertahap, kuis yang dinilai otomatis, dan placement test yang menentukan dari mana Anda mulai. Gratis untuk dipelajari.</p>' +
        '<div class="hero-cta">' +
          (open ? '<button class="btn primary lg" data-go="register">Daftar dan mulai belajar</button>' : '') +
          '<button class="btn ghost lg" data-go="login">Masuk</button>' +
        '</div>' +
        '<button class="link-btn" id="see-curriculum">' + icon('list') + ' Lihat kurikulum lengkap</button>' +
        '<dl class="hero-facts"><div><dt>' + total + '</dt><dd>modul materi</dd></div><div><dt>1.380</dt><dd>soal latihan</dd></div><div><dt>6</dt><dd>level CEFR</dd></div></dl>' +
      '</div>' +
      '<div class="hero-visual">' +
        '<figure class="fix-card" aria-label="Contoh soal temukan kesalahan">' +
          '<div class="fix-head"><span class="chip grammar">' + icon('search') + 'Temukan kesalahan</span><span class="lv-dot lv-B1">B1</span></div>' +
          '<p class="fix-sent">She <span class="fix-wrong">have</span><span class="fix-ins"><b>has</b></span> been learning English <span class="fix-hl">since 2020</span>.</p>' +
          '<div class="fix-note">' + icon('check') + '<span><b>Present perfect continuous.</b> Subjek <i>she</i> memakai <i>has</i>, dan <i>since</i> menunjukkan titik awal waktu.</span></div>' +
          '<div class="fix-foot"><span>Soal 3 dari 12</span><span>Grammar · G-B1-02</span></div>' +
        '</figure>' +
      '</div>' +
    '</section>' +
    '<section class="section"><h2 class="section-title">Enam level, naik satu anak tangga setiap kali</h2><p class="section-sub">Setiap level berisi 10 modul Grammar dan 10 modul Vocabulary. Modul berikutnya terbuka setelah Anda lulus kuis dengan nilai minimal ' + ((S.pub && S.pub.passing_score) || 70) + '.</p><ol class="stairs">' + stairs + '</ol></section>' +
    '<section class="section"><h2 class="section-title">Yang Anda dapatkan</h2><div class="features">' + features + '</div></section>' +
    '<section class="section"><h2 class="section-title">Cara belajar di DIXIGRAM</h2><ol class="steps">' +
      [['1', 'Ikuti placement test', 'Sekitar ' + ((S.pub && S.pub.placement_time_min) || 30) + ' menit untuk menentukan level awal Anda.'], ['2', 'Baca materinya', 'Penjelasan, pola kalimat, contoh, dan catatan kesalahan umum.'], ['3', 'Kerjakan kuisnya', 'Nilai keluar saat itu juga.'], ['4', 'Buka modul berikutnya', 'Lulus dengan nilai minimal ' + ((S.pub && S.pub.passing_score) || 70) + ' untuk melanjutkan.']]
        .map(function (st) { return '<li class="step"><span class="step-n">' + st[0] + '</span><h4>' + st[1] + '</h4><p>' + st[2] + '</p></li>'; }).join('') +
    '</ol></section>' +
    '<section class="section"><div class="cta-band"><div><h2>Mulai dari level Anda hari ini</h2><p>Buat akun gratis, lalu ikuti placement test.</p></div>' +
      (open ? '<button class="btn primary lg" data-go="register">Daftar gratis</button>' : '<button class="btn primary lg" data-go="login">Masuk</button>') + '</div></section>'
  );
  $('#see-curriculum').addEventListener('click', showCurriculum);
};

function showCurriculum() {
  var m = modal({ title: 'Kurikulum DIXIGRAM', size: 'lg', body: loadingView('Memuat kurikulum...') });
  api('getCurriculum').then(function (list) {
    var body = LEVELS.map(function (l) {
      var items = list.filter(function (x) { return x.level === l; });
      return '<div class="curr-level"><h4><span class="lv-dot lv-' + l + '">' + l + '</span> ' + LEVEL_NAMES[l] + '</h4>' +
        (items.length ? '<div class="curr-cols">' + ['Grammar', 'Vocabulary'].map(function (c) {
          return '<div><h5 class="' + catKey(c) + '-text">' + c + '</h5><ol>' + items.filter(function (x) { return x.category === c; }).map(function (x) { return '<li>' + esc(x.title) + '</li>'; }).join('') + '</ol></div>';
        }).join('') + '</div>' : '<p class="muted">Materi level ini segera hadir.</p>') + '</div>';
    }).join('');
    $('.modal-body', m).innerHTML = body;
  }).catch(function (e) { $('.modal-body', m).innerHTML = errorView(e.message); });
}

function ring(pct, cls, size) {
  size = size || 120;
  var r = 52, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return '<div class="ring ' + (cls || '') + '" style="width:' + size + 'px;height:' + size + 'px"><svg viewBox="0 0 120 120"><circle class="ring-bg" cx="60" cy="60" r="' + r + '"/>' +
    '<circle class="ring-fg" cx="60" cy="60" r="' + r + '" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/></svg><span>' + Math.round(pct) + '%</span></div>';
}
function bar(pct, cls) { return '<div class="bar ' + (cls || '') + '"><i style="width:' + Math.max(0, Math.min(100, pct)) + '%"></i></div>'; }

/* ---------------- AUTH ---------------- */
function authSide(title, quote, note) {
  return '<aside class="auth-side"><h2>' + title + '</h2><p class="auth-quote">' + quote + '</p><small>' + note + '</small>' +
    '<div class="mini-stairs" aria-hidden="true">' + LEVELS.map(function (l) { return '<i>' + l + '</i>'; }).join('') + '</div></aside>';
}

PAGES.login = function () {
  publicShell('<section class="auth-wrap">' + authSide('Lanjutkan dari modul terakhir Anda.', 'She <span class="mark">has been learning</span> English every day.', 'Contoh present perfect continuous, level B1.') +
    '<form class="auth-card" id="login-form" data-allow-clipboard novalidate>' +
    logoImg('logo lg') + '<h2>Selamat datang kembali</h2><p class="muted">Masuk untuk melanjutkan belajar.</p>' +
    '<div class="auth-notice" id="login-notice"' + (S.loginNotice ? '' : ' hidden') + '>' + icon('info') + '<span>' + esc(S.loginNotice || '') + '</span></div>' +
    '<label>Email<input type="email" name="email" autocomplete="email" required placeholder="nama@email.com"></label>' +
    '<label>Password<div class="pw"><input type="password" name="password" autocomplete="current-password" required placeholder="••••••••"><button type="button" class="icon-btn" data-pw>' + icon('eye') + '</button></div></label>' +
    '<button class="btn primary block lg" type="submit">Masuk</button>' +
    ((!S.pub || S.pub.registration_open) ? '<p class="auth-alt">Belum punya akun? <a href="javascript:void(0)" data-go="register">Daftar gratis</a></p>' : '') +
    '<p class="auth-alt muted small">Lupa password? Hubungi admin untuk mereset password Anda.</p>' +
    '</form></section>');
  bindPw();
  $('#login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, btn = f.querySelector('button[type=submit]');
    var email = f.email.value.trim(), pw = f.password.value;
    if (!email || !pw) return toast('Email dan password wajib diisi.', 'warn');
    setBusy(btn, true, 'Memproses...');
    api('login', { email: email, password: pw }).then(function (r) { S.loginNotice = null; afterAuth(r); }).catch(function (err) {
      setBusy(btn, false);
      if (err.code === 'ACTIVE_SESSION') {
        var n = $('#login-notice');
        n.hidden = false; n.classList.add('bad'); $('span', n).textContent = err.message;
      } else toast(err.message, 'error');
    });
  });
};

PAGES.register = function () {
  if (S.pub && !S.pub.registration_open) { publicShell('<section class="auth-wrap solo"><div class="auth-card">' + icon('lock', 'big') + '<h2>Pendaftaran ditutup</h2><p>Admin sedang menutup pendaftaran pengguna baru.</p><button class="btn primary" data-go="login">Masuk</button></div></section>'); return; }
  var needChallenge = !S.pub || S.pub.register_challenge !== false;
  publicShell('<section class="auth-wrap">' + authSide('Satu akun untuk 120 modul, A1 sampai C2.', 'By the end of this year, I <span class="mark">will have finished</span> level B2.', 'Contoh future perfect, level B2.') +
    '<form class="auth-card" id="reg-form" data-allow-clipboard novalidate>' +
    logoImg('logo lg') + '<h2>Buat akun DIXIGRAM</h2><p class="muted">Gratis. Setelah mendaftar Anda akan mengikuti placement test.</p>' +
    '<label>Nama lengkap<input name="name" autocomplete="name" required maxlength="60" placeholder="Nama Anda"></label>' +
    '<label>Email<input type="email" name="email" autocomplete="email" required placeholder="nama@email.com"></label>' +
    '<label>Password<div class="pw"><input type="password" name="password" autocomplete="new-password" required placeholder="Min. 8 karakter, huruf & angka"><button type="button" class="icon-btn" data-pw aria-label="Tampilkan password">' + icon('eye') + '</button></div><div class="pw-meter" id="pw-meter" data-s="0"><i></i><i></i><i></i><i></i></div></label>' +
    '<label>Ulangi password<input type="password" name="password2" autocomplete="new-password" required></label>' +
    '<label class="hp-field" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>' +
    (needChallenge ? '<div class="challenge">' + icon('shield') + '<b id="ch-q">Memuat soal...</b><input name="challenge" inputmode="numeric" autocomplete="off" maxlength="3" placeholder="Jawab" aria-label="Jawaban verifikasi"></div>' : '') +
    '<button class="btn primary block lg" type="submit">Daftar dan mulai</button>' +
    '<p class="auth-alt">Sudah punya akun? <a href="javascript:void(0)" data-go="login">Masuk</a></p>' +
    '</form></section>');
  bindPw();
  var chId = null;
  var loadChallenge = function () {
    if (!needChallenge) return;
    api('getChallenge').then(function (c) { chId = c.challenge_id; $('#ch-q').textContent = c.question; }).catch(function () { $('#ch-q').textContent = 'Soal gagal dimuat'; });
  };
  loadChallenge();
  $('#reg-form').password.addEventListener('input', function (e) {
    var v = e.target.value, sc = 0;
    if (v.length >= 8) sc++; if (/[A-Za-z]/.test(v) && /\d/.test(v)) sc++; if (v.length >= 12) sc++; if (/[^A-Za-z0-9]/.test(v) || (/[a-z]/.test(v) && /[A-Z]/.test(v))) sc++;
    $('#pw-meter').setAttribute('data-s', v ? Math.max(1, sc) : 0);
  });
  $('#reg-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, btn = f.querySelector('button[type=submit]');
    var d = { name: f.name.value.trim(), email: f.email.value.trim(), password: f.password.value, website: f.website.value };
    if (needChallenge) { d.challenge_id = chId; d.challenge_answer = f.challenge.value.trim(); if (!d.challenge_answer) return toast('Jawab soal verifikasi dulu.', 'warn'); }
    if (d.name.length < 2) return toast('Nama minimal 2 karakter.', 'warn');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) return toast('Format email tidak valid.', 'warn');
    if (d.password.length < 8 || !/[A-Za-z]/.test(d.password) || !/\d/.test(d.password)) return toast('Password minimal 8 karakter, berisi huruf dan angka.', 'warn');
    if (d.password !== f.password2.value) return toast('Konfirmasi password tidak sama.', 'warn');
    setBusy(btn, true, 'Membuat akun...');
    api('register', d).then(afterAuth).catch(function (err) { setBusy(btn, false); toast(err.message, 'error'); if (needChallenge) { f.challenge.value = ''; loadChallenge(); } });
  });
};

function bindPw() {
  $$('[data-pw]').forEach(function (b) {
    b.addEventListener('click', function () { var i = b.parentNode.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; });
  });
}

function afterAuth(r) {
  S.token = r.token; S.user = r.user; S.settings = r.settings || S.settings; S.modules = null;
  store.set('token', r.token);
  applyTheme(S.settings.theme);
  toast('Halo, ' + r.user.name + '!', 'success');
  go(r.user.placement_level ? 'dashboard' : 'placement', true);
}

/* ---------------- DASHBOARD ---------------- */
PAGES.dashboard = function () {
  shell(loadingView('Memuat dashboard...'), { title: 'Dashboard', subtitle: 'Ringkasan belajar Anda' });
  api('getDashboard').then(function (d) {
    S.user = d.user;
    var g = d.categories.Grammar, v = d.categories.Vocabulary;
    var gp = g.total ? Math.round(g.completed / g.total * 100) : 0, vp = v.total ? Math.round(v.completed / v.total * 100) : 0;
    var first = String(d.user.name).split(' ')[0];
    var hour = new Date().getHours();
    var greet = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam';
    var levelRows = LEVELS.map(function (l) {
      var x = d.levels[l], gt = x.Grammar, vt = x.Vocabulary;
      var avail = gt.total + vt.total;
      return '<div class="lvl-row ' + (l === d.current_level ? 'current' : '') + '"><span class="lv-dot lv-' + l + '">' + l + '</span>' +
        '<div class="lvl-bars">' + (avail ? bar(gt.total ? gt.completed / gt.total * 100 : 0, 'grammar') + bar(vt.total ? vt.completed / vt.total * 100 : 0, 'vocab') : '<small class="muted">Segera hadir</small>') + '</div>' +
        '<small>' + (avail ? (gt.completed + vt.completed) + '/' + avail : '') + '</small></div>';
    }).join('');
    var nextCard = function (c) {
      var n = d.next_up[c];
      if (!n) return '<div class="next-card ' + catKey(c) + ' done">' + icon('award') + '<div><small>' + c + '</small><b>Semua modul yang tersedia sudah selesai</b></div></div>';
      return '<button class="next-card ' + catKey(c) + '" data-go="lesson/' + n.id + '"><span class="chip ' + catKey(c) + '">' + c + ' · ' + n.level + '</span><b>' + esc(n.title) + '</b>' +
        '<small>' + statusLabel(n.status) + (n.best !== null ? ' · nilai terbaik ' + n.best : '') + '</small><span class="go">' + icon('right') + '</span></button>';
    };
    var recent = d.recent.length ? d.recent.map(function (a) {
      return '<li><span class="score-pill ' + scoreClass(a.score) + '">' + a.score + '</span><div><b>' + esc(a.title) + '</b><small>' + a.category + ' · ' + a.level + ' · ' + timeAgo(a.created_at) + (a.flag ? ' · <span class="flagged">tidak dihitung</span>' : '') + '</small></div></li>';
    }).join('') : '<li class="muted">Belum ada aktivitas. Mulai modul pertama Anda!</li>';
    var html =
      (d.announcement ? '<div class="announce">' + icon('info') + '<span>' + esc(d.announcement) + '</span></div>' : '') +
      (!d.placement.done
        ? '<div class="placement-cta todo"><div>' + icon('target', 'big') + '</div><div><h3>Ikuti placement test dulu</h3><p>Tes ini wajib sebelum latihan pertama dan menentukan level awal Anda. Waktu sekitar ' + ((S.pub && S.pub.placement_time_min) || 30) + ' menit.</p></div><button class="btn primary" data-go="placement">Mulai placement test</button></div>'
        : '<div class="placement-cta done"><div>' + icon('check', 'big') + '</div><div><h3>Placement test selesai</h3><p>Level awal Anda <b>' + esc(d.placement.level) + ' · ' + LEVEL_NAMES[d.placement.level] + '</b>' + (d.placement.date ? ' (tes ' + fmtDate(d.placement.date) + ')' : '') + '. ' +
          (d.placement.can_retake ? 'Anda bisa mengulang tes kapan saja untuk memperbarui level.' : 'Tes bisa diulang mulai ' + fmtDate(d.placement.next_allowed) + '.') + '</p></div>' +
          '<button class="btn primary" data-go="placement">' + (d.placement.can_retake ? 'Ulangi placement test' : 'Lihat hasil tes') + '</button></div>') +
      '<div class="bento">' +
        '<div class="tile welcome span-2" data-level="' + d.current_level + '">' +
          '<div><p class="muted">' + greet + ',</p><h2>' + esc(first) + '</h2><span class="lvl-now lv-' + d.current_level + '"><span class="lv-dot">' + d.current_level + '</span>Sedang di level ' + LEVEL_NAMES[d.current_level] + '</span></div>' +
          '<div class="welcome-ring">' + ring(d.overall.percent, 'brand', 112) + '<small>' + d.overall.completed + ' dari ' + d.overall.total + ' modul</small></div>' +
        '</div>' +
        '<div class="tile cat grammar"><div class="tile-head">' + icon('grammar') + '<span>Grammar</span></div><b class="big-num">' + gp + '%</b>' + bar(gp, 'grammar') + '<small>' + g.completed + '/' + g.total + ' modul selesai</small></div>' +
        '<div class="tile cat vocab"><div class="tile-head">' + icon('vocab') + '<span>Vocabulary</span></div><b class="big-num">' + vp + '%</b>' + bar(vp, 'vocab') + '<small>' + v.completed + '/' + v.total + ' modul selesai</small></div>' +
        '<div class="tile span-2"><div class="tile-head">' + icon('play') + '<span>Lanjutkan belajar</span></div><div class="next-grid">' + nextCard('Grammar') + nextCard('Vocabulary') + '</div></div>' +
        '<div class="tile span-2"><div class="tile-head">' + icon('chart') + '<span>Statistik belajar</span></div><div class="mini-stats">' +
          '<div class="mini"><span>' + icon('fire') + '</span><b>' + d.stats.streak + '</b><small>hari beruntun</small></div>' +
          '<div class="mini"><span>' + icon('award') + '</span><b>' + d.stats.average + '</b><small>rata-rata nilai</small></div>' +
          '<div class="mini"><span>' + icon('check') + '</span><b>' + d.stats.attempts + '</b><small>kuis dikerjakan</small></div>' +
          '<div class="mini"><span>' + icon('clock') + '</span><b>' + d.stats.study_minutes + '</b><small>menit belajar</small></div>' +
        '</div></div>' +
        '<div class="tile span-2"><div class="tile-head">' + icon('layers') + '<span>Progres per level</span><span class="legend"><i class="grammar"></i>G <i class="vocab"></i>V</span></div><div class="lvl-list">' + levelRows + '</div></div>' +
        '<div class="tile span-2"><div class="tile-head">' + icon('list') + '<span>Aktivitas terbaru</span></div><ul class="recent">' + recent + '</ul></div>' +
      '</div>';
    $('#page').innerHTML = html;
    bindShell();
  }).catch(function (e) { $('#page').innerHTML = errorView(e.message, true); });
};

/* ---------------- MODULE LISTS ---------------- */
PAGES.grammar = function () { moduleList('Grammar'); };
PAGES.vocabulary = function () { moduleList('Vocabulary'); };

function moduleList(cat) {
  var f = S.listFilter[cat];
  shell(loadingView('Memuat modul...'), { title: cat, subtitle: cat === 'Grammar' ? '60 modul tata bahasa A1–C2' : '60 modul kosakata A1–C2', section: cat });
  ensureModules().then(function () {
    var pref = S.user && (S.user.preferred_level || S.user.placement_level);
    if (!f.touched && pref && S.modules.some(function (m) { return m.category === cat && m.level === pref; })) f.level = pref;
    drawList(cat);
  }).catch(function (e) { $('#page').innerHTML = errorView(e.message, true); });
}

function drawList(cat) {
  var f = S.listFilter[cat];
  var all = S.modules.filter(function (m) { return m.category === cat; });
  var q = f.q.toLowerCase();
  var list = all.filter(function (m) {
    return (f.level === 'all' || m.level === f.level) && (f.status === 'all' || m.status === f.status) &&
      (!q || (m.title + ' ' + m.title_id + ' ' + m.id).toLowerCase().indexOf(q) >= 0);
  });
  var done = all.filter(function (m) { return m.status === 'completed'; }).length;
  var chips = ['all'].concat(LEVELS).map(function (l) { return '<button class="fchip ' + (f.level === l ? 'on' : '') + '" data-lv="' + l + '">' + (l === 'all' ? 'Semua' : l) + '</button>'; }).join('');
  var groups = LEVELS.map(function (l) {
    var items = list.filter(function (m) { return m.level === l; });
    if (!items.length) return '';
    var lvAll = all.filter(function (m) { return m.level === l; }), lvDone = lvAll.filter(function (m) { return m.status === 'completed'; }).length;
    return '<div class="lv-group"><div class="lv-group-head"><span class="lv-dot lv-' + l + '">' + l + '</span><h3>' + LEVEL_NAMES[l] + '</h3><small>' + lvDone + '/' + lvAll.length + ' selesai</small>' + bar(lvAll.length ? lvDone / lvAll.length * 100 : 0, catKey(cat)) + '</div>' +
      '<div class="mod-grid">' + items.map(modCard).join('') + '</div></div>';
  }).join('');
  var emptyLevels = (f.level !== 'all' && !all.some(function (m) { return m.level === f.level; }));
  $('#page').innerHTML =
    '<div class="list-head ' + catKey(cat) + '"><div><b>' + done + '</b>/' + all.length + ' modul selesai</div>' + bar(all.length ? done / all.length * 100 : 0, catKey(cat)) + '</div>' +
    '<div class="filters"><div class="search">' + icon('search') + '<input id="mq" placeholder="Cari modul..." value="' + esc(f.q) + '" data-allow-clipboard></div>' +
      '<select id="mstatus"><option value="all">Semua status</option><option value="completed">Selesai</option><option value="in_progress">Sedang dipelajari</option><option value="available">Tersedia</option><option value="locked">Terkunci</option></select></div>' +
    '<div class="fchips">' + chips + '</div>' +
    (groups || '<div class="empty-state">' + icon(emptyLevels ? 'clock' : 'search', 'big') + '<h3>' + (emptyLevels ? 'Materi level ini segera hadir' : 'Tidak ada modul yang cocok') + '</h3><p>' + (emptyLevels ? 'Konten level ' + f.level + ' sedang disiapkan.' : 'Coba ubah kata kunci atau filter.') + '</p></div>');
  $('#mstatus').value = f.status;
  $$('[data-lv]').forEach(function (b) { b.addEventListener('click', function () { f.level = b.getAttribute('data-lv'); f.touched = true; drawList(cat); }); });
  $('#mstatus').addEventListener('change', function (e) { f.status = e.target.value; drawList(cat); });
  var t;
  $('#mq').addEventListener('input', function (e) { clearTimeout(t); t = setTimeout(function () { f.q = e.target.value; drawList(cat); var i = $('#mq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); });
  $$('[data-mod]').forEach(function (c) {
    c.addEventListener('click', function () {
      if (c.classList.contains('locked')) return toast('Modul terkunci. Selesaikan modul sebelumnya dengan nilai minimal ' + (S.passing || 70) + '.', 'warn');
      go('lesson/' + c.getAttribute('data-mod'));
    });
  });
}

function modCard(m) {
  var st = m.status;
  return '<button class="mod-card ' + catKey(m.category) + ' ' + st + '" data-mod="' + m.id + '">' +
    '<div class="mod-top"><span class="mod-id">' + m.id + '</span><span class="st st-' + st + '">' + (st === 'locked' ? icon('lock') : st === 'completed' ? icon('check') : '') + statusLabel(st) + '</span></div>' +
    '<h4>' + esc(m.title) + '</h4><p>' + esc(m.title_id) + '</p>' +
    '<div class="mod-meta"><span>' + icon('clock') + m.minutes + ' mnt</span><span>' + icon('list') + m.questions + ' soal</span>' + (m.best !== null && m.best !== undefined ? '<span class="score-pill ' + scoreClass(m.best) + '">' + m.best + '</span>' : '') + '</div>' +
    '</button>';
}

/* ---------------- LESSON ---------------- */
PAGES.lesson = function (id) {
  shell(loadingView('Memuat materi...'), { title: 'Materi', back: true, section: id && id.charAt(0) === 'V' ? 'Vocabulary' : 'Grammar' });
  api('getModule', { id: id }).then(function (m) {
    var ck = catKey(m.category);
    $('.topbar-title h1').textContent = m.id;
    var p = m.progress || {};
    var sec = function (ic, title, body, cls) { return '<section class="lesson-sec ' + (cls || '') + '"><h3>' + icon(ic) + title + '</h3>' + body + '</section>'; };
    var vocab = m.vocab && m.vocab.length ? sec('vocab', 'Daftar kata', '<div class="vocab-list">' + m.vocab.map(function (v) {
      return '<div class="vocab-item"><div class="vw"><b>' + esc(v.word) + '</b><button class="icon-btn xs" data-say="' + esc(v.word) + '" aria-label="Dengar">' + icon('volume') + '</button></div>' +
        '<div class="vmeta"><i>' + esc(v.pos) + '</i> <span class="ipa">' + esc(v.ipa) + '</span></div><div class="vmean">' + esc(v.meaning) + '</div>' +
        '<div class="vex">“' + esc(v.example) + '”</div>' + (v.extra ? '<div class="vextra">' + esc(v.extra) + '</div>' : '') + '</div>';
    }).join('') + '</div>') : '';
    var notes = m.notes || {};
    var noteBlock = [['mistakes', 'alert', 'Kesalahan umum'], ['exceptions', 'flag', 'Pengecualian'], ['tips', 'bulb', 'Tips'], ['compare', 'layers', 'Bandingkan']]
      .filter(function (n) { return notes[n[0]] && notes[n[0]].length; })
      .map(function (n) { return '<div class="note-card note-' + n[0] + '"><h4>' + icon(n[1]) + n[2] + '</h4><ul>' + notes[n[0]].map(function (t) { return '<li>' + dxInline(t) + '</li>'; }).join('') + '</ul></div>'; }).join('');
    var canQuiz = !!(S.user && S.user.placement_level);
    var html =
      '<div class="lesson-hero ' + ck + '" data-level="' + m.level + '">' +
        '<div class="lh-tags"><span class="chip ' + ck + '">' + m.category + '</span><span class="chip">' + m.level + ' · ' + LEVEL_NAMES[m.level] + '</span><span class="chip">' + esc(m.difficulty) + '</span><span class="chip">' + icon('clock') + '±' + m.minutes + ' menit</span></div>' +
        '<h2>' + esc(m.title) + '</h2><p class="lh-sub">' + esc(m.title_id) + '</p>' +
        '<div class="lh-status"><span class="st st-' + p.status + '">' + statusLabel(p.status) + '</span>' + (p.best !== null && p.best !== undefined ? '<span>Nilai terbaik: <b>' + p.best + '</b></span>' : '') + '<span>' + p.attempts + ' percobaan</span><span>' + m.question_count + ' soal</span></div>' +
      '</div>' +
      '<div class="lesson-layout"><article class="lesson-main">' +
        sec('target', 'Tujuan pembelajaran', '<ul class="objectives">' + m.objectives.map(function (o) { return '<li>' + icon('check') + '<span>' + esc(o) + '</span></li>'; }).join('') + '</ul>') +
        sec('grammar', 'Penjelasan', '<div class="md">' + dxMarkdown(m.explanation) + '</div>') +
        (m.formulas && m.formulas.length ? sec('layers', 'Pola kalimat', '<div class="formulas">' + m.formulas.map(function (f) { return '<code>' + esc(f) + '</code>'; }).join('') + '</div>') : '') +
        vocab +
        sec('list', 'Contoh kalimat', '<div class="examples">' + m.examples.map(function (x, i) {
          return '<div class="ex"><span class="ex-n">' + (i + 1) + '</span><div><div class="ex-en" lang="en">' + esc(x.en) + ' <button class="icon-btn xs" data-say="' + esc(x.en) + '" aria-label="Dengar">' + icon('volume') + '</button></div><div class="ex-id">' + esc(x.id) + '</div>' + (x.note ? '<div class="ex-note">' + esc(x.note) + '</div>' : '') + '</div></div>';
        }).join('') + '</div>') +
        (noteBlock ? sec('bulb', 'Catatan penting', '<div class="notes-grid">' + noteBlock + '</div>') : '') +
      '</article>' +
      '<aside class="lesson-side"><div class="quiz-box glass ' + ck + '">' + icon('award', 'big') + '<h4>Siap diuji?</h4><p>' + m.question_count + ' soal · lulus minimal ' + ((S.pub && S.pub.passing_score) || 70) + '</p>' +
        (canQuiz ? '<button class="btn primary block" id="start-quiz">' + icon('play') + (p.attempts ? ' Ulangi kuis' : ' Mulai kuis') + '</button>' : '<button class="btn primary block" data-go="placement">' + icon('target') + ' Placement test dulu</button><small class="muted">Placement test wajib sebelum latihan pertama.</small>') +
        ((S.pub && S.pub.discussion_enabled) ? '<button class="btn ghost block" id="discuss-mod">' + icon('chat') + ' Diskusikan modul ini</button>' : '') +
      '</div>' +
      '<div class="pager">' + (m.prev ? '<button class="btn ghost" data-go="lesson/' + m.prev.id + '">' + icon('left') + ' ' + m.prev.id + '</button>' : '<span></span>') +
        (m.next ? (m.next.unlocked ? '<button class="btn ghost" data-go="lesson/' + m.next.id + '">' + m.next.id + ' ' + icon('right') + '</button>' : '<button class="btn ghost" disabled>' + icon('lock') + ' ' + m.next.id + '</button>') : '<span></span>') + '</div>' +
      '</aside></div>';
    $('#page').innerHTML = html;
    bindShell();
    $$('[data-say]').forEach(function (b) { b.addEventListener('click', function () { speak(b.getAttribute('data-say')); }); });
    var sq = $('#start-quiz');
    if (sq) sq.addEventListener('click', function () { go('quiz/' + m.id); });
    var dm = $('#discuss-mod');
    if (dm) dm.addEventListener('click', function () { S.discussTopic = m.id; go('discussion'); });
  }).catch(function (e) { $('#page').innerHTML = errorView(e.message, false) + '<div class="center"><button class="btn ghost" data-go="' + (id && id.charAt(0) === 'V' ? 'vocabulary' : 'grammar') + '">Kembali ke daftar modul</button></div>'; bindShell(); });
};

/* ---------------- QUIZ ---------------- */
PAGES.quiz = function (id) {
  if (S.quiz && S.quiz.active && S.quiz.id === id) { drawQuiz(); return; }
  shell(loadingView('Menyiapkan kuis...'), { title: 'Kuis', focus: true });
  api('getQuiz', { id: id }).then(function (q) {
    S.quiz = { id: id, active: true, data: q, answers: {}, flags: {}, idx: 0, dir: '', start: Date.now(), limit: q.time_limit_min * 60, switches: 0, submitting: false };
    Guard.startQuiz(S.pub && S.pub.anti_cheat ? q.max_tab_switches : 0, function (n) {
      S.quiz.switches = n;
      var max = q.max_tab_switches;
      toast('Peringatan: Anda meninggalkan halaman kuis (' + n + (max ? '/' + max : '') + ').', 'warn');
    }, function () { toast('Batas pindah layar tercapai. Kuis dikumpulkan otomatis.', 'error'); submitQuiz(true); });
    drawQuiz();
  }).catch(function (e) {
    $('#page').innerHTML = errorView(e.message, false) + '<div class="center">' + (/placement/i.test(e.message) ? '<button class="btn primary" data-go="placement">Ke placement test</button>' : '<button class="btn ghost" data-go="lesson/' + id + '">Kembali ke materi</button>') + '</div>';
    bindShell();
  });
};

function drawQuiz() {
  clearTimers();
  var Q = S.quiz, d = Q.data, qs = d.questions, q = qs[Q.idx];
  var answered = Object.keys(Q.answers).filter(function (k) { return isAnswered(Q.answers[k], qs.filter(function (x) { return x.id === k; })[0]); }).length;
  var html =
    '<div class="quiz-head glass">' +
      '<div class="qh-left"><span class="chip ' + catKey(d.module.category) + '">' + d.module.id + '</span><b class="truncate">' + esc(d.module.title) + '</b></div>' +
      '<div class="qh-timers"><span class="timer" id="t-left" title="Sisa waktu">' + icon('clock') + '<b>' + fmtClock(Q.limit) + '</b></span>' +
        (S.settings.show_timer !== false ? '<span class="timer el" id="t-el" title="Waktu berjalan">' + icon('play') + '<b>00:00</b></span>' : '') + '</div>' +
    '</div>' +
    '<div class="quiz-progress">' + bar(answered / qs.length * 100, catKey(d.module.category)) + '<small>' + answered + '/' + qs.length + ' terjawab</small></div>' +
    '<div class="quiz-layout"><div class="q-main"><div class="q-card ' + (Q.dir ? 'go-' + Q.dir : '') + '" id="q-card" lang="en">' + questionHtml(q, Q.idx, qs.length) + '</div>' +
    '<div class="q-bottom"><button class="btn ghost" id="q-prev" ' + (Q.idx === 0 ? 'disabled' : '') + '>' + icon('left') + '<span class="hide-sm"> Sebelumnya</span></button>' +
      '<button class="btn ghost" id="q-flag">' + icon('flag') + (Q.flags[q.id] ? ' Hapus tanda' : ' Tandai') + '</button>' +
      (Q.idx < qs.length - 1 ? '<button class="btn primary" id="q-next">Berikutnya ' + icon('right') + '</button>' : '<button class="btn primary" id="q-finish">' + icon('send') + ' Kumpulkan</button>') + '</div></div>' +
    '<aside class="q-nav glass"><h4>Navigasi soal</h4><div class="q-dots">' + qs.map(function (x, i) {
      var cls = (i === Q.idx ? 'cur ' : '') + (isAnswered(Q.answers[x.id], x) ? 'ans ' : '') + (Q.flags[x.id] ? 'flag' : '');
      return '<button class="q-dot ' + cls + '" data-qi="' + i + '">' + (i + 1) + '</button>';
    }).join('') + '</div><div class="q-legend"><span><i class="ans"></i>Terjawab</span><span><i class="flag"></i>Ditandai</span></div>' +
    '<button class="btn primary block" id="q-submit">' + icon('send') + ' Kumpulkan</button>' +
    '<button class="btn ghost block" id="q-quit">Keluar dari kuis</button></aside></div>';
  shell(html, { title: 'Kuis', focus: true });
  bindQuestion(q);
  $$('[data-qi]').forEach(function (b) { b.addEventListener('click', function () { saveTyped(q); var n = Number(b.getAttribute('data-qi')); Q.dir = n > Q.idx ? 'next' : n < Q.idx ? 'prev' : ''; Q.idx = n; drawQuiz(); }); });
  $('#q-prev').addEventListener('click', function () { saveTyped(q); if (Q.idx > 0) { Q.idx--; Q.dir = 'prev'; drawQuiz(); } });
  var nx = $('#q-next'); if (nx) nx.addEventListener('click', function () { saveTyped(q); Q.idx++; Q.dir = 'next'; drawQuiz(); });
  var fin = $('#q-finish'); if (fin) fin.addEventListener('click', function () { saveTyped(q); trySubmit(); });
  $('#q-submit').addEventListener('click', function () { saveTyped(q); trySubmit(); });
  $('#q-flag').addEventListener('click', function () { Q.flags[q.id] = !Q.flags[q.id]; drawQuiz(); });
  $('#q-quit').addEventListener('click', function () {
    confirmBox('Keluar dari kuis?', 'Jawaban Anda tidak akan disimpan dan kuis tidak dinilai.', 'Keluar', true).then(function (ok) {
      if (ok) { Guard.stopQuiz(); Q.active = false; S.quiz = null; go('lesson/' + d.module.id, true); }
    });
  });
  tick();
  every(1000, tick);
}

function tick() {
  var Q = S.quiz;
  if (!Q || !Q.active) return;
  var el = (Date.now() - Q.start) / 1000, left = Q.limit - el;
  var tl = $('#t-left b'), te = $('#t-el b');
  if (tl) { tl.textContent = fmtClock(left); $('#t-left').classList.toggle('warn', left <= 60); $('#t-left').classList.toggle('low', left > 60 && left <= Q.limit * 0.25); }
  if (te) te.textContent = fmtClock(el);
  if (left <= 0 && !Q.submitting) { toast('Waktu habis! Kuis dikumpulkan otomatis.', 'warn'); submitQuiz(true); }
}

function isAnswered(v, q) {
  if (v === undefined || v === null || v === '') return false;
  if (q && q.type === 'match') return q.left.every(function (l) { return v[l]; });
  return String(v).trim() !== '';
}

var TYPE_LABEL = { mc: 'Pilihan ganda', error: 'Temukan kesalahan', reading: 'Bacaan', context: 'Kosakata dalam konteks', completion: 'Lengkapi kalimat', fill: 'Isi titik-titik', transform: 'Ubah kalimat', match: 'Menjodohkan' };

function questionHtml(q, i, n) {
  var Q = S.quiz, v = Q.answers[q.id];
  var head = '<div class="q-meta"><span>Soal ' + (i + 1) + ' dari ' + n + '</span><span class="chip">' + (TYPE_LABEL[q.type] || q.type) + '</span></div>';
  var body = '';
  if (q.passage) body += '<div class="passage">' + esc(q.passage) + '</div>';
  body += '<div class="q-prompt">' + esc(q.prompt).replace(/_{3,}/g, '<span class="blank">_____</span>') + '</div>';
  if (q.options) {
    body += '<div class="options ' + (q.type === 'error' ? 'segments' : '') + '">' + q.options.map(function (o, k) {
      return '<button class="opt ' + (v === o ? 'sel' : '') + '" data-opt="' + esc(o) + '" aria-pressed="' + (v === o) + '"><span class="opt-k">' + String.fromCharCode(65 + k) + '</span><span>' + esc(o) + '</span></button>';
    }).join('') + '</div><p class="kbd-hint hide-sm">Pintasan: <kbd>A</kbd>–<kbd>' + String.fromCharCode(64 + q.options.length) + '</kbd> memilih jawaban, <kbd>←</kbd> <kbd>→</kbd> pindah soal.</p>';
  } else if (q.type === 'match') {
    var m = v || {};
    body += '<div class="match">' + q.left.map(function (l, k) {
      return '<div class="match-row"><span class="ml">' + esc(l) + '</span>' + icon('right') + '<select data-ml="' + esc(l) + '"><option value="">— pilih —</option>' +
        q.right.map(function (r) { return '<option ' + (m[l] === r ? 'selected' : '') + '>' + esc(r) + '</option>'; }).join('') + '</select></div>';
    }).join('') + '</div>';
  } else {
    body += '<div class="typed"><' + (q.type === 'transform' ? 'textarea rows="2"' : 'input type="text"') + ' id="typed" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + (q.type === 'transform' ? 'Tulis kalimat lengkap di sini...' : 'Ketik jawaban...') + '">' + (q.type === 'transform' ? esc(v || '') + '</textarea>' : '') + '</div>';
  }
  return head + body;
}

/* keyboard: A–D (or 1–4) choose an option, arrows move between questions */
document.addEventListener('keydown', function (e) {
  var Q = S.quiz;
  if (!Q || !Q.active || S.route.name !== 'quiz' || $('#modal') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target && e.target.closest && e.target.closest('input, textarea, select')) return;
  var k = (e.key || '').toLowerCase();
  var opts = $$('[data-opt]');
  var idx = 'abcdef'.indexOf(k) >= 0 ? 'abcdef'.indexOf(k) : '123456'.indexOf(k);
  if (opts.length && idx >= 0 && idx < opts.length) { e.preventDefault(); opts[idx].click(); return; }
  if (k === 'arrowright') { var n = $('#q-next'); if (n) { e.preventDefault(); n.click(); } }
  if (k === 'arrowleft') { var p = $('#q-prev'); if (p && !p.disabled) { e.preventDefault(); p.click(); } }
});

function bindQuestion(q) {
  var Q = S.quiz;
  $$('[data-opt]').forEach(function (b) {
    b.addEventListener('click', function () {
      Q.answers[q.id] = b.getAttribute('data-opt');
      $$('[data-opt]').forEach(function (x) { x.classList.toggle('sel', x === b); x.setAttribute('aria-pressed', x === b); });
      refreshNav();
    });
  });
  $$('[data-ml]').forEach(function (s) {
    s.addEventListener('change', function () {
      var m = Q.answers[q.id] || {};
      m[s.getAttribute('data-ml')] = s.value;
      Q.answers[q.id] = m;
      refreshNav();
    });
  });
  var t = $('#typed');
  if (t) {
    if (t.tagName === 'INPUT') t.value = Q.answers[q.id] || '';
    t.addEventListener('input', function () { Q.answers[q.id] = t.value; refreshNav(); });
    t.addEventListener('keydown', function (e) { if (e.key === 'Enter' && t.tagName === 'INPUT') { e.preventDefault(); var nx = $('#q-next'); if (nx) nx.click(); } });
    setTimeout(function () { try { t.focus({ preventScroll: true }); } catch (e) {} }, 30);
  }
}
function saveTyped(q) { var t = $('#typed'); if (t) S.quiz.answers[q.id] = t.value; }
function refreshNav() {
  var Q = S.quiz, qs = Q.data.questions;
  var answered = qs.filter(function (x) { return isAnswered(Q.answers[x.id], x); }).length;
  $$('.q-dot').forEach(function (d, i) { d.classList.toggle('ans', isAnswered(Q.answers[qs[i].id], qs[i])); });
  var b = $('.quiz-progress .bar i'); if (b) b.style.width = (answered / qs.length * 100) + '%';
  var s = $('.quiz-progress small'); if (s) s.textContent = answered + '/' + qs.length + ' terjawab';
}

function trySubmit() {
  var Q = S.quiz, qs = Q.data.questions;
  var missing = qs.map(function (x, i) { return isAnswered(Q.answers[x.id], x) ? null : i + 1; }).filter(Boolean);
  if (missing.length) {
    confirmBox('Masih ada soal kosong', 'Soal nomor <b>' + missing.join(', ') + '</b> belum dijawab. Soal kosong dihitung salah. Tetap kumpulkan?', 'Tetap kumpulkan', false)
      .then(function (ok) { if (ok) submitQuiz(false); else { Q.idx = missing[0] - 1; drawQuiz(); } });
  } else {
    confirmBox('Kumpulkan kuis?', 'Semua soal sudah dijawab. Setelah dikumpulkan jawaban tidak bisa diubah.', 'Kumpulkan').then(function (ok) { if (ok) submitQuiz(false); });
  }
}

function submitQuiz(auto) {
  var Q = S.quiz;
  if (!Q || Q.submitting) return;
  Q.submitting = true;
  clearTimers();
  closeModal();
  Guard.stopQuiz();
  $('#page').innerHTML = loadingView('Menilai jawaban Anda...');
  var answers = {};
  Q.data.questions.forEach(function (q) { if (isAnswered(Q.answers[q.id], q)) answers[q.id] = Q.answers[q.id]; });
  api('submitQuiz', { id: Q.id, quiz_token: Q.data.quiz_token, answers: answers, tab_switches: Q.switches, auto_submitted: !!auto })
    .then(function (r) { S.result = r; S.result.fresh = true; Q.active = false; S.quiz = null; S.modules = null; go('result', true); })
    .catch(function (e) {
      Q.submitting = false;
      if (e.code === 'QUIZ_SESSION') {
        Q.active = false; S.quiz = null;
        $('#page').innerHTML = errorView(e.message, false) + '<div class="center"><button class="btn primary" data-go="quiz/' + Q.id + '">' + icon('refresh') + ' Mulai kuis lagi</button></div>';
        bindShell(); return;
      }
      $('#page').innerHTML = errorView(e.message, false) + '<div class="center"><button class="btn primary" id="retry-submit">' + icon('refresh') + ' Kirim ulang jawaban</button></div>';
      $('#retry-submit').addEventListener('click', function () { submitQuiz(auto); });
    });
}

/* ---------------- RESULT ---------------- */
PAGES.result = function () {
  var r = S.result;
  if (!r) { go('dashboard', true); return; }
  var ck = catKey(r.module.category);
  var filter = S.resultFilter || 'all';
  var items = r.results.filter(function (x) { return filter === 'all' || (filter === 'wrong' ? !x.correct : x.correct); });
  var givenText = function (x) {
    if (x.given === null || x.given === undefined || x.given === '') return '<i class="muted">(tidak dijawab)</i>';
    if (typeof x.given === 'object') return esc(Object.keys(x.given).map(function (k) { return k + ' → ' + x.given[k]; }).join('; '));
    return esc(x.given);
  };
  var html =
    '<div class="result-hero glass ' + scoreClass(r.score) + '">' +
      ring(r.score, 'score ' + scoreClass(r.score), 150) +
      '<div class="rh-text"><span class="chip ' + ck + '">' + r.module.id + ' · ' + r.module.level + '</span><h2>' + esc(scoreLabelId(r.label)) + ' <small>(' + r.label + ')</small></h2><p>' + esc(r.module.title) + '</p>' +
        '<div class="rh-stats"><span>' + icon('check') + r.correct + ' benar</span><span>' + icon('x') + (r.total - r.correct) + ' salah</span><span>' + icon('clock') + fmtDuration(r.duration_sec) + '</span><span>' + icon('award') + 'Terbaik: ' + r.best_score + '</span></div>' +
        '<p class="rh-msg">' + (r.passed ? icon('check') + ' Selamat! Anda lulus (minimal ' + r.passing_score + ').' : icon('info') + ' Belum lulus. Butuh nilai minimal ' + r.passing_score + ' untuk membuka modul berikutnya.') + '</p>' +
      '</div>' +
    '</div>' +
    (r.flag_message ? '<div class="flag-banner">' + icon('alert') + '<span>' + esc(r.flag_message) + '</span></div>' : '') +
    (r.newly_unlocked ? '<div class="unlock-banner">' + icon('award') + '<span>Modul baru terbuka: <b>' + esc(r.newly_unlocked.id + ' · ' + r.newly_unlocked.title) + '</b></span></div>' : '') +
    '<div class="result-actions"><button class="btn primary" data-go="quiz/' + r.module.id + '">' + icon('refresh') + ' Ulangi kuis</button>' +
      '<button class="btn ghost" data-go="lesson/' + r.module.id + '">' + icon('grammar') + ' Pelajari lagi</button>' +
      (r.next && r.next.unlocked ? '<button class="btn ' + (r.passed ? 'primary' : 'ghost') + '" data-go="lesson/' + r.next.id + '">Modul berikutnya: ' + r.next.id + ' ' + icon('right') + '</button>' : '') + '</div>' +
    '<div class="review-head"><h3>Pembahasan</h3><div class="seg">' + [['all', 'Semua'], ['wrong', 'Salah (' + (r.total - r.correct) + ')'], ['right', 'Benar (' + r.correct + ')']].map(function (f) {
      return '<button class="' + (filter === f[0] ? 'on' : '') + '" data-rf="' + f[0] + '">' + f[1] + '</button>';
    }).join('') + '</div></div>' +
    (r.review_locked ? '<div class="review-locked">' + icon('lock') + '<p><b>Kunci jawaban dan pembahasan terbuka setelah Anda lulus modul ini.</b><br><span class="muted">Anda tetap bisa melihat soal mana yang benar dan salah. Pelajari lagi materinya, lalu coba kuisnya sekali lagi.</span></p></div>' : '') +
    '<div class="review-list">' + (items.length ? items.map(function (x) {
      var n = r.results.indexOf(x) + 1;
      return '<div class="review ' + (x.correct ? 'ok' : 'bad') + '"><div class="rv-head"><span class="rv-n">' + n + '</span><span class="rv-st">' + (x.correct ? icon('check') + 'Benar' : icon('x') + 'Salah') + '</span><span class="chip">' + (TYPE_LABEL[x.type] || x.type) + '</span></div>' +
        (x.passage ? '<div class="passage sm">' + esc(x.passage) + '</div>' : '') +
        '<p class="rv-q">' + esc(x.prompt) + '</p>' +
        '<div class="rv-ans"><div><small>Jawaban Anda</small><p class="' + (x.correct ? 'good' : 'wrong') + '">' + givenText(x) + '</p></div>' + (!x.correct && x.correct_answer ? '<div><small>Jawaban benar</small><p class="good">' + esc(x.correct_answer) + '</p></div>' : '') + '</div>' +
        (x.explanation ? '<div class="rv-exp">' + icon('bulb') + '<span>' + esc(x.explanation) + '</span></div>' : '') +
        (x.misconception && !x.correct ? '<div class="rv-mis">' + icon('alert') + '<span>' + esc(x.misconception) + '</span></div>' : '') + '</div>';
    }).join('') : '<p class="muted center">Tidak ada soal pada filter ini.</p>') + '</div>';
  shell(html, { title: 'Hasil kuis', subtitle: r.module.title, back: true });
  if (r.fresh) { r.fresh = false; if (r.passed) later(250, confetti); }
  $$('[data-rf]').forEach(function (b) { b.addEventListener('click', function () { S.resultFilter = b.getAttribute('data-rf'); PAGES.result(); }); });
};

/* ---------------- PLACEMENT TEST ---------------- */
PAGES.placement = function () {
  if (S.placement && S.placement.active) { drawPlacement(); return; }
  shell(loadingView('Memuat placement test...'), { title: 'Placement Test', subtitle: 'Tes penempatan level CEFR' });
  api('getPlacementStatus').then(function (st) {
    var html = '<div class="pl-intro glass">' + icon('target', 'huge') +
      '<h2>' + (st.done ? 'Placement test Anda' : 'Temukan level bahasa Inggris Anda') + '</h2>' +
      (st.done ? '<p>Level Anda saat ini: <b class="lv-text lv-' + st.level + '">' + st.level + ' · ' + LEVEL_NAMES[st.level] + '</b> (tes ' + fmtDate(st.date) + ').</p>' : '<p>Tes ini <b>wajib</b> sebelum latihan pertama. Hasilnya membuka modul sesuai kemampuan Anda, jadi Anda tidak perlu mengulang materi yang sudah dikuasai.</p>') +
      '<div class="pl-rules"><div>' + icon('list') + '<b>' + st.per_level + ' soal per level</b><small>A1 sampai C2, naik bertahap</small></div><div>' + icon('clock') + '<b>' + st.time_min + ' menit</b><small>waktu keseluruhan</small></div><div>' + icon('check') + '<b>Lulus level: ' + st.pass_count + '/' + st.per_level + '</b><small>tes berhenti setelah 2 level gagal berturut-turut</small></div></div>' +
      (st.last_scores ? '<div class="pl-last">' + LEVELS.filter(function (l) { return st.last_scores[l]; }).map(function (l) { var x = st.last_scores[l]; return '<span class="' + (x.passed ? 'ok' : 'bad') + '">' + l + ': ' + x.correct + '/' + x.total + '</span>'; }).join('') + '</div>' : '') +
      (st.can_take ? '<button class="btn primary lg" id="pl-start">' + icon('play') + (st.done ? ' Ulangi placement test' : ' Mulai sekarang') + '</button>' :
        '<p class="muted">Anda bisa mengulang placement test mulai <b>' + fmtDate(st.next_allowed, true) + '</b>.</p><button class="btn primary" data-go="dashboard">Ke dashboard</button>') +
      '<p class="muted small">Kerjakan dengan jujur tanpa kamus agar hasilnya akurat.</p></div>';
    $('#page').innerHTML = html;
    bindShell();
    var b = $('#pl-start');
    if (b) b.addEventListener('click', function () {
      setBusy(b, true, 'Menyiapkan soal...');
      api('startPlacement').then(function (r) {
        S.placement = { active: true, sections: r.sections, idx: 0, answers: {}, start: Date.now(), limit: r.time_min * 60, fails: 0, results: {}, busy: false };
        Guard.startQuiz(0, null, null);
        drawPlacement();
      }).catch(function (e) { setBusy(b, false); toast(e.message, 'error'); });
    });
  }).catch(function (e) { $('#page').innerHTML = errorView(e.message, true); });
};

function drawPlacement() {
  clearTimers();
  var P = S.placement, sec = P.sections[P.idx];
  var html = '<div class="quiz-head glass"><div class="qh-left"><span class="chip">' + icon('target') + 'Placement</span><b>Bagian ' + (P.idx + 1) + ' dari ' + P.sections.length + '</b></div>' +
    '<div class="qh-timers"><span class="timer" id="t-left">' + icon('clock') + '<b>' + fmtClock(P.limit) + '</b></span></div></div>' +
    '<div class="quiz-progress">' + bar(P.idx / P.sections.length * 100, 'brand') + '<small>Level ' + sec.level + ' · ' + LEVEL_NAMES[sec.level] + '</small></div>' +
    '<div class="pl-list">' + sec.questions.map(function (q, i) {
      return '<div class="pl-q glass"><p><span class="rv-n">' + (i + 1) + '</span>' + esc(q.prompt).replace(/_{3,}/g, '<span class="blank">_____</span>') + '</p><div class="options compact">' +
        q.options.map(function (o) { return '<button class="opt ' + (P.answers[q.id] === o ? 'sel' : '') + '" data-pq="' + q.id + '" data-opt="' + esc(o) + '"><span>' + esc(o) + '</span></button>'; }).join('') + '</div></div>';
    }).join('') + '</div>' +
    '<div class="q-bottom"><span class="muted small">Jawaban tidak bisa diubah setelah lanjut ke bagian berikutnya.</span><button class="btn primary" id="pl-next">' + (P.idx < P.sections.length - 1 ? 'Lanjut ' + icon('right') : icon('send') + ' Selesai') + '</button></div>';
  shell(html, { title: 'Placement Test', focus: true });
  $$('[data-pq]').forEach(function (b) {
    b.addEventListener('click', function () {
      var id = b.getAttribute('data-pq');
      P.answers[id] = b.getAttribute('data-opt');
      $$('[data-pq="' + id + '"]').forEach(function (x) { x.classList.toggle('sel', x === b); });
    });
  });
  $('#pl-next').addEventListener('click', function () {
    var missing = sec.questions.filter(function (q) { return !P.answers[q.id]; }).length;
    if (missing) confirmBox('Ada ' + missing + ' soal kosong', 'Soal kosong dihitung salah. Lanjutkan?', 'Lanjutkan').then(function (ok) { if (ok) submitSection(false); });
    else submitSection(false);
  });
  var tickP = function () {
    var left = P.limit - (Date.now() - P.start) / 1000;
    var el = $('#t-left b'); if (el) { el.textContent = fmtClock(left); $('#t-left').classList.toggle('warn', left <= 60); }
    if (left <= 0 && !P.busy) { toast('Waktu habis. Placement test diselesaikan.', 'warn'); submitSection(true); }
  };
  tickP(); every(1000, tickP);
}

function submitSection(timeUp) {
  var P = S.placement, sec = P.sections[P.idx];
  if (P.busy) return;
  P.busy = true;
  clearTimers();
  $('#page').innerHTML = loadingView('Memeriksa jawaban...');
  var ans = {};
  sec.questions.forEach(function (q) { if (P.answers[q.id]) ans[q.id] = P.answers[q.id]; });
  api('submitPlacementSection', { level: sec.level, answers: ans }).then(function (r) {
    P.results[sec.level] = r;
    P.fails = r.passed ? 0 : P.fails + 1;
    P.busy = false;
    if (timeUp || P.fails >= 2 || P.idx >= P.sections.length - 1) return finishPlacement();
    P.idx++;
    drawPlacement();
  }).catch(function (e) {
    P.busy = false;
    $('#page').innerHTML = errorView(e.message, false) + '<div class="center"><button class="btn primary" id="pl-retry">Kirim ulang</button></div>';
    $('#pl-retry').addEventListener('click', function () { submitSection(timeUp); });
  });
}

function finishPlacement() {
  $('#page').innerHTML = loadingView('Menentukan level Anda...');
  api('finishPlacement').then(function (r) {
    S.placement = null; S.user = r.user; S.modules = null;
    Guard.stopQuiz();
    var html = '<div class="pl-result glass">' + icon('award', 'huge') + '<p class="muted">Level awal Anda</p><div class="pl-level lv-' + r.placed_level + '">' + r.placed_level + '</div><h2>' + LEVEL_NAMES[r.placed_level] + '</h2><p>' + LEVEL_DESC[r.placed_level] + '</p>' +
      '<div class="pl-last">' + LEVELS.filter(function (l) { return r.results[l]; }).map(function (l) { var x = r.results[l]; return '<span class="' + (x.passed ? 'ok' : 'bad') + '">' + l + ': ' + x.correct + '/' + x.total + '</span>'; }).join('') + '</div>' +
      '<p class="small muted">Semua modul di bawah level ' + r.placed_level + ' terbuka untuk Anda pelajari kapan saja.</p>' +
      '<button class="btn primary lg" data-go="dashboard">Mulai belajar ' + icon('right') + '</button></div>';
    shell(html, { title: 'Hasil Placement Test' });
  }).catch(function (e) { $('#page').innerHTML = errorView(e.message, false) + '<div class="center"><button class="btn primary" onclick="location.reload()">Muat ulang</button></div>'; });
}

/* ---------------- DISCUSSION ---------------- */
PAGES.discussion = function () {
  if (!S.pub || !S.pub.discussion_enabled) { shell('<div class="empty-state">' + icon('chat', 'big') + '<h3>Panel diskusi dinonaktifkan</h3></div>', { title: 'Diskusi' }); return; }
  var topic = S.discussTopic || 'all';
  S.discussQ = S.discussQ || '';
  shell(loadingView('Memuat diskusi...'), { title: 'Diskusi', subtitle: 'Tanya jawab dan bertukar pendapat', actions: '<button class="btn primary sm" id="new-thread">' + icon('plus') + '<span class="hide-sm"> Topik baru</span></button>' });
  ensureModules().then(function () {
    return api('listThreads', { topic: topic, q: S.discussQ });
  }).then(function (r) {
    var html = '<div class="filters"><div class="search">' + icon('search') + '<input id="dq" placeholder="Cari diskusi..." value="' + esc(S.discussQ) + '" data-allow-clipboard></div>' + topicSelect('dtopic', topic, true) + '</div>' +
      (r.threads.length ? '<div class="threads">' + r.threads.map(function (t) {
        return '<button class="thread glass" data-thread="' + t.post_id + '"><div class="th-top"><span class="avatar sm">' + esc(initials(t.user_name)) + '</span><b>' + esc(t.user_name) + '</b><small>' + timeAgo(t.created_at) + '</small><span class="chip">' + esc(topicLabel(t.topic)) + '</span></div>' +
          '<h4>' + esc(t.title) + '</h4><p>' + esc(t.excerpt) + (t.excerpt.length >= 180 ? '…' : '') + '</p><div class="th-foot">' + icon('chat') + t.replies + ' balasan · aktivitas ' + timeAgo(t.last_activity) + '</div></button>';
      }).join('') + '</div>' : '<div class="empty-state">' + icon('chat', 'big') + '<h3>Belum ada diskusi</h3><p>Jadilah yang pertama membuka topik!</p></div>');
    $('#page').innerHTML = html;
    $('#dtopic').addEventListener('change', function (e) { S.discussTopic = e.target.value; PAGES.discussion(); });
    var t;
    $('#dq').addEventListener('input', function (e) { clearTimeout(t); t = setTimeout(function () { S.discussQ = e.target.value; PAGES.discussion(); }, 450); });
    $$('[data-thread]').forEach(function (b) { b.addEventListener('click', function () { go('thread/' + b.getAttribute('data-thread')); }); });
  }).catch(function (e) { $('#page').innerHTML = errorView(e.message, true); });
  var nt = $('#new-thread');
  if (nt) nt.addEventListener('click', function () { newThreadModal(topic === 'all' ? 'general' : topic); });
};

function topicLabel(t) {
  if (t === 'general') return 'Umum';
  if (LEVELS.indexOf(t) >= 0) return 'Level ' + t;
  return t;
}
function topicSelect(id, sel, withAll) {
  var mods = S.modules || [];
  return '<select id="' + id + '">' + (withAll ? '<option value="all">Semua topik</option>' : '') + '<option value="general">Umum</option>' +
    '<optgroup label="Level">' + LEVELS.map(function (l) { return '<option value="' + l + '">Level ' + l + '</option>'; }).join('') + '</optgroup>' +
    ['Grammar', 'Vocabulary'].map(function (c) { return '<optgroup label="' + c + '">' + mods.filter(function (m) { return m.category === c; }).map(function (m) { return '<option value="' + m.id + '">' + m.id + ' · ' + esc(m.title) + '</option>'; }).join('') + '</optgroup>'; }).join('') +
    '</select>';
}

function newThreadModal(topic) {
  var m = modal({
    title: 'Topik diskusi baru',
    body: '<form id="nt-form" class="form" data-allow-clipboard><label>Judul<input name="title" maxlength="120" required placeholder="Contoh: Kapan memakai present perfect?"></label>' +
      '<label>Topik' + topicSelect('nt-topic', topic, false) + '</label>' +
      '<label>Pesan<textarea name="body" rows="5" maxlength="2000" required placeholder="Tulis pertanyaan atau pendapat Anda..."></textarea></label>' +
      '<p class="small muted">Gunakan bahasa yang sopan. Admin dapat menyembunyikan pesan yang melanggar aturan.</p></form>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="nt-send">' + icon('send') + ' Kirim</button>'
  });
  $('#nt-topic', m).value = topic;
  $('#nt-send', m).addEventListener('click', function () {
    var f = $('#nt-form', m), btn = this;
    var d = { title: f.title.value.trim(), body: f.body.value.trim(), topic: $('#nt-topic', m).value };
    if (d.title.length < 4) return toast('Judul minimal 4 karakter.', 'warn');
    if (d.body.length < 2) return toast('Pesan tidak boleh kosong.', 'warn');
    setBusy(btn, true);
    api('createPost', d).then(function (r) { closeModal(); toast('Topik berhasil dibuat.', 'success'); go('thread/' + r.post_id); })
      .catch(function (e) { setBusy(btn, false); toast(e.message, 'error'); });
  });
}

PAGES.thread = function (id) {
  shell(loadingView('Memuat diskusi...'), { title: 'Diskusi', back: true });
  var load = function (silent) {
    return api('getThread', { id: id }).then(function (r) {
      var post = function (p, main) {
        return '<div class="post ' + (main ? 'main glass' : '') + '"><div class="th-top"><span class="avatar sm">' + esc(initials(p.user_name)) + '</span><b>' + esc(p.user_name) + '</b><small>' + timeAgo(p.created_at) + '</small>' +
          (p.mine ? '<button class="icon-btn xs" data-del="' + p.post_id + '" title="Hapus">' + icon('trash') + '</button>' : '') + '</div>' +
          (main ? '<h3>' + esc(p.title) + '</h3><span class="chip">' + esc(topicLabel(p.topic)) + '</span>' : '') + '<div class="post-body" data-allow-clipboard>' + esc(p.body).replace(/\n/g, '<br>') + '</div></div>';
      };
      var html = post(r.thread, true) + '<h4 class="replies-h">' + r.replies.length + ' balasan</h4><div class="replies">' + r.replies.map(function (p) { return post(p, false); }).join('') + '</div>' +
        '<form class="reply-box glass" id="reply-form" data-allow-clipboard><textarea name="body" rows="3" maxlength="2000" placeholder="Tulis balasan..." required></textarea><button class="btn primary" type="submit">' + icon('send') + ' Balas</button></form>';
      var draft = $('#reply-form textarea') ? $('#reply-form textarea').value : '';
      $('#page').innerHTML = html;
      if (draft) $('#reply-form textarea').value = draft;
      if (r.thread.topic && /^[GV]-/.test(r.thread.topic)) { var tt = $('.post.main .chip'); if (tt) { tt.classList.add('link'); tt.addEventListener('click', function () { go('lesson/' + r.thread.topic); }); } }
      $('#reply-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var ta = e.target.body, btn = e.target.querySelector('button');
        if (ta.value.trim().length < 2) return toast('Balasan tidak boleh kosong.', 'warn');
        setBusy(btn, true);
        api('createPost', { parent_id: id, body: ta.value.trim() }).then(function () { ta.value = ''; setBusy(btn, false); toast('Balasan terkirim.', 'success'); load(true); })
          .catch(function (er) { setBusy(btn, false); toast(er.message, 'error'); });
      });
      $$('[data-del]').forEach(function (b) {
        b.addEventListener('click', function () {
          confirmBox('Hapus pesan?', 'Pesan ini akan dihapus.', 'Hapus', true).then(function (ok) {
            if (!ok) return;
            api('deletePost', { id: b.getAttribute('data-del') }).then(function () { toast('Pesan dihapus.', 'success'); if (b.getAttribute('data-del') === id) go('discussion', true); else load(true); }).catch(function (er) { toast(er.message, 'error'); });
          });
        });
      });
    }).catch(function (e) { if (!silent) $('#page').innerHTML = errorView(e.message, false); });
  };
  load(false);
  every(30000, function () { var ta = $('#reply-form textarea'); if (!ta || !ta.value) load(true); });
};

/* ---------------- PDF STORE ---------------- */
PAGES.pdf = function () {
  shell(loadingView('Memuat...'), { title: 'Unduh PDF', subtitle: 'Materi per level dalam format PDF' });
  api('getPdfStore').then(function (r) {
    var html = '<div class="pdf-intro glass">' + icon('download', 'big') + '<div><h3>Materi PDF per level</h3><p>Berisi semua penjelasan, contoh, catatan, latihan, dan kunci jawaban untuk satu level. Harga <b>' + rupiah(r.price) + '/level</b>, dibayar melalui QRIS. PDF diberi tanda nama pemilik.</p></div></div>' +
      '<div class="pdf-grid">' + r.levels.map(function (l) {
        var act;
        if (!l.modules) act = '<button class="btn ghost block" disabled>Segera hadir</button>';
        else if (l.status === 'approved') act = '<button class="btn primary block" data-dl="' + l.level + '">' + icon('download') + ' Unduh PDF</button>';
        else if (l.status === 'pending') act = '<button class="btn ghost block" disabled>' + icon('clock') + ' Menunggu verifikasi</button>';
        else act = '<button class="btn primary block" data-buy="' + l.level + '">' + icon('wallet') + ' Beli ' + rupiah(r.price) + '</button>';
        return '<div class="pdf-card glass lv-' + l.level + '"><div class="pdf-top"><span class="lv-dot lv-' + l.level + '">' + l.level + '</span><div><h4>' + LEVEL_NAMES[l.level] + '</h4><small>' + (l.modules ? l.modules + ' modul' : 'Belum tersedia') + '</small></div></div>' +
          (l.status === 'rejected' ? '<p class="pdf-note bad">' + icon('alert') + 'Pembayaran ditolak' + (l.admin_note ? ': ' + esc(l.admin_note) : '') + '</p>' : '') +
          (l.status === 'pending' ? '<p class="pdf-note">' + icon('clock') + 'Dikirim ' + timeAgo(l.submitted_at) + '</p>' : '') + act + '</div>';
      }).join('') + '</div>';
    $('#page').innerHTML = html;
    $$('[data-buy]').forEach(function (b) { b.addEventListener('click', function () { payModal(b.getAttribute('data-buy'), r); }); });
    $$('[data-dl]').forEach(function (b) {
      b.addEventListener('click', function () {
        setBusy(b, true, 'Membuat PDF...');
        api('downloadPdf', { level: b.getAttribute('data-dl') }).then(function (f) {
          setBusy(b, false);
          if (NATIVE) { // Android app: the native side saves the file to Downloads and opens it
            var err = '';
            try { err = NATIVE.savePdf(f.base64, f.filename) || ''; } catch (x) { err = 'PDF gagal disimpan di perangkat.'; }
            if (err) toast(err, 'error'); else toast('PDF tersimpan di folder Download.', 'success');
            return;
          }
          var bytes = atob(f.base64), arr = new Uint8Array(bytes.length);
          for (var i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
          var url = URL.createObjectURL(new Blob([arr], { type: 'application/pdf' }));
          var a = document.createElement('a'); a.href = url; a.download = f.filename; document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
          toast('PDF berhasil diunduh.', 'success');
        }).catch(function (e) { setBusy(b, false); toast(e.message, 'error'); });
      });
    });
  }).catch(function (e) { $('#page').innerHTML = errorView(e.message, true); });
};

function payModal(level, store) {
  var defaultQris = (CFG.ASSETS && CFG.ASSETS.qris) || 'qris.png';
  var m = modal({
    title: 'Beli PDF level ' + level, size: 'md',
    body: '<div class="pay">' +
      '<div class="pay-qr"><img id="qris-img" src="' + esc(defaultQris) + '" alt="QRIS" draggable="false"><div class="pay-amt"><small>Total bayar</small><b>' + rupiah(store.price) + '</b><small>' + esc(store.merchant_name) + '</small></div></div>' +
      '<div class="pay-form"><ol class="pay-steps"><li>Scan QRIS dengan e-wallet/m-banking.</li><li>Bayar tepat <b>' + rupiah(store.price) + '</b>.</li><li>Unggah bukti pembayaran (JPG/PNG/PDF, maks. 3 MB).</li></ol>' +
      '<p class="small muted">' + esc(store.instructions) + '</p>' +
      '<form id="pay-form" class="form" data-allow-clipboard><label>Nama pengirim (sesuai aplikasi pembayaran)<input name="sender" maxlength="80" required></label>' +
      '<label class="file-drop" id="drop">' + icon('upload') + '<span id="file-label">Pilih file bukti pembayaran</span><input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" required></label>' +
      '<img id="proof-preview" class="proof-preview" alt="">' +
      '<label>Catatan (opsional)<input name="note" maxlength="300"></label></form></div></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="pay-send">' + icon('send') + ' Kirim bukti</button>'
  });
  if (S.pub && S.pub.has_custom_qris) api('getQris').then(function (q) { if (q.custom && q.data_url) $('#qris-img').src = q.data_url; }).catch(function () {});
  var fileData = null;
  $('#pay-form input[type=file]', m).addEventListener('change', function (e) {
    var f = e.target.files[0];
    fileData = null;
    if (!f) return;
    if (f.size > 3 * 1048576) { e.target.value = ''; return toast('Ukuran file maksimal 3 MB.', 'warn'); }
    var rd = new FileReader();
    rd.onload = function () {
      fileData = { mime: f.type, file: String(rd.result).split(',')[1] };
      $('#file-label').textContent = f.name;
      var pv = $('#proof-preview');
      if (/^image\//.test(f.type)) { pv.src = rd.result; pv.style.display = 'block'; } else pv.style.display = 'none';
    };
    rd.readAsDataURL(f);
  });
  $('#pay-send', m).addEventListener('click', function () {
    var f = $('#pay-form'), btn = this;
    if (f.sender.value.trim().length < 2) return toast('Isi nama pengirim.', 'warn');
    if (!fileData) return toast('Unggah bukti pembayaran terlebih dahulu.', 'warn');
    setBusy(btn, true, 'Mengunggah...');
    api('submitPayment', { level: level, sender_name: f.sender.value.trim(), note: f.note.value.trim(), mime: fileData.mime, file: fileData.file })
      .then(function () { closeModal(); toast('Bukti terkirim. Admin akan memverifikasi pembayaran Anda.', 'success'); PAGES.pdf(); })
      .catch(function (e) { setBusy(btn, false); toast(e.message, 'error'); });
  });
}

/* ---------------- PROFILE & SETTINGS ---------------- */
PAGES.profile = function () {
  shell(loadingView('Memuat profil...'), { title: 'Profil & Pengaturan' });
  Promise.all([api('me'), api('getAttempts', { limit: 20 }), api('getDashboard')]).then(function (res) {
    var me = res[0], attempts = res[1], d = res[2];
    S.user = me.user; S.settings = me.settings;
    var u = me.user, theme = store.get('theme') || 'system';
    var html = '<div class="profile-grid">' +
      '<div class="tile glass profile-card"><span class="avatar lg">' + esc(initials(u.name)) + '</span><h2>' + esc(u.name) + '</h2><p class="muted">' + esc(u.email) + '</p>' +
        '<div class="pc-tags"><span class="chip">Placement: ' + (u.placement_level || 'belum') + '</span><span class="chip">Bergabung ' + fmtDate(u.created_at) + '</span></div>' +
        '<div class="pc-stats"><div><b>' + d.overall.completed + '</b><small>modul selesai</small></div><div><b>' + d.stats.attempts + '</b><small>kuis</small></div><div><b>' + d.stats.average + '</b><small>rata-rata</small></div><div><b>' + d.stats.study_minutes + '</b><small>menit</small></div></div>' +
        '<button class="btn ghost block" data-go="placement">' + icon('target') + ' Placement test</button></div>' +
      '<div class="tile glass"><h3>' + icon('user') + ' Profil</h3><form id="pf" class="form" data-allow-clipboard><label>Nama<input name="name" value="' + esc(u.name) + '" maxlength="60"></label>' +
        '<label>Level yang ingin dipelajari<select name="preferred_level"><option value="">Ikuti hasil placement</option>' + LEVELS.map(function (l) { return '<option value="' + l + '" ' + (u.preferred_level === l ? 'selected' : '') + '>' + l + ' · ' + LEVEL_NAMES[l] + '</option>'; }).join('') + '</select></label>' +
        '<small class="muted">Level pilihan menjadi filter awal daftar modul. Modul tetap terbuka sesuai progres Anda.</small>' +
        '<button class="btn primary" type="submit">Simpan profil</button></form></div>' +
      '<div class="tile glass"><h3>' + icon('settings') + ' Tampilan</h3><div class="form"><label>Tema<div class="seg" id="theme-seg">' + [['light', 'Terang'], ['dark', 'Gelap'], ['system', 'Ikuti sistem']].map(function (t) { return '<button class="' + (theme === t[0] ? 'on' : '') + '" data-theme="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div></label>' +
        '<label class="switch"><input type="checkbox" id="show-timer" ' + (S.settings.show_timer !== false ? 'checked' : '') + '><span></span>Tampilkan waktu berjalan saat kuis</label></div></div>' +
      '<div class="tile glass"><h3>' + icon('key') + ' Ganti password</h3><form id="pwf" class="form" data-allow-clipboard><label>Password lama<input type="password" name="old" autocomplete="current-password"></label><label>Password baru<input type="password" name="nw" autocomplete="new-password"></label><label>Ulangi password baru<input type="password" name="nw2" autocomplete="new-password"></label><button class="btn primary" type="submit">Ganti password</button></form></div>' +
      '<div class="tile glass span-full"><h3>' + icon('list') + ' Riwayat kuis</h3>' + (attempts.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Tanggal</th><th>Modul</th><th>Nilai</th><th>Benar</th><th>Durasi</th></tr></thead><tbody>' +
        attempts.map(function (a) { return '<tr><td>' + fmtDate(a.created_at, true) + '</td><td><a href="javascript:void(0)" data-go="lesson/' + a.module_id + '">' + esc(a.module_id + ' · ' + a.title) + '</a></td><td><span class="score-pill ' + scoreClass(a.score) + '">' + a.score + '</span></td><td>' + a.correct + '/' + a.total + '</td><td>' + fmtDuration(a.duration_sec) + '</td></tr>'; }).join('') +
        '</tbody></table></div>' : '<p class="muted">Belum ada kuis yang dikerjakan.</p>') + '</div>' +
      '<div class="tile glass span-full danger-zone"><div><h3>' + icon('logout') + ' Keluar</h3><p class="muted">Keluar dari akun di perangkat ini.</p></div><button class="btn danger" id="lo">Keluar</button></div>' +
      '</div>';
    $('#page').innerHTML = html;
    bindShell();
    $('#pf').addEventListener('submit', function (e) {
      e.preventDefault(); var btn = e.target.querySelector('button');
      setBusy(btn, true);
      api('updateProfile', { name: e.target.name.value.trim(), preferred_level: e.target.preferred_level.value }).then(function (r) {
        S.user = r.user; setBusy(btn, false); toast('Profil disimpan.', 'success');
        ['Grammar', 'Vocabulary'].forEach(function (c) { S.listFilter[c].touched = false; S.listFilter[c].level = 'all'; });
      }).catch(function (er) { setBusy(btn, false); toast(er.message, 'error'); });
    });
    $$('#theme-seg [data-theme]').forEach(function (b) {
      b.addEventListener('click', function () {
        var t = b.getAttribute('data-theme');
        applyTheme(t); updateWatermark();
        $$('#theme-seg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        api('saveSettings', { theme: t }).catch(function () {});
      });
    });
    $('#show-timer').addEventListener('change', function (e) { S.settings.show_timer = e.target.checked; api('saveSettings', { show_timer: e.target.checked }).then(function () { toast('Pengaturan disimpan.', 'success'); }).catch(function (er) { toast(er.message, 'error'); }); });
    $('#pwf').addEventListener('submit', function (e) {
      e.preventDefault(); var f = e.target, btn = f.querySelector('button');
      if (f.nw.value !== f.nw2.value) return toast('Konfirmasi password baru tidak sama.', 'warn');
      setBusy(btn, true);
      api('changePassword', { old_password: f.old.value, new_password: f.nw.value }).then(function () { f.reset(); setBusy(btn, false); toast('Password berhasil diganti.', 'success'); })
        .catch(function (er) { setBusy(btn, false); toast(er.message, 'error'); });
    });
    $('#lo').addEventListener('click', function () { confirmBox('Keluar?', 'Anda akan keluar dari akun ini.', 'Keluar', true).then(function (ok) { if (ok) logout(); }); });
  }).catch(function (e) { $('#page').innerHTML = errorView(e.message, true); });
};

/* ============================================================
 * DIXIGRAM — admin panel (opened by tapping the logo 5×, protected by a server-checked PIN)
 * ============================================================ */
function openAdminLogin() {
  if (S.adminToken) { go('admin'); return; }
  var m = modal({
    title: 'Panel Admin', size: 'sm',
    body: '<form id="adm-login" class="form admin-area"><p class="muted">Masukkan PIN admin untuk melanjutkan.</p><label>PIN admin<input type="password" name="pin" autocomplete="off" required></label></form>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="adm-go">' + icon('shield') + ' Masuk</button>'
  });
  var submit = function () {
    var f = $('#adm-login', m), btn = $('#adm-go', m);
    if (!f.pin.value) return;
    setBusy(btn, true);
    api('adminLogin', { pin: f.pin.value }).then(function (r) {
      S.adminToken = r.token; store.set('admin', r.token, true);
      closeModal(); go('admin');
      if (r.pin_is_default) later(600, function () { toast('PIN admin masih default. Segera ganti di tab Pengaturan.', 'warn'); });
    }).catch(function (e) { setBusy(btn, false); toast(e.message, 'error'); });
  };
  $('#adm-go', m).addEventListener('click', submit);
  $('#adm-login', m).addEventListener('submit', function (e) { e.preventDefault(); submit(); });
  setTimeout(function () { var i = $('#adm-login input', m); if (i) i.focus(); }, 50);
}

function aapi(action, data) { return api(action, data, { admin: true }); }

var ADMIN_TABS = [
  ['overview', 'grid', 'Ringkasan'], ['modules', 'layers', 'Modul & Soal'], ['placement', 'target', 'Soal Placement'],
  ['users', 'user', 'Pengguna'], ['payments', 'wallet', 'Pembayaran'], ['posts', 'chat', 'Diskusi'], ['settings', 'settings', 'Pengaturan']
];

function renderAdmin() {
  Guard.setEnabled(false);
  updateWatermark();
  var tab = S.adminTab || 'overview';
  $('#app').innerHTML =
    '<div class="admin-area admin-shell">' +
      '<header class="admin-top glass"><div class="brand-btn">' + logoImg('logo') + '<span class="brand-name">DIXIGRAM <small>Admin</small></span></div>' +
        headerInfo() + '<div class="topbar-actions"><button class="btn ghost sm" id="adm-exit">' + icon('left') + ' Ke aplikasi</button><button class="btn danger sm" id="adm-logout">' + icon('logout') + '<span class="hide-sm"> Keluar admin</span></button><button class="icon-btn" id="menu-btn">' + icon('dots') + '</button></div></header>' +
      '<nav class="admin-tabs">' + ADMIN_TABS.map(function (t) { return '<button class="' + (t[0] === tab ? 'on' : '') + '" data-tab="' + t[0] + '">' + icon(t[1]) + '<span>' + t[2] + '</span></button>'; }).join('') + '</nav>' +
      '<main class="admin-main" id="adm">' + loadingView() + '</main>' +
    '</div>';
  $$('[data-tab]').forEach(function (b) { b.addEventListener('click', function () { S.adminTab = b.getAttribute('data-tab'); renderAdmin(); }); });
  $('#adm-exit').addEventListener('click', function () { go(S.token ? 'dashboard' : ''); });
  $('#adm-logout').addEventListener('click', function () {
    aapi('adminLogout').catch(function () {});
    S.adminToken = null; store.del('admin', true); go(S.token ? 'dashboard' : ''); toast('Keluar dari panel admin.', 'info');
  });
  var mb = $('#menu-btn'); mb.addEventListener('click', function (e) { e.stopPropagation(); toggleMenu(mb); });
  $$('[data-loc]').forEach(function (b) { b.addEventListener('click', function () { Geo.refresh(); }); });
  HeaderInfo.paint();
  ADMIN[tab]();
}

function admErr(e) { $('#adm').innerHTML = errorView(e.message, false); }
function lines(s) { return String(s || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); }
function pipeRows(s, n) { return lines(s).map(function (l) { var p = l.split('|').map(function (x) { return x.trim(); }); while (p.length < n) p.push(''); return p; }); }

var ADMIN = {};

/* ---------- overview ---------- */
ADMIN.overview = function () {
  aapi('adminStats').then(function (s) {
    var tiles = [['user', s.users, 'Pengguna'], ['fire', s.active_week, 'Aktif 7 hari'], ['check', s.attempts, 'Total kuis'], ['chart', s.attempts_week, 'Kuis 7 hari'],
      ['award', s.average_score, 'Rata-rata nilai'], ['wallet', s.pending_payments, 'Pembayaran pending'], ['download', rupiah(s.approved_revenue), 'Pendapatan PDF'], ['chat', s.posts, 'Pesan diskusi'],
      ['layers', s.modules, 'Modul aktif'], ['list', s.questions, 'Soal kuis'], ['target', s.placement_questions, 'Soal placement']];
    var maxLv = Math.max.apply(null, LEVELS.map(function (l) { return s.placement_levels[l] || 0; }).concat([1]));
    $('#adm').innerHTML =
      (s.pin_is_default ? '<div class="announce warn">' + icon('alert') + '<span>PIN admin masih default. Ganti di tab <b>Pengaturan</b>.</span></div>' : '') +
      '<div class="adm-stats">' + tiles.map(function (t) { return '<div class="tile stat glass"><span>' + icon(t[0]) + '</span><b>' + t[1] + '</b><small>' + t[2] + '</small></div>'; }).join('') + '</div>' +
      '<div class="adm-two"><div class="tile glass"><h3>Sebaran level placement</h3>' + LEVELS.map(function (l) {
        var n = s.placement_levels[l] || 0;
        return '<div class="hbar"><span class="lv-dot lv-' + l + '">' + l + '</span>' + bar(n / maxLv * 100, 'brand') + '<b>' + n + '</b></div>';
      }).join('') + '</div>' +
      '<div class="tile glass"><h3>Modul tersulit (rata-rata terendah)</h3>' + (s.hardest_modules.length ? '<table class="table"><thead><tr><th>Modul</th><th>Kuis</th><th>Rata-rata</th></tr></thead><tbody>' +
        s.hardest_modules.map(function (m) { return '<tr><td>' + esc(m.id + ' · ' + m.title) + '</td><td>' + m.attempts + '</td><td><span class="score-pill ' + scoreClass(m.average) + '">' + m.average + '</span></td></tr>'; }).join('') + '</tbody></table>' : '<p class="muted">Belum cukup data (minimal 3 percobaan per modul).</p>') + '</div></div>';
  }).catch(admErr);
};

/* ---------- modules & questions ---------- */
ADMIN.modules = function () {
  var f = S.admModF = S.admModF || { cat: 'all', level: 'all', q: '' };
  aapi('adminListModules').then(function (list) {
    var draw = function () {
      var q = f.q.toLowerCase();
      var rows = list.filter(function (m) { return (f.cat === 'all' || m.category === f.cat) && (f.level === 'all' || m.level === f.level) && (!q || (m.id + ' ' + m.title).toLowerCase().indexOf(q) >= 0); });
      $('#adm').innerHTML =
        '<div class="adm-bar"><div class="search">' + icon('search') + '<input id="amq" placeholder="Cari modul..." value="' + esc(f.q) + '"></div>' +
          '<select id="amc"><option value="all">Semua kategori</option><option>Grammar</option><option>Vocabulary</option></select>' +
          '<select id="aml"><option value="all">Semua level</option>' + LEVELS.map(function (l) { return '<option>' + l + '</option>'; }).join('') + '</select>' +
          '<button class="btn primary" id="am-new">' + icon('plus') + ' Modul baru</button><button class="btn ghost" id="am-cache">' + icon('refresh') + ' Bersihkan cache</button></div>' +
        '<p class="muted small">' + rows.length + ' dari ' + list.length + ' modul</p>' +
        '<div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Judul</th><th>Level</th><th>Soal</th><th>Status</th><th></th></tr></thead><tbody>' +
        rows.map(function (m) {
          return '<tr><td><span class="chip ' + catKey(m.category) + '">' + m.id + '</span></td><td><b>' + esc(m.title) + '</b><br><small class="muted">' + esc(m.title_id) + '</small></td><td>' + m.level + '</td>' +
            '<td>' + (m.questions < 10 ? '<span class="warn-text">' + m.questions + '</span>' : m.questions) + '</td><td>' + (m.status === 'draft' ? '<span class="chip">Draft</span>' : '<span class="chip ok">Terbit</span>') + '</td>' +
            '<td class="actions"><button class="btn ghost xs" data-edit="' + m.id + '">' + icon('edit') + ' Edit</button><button class="btn ghost xs" data-qs="' + m.id + '">' + icon('list') + ' Soal</button><button class="icon-btn xs" data-delm="' + m.id + '">' + icon('trash') + '</button></td></tr>';
        }).join('') + '</tbody></table></div>';
      $('#amc').value = f.cat; $('#aml').value = f.level;
      $('#amc').addEventListener('change', function (e) { f.cat = e.target.value; draw(); });
      $('#aml').addEventListener('change', function (e) { f.level = e.target.value; draw(); });
      var t; $('#amq').addEventListener('input', function (e) { clearTimeout(t); t = setTimeout(function () { f.q = e.target.value; draw(); var i = $('#amq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); });
      $('#am-new').addEventListener('click', function () { moduleEditor(null); });
      $('#am-cache').addEventListener('click', function () { aapi('adminClearCache').then(function () { toast('Cache konten dibersihkan.', 'success'); }).catch(function (e) { toast(e.message, 'error'); }); });
      $$('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { moduleEditor(b.getAttribute('data-edit')); }); });
      $$('[data-qs]').forEach(function (b) { b.addEventListener('click', function () { questionManager(b.getAttribute('data-qs')); }); });
      $$('[data-delm]').forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-delm');
          confirmBox('Hapus modul ' + id + '?', 'Modul dan <b>semua soalnya</b> akan dihapus permanen. Progres pengguna untuk modul ini tidak lagi dihitung.', 'Hapus permanen', true).then(function (ok) {
            if (!ok) return;
            aapi('adminDeleteModule', { id: id }).then(function () { toast('Modul dihapus.', 'success'); ADMIN.modules(); }).catch(function (e) { toast(e.message, 'error'); });
          });
        });
      });
    };
    draw();
  }).catch(admErr);
};

function moduleEditor(id) {
  var load = id ? aapi('adminGetModule', { id: id }) : Promise.resolve({ category: 'Grammar', level: 'A1', order: 1, title: '', title_id: '', difficulty: '', minutes: 30, time_limit_min: 0, objectives: [], explanation: '', formulas: [], vocab: [], examples: [], notes: {}, status: 'draft' });
  var m = modal({ title: id ? 'Edit modul ' + id : 'Modul baru', size: 'xl', body: loadingView(), dismissable: false });
  load.then(function (x) {
    var n = x.notes || {};
    $('.modal-body', m).innerHTML =
      '<form id="me" class="form grid-form">' +
        '<div class="row3"><label>Kategori<select name="category" ' + (id ? 'disabled' : '') + '><option>Grammar</option><option>Vocabulary</option></select></label>' +
        '<label>Level<select name="level" ' + (id ? 'disabled' : '') + '>' + LEVELS.map(function (l) { return '<option>' + l + '</option>'; }).join('') + '</select></label>' +
        '<label>Urutan (1–99)<input name="order" type="number" min="1" max="99" value="' + x.order + '" ' + (id ? 'disabled' : '') + '></label></div>' +
        '<label>Judul (English)<input name="title" value="' + esc(x.title) + '" required></label>' +
        '<label>Judul Indonesia<input name="title_id" value="' + esc(x.title_id) + '"></label>' +
        '<div class="row3"><label>Tingkat kesulitan<input name="difficulty" value="' + esc(x.difficulty) + '" placeholder="A1 · Easy"></label>' +
        '<label>Estimasi belajar (menit)<input name="minutes" type="number" min="1" value="' + x.minutes + '"></label>' +
        '<label>Batas waktu kuis (menit, 0 = default)<input name="time_limit_min" type="number" min="0" value="' + (x.time_limit_min || 0) + '"></label></div>' +
        '<label>Status<select name="status"><option value="published">Terbit</option><option value="draft">Draft (tersembunyi)</option></select></label>' +
        '<label>Tujuan pembelajaran <small>(satu per baris)</small><textarea name="objectives" rows="4">' + esc((x.objectives || []).join('\n')) + '</textarea></label>' +
        '<label>Penjelasan <small>(Markdown: ### judul, **tebal**, *miring*, - daftar, | tabel |, &gt; catatan Indonesia)</small><textarea name="explanation" rows="14" class="mono">' + esc(x.explanation) + '</textarea></label>' +
        '<button type="button" class="btn ghost sm" id="me-prev">' + icon('eye') + ' Pratinjau penjelasan</button><div class="md md-preview" id="me-pv" hidden></div>' +
        '<label>Pola kalimat / rumus <small>(satu per baris)</small><textarea name="formulas" rows="3" class="mono">' + esc((x.formulas || []).join('\n')) + '</textarea></label>' +
        '<label>Daftar kata <small>(per baris: kata | jenis kata | IPA | arti | contoh | kolokasi/sinonim)</small><textarea name="vocab" rows="6" class="mono">' + esc((x.vocab || []).map(function (v) { return [v.word, v.pos, v.ipa, v.meaning, v.example, v.extra].join(' | '); }).join('\n')) + '</textarea></label>' +
        '<label>Contoh kalimat <small>(per baris: English | Indonesia | catatan) — minimal 5</small><textarea name="examples" rows="6" class="mono">' + esc((x.examples || []).map(function (e) { return [e.en, e.id, e.note].join(' | '); }).join('\n')) + '</textarea></label>' +
        '<div class="row2"><label>Kesalahan umum <small>(per baris)</small><textarea name="mistakes" rows="4">' + esc((n.mistakes || []).join('\n')) + '</textarea></label>' +
        '<label>Pengecualian <small>(per baris)</small><textarea name="exceptions" rows="4">' + esc((n.exceptions || []).join('\n')) + '</textarea></label></div>' +
        '<div class="row2"><label>Tips <small>(per baris)</small><textarea name="tips" rows="3">' + esc((n.tips || []).join('\n')) + '</textarea></label>' +
        '<label>Bandingkan <small>(per baris)</small><textarea name="compare" rows="3">' + esc((n.compare || []).join('\n')) + '</textarea></label></div>' +
      '</form>';
    var f = $('#me', m);
    f.category.value = x.category; f.level.value = x.level; f.status.value = x.status || 'published';
    $('#me-prev', m).addEventListener('click', function () { var pv = $('#me-pv', m); pv.hidden = !pv.hidden; pv.innerHTML = dxMarkdown(f.explanation.value); });
    var foot = document.createElement('div');
    foot.className = 'modal-foot';
    foot.innerHTML = '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="me-save">' + icon('check') + ' Simpan</button>';
    $('.modal', m).appendChild(foot);
    $('#me-save', m).addEventListener('click', function () {
      var btn = this;
      var mod = {
        id: id || '', category: f.category.value, level: f.level.value, order: Number(f.order.value), title: f.title.value.trim(), title_id: f.title_id.value.trim(),
        difficulty: f.difficulty.value.trim(), minutes: Number(f.minutes.value || 30), time_limit_min: Number(f.time_limit_min.value || 0), status: f.status.value,
        objectives: lines(f.objectives.value), explanation: f.explanation.value, formulas: lines(f.formulas.value),
        vocab: pipeRows(f.vocab.value, 6).map(function (p) { return { word: p[0], pos: p[1], ipa: p[2], meaning: p[3], example: p[4], extra: p.slice(5).join(' | ') }; }),
        examples: pipeRows(f.examples.value, 3).map(function (p) { return { en: p[0], id: p[1], note: p.slice(2).join(' | ') }; }),
        notes: { mistakes: lines(f.mistakes.value), exceptions: lines(f.exceptions.value), tips: lines(f.tips.value), compare: lines(f.compare.value) }
      };
      if (!mod.title) return toast('Judul wajib diisi.', 'warn');
      if (mod.examples.length < 5) toast('Saran: tambahkan minimal 5 contoh kalimat.', 'warn');
      setBusy(btn, true);
      aapi('adminSaveModule', { module: mod, is_new: !id }).then(function (r) { closeModal(); toast('Modul ' + r.id + ' disimpan.', 'success'); S.modules = null; ADMIN.modules(); })
        .catch(function (e) { setBusy(btn, false); toast(e.message, 'error'); });
    });
  }).catch(function (e) { $('.modal-body', m).innerHTML = errorView(e.message); });
}

var QTYPES = [['mc', 'Pilihan ganda'], ['context', 'Kosakata dalam konteks'], ['completion', 'Lengkapi kalimat (pilihan)'], ['error', 'Temukan kesalahan (opsi = bagian kalimat, urut)'], ['reading', 'Bacaan + pilihan ganda'], ['fill', 'Isi titik-titik (ketik)'], ['transform', 'Ubah kalimat (ketik)'], ['match', 'Menjodohkan']];

function questionManager(moduleId) {
  var m = modal({ title: 'Soal kuis ' + moduleId, size: 'xl', body: loadingView() });
  var reload = function () {
    aapi('adminListQuestions', { module_id: moduleId }).then(function (qs) {
      $('.modal-body', m).innerHTML = '<div class="adm-bar"><b>' + qs.length + ' soal</b>' + (qs.length < 10 ? '<span class="warn-text">Minimal 10 soal disarankan</span>' : '') + '<button class="btn primary sm" id="q-new">' + icon('plus') + ' Soal baru</button></div>' +
        '<div class="q-admin-list">' + qs.map(function (q) {
          var ans = q.type === 'match' ? q.answer.map(function (p) { return p[0] + ' → ' + p[1]; }).join('; ') : q.answer.join(' / ');
          return '<div class="q-admin ' + (q.status === 'hidden' ? 'hidden-q' : '') + '"><div><span class="chip">' + q.order + '</span> <span class="chip">' + (TYPE_LABEL[q.type] || q.type) + '</span>' + (q.status === 'hidden' ? ' <span class="chip">Disembunyikan</span>' : '') +
            '<p><b>' + esc(q.prompt) + '</b></p>' + (q.options.length ? '<small class="muted">Opsi: ' + esc(q.options.join(' · ')) + '</small><br>' : '') + '<small class="good">Kunci: ' + esc(ans) + '</small></div>' +
            '<div class="actions"><button class="btn ghost xs" data-qe="' + q.id + '">' + icon('edit') + '</button><button class="icon-btn xs" data-qd="' + q.id + '">' + icon('trash') + '</button></div></div>';
        }).join('') + '</div>';
      $('#q-new', m).addEventListener('click', function () { questionForm(moduleId, null, qs.length + 1, reload); });
      $$('[data-qe]', m).forEach(function (b) { b.addEventListener('click', function () { questionForm(moduleId, qs.filter(function (q) { return q.id === b.getAttribute('data-qe'); })[0], 0, reload); }); });
      $$('[data-qd]', m).forEach(function (b) {
        b.addEventListener('click', function () {
          if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.classList.add('armed'); toast('Klik ikon hapus sekali lagi untuk konfirmasi.', 'warn'); return; }
          aapi('adminDeleteQuestion', { id: b.getAttribute('data-qd') }).then(function () { toast('Soal dihapus.', 'success'); reload(); }).catch(function (e) { toast(e.message, 'error'); });
        });
      });
    }).catch(function (e) { $('.modal-body', m).innerHTML = errorView(e.message); });
  };
  reload();
}

function questionForm(moduleId, q, nextOrder, done) {
  var host = $('#modal .modal-body');
  var isNew = !q;
  q = q || { type: 'mc', prompt: '', passage: '', options: [], answer: [], explanation: '', misconception: '', order: nextOrder, status: 'active' };
  var ansText = q.type === 'match' ? q.answer.map(function (p) { return p[0] + ' = ' + p[1]; }).join('\n') : (q.answer || []).join('\n');
  host.innerHTML = '<form id="qf" class="form">' +
    '<button type="button" class="btn ghost sm" id="qf-back">' + icon('left') + ' Kembali ke daftar soal</button>' +
    '<div class="row3"><label>Jenis soal<select name="type">' + QTYPES.map(function (t) { return '<option value="' + t[0] + '">' + t[1] + '</option>'; }).join('') + '</select></label>' +
    '<label>Urutan<input type="number" name="order" min="1" value="' + q.order + '"></label>' +
    '<label>Status<select name="status"><option value="active">Aktif</option><option value="hidden">Disembunyikan</option></select></label></div>' +
    '<label class="f-passage">Teks bacaan<textarea name="passage" rows="4">' + esc(q.passage) + '</textarea></label>' +
    '<label>Soal / instruksi <small>(gunakan ___ untuk titik-titik)</small><textarea name="prompt" rows="2" required>' + esc(q.prompt) + '</textarea></label>' +
    '<label class="f-options">Opsi jawaban <small>(satu per baris, disarankan 4)</small><textarea name="options" rows="4">' + esc((q.options || []).join('\n')) + '</textarea></label>' +
    '<label class="f-key">Kunci jawaban<select name="key"></select></label>' +
    '<label class="f-answers">Jawaban yang diterima <small>(satu per baris; huruf besar/kecil, tanda baca, dan singkatan seperti isn\'t/is not dianggap sama)</small><textarea name="answers" rows="3">' + (q.type === 'match' ? '' : esc(ansText)) + '</textarea></label>' +
    '<label class="f-pairs">Pasangan <small>(per baris: kiri = kanan; setiap sisi harus unik)</small><textarea name="pairs" rows="5">' + (q.type === 'match' ? esc(ansText) : '') + '</textarea></label>' +
    '<label>Pembahasan (mengapa jawaban benar)<textarea name="explanation" rows="2">' + esc(q.explanation) + '</textarea></label>' +
    '<label>Miskonsepsi umum <small>(opsional)</small><textarea name="misconception" rows="2">' + esc(q.misconception) + '</textarea></label>' +
    '<button type="button" class="btn primary" id="qf-save">' + icon('check') + ' Simpan soal</button></form>';
  var f = $('#qf');
  f.type.value = q.type; f.status.value = q.status || 'active';
  var sync = function () {
    var t = f.type.value, mcT = ['mc', 'context', 'completion', 'error', 'reading'].indexOf(t) >= 0;
    $('.f-passage', f).style.display = t === 'reading' ? '' : 'none';
    $('.f-options', f).style.display = mcT ? '' : 'none';
    $('.f-key', f).style.display = mcT ? '' : 'none';
    $('.f-answers', f).style.display = (t === 'fill' || t === 'transform') ? '' : 'none';
    $('.f-pairs', f).style.display = t === 'match' ? '' : 'none';
    var opts = lines(f.options.value), cur = f.key.value || (q.answer && q.answer[0]);
    f.key.innerHTML = opts.map(function (o) { return '<option ' + (o === cur ? 'selected' : '') + '>' + esc(o) + '</option>'; }).join('');
  };
  f.type.addEventListener('change', sync);
  f.options.addEventListener('input', sync);
  sync();
  $('#qf-back').addEventListener('click', done);
  $('#qf-save').addEventListener('click', function () {
    var btn = this, t = f.type.value, answer;
    if (t === 'match') answer = lines(f.pairs.value).map(function (l) { var i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; });
    else if (t === 'fill' || t === 'transform') answer = lines(f.answers.value);
    else answer = [f.key.value];
    var data = { id: isNew ? '' : q.id, module_id: moduleId, type: t, order: Number(f.order.value), status: f.status.value, prompt: f.prompt.value.trim(), passage: f.passage.value.trim(),
      options: lines(f.options.value), answer: answer, explanation: f.explanation.value.trim(), misconception: f.misconception.value.trim() };
    setBusy(btn, true);
    aapi('adminSaveQuestion', { question: data }).then(function () { toast('Soal disimpan.', 'success'); done(); }).catch(function (e) { setBusy(btn, false); toast(e.message, 'error'); });
  });
}

/* ---------- placement bank ---------- */
ADMIN.placement = function () {
  var lv = S.admPlLv = S.admPlLv || 'A1';
  aapi('adminListPlacement').then(function (list) {
    var rows = list.filter(function (q) { return q.level === lv; });
    $('#adm').innerHTML = '<div class="adm-bar"><div class="fchips">' + LEVELS.map(function (l) { return '<button class="fchip ' + (l === lv ? 'on' : '') + '" data-pl="' + l + '">' + l + ' (' + list.filter(function (q) { return q.level === l; }).length + ')</button>'; }).join('') + '</div>' +
      '<button class="btn primary" id="pl-new">' + icon('plus') + ' Soal baru</button></div>' +
      '<p class="muted small">Setiap tes mengambil soal acak per level (separuh grammar, separuh vocabulary). Siapkan minimal ' + 8 + ' soal aktif per level.</p>' +
      '<div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Skill</th><th>Soal</th><th>Kunci</th><th></th></tr></thead><tbody>' +
      rows.map(function (q) { return '<tr class="' + (q.status === 'hidden' ? 'muted' : '') + '"><td>' + q.id + '</td><td>' + (q.skill === 'G' ? 'Grammar' : 'Vocabulary') + '</td><td>' + esc(q.prompt) + '<br><small class="muted">' + esc(q.options.join(' · ')) + '</small></td><td class="good">' + esc(q.answer) + '</td>' +
        '<td class="actions"><button class="btn ghost xs" data-ple="' + q.id + '">' + icon('edit') + '</button><button class="icon-btn xs" data-pld="' + q.id + '">' + icon('trash') + '</button></td></tr>'; }).join('') +
      '</tbody></table></div>';
    $$('[data-pl]').forEach(function (b) { b.addEventListener('click', function () { S.admPlLv = b.getAttribute('data-pl'); ADMIN.placement(); }); });
    $('#pl-new').addEventListener('click', function () { placementForm({ level: lv, skill: 'G', prompt: '', options: [], answer: '', status: 'active' }); });
    $$('[data-ple]').forEach(function (b) { b.addEventListener('click', function () { placementForm(list.filter(function (q) { return q.id === b.getAttribute('data-ple'); })[0]); }); });
    $$('[data-pld]').forEach(function (b) {
      b.addEventListener('click', function () {
        confirmBox('Hapus soal placement?', 'Soal ' + b.getAttribute('data-pld') + ' akan dihapus.', 'Hapus', true).then(function (ok) {
          if (ok) aapi('adminDeletePlacement', { id: b.getAttribute('data-pld') }).then(function () { toast('Soal dihapus.', 'success'); ADMIN.placement(); }).catch(function (e) { toast(e.message, 'error'); });
        });
      });
    });
  }).catch(admErr);
};

function placementForm(q) {
  var m = modal({
    title: q.id ? 'Edit ' + q.id : 'Soal placement baru', size: 'md',
    body: '<form id="pf2" class="form"><div class="row3"><label>Level<select name="level">' + LEVELS.map(function (l) { return '<option>' + l + '</option>'; }).join('') + '</select></label>' +
      '<label>Skill<select name="skill"><option value="G">Grammar</option><option value="V">Vocabulary</option></select></label>' +
      '<label>Status<select name="status"><option value="active">Aktif</option><option value="hidden">Disembunyikan</option></select></label></div>' +
      '<label>Soal<textarea name="prompt" rows="2">' + esc(q.prompt) + '</textarea></label>' +
      '<label>Opsi (satu per baris)<textarea name="options" rows="4">' + esc(q.options.join('\n')) + '</textarea></label>' +
      '<label>Kunci jawaban<select name="answer"></select></label></form>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="pf2-save">Simpan</button>'
  });
  var f = $('#pf2', m);
  f.level.value = q.level; f.skill.value = q.skill; f.status.value = q.status || 'active';
  var sync = function () { var cur = f.answer.value || q.answer; f.answer.innerHTML = lines(f.options.value).map(function (o) { return '<option ' + (o === cur ? 'selected' : '') + '>' + esc(o) + '</option>'; }).join(''); };
  f.options.addEventListener('input', sync); sync();
  $('#pf2-save', m).addEventListener('click', function () {
    var btn = this;
    setBusy(btn, true);
    aapi('adminSavePlacement', { question: { id: q.id || '', level: f.level.value, skill: f.skill.value, status: f.status.value, prompt: f.prompt.value.trim(), options: lines(f.options.value), answer: f.answer.value } })
      .then(function () { closeModal(); toast('Soal placement disimpan.', 'success'); ADMIN.placement(); }).catch(function (e) { setBusy(btn, false); toast(e.message, 'error'); });
  });
}

/* ---------- users ---------- */
ADMIN.users = function () {
  var q = S.admUserQ || '';
  aapi('adminListUsers', { q: q }).then(function (list) {
    $('#adm').innerHTML = '<div class="adm-bar"><div class="search">' + icon('search') + '<input id="auq" placeholder="Cari nama/email..." value="' + esc(q) + '"></div><b>' + list.length + ' pengguna</b></div>' +
      '<div class="table-wrap"><table class="table"><thead><tr><th>Pengguna</th><th>Placement</th><th>Kuis</th><th>Rata-rata</th><th>Selesai</th><th>Login terakhir</th><th>Status</th><th></th></tr></thead><tbody>' +
      list.map(function (u) {
        return '<tr><td><b>' + esc(u.name) + '</b><br><small class="muted">' + esc(u.email) + '</small></td><td>' + (u.placement_level || '-') + '</td><td>' + u.attempts + '</td><td>' + u.average + '</td><td>' + u.completed + '</td><td>' + fmtDate(u.last_login, true) + '</td>' +
          '<td>' + (u.status === 'disabled' ? '<span class="chip bad">Nonaktif</span>' : '<span class="chip ok">Aktif</span>') + '</td>' +
          '<td class="actions"><button class="btn ghost xs" data-ud="' + u.user_id + '">' + icon('eye') + ' Detail</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    var t; $('#auq').addEventListener('input', function (e) { clearTimeout(t); t = setTimeout(function () { S.admUserQ = e.target.value; ADMIN.users(); }, 450); });
    $$('[data-ud]').forEach(function (b) { b.addEventListener('click', function () { userDetail(b.getAttribute('data-ud')); }); });
  }).catch(admErr);
};

function userDetail(uid) {
  var m = modal({ title: 'Detail pengguna', size: 'lg', body: loadingView() });
  aapi('adminUserDetail', { user_id: uid }).then(function (d) {
    var u = d.user;
    $('.modal-body', m).innerHTML =
      '<div class="ud-head"><span class="avatar lg">' + esc(initials(u.name)) + '</span><div><h3>' + esc(u.name) + '</h3><p class="muted">' + esc(u.email) + ' · bergabung ' + fmtDate(u.created_at) + '</p></div></div>' +
      '<div class="form row3"><label>Level placement<select id="ud-pl"><option value="">(belum / reset)</option>' + LEVELS.map(function (l) { return '<option ' + (u.placement_level === l ? 'selected' : '') + '>' + l + '</option>'; }).join('') + '</select></label>' +
      '<label>Status<select id="ud-st"><option value="active">Aktif</option><option value="disabled">Nonaktif</option></select></label><label>&nbsp;<button class="btn primary" id="ud-save">Simpan perubahan</button></label></div>' +
      '<div class="ud-sess ' + (d.sessions && d.sessions.running ? 'on' : '') + '">' + icon('shield') + '<span>' + (d.sessions && d.sessions.running ? '<b>Sedang aktif</b> di satu perangkat. Login dari perangkat lain akan ditolak.' : (d.sessions && d.sessions.count ? 'Masih masuk di ' + d.sessions.count + ' perangkat, tetapi tidak sedang dipakai.' : 'Tidak ada sesi login.')) + '</span>' +
        (d.sessions && d.sessions.count ? '<button class="btn ghost xs" id="ud-end">' + icon('logout') + ' Akhiri sesi</button>' : '') + '</div>' +
      '<div class="adm-bar"><button class="btn ghost sm" id="ud-reset">' + icon('key') + ' Reset password</button><button class="btn danger sm" id="ud-del">' + icon('trash') + ' Hapus akun</button></div>' +
      '<h4>Progres modul (' + d.progress.length + ')</h4>' + (d.progress.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Modul</th><th>Status</th><th>Terbaik</th><th>Percobaan</th></tr></thead><tbody>' +
        d.progress.map(function (p) { return '<tr><td>' + esc(p.module_id + ' · ' + p.title) + '</td><td>' + statusLabel(p.status) + '</td><td>' + p.best_score + '</td><td>' + p.attempts + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted">Belum ada.</p>') +
      '<h4>Kuis terakhir</h4>' + (d.attempts.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Tanggal</th><th>Modul</th><th>Nilai</th><th>Durasi</th><th>Pindah layar</th></tr></thead><tbody>' +
        d.attempts.map(function (a) { return '<tr><td>' + fmtDate(a.created_at, true) + '</td><td>' + esc(a.module_id) + '</td><td>' + a.score + '</td><td>' + fmtDuration(a.duration_sec) + '</td><td>' + (a.tab_switches ? '<span class="warn-text">' + a.tab_switches + '</span>' : 0) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted">Belum ada.</p>') +
      '<h4>Riwayat placement</h4>' + (d.placements.length ? d.placements.map(function (p) { return '<p>' + fmtDate(p.created_at, true) + ' → <b>' + p.placed_level + '</b> <small class="muted">' + LEVELS.filter(function (l) { return p.level_scores[l]; }).map(function (l) { return l + ' ' + p.level_scores[l].correct + '/' + p.level_scores[l].total; }).join(', ') + '</small></p>'; }).join('') : '<p class="muted">Belum ada.</p>');
    $('#ud-st', m).value = u.status || 'active';
    $('#ud-save', m).addEventListener('click', function () {
      aapi('adminUpdateUser', { user_id: uid, status: $('#ud-st', m).value, placement_level: $('#ud-pl', m).value }).then(function () { toast('Pengguna diperbarui.', 'success'); closeModal(); ADMIN.users(); }).catch(function (e) { toast(e.message, 'error'); });
    });
    if ($('#ud-end', m)) $('#ud-end', m).addEventListener('click', function () {
      aapi('adminEndSessions', { user_id: uid }).then(function () { toast('Semua sesi pengguna diakhiri. Pengguna bisa langsung login dari perangkat mana pun.', 'success'); closeModal(); userDetail(uid); }).catch(function (e) { toast(e.message, 'error'); });
    });
    $('#ud-reset', m).addEventListener('click', function () {
      aapi('adminResetPassword', { user_id: uid }).then(function (r) {
        modal({ title: 'Password sementara', size: 'sm', body: '<div class="admin-area"><p>Berikan password ini kepada pengguna dan minta mereka segera menggantinya di halaman Profil:</p><p class="temp-pw">' + esc(r.temp_password) + '</p></div>' });
      }).catch(function (e) { toast(e.message, 'error'); });
    });
    $('#ud-del', m).addEventListener('click', function () {
      confirmBox('Hapus akun ' + esc(u.email) + '?', 'Akun, progres, dan pengaturan pengguna akan dihapus permanen.', 'Hapus permanen', true).then(function (ok) {
        if (ok) aapi('adminDeleteUser', { user_id: uid }).then(function () { toast('Akun dihapus.', 'success'); ADMIN.users(); }).catch(function (e) { toast(e.message, 'error'); });
      });
    });
  }).catch(function (e) { $('.modal-body', m).innerHTML = errorView(e.message); });
}

/* ---------- payments ---------- */
ADMIN.payments = function () {
  var st = S.admPayStatus || 'pending';
  aapi('adminListPayments', { status: st }).then(function (list) {
    $('#adm').innerHTML = '<div class="adm-bar"><div class="seg">' + [['pending', 'Menunggu'], ['approved', 'Disetujui'], ['rejected', 'Ditolak'], ['all', 'Semua']].map(function (s) { return '<button class="' + (s[0] === st ? 'on' : '') + '" data-ps="' + s[0] + '">' + s[1] + '</button>'; }).join('') + '</div></div>' +
      (list.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Tanggal</th><th>Pengguna</th><th>Level</th><th>Jumlah</th><th>Pengirim</th><th>Status</th><th></th></tr></thead><tbody>' +
      list.map(function (p) {
        return '<tr><td>' + fmtDate(p.created_at, true) + '</td><td><b>' + esc(p.name) + '</b><br><small class="muted">' + esc(p.email) + '</small></td><td>' + p.level + '</td><td>' + rupiah(p.amount) + '</td><td>' + esc(p.sender_name) + (p.note ? '<br><small class="muted">' + esc(p.note) + '</small>' : '') + '</td>' +
          '<td><span class="chip ' + (p.status === 'approved' ? 'ok' : p.status === 'rejected' ? 'bad' : '') + '">' + ({ pending: 'Menunggu', approved: 'Disetujui', rejected: 'Ditolak' }[p.status] || p.status) + '</span>' + (p.admin_note ? '<br><small class="muted">' + esc(p.admin_note) + '</small>' : '') + '</td>' +
          '<td class="actions"><button class="btn ghost xs" data-pv="' + p.payment_id + '">' + icon('eye') + ' Bukti</button>' + (p.status === 'pending' ? '<button class="btn primary xs" data-pa="' + p.payment_id + '">' + icon('check') + ' Setujui</button><button class="btn danger xs" data-pr="' + p.payment_id + '">' + icon('x') + ' Tolak</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="empty-state">' + icon('wallet', 'big') + '<h3>Tidak ada data</h3></div>');
    $$('[data-ps]').forEach(function (b) { b.addEventListener('click', function () { S.admPayStatus = b.getAttribute('data-ps'); ADMIN.payments(); }); });
    $$('[data-pv]').forEach(function (b) {
      b.addEventListener('click', function () {
        var m = modal({ title: 'Bukti pembayaran', size: 'md', body: loadingView() });
        aapi('adminGetProof', { id: b.getAttribute('data-pv') }).then(function (r) {
          $('.modal-body', m).innerHTML = /^image\//.test(r.mime) ? '<img class="proof-full" src="' + r.data_url + '" alt="Bukti">' : '<iframe class="proof-full" src="' + r.data_url + '"></iframe>';
        }).catch(function (e) { $('.modal-body', m).innerHTML = errorView(e.message); });
      });
    });
    var review = function (id, decision) {
      var m = modal({
        title: decision === 'approved' ? 'Setujui pembayaran' : 'Tolak pembayaran', size: 'sm',
        body: '<form class="form admin-area"><label>Catatan untuk pengguna (opsional)<input id="rv-note" maxlength="300" placeholder="' + (decision === 'approved' ? 'Terima kasih!' : 'Contoh: nominal tidak sesuai') + '"></label></form>',
        foot: '<button class="btn ghost" data-close>Batal</button><button class="btn ' + (decision === 'approved' ? 'primary' : 'danger') + '" id="rv-ok">' + (decision === 'approved' ? 'Setujui' : 'Tolak') + '</button>'
      });
      $('#rv-ok', m).addEventListener('click', function () {
        aapi('adminReviewPayment', { id: id, decision: decision, note: $('#rv-note', m).value }).then(function () { closeModal(); toast('Pembayaran diperbarui.', 'success'); ADMIN.payments(); }).catch(function (e) { toast(e.message, 'error'); });
      });
    };
    $$('[data-pa]').forEach(function (b) { b.addEventListener('click', function () { review(b.getAttribute('data-pa'), 'approved'); }); });
    $$('[data-pr]').forEach(function (b) { b.addEventListener('click', function () { review(b.getAttribute('data-pr'), 'rejected'); }); });
  }).catch(admErr);
};

/* ---------- discussion moderation ---------- */
ADMIN.posts = function () {
  var st = S.admPostStatus || 'all';
  aapi('adminListPosts', { status: st }).then(function (list) {
    $('#adm').innerHTML = '<div class="adm-bar"><div class="seg">' + [['all', 'Semua'], ['visible', 'Tampil'], ['hidden', 'Disembunyikan'], ['deleted', 'Dihapus']].map(function (s) { return '<button class="' + (s[0] === st ? 'on' : '') + '" data-pst="' + s[0] + '">' + s[1] + '</button>'; }).join('') + '</div></div>' +
      (list.length ? '<div class="q-admin-list">' + list.map(function (p) {
        return '<div class="q-admin"><div><small class="muted">' + fmtDate(p.created_at, true) + ' · ' + esc(p.user_name) + ' · ' + esc(topicLabel(p.topic)) + (p.parent_id ? ' · balasan' : '') + '</small>' +
          (p.title ? '<p><b>' + esc(p.title) + '</b></p>' : '') + '<p>' + esc(p.body) + '</p><span class="chip">' + p.status + '</span></div>' +
          '<div class="actions">' + (p.status !== 'visible' ? '<button class="btn ghost xs" data-mod-post="' + p.post_id + '" data-to="visible">Tampilkan</button>' : '<button class="btn ghost xs" data-mod-post="' + p.post_id + '" data-to="hidden">Sembunyikan</button>') +
          (p.status !== 'deleted' ? '<button class="btn danger xs" data-mod-post="' + p.post_id + '" data-to="deleted">Hapus</button>' : '') + '</div></div>';
      }).join('') + '</div>' : '<div class="empty-state">' + icon('chat', 'big') + '<h3>Tidak ada pesan</h3></div>');
    $$('[data-pst]').forEach(function (b) { b.addEventListener('click', function () { S.admPostStatus = b.getAttribute('data-pst'); ADMIN.posts(); }); });
    $$('[data-mod-post]').forEach(function (b) {
      b.addEventListener('click', function () {
        aapi('adminModeratePost', { id: b.getAttribute('data-mod-post'), status: b.getAttribute('data-to') }).then(function () { toast('Status pesan diperbarui.', 'success'); ADMIN.posts(); }).catch(function (e) { toast(e.message, 'error'); });
      });
    });
  }).catch(admErr);
};

/* ---------- settings ---------- */
var CFG_LABELS = {
  app_name: 'Nama aplikasi', passing_score: 'Nilai lulus modul', quiz_time_default_min: 'Batas waktu kuis default (menit)', placement_time_min: 'Waktu placement test (menit)',
  placement_per_level: 'Soal placement per level', placement_pass_count: 'Benar minimal untuk lulus satu level placement', placement_retake_days: 'Jeda ulang placement (hari)',
  pdf_price: 'Harga PDF per level (Rp)', merchant_name: 'Nama merchant QRIS', payment_instructions: 'Instruksi pembayaran', anti_cheat: 'Proteksi anti-copy & anti pindah layar',
  watermark: 'Watermark email pengguna', max_tab_switches: 'Maks. pindah layar saat kuis (0 = tanpa batas)', discussion_enabled: 'Panel diskusi aktif', registration_open: 'Pendaftaran dibuka', announcement: 'Pengumuman di dashboard'
};
ADMIN.settings = function () {
  aapi('adminGetConfig').then(function (cfg) {
    var field = function (c) {
      var label = CFG_LABELS[c.key] || c.key;
      if (c.value === 'true' || c.value === 'false') return '<label class="switch"><input type="checkbox" data-cfg="' + c.key + '" ' + (c.value === 'true' ? 'checked' : '') + '><span></span>' + esc(label) + '</label>';
      if (c.key === 'payment_instructions' || c.key === 'announcement') return '<label>' + esc(label) + '<textarea data-cfg="' + c.key + '" rows="3">' + esc(c.value) + '</textarea><small class="muted">' + esc(c.description) + '</small></label>';
      return '<label>' + esc(label) + '<input data-cfg="' + c.key + '" value="' + esc(c.value) + '"><small class="muted">' + esc(c.description) + '</small></label>';
    };
    $('#adm').innerHTML = '<div class="adm-two">' +
      '<div class="tile glass"><h3>' + icon('settings') + ' Pengaturan aplikasi</h3><div class="form">' + cfg.map(field).join('') + '<button class="btn primary" id="cfg-save">' + icon('check') + ' Simpan pengaturan</button></div></div>' +
      '<div><div class="tile glass"><h3>' + icon('key') + ' Ganti PIN admin</h3><form id="pin-f" class="form"><label>PIN lama<input type="password" name="old"></label><label>PIN baru (min. 6 karakter)<input type="password" name="nw"></label><label>Ulangi PIN baru<input type="password" name="nw2"></label><button class="btn primary" type="submit">Ganti PIN</button></form></div>' +
      '<div class="tile glass"><h3>' + icon('wallet') + ' Gambar QRIS</h3><p class="muted small">Unggah QRIS baru untuk mengganti gambar bawaan (PNG/JPG, maks. 2 MB).</p><label class="file-drop">' + icon('upload') + '<span id="qr-label">Pilih gambar QRIS</span><input type="file" id="qr-file" accept="image/png,image/jpeg,image/webp"></label><button class="btn primary" id="qr-up">' + icon('upload') + ' Unggah QRIS</button></div>' +
      '<div class="tile glass"><h3>' + icon('refresh') + ' Cache</h3><p class="muted small">Bersihkan cache setelah mengedit data langsung di Google Sheets.</p><button class="btn ghost" id="cc">Bersihkan cache konten</button></div></div></div>';
    $('#cfg-save').addEventListener('click', function () {
      var btn = this, values = {};
      $$('[data-cfg]').forEach(function (el) { values[el.getAttribute('data-cfg')] = el.type === 'checkbox' ? String(el.checked) : el.value; });
      setBusy(btn, true);
      aapi('adminSaveConfig', { values: values }).then(function () { setBusy(btn, false); toast('Pengaturan disimpan.', 'success'); return loadPublicConfig(); }).catch(function (e) { setBusy(btn, false); toast(e.message, 'error'); });
    });
    $('#pin-f').addEventListener('submit', function (e) {
      e.preventDefault(); var f = e.target, btn = f.querySelector('button');
      if (f.nw.value !== f.nw2.value) return toast('Konfirmasi PIN tidak sama.', 'warn');
      setBusy(btn, true);
      aapi('adminChangePin', { old_pin: f.old.value, new_pin: f.nw.value }).then(function () { f.reset(); setBusy(btn, false); toast('PIN admin berhasil diganti.', 'success'); }).catch(function (er) { setBusy(btn, false); toast(er.message, 'error'); });
    });
    var qr = null;
    $('#qr-file').addEventListener('change', function (e) {
      var f = e.target.files[0]; qr = null; if (!f) return;
      if (f.size > 2 * 1048576) { e.target.value = ''; return toast('Maksimal 2 MB.', 'warn'); }
      var rd = new FileReader(); rd.onload = function () { qr = { mime: f.type, file: String(rd.result).split(',')[1] }; $('#qr-label').textContent = f.name; }; rd.readAsDataURL(f);
    });
    $('#qr-up').addEventListener('click', function () {
      if (!qr) return toast('Pilih gambar terlebih dahulu.', 'warn');
      var btn = this; setBusy(btn, true);
      aapi('adminUploadQris', qr).then(function () { setBusy(btn, false); toast('QRIS diperbarui.', 'success'); loadPublicConfig(); }).catch(function (e) { setBusy(btn, false); toast(e.message, 'error'); });
    });
    $('#cc').addEventListener('click', function () { aapi('adminClearCache').then(function () { toast('Cache dibersihkan.', 'success'); }).catch(function (e) { toast(e.message, 'error'); }); });
  }).catch(admErr);
};

boot();
})();
