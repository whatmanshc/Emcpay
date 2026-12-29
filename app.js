(function () {
  'use strict';

  // ที่อยู่ของส่วนเชื่อมต่อ (Google Apps Script Web App) — รหัสผ่านไม่ได้เก็บไว้ในไฟล์นี้
  var API_URL = 'https://script.google.com/macros/s/AKfycbyYj3GjoJWZBRYIhXihOSntA_bhUzhIMa8m7EtM-oDI6XxGB0BO6e472sigOlPVWXrQ/exec';
  var LOGIN_USERNAME = 'whatman';

  var CAT_COLORS = ['#2563eb', '#0d9488', '#f59e0b', '#8b5cf6', '#ef4444', '#64748b', '#0ea5e9', '#84cc16'];
  var STATUS_META = {
    'ปกติ': { cls: 's-ok', color: '#16a34a' },
    'ยืมอยู่': { cls: 's-warn', color: '#eab308' },
    'ชำรุด': { cls: 's-orange', color: '#f97316' },
    'หาไม่เจอ': { cls: 's-danger', color: '#dc2626' },
    'รอตรวจสอบ': { cls: 's-purple', color: '#8b5cf6' },
    'จำหน่ายแล้ว': { cls: 's-gray', color: '#9ca3af' }
  };
  var PAGE_SIZE = 25;

  var state = {
    secret: sessionStorage.getItem('rrj_secret') || '',
    expenses: [], assets: [], history: [], categories: [], plans: [], statuses: [], meta: {},
    dashYear: 'all',
    expFilters: { search: '', year: '', category: '', plan: '', emc: '' },
    expLimit: PAGE_SIZE,
    assetFilters: { search: '', status: '', dept: '' },
    assetLimit: PAGE_SIZE,
    slipFile: null,
    slipPreviewUrl: '',
    currentAsset: '',
    modalFlash: ''
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function nf2(n) {
    n = Number(n) || 0;
    return n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function nf0(n) { return (Number(n) || 0).toLocaleString('th-TH'); }
  function fmtMoney(n) { return nf2(n); }

  function thaiDate(iso) {
    if (!iso) return '—';
    var parts = String(iso).split(' ');
    var d = parts[0].split('-');
    if (d.length !== 3) return esc(iso);
    var y = Number(d[0]);
    if (y >= 2400) y -= 543; else y += 543;
    var out = d[2] + '/' + d[1] + '/' + y;
    if (parts[1]) out += ' ' + parts[1].slice(0, 5);
    return out;
  }
  function beYear(iso) {
    if (!iso) return '';
    var y = Number(String(iso).slice(0, 4));
    if (!y) return '';
    return String(y >= 2400 ? y : y + 543);
  }
  function todayISO() {
    var d = new Date();
    function p(x) { return String(x).padStart(2, '0'); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function formatEmc(n) { return 'EMC-N' + String(n).padStart(5, '0'); }
  function nextEmcNumber() {
    var max = 0;
    state.assets.forEach(function (a) {
      var m = /^EMC-N(\d+)$/.exec(a.emc || '');
      if (m) max = Math.max(max, Number(m[1]));
    });
    return Math.max(max + 1, 301);
  }
  function splitTags(s) {
    return String(s || '').split(/\s*,\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function splitLinks(s) {
    return String(s || '').split(/\s*\n\s*/).map(function (x) { return x.trim(); }).filter(function (u) { return /^https?:\/\//i.test(u); });
  }
  function recorder() {
    var v = ($('#fRecorder') && $('#fRecorder').value || '').trim();
    var stored = localStorage.getItem('rrj_recorder') || '';
    return v || stored || 'ไม่ระบุ';
  }

  function isAuthError(code) { return code === 'BAD_PIN' || code === 'BAD_AUTH' || code === 'BAD_LOGIN'; }

  // ---------- API ----------
  async function callApi(token, action, payload) {
    var body = Object.assign({ action: action, pin: token }, payload || {});
    var res;
    try {
      res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow'
      });
    } catch (e) {
      throw new Error('เชื่อมต่อระบบไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
    }
    var data;
    try { data = await res.json(); } catch (e) { throw new Error('ระบบตอบกลับไม่ถูกต้อง กรุณาลองใหม่'); }
    if (!data || !data.ok) {
      var err = new Error((data && data.error) || 'เกิดข้อผิดพลาด กรุณาลองใหม่');
      err.code = data && data.code;
      throw err;
    }
    return data;
  }
  async function api(action, payload) {
    try {
      return await callApi(state.secret, action, payload);
    } catch (e) {
      if (isAuthError(e.code)) logout('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
      throw e;
    }
  }

  // ---------- Toast / loading / modal ----------
  function toast(msg, type) {
    type = type || 'info';
    var wrap = $('#toastWrap');
    var div = document.createElement('div');
    div.className = 'toast ' + type;
    var icon = type === 'success' ? '✓' : (type === 'error' ? '!' : (type === 'warn' ? '!' : 'i'));
    div.innerHTML = '<span class="t-ico">' + icon + '</span><span>' + esc(msg) + '</span>';
    wrap.appendChild(div);
    setTimeout(function () { div.classList.add('out'); setTimeout(function () { div.remove(); }, 300); }, type === 'error' ? 6000 : 4200);
  }
  function showLoading(show, text) {
    var el = $('#loadingOverlay');
    if (!el) return;
    $('#loadingText').textContent = text || 'กำลังโหลด...';
    el.classList.toggle('hidden', !show);
  }
  function closeModal() {
    $('#modalRoot').innerHTML = '';
    state.currentAsset = '';
  }
  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      var root = $('#modalRoot');
      root.innerHTML =
        '<div class="modal-overlay" data-confirm-overlay>' +
        '<div class="modal modal-sm" role="dialog" aria-modal="true">' +
        '<div class="modal-head"><div><h3>' + esc(opts.title || 'ยืนยันการทำรายการ') + '</h3></div>' +
        '<button class="modal-close" type="button" data-confirm-cancel aria-label="ปิด">×</button></div>' +
        '<div class="modal-body"><p style="margin:0 0 16px;font-size:13.5px;color:#475569;line-height:1.65">' + esc(opts.message || '') + '</p>' +
        '<div style="display:flex;gap:9px;justify-content:flex-end"><button type="button" class="btn btn-ghost" data-confirm-cancel>ยกเลิก</button>' +
        '<button type="button" class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-confirm-ok>' + esc(opts.okText || 'ยืนยัน') + '</button></div></div></div></div>';
      function finish(val) {
        document.removeEventListener('keydown', onKey);
        root.innerHTML = '';
        resolve(val);
      }
      function onKey(e) { if (e.key === 'Escape') finish(false); }
      document.addEventListener('keydown', onKey);
      $$('[data-confirm-cancel]', root).forEach(function (b) { b.addEventListener('click', function () { finish(false); }); });
      $('[data-confirm-ok]', root).addEventListener('click', function () { finish(true); });
      root.querySelector('[data-confirm-overlay]').addEventListener('click', function (e) { if (e.target === e.currentTarget) finish(false); });
    });
  }

  // ---------- Auth ----------
  function showLogin(msg) {
    $('#app').classList.add('hidden');
    $('#loginScreen').classList.remove('hidden');
    var err = $('#loginError');
    if (msg) { err.textContent = msg; err.classList.remove('hidden'); } else { err.textContent = ''; err.classList.add('hidden'); }
    var u = $('#usernameInput'), p = $('#passwordInput');
    if (p) p.value = '';
    setTimeout(function () { try { (u && !u.value ? u : p).focus(); } catch (e) {} }, 60);
  }
  function logout(msg) {
    state.secret = '';
    sessionStorage.removeItem('rrj_secret');
    closeModal();
    showLogin(msg || '');
  }
  async function loginWithPassword(password) {
    var btn = $('#loginBtn');
    btn.disabled = true; btn.textContent = 'กำลังตรวจสอบ...';
    try {
      var data = await callApi(password, 'bootstrap', {});
      state.secret = password;
      sessionStorage.setItem('rrj_secret', password);
      applyBootstrap(data);
      $('#loginScreen').classList.add('hidden');
      $('#app').classList.remove('hidden');
      initAfterLogin();
      return true;
    } finally {
      btn.disabled = false; btn.textContent = 'เข้าสู่ระบบ';
    }
  }

  function applyBootstrap(d) {
    state.expenses = d.expenses || [];
    state.assets = d.assets || [];
    state.history = d.history || [];
    state.categories = d.categories || [];
    state.plans = d.plans || [];
    state.statuses = d.statuses || [];
    state.meta = d.meta || {};
  }

  function initAfterLogin() {
    $('#sheetLink').href = state.meta.spreadsheetUrl || '#';
    var saved = localStorage.getItem('rrj_recorder') || '';
    if (saved && $('#fRecorder')) $('#fRecorder').value = saved;
    updateRecorderChip();
    if (!$('#fDate').value) $('#fDate').value = todayISO();
    populateSelects();
    updateEmcPreview();
    renderAll();
    showPage('dashboard');
  }

  async function loadData(showOverlay, overlayText) {
    if (showOverlay) showLoading(true, overlayText || 'กำลังโหลดข้อมูล...');
    try {
      var d = await api('bootstrap', {});
      applyBootstrap(d);
      populateSelects();
      renderAll();
    } catch (e) {
      if (!isAuthError(e.code)) toast(e.message || 'โหลดข้อมูลไม่สำเร็จ', 'error');
    } finally {
      if (showOverlay) showLoading(false);
    }
  }

  // ---------- Selects ----------
  function setOptions(sel, items, placeholder) {
    if (!sel) return '';
    var prev = sel.value;
    var html = '';
    if (placeholder != null) html += '<option value="">' + esc(placeholder) + '</option>';
    items.forEach(function (it) { html += '<option value="' + esc(it.value) + '">' + esc(it.label) + '</option>'; });
    sel.innerHTML = html;
    if (prev && items.some(function (it) { return String(it.value) === String(prev); })) sel.value = prev;
    return sel.value;
  }
  function populateSelects() {
    var cats = state.categories.map(function (c) { return { value: c.name, label: c.name }; });
    var plans = state.plans.map(function (p) { return { value: p, label: p }; });

    var fCat = $('#fCategory'), fPlan = $('#fPlan');
    if (fCat && !fCat.options.length) setOptions(fCat, cats, '— เลือกหมวดหมู่ —');
    if (fPlan && !fPlan.options.length) setOptions(fPlan, plans, '— เลือกแผนงาน —');

    var years = Array.from(new Set(state.expenses.map(function (e) { return String(e.datePaid || '').slice(0, 4); }).filter(Boolean))).sort().reverse();
    state.expFilters.year = setOptions($('#expYearFilter'), years.map(function (y) { return { value: y, label: 'ปี พ.ศ. ' + (Number(y) + 543) }; }), 'ทุกปี');
    state.expFilters.category = setOptions($('#expCategoryFilter'), cats, 'ทุกหมวดหมู่');
    state.expFilters.plan = setOptions($('#expPlanFilter'), plans, 'ทุกแผนงาน');

    state.assetFilters.status = setOptions($('#assetStatusFilter'), state.statuses.map(function (s) { return { value: s, label: s }; }), 'ทุกสถานะ');
    var depts = Array.from(new Set(state.assets.map(function (a) { return a.dept || 'ไม่ระบุ'; }))).sort();
    state.assetFilters.dept = setOptions($('#assetDeptFilter'), depts.map(function (d) { return { value: d, label: d }; }), 'ทุกส่วนงาน');
  }

  // ---------- Navigation ----------
  function showPage(name) {
    $$('.page').forEach(function (p) { p.classList.toggle('active', p.id === 'page-' + name); });
    $$('.nav-btn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-page') === name); });
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    if (name === 'dashboard') renderDashboard();
  }

  function renderAll() {
    renderDashboard();
    renderExpenses();
    renderAssets();
  }

  // ---------- Dashboard ----------
  function statusBadge(st) {
    var meta = STATUS_META[st] || { cls: 's-light' };
    return '<span class="badge ' + meta.cls + '">' + esc(st || 'ไม่ระบุ') + '</span>';
  }
  function emcCell(e, compact) {
    if (e.emcStatus === 'มีเลขแล้ว') {
      var tags = splitTags(e.emc);
      var show = tags.slice(0, compact ? 2 : 4);
      var html = show.map(function (t) { return '<span class="emc-tag">' + esc(t) + '</span>'; }).join('');
      if (tags.length > show.length) html += '<span class="badge s-light">+' + (tags.length - show.length) + '</span>';
      return html || '<span class="badge s-ok">มีเลขแล้ว</span>';
    }
    if (e.emcStatus === 'รอออกเลข') return '<span class="badge s-warn">รอออกเลข</span>';
    if (e.emcStatus === 'ไม่ต้องมี') return '<span class="badge s-light">ไม่ต้องมี</span>';
    return '<span class="badge s-light">ไม่ระบุ</span>';
  }
  function docCell(e) {
    var links = splitLinks(e.slipUrl);
    var html = '';
    if (e.receipt) html += '<div class="row-sub">#' + esc(e.receipt) + '</div>';
    links.forEach(function (u, i) { html += '<a class="doc-link" href="' + esc(u) + '" target="_blank" rel="noopener">สลิป ' + (i + 1) + ' ↗</a>'; });
    return html || '<span class="cell-muted">—</span>';
  }

  function renderDashboard() {
    var all = state.expenses;
    var totalAll = all.reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
    var years = Array.from(new Set(all.map(function (e) { return String(e.datePaid || '').slice(0, 4); }).filter(Boolean))).sort().reverse();

    if (state.dashYear !== 'all' && years.indexOf(state.dashYear) < 0) state.dashYear = 'all';

    // tabs
    var tabsHtml = '<button class="year-tab' + (state.dashYear === 'all' ? ' active' : '') + '" data-dash-year="all">ทั้งหมด</button>';
    years.forEach(function (y) {
      tabsHtml += '<button class="year-tab' + (state.dashYear === y ? ' active' : '') + '" data-dash-year="' + y + '">ปี ' + (Number(y) + 543) + '</button>';
    });
    $('#dashYearTabs').innerHTML = tabsHtml;

    var selected = state.dashYear === 'all' ? all : all.filter(function (e) { return String(e.datePaid || '').slice(0, 4) === state.dashYear; });
    var selectedTotal = selected.reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);

    $('#heroAmount').innerHTML = nf2(selectedTotal) + ' <span>บาท</span>';
    $('#heroSub').textContent = (state.dashYear === 'all' ? 'รวมทุกรายการ' : 'เฉพาะปี พ.ศ. ' + (Number(state.dashYear) + 543)) + ' • ' + nf0(selected.length) + ' รายการ';

    $('#statTotal').textContent = nf2(totalAll);
    $('#statExpCount').textContent = nf0(all.length);
    $('#statAssetCount').textContent = nf0(state.assets.length);
    var normalCount = state.assets.filter(function (a) { return a.status === 'ปกติ'; }).length;
    var disposedCount = state.assets.filter(function (a) { return a.status === 'จำหน่ายแล้ว'; }).length;
    $('#statAssetNote').textContent = 'ปกติ ' + nf0(normalCount) + ' • จำหน่ายแล้ว ' + nf0(disposedCount);
    $('#statPending').textContent = nf0(all.filter(function (e) { return e.emcStatus === 'รอออกเลข'; }).length);

    // Year chart
    var byYear = {};
    all.forEach(function (e) {
      var y = String(e.datePaid || '').slice(0, 4);
      if (!y) return;
      if (!byYear[y]) byYear[y] = { sum: 0, count: 0 };
      byYear[y].sum += Number(e.amount) || 0;
      byYear[y].count += 1;
    });
    var chartYears = years.slice().sort();
    var maxY = Math.max.apply(null, chartYears.map(function (y) { return byYear[y].sum; }).concat([1]));
    var yc = '';
    chartYears.forEach(function (y) {
      var v = byYear[y];
      var h = Math.max(6, Math.round(v.sum / maxY * 100));
      yc += '<div class="year-col' + (state.dashYear === y ? ' current' : '') + '">' +
        '<div class="year-col-val">' + nf2(v.sum) + '</div>' +
        '<div class="year-col-track"><div class="year-col-fill" style="height:' + h + '%"></div></div>' +
        '<div class="year-col-label">พ.ศ. ' + (Number(y) + 543) + '</div>' +
        '<div class="year-col-count">' + nf0(v.count) + ' รายการ</div></div>';
    });
    $('#yearChart').innerHTML = yc || '<div class="empty">ยังไม่มีข้อมูล</div>';

    // Category donut
    var catNames = state.categories.map(function (c) { return c.name; });
    var byCat = {};
    all.forEach(function (e) {
      var c = e.category || 'อื่นๆ';
      if (catNames.indexOf(c) < 0 && catNames.indexOf('อื่นๆ') < 0) catNames.push(c);
      byCat[c] = (byCat[c] || 0) + (Number(e.amount) || 0);
    });
    var usedCats = catNames.filter(function (c) { return byCat[c] > 0; });
    var catSum = usedCats.reduce(function (s, c) { return s + byCat[c]; }, 0);
    var stops = [], legend = '', acc = 0;
    usedCats.forEach(function (c, i) {
      var color = CAT_COLORS[catNames.indexOf(c) % CAT_COLORS.length];
      var pct = catSum > 0 ? byCat[c] / catSum * 100 : 0;
      stops.push(color + ' ' + acc.toFixed(2) + '% ' + (acc + pct).toFixed(2) + '%');
      acc += pct;
      legend += '<div class="legend-row"><span class="legend-dot" style="background:' + color + '"></span>' +
        '<span class="legend-name" title="' + esc(c) + '">' + esc(c) + '</span>' +
        '<span class="legend-val">' + nf2(byCat[c]) + '</span></div>';
    });
    var donut = $('#catDonut');
    donut.style.background = usedCats.length ? 'conic-gradient(' + stops.join(',') + ')' : '#e5e7eb';
    donut.innerHTML = '<div class="donut-center"><span>รวมทั้งหมด</span><strong>' + nf0(Math.round(totalAll)) + '</strong><span>บาท</span></div>';
    $('#catLegend').innerHTML = legend || '<div class="empty">ยังไม่มีข้อมูล</div>';

    // Plan bars
    var byPlan = {};
    all.forEach(function (e) { var p = e.plan || 'อื่นๆ'; byPlan[p] = (byPlan[p] || 0) + (Number(e.amount) || 0); });
    var planRows = Object.keys(byPlan).map(function (p) { return { name: p, sum: byPlan[p] }; }).sort(function (a, b) { return b.sum - a.sum; }).slice(0, 6);
    var maxP = Math.max.apply(null, planRows.map(function (r) { return r.sum; }).concat([1]));
    var pColors = ['', 'teal', 'amber', 'violet', 'rose', 'gray'];
    var pb = planRows.map(function (r, i) {
      var w = Math.max(2, Math.round(r.sum / maxP * 100));
      return '<div class="bar-row ' + pColors[i % pColors.length] + '"><div class="bar-row-top"><span class="bar-row-name">' + esc(r.name) + '</span><span class="bar-row-val">' + nf2(r.sum) + ' บาท</span></div><div class="bar-track"><div class="bar-fill" style="width:' + w + '%"></div></div></div>';
    }).join('');
    $('#planBars').innerHTML = pb || '<div class="empty">ยังไม่มีข้อมูล</div>';

    // Asset status
    var byStatus = {};
    state.statuses.forEach(function (s) { byStatus[s] = 0; });
    state.assets.forEach(function (a) { var s = a.status || 'ไม่ระบุ'; byStatus[s] = (byStatus[s] || 0) + 1; });
    var assetTotal = state.assets.length || 1;
    var segs = '', sgrid = '';
    state.statuses.concat(Object.keys(byStatus).filter(function (s) { return state.statuses.indexOf(s) < 0; })).forEach(function (s) {
      var n = byStatus[s] || 0;
      var meta = STATUS_META[s] || { cls: 's-light', color: '#9ca3af' };
      if (n > 0) segs += '<div class="stacked-seg" style="width:' + (n / assetTotal * 100).toFixed(2) + '%;background:' + meta.color + '" title="' + esc(s) + ' ' + n + '"></div>';
      sgrid += '<div class="status-item"><span class="status-item-left"><span class="legend-dot" style="background:' + meta.color + ';border-radius:50%"></span>' + esc(s) + '</span><strong>' + nf0(n) + '</strong></div>';
    });
    $('#assetStatusBar').innerHTML = segs || '<div class="stacked-seg" style="width:100%;background:#e5e7eb"></div>';
    $('#assetStatusList').innerHTML = sgrid;

    // Recent
    var recent = all.slice().sort(function (a, b) {
      if (a.datePaid !== b.datePaid) return a.datePaid < b.datePaid ? 1 : -1;
      return (a.id || '') < (b.id || '') ? 1 : -1;
    }).slice(0, 6);
    $('#recentBody').innerHTML = recent.map(function (e) {
      return '<tr><td class="date-cell">' + thaiDate(e.datePaid) + '</td>' +
        '<td><div class="row-main">' + esc(e.item) + '</div><div class="row-sub">' + esc(e.id) + (e.recorder ? ' • ' + esc(e.recorder) : '') + '</div></td>' +
        '<td>' + esc(e.category) + '<div class="row-sub">' + esc(e.plan) + '</div></td>' +
        '<td class="ta-right amount">' + fmtMoney(e.amount) + '</td>' +
        '<td>' + emcCell(e, true) + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="empty">ยังไม่มีรายการ</td></tr>';
  }

  // ---------- Expenses list ----------
  function filteredExpenses() {
    var f = state.expFilters;
    var q = (f.search || '').trim().toLowerCase();
    var list = state.expenses.filter(function (e) {
      if (f.year && String(e.datePaid || '').slice(0, 4) !== f.year) return false;
      if (f.category && e.category !== f.category) return false;
      if (f.plan && e.plan !== f.plan) return false;
      if (f.emc && e.emcStatus !== f.emc) return false;
      if (q) {
        var hay = [e.id, e.item, e.note, e.emc, e.category, e.plan, e.payer, e.receipt, e.recorder, e.oldPlan, e.oldWork, e.source].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      if (a.datePaid !== b.datePaid) return a.datePaid < b.datePaid ? 1 : -1;
      return (a.id || '') < (b.id || '') ? 1 : -1;
    });
    return list;
  }

  function renderExpenses() {
    // sync filter controls with state (in case state cleared programmatically)
    var f = state.expFilters;
    if ($('#expSearch').value !== f.search) $('#expSearch').value = f.search;
    if ($('#expYearFilter').value !== f.year) $('#expYearFilter').value = f.year;
    if ($('#expCategoryFilter').value !== f.category) $('#expCategoryFilter').value = f.category;
    if ($('#expPlanFilter').value !== f.plan) $('#expPlanFilter').value = f.plan;
    if ($('#expEmcFilter').value !== f.emc) $('#expEmcFilter').value = f.emc;

    var list = filteredExpenses();
    var total = list.reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
    $('#expListSub').textContent = 'แสดง ' + nf0(list.length) + ' รายการ • ยอดจ่ายจริงรวม ' + nf2(total) + ' บาท';

    var rows = list.slice(0, state.expLimit).map(function (e) {
      var sub = '';
      if (e.source) sub = '<div class="row-sub italic">' + esc(e.source) + '</div>';
      else if (e.note) sub = '<div class="row-sub">' + esc(e.note) + '</div>';
      var action = '';
      if (e.emcStatus === 'รอออกเลข') {
        action = '<button class="btn btn-primary btn-sm" data-issue-emc="' + esc(e.id) + '">ออกเลข EMC</button>';
      }
      return '<tr>' +
        '<td class="date-cell">' + thaiDate(e.datePaid) + '</td>' +
        '<td><div class="row-main">' + esc(e.item) + '</div>' + sub + '</td>' +
        '<td>' + esc(e.category) + '</td>' +
        '<td>' + esc(e.plan) + '</td>' +
        '<td class="ta-center">' + (e.qty == null ? '—' : esc(e.qty)) + '</td>' +
        '<td class="ta-right amount">' + fmtMoney(e.amount) + '</td>' +
        '<td>' + emcCell(e, false) + '</td>' +
        '<td>' + docCell(e) + '</td>' +
        '<td class="nowrap">' + action + '</td></tr>';
    }).join('');
    $('#expenseBody').innerHTML = rows;
    $('#expenseEmpty').classList.toggle('hidden', list.length > 0);
    $('#expLoadMore').classList.toggle('hidden', list.length <= state.expLimit);
  }

  async function issuePendingEmc(id) {
    var ok = await confirmDialog({
      title: 'ออกเลข EMC ให้รายการนี้',
      message: 'ระบบจะออกเลข EMC ตามจำนวนชิ้นของรายการ ' + id + ' และสร้างทะเบียนครุภัณฑ์ให้ทันที',
      okText: 'ยืนยันออกเลข'
    });
    if (!ok) return;
    try {
      showLoading(true, 'กำลังออกเลข EMC...');
      var res = await api('issuePendingEmc', { id: id, actor: recorder() });
      toast(res.message || 'ออกเลข EMC แล้ว', 'success');
      await loadData(false);
    } catch (e) {
      if (!isAuthError(e.code)) toast(e.message || 'ออกเลขไม่สำเร็จ', 'error');
    } finally { showLoading(false); }
  }

  // ---------- Assets ----------
  function filteredAssets() {
    var f = state.assetFilters;
    var q = (f.search || '').trim().toLowerCase();
    return state.assets.filter(function (a) {
      if (f.status && a.status !== f.status) return false;
      if (f.dept && (a.dept || 'ไม่ระบุ') !== f.dept) return false;
      if (q) {
        var hay = [a.emc, a.name, a.dept, a.location, a.owner, a.status, a.note, a.qual, a.oldInfo, a.expenseRef].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function renderAssetStatusChips() {
    var counts = {};
    state.assets.forEach(function (a) { counts[a.status] = (counts[a.status] || 0) + 1; });
    var html = '<button class="chip' + (!state.assetFilters.status ? ' active' : '') + '" data-status-chip="">ทุกสถานะ <b>' + nf0(state.assets.length) + '</b></button>';
    state.statuses.forEach(function (s) {
      var meta = STATUS_META[s] || { color: '#9ca3af' };
      html += '<button class="chip' + (state.assetFilters.status === s ? ' active' : '') + '" data-status-chip="' + esc(s) + '">' +
        '<span class="legend-dot" style="background:' + meta.color + '"></span>' + esc(s) + ' <b>' + nf0(counts[s] || 0) + '</b></button>';
    });
    $('#assetStatusChips').innerHTML = html;
  }

  function renderAssets() {
    var f = state.assetFilters;
    if ($('#assetSearch').value !== f.search) $('#assetSearch').value = f.search;
    if ($('#assetStatusFilter').value !== f.status) $('#assetStatusFilter').value = f.status;
    if ($('#assetDeptFilter').value !== f.dept) $('#assetDeptFilter').value = f.dept;

    renderAssetStatusChips();
    var list = filteredAssets();
    $('#assetListSub').textContent = 'แสดง ' + nf0(list.length) + ' จากทั้งหมด ' + nf0(state.assets.length) + ' รายการ';

    var rows = list.slice(0, state.assetLimit).map(function (a) {
      var sub = a.qual ? '<div class="row-sub">' + esc(a.qual) + '</div>' : '';
      return '<tr>' +
        '<td class="nowrap"><span class="emc-tag">' + esc(a.emc) + '</span></td>' +
        '<td><div class="row-main">' + esc(a.name) + '</div>' + sub + '</td>' +
        '<td>' + esc(a.dept || '—') + '</td>' +
        '<td>' + esc(a.location || '—') + '</td>' +
        '<td>' + esc(a.owner || '—') + '</td>' +
        '<td>' + statusBadge(a.status) + '</td>' +
        '<td class="nowrap"><button class="btn btn-mini" data-asset-open="' + esc(a.emc) + '">ดู / เปลี่ยนสถานะ</button></td></tr>';
    }).join('');
    $('#assetBody').innerHTML = rows;
    $('#assetEmpty').classList.toggle('hidden', list.length > 0);
    $('#assetLoadMore').classList.toggle('hidden', list.length <= state.assetLimit);
  }

  function findAsset(emc) {
    for (var i = 0; i < state.assets.length; i++) if (state.assets[i].emc === emc) return state.assets[i];
    return null;
  }

  function openAssetModal(emc, flash) {
    var a = findAsset(emc);
    if (!a) { toast('ไม่พบรายการครุภัณฑ์นี้', 'error'); return; }
    state.currentAsset = emc;
    state.modalFlash = flash || '';

    var photos = splitLinks(a.photoUrl);
    var photoHtml = photos.length ? photos.map(function (u, i) {
      return '<a class="doc-link" href="' + esc(u) + '" target="_blank" rel="noopener">ไฟล์แนบ ' + (i + 1) + ' ↗</a>';
    }).join('') : '<span class="cell-muted">ยังไม่มีรูปหรือเอกสารแนบ</span>';

    var hist = state.history.filter(function (h) { return h.emc === emc; }).slice().reverse();
    var histHtml = hist.length ? hist.map(function (h) {
      var fromBadge = h.from && h.from !== '-' ? statusBadge(h.from) : '<span class="badge s-light">เริ่มต้น</span>';
      return '<div class="tl-item"><div class="tl-top"><span class="tl-date">' + thaiDate(h.at) + '</span>' + fromBadge + '<span style="color:#94a3b8">→</span>' + statusBadge(h.to) + '</div>' +
        (h.note ? '<div class="tl-note">' + esc(h.note) + '</div>' : '') +
        (h.actor ? '<div class="tl-actor">โดย ' + esc(h.actor) + '</div>' : '') + '</div>';
    }).join('') : '<div class="cell-muted">ยังไม่มีประวัติ</div>';

    var disposeBlock = a.disposedDate || a.disposeReason ?
      '<div class="detail-item"><div class="detail-label">วันที่จำหน่าย</div><div class="detail-value">' + thaiDate(a.disposedDate) + '</div></div>' +
      '<div class="detail-item"><div class="detail-label">เหตุผลที่จำหน่าย</div><div class="detail-value">' + esc(a.disposeReason || '—') + '</div></div>' : '';

    var oldInfo = a.oldInfo ? '<div class="detail-item full"><div class="detail-label">ข้อมูลเดิมจากทะเบียนเก่า</div><div class="detail-value">' + esc(a.oldInfo) + '</div></div>' : '';
    var noteVal = a.note ? esc(a.note) : '<span class="detail-value muted">—</span>';

    var statusOptions = state.statuses.map(function (s) {
      return '<option value="' + esc(s) + '"' + (s === a.status ? ' selected' : '') + '>' + esc(s) + '</option>';
    }).join('');

    var html =
      '<div class="modal-overlay" data-modal-overlay>' +
      '<div class="modal" role="dialog" aria-modal="true" aria-label="รายละเอียดครุภัณฑ์ ' + esc(emc) + '">' +
      '<div class="modal-head"><div><div style="margin-bottom:6px">' + statusBadge(a.status) + '</div><h3>' + esc(a.emc) + ' • ' + esc(a.name) + '</h3><p class="modal-sub">ทะเบียนครุภัณฑ์' + (/^EXP-\d+$/i.test(a.expenseRef || '') ? ' • ได้จากรายการ ' + esc(a.expenseRef) : ' • นำเข้าจากทะเบียนเดิม') + '</p></div>' +
      '<button class="modal-close" type="button" data-close-modal aria-label="ปิด">×</button></div>' +
      '<div class="modal-body">' +
      (state.modalFlash ? '<div class="flash">' + esc(state.modalFlash) + '</div>' : '') +
      '<div class="modal-section"><h4>ข้อมูลครุภัณฑ์</h4><div class="detail-grid">' +
      '<div class="detail-item"><div class="detail-label">ส่วนงาน</div><div class="detail-value">' + esc(a.dept || '—') + '</div></div>' +
      '<div class="detail-item"><div class="detail-label">สถานที่</div><div class="detail-value">' + esc(a.location || '—') + '</div></div>' +
      '<div class="detail-item"><div class="detail-label">ผู้รับผิดชอบ</div><div class="detail-value">' + esc(a.owner || '—') + '</div></div>' +
      '<div class="detail-item"><div class="detail-label">วันที่ได้มา / ขึ้นทะเบียน</div><div class="detail-value">' + thaiDate(a.dateGot) + '</div></div>' +
      disposeBlock +
      '<div class="detail-item"><div class="detail-label">คุณสมบัติอุปกรณ์</div><div class="detail-value">' + esc(a.qual || '—') + '</div></div>' +
      '<div class="detail-item"><div class="detail-label">รายการค่าใช้จ่าย / เอกสารจัดซื้ออ้างอิง</div><div class="detail-value">' + esc(a.expenseRef || '—') + '</div></div>' +
      '<div class="detail-item"><div class="detail-label">วันที่นำเข้าข้อมูล</div><div class="detail-value">' + thaiDate(a.importedAt) + '</div></div>' +
      '<div class="detail-item full"><div class="detail-label">หมายเหตุ</div><div class="detail-value">' + noteVal + '</div></div>' +
      oldInfo +
      '</div></div>' +

      '<div class="modal-section"><h4>รูปภาพ / เอกสารแนบ</h4>' +
      '<div class="photo-links" style="margin-bottom:10px">' + photoHtml + '</div>' +
      '<div class="upload-box"><input type="file" id="assetPhotoInput" accept="image/*" multiple />' +
      '<div class="upload-inner"><span class="upload-icon">⇧</span><span>ถ่ายรูปหรือเลือกรูปเพื่อแนบ (แนบได้หลายรูป)</span></div></div>' +
      '<div class="row-sub" style="margin-top:6px">ระบบจะตั้งชื่อไฟล์เป็นเลข EMC และเก็บไว้ในโฟลเดอร์ รูปภาพ/ครุภัณฑ์</div></div>' +

      '<div class="modal-section"><h4>เปลี่ยนสถานะ</h4>' +
      '<form id="assetStatusForm" class="status-form" novalidate>' +
      '<div class="status-form-grid">' +
      '<div class="field"><label for="newStatus">สถานะใหม่ <span class="req">*</span></label><select id="newStatus">' + statusOptions + '</select></div>' +
      '<div class="field"><label for="statusActor">ผู้เปลี่ยนสถานะ</label><input id="statusActor" type="text" maxlength="100" value="' + esc((localStorage.getItem('rrj_recorder') || '').trim()) + '" placeholder="ชื่อผู้เปลี่ยน" /></div>' +
      '<div class="field" id="disposeDateField"><label for="disposeDate">วันที่จำหน่าย</label><input id="disposeDate" type="date" value="' + todayISO() + '" /></div>' +
      '<div class="field span-2" id="statusNoteField"><label for="statusNote" id="statusNoteLabel">หมายเหตุการเปลี่ยนสถานะ</label><textarea id="statusNote" rows="2" maxlength="500" placeholder="ระบุเหตุผลหรือรายละเอียด (ไม่บังคับ)"></textarea></div>' +
      '</div>' +
      '<div class="form-actions"><button type="submit" id="saveStatusBtn" class="btn btn-primary btn-sm">ยืนยันเปลี่ยนสถานะ</button>' +
      '<span class="row-sub">ทุกการเปลี่ยนสถานะจะถูกบันทึกในประวัติ</span></div>' +
      '</form></div>' +

      '<div class="modal-section"><h4>ประวัติสถานะ</h4><div class="timeline">' + histHtml + '</div></div>' +
      '</div></div></div>';

    $('#modalRoot').innerHTML = html;
    var overlay = $('[data-modal-overlay]', $('#modalRoot'));
    $('[data-close-modal]', $('#modalRoot')).addEventListener('click', closeModal);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeModal(); });

    var sel = $('#newStatus');
    var reasonLabel = $('#statusNoteLabel');
    var noteInput = $('#statusNote');
    var disposeField = $('#disposeDateField');
    function syncStatusFields(keepNote) {
      var isDispose = sel.value === 'จำหน่ายแล้ว';
      disposeField.classList.toggle('hidden', !isDispose);
      if (isDispose) {
        reasonLabel.innerHTML = 'เหตุผลที่จำหน่าย <span class="req">*</span>';
        noteInput.placeholder = 'เช่น ชำรุดเสียหาย เสื่อมสภาพ สูญหาย';
      } else {
        reasonLabel.textContent = 'หมายเหตุการเปลี่ยนสถานะ';
        noteInput.placeholder = 'ระบุเหตุผลหรือรายละเอียด (ไม่บังคับ)';
      }
      if (!keepNote) noteInput.value = '';
    }
    sel.addEventListener('change', function () { syncStatusFields(false); });
    syncStatusFields(true);

    $('#assetStatusForm').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var newStatus = sel.value;
      var note = noteInput.value.trim();
      var actor = $('#statusActor').value.trim() || recorder();
      if (newStatus === 'จำหน่ายแล้ว' && !note) {
        noteInput.classList.add('invalid');
        noteInput.focus();
        toast('กรุณาระบุเหตุผลที่จำหน่าย', 'error');
        return;
      }
      if (newStatus === a.status && !note) {
        toast('สถานะเดิมอยู่แล้ว หากต้องการบันทึกหมายเหตุกรุณากรอกช่องหมายเหตุ', 'warn');
        return;
      }
      var payload = { emc: emc, newStatus: newStatus, note: note, actor: actor };
      if (newStatus === 'จำหน่ายแล้ว') {
        var dd = $('#disposeDate').value;
        if (!dd) { toast('กรุณาเลือกวันที่จำหน่าย', 'error'); return; }
        payload.disposeDate = dd;
      }
      var btn = $('#saveStatusBtn');
      btn.disabled = true; btn.textContent = 'กำลังบันทึก...';
      try {
        var res = await api('updateAssetStatus', payload);
        if (actor && actor !== 'ไม่ระบุ') { localStorage.setItem('rrj_recorder', actor); }
        toast(res.message || 'เปลี่ยนสถานะแล้ว', 'success');
        await loadData(false);
        openAssetModal(emc, res.message || 'บันทึกการเปลี่ยนสถานะแล้ว');
      } catch (e) {
        if (!isAuthError(e.code)) toast(e.message || 'เปลี่ยนสถานะไม่สำเร็จ', 'error');
        btn.disabled = false; btn.textContent = 'ยืนยันเปลี่ยนสถานะ';
      }
    });

    var photoInput = $('#assetPhotoInput');
    photoInput.addEventListener('change', async function () {
      var files = Array.prototype.slice.call(photoInput.files || []);
      if (!files.length) return;
      try {
        showLoading(true, 'กำลังอัปโหลดรูป... (0/' + files.length + ')');
        var done = 0;
        for (var i = 0; i < files.length; i++) {
          showLoading(true, 'กำลังอัปโหลดรูป... (' + (i + 1) + '/' + files.length + ')');
          var img = await compressImage(files[i]);
          await api('uploadPhoto', { kind: 'asset', refId: emc, data: img.dataUrl, mime: img.mime });
          done++;
        }
        await loadData(false);
        showLoading(false);
        openAssetModal(emc, 'อัปโหลดรูปแล้ว ' + done + ' รูป');
        toast('อัปโหลดรูปครุภัณฑ์แล้ว ' + done + ' รูป', 'success');
      } catch (e) {
        showLoading(false);
        if (!isAuthError(e.code)) toast(e.message || 'อัปโหลดรูปไม่สำเร็จ', 'error');
      }
    });
  }

  // ---------- Image compression ----------
  function readFileAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('อ่านไฟล์รูปไม่สำเร็จ')); };
      fr.readAsDataURL(file);
    });
  }
  async function compressImage(file, maxDim, quality) {
    maxDim = maxDim || 1600; quality = quality || 0.82;
    if (!file || !/^image\//i.test(file.type)) throw new Error('กรุณาเลือกไฟล์รูปภาพ');
    if (file.size > 25 * 1024 * 1024) throw new Error('ไฟล์รูปใหญ่เกิน 25 MB');
    var dataUrl = await readFileAsDataURL(file);
    await new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          var scale = Math.min(1, maxDim / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = cw; canvas.height = ch;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve();
        } catch (err) { reject(new Error('เตรียมรูปไม่สำเร็จ')); }
      };
      img.onerror = function () { reject(new Error('ไฟล์นี้ไม่ใช่รูปภาพที่อ่านได้')); };
      img.src = dataUrl;
    });
    return { dataUrl: dataUrl, mime: 'image/jpeg' };
  }

  // ---------- Expense form ----------
  function updateEmcPreview() {
    var checked = $('#fNeedEmc').checked;
    var box = $('#emcBox');
    var options = $('#emcOptions');
    box.classList.toggle('on', checked);
    options.classList.toggle('hidden', !checked);
    if (!checked) return;
    var modeEl = $('input[name="emcMode"]:checked');
    var mode = modeEl ? modeEl.value : 'now';
    var qty = parseInt($('#fQty').value, 10);
    if (!qty || qty < 1) qty = 1;
    var start = nextEmcNumber();
    var preview = $('#emcPreview');
    if (mode === 'pending') {
      preview.innerHTML = 'บันทึกค่าใช้จ่ายได้ทันทีโดยยังไม่ออกเลข สถานะจะเป็น <span class="badge s-warn">รอออกเลข</span> และกดออกเลขได้จากหน้ารายการค่าใช้จ่าย';
    } else if (qty === 1) {
      preview.innerHTML = 'เมื่อกดบันทึก ระบบจะออกเลข <span class="emc-tag">' + formatEmc(start) + '</span> และสร้างทะเบียนครุภัณฑ์ 1 รายการ';
    } else {
      var last = start + qty - 1;
      preview.innerHTML = 'เมื่อกดบันทึก ระบบจะออกเลข <span class="emc-tag">' + formatEmc(start) + '</span> ถึง <span class="emc-tag">' + formatEmc(last) + '</span> จำนวน ' + qty + ' เลข และสร้างทะเบียนครุภัณฑ์ ' + qty + ' รายการ';
    }
  }

  function setDefaultForm(resetAll) {
    if (resetAll) {
      $('#expenseForm').reset();
    }
    $('#fDate').value = todayISO();
    $('#fQty').value = 1;
    var saved = localStorage.getItem('rrj_recorder') || '';
    if (saved) $('#fRecorder').value = saved;
    if ($('#fCategory')) $('#fCategory').value = '';
    if ($('#fPlan')) $('#fPlan').value = '';
    $('#fNeedEmc').checked = false;
    var nowRadio = $('input[name="emcMode"][value="now"]');
    if (nowRadio) nowRadio.checked = true;
    clearSlipSelection();
    $$('.invalid', $('#expenseForm')).forEach(function (el) { el.classList.remove('invalid'); });
    updateEmcPreview();
  }

  function clearSlipSelection() {
    var input = $('#fSlip');
    if (input) input.value = '';
    state.slipFile = null;
    if (state.slipPreviewUrl) { try { URL.revokeObjectURL(state.slipPreviewUrl); } catch (e) {} state.slipPreviewUrl = ''; }
    var prev = $('#slipPreview');
    if (prev) { prev.src = ''; prev.classList.add('hidden'); }
    var label = $('#slipFileLabel');
    if (label) label.textContent = 'เลือกรูปหรือลากไฟล์มาวาง';
  }

  function updateRecorderChip() {
    var saved = (localStorage.getItem('rrj_recorder') || '').trim();
    $('#recorderChip').textContent = saved || 'ผู้ใช้งาน';
    $('#recorderChip').title = saved ? 'ผู้บันทึก: ' + saved : 'ยังไม่ได้ระบุชื่อผู้บันทึก';
  }

  async function handleExpenseSubmit(ev) {
    ev.preventDefault();
    var form = $('#expenseForm');
    var invalid = false;
    function check(id, cond) {
      var el = $(id);
      if (cond) el.classList.remove('invalid'); else { el.classList.add('invalid'); invalid = true; }
    }
    var datePaid = $('#fDate').value;
    var item = $('#fItem').value.trim();
    var category = $('#fCategory').value;
    var plan = $('#fPlan').value;
    var qty = parseInt($('#fQty').value, 10);
    var amount = Number($('#fAmount').value);
    var rec = $('#fRecorder').value.trim();
    check('#fDate', /^\d{4}-\d{2}-\d{2}$/.test(datePaid));
    check('#fItem', item.length > 0);
    check('#fCategory', !!category);
    check('#fPlan', !!plan);
    check('#fQty', Number.isFinite(qty) && qty >= 1 && qty <= 500);
    check('#fAmount', Number.isFinite(amount) && amount > 0);
    check('#fRecorder', rec.length > 0);
    if (invalid) {
      var first = $('.invalid', form);
      if (first) first.focus();
      toast('กรุณากรอกข้อมูลที่จำเป็นให้ครบก่อนบันทึก', 'error');
      return;
    }
    var needEmc = $('#fNeedEmc').checked;
    var mode = needEmc ? ($('input[name="emcMode"]:checked') || { value: 'now' }).value : 'now';
    var payload = {
      datePaid: datePaid, item: item, category: category, plan: plan, qty: qty, amount: amount,
      needEmc: needEmc, pending: needEmc && mode === 'pending',
      payer: $('#fPayer').value.trim(), receipt: $('#fReceipt').value.trim(),
      note: $('#fNote').value.trim(), recorder: rec, actor: rec
    };
    localStorage.setItem('rrj_recorder', rec);
    updateRecorderChip();

    var btn = $('#saveExpenseBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-sm"></span> กำลังบันทึก...';
    var slipFile = state.slipFile;
    var successHtml = '';
    try {
      var res = await api('createExpense', payload);
      var exp = res.expense;
      var slipWarning = '';
      if (slipFile) {
        try {
          var img = await compressImage(slipFile);
          await api('uploadPhoto', { kind: 'slip', refId: exp.id, data: img.dataUrl, mime: img.mime });
        } catch (uploadErr) {
          slipWarning = 'แนบสลิปไม่สำเร็จ: ' + (uploadErr.message || 'ไม่ทราบสาเหตุ') + ' (บันทึกค่าใช้จ่ายแล้ว สามารถแนบใหม่ได้)';
        }
      }
      await loadData(false);
      var tags = splitTags(exp.emc);
      var emcInfo = tags.length ? '<div>' + tags.map(function (t) { return '<span class="emc-tag">' + esc(t) + '</span>'; }).join('') + '</div>' : '';
      if (exp.emcStatus === 'รอออกเลข') emcInfo = '<div>สถานะ EMC: <span class="badge s-warn">รอออกเลข</span> ออกเลขได้จากหน้ารายการค่าใช้จ่าย</div>';
      successHtml = '<strong>✓ บันทึกแล้ว • ' + esc(exp.id) + '</strong>' +
        '<div>' + esc(exp.item) + ' • ยอดจ่ายจริง <b>' + fmtMoney(exp.amount) + '</b> บาท</div>' + emcInfo +
        (slipWarning ? '<div style="color:#92400e;margin-top:5px">' + esc(slipWarning) + '</div>' : '');
      toast(res.message || 'บันทึกค่าใช้จ่ายแล้ว', slipWarning ? 'warn' : 'success');
      setDefaultForm(true);
      var sp = $('#expSuccess');
      sp.innerHTML = successHtml;
      sp.classList.remove('hidden');
      // success panel ต้องอยู่เหนือฟอร์มหลัง reset
      sp.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) {
      if (!isAuthError(e.code)) toast(e.message || 'บันทึกไม่สำเร็จ', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'บันทึกค่าใช้จ่าย';
    }
  }

  // ---------- Events ----------
  function bindEvents() {
    // login
    $('#loginForm').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var username = $('#usernameInput').value.trim();
      var password = $('#passwordInput').value;
      var err = $('#loginError');
      if (!username || !password) {
        err.textContent = 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน';
        err.classList.remove('hidden');
        (!username ? $('#usernameInput') : $('#passwordInput')).focus();
        return;
      }
      if (username.toLowerCase() !== LOGIN_USERNAME) {
        err.textContent = 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';
        err.classList.remove('hidden');
        $('#passwordInput').value = '';
        $('#passwordInput').focus();
        return;
      }
      try {
        await loginWithPassword(password);
      } catch (e) {
        err.textContent = isAuthError(e.code) ? 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' : (e.message || 'เข้าสู่ระบบไม่สำเร็จ');
        err.classList.remove('hidden');
        $('#passwordInput').value = '';
        $('#passwordInput').focus();
      }
    });
    $('#logoutBtn').addEventListener('click', function () { logout(''); });

    // nav
    $$('.nav-btn').forEach(function (b) {
      b.addEventListener('click', function () { showPage(b.getAttribute('data-page')); });
    });
    document.addEventListener('click', function (ev) {
      var goto = ev.target.closest ? ev.target.closest('[data-goto]') : null;
      if (goto) showPage(goto.getAttribute('data-goto'));
    });

    // dashboard year tabs
    $('#dashYearTabs').addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-dash-year]') : null;
      if (!b) return;
      state.dashYear = b.getAttribute('data-dash-year');
      renderDashboard();
    });

    // expenses filters
    $('#expSearch').addEventListener('input', function () { state.expFilters.search = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#expYearFilter').addEventListener('change', function () { state.expFilters.year = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#expCategoryFilter').addEventListener('change', function () { state.expFilters.category = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#expPlanFilter').addEventListener('change', function () { state.expFilters.plan = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#expEmcFilter').addEventListener('change', function () { state.expFilters.emc = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#clearExpFilters').addEventListener('click', function () {
      state.expFilters = { search: '', year: '', category: '', plan: '', emc: '' };
      state.expLimit = PAGE_SIZE; renderExpenses();
    });
    $('#expLoadMore').addEventListener('click', function () { state.expLimit += PAGE_SIZE; renderExpenses(); });
    $('#refreshExpensesBtn').addEventListener('click', async function () {
      await loadData(true, 'กำลังโหลดรายการค่าใช้จ่าย...');
      toast('อัปเดตข้อมูลล่าสุดแล้ว', 'success');
    });
    $('#expenseBody').addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-issue-emc]') : null;
      if (b) issuePendingEmc(b.getAttribute('data-issue-emc'));
    });

    // assets filters
    $('#assetSearch').addEventListener('input', function () { state.assetFilters.search = this.value; state.assetLimit = PAGE_SIZE; renderAssets(); });
    $('#assetStatusFilter').addEventListener('change', function () { state.assetFilters.status = this.value; state.assetLimit = PAGE_SIZE; renderAssets(); });
    $('#assetDeptFilter').addEventListener('change', function () { state.assetFilters.dept = this.value; state.assetLimit = PAGE_SIZE; renderAssets(); });
    $('#clearAssetFilters').addEventListener('click', function () {
      state.assetFilters = { search: '', status: '', dept: '' };
      state.assetLimit = PAGE_SIZE; renderAssets();
    });
    $('#assetLoadMore').addEventListener('click', function () { state.assetLimit += PAGE_SIZE; renderAssets(); });
    $('#refreshAssetsBtn').addEventListener('click', async function () {
      await loadData(true, 'กำลังโหลดทะเบียนครุภัณฑ์...');
      toast('อัปเดตข้อมูลล่าสุดแล้ว', 'success');
    });
    $('#assetStatusChips').addEventListener('click', function (ev) {
      var c = ev.target.closest ? ev.target.closest('[data-status-chip]') : null;
      if (!c) return;
      state.assetFilters.status = c.getAttribute('data-status-chip') || '';
      state.assetLimit = PAGE_SIZE; renderAssets();
    });
    $('#assetBody').addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-asset-open]') : null;
      if (b) openAssetModal(b.getAttribute('data-asset-open'));
    });

    // save recorder name typed
    $('#fRecorder').addEventListener('input', function () {
      var v = this.value.trim();
      if (v) localStorage.setItem('rrj_recorder', v); else localStorage.removeItem('rrj_recorder');
      updateRecorderChip();
    });

    // expense form
    $('#expenseForm').addEventListener('submit', handleExpenseSubmit);
    $('#resetExpenseBtn').addEventListener('click', function () {
      setDefaultForm(true);
      $('#expSuccess').classList.add('hidden');
    });
    $('#fNeedEmc').addEventListener('change', updateEmcPreview);
    $$('input[name="emcMode"]').forEach(function (r) { r.addEventListener('change', updateEmcPreview); });
    $('#fQty').addEventListener('input', updateEmcPreview);
    $('#fSlip').addEventListener('change', function () {
      var f = this.files && this.files[0];
      var label = $('#slipFileLabel');
      var prev = $('#slipPreview');
      if (state.slipPreviewUrl) { try { URL.revokeObjectURL(state.slipPreviewUrl); } catch (e) {} state.slipPreviewUrl = ''; }
      if (!f) { state.slipFile = null; label.textContent = 'เลือกรูปหรือลากไฟล์มาวาง'; prev.classList.add('hidden'); return; }
      if (!/^image\//i.test(f.type)) { toast('กรุณาเลือกไฟล์รูปภาพเท่านั้น', 'error'); this.value = ''; return; }
      state.slipFile = f;
      label.textContent = f.name + ' (' + Math.max(1, Math.round(f.size / 1024)) + ' KB)';
      state.slipPreviewUrl = URL.createObjectURL(f);
      prev.src = state.slipPreviewUrl;
      prev.classList.remove('hidden');
    });
    var uploadBox = $('#slipUploadBox');
    if (uploadBox) {
      ['dragenter', 'dragover'].forEach(function (ev) { uploadBox.addEventListener(ev, function (e) { e.preventDefault(); uploadBox.classList.add('drag'); }); });
      ['dragleave', 'drop'].forEach(function (ev) { uploadBox.addEventListener(ev, function (e) { e.preventDefault(); uploadBox.classList.remove('drag'); }); });
      uploadBox.addEventListener('drop', function (e) {
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) {
          try {
            var dt = new DataTransfer();
            dt.items.add(f);
            $('#fSlip').files = dt.files;
            $('#fSlip').dispatchEvent(new Event('change', { bubbles: true }));
          } catch (err) { toast('เบราว์เซอร์นี้ไม่รองรับการลากไฟล์ กรุณาคลิกเลือกรูป', 'warn'); }
        }
      });
    }

    // esc closes modal
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { if ($('#modalRoot').innerHTML) closeModal(); }
    });

    // initial form
    if ($('#fDate')) $('#fDate').value = todayISO();
    var savedRec = localStorage.getItem('rrj_recorder') || '';
    if (savedRec && $('#fRecorder')) $('#fRecorder').value = savedRec;
    updateRecorderChip();
  }

  // ---------- Boot ----------
  document.addEventListener('DOMContentLoaded', async function () {
    bindEvents();
    var params = new URLSearchParams(location.search);
    if (params.get('demo') === '1') {
      // ไม่มีข้อมูลตัวอย่างในหน้านี้ ใช้เฉพาะการโหลดจริงเท่านั้น
    }
    if (!state.secret) { showLogin(''); return; }
    try {
      showLoading(true, 'กำลังตรวจสอบสิทธิ์...');
      await loginWithPassword(state.secret);
      showLoading(false);
    } catch (e) {
      showLoading(false);
      logout(isAuthError(e && e.code) ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' : '');
    }
  });
})();
