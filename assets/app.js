/* ============================================================
   Anh Sơn SafeMap v3 — ứng dụng cảnh báo ngập lụt & sạt lở đất
   Dữ liệu báo cáo: IndexedDB (tuyệt đối không dùng localStorage)
   Kiến trúc: hằng số → tiện ích → CSDL → thời tiết/rủi ro → bản đồ
              → điều hướng → biểu mẫu → danh sách → quản trị → khởi động
   ============================================================ */
(function () {
  'use strict';

  /* ================= 1. HẰNG SỐ & CẤU HÌNH ================= */
  var BASE = { lat: 18.9325, lng: 105.0764, name: 'Trạm Anh Sơn' };

  var CONFIG = {
    appName: 'Anh Sơn SafeMap',
    version: '3.0',
    schemaVersion: 1,
    dbName: 'anhson_safemap',
    dbVersion: 1,
    weights: { rain: 0.40, terrain: 0.35, community: 0.25 },
    thresholds: { safe: 4, danger: 7 },
    communityWindowMs: 24 * 60 * 60 * 1000,
    weatherTtlMs: 30 * 60 * 1000,
    weatherUrl: 'https://api.open-meteo.com/v1/forecast?latitude=18.9325&longitude=105.0764' +
      '&hourly=precipitation,precipitation_probability' +
      '&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m' +
      '&forecast_days=2&past_days=1&timezone=Asia%2FBangkok',
    photoMax: 1280,
    photoQuality: 0.72,
    pageSize: 20
  };

  var TYPES = {
    ngap: { label: 'Ngập lụt, nước dâng', short: 'Ngập lụt', icon: 'i-wave' },
    satlo: { label: 'Sạt lở sườn dốc', short: 'Sạt lở', icon: 'i-mountain' },
    bosong: { label: 'Sạt lở bờ sông', short: 'Sạt bờ sông', icon: 'i-wave' },
    dalan: { label: 'Đá lăn, đất trượt', short: 'Đá lăn', icon: 'i-mountain' },
    nuocchay: { label: 'Dòng chảy xiết', short: 'Nước xiết', icon: 'i-drop' },
    khac: { label: 'Loại khác', short: 'Khác', icon: 'i-info' }
  };

  var TERRAIN = {
    2: { label: 'Bằng phẳng', hint: 'dốc < 5°', w: 2 },
    4: { label: 'Dốc nhẹ', hint: '5°–15°', w: 4 },
    7: { label: 'Dốc trung bình', hint: '15°–25°', w: 7 },
    9: { label: 'Dốc đứng', hint: '> 25°', w: 9 }
  };

  var SEVERITY = { low: 'Nhẹ', medium: 'Trung bình', high: 'Nghiêm trọng' };
  var STATUS = { pending: 'Chờ xác thực', verified: 'Đã xác thực', rejected: 'Từ chối' };

  var WEATHER_CODES = {
    0: 'Trời quang', 1: 'Ít mây', 2: 'Có mây', 3: 'Nhiều mây',
    45: 'Sương mù', 48: 'Sương mù đóng băng',
    51: 'Mưa phùn nhẹ', 53: 'Mưa phùn', 55: 'Mưa phùn nặng',
    56: 'Mưa phùn lạnh', 57: 'Mưa phùn lạnh nặng',
    61: 'Mưa nhẹ', 63: 'Mưa vừa', 65: 'Mưa to',
    66: 'Mưa lạnh', 67: 'Mưa lạnh nặng',
    71: 'Mưa tuyết nhẹ', 73: 'Mưa tuyết', 75: 'Mưa tuyết dày',
    80: 'Mưa rào nhẹ', 81: 'Mưa rào', 82: 'Mưa rào rất to',
    95: 'Dông', 96: 'Dông kèm mưa đá', 99: 'Dông mạnh kèm mưa đá'
  };

  var SURVEY_POINTS = [
    { id: 'sv-1', name: 'Trường THPT Anh Sơn I', lat: 18.9290, lng: 105.0710, kind: 'shelter', note: 'Điểm tập kết cao ráo, có sân và nhà kiên cố.' },
    { id: 'sv-2', name: 'Trạm y tế khu vực', lat: 18.9446, lng: 105.0848, kind: 'shelter', note: 'Hỗ trợ y tế, sơ tán người yếu thế.' },
    { id: 'sv-3', name: 'Nhà văn hóa xóm 3', lat: 18.9208, lng: 105.0649, kind: 'shelter', note: 'Nơi tránh trú cộng đồng, gần đường lớn.' },
    { id: 'sv-4', name: 'Điểm sạt lở đèo Khe', lat: 18.9552, lng: 105.0956, kind: 'risk', note: 'Sườn dốc đứng, đã từng có đất trượt khi mưa lớn.' },
    { id: 'sv-5', name: 'Cầu tràn Khe Cạn', lat: 18.9151, lng: 105.0802, kind: 'risk', note: 'Nước dâng nhanh, không qua lại khi mưa to.' },
    { id: 'sv-6', name: 'Bờ sông Lam — bến cũ', lat: 18.9078, lng: 105.0604, kind: 'risk', note: 'Sạt lở bờ sông, mép đất yếu.' }
  ];

  var DEMO_REPORTS = [
    { type: 'ngap', severity: 'high', terrain: 2, lat: 18.9251, lng: 105.0738, locationName: 'Cầu tràn xóm 5', desc: 'Nước ngập khoảng 0,6 m tại cầu tràn, dòng chảy mạnh, không nên qua lại bằng xe máy.', hoursAgo: 3, status: 'verified' },
    { type: 'satlo', severity: 'high', terrain: 9, lat: 18.9548, lng: 105.0948, locationName: 'Sườn đồi đèo Khe', desc: 'Vết nứt dài khoảng 8 m trên sườn đồi, có đất đá rơi xuống mặt đường sau trận mưa đêm.', hoursAgo: 5, status: 'verified' },
    { type: 'bosong', severity: 'medium', terrain: 7, lat: 18.9086, lng: 105.0612, locationName: 'Bờ sông Lam — bến cũ', desc: 'Mép bờ sông bị khoét sâu khoảng 2 m, cây bụi đổ nghiêng ra phía sông.', hoursAgo: 8, status: 'verified' },
    { type: 'nuocchay', severity: 'medium', terrain: 4, lat: 18.9174, lng: 105.0817, locationName: 'Ngầm Khe Cạn', desc: 'Nước chảy xiết qua ngầm, mực nước khoảng 0,3 m, đã đặt dây cảnh báo tạm.', hoursAgo: 11, status: 'verified' },
    { type: 'dalan', severity: 'medium', terrain: 9, lat: 18.9471, lng: 105.0872, locationName: 'Đường lên xóm 7', desc: 'Đá lăn từ taluy dương xuống lòng đường, một số tảng lớn chắn lối đi bộ.', hoursAgo: 14, status: 'verified' },
    { type: 'ngap', severity: 'medium', terrain: 2, lat: 18.9332, lng: 105.0781, locationName: 'Ngõ chợ trung tâm', desc: 'Nước đọng khoảng 0,25 m ở đoạn trũng trước chợ, đi lại khó khăn cho người già.', hoursAgo: 2, status: 'pending' },
    { type: 'satlo', severity: 'low', terrain: 7, lat: 18.9412, lng: 105.0695, locationName: 'Taluy đường liên xã', desc: 'Đất mặt bong tróc, rãnh thoát nước bị tắc, cần theo dõi thêm khi mưa kéo dài.', hoursAgo: 6, status: 'pending' },
    { type: 'khac', severity: 'low', terrain: 4, lat: 18.9301, lng: 105.0663, locationName: 'Cống thoát nước thôn 2', desc: 'Cống bị rác chắn một phần, nước rút chậm sau mưa. Đề nghị dọn thông thoáng.', hoursAgo: 5, status: 'pending' },
    { type: 'ngap', severity: 'low', terrain: 2, lat: 18.9368, lng: 105.0812, locationName: 'Sân vận động xã', desc: 'Một góc sân bị đọng nước nhưng không ảnh hưởng nhà dân.', hoursAgo: 26, status: 'rejected' }
  ];

  /* ================= 2. TIỆN ÍCH CHUNG ================= */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }
  function round1(v) { return Math.round(v * 10) / 10; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function num(v, digits) {
    if (v == null || isNaN(v)) return '—';
    return Number(v).toLocaleString('vi-VN', {
      minimumFractionDigits: digits || 0,
      maximumFractionDigits: digits == null ? 1 : digits
    });
  }

  function parseCoord(raw) {
    if (raw == null) return NaN;
    var s = String(raw).trim().replace(/\s/g, '').replace(',', '.');
    var v = parseFloat(s);
    return isFinite(v) ? v : NaN;
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d)) return '—';
    return d.toLocaleString('vi-VN', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d)) return '—';
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function fmtDay(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d)) return '—';
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
  }

  function timeAgo(iso) {
    var t = new Date(iso).getTime();
    if (!isFinite(t)) return '—';
    var diff = Date.now() - t;
    if (diff < 0) diff = 0;
    var m = Math.floor(diff / 60000);
    if (m < 1) return 'vừa xong';
    if (m < 60) return m + ' phút trước';
    var h = Math.floor(m / 60);
    if (h < 24) return h + ' giờ trước';
    var d = Math.floor(h / 24);
    if (d < 30) return d + ' ngày trước';
    return fmtDay(iso);
  }

  function fmtBytes(b) {
    if (!b || b < 1) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
    return (b / Math.pow(1024, i)).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' ' + units[i];
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function makeCode(date) {
    var d = date || new Date();
    var ymd = String(d.getFullYear()).slice(2) + pad2(d.getMonth() + 1) + pad2(d.getDate());
    var hm = pad2(d.getHours()) + pad2(d.getMinutes());
    var rand = Math.random().toString(36).slice(2, 5).toUpperCase();
    return 'AS-' + ymd + '-' + hm + '-' + rand;
  }

  function icon(name, cls) {
    return '<svg aria-hidden="true"' + (cls ? ' class="' + cls + '"' : '') + '><use href="#' + name + '"></use></svg>';
  }

  function scoreRainTotal(p24) {
    return clamp(Number(p24 || 0) / 15, 0, 10);
  }

  function scoreRainIntensity(mmh) {
    var v = Number(mmh || 0);
    if (v >= 50) return 10;
    if (v >= 30) return 8;
    if (v >= 15) return 6;
    if (v >= 5) return 4;
    if (v > 0) return 2;
    return 0;
  }

  function scoreCommunity(n) {
    return Math.min(10, 2 + 1.5 * Math.max(0, n));
  }

  function classify(R) {
    if (R < CONFIG.thresholds.safe) return { key: 'safe', label: 'AN TOÀN', title: 'Rủi ro ở mức an toàn' };
    if (R < CONFIG.thresholds.danger) return { key: 'watch', label: 'CẢNH BÁO', title: 'Cần theo dõi và chuẩn bị' };
    return { key: 'danger', label: 'NGUY HIỂM', title: 'Nguy cơ cao — chủ động phòng tránh' };
  }

  function levelAdvice(level) {
    if (level === 'danger') {
      return 'Chủ động sơ tán người và tài sản đến nơi cao ráo; tuyệt đối không qua sông, suối, ngầm tràn hoặc chân dốc. Theo dõi chỉ đạo của chính quyền địa phương và gọi 113/114/115 khi khẩn cấp.';
    }
    if (level === 'watch') {
      return 'Hạn chế đi qua vùng trũng, bờ sông và chân dốc; chuẩn bị túi sơ tán, đèn pin, pin dự phòng. Kiểm tra điểm cao ráo gần nhà và theo dõi bản tin mưa lũ.';
    }
    return 'Tiếp tục theo dõi diễn biến mưa, giữ khoảng cách với sông suối và khe núi. Kiểm tra nhà cửa, chuẩn bị phương án liên lạc cho người già và trẻ nhỏ.';
  }

  function currentTerrainW() {
    return (TERRAIN[state.areaTerrain] || TERRAIN[7]).w;
  }

  function verifiedWithinWindow() {
    var cutoff = Date.now() - CONFIG.communityWindowMs;
    return state.reports.filter(function (r) {
      if (r.status !== 'verified') return false;
      var t = new Date(r.verifiedAt || r.createdAt).getTime();
      return isFinite(t) && t >= cutoff;
    });
  }

  function computeRisk(opts) {
    opts = opts || {};
    var weather = state.weather && state.weather.data ? state.weather.data : null;
    var terrainW = opts.terrainW != null ? opts.terrainW : currentTerrainW();
    var n = opts.community != null ? opts.community : verifiedWithinWindow().length;
    var rain24 = opts.rain24 != null ? opts.rain24 : (weather ? weather.rain24 : 0);
    var maxI = opts.maxIntensity != null ? opts.maxIntensity : (weather ? weather.maxIntensity : 0);
    var wRain = Math.max(scoreRainTotal(rain24), scoreRainIntensity(maxI));
    var wCommunity = scoreCommunity(n);
    var R = round1(CONFIG.weights.rain * wRain + CONFIG.weights.terrain * terrainW + CONFIG.weights.community * wCommunity);
    return {
      R: R,
      wRain: round1(wRain),
      wTerrain: terrainW,
      wCommunity: round1(wCommunity),
      cRain: round1(CONFIG.weights.rain * wRain),
      cTerrain: round1(CONFIG.weights.terrain * terrainW),
      cCommunity: round1(CONFIG.weights.community * wCommunity),
      communityCount: n,
      rain24: rain24,
      maxIntensity: maxI,
      level: classify(R)
    };
  }

  function activeRisk() {
    if (state.sim.on) {
      return computeRisk({
        rain24: state.sim.rain,
        maxIntensity: state.sim.intensity,
        terrainW: Number(state.sim.terrain) || currentTerrainW()
      });
    }
    return computeRisk();
  }

  /* ---------- Toast ---------- */
  var toastTimers = [];
  function toast(message, kind, timeout) {
    var stack = $('#toastStack');
    if (!stack) return;
    kind = kind || 'ok';
    var el = document.createElement('div');
    el.className = 'toast ' + kind;
    var ico = kind === 'err' ? 'i-alert-circle' : kind === 'warn' ? 'i-warning' : 'i-check-circle';
    el.innerHTML = '<span class="t-ico">' + icon(ico) + '</span><div class="toast-body">' + message + '</div>';
    stack.appendChild(el);
    while (stack.children.length > 4) stack.removeChild(stack.firstElementChild);
    var t = setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }, timeout || 4200);
    toastTimers.push(t);
  }

  /* ---------- Dialog xác nhận ---------- */
  var confirmResolve = null;
  function confirmDialog(opt) {
    opt = opt || {};
    var dlg = $('#confirmDialog');
    if (!dlg) {
      return Promise.resolve(window.confirm((opt.title || 'Xác nhận') + '\n\n' + (opt.text || '')));
    }
    $('#confirmTitle').textContent = opt.title || 'Xác nhận';
    $('#confirmText').textContent = opt.text || 'Bạn có chắc chắn muốn thực hiện thao tác này?';
    var ok = $('#confirmOk');
    ok.textContent = opt.okLabel || 'Xác nhận';
    ok.className = 'btn ' + (opt.safe ? 'btn-primary' : 'btn-danger') + ' btn-sm';
    if (confirmResolve) { confirmResolve(false); confirmResolve = null; }
    return new Promise(function (resolve) {
      confirmResolve = resolve;
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else resolve(window.confirm(opt.text || 'Xác nhận?'));
    });
  }

  function settleConfirm(value) {
    var dlg = $('#confirmDialog');
    if (dlg && dlg.open) dlg.close();
    if (confirmResolve) {
      var r = confirmResolve;
      confirmResolve = null;
      r(value);
    }
  }

  /* ---------- Dialog ảnh ---------- */
  function openPhotoDialog(src, meta) {
    var dlg = $('#photoDialog');
    if (!dlg) { window.open(src, '_blank'); return; }
    $('#photoDialogImg').src = src;
    $('#photoDialogMeta').textContent = meta || 'Ảnh do người gửi báo cáo cung cấp.';
    if (typeof dlg.showModal === 'function') dlg.showModal();
  }

  /* ---------- Trạng thái ứng dụng (chỉ bộ nhớ, không localStorage) ---------- */
  var state = {
    tab: 'overview',
    reports: [],
    photos: {},
    weather: null,
    weatherSource: 'none',
    areaTerrain: 7,
    sim: { on: false, rain: 120, intensity: 25, terrain: 7 },
    draft: null,
    photoBlob: null,
    photoMeta: null,
    photoPreviewUrl: null,
    filters: { status: 'all', type: 'all', q: '' },
    listLimit: CONFIG.pageSize,
    admin: false,
    rejectTarget: null,
    weatherLoading: false,
    mapView: 'field',
    windyOverlay: 'rain',
    windyProduct: 'ecmwf',
    audit: [],
    chartSeries: [],
    dbReady: false
  };

  /* ================= 3. LỚP CƠ SỞ DỮ LIỆU (INDEXEDDB) ================= */
  var db = {
    mode: 'pending',
    name: CONFIG.dbName,
    version: CONFIG.dbVersion,
    handle: null,
    mem: null,
    error: '',
    persist: false
  };

  function initMemory(reason) {
    db.mode = 'memory';
    db.handle = null;
    db.error = reason || 'Không mở được IndexedDB';
    db.mem = {
      reports: new Map(),
      photos: new Map(),
      weather: new Map(),
      audit: new Map(),
      settings: new Map(),
      auto: 0
    };
    db.persist = false;
  }

  function openDb() {
    return new Promise(function (resolve) {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        initMemory('Trình duyệt không hỗ trợ IndexedDB');
        resolve();
        return;
      }
      var settled = false;
      var finish = function () {
        if (settled) return;
        settled = true;
        state.dbReady = true;
        resolve();
      };
      var req;
      try {
        req = indexedDB.open(CONFIG.dbName, CONFIG.dbVersion);
      } catch (err) {
        initMemory('Không mở được IndexedDB: ' + err.message);
        finish();
        return;
      }

      var timer = setTimeout(function () {
        if (settled) return;
        initMemory('IndexedDB phản hồi chậm — đang dùng bộ nhớ tạm');
        finish();
      }, 3500);

      req.onupgradeneeded = function () {
        var dbh = req.result;
        if (!dbh.objectStoreNames.contains('reports')) {
          var reports = dbh.createObjectStore('reports', { keyPath: 'id' });
          reports.createIndex('createdAt', 'createdAt');
          reports.createIndex('status', 'status');
          reports.createIndex('type', 'type');
          reports.createIndex('code', 'code', { unique: true });
          reports.createIndex('verifiedAt', 'verifiedAt');
          reports.createIndex('demo', 'demo');
        }
        if (!dbh.objectStoreNames.contains('photos')) {
          var photos = dbh.createObjectStore('photos', { keyPath: 'id' });
          photos.createIndex('reportId', 'reportId');
          photos.createIndex('createdAt', 'createdAt');
        }
        if (!dbh.objectStoreNames.contains('weather')) {
          dbh.createObjectStore('weather', { keyPath: 'id' });
        }
        if (!dbh.objectStoreNames.contains('audit')) {
          var audit = dbh.createObjectStore('audit', { keyPath: 'id', autoIncrement: true });
          audit.createIndex('ts', 'ts');
          audit.createIndex('action', 'action');
        }
        if (!dbh.objectStoreNames.contains('settings')) {
          dbh.createObjectStore('settings', { keyPath: 'key' });
        }
      };

      req.onsuccess = function () {
        clearTimeout(timer);
        if (settled) {
          try { req.result.close(); } catch (e) { /* ignore */ }
          return;
        }
        db.handle = req.result;
        db.mode = 'idb';
        db.error = '';
        db.handle.onversionchange = function () {
          try { db.handle.close(); } catch (e) { /* ignore */ }
          initMemory('Cơ sở dữ liệu đã được nâng cấp ở tab khác — dùng bộ nhớ tạm');
          renderDbStatus();
        };
        finish();
      };

      req.onerror = function () {
        clearTimeout(timer);
        initMemory('Không mở được IndexedDB: ' + (req.error && req.error.message ? req.error.message : 'lỗi không xác định'));
        finish();
      };

      req.onblocked = function () {
        initMemory('IndexedDB bị khóa bởi tab khác — dùng bộ nhớ tạm');
        finish();
      };
    });
  }

  function idbReq(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function storeReq(storeName, mode) {
    return db.handle.transaction(storeName, mode).objectStore(storeName);
  }

  async function dbGet(storeName, key) {
    if (db.mode === 'memory') return db.mem[storeName].get(key);
    return idbReq(storeReq(storeName, 'readonly').get(key));
  }

  async function dbGetAll(storeName) {
    if (db.mode === 'memory') return Array.from(db.mem[storeName].values());
    return idbReq(storeReq(storeName, 'readonly').getAll());
  }

  async function dbPut(storeName, value) {
    if (db.mode === 'memory') {
      if (storeName === 'audit' && value.id == null) {
        db.mem.auto += 1;
        value.id = db.mem.auto;
      }
      var key = value.key != null ? value.key : value.id;
      if (key == null) throw new Error('Bản ghi thiếu khóa');
      db.mem[storeName].set(key, value);
      return key;
    }
    return idbReq(storeReq(storeName, 'readwrite').put(value));
  }

  async function dbDelete(storeName, key) {
    if (db.mode === 'memory') { db.mem[storeName].delete(key); return; }
    return idbReq(storeReq(storeName, 'readwrite').delete(key));
  }

  async function dbClear(storeName) {
    if (db.mode === 'memory') {
      db.mem[storeName].clear();
      return;
    }
    return idbReq(storeReq(storeName, 'readwrite').clear());
  }

  async function dbCount(storeName) {
    if (db.mode === 'memory') {
      return db.mem[storeName].size;
    }
    return idbReq(storeReq(storeName, 'readonly').count());
  }

  /* ---------- Cài đặt (lưu trong IndexedDB, không localStorage) ---------- */
  async function settingGet(key, fallback) {
    try {
      var row = await dbGet('settings', key);
      if (row && Object.prototype.hasOwnProperty.call(row, 'value')) return row.value;
    } catch (e) { /* ignore */ }
    return fallback;
  }

  async function settingSet(key, value) {
    try { await dbPut('settings', { key: key, value: value, updatedAt: new Date().toISOString() }); }
    catch (e) { /* ignore */ }
  }

  async function loadSettings() {
    var terrain = await settingGet('areaTerrain', 7);
    terrain = Number(terrain);
    state.areaTerrain = TERRAIN[terrain] ? terrain : 7;
    var sim = await settingGet('sim', null);
    if (sim && typeof sim === 'object') {
      state.sim = {
        on: !!sim.on,
        rain: clamp(Number(sim.rain) || 120, 0, 300),
        intensity: clamp(Number(sim.intensity) || 25, 0, 60),
        terrain: TERRAIN[Number(sim.terrain)] ? Number(sim.terrain) : 7
      };
    }
  }

  /* ---------- Khóa quản trị gắn với IndexedDB (băm có muối, không plaintext) ---------- */
  var ADMIN_KEY = 'adminCredential';
  var ADMIN_MIN = 8;

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    var s = unescape(encodeURIComponent(str));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  function b64ToBytes(b64) {
    var s = atob(b64 || '');
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function randomBytes(n) {
    var out = new Uint8Array(n);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(out);
    else for (var i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
    return out;
  }

  function safeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function sha256Bytes(bytes) {
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    var l = bytes.length;
    var padded = new Uint8Array((Math.floor((l + 8) / 64) + 1) * 64);
    padded.set(bytes);
    padded[l] = 0x80;
    var dv = new DataView(padded.buffer);
    var bits = l * 8;
    dv.setUint32(padded.length - 8, Math.floor(bits / 4294967296), false);
    dv.setUint32(padded.length - 4, bits >>> 0, false);

    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Uint32Array(64);
    for (var off = 0; off < padded.length; off += 64) {
      for (var i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (i = 16; i < 64; i++) {
        var x = w[i - 15], y = w[i - 2];
        var s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        var s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + SHA_K[i] + w[i]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var out = new Uint8Array(32);
    var odv = new DataView(out.buffer);
    for (i = 0; i < 8; i++) odv.setUint32(i * 4, H[i], false);
    return out;
  }

  function fallbackDerive(password, saltBytes, iterations) {
    var pw = utf8Bytes(password);
    var block = new Uint8Array(saltBytes.length + pw.length);
    block.set(saltBytes);
    block.set(pw, saltBytes.length);
    var out = sha256Bytes(block);
    for (var i = 1; i < iterations; i++) {
      var next = new Uint8Array(saltBytes.length + out.length);
      next.set(saltBytes);
      next.set(out, saltBytes.length);
      out = sha256Bytes(next);
    }
    return bytesToB64(out);
  }

  function hasWebCrypto() {
    return !!(window.crypto && crypto.subtle && crypto.subtle.importKey && crypto.subtle.deriveBits);
  }

  async function deriveAdminHash(password, saltBytes, algo, iterations) {
    if (algo === 'PBKDF2-SHA256') {
      if (!hasWebCrypto()) throw new Error('Trình duyệt này không hỗ trợ Web Crypto để xác thực khóa đã lưu. Hãy mở trang qua localhost hoặc HTTPS.');
      var km = await crypto.subtle.importKey('raw', utf8Bytes(password), 'PBKDF2', false, ['deriveBits']);
      var bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: saltBytes, iterations: iterations, hash: 'SHA-256' },
        km, 256
      );
      return bytesToB64(new Uint8Array(bits));
    }
    return fallbackDerive(password, saltBytes, iterations || 4000);
  }

  async function createAdminCredential(password) {
    var salt = randomBytes(16);
    var useCrypto = hasWebCrypto();
    var algo = useCrypto ? 'PBKDF2-SHA256' : 'SHA256-ITER';
    var iterations = useCrypto ? 150000 : 4000;
    var hash = await deriveAdminHash(password, salt, algo, iterations);
    return {
      v: 1,
      algo: algo,
      iterations: iterations,
      salt: bytesToB64(salt),
      hash: hash,
      updatedAt: new Date().toISOString()
    };
  }

  async function verifyAdminPassword(password, cred) {
    if (!cred || !cred.hash || !cred.salt) return false;
    try {
      var hash = await deriveAdminHash(
        password,
        b64ToBytes(cred.salt),
        cred.algo || 'SHA256-ITER',
        Number(cred.iterations) || 4000
      );
      return safeEqual(hash, cred.hash);
    } catch (e) { return false; }
  }

  async function getAdminCredential() {
    var cred = await settingGet(ADMIN_KEY, null);
    return cred && typeof cred === 'object' && cred.hash && cred.salt ? cred : null;
  }

  async function refreshAdminGate() {
    var cred = await getAdminCredential();
    var login = $('#adminForm');
    var setup = $('#adminSetupForm');
    var note = $('#gateModeNote');
    if (login) login.hidden = !cred;
    if (setup) setup.hidden = !!cred;
    if (note) {
      note.textContent = cred
        ? 'Nhập mật khẩu quản trị đã thiết lập cho cơ sở dữ liệu này.'
        : 'Cơ sở dữ liệu chưa có khóa quản trị. Hãy tạo mật khẩu cho lần sử dụng đầu tiên.';
    }
  }

  /* ---------- Nhật ký kiểm toán ---------- */
  async function logAudit(action, detail, entityId, actor) {
    var row = {
      ts: new Date().toISOString(),
      action: action,
      detail: detail || '',
      entityId: entityId || '',
      actor: actor || (state.admin ? 'admin' : 'public'),
      demo: false
    };
    try {
      await dbPut('audit', row);
      state.audit.unshift(row);
      state.audit = state.audit.slice(0, 40);
    } catch (e) { /* ignore */ }
  }

  async function loadAudit(limit) {
    var rows = await dbGetAll('audit');
    rows.sort(function (a, b) { return new Date(b.ts) - new Date(a.ts); });
    state.audit = rows.slice(0, limit || 40);
    return state.audit;
  }

  /* ---------- Ảnh ---------- */
  async function savePhoto(blob, reportId, meta) {
    var row = {
      id: uid('photo'),
      reportId: reportId,
      blob: blob,
      width: meta.width,
      height: meta.height,
      bytes: blob.size,
      type: blob.type || 'image/jpeg',
      createdAt: new Date().toISOString()
    };
    await dbPut('photos', row);
    return row;
  }

  async function getPhoto(id) {
    if (!id) return null;
    return dbGet('photos', id);
  }

  async function deletePhoto(id) {
    if (!id) return;
    try { await dbDelete('photos', id); } catch (e) { /* ignore */ }
    if (state.photos[id] && state.photos[id].url) {
      try { URL.revokeObjectURL(state.photos[id].url); } catch (e) { /* ignore */ }
    }
    delete state.photos[id];
  }

  async function photoUrl(id) {
    if (!id) return '';
    if (state.photos[id] && state.photos[id].url) return state.photos[id].url;
    var row = await getPhoto(id);
    if (!row || !row.blob) return '';
    var url = URL.createObjectURL(row.blob);
    state.photos[id] = { url: url, row: row };
    return url;
  }

  /* ---------- Dữ liệu báo cáo ---------- */
  async function loadReports() {
    try {
      var rows = await dbGetAll('reports');
      rows.sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
      state.reports = rows;
    } catch (e) {
      state.reports = [];
      toast('Không đọc được dữ liệu báo cáo: ' + (e.message || e), 'err');
    }
    renderPendingBadges();
    return state.reports;
  }

  async function saveReportRecord(report) {
    await dbPut('reports', report);
  }

  async function deleteReportRecord(report) {
    if (!report) return;
    if (report.photoId) await deletePhoto(report.photoId);
    await dbDelete('reports', report.id);
  }

  function countByStatus(status) {
    return state.reports.filter(function (r) { return r.status === status; }).length;
  }

  function pendingReports() {
    return state.reports.filter(function (r) { return r.status === 'pending'; })
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
  }

  function renderDbStatus() {
    var chip = $('#dbChip');
    var text = $('#dbChipText');
    if (!chip || !text) return;
    chip.classList.toggle('is-memory', db.mode === 'memory');
    if (db.mode === 'pending') {
      text.textContent = 'Đang mở CSDL…';
      return;
    }
    text.textContent = db.mode === 'idb' ? 'IndexedDB sẵn sàng' : 'Bộ nhớ tạm (không bền vững)';
    chip.title = db.mode === 'idb'
      ? 'Cơ sở dữ liệu IndexedDB cục bộ · phiên bản lược đồ ' + CONFIG.schemaVersion
      : 'Không mở được IndexedDB. Dữ liệu chỉ tồn tại trong tab này — không dùng localStorage.';

    var mode = $('#reportStorageMode');
    if (mode) mode.textContent = db.mode === 'idb' ? 'IndexedDB' : 'Bộ nhớ tạm';
    var note = $('#reportStorageNote');
    if (note) {
      note.textContent = db.mode === 'idb'
        ? 'Báo cáo, ảnh và lịch sử kiểm duyệt được lưu trong IndexedDB với chỉ mục theo thời gian, trạng thái và loại sự cố.'
        : 'IndexedDB không khả dụng trong ngữ cảnh này. Dữ liệu chỉ nằm trong bộ nhớ tạm của tab và sẽ mất khi tải lại — không dùng localStorage.';
    }
    var gate = $('#gateDbInfo');
    if (gate) {
      gate.innerHTML = icon('i-database') + '<span>CSDL: <b>' + esc(CONFIG.dbName) + '</b> · ' +
        (db.mode === 'idb' ? 'IndexedDB' : 'bộ nhớ tạm') + ' · lược đồ v' + CONFIG.schemaVersion + '</span>';
    }
  }

  async function requestPersistence() {
    if (navigator.storage && navigator.storage.persist) {
      try { db.persist = await navigator.storage.persist(); } catch (e) { db.persist = false; }
    }
  }

  /* ================= 4. THỜI TIẾT, RỦI RO, BIỂU ĐỒ ================= */
  function bangkokHourKey(date) {
    var b = new Date(date.getTime() + 7 * 3600 * 1000);
    return b.getUTCFullYear() + '-' + pad2(b.getUTCMonth() + 1) + '-' + pad2(b.getUTCDate()) +
      'T' + pad2(b.getUTCHours()) + ':00';
  }

  function buildFallbackWeather() {
    var now = new Date();
    var series = [];
    var past = [];
    var i, t, mm, prob;
    for (i = -24; i < 24; i++) {
      t = new Date(now.getTime() + i * 3600 * 1000);
      var peak = Math.exp(-Math.pow((i - 6) / 6.5, 2));
      var second = Math.exp(-Math.pow((i + 10) / 5, 2)) * 0.5;
      mm = Math.max(0, (peak * 6.2 + second * 2.4) * (0.72 + 0.28 * Math.abs(Math.sin(i * 1.7))));
      mm = Math.round(mm * 10) / 10;
      prob = Math.round(clamp(18 + peak * 76 + second * 30, 5, 98));
      if (i < 0) past.push(mm);
      else series.push({ t: t.toISOString(), mm: mm, prob: prob });
    }
    var rain24 = series.reduce(function (s, x) { return s + x.mm; }, 0);
    var past24 = past.reduce(function (s, x) { return s + x; }, 0);
    var maxI = series.reduce(function (m, x) { return Math.max(m, x.mm); }, 0);
    var probMax = series.reduce(function (m, x) { return Math.max(m, x.prob); }, 0);
    return {
      fetchedAt: now.toISOString(),
      source: 'fallback',
      data: {
        rain24: round1(rain24),
        past24: round1(past24),
        maxIntensity: round1(maxI),
        maxTime: (series.filter(function (x) { return x.mm === maxI; })[0] || series[0] || {}).t || now.toISOString(),
        probMax: probMax,
        series: series,
        current: {
          temp: 24.6,
          humidity: 88,
          wind: 12,
          precip: series[0] ? series[0].mm : 0,
          code: 61,
          time: now.toISOString()
        }
      }
    };
  }

  function normalizeWeather(payload) {
    var hourly = payload && payload.hourly;
    if (!hourly || !Array.isArray(hourly.time) || !hourly.time.length) {
      throw new Error('Dữ liệu Open-Meteo không hợp lệ');
    }
    var nowKey = bangkokHourKey(new Date());
    var idx = hourly.time.findIndex(function (t) { return t.slice(0, 13) + ':00' >= nowKey; });
    if (idx < 0) idx = Math.max(0, hourly.time.length - 25);
    if (idx > 0 && hourly.time[idx] > nowKey) idx = Math.max(0, idx - 1);

    var series = [];
    var rain24 = 0;
    var maxI = 0;
    var maxTime = hourly.time[idx];
    var probMax = 0;
    var i, mm, prob;
    for (i = idx; i < Math.min(hourly.time.length, idx + 24); i++) {
      mm = Number(hourly.precipitation && hourly.precipitation[i]) || 0;
      prob = Number(hourly.precipitation_probability && hourly.precipitation_probability[i]) || 0;
      series.push({ t: hourly.time[i], mm: round1(mm), prob: prob });
      rain24 += mm;
      if (mm > maxI) { maxI = mm; maxTime = hourly.time[i]; }
      if (prob > probMax) probMax = prob;
    }
    var past24 = 0;
    for (i = Math.max(0, idx - 24); i < idx; i++) {
      past24 += Number(hourly.precipitation && hourly.precipitation[i]) || 0;
    }
    var cur = payload.current || {};
    return {
      fetchedAt: new Date().toISOString(),
      source: 'open-meteo',
      data: {
        rain24: round1(rain24),
        past24: round1(past24),
        maxIntensity: round1(maxI),
        maxTime: maxTime,
        probMax: probMax,
        series: series,
        current: {
          temp: cur.temperature_2m != null ? cur.temperature_2m : null,
          humidity: cur.relative_humidity_2m != null ? cur.relative_humidity_2m : null,
          wind: cur.wind_speed_10m != null ? cur.wind_speed_10m : null,
          precip: cur.precipitation != null ? cur.precipitation : null,
          code: cur.weather_code != null ? cur.weather_code : null,
          time: cur.time || new Date().toISOString()
        }
      }
    };
  }

  async function fetchWeather() {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 12000);
    try {
      var res = await fetch(CONFIG.weatherUrl, {
        signal: ctrl ? ctrl.signal : undefined,
        cache: 'no-store',
        headers: { 'Accept': 'application/json' }
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var payload = await res.json();
      var normalized = normalizeWeather(payload);
      state.weather = normalized;
      state.weatherSource = 'open-meteo';
      try {
        await dbPut('weather', {
          id: 'anhson',
          fetchedAt: normalized.fetchedAt,
          source: normalized.source,
          data: normalized.data
        });
      } catch (e) { /* ignore */ }
      return normalized;
    } finally {
      clearTimeout(timer);
    }
  }

  function useCachedWeather(row) {
    if (!row || !row.data) return false;
    state.weather = {
      fetchedAt: row.fetchedAt,
      source: 'cache',
      data: row.data
    };
    state.weatherSource = 'cache';
    return true;
  }

  async function initWeather(force) {
    state.weatherLoading = true;
    var cacheRow = null;
    try { cacheRow = await dbGet('weather', 'anhson'); } catch (e) { cacheRow = null; }
    if (cacheRow) useCachedWeather(cacheRow);
    else {
      var fallback = buildFallbackWeather();
      state.weather = fallback;
      state.weatherSource = 'fallback';
    }
    renderWeather();
    renderRiskViews();
    renderChart();

    var age = cacheRow ? Date.now() - new Date(cacheRow.fetchedAt).getTime() : Infinity;
    if (!force && cacheRow && age < CONFIG.weatherTtlMs) {
      state.weatherLoading = false;
      return;
    }
    try {
      await fetchWeather();
      renderWeather();
      renderRiskViews();
      renderChart();
      renderFormSummary();
      if (force) toast('Đã cập nhật dự báo mưa từ Open-Meteo.', 'ok');
    } catch (err) {
      if (cacheRow) {
        state.weather = { fetchedAt: cacheRow.fetchedAt, source: 'cache', data: cacheRow.data };
        state.weatherSource = 'cache';
        toast('Không kết nối được Open-Meteo. Đang dùng dự báo lưu gần nhất.', 'warn', 5200);
      } else {
        state.weather = buildFallbackWeather();
        state.weatherSource = 'fallback';
        toast('Không tải được dự báo. Đang hiển thị dữ liệu minh họa — hãy kiểm tra mạng.', 'warn', 5600);
      }
      renderWeather();
      renderRiskViews();
      renderChart();
      renderFormSummary();
    } finally {
      state.weatherLoading = false;
    }
  }

  function weatherSourceLabel(src) {
    if (src === 'open-meteo') return 'Open-Meteo';
    if (src === 'cache') return 'Bộ nhớ đệm';
    if (src === 'fallback') return 'Dữ liệu minh họa';
    return 'Đang tải';
  }

  function renderWeather() {
    var w = state.weather && state.weather.data ? state.weather.data : null;
    var src = state.weather ? state.weather.source : 'none';
    var label = weatherSourceLabel(src);
    var updated = state.weather ? (src === 'fallback' ? 'Chưa có dữ liệu thật' : 'Cập nhật ' + fmtTime(state.weather.fetchedAt)) : 'Chưa cập nhật';

    var nowLabel = $('#weatherNowLabel');
    if (nowLabel) nowLabel.textContent = w && w.current && w.current.code != null
      ? (WEATHER_CODES[w.current.code] || 'Thời tiết hiện tại')
      : (w ? 'Thời tiết hiện tại' : 'Đang kết nối…');

    var srcPill = $('#weatherSourcePill');
    if (srcPill) srcPill.innerHTML = icon(src === 'fallback' ? 'i-info' : 'i-database') + esc(label);
    var srcBadge = $('#alertSourceBadge');
    if (srcBadge) srcBadge.innerHTML = icon(src === 'fallback' ? 'i-info' : 'i-database') + esc(label);
    var timeBadge = $('#alertTimeBadge');
    if (timeBadge) timeBadge.innerHTML = icon('i-clock') + esc(updated);

    var set = function (sel, val) { var el = $(sel); if (el) el.textContent = val; };
    set('#weatherTemp', w && w.current && w.current.temp != null ? Math.round(w.current.temp) : '—');
    set('#weatherHumidity', w && w.current && w.current.humidity != null ? Math.round(w.current.humidity) + '%' : '—');
    set('#weatherWind', w && w.current && w.current.wind != null ? Math.round(w.current.wind) + ' km/h' : '—');
    set('#weatherProb', w ? w.probMax + '%' : '—');
    set('#weatherTotal', w ? num(w.rain24, 1) + ' mm' : '—');
    set('#weatherNowSub', w
      ? 'Mưa 24 giờ tới: ' + num(w.rain24, 1) + ' mm · xác suất cao nhất ' + w.probMax + '%'
      : 'Dự báo mưa 24 giờ tới tại trạm Anh Sơn');
    set('#weatherUpdated', updated);

    set('#kpiRain', w ? num(w.rain24, 1) : '—');
    var kpiRainSmall = $('#kpiRain small');
    if (!kpiRainSmall && $('#kpiRain')) $('#kpiRain').innerHTML = esc(w ? num(w.rain24, 1) : '—') + ' <small>mm</small>';
    set('#kpiRainProb', w ? 'Xác suất cao nhất ' + w.probMax + '%' : 'Đang chờ dữ liệu');
    set('#kpiMax', w ? num(w.maxIntensity, 1) : '—');
    if ($('#kpiMax') && w) $('#kpiMax').innerHTML = esc(num(w.maxIntensity, 1)) + ' <small>mm/h</small>';
    set('#kpiMaxTime', w ? 'Đỉnh lúc ' + fmtTime(w.maxTime) : 'Cường độ mưa lớn nhất');
    set('#kpiPast', w ? num(w.past24, 1) : '—');
    if ($('#kpiPast') && w) $('#kpiPast').innerHTML = esc(num(w.past24, 1)) + ' <small>mm</small>';
    set('#chartRange', w ? '24 giờ tới · từ ' + fmtTime(w.series[0] && w.series[0].t) : '24 giờ tới');
  }

  function gaugeMarkup(R, compact) {
    var level = classify(R);
    var color = level.key === 'safe' ? '#0f6b4f' : level.key === 'watch' ? '#c98513' : '#b4232a';
    var C = 326.73;
    var off = C * (1 - clamp(R, 0, 10) / 10);
    return '<svg viewBox="0 0 120 120" role="img" aria-label="Điểm rủi ro ' + num(R, 1) + ' trên 10">' +
      '<circle cx="60" cy="60" r="52" fill="none" stroke="#e3ece9" stroke-width="10"></circle>' +
      '<circle cx="60" cy="60" r="52" fill="none" stroke="' + color + '" stroke-width="10" stroke-linecap="round" ' +
      'stroke-dasharray="' + C + '" stroke-dashoffset="' + off + '" transform="rotate(-90 60 60)"></circle>' +
      (compact ? '' : '<text x="60" y="58" text-anchor="middle" font-size="26" font-weight="800" fill="#0d2730">' + num(R, 1) + '</text>' +
        '<text x="60" y="76" text-anchor="middle" font-size="9" font-weight="700" fill="#5a7179">TRÊN 10</text>') +
      '</svg>';
  }

  function pillClass(levelKey) {
    return levelKey === 'safe' ? 'pill pill-safe' : levelKey === 'watch' ? 'pill pill-watch' : 'pill pill-danger';
  }

  function renderRiskViews() {
    var risk = activeRisk();
    var lvl = risk.level;
    var sim = state.sim.on;

    var panel = $('#alertPanel');
    if (panel) {
      panel.setAttribute('data-level', lvl.key);
      panel.classList.toggle('is-sim', sim);
    }
    var levelLabel = $('#levelLabel');
    if (levelLabel) levelLabel.textContent = (sim ? 'MÔ PHỎNG · ' : '') + lvl.label;
    var alertTitle = $('#alertTitle');
    if (alertTitle) alertTitle.textContent = lvl.title + (sim ? ' (kịch bản minh họa)' : '');
    var advice = $('#alertAdvice');
    if (advice) advice.textContent = levelAdvice(lvl.key);
    var score = $('#alertScore');
    if (score) score.textContent = num(risk.R, 1);
    var ring = $('#scoreRingValue');
    if (ring) ring.style.strokeDashoffset = String(326.73 * (1 - clamp(risk.R, 0, 10) / 10));
    var simBadge = $('#simBadge');
    if (simBadge) simBadge.hidden = !sim;

    var riskPill = $('#riskLevelPill');
    if (riskPill) {
      riskPill.className = pillClass(lvl.key);
      riskPill.innerHTML = icon('i-shield') + esc(lvl.label);
    }
    var gauge = $('#riskGauge');
    if (gauge) gauge.innerHTML = gaugeMarkup(risk.R, false);
    var gaugeLabel = $('#gaugeLabel');
    if (gaugeLabel) gaugeLabel.textContent = lvl.label + ' · R = ' + num(risk.R, 1);
    var gaugeHint = $('#gaugeHint');
    if (gaugeHint) gaugeHint.textContent = 'Cộng đồng: ' + risk.communityCount + ' báo cáo đã xác thực / 24h';

    var set = function (sel, val) { var el = $(sel); if (el) el.textContent = val; };
    set('#wRain', num(risk.wRain, 1));
    set('#cRain', num(risk.cRain, 2));
    set('#wTerrain', num(risk.wTerrain, 1));
    set('#cTerrain', num(risk.cTerrain, 2));
    set('#wCommunity', num(risk.wCommunity, 1));
    set('#cCommunity', num(risk.cCommunity, 2));
    set('#rainHint', '24h: ' + num(risk.rain24, 1) + ' mm · đỉnh ' + num(risk.maxIntensity, 1) + ' mm/h');
    set('#terrainHint', (TERRAIN[state.areaTerrain] || TERRAIN[7]).label);
    set('#cdHint', risk.communityCount + ' báo cáo / 24h');
    var barRain = $('#barRain');
    if (barRain) barRain.style.width = (risk.wRain / 10 * 100) + '%';
    var barTerrain = $('#barTerrain');
    if (barTerrain) barTerrain.style.width = (risk.wTerrain / 10 * 100) + '%';
    var barCommunity = $('#barCommunity');
    if (barCommunity) barCommunity.style.width = (risk.wCommunity / 10 * 100) + '%';

    set('#kpiVerified', String(verifiedWithinWindow().length));
    var pendingCount = countByStatus('pending');
    set('#kpiPending', pendingCount + ' báo cáo đang chờ');
    set('#headerPending', String(pendingCount));
    var hp = $('#headerPending');
    if (hp) hp.hidden = pendingCount === 0;

    /* Thẻ rủi ro trong tab bản đồ */
    var mapPill = $('#mapRiskPill');
    if (mapPill) {
      mapPill.className = pillClass(lvl.key);
      mapPill.innerHTML = icon('i-shield') + esc(lvl.label);
    }
    var mapGauge = $('#mapRiskGauge');
    if (mapGauge) mapGauge.innerHTML = gaugeMarkup(risk.R, true);
    set('#mapRiskScore', num(risk.R, 1));
    set('#mapRiskLabel', lvl.label + (sim ? ' · mô phỏng' : ''));
    set('#mapWrain', num(risk.wRain, 1));
    set('#mapWterrain', num(risk.wTerrain, 1));
    set('#mapWcommunity', num(risk.wCommunity, 1));

    var simState = $('#simState');
    if (simState) simState.textContent = sim ? 'Đang mô phỏng' : 'Đang dùng dự báo';
    var simCard = $('.sim-card');
    if (simCard) simCard.classList.toggle('is-active', sim);
    var simEnable = $('#simEnable');
    if (simEnable) simEnable.checked = sim;
    var areaTerrain = $('#areaTerrain');
    if (areaTerrain) areaTerrain.value = String(state.areaTerrain);
    var simTerrain = $('#simTerrain');
    if (simTerrain) simTerrain.value = String(state.sim.terrain);

    set('#printR', num(risk.R, 1) + ' / 10 · ' + lvl.label);
    renderFormSummary();
  }

  function drawRainChart() {
    var host = $('#rainChart');
    if (!host) return;
    var w = state.weather && state.weather.data ? state.weather.data : null;
    if (!w || !w.series || !w.series.length) {
      host.innerHTML = '<div class="chart-empty">' + icon('i-rain') + '<span>Chưa có dữ liệu dự báo để vẽ biểu đồ.</span></div>';
      state.chartSeries = [];
      return;
    }
    var series = w.series;
    state.chartSeries = series;
    var W = 760, H = 250, padL = 36, padR = 14, padT = 14, padB = 30;
    var iw = W - padL - padR, ih = H - padT - padB;
    var maxMm = Math.max(2, Math.ceil(Math.max.apply(null, series.map(function (x) { return x.mm; })) / 2) * 2);
    var bw = iw / series.length;
    var bars = '', grid = '', labels = '', probs = '';
    var j;
    for (j = 0; j <= 4; j++) {
      var gy = padT + ih * j / 4;
      var gv = maxMm * (1 - j / 4);
      grid += '<line class="grid-line" x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '"></line>' +
        '<text class="axis-text" x="' + (padL - 6) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end">' + (gv === 0 ? '0' : num(gv, 1)) + '</text>';
    }
    var probPoints = [];
    series.forEach(function (x, i) {
      var bh = Math.max(x.mm > 0 ? 1.5 : 0, (x.mm / maxMm) * ih);
      var bx = padL + i * bw + bw * 0.18;
      var bwid = Math.max(2, bw * 0.64);
      var by = padT + ih - bh;
      bars += '<rect class="rain-bar" x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + bwid.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="2.5">' +
        '<title>' + fmtTime(x.t) + ' · ' + num(x.mm, 1) + ' mm/giờ · xác suất ' + x.prob + '%</title></rect>';
      var py = padT + ih - (x.prob / 100) * ih;
      probPoints.push([padL + i * bw + bw / 2, py]);
      if (i % 3 === 0) {
        labels += '<text class="axis-text" x="' + (padL + i * bw + bw / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + fmtTime(x.t) + '</text>';
      }
    });
    probs = '<polyline points="' + probPoints.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') +
      '" fill="none" stroke="#0f6b4f" stroke-width="1.6" stroke-dasharray="4 3" opacity=".75"></polyline>';
    var last = probPoints[probPoints.length - 1];
    var first = probPoints[0];
    var area = '<path class="rain-area" d="M' + first[0].toFixed(1) + ',' + (padT + ih) + ' L' +
      probPoints.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' L') +
      ' L' + last[0].toFixed(1) + ',' + (padT + ih) + ' Z" opacity=".18"></path>';

    host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<defs><linearGradient id="rainBarGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#2f93b8"></stop><stop offset="100%" stop-color="#8ecad8"></stop></linearGradient>' +
      '<linearGradient id="rainAreaGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#0f6b4f"></stop><stop offset="100%" stop-color="#bfe6d7"></stop></linearGradient></defs>' +
      grid + area + bars + probs + labels + '</svg>';
  }

  function renderChart() {
    drawRainChart();
  }

  function renderHotspots() {
    var host = $('#hotspotList');
    var mapHost = $('#mapHotspotList');
    var list = state.reports.filter(function (r) { return r.status !== 'rejected'; })
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
    var recent = list.slice(0, 5);
    if (host) {
      if (!recent.length) {
        host.innerHTML = '<div class="hotspot-empty">Chưa có báo cáo cộng đồng. Hãy gửi báo cáo đầu tiên từ tab <b>Gửi báo cáo</b>.</div>';
      } else {
        host.innerHTML = recent.map(function (r) {
          var lvl = classify(Number(r.R) || 0);
          return '<a class="hotspot-item" href="#/reports" data-focus-report="' + esc(r.id) + '">' +
            '<span class="hs-ico ' + lvl.key + '">' + icon((TYPES[r.type] || TYPES.khac).icon) + '</span>' +
            '<span class="hs-body"><b>' + esc(r.locationName || (TYPES[r.type] || TYPES.khac).label) + '</b>' +
            '<span>' + esc((TYPES[r.type] || TYPES.khac).short) + ' · ' + timeAgo(r.createdAt) + ' · ' + STATUS[r.status] + '</span></span>' +
            '<span class="hs-meta"><span class="hs-r">' + num(Number(r.R) || 0, 1) + '</span>' +
            '<span class="status-badge ' + esc(r.status) + '">' + esc(STATUS[r.status] || '') + '</span></span></a>';
        }).join('');
      }
    }
    if (mapHost) {
      var all = list.slice(0, 14);
      var count = $('#mapHotspotCount');
      if (count) count.textContent = String(all.length);
      if (!all.length) {
        mapHost.innerHTML = '<div class="mini-empty">Chưa có điểm cộng đồng.</div>';
      } else {
        mapHost.innerHTML = all.map(function (r) {
          var lvl = classify(Number(r.R) || 0);
          return '<button type="button" class="map-hotspot-item" data-fly-report="' + esc(r.id) + '">' +
            '<span class="mh-dot ' + lvl.key + '"></span>' +
            '<span class="mh-body"><b>' + esc(r.locationName || (TYPES[r.type] || TYPES.khac).label) + '</b>' +
            '<span>' + esc((TYPES[r.type] || TYPES.khac).short) + ' · ' + timeAgo(r.createdAt) + '</span></span>' +
            '<span class="mh-r">R ' + num(Number(r.R) || 0, 1) + '</span></button>';
        }).join('');
      }
    }
    var mapDataPill = $('#mapDataPill');
    if (mapDataPill) {
      var visible = state.reports.filter(function (r) { return r.status === 'verified' || r.status === 'pending'; }).length;
      mapDataPill.innerHTML = icon('i-layers') + 'Hiển thị ' + visible + ' điểm';
    }
  }

  /* ================= 5. BẢN ĐỒ LEAFTLET & WINDY ================= */
  var mapCore = {
    main: null,
    picker: null,
    base: null,
    draftMarker: null,
    pickerMarker: null,
    layers: null,
    reportMarkers: {},
    initialized: false,
    pickerReady: false,
    currentBase: 'street'
  };

  function hasLeaflet() { return typeof window.L !== 'undefined' && window.L && window.L.map; }

  function fmtCoord(lat, lng) {
    if (!isFinite(lat) || !isFinite(lng)) return '—';
    return num(lat, 5) + '°B · ' + num(lng, 5) + '°Đ';
  }

  function baseLayerDefs() {
    return {
      street: {
        url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        options: { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }
      },
      topo: {
        url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
        options: { maxZoom: 17, attribution: '&copy; OpenStreetMap, SRTM · OpenTopoMap (CC BY-SA)' }
      },
      sat: {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        options: { maxZoom: 18, attribution: 'Ảnh vệ tinh &copy; Esri, Maxar, Earthstar Geographics' }
      }
    };
  }

  function makeTileLayer(key) {
    var def = baseLayerDefs()[key] || baseLayerDefs().street;
    return L.tileLayer(def.url, def.options);
  }

  function pinIcon(kind, label, anchor) {
    return L.divIcon({
      className: 'pin-marker ' + kind,
      html: '<div class="pm"><span>' + esc(label || '') + '</span></div>',
      iconSize: [26, 26],
      iconAnchor: anchor || [13, 26],
      popupAnchor: [0, -22]
    });
  }

  function stationPopup() {
    return '<div class="lp-head"><b>Trạm quan trắc Anh Sơn</b><span>Điểm tham chiếu dữ liệu mưa</span></div>' +
      '<div class="lp-body"><p>18,9325°B · 105,0764°Đ</p>' +
      '<div class="lp-meta"><span>Open-Meteo</span><span>W mưa theo dự báo 24h</span></div></div>';
  }

  function surveyPopup(p) {
    return '<div class="lp-head"><b>' + esc(p.name) + '</b><span>' +
      (p.kind === 'shelter' ? 'Nơi an toàn / điểm tập kết' : 'Điểm khảo sát nguy cơ') + '</span></div>' +
      '<div class="lp-body"><p>' + esc(p.note) + '</p>' +
      '<div class="lp-meta"><span>' + fmtCoord(p.lat, p.lng) + '</span><span>' +
      (p.kind === 'shelter' ? 'An toàn' : 'Theo dõi') + '</span></div></div>';
  }

  function reportPopup(r) {
    var lvl = classify(Number(r.R) || 0);
    var type = TYPES[r.type] || TYPES.khac;
    return '<div class="lp-head"><b>' + esc(r.locationName || type.label) + '</b><span>' +
      esc(type.label) + ' · R ' + num(Number(r.R) || 0, 1) + ' (' + esc(lvl.label) + ')</span></div>' +
      '<div class="lp-body">' +
      (r.photoId ? '<div class="lp-photo-slot" data-photo="' + esc(r.photoId) + '"></div>' : '') +
      '<p>' + esc(r.desc || 'Không có mô tả.') + '</p>' +
      '<div class="lp-meta"><span>' + esc(STATUS[r.status]) + ' · ' + timeAgo(r.createdAt) + '</span>' +
      '<span>' + fmtCoord(Number(r.lat), Number(r.lng)) + '</span></div></div>';
  }

  function bindReportPopup(marker, r) {
    marker.bindPopup(reportPopup(r), { maxWidth: 260 });
    marker.on('popupopen', async function () {
      if (!r.photoId) return;
      var url = await photoUrl(r.photoId);
      if (!url) return;
      var slot = document.querySelector('.lp-photo-slot[data-photo="' + r.photoId + '"]');
      if (slot) {
        slot.innerHTML = '<img class="lp-photo" src="' + url + '" alt="Ảnh hiện trường" loading="lazy">';
      }
    });
  }

  function initMainMap() {
    if (!hasLeaflet() || mapCore.main) {
      if (mapCore.main) setTimeout(function () { mapCore.main.invalidateSize(); }, 120);
      return;
    }
    var host = $('#map');
    if (!host) return;
    try {
      var map = L.map(host, { zoomControl: true, scrollWheelZoom: true, minZoom: 8, maxZoom: 19 })
        .setView([BASE.lat, BASE.lng], 13);
      mapCore.main = map;
      mapCore.base = makeTileLayer(mapCore.currentBase).addTo(map);
      mapCore.layers = {
        station: L.layerGroup().addTo(map),
        survey: L.layerGroup().addTo(map),
        verified: L.layerGroup().addTo(map),
        pending: L.layerGroup().addTo(map)
      };

      L.marker([BASE.lat, BASE.lng], {
        icon: pinIcon('station', iconText('T'), [13, 13]),
        title: 'Trạm quan trắc Anh Sơn',
        zIndexOffset: 900
      }).bindPopup(stationPopup()).addTo(mapCore.layers.station);

      SURVEY_POINTS.forEach(function (p) {
        L.marker([p.lat, p.lng], {
          icon: pinIcon(p.kind === 'shelter' ? 'shelter' : 'survey', p.kind === 'shelter' ? 'A' : '!', [13, 13]),
          title: p.name
        }).bindPopup(surveyPopup(p)).addTo(mapCore.layers.survey);
      });

      renderMapLayers(true);

      map.on('click', function (e) {
        setDraft(e.latlng.lat, e.latlng.lng, 'map');
      });
      map.on('mousemove', function (e) {
        var el = $('#mapCoords');
        if (el) el.textContent = fmtCoord(e.latlng.lat, e.latlng.lng);
      });
      map.on('zoomend', function () {
        var z = $('#mapZoom');
        if (z) z.textContent = String(map.getZoom());
      });
      map.on('moveend', function () {
        var z = $('#mapZoom');
        if (z) z.textContent = String(map.getZoom());
      });

      setTimeout(function () { map.invalidateSize(); }, 180);
      mapCore.initialized = true;
    } catch (err) {
      toast('Không khởi tạo được bản đồ Leaflet: ' + (err.message || err), 'err');
    }
  }

  function iconText(t) { return t; }

  function renderMapLayers(first) {
    var map = mapCore.main;
    if (!map || !mapCore.layers) return;
    mapCore.layers.verified.clearLayers();
    mapCore.layers.pending.clearLayers();
    mapCore.reportMarkers = {};
    state.reports.forEach(function (r) {
      if (r.status === 'rejected') return;
      var lat = Number(r.lat), lng = Number(r.lng);
      if (!isFinite(lat) || !isFinite(lng)) return;
      var lvl = classify(Number(r.R) || 0);
      var kind = r.status === 'pending' ? 'pending' : lvl.key;
      var type = TYPES[r.type] || TYPES.khac;
      var marker = L.marker([lat, lng], {
        icon: pinIcon(kind, type.short.charAt(0), [13, 26]),
        title: (r.locationName || type.label) + ' — ' + STATUS[r.status],
        zIndexOffset: r.status === 'pending' ? 300 : 500
      });
      bindReportPopup(marker, r);
      marker.addTo(mapCore.layers[r.status === 'pending' ? 'pending' : 'verified']);
      mapCore.reportMarkers[r.id] = marker;
    });
    if (first) {
      var zoom = $('#mapZoom');
      if (zoom) zoom.textContent = String(map.getZoom());
      var coords = $('#mapCoords');
      if (coords) coords.textContent = fmtCoord(BASE.lat, BASE.lng);
    }
  }

  function setDraft(lat, lng, from) {
    lat = Number(lat); lng = Number(lng);
    if (!isFinite(lat) || !isFinite(lng)) return;
    state.draft = { lat: lat, lng: lng, from: from || 'map' };
    var banner = $('#mapDraftBanner');
    if (banner) banner.hidden = false;
    var coords = $('#mapDraftCoords');
    if (coords) coords.textContent = fmtCoord(lat, lng);
    if (mapCore.main) {
      updateDraftMarker(mapCore.main);
      updateMapCoordsLabel(lat, lng);
    }
    if (mapCore.picker) {
      updatePickerMarker();
    }
    syncDraftToForm();
    if (from === 'map') toast('Đã chọn vị trí. Bấm <b>Dùng vị trí này</b> để chuyển sang biểu mẫu.', 'ok', 3200);
  }

  function updateDraftMarker(map) {
    if (!map || !state.draft) return;
    if (!mapCore.draftMarker) {
      mapCore.draftMarker = L.marker([state.draft.lat, state.draft.lng], {
        icon: L.divIcon({ className: 'draft-pin', html: '<div class="dp"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
        zIndexOffset: 1200,
        interactive: false
      }).addTo(map);
    } else {
      mapCore.draftMarker.setLatLng([state.draft.lat, state.draft.lng]);
    }
  }

  function updateMapCoordsLabel(lat, lng) {
    var coords = $('#mapCoords');
    if (coords) coords.textContent = fmtCoord(lat, lng);
    var z = $('#mapZoom');
    if (z && mapCore.main) z.textContent = String(mapCore.main.getZoom());
  }

  function clearDraft(keepForm) {
    state.draft = null;
    var banner = $('#mapDraftBanner');
    if (banner) banner.hidden = true;
    if (mapCore.draftMarker && mapCore.main) {
      mapCore.main.removeLayer(mapCore.draftMarker);
      mapCore.draftMarker = null;
    }
    if (mapCore.pickerMarker && mapCore.picker) {
      mapCore.picker.removeLayer(mapCore.pickerMarker);
      mapCore.pickerMarker = null;
    }
    if (!keepForm) {
      var lat = $('#rLat'), lng = $('#rLng');
      if (lat) lat.value = '';
      if (lng) lng.value = '';
      setGpsStatus('Đã xóa vị trí. Bấm bản đồ hoặc dùng GPS để chọn lại.', '');
      renderFormSummary();
    }
  }

  function syncDraftToForm() {
    if (!state.draft) return;
    var lat = $('#rLat'), lng = $('#rLng');
    if (lat) lat.value = String(state.draft.lat).replace('.', ',');
    if (lng) lng.value = String(state.draft.lng).replace('.', ',');
    setGpsStatus('Đã chọn vị trí ' + fmtCoord(state.draft.lat, state.draft.lng) +
      (state.draft.from === 'gps' ? ' từ GPS.' : ' trên bản đồ.'), 'ok');
    renderFormSummary();
  }

  function setGpsStatus(text, tone) {
    var el = $('#gpsStatus');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-ok', tone === 'ok');
    el.classList.toggle('is-warn', tone === 'warn');
  }

  function initPickerMap() {
    if (!hasLeaflet() || mapCore.picker) {
      if (mapCore.picker) setTimeout(function () { mapCore.picker.invalidateSize(); }, 120);
      return;
    }
    var host = $('#pickerMap');
    if (!host) return;
    try {
      var center = state.draft ? [state.draft.lat, state.draft.lng] : [BASE.lat, BASE.lng];
      var map = L.map(host, { zoomControl: true, scrollWheelZoom: false, minZoom: 8, maxZoom: 19 })
        .setView(center, 14);
      mapCore.picker = map;
      makeTileLayer('street').addTo(map);
      map.on('click', function (e) {
        setDraft(e.latlng.lat, e.latlng.lng, 'map');
        map.setView([e.latlng.lat, e.latlng.lng], Math.max(map.getZoom(), 14));
      });
      updatePickerMarker();
      setTimeout(function () { map.invalidateSize(); }, 180);
      mapCore.pickerReady = true;
    } catch (err) {
      toast('Không tải được bản đồ chọn vị trí: ' + (err.message || err), 'err');
    }
  }

  function updatePickerMarker() {
    var map = mapCore.picker;
    if (!map || !state.draft) return;
    if (!mapCore.pickerMarker) {
      mapCore.pickerMarker = L.marker([state.draft.lat, state.draft.lng], {
        icon: L.divIcon({ className: 'draft-pin', html: '<div class="dp"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
        zIndexOffset: 900
      }).addTo(map);
    } else {
      mapCore.pickerMarker.setLatLng([state.draft.lat, state.draft.lng]);
    }
  }

  function switchBase(key) {
    mapCore.currentBase = key;
    $$('#baseSwitcher button').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-base') === key);
    });
    if (mapCore.main) {
      if (mapCore.base) mapCore.main.removeLayer(mapCore.base);
      mapCore.base = makeTileLayer(key).addTo(mapCore.main);
    }
  }

  function toggleLayer(name, on) {
    var map = mapCore.main;
    if (!map || !mapCore.layers || !mapCore.layers[name]) return;
    if (on) {
      if (!map.hasLayer(mapCore.layers[name])) map.addLayer(mapCore.layers[name]);
    } else {
      if (map.hasLayer(mapCore.layers[name])) map.removeLayer(mapCore.layers[name]);
    }
  }

  function visibleBounds() {
    var map = mapCore.main;
    if (!map || !mapCore.layers) return null;
    var bounds = L.latLngBounds([]);
    var added = 0;
    Object.keys(mapCore.layers).forEach(function (k) {
      if (!map.hasLayer(mapCore.layers[k])) return;
      mapCore.layers[k].eachLayer(function (m) {
        if (m.getLatLng) { bounds.extend(m.getLatLng()); added++; }
      });
    });
    return added >= 2 ? bounds : null;
  }

  function fitMap() {
    var map = mapCore.main;
    if (!map) return;
    var b = visibleBounds();
    if (b && b.isValid()) map.fitBounds(b.pad(0.18), { maxZoom: 15 });
    else map.setView([BASE.lat, BASE.lng], 13);
  }

  function focusReportOnMap(id) {
    var r = state.reports.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    navigateTo('map');
    setMapView('field');
    setTimeout(function () {
      initMainMap();
      var map = mapCore.main;
      if (!map) return;
      map.invalidateSize();
      map.setView([Number(r.lat), Number(r.lng)], 16);
      var marker = mapCore.reportMarkers[id];
      if (marker) {
        setTimeout(function () { marker.openPopup(); }, 260);
      }
    }, 180);
  }

  function toggleFullscreenMap() {
    var card = $('#mapCard');
    if (!card) return;
    var on = card.classList.toggle('is-fullscreen');
    document.body.classList.toggle('has-fullscreen-map', on);
    var btn = $('#mapFullscreenBtn');
    if (btn) btn.innerHTML = icon('i-fullscreen') + (on ? 'Thoát toàn màn hình' : 'Toàn màn hình');
    setTimeout(function () {
      if (mapCore.main) mapCore.main.invalidateSize();
      if (mapCore.picker) mapCore.picker.invalidateSize();
    }, 160);
  }

  /* ---------- Windy ---------- */
  function buildWindyUrl() {
    var overlay = state.windyOverlay;
    var product = state.windyProduct;
    var params = [
      'lat=' + BASE.lat,
      'lon=' + BASE.lng,
      'detailLat=' + BASE.lat,
      'detailLon=' + BASE.lng,
      'zoom=10',
      'level=surface',
      'overlay=' + encodeURIComponent(overlay),
      'product=' + encodeURIComponent(product),
      'menu=',
      'message=',
      'marker=true',
      'calendar=now',
      'pressure=',
      'type=map',
      'location=coordinates',
      'detail=',
      'metricWind=km%2Fh',
      'metricTemp=%C2%B0C'
    ];
    if (overlay === 'radar') params.push('radarRange=-1');
    return 'https://embed.windy.com/embed2.html?' + params.join('&');
  }

  function ensureWindy() {
    var frame = $('#windyFrame');
    if (!frame) return;
    var src = buildWindyUrl();
    if (frame.getAttribute('data-src') !== src) {
      frame.setAttribute('data-src', src);
      frame.src = src;
    }
    var open = $('#windyOpen');
    if (open) {
      open.href = 'https://www.windy.com/' + BASE.lat + '/' + BASE.lng +
        '?rain,location,' + BASE.lat + ',' + BASE.lng + ',10';
    }
  }

  function setMapView(view) {
    state.mapView = view === 'windy' ? 'windy' : 'field';
    var windy = state.mapView === 'windy';
    $$('.map-switch-btn').forEach(function (b) {
      var active = b.getAttribute('data-mapview') === state.mapView;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    var wWrap = $('#windyWrap');
    var toolbar = $('#windyToolbar');
    var dock = $('#layerDock');
    var hint = $('#mapHint');
    if (wWrap) wWrap.hidden = !windy;
    if (toolbar) toolbar.hidden = !windy;
    if (dock) dock.hidden = windy;
    if (hint) hint.hidden = windy;
    var live = $('#mapLiveLabel');
    if (live) live.textContent = windy ? 'Windy.com · thời tiết động' : 'Bản đồ cục bộ';
    if (windy) {
      ensureWindy();
    } else {
      initMainMap();
      setTimeout(function () { if (mapCore.main) mapCore.main.invalidateSize(); }, 140);
    }
    var pill = $('.live-pill');
    if (pill) {
      var dot = pill.querySelector('.live-dot');
      if (dot) dot.style.background = windy ? '#7fd7ff' : '#16b77c';
    }
  }

  /* ================= 6. ĐIỀU HƯỚNG, ĐỒNG HỒ, BIỂU MẪU ================= */
  var TAB_ORDER = ['overview', 'map', 'report', 'reports', 'admin', 'method', 'guide'];

  function tabFromHash() {
    var h = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
    return TAB_ORDER.indexOf(h) >= 0 ? h : 'overview';
  }

  function navigateTo(tab) {
    if (TAB_ORDER.indexOf(tab) < 0) tab = 'overview';
    if (tabFromHash() === tab) activateTab(tab);
    else location.hash = '#/' + tab;
  }

  function activateTab(tab, skipScroll) {
    if (TAB_ORDER.indexOf(tab) < 0) tab = 'overview';
    state.tab = tab;
    TAB_ORDER.forEach(function (t) {
      var panel = $('#panel-' + t);
      var btn = $('#tab-' + t);
      var active = t === tab;
      if (panel) {
        panel.hidden = !active;
        panel.classList.toggle('is-active', active);
      }
      if (btn) {
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        btn.tabIndex = active ? 0 : -1;
      }
    });
    if (tab === 'map') {
      initMainMap();
      setMapView(state.mapView);
      setTimeout(function () {
        if (mapCore.main) mapCore.main.invalidateSize();
      }, 180);
    } else if (tab === 'report') {
      initPickerMap();
      if (state.draft) {
        syncDraftToForm();
        updatePickerMarker();
        if (mapCore.picker) mapCore.picker.setView([state.draft.lat, state.draft.lng], 14);
      }
      setTimeout(function () { if (mapCore.picker) mapCore.picker.invalidateSize(); }, 180);
      renderFormSummary();
    } else if (tab === 'reports') {
      renderReportList();
    } else if (tab === 'admin') {
      renderAdmin();
    } else if (tab === 'overview') {
      renderRiskViews();
      renderHotspots();
    }
    if (!skipScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function initTabs() {
    var tablist = $('.tablist');
    if (tablist) {
      tablist.addEventListener('click', function (e) {
        var btn = e.target.closest('.tabbtn');
        if (btn) navigateTo(btn.getAttribute('data-tab'));
      });
      tablist.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        var idx = TAB_ORDER.indexOf(state.tab);
        var next = e.key === 'ArrowRight' ? (idx + 1) % TAB_ORDER.length : (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
        navigateTo(TAB_ORDER[next]);
        var btn = $('#tab-' + TAB_ORDER[next]);
        if (btn) btn.focus();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-7]$/.test(e.key)) {
        e.preventDefault();
        var idx = parseInt(e.key, 10) - 1;
        if (TAB_ORDER[idx]) navigateTo(TAB_ORDER[idx]);
      }
      var tag = (document.activeElement && document.activeElement.tagName) || '';
      if (e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault();
        navigateTo('reports');
        setTimeout(function () {
          var s = $('#reportSearch');
          if (s) s.focus();
        }, 160);
      }
    });
    window.addEventListener('hashchange', function () {
      activateTab(tabFromHash());
    });
  }

  /* ---------- Đồng hồ & trạng thái mạng ---------- */
  function tickClock() {
    var now = new Date();
    var timeEl = $('#clockTime');
    var dateEl = $('#clockDate');
    try {
      if (timeEl) {
        timeEl.textContent = now.toLocaleTimeString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
        });
      }
      if (dateEl) {
        dateEl.textContent = now.toLocaleDateString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric'
        });
      }
    } catch (e) {
      if (timeEl) timeEl.textContent = now.toLocaleTimeString('vi-VN');
      if (dateEl) dateEl.textContent = now.toLocaleDateString('vi-VN');
    }
  }

  function updateOnlineStatus() {
    var online = navigator.onLine !== false;
    var dot = $('#onlineDot');
    var text = $('#onlineText');
    var chip = $('#onlineChip');
    if (dot) dot.className = 'dot ' + (online ? 'on' : 'off');
    if (text) text.textContent = online ? 'Trực tuyến' : 'Ngoại tuyến';
    if (chip) chip.title = online ? 'Có kết nối Internet' : 'Không có kết nối — bản đồ và dự báo có thể dùng bộ nhớ đệm';
  }

  function renderPendingBadges() {
    var n = countByStatus('pending');
    ['headerPending', 'navPending'].forEach(function (id) {
      var el = $('#' + id);
      if (el) {
        el.textContent = String(n);
        el.hidden = n === 0;
      }
    });
    var pill = $('#formPendingPill');
    if (pill) pill.innerHTML = icon('i-clock') + n + ' chờ duyệt';
    var statPending = $('#statPending');
    if (statPending) statPending.textContent = String(n);
  }

  /* ---------- Tóm tắt biểu mẫu ---------- */
  function selectedType() {
    var el = document.querySelector('input[name="incident"]:checked');
    return el ? el.value : '';
  }

  function selectedSeverity() {
    var el = document.querySelector('input[name="severity"]:checked');
    return el ? el.value : 'medium';
  }

  function formTerrain() {
    var sel = $('#terrainSelect');
    var v = sel ? Number(sel.value) : NaN;
    return TERRAIN[v] ? v : 4;
  }

  function renderFormSummary() {
    var terrainKey = formTerrain();
    var risk = computeRisk({ terrainW: (TERRAIN[terrainKey] || TERRAIN[4]).w });
    var lvl = risk.level;
    var set = function (sel, val) { var el = $(sel); if (el) el.textContent = val; };
    set('#formRiskR', num(risk.R, 1));
    set('#formRiskLabel', lvl.label);
    set('#formRiskHint', 'Mưa 24h ' + num(risk.rain24, 1) + ' mm · địa hình ' + (TERRAIN[terrainKey] || TERRAIN[4]).label);
    var type = selectedType();
    set('#formSummaryType', type ? (TYPES[type] || TYPES.khac).label : 'Chưa chọn');
    set('#formSummarySeverity', SEVERITY[selectedSeverity()] || 'Trung bình');
    set('#formSummaryTerrain', (TERRAIN[terrainKey] || TERRAIN[4]).label + ' (W=' + (TERRAIN[terrainKey] || TERRAIN[4]).w + ')');
    var lat = $('#rLat'), lng = $('#rLng');
    var latV = lat ? parseCoord(lat.value) : NaN;
    var lngV = lng ? parseCoord(lng.value) : NaN;
    if (isFinite(latV) && isFinite(lngV)) {
      set('#formSummaryCoords', fmtCoord(latV, lngV));
    } else if (state.draft) {
      set('#formSummaryCoords', fmtCoord(state.draft.lat, state.draft.lng));
    } else {
      set('#formSummaryCoords', 'Chưa chọn — dùng trạm');
    }
    var draftState = $('#reportDraftState');
    if (draftState) {
      var hasPoint = state.draft || (isFinite(latV) && isFinite(lngV));
      draftState.innerHTML = icon('i-pin') + (hasPoint ? 'Đã chọn vị trí' : 'Chưa chọn vị trí');
    }
  }

  /* ---------- GPS ---------- */
  function getGps() {
    var btn = $('#gpsBtn');
    if (!navigator.geolocation) {
      setGpsStatus('Trình duyệt không hỗ trợ GPS. Hãy chọn vị trí trên bản đồ.', 'warn');
      toast('Trình duyệt không hỗ trợ định vị GPS.', 'err');
      return;
    }
    var restore = function () {
      if (!btn) return;
      btn.disabled = false;
      btn.classList.remove('is-loading');
      btn.innerHTML = icon('i-gps') + 'Lấy vị trí GPS';
    };
    if (btn) {
      btn.disabled = true;
      btn.classList.add('is-loading');
      btn.innerHTML = icon('i-gps', 'spin') + 'Đang định vị…';
    }
    setGpsStatus('Đang lấy vị trí GPS… Vui lòng cho phép trình duyệt truy cập vị trí.', '');
    navigator.geolocation.getCurrentPosition(function (pos) {
      var lat = pos.coords.latitude, lng = pos.coords.longitude;
      setDraft(lat, lng, 'gps');
      if (mapCore.picker) mapCore.picker.setView([lat, lng], 16);
      if (mapCore.main) {
        mapCore.main.setView([lat, lng], 15);
        updateDraftMarker(mapCore.main);
      }
      setGpsStatus('Đã lấy vị trí GPS ' + fmtCoord(lat, lng) + ' (sai số ±' + Math.round(pos.coords.accuracy || 0) + ' m).', 'ok');
      toast('Đã lấy vị trí GPS thành công.', 'ok');
      restore();
    }, function (err) {
      var msg = 'Không lấy được GPS.';
      if (err && err.code === 1) msg = 'Bạn đã từ chối quyền vị trí. Hãy chọn trực tiếp trên bản đồ hoặc nhập tọa độ.';
      else if (err && err.code === 2) msg = 'Không xác định được vị trí. Hãy chọn trên bản đồ hoặc nhập tay.';
      else if (err && err.code === 3) msg = 'Hết thời gian lấy GPS. Hãy thử lại hoặc chọn trên bản đồ.';
      setGpsStatus(msg + ' Lưu ý: GPS chỉ hoạt động trên HTTPS hoặc localhost.', 'warn');
      toast(msg, 'warn', 5400);
      restore();
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 });
  }

  /* ---------- Nén ảnh ---------- */
  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type)) {
        reject(new Error('Tệp không phải ảnh hợp lệ.'));
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        reject(new Error('Ảnh quá lớn (trên 15 MB). Vui lòng chọn ảnh nhỏ hơn.'));
        return;
      }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var scale = Math.min(1, CONFIG.photoMax / Math.max(w, h));
          var tw = Math.max(1, Math.round(w * scale));
          var th = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, tw, th);
          ctx.drawImage(img, 0, 0, tw, th);
          URL.revokeObjectURL(url);
          if (canvas.toBlob) {
            canvas.toBlob(function (blob) {
              if (!blob) { reject(new Error('Không nén được ảnh.')); return; }
              resolve({ blob: blob, width: tw, height: th });
            }, 'image/jpeg', CONFIG.photoQuality);
          } else {
            reject(new Error('Trình duyệt không hỗ trợ nén ảnh.'));
          }
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Không đọc được tệp ảnh.'));
      };
      img.src = url;
    });
  }

  function setPhotoPreview(blob, meta) {
    var img = $('#photoPreview');
    var remove = $('#removePhoto');
    if (state.photoPreviewUrl) {
      try { URL.revokeObjectURL(state.photoPreviewUrl); } catch (e) { /* ignore */ }
      state.photoPreviewUrl = null;
    }
    if (!blob) {
      state.photoBlob = null;
      state.photoMeta = null;
      if (img) { img.removeAttribute('src'); img.classList.remove('has-photo'); }
      if (remove) remove.hidden = true;
      return;
    }
    state.photoBlob = blob;
    state.photoMeta = meta || null;
    state.photoPreviewUrl = URL.createObjectURL(blob);
    if (img) { img.src = state.photoPreviewUrl; img.classList.add('has-photo'); }
    if (remove) remove.hidden = false;
  }

  async function handlePhotoFile(file) {
    if (!file) return;
    try {
      toast('Đang nén ảnh…', 'ok', 1800);
      var out = await compressImage(file);
      setPhotoPreview(out.blob, { width: out.width, height: out.height });
      var kb = Math.round(out.blob.size / 1024);
      toast('Đã nén ảnh còn ' + kb + ' KB (' + out.width + '×' + out.height + ').', 'ok');
    } catch (err) {
      toast(err.message || 'Không xử lý được ảnh.', 'err');
    } finally {
      var input = $('#photoInput');
      if (input) input.value = '';
    }
  }

  /* ---------- Gửi báo cáo ---------- */
  function haversine(aLat, aLng, bLat, bLng) {
    var R = 6371000;
    var toRad = Math.PI / 180;
    var dLat = (bLat - aLat) * toRad;
    var dLng = (bLng - aLng) * toRad;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(aLat * toRad) * Math.cos(bLat * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  function findNearDuplicate(lat, lng, type) {
    var sixHours = 6 * 3600 * 1000;
    return state.reports.filter(function (r) {
      if (r.type !== type) return false;
      var t = new Date(r.createdAt).getTime();
      if (!isFinite(t) || Date.now() - t > sixHours) return false;
      return haversine(lat, lng, Number(r.lat), Number(r.lng)) < 90;
    });
  }

  function formMessage(text, ok) {
    var el = $('#formMsg');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
  }

  function resetReportForm(keepSuccess, skipNativeReset) {
    var form = $('#reportForm');
    if (form && !skipNativeReset) form.reset();
    setPhotoPreview(null);
    clearDraft(false);
    state.draft = null;
    var count = $('#descCount');
    if (count) count.textContent = '0';
    formMessage('');
    if (!keepSuccess) {
      var success = $('#formSuccess');
      if (success) success.hidden = true;
    }
    var terrain = $('#terrainSelect');
    if (terrain) terrain.value = '4';
    setGpsStatus('Bấm trên bản đồ nhỏ hoặc dùng GPS. Nếu bỏ trống, hệ thống dùng vị trí trạm quan trắc.', '');
    if (mapCore.picker) {
      mapCore.picker.setView([BASE.lat, BASE.lng], 14);
    }
    renderFormSummary();
  }

  async function submitReport(e) {
    if (e) e.preventDefault();
    var btn = $('#submitBtn');
    if (btn && btn.disabled) return;
    formMessage('');
    var success = $('#formSuccess');
    if (success) success.hidden = true;

    var type = selectedType();
    if (!type) {
      formMessage('Vui lòng chọn loại sự cố ở bước 2.');
      var typeGrid = $('#typeGrid');
      if (typeGrid) typeGrid.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    var desc = ($('#descInput') && $('#descInput').value || '').trim();
    if (desc.length < 10) {
      formMessage('Vui lòng mô tả hiện trường ít nhất 10 ký tự (bước 4).');
      if ($('#descInput')) $('#descInput').focus();
      return;
    }
    var consent = $('#consentCheck');
    if (consent && !consent.checked) {
      formMessage('Vui lòng đánh dấu xác nhận thông tin trung thực trước khi gửi.');
      consent.focus();
      return;
    }

    var latInput = $('#rLat') ? parseCoord($('#rLat').value) : NaN;
    var lngInput = $('#rLng') ? parseCoord($('#rLng').value) : NaN;
    var lat, lng, usedDefault = false;
    if (state.draft && isFinite(state.draft.lat) && isFinite(state.draft.lng)) {
      lat = state.draft.lat;
      lng = state.draft.lng;
    } else if (isFinite(latInput) && isFinite(lngInput)) {
      lat = latInput;
      lng = lngInput;
    } else {
      lat = BASE.lat;
      lng = BASE.lng;
      usedDefault = true;
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      formMessage('Tọa độ không hợp lệ. Vĩ độ phải trong khoảng −90…90, kinh độ −180…180.');
      return;
    }

    var terrainKey = formTerrain();
    var near = findNearDuplicate(lat, lng, type);
    if (near.length) {
      var go = await confirmDialog({
        title: 'Có báo cáo tương tự gần đây',
        text: 'Đã có ' + near.length + ' báo cáo cùng loại trong vòng 90 m và 6 giờ (' + (near[0].code || '') + '). Bạn vẫn muốn gửi báo cáo mới?',
        okLabel: 'Vẫn gửi',
        safe: true
      });
      if (!go) return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = icon('i-refresh', 'spin') + 'Đang lưu báo cáo…';
    }
    try {
      var now = new Date();
      var risk = computeRisk({ terrainW: (TERRAIN[terrainKey] || TERRAIN[4]).w });
      var report = {
        id: uid('rep'),
        code: makeCode(now),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        locationName: (($('#locationName') && $('#locationName').value) || '').trim().slice(0, 80),
        type: type,
        terrain: Number(terrainKey) || 4,
        severity: selectedSeverity(),
        desc: desc.slice(0, 500),
        reporterName: (($('#reporterName') && $('#reporterName').value) || '').trim().slice(0, 60),
        reporterPhone: (($('#reporterPhone') && $('#reporterPhone').value) || '').trim().slice(0, 20),
        status: 'pending',
        R: risk.R,
        wRain: risk.wRain,
        wTerrain: risk.wTerrain,
        wCommunity: risk.wCommunity,
        rainTotal: risk.rain24,
        rainMax: risk.maxIntensity,
        weatherAt: state.weather ? state.weather.fetchedAt : null,
        weatherSource: state.weather ? state.weather.source : 'none',
        photoId: null,
        demo: false,
        source: 'community',
        usedDefaultPoint: usedDefault,
        verifiedAt: null,
        verifiedBy: null,
        rejectedAt: null,
        rejectReason: ''
      };

      if (state.photoBlob) {
        var photoMeta = state.photoMeta || {};
        var photo = await savePhoto(state.photoBlob, report.id, {
          width: photoMeta.width || null,
          height: photoMeta.height || null
        });
        report.photoId = photo.id;
        report.photoBytes = photo.bytes;
        report.photoWidth = photo.width || null;
        report.photoHeight = photo.height || null;
      }

      await saveReportRecord(report);
      await logAudit('submit', 'Gửi báo cáo ' + report.code + ' · ' + (TYPES[type] || TYPES.khac).label +
        ' · ' + (report.locationName || fmtCoord(lat, lng)), report.id, 'public');
      await loadReports();
      renderMapLayers();
      renderHotspots();
      renderRiskViews();
      renderReportList();
      renderAdminStats();
      renderPendingBadges();
      renderAdminAudit();

      if (success) {
        success.hidden = false;
        $('#successTitle').textContent = 'Đã gửi báo cáo ' + report.code;
        $('#successText').textContent = 'Báo cáo đang chờ quản trị viên xác thực. Mã tra cứu của bạn là ' + report.code +
          (usedDefault ? ' · Báo cáo dùng vị trí trạm vì chưa chọn tọa độ.' : '') + '.';
      }
      toast('Đã lưu báo cáo <b>' + esc(report.code) + '</b> vào IndexedDB. Trạng thái: Chờ xác thực.', 'ok', 5200);
      resetReportForm(true);
      var successEl = $('#formSuccess');
      if (successEl) successEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      formMessage('Không lưu được báo cáo: ' + (err.message || err));
      toast('Không lưu được báo cáo: ' + esc(err.message || err), 'err', 5600);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = icon('i-pin') + 'Gửi báo cáo &amp; ghim lên bản đồ';
      }
    }
  }

  /* ================= 7. DANH SÁCH BÁO CÁO ================= */
  function filteredReports() {
    var f = state.filters;
    var q = (f.q || '').trim().toLowerCase();
    return state.reports.filter(function (r) {
      if (f.status !== 'all' && r.status !== f.status) return false;
      if (f.type !== 'all' && r.type !== f.type) return false;
      if (q) {
        var hay = [r.code, r.locationName, r.desc, r.reporterName,
          (TYPES[r.type] || TYPES.khac).label, STATUS[r.status]].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function statusBadge(status) {
    var ico = status === 'verified' ? 'i-check-circle' : status === 'rejected' ? 'i-x' : 'i-clock';
    return '<span class="status-badge ' + esc(status) + '">' + icon(ico) + esc(STATUS[status] || status) + '</span>';
  }

  function reportItemHtml(r) {
    var type = TYPES[r.type] || TYPES.khac;
    var lvl = classify(Number(r.R) || 0);
    var adminActions = state.admin
      ? '<button type="button" class="icon-btn danger" data-act="delete" data-id="' + esc(r.id) + '" title="Xóa báo cáo" aria-label="Xóa báo cáo">' + icon('i-trash') + '</button>'
      : '';
    var mainActions = '';
    if (r.photoId) {
      mainActions += '<button type="button" class="icon-btn" data-act="photo" data-id="' + esc(r.id) + '" title="Xem ảnh" aria-label="Xem ảnh">' + icon('i-camera') + '</button>';
    }
    mainActions += '<button type="button" class="icon-btn" data-act="locate" data-id="' + esc(r.id) + '" title="Xem trên bản đồ" aria-label="Xem trên bản đồ">' + icon('i-pin') + '</button>' +
      '<button type="button" class="icon-btn" data-act="copy" data-id="' + esc(r.id) + '" title="Sao chép mã tra cứu" aria-label="Sao chép mã tra cứu">' + icon('i-layers') + '</button>';
    if (state.admin && r.status === 'pending') {
      mainActions += '<button type="button" class="icon-btn" data-act="verify" data-id="' + esc(r.id) + '" title="Xác thực" aria-label="Xác thực">' + icon('i-check') + '</button>' +
        '<button type="button" class="icon-btn danger" data-act="reject" data-id="' + esc(r.id) + '" title="Từ chối" aria-label="Từ chối">' + icon('i-x') + '</button>';
    }
    return '<article class="report-item ' + (r.status === 'rejected' ? 'is-rejected' : '') + '">' +
      '<div class="report-thumb" data-thumb="' + esc(r.photoId || '') + '">' +
      (r.photoId ? '' : icon(type.icon)) +
      '<span class="rt-r">' + num(Number(r.R) || 0, 1) + '</span></div>' +
      '<div class="report-main">' +
      '<div class="report-title"><b>' + esc(r.locationName || type.label) + '</b><span class="code">' + esc(r.code || '') + '</span>' +
      (r.demo ? '<span class="pill pill-demo">Mẫu</span>' : '') + '</div>' +
      '<p class="report-desc">' + esc(r.desc || 'Không có mô tả.') + '</p>' +
      '<div class="report-meta">' +
      '<span>' + icon(type.icon) + esc(type.short) + '</span>' +
      '<span>' + icon('i-mountain') + esc((TERRAIN[Number(r.terrain)] || TERRAIN[4]).label) + '</span>' +
      '<span>' + icon('i-warning') + esc(SEVERITY[r.severity] || 'Trung bình') + '</span>' +
      '<span>' + icon('i-pin') + esc(fmtCoord(Number(r.lat), Number(r.lng))) + '</span>' +
      '<span>' + icon('i-clock') + esc(timeAgo(r.createdAt)) + '</span>' +
      '</div></div>' +
      '<div class="report-side">' + statusBadge(r.status) +
      '<div class="report-actions">' + mainActions + adminActions + '</div></div>' +
      '</article>';
  }

  function renderReportList() {
    var list = filteredReports();
    var total = state.reports.length;
    var pending = countByStatus('pending');
    var verified = countByStatus('verified');
    var rejected = countByStatus('rejected');

    var set = function (sel, val) { var el = $(sel); if (el) el.textContent = String(val); };
    set('#statTotal', total);
    set('#statPending', pending);
    set('#statVerified', verifiedWithinWindow().length);
    set('#statRejected', rejected);
    set('#countAll', total);
    set('#countPending', pending);
    set('#countVerified', verified);
    set('#countRejected', rejected);
    if ($('#printDate')) $('#printDate').textContent = new Date().toLocaleDateString('vi-VN');

    $$('.status-tab').forEach(function (b) {
      var active = b.getAttribute('data-status') === state.filters.status;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    var typeFilter = $('#typeFilter');
    if (typeFilter) typeFilter.value = state.filters.type;
    var search = $('#reportSearch');
    if (search && search.value !== state.filters.q) search.value = state.filters.q;

    var fsum = $('#filterSummary');
    if (fsum) {
      var parts = [];
      if (state.filters.status !== 'all') parts.push('Trạng thái: <b>' + esc(STATUS[state.filters.status]) + '</b>');
      if (state.filters.type !== 'all') parts.push('Loại: <b>' + esc((TYPES[state.filters.type] || TYPES.khac).label) + '</b>');
      if (state.filters.q) parts.push('Tìm: <b>' + esc(state.filters.q) + '</b>');
      fsum.innerHTML = parts.length ? 'Đang lọc — ' + parts.join(' · ') + '. Tìm thấy <b>' + list.length + '</b> báo cáo.' : '';
    }

    var host = $('#reportList');
    if (!host) return;
    var shown = list.slice(0, state.listLimit);
    if (!list.length) {
      host.innerHTML = '<div class="report-empty"><span class="re-ico">' + icon('i-search') + '</span>' +
        '<b>Không tìm thấy báo cáo phù hợp</b><span>Thử đổi trạng thái, loại sự cố hoặc từ khóa tìm kiếm. Bạn có thể gửi báo cáo mới từ tab Gửi báo cáo.</span></div>';
    } else {
      host.innerHTML = shown.map(reportItemHtml).join('');
      $$('[data-thumb]', host).forEach(function (slot) {
        var id = slot.getAttribute('data-thumb');
        if (!id) return;
        photoUrl(id).then(function (url) {
          if (!url || !slot.parentNode) return;
          var slotNow = host.querySelector('[data-thumb="' + id + '"]');
          if (slotNow) slotNow.innerHTML = '<img src="' + url + '" alt="Ảnh hiện trường" loading="lazy">' +
            '<span class="rt-r">' + esc(slotNow.querySelector('.rt-r') ? slotNow.querySelector('.rt-r').textContent : '') + '</span>';
        });
      });
    }
    var c = $('#listCount');
    if (c) c.textContent = 'Đang hiển thị ' + shown.length + ' / ' + list.length + ' báo cáo';
    var more = $('#loadMore');
    if (more) more.hidden = shown.length >= list.length;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* ignore */ }
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  async function handleReportAction(btn) {
    var act = btn.getAttribute('data-act');
    var id = btn.getAttribute('data-id');
    var r = state.reports.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    if (act === 'photo') {
      var url = await photoUrl(r.photoId);
      if (url) openPhotoDialog(url, r.locationName + ' · ' + fmtDateTime(r.createdAt));
      else toast('Không tìm thấy ảnh trong CSDL.', 'err');
    } else if (act === 'locate') {
      focusReportOnMap(r.id);
    } else if (act === 'copy') {
      var ok = await copyText(r.code + ' | ' + fmtCoord(Number(r.lat), Number(r.lng)));
      toast(ok ? 'Đã sao chép mã và tọa độ báo cáo.' : 'Không sao chép được. Hãy chọn thủ công.', ok ? 'ok' : 'err');
    } else if (act === 'verify') {
      await verifyReport(r);
    } else if (act === 'reject') {
      openRejectDialog(r);
    } else if (act === 'delete') {
      await deleteReport(r);
    }
  }

  function openPrint() {
    if ($('#printDate')) $('#printDate').textContent = new Date().toLocaleDateString('vi-VN');
    var risk = activeRisk();
    if ($('#printR')) $('#printR').textContent = num(risk.R, 1) + ' / 10 · ' + risk.level.label;
    window.print();
  }

  /* ================= 8. QUẢN TRỊ & CHẤT LƯỢNG DỮ LIỆU ================= */
  var AUDIT_LABELS = {
    submit: 'Gửi báo cáo', verify: 'Xác thực', reject: 'Từ chối', delete: 'Xóa báo cáo',
    export: 'Xuất dữ liệu', import: 'Nhập dữ liệu', 'demo-seed': 'Tạo dữ liệu mẫu',
    'demo-clear': 'Xóa dữ liệu mẫu', 'clear-all': 'Xóa toàn bộ', 'weather-refresh': 'Làm mới dự báo',
    'admin-setup': 'Tạo khóa quản trị', 'admin-unlock': 'Mở khóa quản trị', 'admin-password': 'Đổi khóa quản trị'
  };

  function renderAdmin() {
    var gate = $('#adminGate');
    var panel = $('#adminPanel');
    if (gate) gate.hidden = state.admin;
    if (panel) panel.hidden = !state.admin;
    var pill = $('#adminStatusPill');
    if (pill) {
      pill.className = 'pill ' + (state.admin ? 'pill-safe' : '');
      pill.innerHTML = icon(state.admin ? 'i-unlock' : 'i-lock') + (state.admin ? 'Đã mở khóa' : 'Chưa mở khóa');
    }
    var btn = $('#adminLockBtn');
    if (btn) btn.innerHTML = icon(state.admin ? 'i-lock' : 'i-unlock') + (state.admin ? 'Khóa' : 'Mở khóa');
    var pass = $('#adminPass');
    if (pass && state.admin) pass.value = '';
    var msg = $('#adminMsg');
    if (msg && state.admin) msg.textContent = '';
    if (!state.admin) refreshAdminGate().catch(function () { /* ignore */ });
    renderDbStatus();
    if (state.admin) {
      renderAdminStats();
      renderPendingList();
      renderAdminAudit();
      renderDbHealth();
    }
  }

  function renderAdminStats() {
    var set = function (sel, val) { var el = $(sel); if (el) el.textContent = String(val); };
    set('#adminStatPending', countByStatus('pending'));
    set('#adminStatVerified', countByStatus('verified'));
    set('#adminStatRejected', countByStatus('rejected'));
    dbCount('photos').then(function (n) { set('#adminStatPhotos', n); }).catch(function () { set('#adminStatPhotos', Object.keys(state.photos).length); });
  }

  function renderPendingList() {
    var host = $('#pendingList');
    if (!host) return;
    var list = pendingReports();
    if (!list.length) {
      host.innerHTML = '<div class="pending-empty">' + icon('i-check-circle') +
        '<div>Hàng đợi kiểm duyệt đang trống.<br>Tất cả báo cáo đã được xử lý.</div></div>';
      return;
    }
    host.innerHTML = list.map(function (r) {
      var type = TYPES[r.type] || TYPES.khac;
      return '<div class="pending-item" data-pending="' + esc(r.id) + '">' +
        '<div class="pi-main">' +
        '<div class="pi-head"><b>' + esc(r.locationName || type.label) + '</b>' +
        '<span class="code">' + esc(r.code || '') + '</span>' + (r.demo ? '<span class="pill pill-demo">Mẫu</span>' : '') + '</div>' +
        '<p class="pi-desc">' + esc(r.desc || '') + '</p>' +
        '<div class="pi-meta">' +
        '<span>' + icon(type.icon) + esc(type.label) + '</span>' +
        '<span>' + icon('i-mountain') + esc((TERRAIN[Number(r.terrain)] || TERRAIN[4]).label) + '</span>' +
        '<span>' + icon('i-warning') + esc(SEVERITY[r.severity] || 'Trung bình') + '</span>' +
        '<span>' + icon('i-clock') + esc(timeAgo(r.createdAt)) + '</span>' +
        '<span>' + icon('i-pin') + esc(fmtCoord(Number(r.lat), Number(r.lng))) + '</span>' +
        (r.reporterName ? '<span>' + icon('i-users') + esc(r.reporterName) + '</span>' : '') +
        '</div></div>' +
        '<div class="pi-actions">' +
        (r.photoId ? '<button class="btn btn-ghost btn-xs" type="button" data-act="photo" data-id="' + esc(r.id) + '">' + icon('i-eye') + 'Xem ảnh</button>' : '') +
        '<button class="btn btn-primary btn-xs" type="button" data-act="verify" data-id="' + esc(r.id) + '">' + icon('i-check') + 'Xác thực</button>' +
        '<button class="btn btn-outline btn-xs" type="button" data-act="reject" data-id="' + esc(r.id) + '">' + icon('i-x') + 'Từ chối</button>' +
        '<button class="btn btn-ghost btn-xs" type="button" data-act="locate" data-id="' + esc(r.id) + '">' + icon('i-map') + 'Xem bản đồ</button>' +
        '</div></div>';
    }).join('');
  }

  function renderAdminAudit() {
    var host = $('#adminAuditList');
    if (!host) return;
    if (!state.audit.length) {
      host.innerHTML = '<div class="audit-empty">Chưa có thao tác nào được ghi nhận.</div>';
      return;
    }
    host.innerHTML = '<ul class="audit-list">' + state.audit.slice(0, 10).map(function (a) {
      var cls = a.action === 'verify' ? 'verify' : a.action === 'reject' || a.action === 'delete' || a.action === 'clear-all' ? 'reject' :
        a.action === 'import' || a.action === 'demo-seed' ? 'import' : '';
      return '<li class="audit-item"><span class="audit-dot ' + cls + '"></span>' +
        '<span class="audit-body"><b>' + esc(AUDIT_LABELS[a.action] || a.action) + '</b>' +
        '<span>' + esc(a.detail) + '</span>' +
        '<span>' + esc(fmtDateTime(a.ts)) + ' · ' + (a.actor === 'admin' ? 'Quản trị viên' : 'Người gửi') + '</span></span></li>';
    }).join('') + '</ul>';
  }

  async function renderDbHealth() {
    var set = function (sel, val) { var el = $(sel); if (el) el.textContent = String(val); };
    set('#dbName', CONFIG.dbName);
    set('#dbMode', db.mode === 'idb' ? 'IndexedDB' : 'Bộ nhớ tạm');
    var pill = $('#dbModePill');
    if (pill) pill.textContent = db.mode === 'idb' ? 'Bền vững' : 'Tạm thời';
    var reports = await dbGetAll('reports').catch(function () { return []; });
    var photos = await dbGetAll('photos').catch(function () { return []; });
    var bytes = photos.reduce(function (s, p) { return s + (Number(p.bytes) || (p.blob && p.blob.size) || 0); }, 0);
    set('#dbReports', reports.length);
    set('#dbPhotos', photos.length);
    set('#dbBytes', fmtBytes(bytes));
    set('#dbPersist', db.mode === 'memory' ? 'Không (bộ nhớ tạm)' : (db.persist ? 'Đã cấp' : 'Chưa cấp'));
    var note = $('#dbNote');
    if (note) {
      note.textContent = db.mode === 'idb'
        ? 'Dữ liệu báo cáo, ảnh, nhật ký và bộ nhớ đệm thời tiết nằm trong IndexedDB. Không dùng localStorage. ' +
          (db.persist ? 'Trình duyệt đã cấp quyền lưu trữ bền vững.' : 'Trình duyệt chưa cấp quyền lưu trữ bền vững; dữ liệu có thể bị dọn khi hết dung lượng.')
        : db.error + '. Dữ liệu hiện chỉ nằm trong bộ nhớ tab. Không dùng localStorage.';
    }
    if (navigator.storage && navigator.storage.estimate && db.mode === 'idb') {
      try {
        var est = await navigator.storage.estimate();
        var usage = est.usage || 0, quota = est.quota || 0;
        set('#dbUsageText', fmtBytes(usage) + ' / ' + fmtBytes(quota));
        var bar = $('#dbUsageBar');
        if (bar) bar.style.width = (quota ? clamp(usage / quota * 100, 1, 100) : 0) + '%';
      } catch (e) {
        set('#dbUsageText', 'Không đọc được');
      }
    } else {
      set('#dbUsageText', 'Không áp dụng (bộ nhớ tạm)');
      var bar2 = $('#dbUsageBar');
      if (bar2) bar2.style.width = '0%';
    }
  }

  async function refreshAllData() {
    await loadReports();
    await loadAudit(40);
    renderMapLayers();
    renderHotspots();
    renderRiskViews();
    renderChart();
    renderFormSummary();
    renderReportList();
    renderPendingBadges();
    renderAdminStats();
    renderPendingList();
    renderAdminAudit();
    renderDbHealth();
  }

  async function verifyReport(r) {
    if (!r) return;
    if (r.status === 'verified') return;
    var now = new Date().toISOString();
    r.status = 'verified';
    r.verifiedAt = now;
    r.verifiedBy = 'admin';
    r.rejectedAt = null;
    r.rejectReason = '';
    r.updatedAt = now;
    try {
      await saveReportRecord(r);
      await logAudit('verify', 'Xác thực báo cáo ' + (r.code || r.id) + ' · ' + (r.locationName || ''), r.id, 'admin');
      await refreshAllData();
      toast('Đã xác thực báo cáo <b>' + esc(r.code || '') + '</b>. Chỉ số cộng đồng đã cập nhật.', 'ok');
    } catch (err) {
      toast('Không xác thực được: ' + esc(err.message || err), 'err');
    }
  }

  function openRejectDialog(r) {
    if (!state.admin) { toast('Vui lòng mở khóa quản trị trước.', 'warn'); navigateTo('admin'); return; }
    state.rejectTarget = r;
    var reason = $('#rejectReason');
    if (reason) reason.value = '';
    var msg = $('#rejectMsg');
    if (msg) msg.textContent = '';
    var dlg = $('#rejectDialog');
    if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
  }

  async function submitReject(e) {
    if (e) e.preventDefault();
    var r = state.rejectTarget;
    var reason = ($('#rejectReason') && $('#rejectReason').value || '').trim();
    var msg = $('#rejectMsg');
    if (!r) return;
    if (reason.length < 8) {
      if (msg) msg.textContent = 'Vui lòng nhập lý do từ chối (ít nhất 8 ký tự) để lưu vào nhật ký kiểm toán.';
      return;
    }
    var dlg = $('#rejectDialog');
    if (dlg && dlg.open) dlg.close();
    state.rejectTarget = null;
    var now = new Date().toISOString();
    r.status = 'rejected';
    r.rejectedAt = now;
    r.rejectReason = reason.slice(0, 240);
    r.verifiedAt = null;
    r.updatedAt = now;
    try {
      await saveReportRecord(r);
      await logAudit('reject', 'Từ chối ' + (r.code || r.id) + ': ' + r.rejectReason, r.id, 'admin');
      await refreshAllData();
      toast('Đã từ chối báo cáo và ghi lý do vào nhật ký kiểm toán.', 'ok');
    } catch (err) {
      toast('Không từ chối được: ' + esc(err.message || err), 'err');
    }
  }

  async function verifyAllPending() {
    var list = pendingReports();
    if (!list.length) { toast('Không có báo cáo nào chờ xác thực.', 'warn'); return; }
    var ok = await confirmDialog({
      title: 'Xác thực tất cả báo cáo chờ duyệt',
      text: 'Bạn sẽ xác thực ' + list.length + ' báo cáo. Hãy chắc chắn đã kiểm tra vị trí và nội dung. Thao tác được ghi vào nhật ký kiểm toán.',
      okLabel: 'Xác thực ' + list.length + ' báo cáo',
      safe: true
    });
    if (!ok) return;
    var now = new Date().toISOString();
    var count = 0;
    try {
      for (var i = 0; i < list.length; i++) {
        list[i].status = 'verified';
        list[i].verifiedAt = now;
        list[i].verifiedBy = 'admin';
        list[i].updatedAt = now;
        await saveReportRecord(list[i]);
        count++;
      }
      await logAudit('verify', 'Xác thực hàng loạt ' + count + ' báo cáo', 'batch', 'admin');
      await refreshAllData();
      toast('Đã xác thực ' + count + ' báo cáo.', 'ok');
    } catch (err) {
      toast('Xác thực hàng loạt không hoàn tất: ' + esc(err.message || err), 'err');
      await refreshAllData();
    }
  }

  async function deleteReport(r) {
    if (!state.admin) { toast('Vui lòng mở khóa quản trị để xóa.', 'warn'); return; }
    var ok = await confirmDialog({
      title: 'Xóa báo cáo vĩnh viễn',
      text: 'Báo cáo ' + (r.code || r.id) + ' và ảnh đính kèm (nếu có) sẽ bị xóa khỏi IndexedDB. Thao tác không thể hoàn tác.',
      okLabel: 'Xóa vĩnh viễn'
    });
    if (!ok) return;
    try {
      await deleteReportRecord(r);
      await logAudit('delete', 'Xóa báo cáo ' + (r.code || r.id) + ' · ' + (r.locationName || ''), r.id, 'admin');
      await refreshAllData();
      toast('Đã xóa báo cáo khỏi cơ sở dữ liệu.', 'ok');
    } catch (err) {
      toast('Không xóa được báo cáo: ' + esc(err.message || err), 'err');
    }
  }

  async function setupAdmin(e) {
    if (e) e.preventDefault();
    var msg = $('#adminSetupMsg');
    var p1 = $('#adminPassNew');
    var p2 = $('#adminPassConfirm');
    var pass = p1 ? p1.value : '';
    var again = p2 ? p2.value : '';
    var fail = function (text) {
      if (msg) { msg.textContent = text; msg.classList.remove('ok'); }
    };
    if (pass.length < ADMIN_MIN) { fail('Mật khẩu cần ít nhất ' + ADMIN_MIN + ' ký tự.'); if (p1) p1.focus(); return; }
    if (pass !== again) { fail('Hai lần nhập mật khẩu chưa khớp.'); if (p2) p2.focus(); return; }
    if (await getAdminCredential()) {
      await refreshAdminGate();
      fail('Cơ sở dữ liệu đã có khóa quản trị. Hãy nhập mật khẩu hiện tại.');
      return;
    }
    var btn = $('#adminSetupForm button[type=submit]');
    if (btn) btn.disabled = true;
    try {
      var cred = await createAdminCredential(pass);
      await settingSet(ADMIN_KEY, cred);
      state.admin = true;
      if (p1) p1.value = '';
      if (p2) p2.value = '';
      if (msg) { msg.textContent = ''; msg.classList.remove('ok'); }
      await logAudit('admin-setup', 'Tạo khóa quản trị gắn với IndexedDB', 'security', 'admin');
      renderAdmin();
      toast('Đã tạo khóa quản trị cho cơ sở dữ liệu và mở khóa phiên.', 'ok', 5200);
    } catch (err) {
      fail('Không tạo được khóa: ' + (err.message || err));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function unlockAdmin(e) {
    if (e) e.preventDefault();
    var passEl = $('#adminPass');
    var pass = passEl ? passEl.value : '';
    var msg = $('#adminMsg');
    var cred = await getAdminCredential();
    if (!cred) {
      if (msg) { msg.textContent = 'Cơ sở dữ liệu chưa có khóa quản trị.'; msg.classList.remove('ok'); }
      await refreshAdminGate();
      return;
    }
    if (!pass) {
      if (msg) { msg.textContent = 'Vui lòng nhập mật khẩu quản trị.'; msg.classList.remove('ok'); }
      if (passEl) passEl.focus();
      return;
    }
    var btn = $('#adminForm button[type=submit]');
    if (btn) btn.disabled = true;
    try {
      var ok = await verifyAdminPassword(pass, cred);
      if (ok) {
        state.admin = true;
        if (passEl) passEl.value = '';
        if (msg) { msg.textContent = ''; msg.classList.remove('ok'); }
        await logAudit('admin-unlock', 'Mở khóa phiên quản trị', 'security', 'admin');
        renderAdmin();
        toast('Đã mở khóa khu vực quản trị (phiên trong bộ nhớ).', 'ok');
      } else {
        if (msg) { msg.textContent = 'Mật khẩu không đúng.'; msg.classList.remove('ok'); }
        if (passEl) passEl.select();
      }
    } catch (err) {
      if (msg) { msg.textContent = err.message || 'Không xác thực được mật khẩu.'; msg.classList.remove('ok'); }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function changeAdminPassword(e) {
    if (e) e.preventDefault();
    var msg = $('#changePassMsg');
    var cur = $('#passCurrent');
    var np = $('#passNew');
    var cp = $('#passConfirm');
    var current = cur ? cur.value : '';
    var next = np ? np.value : '';
    var again = cp ? cp.value : '';
    var fail = function (text) {
      if (msg) { msg.textContent = text; msg.classList.remove('ok'); }
    };
    var cred = await getAdminCredential();
    if (!cred) { fail('Cơ sở dữ liệu chưa có khóa quản trị. Hãy khóa phiên và tạo lại.'); return; }
    if (next.length < ADMIN_MIN) { fail('Mật khẩu mới cần ít nhất ' + ADMIN_MIN + ' ký tự.'); if (np) np.focus(); return; }
    if (next !== again) { fail('Hai lần nhập mật khẩu mới chưa khớp.'); if (cp) cp.focus(); return; }
    if (next === current) { fail('Mật khẩu mới phải khác mật khẩu hiện tại.'); if (np) np.focus(); return; }
    var btn = $('#changePassForm button[type=submit]');
    if (btn) btn.disabled = true;
    try {
      var ok = await verifyAdminPassword(current, cred);
      if (!ok) { fail('Mật khẩu hiện tại không đúng.'); if (cur) cur.select(); return; }
      var nextCred = await createAdminCredential(next);
      await settingSet(ADMIN_KEY, nextCred);
      if (cur) cur.value = '';
      if (np) np.value = '';
      if (cp) cp.value = '';
      if (msg) { msg.textContent = 'Đã cập nhật khóa quản trị trong cơ sở dữ liệu.'; msg.classList.add('ok'); }
      await logAudit('admin-password', 'Đổi khóa quản trị trong IndexedDB', 'security', 'admin');
      toast('Đã đổi mật khẩu quản trị gắn với cơ sở dữ liệu.', 'ok');
    } catch (err) {
      fail('Không đổi được mật khẩu: ' + (err.message || err));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function lockAdmin() {
    state.admin = false;
    var pass = $('#adminPass');
    if (pass) pass.value = '';
    var msg = $('#adminMsg');
    if (msg) { msg.textContent = ''; msg.classList.remove('ok'); }
    renderAdmin();
    toast('Đã khóa khu vực quản trị.', 'ok');
  }

  /* ---------- Sao lưu / nhập ---------- */
  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error); };
      fr.readAsDataURL(blob);
    });
  }

  function dataUrlToBlob(dataUrl) {
    return new Promise(function (resolve, reject) {
      if (typeof fetch === 'function') {
        fetch(dataUrl).then(function (r) { return r.blob(); }).then(resolve).catch(function () {
          try {
            var parts = String(dataUrl).split(',');
            var bin = atob(parts[1] || '');
            var arr = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            resolve(new Blob([arr], { type: (parts[0] || '').match(/:(.*?);/) ? parts[0].match(/:(.*?);/)[1] : 'image/jpeg' }));
          } catch (err) { reject(err); }
        });
      } else {
        reject(new Error('Trình duyệt không hỗ trợ đọc ảnh nhập khẩu.'));
      }
    });
  }

  function downloadText(content, filename, mime) {
    var blob = new Blob([content], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  async function exportJson() {
    try {
      var reports = await dbGetAll('reports');
      var photos = await dbGetAll('photos');
      var weather = await dbGetAll('weather');
      var audit = await dbGetAll('audit');
      var settings = (await dbGetAll('settings')).filter(function (s) {
        return s && s.key !== ADMIN_KEY;
      });
      var photoOut = [];
      for (var i = 0; i < photos.length; i++) {
        var p = photos[i];
        var out = {
          id: p.id, reportId: p.reportId, width: p.width, height: p.height,
          bytes: p.bytes, type: p.type, createdAt: p.createdAt
        };
        out.blob = p.blob ? await blobToDataURL(p.blob) : null;
        photoOut.push(out);
      }
      var payload = {
        format: 'anhson-safemap-backup',
        version: 1,
        schemaVersion: CONFIG.schemaVersion,
        exportedAt: new Date().toISOString(),
        app: CONFIG.appName,
        reports: reports,
        photos: photoOut,
        weather: weather,
        audit: audit,
        settings: settings
      };
      var stamp = new Date().toISOString().slice(0, 10);
      downloadText(JSON.stringify(payload, null, 2), 'anhson-safemap-' + stamp + '.json', 'application/json;charset=utf-8');
      await logAudit('export', 'Xuất JSON: ' + reports.length + ' báo cáo, ' + photoOut.length + ' ảnh', 'backup', 'admin');
      renderAdminAudit();
      toast('Đã xuất tệp sao lưu JSON (' + reports.length + ' báo cáo, ' + photoOut.length + ' ảnh).', 'ok', 5200);
    } catch (err) {
      toast('Không xuất được JSON: ' + esc(err.message || err), 'err');
    }
  }

  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return '"' + s.replace(/"/g, '""') + '"';
  }

  async function exportCsv() {
    try {
      var rows = state.reports.slice().sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
      var head = ['Mã báo cáo', 'Thời gian', 'Vĩ độ', 'Kinh độ', 'Địa điểm', 'Loại sự cố', 'Mức độ', 'Địa hình (W)',
        'Mô tả', 'Người gửi', 'Điện thoại', 'R', 'W mưa', 'W địa hình', 'W cộng đồng',
        'Trạng thái', 'Xác thực lúc', 'Lý do từ chối', 'Có ảnh', 'Dữ liệu mẫu'];
      var lines = [head.map(csvCell).join(',')];
      rows.forEach(function (r) {
        lines.push([
          r.code, fmtDateTime(r.createdAt), r.lat, r.lng, r.locationName,
          (TYPES[r.type] || TYPES.khac).label, SEVERITY[r.severity] || r.severity,
          TERRAIN[Number(r.terrain)] ? TERRAIN[Number(r.terrain)].label + ' (' + TERRAIN[Number(r.terrain)].w + ')' : r.terrain,
          r.desc, r.reporterName, r.reporterPhone, r.R, r.wRain, r.wTerrain, r.wCommunity,
          STATUS[r.status] || r.status, r.verifiedAt ? fmtDateTime(r.verifiedAt) : '', r.rejectReason || '',
          r.photoId ? 'Có' : 'Không', r.demo ? 'Có' : 'Không'
        ].map(csvCell).join(','));
      });
      var stamp = new Date().toISOString().slice(0, 10);
      downloadText('\ufeff' + lines.join('\r\n'), 'anhson-bao-cao-' + stamp + '.csv', 'text/csv;charset=utf-8');
      await logAudit('export', 'Xuất CSV: ' + rows.length + ' báo cáo', 'backup', 'admin');
      renderAdminAudit();
      toast('Đã xuất CSV với ' + rows.length + ' báo cáo (để mở trong Excel).', 'ok');
    } catch (err) {
      toast('Không xuất được CSV: ' + esc(err.message || err), 'err');
    }
  }

  async function importJson(file) {
    if (!file) return;
    if (!state.admin) { toast('Vui lòng mở khóa quản trị trước khi nhập dữ liệu.', 'warn'); return; }
    try {
      var text = await file.text();
      var data = JSON.parse(text);
      if (!data || !Array.isArray(data.reports)) throw new Error('Tệp không đúng định dạng sao lưu Anh Sơn SafeMap.');
      var ok = await confirmDialog({
        title: 'Nhập dữ liệu từ tệp JSON',
        text: 'Tệp có ' + data.reports.length + ' báo cáo và ' + ((data.photos || []).length) + ' ảnh. Dữ liệu trùng mã sẽ được ghi đè. Tiếp tục?',
        okLabel: 'Nhập dữ liệu',
        safe: true
      });
      if (!ok) return;
      var n = 0;
      for (var i = 0; i < data.reports.length; i++) {
        var r = data.reports[i];
        if (!r || !r.id || !isFinite(Number(r.lat)) || !isFinite(Number(r.lng))) continue;
        r.demo = !!r.demo;
        r.source = r.source || 'import';
        await dbPut('reports', r);
        n++;
      }
      var pcount = 0;
      var photos = data.photos || [];
      for (var j = 0; j < photos.length; j++) {
        var p = photos[j];
        if (!p || !p.id) continue;
        if (typeof p.blob === 'string' && p.blob.indexOf('data:') === 0) {
          p.blob = await dataUrlToBlob(p.blob);
        }
        if (!(p.blob instanceof Blob)) continue;
        await dbPut('photos', p);
        pcount++;
      }
      if (Array.isArray(data.weather)) {
        for (var k = 0; k < data.weather.length; k++) {
          if (data.weather[k] && data.weather[k].id) await dbPut('weather', data.weather[k]);
        }
      }
      if (Array.isArray(data.audit)) {
        for (var m = 0; m < data.audit.length; m++) {
          var a = data.audit[m];
          if (!a || !a.ts) continue;
          a.action = a.action === 'submit' ? 'import-submit' : a.action;
          await dbPut('audit', a);
        }
      }
      if (Array.isArray(data.settings)) {
        for (var s = 0; s < data.settings.length; s++) {
          if (!data.settings[s] || !data.settings[s].key) continue;
          if (data.settings[s].key === ADMIN_KEY) continue;
          await dbPut('settings', data.settings[s]);
        }
      }
      await logAudit('import', 'Nhập ' + n + ' báo cáo, ' + pcount + ' ảnh từ JSON', 'backup', 'admin');
      await refreshAllData();
      renderAdmin();
      toast('Đã nhập <b>' + n + '</b> báo cáo và <b>' + pcount + '</b> ảnh.', 'ok', 5200);
    } catch (err) {
      toast('Nhập dữ liệu thất bại: ' + esc(err.message || err), 'err', 5600);
    }
  }

  async function seedDemo(force) {
    if (!state.admin && !force) { toast('Vui lòng mở khóa quản trị trước.', 'warn'); return; }
    var existing = {};
    state.reports.forEach(function (r) {
      if (r.demo) existing[r.type + '|' + r.locationName] = true;
    });
    var added = 0;
    try {
      for (var i = 0; i < DEMO_REPORTS.length; i++) {
        var d = DEMO_REPORTS[i];
        if (existing[d.type + '|' + d.locationName]) continue;
        var created = new Date(Date.now() - d.hoursAgo * 3600 * 1000);
        var risk = computeRisk({ terrainW: (TERRAIN[d.terrain] || TERRAIN[4]).w });
        var report = {
          id: uid('demo'),
          code: makeCode(created),
          createdAt: created.toISOString(),
          updatedAt: created.toISOString(),
          lat: d.lat,
          lng: d.lng,
          locationName: d.locationName,
          type: d.type,
          terrain: d.terrain,
          severity: d.severity,
          desc: d.desc,
          reporterName: 'Dữ liệu khảo sát mẫu',
          reporterPhone: '',
          status: d.status,
          R: risk.R,
          wRain: risk.wRain,
          wTerrain: risk.wTerrain,
          wCommunity: risk.wCommunity,
          rainTotal: risk.rain24,
          rainMax: risk.maxIntensity,
          weatherAt: state.weather ? state.weather.fetchedAt : null,
          weatherSource: state.weather ? state.weather.source : 'fallback',
          photoId: null,
          demo: true,
          source: 'demo',
          usedDefaultPoint: false,
          verifiedAt: d.status === 'verified' ? created.toISOString() : null,
          verifiedBy: d.status === 'verified' ? 'demo' : null,
          rejectedAt: d.status === 'rejected' ? created.toISOString() : null,
          rejectReason: d.status === 'rejected' ? 'Dữ liệu mẫu để minh họa trạng thái từ chối.' : ''
        };
        await dbPut('reports', report);
        added++;
      }
      await logAudit('demo-seed', 'Khôi phục ' + added + ' báo cáo mẫu', 'demo', 'admin');
      await refreshAllData();
      toast(added ? 'Đã khôi phục ' + added + ' báo cáo mẫu.' : 'Dữ liệu mẫu đã tồn tại, không thêm mới.', 'ok');
    } catch (err) {
      toast('Không tạo được dữ liệu mẫu: ' + esc(err.message || err), 'err');
    }
  }

  async function clearDemoData() {
    if (!state.admin) { toast('Vui lòng mở khóa quản trị trước.', 'warn'); return; }
    var demos = state.reports.filter(function (r) { return r.demo; });
    if (!demos.length) { toast('Không có dữ liệu mẫu để xóa.', 'warn'); return; }
    var ok = await confirmDialog({
      title: 'Xóa dữ liệu mẫu',
      text: 'Sẽ xóa ' + demos.length + ' báo cáo được đánh dấu là dữ liệu mẫu. Báo cáo thật của cộng đồng không bị ảnh hưởng.',
      okLabel: 'Xóa dữ liệu mẫu'
    });
    if (!ok) return;
    try {
      for (var i = 0; i < demos.length; i++) await deleteReportRecord(demos[i]);
      await logAudit('demo-clear', 'Xóa ' + demos.length + ' báo cáo mẫu', 'demo', 'admin');
      await refreshAllData();
      toast('Đã xóa ' + demos.length + ' báo cáo mẫu.', 'ok');
    } catch (err) {
      toast('Không xóa được dữ liệu mẫu: ' + esc(err.message || err), 'err');
    }
  }

  async function clearAllData() {
    if (!state.admin) { toast('Vui lòng mở khóa quản trị trước.', 'warn'); return; }
    var ok = await confirmDialog({
      title: 'Xóa toàn bộ dữ liệu cục bộ',
      text: 'Tất cả báo cáo, ảnh, nhật ký kiểm toán, cài đặt và bộ nhớ đệm thời tiết trong IndexedDB sẽ bị xóa, bao gồm khóa quản trị. Không thể hoàn tác. Hãy xuất JSON trước nếu cần sao lưu.',
      okLabel: 'Xóa toàn bộ'
    });
    if (!ok) return;
    try {
      await dbClear('reports');
      await dbClear('photos');
      await dbClear('weather');
      await dbClear('audit');
      await dbClear('settings');
      Object.keys(state.photos).forEach(function (k) {
        try { if (state.photos[k].url) URL.revokeObjectURL(state.photos[k].url); } catch (e) { /* ignore */ }
      });
      state.photos = {};
      state.weather = null;
      state.weatherSource = 'none';
      await logAudit('clear-all', 'Xóa toàn bộ CSDL cục bộ (kể cả khóa quản trị)', 'database', 'admin');
      await loadSettings();
      await refreshAllData();
      state.admin = false;
      renderAdmin();
      toast('Đã đặt lại cơ sở dữ liệu. Khóa quản trị cũng đã bị xóa — hãy tạo mật khẩu mới.', 'ok', 5600);
    } catch (err) {
      toast('Không xóa được dữ liệu: ' + esc(err.message || err), 'err');
    }
  }

  async function runIntegrityCheck() {
    if (!state.admin) { toast('Vui lòng mở khóa quản trị trước.', 'warn'); return; }
    var host = $('#integrityResult');
    if (!host) return;
    var issues = [];
    var codes = {};
    var ids = {};
    var photos = await dbGetAll('photos').catch(function () { return []; });
    var photoIds = {};
    photos.forEach(function (p) { photoIds[p.id] = true; });
    state.reports.forEach(function (r) {
      if (!isFinite(Number(r.lat)) || !isFinite(Number(r.lng))) issues.push('Báo cáo ' + (r.code || r.id) + ': tọa độ không hợp lệ.');
      if (!r.code || codes[r.code]) issues.push('Mã báo cáo trùng hoặc thiếu: ' + (r.code || r.id) + '.');
      if (r.code) codes[r.code] = true;
      if (ids[r.id]) issues.push('ID báo cáo bị trùng: ' + r.id + '.');
      ids[r.id] = true;
      if (!STATUS[r.status]) issues.push('Báo cáo ' + (r.code || r.id) + ': trạng thái không hợp lệ (' + r.status + ').');
      if (!TYPES[r.type]) issues.push('Báo cáo ' + (r.code || r.id) + ': loại sự cố không hợp lệ.');
      if (!TERRAIN[Number(r.terrain)]) issues.push('Báo cáo ' + (r.code || r.id) + ': địa hình không hợp lệ.');
      if (!isFinite(Number(r.R)) || Number(r.R) < 0 || Number(r.R) > 10) issues.push('Báo cáo ' + (r.code || r.id) + ': điểm R ngoài thang 0–10.');
      if (r.photoId && !photoIds[r.photoId]) issues.push('Báo cáo ' + (r.code || r.id) + ': thiếu ảnh trong kho ảnh.');
    });
    photos.forEach(function (p) {
      if (!ids[p.reportId]) issues.push('Ảnh ' + p.id + ': không tìm thấy báo cáo tương ứng.');
      if (!p.blob) issues.push('Ảnh ' + p.id + ': dữ liệu ảnh bị thiếu.');
    });
    if (!state.weather || !state.weather.data || !state.weather.data.series || !state.weather.data.series.length) {
      issues.push('Bộ nhớ đệm thời tiết trống hoặc không hợp lệ.');
    }
    host.hidden = false;
    host.className = 'integrity-result ' + (issues.length ? 'warn' : 'ok');
    host.innerHTML = issues.length
      ? '<b>Kiểm tra toàn vẹn: phát hiện ' + issues.length + ' vấn đề.</b><ul>' + issues.slice(0, 20).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
        (issues.length > 20 ? '<span>…và ' + (issues.length - 20) + ' vấn đề khác.</span>' : '')
      : '<b>Kiểm tra toàn vẹn: dữ liệu hợp lệ.</b> ' + state.reports.length + ' báo cáo, ' + photos.length + ' ảnh, chỉ mục và tham chiếu ảnh đều nhất quán.';
    await logAudit('integrity', 'Kiểm tra toàn vẹn: ' + issues.length + ' vấn đề', 'database', 'admin');
    renderAdminAudit();
    toast(issues.length ? 'Kiểm tra xong: có ' + issues.length + ' vấn đề cần xử lý.' : 'Dữ liệu nhất quán, không phát hiện lỗi.', issues.length ? 'warn' : 'ok');
  }

  /* ================= 9. GẮN SỰ KIỆN & KHỞI ĐỘNG ================= */
  function renderSimControls() {
    var rain = $('#simRain'), intensity = $('#simIntensity'), terrain = $('#simTerrain');
    if (rain) rain.value = String(state.sim.rain);
    if (intensity) intensity.value = String(state.sim.intensity);
    if (terrain) terrain.value = String(state.sim.terrain);
    if ($('#simRainOut')) $('#simRainOut').textContent = state.sim.rain + ' mm';
    if ($('#simIntensityOut')) $('#simIntensityOut').textContent = state.sim.intensity + ' mm/h';
    var enable = $('#simEnable');
    if (enable) enable.checked = state.sim.on;
    var statePill = $('#simState');
    if (statePill) statePill.textContent = state.sim.on ? 'Đang mô phỏng' : 'Đang dùng dự báo';
    var card = $('.sim-card');
    if (card) card.classList.toggle('is-active', state.sim.on);
    var badge = $('#simBadge');
    if (badge) badge.hidden = !state.sim.on;
  }

  function applySim(persist) {
    renderSimControls();
    renderRiskViews();
    if (persist !== false) settingSet('sim', state.sim);
  }

  function attachEvents() {
    /* Header / hệ thống */
    var refresh = $('#refreshWeather');
    if (refresh) refresh.addEventListener('click', function () { initWeather(true); });
    var areaTerrain = $('#areaTerrain');
    if (areaTerrain) areaTerrain.addEventListener('change', function () {
      var v = Number(areaTerrain.value);
      state.areaTerrain = TERRAIN[v] ? v : 7;
      settingSet('areaTerrain', state.areaTerrain);
      renderRiskViews();
      toast('Đã cập nhật địa hình đại diện: ' + TERRAIN[state.areaTerrain].label + '.', 'ok', 2600);
    });
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);
    window.addEventListener('resize', function () {
      if (mapCore.main) mapCore.main.invalidateSize();
      if (mapCore.picker) mapCore.picker.invalidateSize();
    });
    window.addEventListener('beforeprint', function () { updatePrintInfo(); });

    /* Mô phỏng */
    var simEnable = $('#simEnable');
    if (simEnable) simEnable.addEventListener('change', function () {
      state.sim.on = simEnable.checked;
      applySim();
      toast(state.sim.on ? 'Đã bật chế độ mô phỏng — các điểm R trên trang là kịch bản, không phải dự báo.'
        : 'Đã tắt mô phỏng, trở lại dự báo thực tế.', state.sim.on ? 'warn' : 'ok', 4600);
    });
    var simRain = $('#simRain');
    if (simRain) simRain.addEventListener('input', function () {
      state.sim.rain = Number(simRain.value);
      $('#simRainOut').textContent = state.sim.rain + ' mm';
      clearSimPreset();
      applySim();
    });
    var simIntensity = $('#simIntensity');
    if (simIntensity) simIntensity.addEventListener('input', function () {
      state.sim.intensity = Number(simIntensity.value);
      $('#simIntensityOut').textContent = state.sim.intensity + ' mm/h';
      clearSimPreset();
      applySim();
    });
    var simTerrain = $('#simTerrain');
    if (simTerrain) simTerrain.addEventListener('change', function () {
      state.sim.terrain = Number(simTerrain.value) || 7;
      clearSimPreset();
      applySim();
    });
    var presets = $('.sim-presets');
    if (presets) presets.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-preset]');
      if (!btn) return;
      var map = {
        light: [20, 3],
        medium: [120, 25],
        heavy: [180, 40],
        extreme: [280, 58]
      };
      var vals = map[btn.getAttribute('data-preset')] || map.medium;
      state.sim.rain = vals[0];
      state.sim.intensity = vals[1];
      state.sim.on = true;
      $$('.sim-presets button').forEach(function (b) { b.classList.toggle('is-active', b === btn); });
      applySim();
    });
    var simReset = $('#simReset');
    if (simReset) simReset.addEventListener('click', function () {
      state.sim.on = false;
      state.sim.rain = 120;
      state.sim.intensity = 25;
      state.sim.terrain = 7;
      $$('.sim-presets button').forEach(function (b, i) { b.classList.toggle('is-active', i === 1); });
      applySim();
      toast('Đã về dự báo thực tế.', 'ok');
    });

    /* Bản đồ */
    $$('.map-switch-btn').forEach(function (b) {
      b.addEventListener('click', function () { setMapView(b.getAttribute('data-mapview')); });
    });
    $$('#baseSwitcher button').forEach(function (b) {
      b.addEventListener('click', function () { switchBase(b.getAttribute('data-base')); });
    });
    $$('#windyLayers button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.windyOverlay = b.getAttribute('data-overlay') || 'rain';
        $$('#windyLayers button').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        if (state.mapView === 'windy') ensureWindy();
      });
    });
    var product = $('#windyProduct');
    if (product) product.addEventListener('change', function () {
      state.windyProduct = product.value || 'ecmwf';
      if (state.mapView === 'windy') ensureWindy();
    });
    var fit = $('#mapFitBtn');
    if (fit) fit.addEventListener('click', fitMap);
    var fullscreen = $('#mapFullscreenBtn');
    if (fullscreen) fullscreen.addEventListener('click', toggleFullscreenMap);
    var dock = $('#layerDock');
    if (dock) dock.addEventListener('change', function (e) {
      var input = e.target.closest('input[data-layer]');
      if (input) toggleLayer(input.getAttribute('data-layer'), input.checked);
    });
    var useDraft = $('#useDraftBtn');
    if (useDraft) useDraft.addEventListener('click', function () { syncDraftToForm(); });
    var clearDraftBtn = $('#clearDraftBtn');
    if (clearDraftBtn) clearDraftBtn.addEventListener('click', function () {
      clearDraft(false);
      toast('Đã bỏ vị trí đã chọn.', 'ok');
    });
    var mapHotspots = $('#mapHotspotList');
    if (mapHotspots) mapHotspots.addEventListener('click', function (e) {
      var b = e.target.closest('[data-fly-report]');
      if (b) focusReportOnMap(b.getAttribute('data-fly-report'));
    });
    var hotspots = $('#hotspotList');
    if (hotspots) hotspots.addEventListener('click', function (e) {
      var a = e.target.closest('[data-focus-report]');
      if (!a) return;
      var r = state.reports.filter(function (x) { return x.id === a.getAttribute('data-focus-report'); })[0];
      if (!r) return;
      state.filters = { status: 'all', type: 'all', q: r.code || '' };
      state.listLimit = CONFIG.pageSize;
    });

    /* Biểu mẫu */
    var form = $('#reportForm');
    if (form) {
      form.addEventListener('submit', submitReport);
      form.addEventListener('reset', function () {
        setTimeout(function () { resetReportForm(true, true); }, 0);
      });
      form.addEventListener('change', function (e) {
        if (e.target.matches('input[name="incident"],input[name="severity"],#terrainSelect')) renderFormSummary();
      });
    }
    var gps = $('#gpsBtn');
    if (gps) gps.addEventListener('click', getGps);
    var clearPoint = $('#clearPointBtn');
    if (clearPoint) clearPoint.addEventListener('click', function () {
      clearDraft(false);
      toast('Đã xóa vị trí đã chọn.', 'ok');
    });
    var pickLink = $('#pickOnMapLink');
    if (pickLink) pickLink.addEventListener('click', function () { syncDraftToForm(); });
    ['#rLat', '#rLng'].forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      el.addEventListener('input', renderFormSummary);
      el.addEventListener('change', function () {
        var lat = parseCoord($('#rLat').value);
        var lng = parseCoord($('#rLng').value);
        if (isFinite(lat) && isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          state.draft = { lat: lat, lng: lng, from: 'manual' };
          if (mapCore.picker) { updatePickerMarker(); mapCore.picker.setView([lat, lng], 14); }
          if (mapCore.main) updateDraftMarker(mapCore.main);
          var banner = $('#mapDraftBanner');
          if (banner) banner.hidden = false;
          var coords = $('#mapDraftCoords');
          if (coords) coords.textContent = fmtCoord(lat, lng);
          setGpsStatus('Đang dùng tọa độ nhập tay: ' + fmtCoord(lat, lng) + '.', 'ok');
        } else {
          setGpsStatus('Tọa độ chưa hợp lệ. Bấm bản đồ hoặc dùng GPS để chọn vị trí.', 'warn');
        }
        renderFormSummary();
      });
    });
    var photoInput = $('#photoInput');
    if (photoInput) photoInput.addEventListener('change', function () {
      if (photoInput.files && photoInput.files[0]) handlePhotoFile(photoInput.files[0]);
    });
    var removePhotoBtn = $('#removePhoto');
    if (removePhotoBtn) removePhotoBtn.addEventListener('click', function () {
      setPhotoPreview(null);
      toast('Đã bỏ ảnh đính kèm.', 'ok');
    });
    var descInput = $('#descInput');
    if (descInput) descInput.addEventListener('input', function () {
      var count = $('#descCount');
      if (count) count.textContent = String(descInput.value.length);
    });
    var successMap = $('#successMapBtn');
    if (successMap) successMap.addEventListener('click', function () { navigateTo('map'); });
    var successNew = $('#successNewBtn');
    if (successNew) successNew.addEventListener('click', function () {
      resetReportForm(false);
      var lat = $('#rLat');
      if (lat) lat.focus();
    });

    /* Danh sách báo cáo */
    var statusTabs = $('.status-tabs');
    if (statusTabs) statusTabs.addEventListener('click', function (e) {
      var b = e.target.closest('[data-status]');
      if (!b) return;
      state.filters.status = b.getAttribute('data-status');
      state.listLimit = CONFIG.pageSize;
      renderReportList();
    });
    var typeFilter = $('#typeFilter');
    if (typeFilter) typeFilter.addEventListener('change', function () {
      state.filters.type = typeFilter.value;
      state.listLimit = CONFIG.pageSize;
      renderReportList();
    });
    var search = $('#reportSearch');
    if (search) search.addEventListener('input', function () {
      state.filters.q = search.value;
      state.listLimit = CONFIG.pageSize;
      renderReportList();
    });
    var loadMore = $('#loadMore');
    if (loadMore) loadMore.addEventListener('click', function () {
      state.listLimit += CONFIG.pageSize;
      renderReportList();
    });
    var reportList = $('#reportList');
    if (reportList) reportList.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (b) handleReportAction(b);
    });
    ['#printBtn', '#printBtn2'].forEach(function (sel) {
      var b = $(sel);
      if (b) b.addEventListener('click', openPrint);
    });

    /* Quản trị */
    var adminForm = $('#adminForm');
    if (adminForm) adminForm.addEventListener('submit', unlockAdmin);
    var adminSetupForm = $('#adminSetupForm');
    if (adminSetupForm) adminSetupForm.addEventListener('submit', setupAdmin);
    var changePassForm = $('#changePassForm');
    if (changePassForm) changePassForm.addEventListener('submit', changeAdminPassword);
    var adminLockBtn = $('#adminLockBtn');
    if (adminLockBtn) adminLockBtn.addEventListener('click', function () {
      if (state.admin) lockAdmin();
      else {
        var p = $('#adminPass');
        var setupPass = $('#adminPassNew');
        var target = (p && !p.closest('form').hidden) ? p : setupPass;
        if (target) target.focus();
        toast('Nhập mật khẩu quản trị để mở khóa khu vực quản trị.', 'ok', 3200);
      }
    });
    var verifyAll = $('#verifyAllBtn');
    if (verifyAll) verifyAll.addEventListener('click', verifyAllPending);
    var pendingList = $('#pendingList');
    if (pendingList) pendingList.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (b) handleReportAction(b);
    });
    var rejectForm = $('#rejectForm');
    if (rejectForm) rejectForm.addEventListener('submit', submitReject);
    var rejectQuick = $('.reject-quick');
    if (rejectQuick) rejectQuick.addEventListener('click', function (e) {
      var b = e.target.closest('[data-reason]');
      if (!b) return;
      var reason = $('#rejectReason');
      if (reason) {
        reason.value = b.getAttribute('data-reason') || '';
        reason.focus();
      }
    });
    var exportJsonBtn = $('#exportJson');
    if (exportJsonBtn) exportJsonBtn.addEventListener('click', exportJson);
    var exportCsvBtn = $('#exportCsv');
    if (exportCsvBtn) exportCsvBtn.addEventListener('click', exportCsv);
    var importInput = $('#importInput');
    if (importInput) importInput.addEventListener('change', function () {
      if (importInput.files && importInput.files[0]) {
        importJson(importInput.files[0]);
        importInput.value = '';
      }
    });
    var seed = $('#seedDemo');
    if (seed) seed.addEventListener('click', function () { seedDemo(false); });
    var clearDemo = $('#clearDemo');
    if (clearDemo) clearDemo.addEventListener('click', clearDemoData);
    var clearAll = $('#clearAll');
    if (clearAll) clearAll.addEventListener('click', clearAllData);
    var refreshCache = $('#refreshWeatherCache');
    if (refreshCache) refreshCache.addEventListener('click', async function () {
      await initWeather(true);
      renderDbHealth();
    });
    var integrityBtn = $('#integrityBtn');
    if (integrityBtn) integrityBtn.addEventListener('click', runIntegrityCheck);

    /* Dialog */
    var confirmCancel = $('#confirmCancel');
    if (confirmCancel) confirmCancel.addEventListener('click', function () { settleConfirm(false); });
    var confirmOk = $('#confirmOk');
    if (confirmOk) confirmOk.addEventListener('click', function () { settleConfirm(true); });
    $$('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () {
        var dlg = b.closest('dialog');
        if (dlg && dlg.open) dlg.close();
        if (dlg && dlg.id === 'rejectDialog') state.rejectTarget = null;
      });
    });
    var confirmDlg = $('#confirmDialog');
    if (confirmDlg) confirmDlg.addEventListener('close', function () { settleConfirm(false); });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var card = $('#mapCard');
      if (card && card.classList.contains('is-fullscreen')) {
        var anyDialog = document.querySelector('dialog[open]');
        if (!anyDialog) toggleFullscreenMap();
      }
    });
  }

  function clearSimPreset() {
    $$('.sim-presets button').forEach(function (b) { b.classList.remove('is-active'); });
  }

  function updatePrintInfo() {
    if ($('#printDate')) $('#printDate').textContent = new Date().toLocaleDateString('vi-VN');
    var risk = activeRisk();
    if ($('#printR')) $('#printR').textContent = num(risk.R, 1) + ' / 10 · ' + risk.level.label;
  }

  async function boot() {
    renderDbStatus();
    initTabs();
    attachEvents();
    updateOnlineStatus();
    tickClock();
    setInterval(tickClock, 1000);
    var footYear = $('#footYear');
    if (footYear) footYear.textContent = String(new Date().getFullYear());
    var footUpdated = $('#footUpdated');
    if (footUpdated) footUpdated.textContent = 'v' + CONFIG.version + ' · ' + new Date().toLocaleDateString('vi-VN');

    await openDb();
    await requestPersistence();
    await loadSettings();
    await refreshAdminGate();
    await loadAudit(40);
    await loadReports();
    renderDbStatus();
    renderSimControls();
    renderReportList();
    renderAdmin();
    renderPendingBadges();

    if (db.mode === 'memory') {
      toast('Không mở được IndexedDB. Dữ liệu báo cáo chỉ nằm trong bộ nhớ tạm của tab — <b>không dùng localStorage</b>.', 'warn', 8000);
    }

    /* Kích hoạt tab ngay để liên kết sâu không phải chờ mạng thời tiết. */
    activateTab(tabFromHash(), true);

    await initWeather(false);
    renderSimControls();
    renderRiskViews();
    renderChart();
    renderHotspots();
    renderReportList();
    renderAdmin();
    renderPendingBadges();

    var params = new URLSearchParams(location.search);
    if (params.get('demo') === '1' && !state.reports.length) {
      await seedDemo(true);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
