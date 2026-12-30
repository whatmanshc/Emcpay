(function () {
  'use strict';

  // กันการฝังหน้านี้ไว้ในเว็บไซต์อื่น (clickjacking) — ถ้าถูกฝังให้ซ่อนหน้าและพยายามเปิดเต็มหน้าต่าง
  try {
    if (window.top !== window.self) {
      document.documentElement.style.display = 'none';
      try { window.top.location = window.self.location; } catch (e) {}
    }
  } catch (e) {}

  // ที่อยู่ของส่วนเชื่อมต่อ (Google Apps Script Web App) — รหัสผ่านไม่ได้เก็บไว้ในไฟล์นี้
  var API_URL = 'https://script.google.com/macros/s/AKfycbyYj3GjoJWZBRYIhXihOSntA_bhUzhIMa8m7EtM-oDI6XxGB0BO6e472sigOlPVWXrQ/exec';

  var ROLE_META = {
    admin: { cls: 's-purple', label: 'ผู้ดูแลระบบ', short: 'ผู้ดูแลระบบ' },
    full: { cls: 's-ok', label: 'ใช้งานทั้งหมด', short: 'ใช้งานทั้งหมด' },
    borrow: { cls: 's-warn', label: 'ยืม–คืนเท่านั้น', short: 'ยืม–คืน' }
  };

  var CAT_COLORS = ['#2563eb', '#0d9488', '#f59e0b', '#8b5cf6', '#ef4444', '#64748b', '#0ea5e9', '#84cc16'];
  var STATUS_META = {
    'ปกติ': { cls: 's-ok', color: '#16a34a' },
    'ยืมอยู่': { cls: 's-warn', color: '#eab308' },
    'ชำรุด': { cls: 's-orange', color: '#f97316' },
    'หาไม่เจอ': { cls: 's-danger', color: '#dc2626' },
    'รอตรวจสอบ': { cls: 's-purple', color: '#8b5cf6' },
    'จำหน่ายแล้ว': { cls: 's-gray', color: '#9ca3af' }
  };
  var TV_STATUS_META = {
    'ใช้งาน': { cls: 's-ok', color: '#16a34a' },
    'ส่งซ่อม': { cls: 's-orange', color: '#f97316' },
    'สำรอง/สต๊อก': { cls: 's-warn', color: '#eab308' },
    'จำหน่ายออก': { cls: 's-gray', color: '#9ca3af' },
    'สูญหาย': { cls: 's-danger', color: '#dc2626' },
    'รอตรวจสอบ': { cls: 's-purple', color: '#8b5cf6' }
  };
  var TV_STATUS_FALLBACK = ['ใช้งาน', 'ส่งซ่อม', 'สำรอง/สต๊อก', 'จำหน่ายออก', 'สูญหาย', 'รอตรวจสอบ'];
  var PAGE_SIZE = 25;

  function storedSessionToken() {
    var t = sessionStorage.getItem('rrj_secret') || '';
    return /^[a-f0-9]{32,128}$/i.test(t) ? t : '';
  }

  var state = {
    secret: storedSessionToken(),
    username: sessionStorage.getItem('rrj_user') || '',
    me: null,
    expenses: [], assets: [], history: [], categories: [], plans: [], statuses: [], meta: {},
    loans: [], users: [],
    tvItems: [], tvHistory: [], tvStatuses: TV_STATUS_FALLBACK.slice(), tvBuildings: [],
    tvFilters: { search: '', building: '', status: '', location: '', brand: '', dateFrom: '', dateTo: '' },
    tvLimit: PAGE_SIZE,
    loanFilters: { status: 'all', search: '', dateFrom: '', dateTo: '' },
    dashYear: 'all',
    expFilters: { search: '', year: '', category: '', plan: '', emc: '', dateFrom: '', dateTo: '' },
    expLimit: PAGE_SIZE,
    assetFilters: { search: '', status: '', dept: '', dateFrom: '', dateTo: '' },
    assetLimit: PAGE_SIZE,
    slipFile: null,
    slipPreviewUrl: '',
    currentAsset: '',
    currentTv: '',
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
    var metaNext = /^EMC-N(\d+)$/.exec((state.meta && state.meta.nextEmc) || '');
    if (metaNext) max = Math.max(max, Number(metaNext[1]) - 1);
    return Math.max(max + 1, 301);
  }
  function splitTags(s) {
    return String(s || '').split(/\s*,\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function splitLinks(s) {
    return String(s || '').split(/\s*\n\s*/).map(function (x) { return x.trim(); }).filter(function (u) { return /^https?:\/\//i.test(u); });
  }

  // ---------- ตัวกรองช่วงวันที่ และดาวน์โหลด CSV ----------
  function inDateRange(iso, from, to) {
    if (!from && !to) return true;
    var d = String(iso || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  }
  function dateRangeProblem(f) {
    return !!(f.dateFrom && f.dateTo && f.dateFrom > f.dateTo);
  }
  function countDated(list, key) {
    return list.filter(function (x) { return /^\d{4}-\d{2}-\d{2}/.test(String(x[key] || '')); }).length;
  }
  function isoToThaiSlash(v) {
    var s = String(v || '').slice(0, 10);
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return v == null ? '' : String(v);
    var y = Number(m[1]); y = y >= 2400 ? y : y + 543;
    return m[3] + '/' + m[2] + '/' + y;
  }
  function isoToThaiDateTime(v) {
    var s = String(v || '').trim();
    if (!s) return '';
    var parts = s.split(' ');
    var d = isoToThaiSlash(parts[0]);
    return parts[1] ? d + ' ' + parts[1].slice(0, 5) : d;
  }
  function dateStampTH() {
    var d = new Date();
    function p(x) { return String(x).padStart(2, '0'); }
    return p(d.getDate()) + '-' + p(d.getMonth() + 1) + '-' + (d.getFullYear() + 543);
  }
  function csvCell(v) {
    if (v == null) return '';
    if (typeof v === 'number') return isFinite(v) ? String(v) : '';
    var s = String(v).trim();
    // กันไม่ให้โปรแกรมตารางตีความข้อความว่าเป็นสูตร (เช่น ขึ้นต้นด้วย = + @)
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function csvMoney(n) { n = Number(n); return isFinite(n) ? n.toFixed(2) : ''; }
  function downloadCsv(filename, header, rows) {
    var lines = [header.map(csvCell).join(',')];
    rows.forEach(function (r) { lines.push(r.map(csvCell).join(',')); });
    // BOM ที่ต้นไฟล์ทำให้ Excel อ่านภาษาไทยถูกต้อง
    var blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); URL.revokeObjectURL(url); }, 1500);
  }
  function csvReady(list) {
    if (!list.length) { toast('ไม่มีรายการให้ดาวน์โหลด กรุณาปรับตัวกรองก่อน', 'warn'); return false; }
    return true;
  }
  function setCsvState(btnSel, countSel, n) {
    var b = $(btnSel), c = $(countSel);
    if (c) c.textContent = nf0(n);
    if (b) b.disabled = n === 0;
  }
  function setFilterHint(sel, bad, text) {
    var el = $(sel);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('warn', !!bad);
  }

  // ---------- ดาวน์โหลด CSV: ส่งออกเฉพาะรายการที่ตรงกับตัวกรองที่แสดงอยู่ ----------
  function exportExpensesCsv() {
    var list = filteredExpenses();
    if (!csvReady(list)) return;
    var header = ['ลำดับ', 'รหัส', 'วันที่จ่าย', 'รายการ', 'หมวดหมู่', 'แผนงาน', 'จำนวน', 'ยอดจ่ายจริง (บาท)', 'สถานะ EMC', 'เลข EMC',
      'ผู้รับผิดชอบ', 'เลขที่ใบเสร็จ', 'สถานที่', 'หมายเหตุ', 'ผู้บันทึก', 'วันที่บันทึก', 'ลิงก์สลิป'];
    var rows = list.map(function (e, i) {
      return [
        i + 1,
        e.id || '',
        isoToThaiSlash(e.datePaid),
        e.item || '',
        e.category || '',
        e.plan || '',
        e.qty == null || e.qty === '' ? '' : Number(e.qty),
        csvMoney(e.amount),
        e.emcStatus || 'ไม่ระบุ',
        e.emc || '',
        e.payer || '',
        e.receipt || '',
        e.location || '',
        e.note || '',
        e.recorder || '',
        isoToThaiDateTime(e.recordedAt),
        splitLinks(e.slipUrl).join(' ')
      ];
    });
    downloadCsv('EmcPay_รายการค่าใช้จ่าย_' + dateStampTH() + '.csv', header, rows);
    toast('ดาวน์โหลด CSV แล้ว ' + nf0(list.length) + ' รายการ (ตามตัวกรองที่เลือก)', 'success');
  }

  function exportAssetsCsv() {
    var list = filteredAssets();
    if (!csvReady(list)) return;
    var header = ['ลำดับ', 'เลขทะเบียน', 'อุปกรณ์ / รุ่น', 'ประเภท / คุณสมบัติ', 'ส่วนงาน', 'สถานที่', 'ผู้รับผิดชอบ', 'สถานะ',
      'วันที่ได้รับ', 'วันที่จำหน่าย', 'เหตุผลที่จำหน่าย', 'หมายเหตุ', 'ข้อมูลเดิม', 'อ้างอิงรายการค่าใช้จ่าย', 'วันที่นำเข้า', 'ลิงก์รูปภาพ'];
    var rows = list.map(function (a, i) {
      return [
        i + 1,
        a.emc || '',
        a.name || '',
        a.qual || '',
        a.dept || '',
        a.location || '',
        a.owner || '',
        a.status || '',
        isoToThaiSlash(a.dateGot),
        isoToThaiSlash(a.disposedDate),
        a.disposeReason || '',
        a.note || '',
        a.oldInfo || '',
        a.expenseRef || '',
        isoToThaiDateTime(a.importedAt),
        a.photoUrl || ''
      ];
    });
    downloadCsv('EmcPay_ทะเบียนครุภัณฑ์_' + dateStampTH() + '.csv', header, rows);
    toast('ดาวน์โหลด CSV แล้ว ' + nf0(list.length) + ' รายการ (ตามตัวกรองที่เลือก)', 'success');
  }

  function exportTvCsv() {
    var list = filteredTvItems();
    if (!csvReady(list)) return;
    var header = ['ลำดับ', 'รหัส TV', 'เลขห้อง', 'อาคาร', 'สถานที่', 'รุ่น / ยี่ห้อ', 'สถานะ',
      'วันที่เริ่มใช้ (เดิม)', 'วันที่เริ่มใช้ (มาตรฐาน)', 'วันที่สิ้นสุด / จำหน่าย (เดิม)', 'วันที่สิ้นสุด (มาตรฐาน)',
      'หมายเหตุ', 'วันที่เพิ่มเข้า', 'แก้ไขล่าสุด', 'ผู้แก้ไขล่าสุด'];
    var rows = list.map(function (t, i) {
      return [
        i + 1,
        t.tv || '',
        t.room || '',
        t.building || '',
        t.location || '',
        t.brand || '',
        t.status || '',
        t.startOriginal || '',
        t.startDate || '',
        t.endOriginal || '',
        t.endDate || '',
        t.remark || '',
        isoToThaiDateTime(t.addedAt),
        isoToThaiDateTime(t.updatedAt),
        t.updatedBy || ''
      ];
    });
    downloadCsv('EmcPay_ทะเบียน-TV_' + dateStampTH() + '.csv', header, rows);
    toast('ดาวน์โหลด CSV แล้ว ' + nf0(list.length) + ' เครื่อง (ตามตัวกรองที่เลือก)', 'success');
  }

  function exportLoansCsv() {
    var list = filteredLoans();
    if (!csvReady(list)) return;
    var header = ['ลำดับ', 'รหัสการยืม', 'เลขทะเบียน EMC', 'ชื่ออุปกรณ์', 'ผู้ยืม', 'ส่วนงาน / ห้อง', 'เบอร์โทรติดต่อ', 'สถานที่นำไปใช้',
      'วันที่ยืม', 'กำหนดคืน', 'วันที่คืนจริง', 'สถานะ', 'หมายเหตุ', 'ผู้บันทึก', 'บันทึกเมื่อ', 'อัปเดตล่าสุด'];
    var rows = list.map(function (l, i) {
      return [
        i + 1,
        l.id || '',
        l.emc || '',
        l.assetName || '',
        l.borrower || '',
        l.dept || '',
        l.phone || '',
        l.useLocation || '',
        isoToThaiSlash(l.borrowDate),
        isoToThaiSlash(l.dueDate),
        isoToThaiSlash(l.returnDate),
        loanStatusOf(l),
        l.note || '',
        l.actor || '',
        isoToThaiDateTime(l.createdAt),
        isoToThaiDateTime(l.updatedAt)
      ];
    });
    downloadCsv('EmcPay_ยืม-คืนอุปกรณ์_' + dateStampTH() + '.csv', header, rows);
    toast('ดาวน์โหลด CSV แล้ว ' + nf0(list.length) + ' รายการ (ตามตัวกรองที่เลือก)', 'success');
  }
  function recorder() {
    var v = ($('#fRecorder') && $('#fRecorder').value || '').trim();
    var stored = localStorage.getItem('rrj_recorder') || '';
    return v || stored || 'ไม่ระบุ';
  }
  function actorName() {
    if (state.me && (state.me.displayName || state.me.username)) return state.me.displayName || state.me.username;
    return recorder();
  }
  function currentRole() { return (state.me && state.me.role) || ''; }
  function canFull() { var r = currentRole(); return r === 'admin' || r === 'full'; }
  function isAdmin() { return currentRole() === 'admin'; }
  function roleLabel(role) { return (ROLE_META[role] && ROLE_META[role].label) || role || 'ไม่ระบุ'; }

  function isAuthError(code) { return code === 'BAD_PIN' || code === 'BAD_AUTH' || code === 'BAD_LOGIN'; }

  // ---------- API ----------
  // usePin = true ใช้เฉพาะตอนเข้าสู่ระบบ (ส่งรหัสผ่านครั้งเดียว) และตอนยืนยันก่อนลบ
  // ปกติทุกคำขอใช้ sessionToken ซึ่งหมดอายุได้และไม่ใช่รหัสผ่านจริง
  async function callApi(username, token, action, payload, usePin) {
    var body = Object.assign({ action: action }, payload || {});
    if (usePin) { body.authUser = username; body.pin = token; }
    else { body.sessionToken = token; }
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
      return await callApi('', state.secret, action, payload, false);
    } catch (e) {
      if (isAuthError(e.code)) logout(e.code === 'BAD_LOGIN' ? (e.message || 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่') : 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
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
    state.currentTv = '';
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
    if (state.secret) {
      try { callApi('', state.secret, 'logout', {}, false).catch(function () {}); } catch (e) {}
    }
    state.secret = '';
    state.username = '';
    state.me = null;
    state.expenses = []; state.assets = []; state.history = []; state.categories = []; state.plans = []; state.statuses = [];
    state.loans = []; state.users = [];
    state.tvItems = []; state.tvHistory = []; state.tvStatuses = TV_STATUS_FALLBACK.slice(); state.tvBuildings = [];
    state.tvFilters = { search: '', building: '', status: '', location: '', brand: '', dateFrom: '', dateTo: '' };
    state.tvLimit = PAGE_SIZE;
    sessionStorage.removeItem('rrj_secret');
    sessionStorage.removeItem('rrj_user');
    closeModal();
    showLogin(msg || '');
  }
  async function loginWithPassword(username, password) {
    var btn = $('#loginBtn');
    btn.disabled = true; btn.textContent = 'กำลังตรวจสอบ...';
    try {
      var data = await callApi(username, password, 'bootstrap', {}, true);
      if (!data.sessionToken) throw new Error('ไม่สามารถสร้างเซสชันเข้าสู่ระบบได้ กรุณาลองใหม่');
      state.username = String((data.me && data.me.username) || username || '').trim().toLowerCase();
      state.secret = data.sessionToken;
      sessionStorage.setItem('rrj_secret', state.secret);
      sessionStorage.setItem('rrj_user', state.username);
      applyBootstrap(data);
      $('#loginScreen').classList.add('hidden');
      $('#app').classList.remove('hidden');
      initAfterLogin();
      return true;
    } finally {
      btn.disabled = false; btn.textContent = 'เข้าสู่ระบบ';
    }
  }
  async function resumeSession() {
    var data = await callApi('', state.secret, 'bootstrap', {}, false);
    state.username = String((data.me && data.me.username) || state.username || '').trim().toLowerCase();
    sessionStorage.setItem('rrj_user', state.username);
    applyBootstrap(data);
    $('#loginScreen').classList.add('hidden');
    $('#app').classList.remove('hidden');
    initAfterLogin();
    return true;
  }

  function applyBootstrap(d) {
    state.me = d.me || null;
    state.expenses = d.expenses || [];
    state.assets = d.assets || [];
    state.history = d.history || [];
    state.categories = d.categories || [];
    state.plans = d.plans || [];
    state.statuses = d.statuses || [];
    state.meta = d.meta || {};
    state.loans = d.loans || [];
    state.users = d.users || [];
    state.tvItems = d.tvItems || [];
    state.tvHistory = d.tvHistory || [];
    state.tvStatuses = (state.meta && state.meta.tvStatuses) || TV_STATUS_FALLBACK.slice();
    state.tvBuildings = (state.meta && state.meta.tvBuildings) || [];
    applyRoleUI();
  }

  function applyRoleUI() {
    var full = canFull(), admin = isAdmin();
    $$('.nav-btn').forEach(function (b) {
      var page = b.getAttribute('data-page');
      var show = true;
      if (page === 'admin') show = admin;
      else if (page === 'loans') show = true;
      else show = full;
      b.classList.toggle('hidden', !show);
    });
    var sheetLink = $('#sheetLink');
    if (sheetLink) sheetLink.classList.toggle('hidden', !full);
    var chip = $('#recorderChip');
    if (chip) {
      if (state.me) {
        chip.textContent = (state.me.username || state.me.displayName) + ' • ' + (ROLE_META[state.me.role] ? ROLE_META[state.me.role].short : state.me.role);
        chip.title = 'ชื่อผู้ใช้: ' + state.me.username + ' • สิทธิ์: ' + roleLabel(state.me.role) + (state.me.displayName ? ' • ' + state.me.displayName : '');
      } else { chip.textContent = 'ผู้ใช้งาน'; }
    }
  }

  function initAfterLogin() {
    $('#sheetLink').href = state.meta.spreadsheetUrl || '#';
    var saved = localStorage.getItem('rrj_recorder') || '';
    if (saved && $('#fRecorder')) $('#fRecorder').value = saved;
    populateSelects();
    updateEmcPreview();
    populateLoanDatalist();
    state.loanFilters = { status: 'all', search: '', dateFrom: '', dateTo: '' };
    state.tvFilters = { search: '', building: '', status: '', location: '', brand: '', dateFrom: '', dateTo: '' };
    state.tvLimit = PAGE_SIZE;
    if ($('#expSuccess')) $('#expSuccess').classList.add('hidden');
    if ($('#userSuccess')) $('#userSuccess').classList.add('hidden');
    resetLoanForm();
    renderAll();
    showPage(canFull() ? 'dashboard' : 'loans');
    if (canFull()) updateRecorderChip();
  }

  async function loadData(showOverlay, overlayText) {
    if (showOverlay) showLoading(true, overlayText || 'กำลังโหลดข้อมูล...');
    try {
      var d = await api('bootstrap', {});
      applyBootstrap(d);
      populateSelects();
      populateLoanDatalist();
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

    populateTvFilterOptions();
  }
  function populateTvFilterOptions() {
    var tvStatuses = state.tvStatuses && state.tvStatuses.length ? state.tvStatuses : TV_STATUS_FALLBACK;
    state.tvFilters.status = setOptions($('#tvStatusFilter'), tvStatuses.map(function (s) { return { value: s, label: s }; }), 'ทุกสถานะ');
    var tvBuildings = state.tvBuildings.slice();
    state.tvItems.forEach(function (t) { if (t.building && tvBuildings.indexOf(t.building) < 0) tvBuildings.push(t.building); });
    var tvBuildingItems = tvBuildings.map(function (b) { return { value: b, label: b }; });
    if (state.tvItems.some(function (t) { return !t.building; })) tvBuildingItems.push({ value: '__blank__', label: 'ไม่ระบุอาคาร' });
    state.tvFilters.building = setOptions($('#tvBuildingFilter'), tvBuildingItems, 'ทุกอาคาร');
    var tvLocations = Array.from(new Set(state.tvItems.map(function (t) { return t.location || ''; }).filter(Boolean))).sort(function (a, b) { return a.localeCompare(b, 'th'); });
    state.tvFilters.location = setOptions($('#tvLocationFilter'), tvLocations.map(function (x) { return { value: x, label: x }; }), 'ทุกสถานที่');
    var tvBrands = Array.from(new Set(state.tvItems.map(function (t) { return t.brand || ''; }).filter(Boolean))).sort(function (a, b) { return a.localeCompare(b, 'th'); });
    state.tvFilters.brand = setOptions($('#tvBrandFilter'), tvBrands.map(function (x) { return { value: x, label: x }; }), 'ทุกรุ่น / ยี่ห้อ');
  }
  function populateLoanDatalist() {
    var list = $('#loanEmcList');
    if (!list) return;
    list.innerHTML = state.assets.slice().sort(function (a, b) { return a.emc < b.emc ? -1 : (a.emc > b.emc ? 1 : 0); }).map(function (a) {
      return '<option value="' + esc(a.emc) + '">' + esc(a.name + ' • ' + (a.status || 'ไม่ระบุ')) + '</option>';
    }).join('');
  }

  // ---------- Navigation ----------
  function showPage(name) {
    if (!canFull() && ['dashboard', 'expense', 'expenses', 'assets', 'tv', 'admin'].indexOf(name) >= 0) name = 'loans';
    if (name === 'admin' && !isAdmin()) name = 'dashboard';
    $$('.page').forEach(function (p) { p.classList.toggle('active', p.id === 'page-' + name); });
    $$('.nav-btn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-page') === name); });
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    if (name === 'dashboard') renderDashboard();
    if (name === 'tv') { populateTvFilterOptions(); renderTv(); }
    if (name === 'loans') { renderLoans(); populateLoanDatalist(); }
    if (name === 'admin') renderUsers();
  }

  function renderAll() {
    if (canFull()) {
      renderDashboard();
      renderExpenses();
      renderAssets();
      populateTvFilterOptions();
      renderTv();
    }
    renderLoans();
    if (isAdmin()) renderUsers();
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
      tabsHtml += '<button class="year-tab' + (state.dashYear === y ? ' active' : '') + '" data-dash-year="' + esc(y) + '">ปี ' + (Number(y) + 543) + '</button>';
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
    if (dateRangeProblem(f)) return [];
    var q = (f.search || '').trim().toLowerCase();
    var list = state.expenses.filter(function (e) {
      if (f.year && String(e.datePaid || '').slice(0, 4) !== f.year) return false;
      if (!inDateRange(e.datePaid, f.dateFrom, f.dateTo)) return false;
      if (f.category && e.category !== f.category) return false;
      if (f.plan && e.plan !== f.plan) return false;
      if (f.emc && e.emcStatus !== f.emc) return false;
      if (q) {
        var hay = [e.id, e.item, e.note, e.location, e.emc, e.category, e.plan, e.payer, e.receipt, e.recorder, e.oldPlan, e.oldWork, e.source].join(' ').toLowerCase();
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
    if ($('#expDateFrom').value !== f.dateFrom) $('#expDateFrom').value = f.dateFrom;
    if ($('#expDateTo').value !== f.dateTo) $('#expDateTo').value = f.dateTo;
    if ($('#expYearFilter').value !== f.year) $('#expYearFilter').value = f.year;
    if ($('#expCategoryFilter').value !== f.category) $('#expCategoryFilter').value = f.category;
    if ($('#expPlanFilter').value !== f.plan) $('#expPlanFilter').value = f.plan;
    if ($('#expEmcFilter').value !== f.emc) $('#expEmcFilter').value = f.emc;

    var badRange = dateRangeProblem(f);
    $('#expDateFrom').classList.toggle('invalid', badRange);
    $('#expDateTo').classList.toggle('invalid', badRange);

    var list = filteredExpenses();
    var total = list.reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
    $('#expListSub').textContent = 'แสดง ' + nf0(list.length) + ' รายการ • ยอดจ่ายจริงรวม ' + nf2(total) + ' บาท';
    setCsvState('#expCsvBtn', '#expCsvCount', list.length);
    setFilterHint('#expFilterHint', badRange, badRange
      ? 'วันที่จ่าย "จาก" ต้องไม่หลังวันที่ "ถึง" กรุณาปรับวันที่ใหม่'
      : 'ดาวน์โหลด CSV จะได้เฉพาะรายการที่ตรงกับตัวกรองด้านบน เปิดไฟล์ใน Excel ได้ทันที');

    var rows = list.slice(0, state.expLimit).map(function (e) {
      var sub = '';
      if (e.location) sub += '<div class="row-sub">สถานที่: ' + esc(e.location) + '</div>';
      if (e.source) sub += '<div class="row-sub italic">' + esc(e.source) + '</div>';
      else if (e.note) sub += '<div class="row-sub">' + esc(e.note) + '</div>';
      var action = '';
      if (e.emcStatus === 'รอออกเลข') {
        action = '<button class="btn btn-primary btn-sm" data-issue-emc="' + esc(e.id) + '">ออกเลข EMC</button> ';
      }
      action += '<button type="button" class="btn btn-mini danger" data-delete-expense="' + esc(e.id) + '" aria-label="ลบรายการ ' + esc(e.id) + '">ลบ</button>';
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
    if (dateRangeProblem(f)) return [];
    var q = (f.search || '').trim().toLowerCase();
    return state.assets.filter(function (a) {
      if (f.status && a.status !== f.status) return false;
      if (f.dept && (a.dept || 'ไม่ระบุ') !== f.dept) return false;
      if (!inDateRange(a.dateGot, f.dateFrom, f.dateTo)) return false;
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
    if ($('#assetDateFrom').value !== f.dateFrom) $('#assetDateFrom').value = f.dateFrom;
    if ($('#assetDateTo').value !== f.dateTo) $('#assetDateTo').value = f.dateTo;
    if ($('#assetStatusFilter').value !== f.status) $('#assetStatusFilter').value = f.status;
    if ($('#assetDeptFilter').value !== f.dept) $('#assetDeptFilter').value = f.dept;

    var badRange = dateRangeProblem(f);
    $('#assetDateFrom').classList.toggle('invalid', badRange);
    $('#assetDateTo').classList.toggle('invalid', badRange);

    renderAssetStatusChips();
    var list = filteredAssets();
    $('#assetListSub').textContent = 'แสดง ' + nf0(list.length) + ' จากทั้งหมด ' + nf0(state.assets.length) + ' รายการ';
    setCsvState('#assetCsvBtn', '#assetCsvCount', list.length);
    setFilterHint('#assetFilterHint', badRange, badRange
      ? 'วันที่ได้รับ "จาก" ต้องไม่หลังวันที่ "ถึง" กรุณาปรับวันที่ใหม่'
      : 'วันที่ได้รับมีข้อมูล ' + nf0(countDated(state.assets, 'dateGot')) + ' จาก ' + nf0(state.assets.length) + ' รายการ • ดาวน์โหลด CSV ตามตัวกรองด้านบน');

    var rows = list.slice(0, state.assetLimit).map(function (a) {
      var sub = a.qual ? '<div class="row-sub">' + esc(a.qual) + '</div>' : '';
      return '<tr>' +
        '<td class="nowrap"><span class="emc-tag">' + esc(a.emc) + '</span></td>' +
        '<td><div class="row-main">' + esc(a.name) + '</div>' + sub + '</td>' +
        '<td>' + esc(a.dept || '—') + '</td>' +
        '<td>' + esc(a.location || '—') + '</td>' +
        '<td>' + esc(a.owner || '—') + '</td>' +
        '<td>' + statusBadge(a.status) + '</td>' +
        '<td class="nowrap"><button class="btn btn-mini" data-asset-open="' + esc(a.emc) + '">ดู / เปลี่ยนสถานะ</button> ' +
        '<button type="button" class="btn btn-mini danger" data-delete-asset="' + esc(a.emc) + '" aria-label="ลบครุภัณฑ์ ' + esc(a.emc) + '">ลบ</button></td></tr>';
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

    var isBorrowed = a.status === 'ยืมอยู่';
    var statusOptions = state.statuses.filter(function (s) { return s !== 'ยืมอยู่'; }).map(function (s) {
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
      '<div class="detail-item"><div class="detail-label">ผู้รับผิดชอบ</div><div class="detail-value">' + esc(a.owner || '—') + '</div></div>' +
      '<div class="detail-item"><div class="detail-label">วันที่ได้มา / ขึ้นทะเบียน</div><div class="detail-value">' + thaiDate(a.dateGot) + '</div></div>' +
      '<div class="detail-item full"><div class="detail-label">สถานที่ (แก้ไขได้)</div>' +
      '<form id="assetLocationForm" class="inline-edit" novalidate>' +
      '<input id="assetLocationInput" type="text" maxlength="200" value="' + esc(a.location || '') + '" placeholder="ระบุสถานที่ เช่น ห้องศูนย์สื่อ อาคาร 2" aria-label="สถานที่ของครุภัณฑ์" />' +
      '<button type="submit" id="saveAssetLocationBtn" class="btn btn-primary btn-sm">บันทึกสถานที่</button>' +
      '</form></div>' +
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
      (isBorrowed
        ? '<div class="info-callout">ครุภัณฑ์นี้กำลังถูกยืมอยู่ กรุณาบันทึกคืนได้ที่หน้า <b>ยืม–คืนอุปกรณ์</b> เมื่อรับคืนแล้วสถานะจะกลับเป็น <b>ปกติ</b> โดยอัตโนมัติ</div>'
        : '<form id="assetStatusForm" class="status-form" novalidate>' +
          '<div class="status-form-grid">' +
          '<div class="field"><label for="newStatus">สถานะใหม่ <span class="req">*</span></label><select id="newStatus">' + statusOptions + '</select></div>' +
          '<div class="field"><label for="statusActor">ผู้เปลี่ยนสถานะ</label><input id="statusActor" type="text" maxlength="100" value="' + esc(actorName()) + '" placeholder="ชื่อผู้เปลี่ยน" /></div>' +
          '<div class="field" id="disposeDateField"><label for="disposeDate">วันที่จำหน่าย</label><input id="disposeDate" type="date" value="' + todayISO() + '" /></div>' +
          '<div class="field span-2" id="statusNoteField"><label for="statusNote" id="statusNoteLabel">หมายเหตุการเปลี่ยนสถานะ</label><textarea id="statusNote" rows="2" maxlength="500" placeholder="ระบุเหตุผลหรือรายละเอียด (ไม่บังคับ)"></textarea></div>' +
          '</div>' +
          '<div class="form-actions"><button type="submit" id="saveStatusBtn" class="btn btn-primary btn-sm">ยืนยันเปลี่ยนสถานะ</button>' +
          '<span class="row-sub">ทุกการเปลี่ยนสถานะจะถูกบันทึกในประวัติ</span></div>' +
          '</form>') + '</div>' +

      '<div class="modal-section"><h4>ประวัติสถานะ</h4><div class="timeline">' + histHtml + '</div></div>' +
      '</div></div></div>';

    $('#modalRoot').innerHTML = html;
    var overlay = $('[data-modal-overlay]', $('#modalRoot'));
    $('[data-close-modal]', $('#modalRoot')).addEventListener('click', closeModal);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeModal(); });

    var locForm = $('#assetLocationForm');
    if (locForm) {
      locForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        var input = $('#assetLocationInput');
        var locBtn = $('#saveAssetLocationBtn');
        var location = input.value.trim();
        locBtn.disabled = true; locBtn.textContent = 'กำลังบันทึก...';
        try {
          var locRes = await api('updateAssetLocation', { emc: emc, location: location, actor: actorName() });
          toast(locRes.message || 'บันทึกสถานที่แล้ว', 'success');
          await loadData(false);
          openAssetModal(emc, 'บันทึกสถานที่แล้ว: ' + (location || 'ล้างสถานที่'));
        } catch (e) {
          if (!isAuthError(e.code)) toast(e.message || 'บันทึกสถานที่ไม่สำเร็จ', 'error');
          locBtn.disabled = false; locBtn.textContent = 'บันทึกสถานที่';
        }
      });
    }

    if (!isBorrowed) {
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
        var actor = $('#statusActor').value.trim() || actorName();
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
        var stBtn = $('#saveStatusBtn');
        stBtn.disabled = true; stBtn.textContent = 'กำลังบันทึก...';
        try {
          var res = await api('updateAssetStatus', payload);
          if (actor && actor !== 'ไม่ระบุ') { localStorage.setItem('rrj_recorder', actor); }
          toast(res.message || 'เปลี่ยนสถานะแล้ว', 'success');
          await loadData(false);
          openAssetModal(emc, res.message || 'บันทึกการเปลี่ยนสถานะแล้ว');
        } catch (e) {
          if (!isAuthError(e.code)) toast(e.message || 'เปลี่ยนสถานะไม่สำเร็จ', 'error');
          stBtn.disabled = false; stBtn.textContent = 'ยืนยันเปลี่ยนสถานะ';
        }
      });
    }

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

  // ---------- TV Registry ----------
  function tvStatusBadge(st) {
    var meta = TV_STATUS_META[st] || { cls: 's-light' };
    return '<span class="badge ' + meta.cls + '">' + esc(st || 'ไม่ระบุ') + '</span>';
  }
  function findTv(code) {
    var target = String(code || '').toUpperCase();
    for (var i = 0; i < state.tvItems.length; i++) if (String(state.tvItems[i].tv || '').toUpperCase() === target) return state.tvItems[i];
    return null;
  }
  function filteredTvItems() {
    var f = state.tvFilters;
    if (dateRangeProblem(f)) return [];
    var q = (f.search || '').trim().toLowerCase();
    return state.tvItems.filter(function (t) {
      if (f.building === '__blank__') { if (t.building) return false; }
      else if (f.building && (t.building || '') !== f.building) return false;
      if (f.status && t.status !== f.status) return false;
      if (f.location && (t.location || '') !== f.location) return false;
      if (f.brand && (t.brand || '') !== f.brand) return false;
      if (!inDateRange(t.startDate, f.dateFrom, f.dateTo)) return false;
      if (q) {
        var hay = [t.tv, t.room, t.building, t.location, t.brand, t.status, t.remark, t.startOriginal, t.endOriginal].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function renderTvSummary() {
    var wrap = $('#tvStatusSummary');
    if (!wrap) return;
    var statuses = state.tvStatuses && state.tvStatuses.length ? state.tvStatuses : TV_STATUS_FALLBACK;
    var counts = {};
    state.tvItems.forEach(function (t) { counts[t.status] = (counts[t.status] || 0) + 1; });
    var html = '<button type="button" class="tv-stat-card' + (!state.tvFilters.status ? ' active' : '') + '" data-tv-status-pick="" style="border-top-color:#1e5f8a">' +
      '<span class="tv-stat-label">ทั้งหมด</span><span class="tv-stat-value">' + nf0(state.tvItems.length) + '</span><span class="tv-stat-note">เครื่องในทะเบียน</span></button>';
    statuses.forEach(function (s) {
      var meta = TV_STATUS_META[s] || { color: '#94a3b8' };
      html += '<button type="button" class="tv-stat-card' + (state.tvFilters.status === s ? ' active' : '') + '" data-tv-status-pick="' + esc(s) + '" style="border-top-color:' + meta.color + '">' +
        '<span class="tv-stat-label"><span class="legend-dot" style="background:' + meta.color + '"></span>' + esc(s) + '</span>' +
        '<span class="tv-stat-value">' + nf0(counts[s] || 0) + '</span><span class="tv-stat-note">เครื่อง</span></button>';
    });
    wrap.innerHTML = html;

    // สรุปแยกอาคาร
    var groups = {};
    state.tvItems.forEach(function (t) {
      var key = t.building || '__blank__';
      if (!groups[key]) groups[key] = { total: 0, byStatus: {} };
      groups[key].total++;
      groups[key].byStatus[t.status] = (groups[key].byStatus[t.status] || 0) + 1;
    });
    var order = state.tvBuildings.slice();
    Object.keys(groups).forEach(function (k) { if (k !== '__blank__' && order.indexOf(k) < 0) order.push(k); });
    if (groups.__blank__) order.push('__blank__');
    var total = state.tvItems.length || 1;
    var bHtml = order.filter(function (k) { return groups[k]; }).map(function (k) {
      var g = groups[k];
      var label = k === '__blank__' ? 'ไม่ระบุอาคาร' : k;
      var pct = Math.max(2, Math.round(g.total / total * 100));
      var parts = statuses.filter(function (s) { return g.byStatus[s]; }).map(function (s) {
        var meta = TV_STATUS_META[s] || { color: '#94a3b8' };
        return '<span class="tv-bstat"><span class="legend-dot" style="background:' + meta.color + '"></span>' + esc(s) + ' <b>' + nf0(g.byStatus[s]) + '</b></span>';
      }).join('');
      return '<button type="button" class="tv-building-row' + (state.tvFilters.building === k ? ' active' : '') + '" data-tv-building-pick="' + esc(k) + '">' +
        '<div class="tv-building-top"><span class="tv-building-name">' + esc(label) + '</span><span class="tv-building-total">' + nf0(g.total) + ' เครื่อง</span></div>' +
        '<div class="tv-building-track"><span style="width:' + pct + '%"></span></div>' +
        '<div class="tv-building-parts">' + parts + '</div></button>';
    }).join('');
    $('#tvBuildingSummary').innerHTML = bHtml || '<div class="cell-muted">ยังไม่มีข้อมูล</div>';
    var buildingCount = order.filter(function (k) { return k !== '__blank__' && groups[k]; }).length;
    $('#tvBuildingCountLabel').textContent = nf0(buildingCount) + ' อาคาร • ' + nf0(state.tvItems.length) + ' เครื่อง';
  }

  function tvHistoryHtml(h) {
    var actionCls = h.action === 'ลบ' ? 's-danger' : (h.action === 'เพิ่ม' ? 's-ok' : (h.action === 'นำเข้า' ? 's-light' : 's-warn'));
    var change = '';
    if (h.from || h.to) {
      change = '<div class="tl-note tv-hist-change">' +
        (h.from ? '<span class="tv-hist-old">' + esc(h.from) + '</span>' : '') +
        (h.from && h.to ? ' → ' : '') +
        (h.to ? '<span class="tv-hist-new">' + esc(h.to) + '</span>' : '') + '</div>';
    }
    return '<div class="tl-item"><div class="tl-top"><span class="tl-date">' + thaiDate(h.at) + '</span>' +
      '<span class="badge ' + actionCls + '">' + esc(h.action) + '</span>' +
      (h.detail ? '<span class="tv-hist-detail">' + esc(h.detail) + '</span>' : '') + '</div>' +
      change + (h.actor ? '<div class="tl-actor">โดย ' + esc(h.actor) + '</div>' : '') + '</div>';
  }

  function renderTv() {
    var body = $('#tvBody');
    if (!body) return;
    var ready = !!(state.meta && state.meta.tvReady);
    $('#tvSetupNotice').classList.toggle('hidden', ready);
    var sl = $('#tvSheetLink');
    if (sl) {
      var url = (state.meta && state.meta.tvSheetUrl) || '';
      sl.href = url || '#';
      sl.classList.toggle('hidden', !url);
    }
    var f = state.tvFilters;
    if ($('#tvSearch').value !== f.search) $('#tvSearch').value = f.search;
    if ($('#tvDateFrom').value !== f.dateFrom) $('#tvDateFrom').value = f.dateFrom;
    if ($('#tvDateTo').value !== f.dateTo) $('#tvDateTo').value = f.dateTo;
    if ($('#tvBuildingFilter').value !== f.building) $('#tvBuildingFilter').value = f.building;
    if ($('#tvStatusFilter').value !== f.status) $('#tvStatusFilter').value = f.status;
    if ($('#tvLocationFilter').value !== f.location) $('#tvLocationFilter').value = f.location;
    if ($('#tvBrandFilter').value !== f.brand) $('#tvBrandFilter').value = f.brand;

    var badRange = dateRangeProblem(f);
    $('#tvDateFrom').classList.toggle('invalid', badRange);
    $('#tvDateTo').classList.toggle('invalid', badRange);

    renderTvSummary();
    var list = filteredTvItems();
    $('#tvListSub').textContent = ready ? 'แสดง ' + nf0(list.length) + ' จากทั้งหมด ' + nf0(state.tvItems.length) + ' เครื่อง' : 'ยังไม่มีข้อมูลทะเบียน TV';
    setCsvState('#tvCsvBtn', '#tvCsvCount', list.length);
    setFilterHint('#tvFilterHint', badRange, badRange
      ? 'วันที่เริ่มใช้ "จาก" ต้องไม่หลังวันที่ "ถึง" กรุณาปรับวันที่ใหม่'
      : 'วันที่เริ่มใช้มีข้อมูล ' + nf0(countDated(state.tvItems, 'startDate')) + ' จาก ' + nf0(state.tvItems.length) + ' เครื่อง • ดาวน์โหลด CSV ตามตัวกรองด้านบน');
    var rows = list.slice(0, state.tvLimit).map(function (t) {
      return '<tr>' +
        '<td class="nowrap"><span class="emc-tag tv-code-tag">' + esc(t.tv) + '</span></td>' +
        '<td>' + (t.room ? esc(t.room) : '<span class="cell-muted">—</span>') + '</td>' +
        '<td>' + esc(t.building || 'ไม่ระบุอาคาร') + '</td>' +
        '<td>' + (t.location ? esc(t.location) : '<span class="cell-muted">—</span>') + '</td>' +
        '<td>' + (t.brand ? esc(t.brand) : '<span class="cell-muted">—</span>') + '</td>' +
        '<td>' + tvStatusBadge(t.status) + '</td>' +
        '<td class="nowrap"><button type="button" class="btn btn-mini" data-tv-open="' + esc(t.tv) + '">ดู / แก้ไข</button> ' +
        '<button type="button" class="btn btn-mini danger" data-delete-tv="' + esc(t.tv) + '" aria-label="ลบครุภัณฑ์ TV ' + esc(t.tv) + '">ลบ</button></td></tr>';
    }).join('');
    body.innerHTML = rows;
    var empty = $('#tvEmpty');
    empty.classList.toggle('hidden', list.length > 0);
    empty.textContent = ready ? 'ไม่พบครุภัณฑ์ TV ที่ตรงกับตัวกรอง' : 'ยังไม่มีข้อมูลทะเบียน TV กรุณาให้ผู้ดูแลระบบเปิดใช้งานก่อน';
    $('#tvLoadMore').classList.toggle('hidden', list.length <= state.tvLimit);
  }

  function openTvModal(code, flash) {
    var isNew = !code;
    var t = isNew ? {
      tv: '', room: '', building: '', location: '', brand: '', startOriginal: '', startDate: '',
      endOriginal: '', endDate: '', status: 'ใช้งาน', remark: '', addedAt: '', updatedAt: '', updatedBy: ''
    } : findTv(code);
    if (!isNew && !t) { toast('ไม่พบรายการครุภัณฑ์ TV นี้', 'error'); return; }
    state.currentTv = isNew ? '' : t.tv;
    state.modalFlash = flash || '';

    var previewCode = isNew ? ((state.meta && state.meta.nextTv) || 'รันอัตโนมัติ') : t.tv;
    var statuses = state.tvStatuses && state.tvStatuses.length ? state.tvStatuses : TV_STATUS_FALLBACK;
    var statusOptions = statuses.map(function (s) {
      return '<option value="' + esc(s) + '"' + (s === t.status ? ' selected' : '') + '>' + esc(s) + '</option>';
    }).join('');
    var buildings = state.tvBuildings.slice();
    if (t.building && buildings.indexOf(t.building) < 0) buildings.push(t.building);
    var buildingOptions = buildings.map(function (b) { return '<option value="' + esc(b) + '"></option>'; }).join('');
    var hist = isNew ? [] : state.tvHistory.filter(function (h) { return h.tv === t.tv; }).slice().reverse();
    var histHtml = hist.length ? hist.map(tvHistoryHtml).join('') : '<div class="cell-muted">ยังไม่มีประวัติ</div>';
    var codeBlock = isNew
      ? '<div class="field"><label>รหัส TV</label><div class="tv-code-preview">' + esc(previewCode) + '</div><div class="row-sub">ระบบจะรันรหัสให้อัตโนมัติและไม่นำรหัสเดิมกลับมาใช้</div></div>'
      : '<div class="field"><label>รหัส TV (แก้ไขไม่ได้)</label><div class="tv-code-preview">' + esc(t.tv) + '</div></div>';

    var html =
      '<div class="modal-overlay" data-tv-overlay>' +
      '<div class="modal tv-modal" role="dialog" aria-modal="true" aria-label="' + (isNew ? 'เพิ่มครุภัณฑ์ TV ใหม่' : 'รายละเอียดครุภัณฑ์ TV ' + esc(t.tv)) + '">' +
      '<div class="modal-head"><div>' + (isNew ? '<div style="margin-bottom:6px"><span class="badge s-ok">เพิ่มครุภัณฑ์ TV</span></div>' : '<div style="margin-bottom:6px">' + tvStatusBadge(t.status) + '</div>') +
      '<h3>' + (isNew ? 'เพิ่มเครื่องใหม่' : esc(t.tv)) + (t.brand ? ' • ' + esc(t.brand) : '') + '</h3>' +
      '<p class="modal-sub">' + (isNew ? 'รหัสที่จะได้: ' + esc(previewCode) : 'ทะเบียนครุภัณฑ์ TV • นำเข้าจากชีต รวม') + '</p></div>' +
      '<button class="modal-close" type="button" data-close-tv-modal aria-label="ปิด">×</button></div>' +
      '<div class="modal-body">' +
      (state.modalFlash ? '<div class="flash">' + esc(state.modalFlash) + '</div>' : '') +
      '<div class="modal-section"><h4>ข้อมูลครุภัณฑ์ TV</h4>' +
      '<form id="tvEditForm" class="tv-edit-form" novalidate>' +
      '<div class="tv-edit-grid">' +
      codeBlock +
      '<div class="field"><label for="tvEditStatus">สถานะ <span class="req">*</span></label><select id="tvEditStatus">' + statusOptions + '</select></div>' +
      '<div class="field"><label for="tvEditRoom">เลขห้อง</label><input id="tvEditRoom" type="text" maxlength="80" value="' + esc(t.room || '') + '" placeholder="เช่น B2-03-02" /></div>' +
      '<div class="field"><label for="tvEditBuilding">อาคาร</label><input id="tvEditBuilding" type="text" maxlength="120" list="tvBuildingListModal" value="' + esc(t.building || '') + '" placeholder="เลือกหรือพิมพ์ชื่ออาคาร" /><datalist id="tvBuildingListModal">' + buildingOptions + '</datalist></div>' +
      '<div class="field"><label for="tvEditLocation">สถานที่</label><input id="tvEditLocation" type="text" maxlength="200" value="' + esc(t.location || '') + '" placeholder="เช่น ห้องเรียน ม.1/1" /></div>' +
      '<div class="field"><label for="tvEditBrand">รุ่น / ยี่ห้อ</label><input id="tvEditBrand" type="text" maxlength="300" value="' + esc(t.brand || '') + '" placeholder="เช่น LG 55UK6320PTE (55 นิ้ว)" /></div>' +
      '<div class="field"><label for="tvEditStartOriginal">วันที่เริ่มใช้ (ข้อมูลเดิม)</label><input id="tvEditStartOriginal" type="text" maxlength="160" value="' + esc(t.startOriginal || '') + '" placeholder="ตามที่ปรากฏในต้นฉบับ" /></div>' +
      '<div class="field"><label for="tvEditStartDate">วันที่เริ่มใช้ (มาตรฐาน)</label><input id="tvEditStartDate" type="date" value="' + esc(t.startDate || '') + '" /></div>' +
      '<div class="field"><label for="tvEditEndOriginal">วันที่สิ้นสุด / จำหน่าย (ข้อมูลเดิม)</label><input id="tvEditEndOriginal" type="text" maxlength="200" value="' + esc(t.endOriginal || '') + '" placeholder="เช่น จำหน่าย (25/10/65)" /></div>' +
      '<div class="field"><label for="tvEditEndDate">วันที่สิ้นสุด (มาตรฐาน)</label><input id="tvEditEndDate" type="date" value="' + esc(t.endDate || '') + '" /></div>' +
      '<div class="field full"><label for="tvEditRemark">หมายเหตุ</label><textarea id="tvEditRemark" rows="3" maxlength="1000" placeholder="รายละเอียดการซ่อม การย้าย หรือหมายเหตุอื่น ๆ">' + esc(t.remark || '') + '</textarea></div>' +
      '</div>' +
      '<div class="form-actions tv-edit-actions"><button type="submit" id="tvSaveTvBtn" class="btn btn-primary">' + (isNew ? 'เพิ่มครุภัณฑ์ TV' : 'บันทึกการแก้ไข') + '</button>' +
      '<button type="button" class="btn btn-ghost" data-close-tv-modal>ยกเลิก</button>' +
      (!isNew ? '<button type="button" class="btn btn-danger btn-sm" id="tvDeleteFromModal">ลบครุภัณฑ์นี้</button>' : '') +
      '</div></form></div>' +
      (!isNew ? '<div class="modal-section"><h4>ประวัติการแก้ไข</h4><div class="timeline">' + histHtml + '</div></div>' : '') +
      '</div></div></div>';
    $('#modalRoot').innerHTML = html;
    var overlay = $('[data-tv-overlay]', $('#modalRoot'));
    $$('[data-close-tv-modal]', $('#modalRoot')).forEach(function (b) { b.addEventListener('click', closeModal); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeModal(); });

    $('#tvEditForm').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var payload = {
        room: $('#tvEditRoom').value.trim(), building: $('#tvEditBuilding').value.trim(),
        location: $('#tvEditLocation').value.trim(), brand: $('#tvEditBrand').value.trim(),
        startOriginal: $('#tvEditStartOriginal').value.trim(), startDate: $('#tvEditStartDate').value,
        endOriginal: $('#tvEditEndOriginal').value.trim(), endDate: $('#tvEditEndDate').value,
        status: $('#tvEditStatus').value, remark: $('#tvEditRemark').value.trim()
      };
      var btn = $('#tvSaveTvBtn');
      btn.disabled = true; btn.textContent = isNew ? 'กำลังเพิ่ม...' : 'กำลังบันทึก...';
      try {
        var res = isNew ? await api('createTv', payload) : await api('updateTv', Object.assign({ tv: t.tv }, payload));
        await loadData(false);
        var savedCode = (res.tv && res.tv.tv) || (isNew ? '' : t.tv);
        if (savedCode) {
          toast(res.message || 'บันทึกแล้ว', 'success');
          openTvModal(savedCode, res.message || 'บันทึกแล้ว');
        } else {
          closeModal();
          toast(res.message || 'บันทึกแล้ว', 'success');
        }
      } catch (e) {
        if (!isAuthError(e.code)) toast(e.message || 'บันทึกข้อมูลไม่สำเร็จ', 'error');
        btn.disabled = false; btn.textContent = isNew ? 'เพิ่มครุภัณฑ์ TV' : 'บันทึกการแก้ไข';
      }
    });
    var fromModal = $('#tvDeleteFromModal');
    if (fromModal) fromModal.addEventListener('click', function () { openDeleteTvModal(t.tv); });
  }

  function openDeleteTvModal(code) {
    var t = findTv(code);
    if (!t) { toast('ไม่พบครุภัณฑ์ TV นี้', 'error'); return; }
    var info = '<b>' + esc(t.tv) + '</b> • ' + esc(t.brand || 'ไม่ระบุรุ่น / ยี่ห้อ') +
      '<br>สถานะ: ' + tvStatusBadge(t.status) + ' • อาคาร: ' + esc(t.building || 'ไม่ระบุอาคาร') + ' • สถานที่: ' + esc(t.location || '—') +
      '<br><span style="color:#92400e">ข้อมูลเดิมจะถูกคัดลอกเก็บไว้ในแท็บ “รายการที่ลบ TV” ใน Google Sheet ทะเบียนครุภัณฑ์ TV</span>';
    openDeleteModal({
      action: 'deleteTv', payload: { tv: t.tv }, title: 'ลบครุภัณฑ์ TV ออกจากทะเบียน',
      subtitle: t.tv + ' • ' + (t.brand || 'ไม่ระบุรุ่น'),
      infoHtml: info,
      warning: 'ลบออกจากรายการหลัก • เก็บสำเนาข้อมูลเดิมไว้ในรายการที่ลบ TV • รหัส TV นี้จะไม่ถูกนำกลับมาใช้',
      confirmLabel: 'ยืนยันลบครุภัณฑ์ TV'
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
    applyRoleUI();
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
      location: $('#fLocation') ? $('#fLocation').value.trim() : '',
      note: $('#fNote').value.trim(), recorder: rec, actor: rec
    };
    localStorage.setItem('rrj_recorder', rec);
    updateRecorderChip();

    $('#expSuccess').classList.add('hidden');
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

  // ---------- Loans ----------
  function loanStatusOf(loan) {
    if (loan.status === 'คืนแล้ว') return 'คืนแล้ว';
    if (loan.dueDate && loan.dueDate < todayISO()) return 'เกินกำหนด';
    return 'ยืมอยู่';
  }
  function loanBadge(loan) {
    var st = loanStatusOf(loan);
    var cls = st === 'คืนแล้ว' ? 's-ok' : (st === 'เกินกำหนด' ? 's-danger' : 's-warn');
    return '<span class="badge ' + cls + '">' + esc(st) + '</span>';
  }
  function findLoan(id) {
    for (var i = 0; i < state.loans.length; i++) if (state.loans[i].id === id) return state.loans[i];
    return null;
  }
  function filteredLoans() {
    var f = state.loanFilters;
    var q = (f.search || '').trim().toLowerCase();
    var list = state.loans.filter(function (l) {
      var st = loanStatusOf(l);
      if (f.status && f.status !== 'all' && st !== f.status) return false;
      if (!inDateRange(l.borrowDate, f.dateFrom, f.dateTo)) return false;
      if (q) {
        var hay = [l.id, l.emc, l.assetName, l.borrower, l.dept, l.phone, l.useLocation, l.note, l.actor, st].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      var aa = a.status === 'ยืมอยู่' ? 0 : 1, bb = b.status === 'ยืมอยู่' ? 0 : 1;
      if (aa !== bb) return aa - bb;
      if (a.borrowDate !== b.borrowDate) return a.borrowDate < b.borrowDate ? 1 : -1;
      return a.id < b.id ? 1 : -1;
    });
    return list;
  }
  function renderLoans() {
    if (!$('#loanBody')) return;
    var active = 0, overdue = 0, returned = 0;
    var counts = { all: state.loans.length, 'ยืมอยู่': 0, 'เกินกำหนด': 0, 'คืนแล้ว': 0 };
    state.loans.forEach(function (l) {
      var st = loanStatusOf(l);
      counts[st] = (counts[st] || 0) + 1;
      if (st === 'คืนแล้ว') returned++;
      else { active++; if (st === 'เกินกำหนด') overdue++; }
    });
    var available = state.assets.filter(function (a) { return a.status === 'ปกติ'; }).length;
    $('#loanStatActive').textContent = nf0(active);
    $('#loanStatOverdue').textContent = nf0(overdue);
    $('#loanStatReturned').textContent = nf0(returned);
    $('#loanStatAvailable').textContent = nf0(available);

    var defs = [{ key: 'all', label: 'ทั้งหมด' }, { key: 'ยืมอยู่', label: 'ยืมอยู่' }, { key: 'เกินกำหนด', label: 'เกินกำหนด' }, { key: 'คืนแล้ว', label: 'คืนแล้ว' }];
    $('#loanStatusChips').innerHTML = defs.map(function (d) {
      return '<button type="button" class="chip' + (state.loanFilters.status === d.key ? ' active' : '') + '" data-loan-chip="' + esc(d.key) + '">' + esc(d.label) + ' <b>' + nf0(counts[d.key] || 0) + '</b></button>';
    }).join('');
    var f = state.loanFilters;
    var searchEl = $('#loanSearch');
    if (searchEl && searchEl.value !== f.search) searchEl.value = f.search;
    if ($('#loanDateFrom') && $('#loanDateFrom').value !== f.dateFrom) $('#loanDateFrom').value = f.dateFrom;
    if ($('#loanDateTo') && $('#loanDateTo').value !== f.dateTo) $('#loanDateTo').value = f.dateTo;
    var loanBadRange = dateRangeProblem(f);
    $('#loanDateFrom').classList.toggle('invalid', loanBadRange);
    $('#loanDateTo').classList.toggle('invalid', loanBadRange);

    var list = filteredLoans();
    var activeVisible = list.filter(function (l) { return l.status === 'ยืมอยู่'; }).length;
    $('#loanListSub').textContent = 'แสดง ' + nf0(list.length) + ' รายการ • กำลังยืมอยู่ ' + nf0(activeVisible) + ' รายการ';
    setCsvState('#loanCsvBtn', '#loanCsvCount', list.length);
    setFilterHint('#loanFilterHint', loanBadRange, loanBadRange
      ? 'วันที่ยืม "จาก" ต้องไม่หลังวันที่ "ถึง" กรุณาปรับวันที่ใหม่'
      : 'วันที่ยืมมีข้อมูล ' + nf0(countDated(state.loans, 'borrowDate')) + ' จาก ' + nf0(state.loans.length) + ' รายการ • ดาวน์โหลด CSV ตามตัวกรองด้านบน');
    var rows = list.map(function (l) {
      var noteHtml = l.note ? '<div class="row-sub">' + esc(l.note) + '</div>' : '';
      var contact = [];
      if (l.dept) contact.push(esc(l.dept));
      if (l.phone) contact.push(esc(l.phone));
      var action = l.status === 'ยืมอยู่'
        ? '<button type="button" class="btn btn-primary btn-sm" data-return-loan="' + esc(l.id) + '">บันทึกคืน</button>'
        : '<span class="cell-muted">—</span>';
      return '<tr>' +
        '<td class="nowrap"><div class="row-main">' + esc(l.id) + '</div>' + (l.createdAt ? '<div class="row-sub">' + thaiDate(l.createdAt) + '</div>' : '') + '</td>' +
        '<td><span class="emc-tag">' + esc(l.emc) + '</span><div class="row-sub">' + esc(l.assetName || '—') + '</div></td>' +
        '<td><div class="row-main">' + esc(l.borrower) + '</div>' + (contact.length ? '<div class="row-sub">' + contact.join(' • ') + '</div>' : '') + noteHtml + '</td>' +
        '<td>' + esc(l.useLocation || '—') + '</td>' +
        '<td class="date-cell">' + thaiDate(l.borrowDate) + '</td>' +
        '<td class="date-cell">' + (l.dueDate ? thaiDate(l.dueDate) : '—') + '</td>' +
        '<td class="date-cell">' + (l.returnDate ? thaiDate(l.returnDate) : '—') + '</td>' +
        '<td>' + loanBadge(l) + '</td>' +
        '<td class="nowrap">' + action + '</td></tr>';
    }).join('');
    $('#loanBody').innerHTML = rows;
    $('#loanEmpty').classList.toggle('hidden', list.length > 0);
  }
  function findAssetByEmcLoose(raw) {
    var emc = String(raw || '').trim().toUpperCase();
    if (!emc) return null;
    for (var i = 0; i < state.assets.length; i++) if (state.assets[i].emc === emc) return state.assets[i];
    return null;
  }
  function renderLoanAssetInfo() {
    var box = $('#loanAssetInfo');
    if (!box) return;
    var raw = $('#loanEmc') ? $('#loanEmc').value : '';
    if (!String(raw || '').trim()) {
      box.className = 'asset-pick';
      box.textContent = 'เลือกเลข EMC เพื่อดูชื่ออุปกรณ์และสถานะ';
      return;
    }
    var a = findAssetByEmcLoose(raw);
    if (!a) {
      box.className = 'asset-pick bad';
      box.innerHTML = 'ไม่พบเลขทะเบียน EMC นี้ในทะเบียนครุภัณฑ์';
      return;
    }
    var ok = a.status === 'ปกติ';
    box.className = 'asset-pick ' + (ok ? 'ok' : 'bad');
    var meta = [a.dept, a.location, a.owner].filter(Boolean).map(esc).join(' • ');
    box.innerHTML = '<b>' + esc(a.name) + '</b> ' + statusBadge(a.status) +
      (meta ? '<div class="row-sub">' + meta + '</div>' : '') +
      (ok ? '' : '<div class="row-sub" style="color:#b91c1c">ครุภัณฑ์นี้ไม่พร้อมให้ยืม (ต้องมีสถานะปกติ)</div>');
  }
  function resetLoanForm(keepSuccess) {
    var form = $('#loanForm');
    if (!form) return;
    form.reset();
    $('#loanBorrowDate').value = todayISO();
    $('#loanDueDate').min = '';
    $$('.invalid', form).forEach(function (el) { el.classList.remove('invalid'); });
    if (!keepSuccess) $('#loanSuccess').classList.add('hidden');
    renderLoanAssetInfo();
  }
  async function handleLoanSubmit(ev) {
    ev.preventDefault();
    var form = $('#loanForm');
    var invalid = false;
    function check(id, cond) {
      var el = $(id);
      if (!el) return;
      el.classList.toggle('invalid', !cond);
      if (!cond) invalid = true;
    }
    var emcInput = $('#loanEmc');
    emcInput.value = emcInput.value.trim().toUpperCase();
    var emc = emcInput.value;
    var a = findAssetByEmcLoose(emc);
    var borrower = $('#loanBorrower').value.trim();
    var useLocation = $('#loanUseLocation').value.trim();
    var borrowDate = $('#loanBorrowDate').value;
    var dueDate = $('#loanDueDate').value;
    check('#loanEmc', /^EMC-N\d{5}$/.test(emc) && !!a);
    check('#loanBorrower', borrower.length > 0);
    check('#loanUseLocation', useLocation.length > 0);
    check('#loanBorrowDate', /^\d{4}-\d{2}-\d{2}$/.test(borrowDate));
    check('#loanDueDate', !dueDate || (/^\d{4}-\d{2}-\d{2}$/.test(dueDate) && dueDate >= borrowDate));
    if (!invalid && a && a.status !== 'ปกติ') {
      invalid = true;
      toast('ครุภัณฑ์ ' + a.emc + ' ไม่พร้อมให้ยืม (สถานะ ' + (a.status || 'ไม่ระบุ') + ')', 'error');
    }
    if (invalid) {
      var first = $('.invalid', form);
      if (first) first.focus();
      toast('กรุณากรอกเลข EMC ที่มีในทะเบียน ชื่อผู้ยืม สถานที่นำไปใช้ และวันที่ให้ครบ', 'error');
      return;
    }
    var payload = {
      emc: emc, borrower: borrower, dept: $('#loanDept').value.trim(), phone: $('#loanPhone').value.trim(),
      useLocation: useLocation, borrowDate: borrowDate, dueDate: dueDate, note: $('#loanNote').value.trim(),
      actor: actorName()
    };
    $('#loanSuccess').classList.add('hidden');
    var btn = $('#saveLoanBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-sm"></span> กำลังบันทึก...';
    try {
      var res = await api('createLoan', payload);
      var loan = res.loan;
      await loadData(false);
      resetLoanForm(true);
      var sp = $('#loanSuccess');
      sp.innerHTML = '<strong>✓ บันทึกการยืมแล้ว • ' + esc(loan.id) + '</strong>' +
        '<div>' + esc(loan.emc) + ' • ' + esc(loan.assetName) + '</div>' +
        '<div>ผู้ยืม: ' + esc(loan.borrower) + ' • สถานที่นำไปใช้: ' + esc(loan.useLocation) + ' • กำหนดคืน: ' + (loan.dueDate ? thaiDate(loan.dueDate) : 'ไม่ระบุ') + '</div>' +
        '<div>สถานะ: ' + loanBadge(loan) + '</div>';
      sp.classList.remove('hidden');
      sp.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      toast(res.message || 'บันทึกการยืมแล้ว', 'success');
    } catch (e) {
      if (!isAuthError(e.code)) toast(e.message || 'บันทึกการยืมไม่สำเร็จ', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'บันทึกการยืม';
    }
  }
  function openReturnModal(loanId) {
    var loan = findLoan(loanId);
    if (!loan) { toast('ไม่พบรายการยืมนี้', 'error'); return; }
    if (loan.status !== 'ยืมอยู่') { toast('รายการนี้บันทึกคืนแล้ว', 'warn'); return; }
    var html =
      '<div class="modal-overlay" data-return-overlay>' +
      '<div class="modal modal-sm" role="dialog" aria-modal="true" aria-label="บันทึกคืนอุปกรณ์">' +
      '<div class="modal-head"><div><div style="margin-bottom:6px">' + loanBadge(loan) + '</div><h3>บันทึกคืนอุปกรณ์</h3><p class="modal-sub">' + esc(loan.id) + ' • ' + esc(loan.emc) + '</p></div>' +
      '<button class="modal-close" type="button" data-return-close aria-label="ปิด">×</button></div>' +
      '<div class="modal-body">' +
      '<div class="info-callout"><b>' + esc(loan.assetName) + '</b><br>ผู้ยืม: ' + esc(loan.borrower) + (loan.dept ? ' • ' + esc(loan.dept) : '') + '<br>สถานที่นำไปใช้: ' + esc(loan.useLocation) + '<br>วันที่ยืม: ' + thaiDate(loan.borrowDate) + (loan.dueDate ? ' • กำหนดคืน: ' + thaiDate(loan.dueDate) : '') + '</div>' +
      '<form id="returnLoanForm" class="status-form" style="margin-top:14px" novalidate>' +
      '<div class="status-form-grid">' +
      '<div class="field"><label for="returnDate">วันที่คืน <span class="req">*</span></label><input id="returnDate" type="date" value="' + todayISO() + '" min="' + esc(loan.borrowDate) + '" required /></div>' +
      '<div class="field"><label for="returnActor">ผู้รับคืน</label><input id="returnActor" type="text" maxlength="100" value="' + esc(actorName()) + '" /></div>' +
      '<div class="field span-2"><label for="returnNote">หมายเหตุการคืน</label><textarea id="returnNote" rows="2" maxlength="400" placeholder="เช่น สภาพเรียบร้อย (ไม่บังคับ)"></textarea></div>' +
      '</div>' +
      '<div class="form-actions"><button type="submit" id="saveReturnBtn" class="btn btn-primary btn-sm">ยืนยันรับคืน</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-return-close>ยกเลิก</button></div>' +
      '</form>' +
      '<div class="row-sub" style="margin-top:8px">เมื่อยืนยัน ระบบจะเปลี่ยนสถานะการยืมเป็น "คืนแล้ว" และคืนสถานะครุภัณฑ์เป็น "ปกติ"</div>' +
      '</div></div></div>';
    $('#modalRoot').innerHTML = html;
    function closeReturn() { $('#modalRoot').innerHTML = ''; }
    var overlay = $('[data-return-overlay]', $('#modalRoot'));
    $$('[data-return-close]', $('#modalRoot')).forEach(function (b) { b.addEventListener('click', closeReturn); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeReturn(); });

    $('#returnLoanForm').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var returnDate = $('#returnDate').value;
      var dateEl = $('#returnDate');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(returnDate) || returnDate < loan.borrowDate) {
        dateEl.classList.add('invalid');
        dateEl.focus();
        toast('กรุณาเลือกวันที่คืน (ต้องไม่ก่อนวันที่ยืม)', 'error');
        return;
      }
      dateEl.classList.remove('invalid');
      var btn = $('#saveReturnBtn');
      btn.disabled = true; btn.textContent = 'กำลังบันทึก...';
      try {
        var res = await api('returnLoan', { id: loan.id, returnDate: returnDate, note: $('#returnNote').value.trim(), actor: $('#returnActor').value.trim() || actorName() });
        await loadData(false);
        closeReturn();
        toast(res.message || 'บันทึกรับคืนแล้ว', 'success');
      } catch (e) {
        if (!isAuthError(e.code)) toast(e.message || 'บันทึกการคืนไม่สำเร็จ', 'error');
        btn.disabled = false; btn.textContent = 'ยืนยันรับคืน';
      }
    });
  }

  // ---------- Delete with login-password confirmation ----------
  function openDeleteModal(opts) {
    var html =
      '<div class="modal-overlay" data-del-overlay>' +
      '<div class="modal modal-sm" role="dialog" aria-modal="true" aria-label="' + esc(opts.title) + '">' +
      '<div class="modal-head"><div><div style="margin-bottom:6px"><span class="badge s-danger">ลบรายการ</span></div><h3>' + esc(opts.title) + '</h3><p class="modal-sub">' + esc(opts.subtitle) + '</p></div>' +
      '<button class="modal-close" type="button" data-del-close aria-label="ปิด">×</button></div>' +
      '<div class="modal-body">' +
      '<div class="info-callout">' + opts.infoHtml + '</div>' +
      '<div class="row-sub" style="margin-top:8px;color:#991b1b">' + esc(opts.warning) + '</div>' +
      '<form id="deleteConfirmForm" style="margin-top:14px" novalidate>' +
      '<div class="field"><label for="deleteConfirmPassword">รหัสผ่านเข้าสู่ระบบของคุณ (เพื่อยืนยันตัวตน) <span class="req">*</span></label>' +
      '<input id="deleteConfirmPassword" type="password" maxlength="100" autocomplete="current-password" placeholder="กรอกรหัสผ่านเข้าสู่ระบบก่อนลบ" required /></div>' +
      '<p id="deleteConfirmError" class="login-error hidden"></p>' +
      '<div class="form-actions"><button type="submit" id="deleteConfirmBtn" class="btn btn-danger">' + esc(opts.confirmLabel || 'ยืนยันการลบ') + '</button>' +
      '<button type="button" class="btn btn-ghost" data-del-close>ยกเลิก</button></div>' +
      '</form>' +
      '<div class="row-sub" style="margin-top:8px">การลบไม่สามารถย้อนกลับได้ • ระบบจะตรวจสอบรหัสผ่านทุกครั้งก่อนลบ</div>' +
      '</div></div></div>';
    $('#modalRoot').innerHTML = html;
    function closeDel() { $('#modalRoot').innerHTML = ''; }
    var overlay = $('[data-del-overlay]', $('#modalRoot'));
    $$('[data-del-close]', $('#modalRoot')).forEach(function (b) { b.addEventListener('click', closeDel); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeDel(); });
    setTimeout(function () { try { $('#deleteConfirmPassword').focus(); } catch (e) {} }, 50);

    $('#deleteConfirmForm').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var pwdEl = $('#deleteConfirmPassword');
      var errEl = $('#deleteConfirmError');
      var btn = $('#deleteConfirmBtn');
      var pwd = pwdEl.value;
      if (!pwd) {
        errEl.textContent = 'กรุณากรอกรหัสผ่านเข้าสู่ระบบเพื่อยืนยันการลบ';
        errEl.classList.remove('hidden');
        pwdEl.classList.add('invalid');
        pwdEl.focus();
        return;
      }
      btn.disabled = true; btn.textContent = 'กำลังตรวจสอบและลบ...';
      errEl.classList.add('hidden');
      try {
        var res = await api(opts.action, Object.assign({ confirmPassword: pwd }, opts.payload));
        await loadData(false);
        closeDel();
        toast(res.message || 'ลบรายการแล้ว', 'success');
      } catch (e) {
        if (!isAuthError(e.code)) {
          errEl.textContent = e.message || 'ลบรายการไม่สำเร็จ';
          errEl.classList.remove('hidden');
          if (e.code === 'BAD_CONFIRM') {
            pwdEl.value = '';
            pwdEl.classList.add('invalid');
            pwdEl.focus();
          }
        }
        btn.disabled = false; btn.textContent = opts.confirmLabel || 'ยืนยันการลบ';
      }
    });
  }
  function openDeleteExpenseModal(id) {
    var e = null;
    for (var i = 0; i < state.expenses.length; i++) if (state.expenses[i].id === id) { e = state.expenses[i]; break; }
    if (!e) { toast('ไม่พบรายการค่าใช้จ่ายนี้', 'error'); return; }
    var related = state.assets.filter(function (a) { return String(a.expenseRef || '') === id; });
    var info = '<b>' + esc(e.id) + '</b> • ' + thaiDate(e.datePaid) + '<br>' + esc(e.item) + '<br>ยอดจ่ายจริง ' + fmtMoney(e.amount) + ' บาท' +
      (e.location ? ' • สถานที่: ' + esc(e.location) : '');
    if (related.length) {
      info += '<br><span style="color:#b91c1c">รายการนี้ได้ออกเลข EMC แล้ว ' + related.length + ' รายการ: ' + related.map(function (a) { return esc(a.emc); }).join(', ') +
        '<br>การลบจะลบครุภัณฑ์เหล่านั้นออกจากทะเบียนด้วย และเลข EMC จะไม่ถูกนำกลับมาใช้</span>';
    }
    openDeleteModal({
      action: 'deleteExpense', payload: { id: id }, title: 'ลบรายการค่าใช้จ่าย',
      subtitle: e.id + ' • ' + e.item, infoHtml: info,
      warning: 'ลบถาวรออกจาก Google Sheet • ไฟล์แนบใน Drive จะยังคงอยู่ (ไม่ถูกลบ)',
      confirmLabel: 'ยืนยันลบรายการ'
    });
  }
  function openDeleteAssetModal(emc) {
    var a = findAsset(emc);
    if (!a) { toast('ไม่พบครุภัณฑ์นี้', 'error'); return; }
    var active = state.loans.some(function (l) { return l.emc === emc && l.status === 'ยืมอยู่'; });
    if (a.status === 'ยืมอยู่' || active) {
      toast('ครุภัณฑ์นี้กำลังถูกยืมอยู่ กรุณาบันทึกคืนก่อนลบ', 'error');
      return;
    }
    var info = '<b>' + esc(a.emc) + '</b> • ' + esc(a.name) + '<br>สถานะ: ' + esc(a.status || 'ไม่ระบุ') + ' • สถานที่: ' + esc(a.location || '—');
    var pastLoans = state.loans.filter(function (l) { return l.emc === emc; }).length;
    if (pastLoans) info += '<br><span style="color:#92400e">มีประวัติการยืม–คืนของครุภัณฑ์นี้ ' + pastLoans + ' รายการ ซึ่งจะยังคงอยู่ในชีตการยืมครุภัณฑ์</span>';
    openDeleteModal({
      action: 'deleteAsset', payload: { emc: emc }, title: 'ลบครุภัณฑ์ออกจากทะเบียน',
      subtitle: a.emc + ' • ' + a.name, infoHtml: info,
      warning: 'ลบถาวรออกจากทะเบียนครุภัณฑ์และประวัติสถานะของเลข EMC นี้ • เลข EMC จะไม่ถูกนำกลับมาใช้ • ไฟล์รูป/เอกสารแนบใน Drive จะไม่ถูกลบ',
      confirmLabel: 'ยืนยันลบครุภัณฑ์'
    });
  }

  // ---------- Users (admin) ----------
  function findUser(username) {
    for (var i = 0; i < state.users.length; i++) if (state.users[i].username === username) return state.users[i];
    return null;
  }
  function renderUsers() {
    var body = $('#userBody');
    if (!body) return;
    var list = state.users.slice().sort(function (a, b) { return a.username < b.username ? -1 : (a.username > b.username ? 1 : 0); });
    $('#userCountLabel').textContent = nf0(list.length) + ' บัญชี';
    body.innerHTML = list.map(function (u) {
      var rm = ROLE_META[u.role] || { cls: 's-light', label: roleLabel(u.role) };
      var activeBadge = u.active ? '<span class="badge s-ok">ใช้งาน</span>' : '<span class="badge s-gray">ปิดใช้งาน</span>';
      return '<tr>' +
        '<td><div class="row-main">' + esc(u.username) + '</div></td>' +
        '<td>' + esc(u.displayName || '—') + '</td>' +
        '<td><span class="badge ' + rm.cls + '">' + esc(rm.label) + '</span></td>' +
        '<td>' + activeBadge + '</td>' +
        '<td class="date-cell">' + (u.createdAt ? thaiDate(u.createdAt) : '—') + '</td>' +
        '<td class="date-cell">' + (u.updatedAt ? thaiDate(u.updatedAt) : '—') + '</td>' +
        '<td class="nowrap"><button type="button" class="btn btn-mini" data-edit-user="' + esc(u.username) + '">แก้ไข</button> ' +
        '<button type="button" class="btn btn-mini danger" data-delete-user="' + esc(u.username) + '">ลบ</button></td></tr>';
    }).join('');
    $('#userEmpty').classList.toggle('hidden', list.length > 0);
  }
  async function handleUserSubmit(ev) {
    ev.preventDefault();
    var username = $('#newUsername').value.trim().toLowerCase();
    var displayName = $('#newDisplayName').value.trim();
    var password = $('#newPassword').value;
    var role = $('#newRole').value;
    var ok = true;
    function mark(id, cond) { var el = $(id); el.classList.toggle('invalid', !cond); if (!cond) ok = false; }
    mark('#newUsername', /^[a-z0-9][a-z0-9._-]{2,29}$/.test(username));
    mark('#newPassword', password.length >= 6 && password.length <= 100);
    mark('#newRole', !!role);
    if (!ok) {
      var first = $('.invalid', $('#userForm'));
      if (first) first.focus();
      toast('ชื่อผู้ใช้ต้องเป็น a-z 0-9 . _ - จำนวน 3–30 ตัว และรหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร', 'error');
      return;
    }
    $('#userSuccess').classList.add('hidden');
    var btn = $('#saveUserBtn');
    btn.disabled = true; btn.textContent = 'กำลังบันทึก...';
    try {
      var res = await api('createUser', { username: username, displayName: displayName, password: password, role: role });
      $('#newUsername').value = ''; $('#newDisplayName').value = ''; $('#newPassword').value = ''; $('#newRole').value = 'borrow';
      $$('.invalid', $('#userForm')).forEach(function (el) { el.classList.remove('invalid'); });
      await loadData(false);
      var sp = $('#userSuccess');
      sp.innerHTML = '<strong>✓ เพิ่มผู้ใช้แล้ว • ' + esc(res.user.username) + '</strong>' +
        '<div>' + esc(res.user.displayName) + ' • สิทธิ์: ' + esc(res.user.roleLabel) + '</div>' +
        '<div class="row-sub">แจ้งชื่อผู้ใช้และรหัสผ่านให้ผู้ใช้ทางช่องทางส่วนตัว</div>';
      sp.classList.remove('hidden');
      sp.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      toast(res.message || 'เพิ่มผู้ใช้แล้ว', 'success');
    } catch (e) {
      if (!isAuthError(e.code)) toast(e.message || 'เพิ่มผู้ใช้ไม่สำเร็จ', 'error');
    } finally {
      btn.disabled = false; btn.textContent = 'เพิ่มผู้ใช้';
    }
  }
  function openEditUserModal(username) {
    var u = findUser(username);
    if (!u) { toast('ไม่พบผู้ใช้นี้', 'error'); return; }
    var roleOpts = ['borrow', 'full', 'admin'].map(function (r) {
      return '<option value="' + r + '"' + (u.role === r ? ' selected' : '') + '>' + esc(roleLabel(r)) + '</option>';
    }).join('');
    var html =
      '<div class="modal-overlay" data-edit-user-overlay>' +
      '<div class="modal modal-sm" role="dialog" aria-modal="true" aria-label="แก้ไขผู้ใช้">' +
      '<div class="modal-head"><div><h3>แก้ไขผู้ใช้ • ' + esc(u.username) + '</h3><p class="modal-sub">เว้นรหัสผ่านใหม่ว่างไว้หากไม่ต้องการเปลี่ยน</p></div>' +
      '<button class="modal-close" type="button" data-edit-user-close aria-label="ปิด">×</button></div>' +
      '<div class="modal-body"><form id="editUserForm" class="status-form" novalidate><div class="status-form-grid">' +
      '<div class="field span-2"><label for="editDisplayName">ชื่อที่แสดง</label><input id="editDisplayName" type="text" maxlength="100" value="' + esc(u.displayName || '') + '" /></div>' +
      '<div class="field"><label for="editRole">สิทธิ์การใช้งาน</label><select id="editRole">' + roleOpts + '</select></div>' +
      '<div class="field"><label for="editActive">สถานะบัญชี</label><select id="editActive"><option value="true"' + (u.active ? ' selected' : '') + '>ใช้งาน</option><option value="false"' + (!u.active ? ' selected' : '') + '>ปิดใช้งาน</option></select></div>' +
      '<div class="field span-2"><label for="editPassword">รหัสผ่านใหม่ (ไม่บังคับ)</label><input id="editPassword" type="password" maxlength="100" autocomplete="new-password" placeholder="อย่างน้อย 6 ตัวอักษร" /></div>' +
      '</div><div class="form-actions"><button type="submit" id="saveEditUserBtn" class="btn btn-primary btn-sm">บันทึกการแก้ไข</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-edit-user-close>ยกเลิก</button></div></form></div></div></div>';
    $('#modalRoot').innerHTML = html;
    function closeEdit() { $('#modalRoot').innerHTML = ''; }
    var overlay = $('[data-edit-user-overlay]', $('#modalRoot'));
    $$('[data-edit-user-close]', $('#modalRoot')).forEach(function (b) { b.addEventListener('click', closeEdit); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeEdit(); });

    $('#editUserForm').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var pwd = $('#editPassword').value;
      if (pwd && (pwd.length < 6 || pwd.length > 100)) {
        var pe = $('#editPassword'); pe.classList.add('invalid'); pe.focus();
        toast('รหัสผ่านใหม่ต้องมี 6–100 ตัวอักษร', 'error');
        return;
      }
      var btn = $('#saveEditUserBtn');
      btn.disabled = true; btn.textContent = 'กำลังบันทึก...';
      try {
        var res = await api('updateUser', {
          username: u.username, displayName: $('#editDisplayName').value.trim(),
          role: $('#editRole').value, active: $('#editActive').value === 'true', newPassword: pwd
        });
        await loadData(false);
        closeEdit();
        toast(res.message || 'บันทึกข้อมูลผู้ใช้แล้ว', 'success');
      } catch (e) {
        if (!isAuthError(e.code)) toast(e.message || 'บันทึกข้อมูลผู้ใช้ไม่สำเร็จ', 'error');
        btn.disabled = false; btn.textContent = 'บันทึกการแก้ไข';
      }
    });
  }
  async function deleteUserFlow(username) {
    var ok = await confirmDialog({
      title: 'ลบผู้ใช้ ' + username,
      message: 'ต้องการลบผู้ใช้นี้ใช่ไหม? เมื่อลบแล้วจะเข้าสู่ระบบด้วยบัญชีนี้ไม่ได้อีก และข้อมูลผู้ใช้จะถูกลบออกจาก Google Sheet',
      okText: 'ลบผู้ใช้', danger: true
    });
    if (!ok) return;
    try {
      showLoading(true, 'กำลังลบผู้ใช้...');
      var res = await api('deleteUser', { username: username });
      await loadData(false);
      toast(res.message || 'ลบผู้ใช้แล้ว', 'success');
    } catch (e) {
      if (!isAuthError(e.code)) toast(e.message || 'ลบผู้ใช้ไม่สำเร็จ', 'error');
    } finally { showLoading(false); }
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
      try {
        await loginWithPassword(username.toLowerCase(), password);
      } catch (e) {
        err.textContent = isAuthError(e.code) ? (e.message || 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง') : (e.message || 'เข้าสู่ระบบไม่สำเร็จ');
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
    $('#expDateFrom').addEventListener('change', function () { state.expFilters.dateFrom = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#expDateTo').addEventListener('change', function () { state.expFilters.dateTo = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#expYearFilter').addEventListener('change', function () { state.expFilters.year = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#expCategoryFilter').addEventListener('change', function () { state.expFilters.category = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#expPlanFilter').addEventListener('change', function () { state.expFilters.plan = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#expEmcFilter').addEventListener('change', function () { state.expFilters.emc = this.value; state.expLimit = PAGE_SIZE; renderExpenses(); });
    $('#clearExpFilters').addEventListener('click', function () {
      state.expFilters = { search: '', year: '', category: '', plan: '', emc: '', dateFrom: '', dateTo: '' };
      state.expLimit = PAGE_SIZE; renderExpenses();
    });
    $('#expCsvBtn').addEventListener('click', exportExpensesCsv);
    $('#expLoadMore').addEventListener('click', function () { state.expLimit += PAGE_SIZE; renderExpenses(); });
    $('#refreshExpensesBtn').addEventListener('click', async function () {
      await loadData(true, 'กำลังโหลดรายการค่าใช้จ่าย...');
      toast('อัปเดตข้อมูลล่าสุดแล้ว', 'success');
    });
    $('#expenseBody').addEventListener('click', function (ev) {
      var del = ev.target.closest ? ev.target.closest('[data-delete-expense]') : null;
      if (del) { openDeleteExpenseModal(del.getAttribute('data-delete-expense')); return; }
      var b = ev.target.closest ? ev.target.closest('[data-issue-emc]') : null;
      if (b) issuePendingEmc(b.getAttribute('data-issue-emc'));
    });

    // assets filters
    $('#assetSearch').addEventListener('input', function () { state.assetFilters.search = this.value; state.assetLimit = PAGE_SIZE; renderAssets(); });
    $('#assetDateFrom').addEventListener('change', function () { state.assetFilters.dateFrom = this.value; state.assetLimit = PAGE_SIZE; renderAssets(); });
    $('#assetDateTo').addEventListener('change', function () { state.assetFilters.dateTo = this.value; state.assetLimit = PAGE_SIZE; renderAssets(); });
    $('#assetStatusFilter').addEventListener('change', function () { state.assetFilters.status = this.value; state.assetLimit = PAGE_SIZE; renderAssets(); });
    $('#assetDeptFilter').addEventListener('change', function () { state.assetFilters.dept = this.value; state.assetLimit = PAGE_SIZE; renderAssets(); });
    $('#clearAssetFilters').addEventListener('click', function () {
      state.assetFilters = { search: '', status: '', dept: '', dateFrom: '', dateTo: '' };
      state.assetLimit = PAGE_SIZE; renderAssets();
    });
    $('#assetCsvBtn').addEventListener('click', exportAssetsCsv);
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
      var del = ev.target.closest ? ev.target.closest('[data-delete-asset]') : null;
      if (del) { openDeleteAssetModal(del.getAttribute('data-delete-asset')); return; }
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

    // loans
    $('#loanForm').addEventListener('submit', handleLoanSubmit);
    $('#resetLoanBtn').addEventListener('click', function () { resetLoanForm(false); });
    $('#loanEmc').addEventListener('input', renderLoanAssetInfo);
    $('#loanEmc').addEventListener('change', function () { this.value = this.value.trim().toUpperCase(); renderLoanAssetInfo(); });
    $('#loanBorrowDate').addEventListener('change', function () {
      var due = $('#loanDueDate');
      if (due.value && this.value && due.value < this.value) due.value = this.value;
    });
    $('#refreshLoansBtn').addEventListener('click', async function () {
      await loadData(true, 'กำลังโหลดรายการยืม–คืน...');
      toast('อัปเดตข้อมูลล่าสุดแล้ว', 'success');
    });
    $('#loanSearch').addEventListener('input', function () { state.loanFilters.search = this.value; renderLoans(); });
    $('#loanDateFrom').addEventListener('change', function () { state.loanFilters.dateFrom = this.value; renderLoans(); });
    $('#loanDateTo').addEventListener('change', function () { state.loanFilters.dateTo = this.value; renderLoans(); });
    $('#clearLoanFilters').addEventListener('click', function () {
      state.loanFilters = { status: 'all', search: '', dateFrom: '', dateTo: '' };
      renderLoans();
    });
    $('#loanCsvBtn').addEventListener('click', exportLoansCsv);
    $('#loanStatusChips').addEventListener('click', function (ev) {
      var c = ev.target.closest ? ev.target.closest('[data-loan-chip]') : null;
      if (!c) return;
      state.loanFilters.status = c.getAttribute('data-loan-chip') || 'all';
      renderLoans();
    });
    $('#loanBody').addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-return-loan]') : null;
      if (b) openReturnModal(b.getAttribute('data-return-loan'));
    });

    // TV registry
    $('#addTvBtn').addEventListener('click', function () { openTvModal(null); });
    $('#refreshTvBtn').addEventListener('click', async function () {
      await loadData(true, 'กำลังโหลดทะเบียน TV...');
      toast('อัปเดตข้อมูลล่าสุดแล้ว', 'success');
    });
    $('#tvSearch').addEventListener('input', function () { state.tvFilters.search = this.value; state.tvLimit = PAGE_SIZE; renderTv(); });
    $('#tvDateFrom').addEventListener('change', function () { state.tvFilters.dateFrom = this.value; state.tvLimit = PAGE_SIZE; renderTv(); });
    $('#tvDateTo').addEventListener('change', function () { state.tvFilters.dateTo = this.value; state.tvLimit = PAGE_SIZE; renderTv(); });
    $('#tvBuildingFilter').addEventListener('change', function () { state.tvFilters.building = this.value; state.tvLimit = PAGE_SIZE; renderTv(); });
    $('#tvStatusFilter').addEventListener('change', function () { state.tvFilters.status = this.value; state.tvLimit = PAGE_SIZE; renderTv(); });
    $('#tvLocationFilter').addEventListener('change', function () { state.tvFilters.location = this.value; state.tvLimit = PAGE_SIZE; renderTv(); });
    $('#tvBrandFilter').addEventListener('change', function () { state.tvFilters.brand = this.value; state.tvLimit = PAGE_SIZE; renderTv(); });
    $('#clearTvFilters').addEventListener('click', function () {
      state.tvFilters = { search: '', building: '', status: '', location: '', brand: '', dateFrom: '', dateTo: '' };
      state.tvLimit = PAGE_SIZE; renderTv();
    });
    $('#tvCsvBtn').addEventListener('click', exportTvCsv);
    $('#tvLoadMore').addEventListener('click', function () { state.tvLimit += PAGE_SIZE; renderTv(); });
    $('#tvStatusSummary').addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-tv-status-pick]') : null;
      if (!b) return;
      state.tvFilters.status = b.getAttribute('data-tv-status-pick') || '';
      state.tvLimit = PAGE_SIZE; renderTv();
    });
    $('#tvBuildingSummary').addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-tv-building-pick]') : null;
      if (!b) return;
      state.tvFilters.building = b.getAttribute('data-tv-building-pick') || '';
      state.tvLimit = PAGE_SIZE; renderTv();
    });
    $('#tvBody').addEventListener('click', function (ev) {
      var del = ev.target.closest ? ev.target.closest('[data-delete-tv]') : null;
      if (del) { openDeleteTvModal(del.getAttribute('data-delete-tv')); return; }
      var open = ev.target.closest ? ev.target.closest('[data-tv-open]') : null;
      if (open) openTvModal(open.getAttribute('data-tv-open'));
    });

    // users (admin)
    $('#userForm').addEventListener('submit', handleUserSubmit);
    $('#refreshUsersBtn').addEventListener('click', async function () {
      await loadData(true, 'กำลังโหลดรายชื่อผู้ใช้...');
      toast('อัปเดตข้อมูลล่าสุดแล้ว', 'success');
    });
    $('#userBody').addEventListener('click', function (ev) {
      var edit = ev.target.closest ? ev.target.closest('[data-edit-user]') : null;
      if (edit) { openEditUserModal(edit.getAttribute('data-edit-user')); return; }
      var del = ev.target.closest ? ev.target.closest('[data-delete-user]') : null;
      if (del) deleteUserFlow(del.getAttribute('data-delete-user'));
    });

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
      await resumeSession();
      showLoading(false);
    } catch (e) {
      showLoading(false);
      logout(isAuthError(e && e.code) ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' : '');
    }
  });
})();
