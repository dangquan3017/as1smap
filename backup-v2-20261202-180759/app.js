(function () {
  "use strict";

  /* ============================================================
     Anh Sơn SafeMap — ứng dụng cảnh báo ngập lụt & sạt lở đất
     ============================================================ */

  /* ---------- Cấu hình ---------- */
  var BASE = { lat: 18.9325, lng: 105.0764, name: "Trạm quan trắc Anh Sơn, Nghệ An" };
  var VN_TZ = "Asia/Ho_Chi_Minh";
  var STORAGE = {
    reports: "anhson.safemap.reports.v2",
    weather: "anhson.safemap.weather.v2",
    prefs: "anhson.safemap.prefs.v2",
    admin: "anhson.safemap.admin"
  };
  var CONFIG = {
    weights: { rain: 0.40, terrain: 0.35, community: 0.25 },
    defaultTerrain: 7,
    reportWindowHours: 24,
    weatherCacheMinutes: 20,
    weatherStaleMinutes: 90,
    weatherTimeoutMs: 12000,
    adminPassword: "anhson2026",
    maxPhotoChars: 320000,
    pageSize: 8,
    demoMode: (new URLSearchParams(location.search).get("demo") === "1")
  };

  var INCIDENTS = {
    ngap:      { label: "Ngập lụt, nước dâng", short: "Ngập lụt", icon: "wave" },
    satlo:     { label: "Sạt lở sườn dốc", short: "Sạt lở sườn dốc", icon: "mountain" },
    bosong:    { label: "Sạt lở bờ sông", short: "Sạt lở bờ sông", icon: "wave" },
    dalan:     { label: "Đá lăn, đất trượt", short: "Đá lăn", icon: "mountain" },
    nuocchay:  { label: "Dòng chảy xiết", short: "Dòng chảy xiết", icon: "drop" },
    khac:      { label: "Loại khác", short: "Khác", icon: "info" }
  };
  var TERRAIN = {
    2: { label: "Bằng phẳng (dốc < 5°)", short: "Bằng phẳng" },
    4: { label: "Dốc nhẹ (5°–15°)", short: "Dốc nhẹ" },
    7: { label: "Dốc trung bình (15°–25°)", short: "Dốc trung bình" },
    9: { label: "Dốc đứng (> 25°)", short: "Dốc đứng" }
  };
  var SEVERITY = {
    low:    { label: "Nhẹ", cls: "safe", rank: 1 },
    medium: { label: "Trung bình", cls: "watch", rank: 2 },
    high:   { label: "Nghiêm trọng", cls: "danger", rank: 3 }
  };
  var STATUS = {
    pending:  { label: "Chờ xác thực", cls: "watch" },
    verified: { label: "Đã xác thực", cls: "safe" },
    rejected: { label: "Từ chối", cls: "danger" }
  };

  /* ---------- Trạng thái ---------- */
  var state = {
    weather: { status: "loading", source: "none", model: null, fetchedAt: null, error: null },
    wRain: 0,
    wTerrain: CONFIG.defaultTerrain,
    wCommunity: 2,
    R: 0,
    level: "safe",
    sim: { enabled: false, rain: 120, intensity: 25, terrain: 7 },
    reports: [],
    view: { status: "all", type: "all", q: "", limit: CONFIG.pageSize },
    admin: false,
    selected: { lat: null, lng: null, accuracy: null },
    photo: null,
    map: null,
    mapReady: false,
    layers: {},
    base: "street",
    reportMarkers: {},
    tempMarker: null,
    accuracyCircle: null,
    chartTooltip: null,
    lastWeatherToast: 0,
    initialized: false
  };

  /* ---------- Tiện ích DOM ---------- */
  function $(id) { return document.getElementById(id); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function icon(name, cls) {
    return '<svg' + (cls ? ' class="' + cls + '"' : "") + ' aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }
  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }
  function round1(n) { return Math.round((Number(n) + Number.EPSILON) * 10) / 10; }
  function fmt1(n) {
    if (!isFinite(Number(n))) return "—";
    return Number(n).toFixed(1).replace(".", ",");
  }
  function fmtInt(n) { return Number(n).toLocaleString("vi-VN"); }
  function fmtCoords(lat, lng, dec) {
    if (lat == null || lng == null || !isFinite(lat) || !isFinite(lng)) return "—";
    var d = dec == null ? 5 : dec;
    return lat.toFixed(d).replace(".", ",") + "°B · " + lng.toFixed(d).replace(".", ",") + "°Đ";
  }
  function parseNumber(value) {
    if (value == null) return NaN;
    var s = String(value).trim().replace(/\s/g, "").replace(",", ".");
    if (s === "") return NaN;
    return Number(s);
  }
  function debounce(fn, wait) {
    var timer = null;
    return function () {
      var args = arguments, ctx = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(ctx, args); }, wait);
    };
  }
  function uid() {
    return "r-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  }
  function vnParts(ms) {
    var parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: VN_TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date(ms));
    var out = {};
    parts.forEach(function (p) { if (p.type !== "literal") out[p.type] = p.value; });
    return out;
  }
  function fmtTime(ms) {
    if (!ms) return "—";
    var p = vnParts(ms);
    return p.hour + ":" + p.minute;
  }
  function fmtDate(ms) {
    if (!ms) return "—";
    var p = vnParts(ms);
    return p.day + "/" + p.month + "/" + p.year;
  }
  function fmtDateTime(ms) {
    if (!ms) return "—";
    return fmtTime(ms) + " " + fmtDate(ms);
  }
  function fmtClock(ms) {
    var p = vnParts(ms);
    return p.hour + ":" + p.minute + ":" + p.second;
  }
  function relTime(ms) {
    var diff = Date.now() - Number(ms);
    if (!isFinite(diff) || diff < 0) return "vừa xong";
    var m = Math.floor(diff / 60000);
    if (m < 1) return "vừa xong";
    if (m < 60) return m + " phút trước";
    var h = Math.floor(m / 60);
    if (h < 24) return h + " giờ trước";
    var d = Math.floor(h / 24);
    if (d === 1) return "hôm qua " + fmtTime(ms);
    if (d < 7) return d + " ngày trước";
    return fmtDate(ms);
  }
  function parseApiTime(value) {
    if (!value) return null;
    var str = String(value);
    if (!/([zZ]|[+-]\d{2}:\d{2})$/.test(str)) {
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(str)) str += ":00+07:00";
      else str += "+07:00";
    }
    var d = new Date(str);
    return isNaN(d.getTime()) ? null : d;
  }
  function nowHourVN() {
    var p = vnParts(Date.now());
    return new Date(p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":00:00+07:00").getTime();
  }
  function codeFrom(ms) {
    var p = vnParts(ms);
    return "AS-" + p.year.slice(2) + p.month + p.day + "-" + p.hour + p.minute + "-" + String(Math.floor(100 + Math.random() * 900));
  }
  function todayVN() { return fmtDate(Date.now()); }

  /* ---------- Lưu trữ an toàn ---------- */
  function safeGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function safeSet(key, value) { try { localStorage.setItem(key, value); return true; } catch (e) { return false; } }
  function safeRemove(key) { try { localStorage.removeItem(key); } catch (e) {} }
  function readPrefs() {
    var raw = safeGet(STORAGE.prefs);
    if (!raw) return {};
    try { var p = JSON.parse(raw); return (p && typeof p === "object") ? p : {}; } catch (e) { return {}; }
  }
  function writePrefs(prefs) { safeSet(STORAGE.prefs, JSON.stringify(prefs || {})); }

  /* ---------- Điểm khảo sát mẫu ---------- */
  var SURVEY_POINTS = [
    { id: "shelter-1", name: "Trường THCS Anh Sơn", kind: "shelter", lat: 18.9298, lng: 105.0749, terrain: 2, desc: "Điểm sơ tán dự kiến: sân trường rộng, nền cao, có điện và nhà vệ sinh.", sample: true },
    { id: "shelter-2", name: "Trạm y tế xã Anh Sơn", kind: "shelter", lat: 18.9342, lng: 105.0801, terrain: 2, desc: "Có nhân viên y tế và nguồn điện dự phòng; phù hợp làm điểm sơ tán cho người già, trẻ nhỏ.", sample: true },
    { id: "shelter-3", name: "Nhà văn hóa xóm Đồng Tiến", kind: "shelter", lat: 18.9358, lng: 105.0873, terrain: 2, desc: "Nơi họp cộng đồng, nền cao, cách xa bờ sông.", sample: true },
    { id: "risk-1", name: "Cầu tràn xóm 5", kind: "risk", lat: 18.9372, lng: 105.0832, terrain: 9, desc: "Điểm từng bị ngập khi mưa lớn; nước chảy xiết qua mặt cầu tràn.", sample: true },
    { id: "risk-2", name: "Đồi sau xóm Tân Lập", kind: "risk", lat: 18.9415, lng: 105.0698, terrain: 9, desc: "Sườn đồi dốc, có vết nứt đất sau các đợt mưa kéo dài.", sample: true },
    { id: "risk-3", name: "Bờ sông Lam — đoạn gần cầu", kind: "risk", lat: 18.9252, lng: 105.0714, terrain: 4, desc: "Bờ sông bị xói lở cục bộ, mép đường cách bờ khoảng 2 m.", sample: true }
  ];

  /* ---------- Dữ liệu mẫu ---------- */
  function computeDemoR(terrain, wRain, wComm) {
    return round1(CONFIG.weights.rain * wRain + CONFIG.weights.terrain * terrain + CONFIG.weights.community * wComm);
  }

  function makeDemoReports() {
    var now = Date.now();
    var demoRain = 6;
    var demoCommunity = 8;
    var defs = [
      {
        offsetMin: 95, type: "satlo", terrain: 9, severity: "high",
        lat: 18.9412, lng: 105.0701, name: "Đồi sau xóm Tân Lập",
        desc: "Vết nứt dài khoảng 15 m trên sườn đồi, đất tơi và có nước rỉ ra sau mưa đêm. Người dân cần tránh khu vực chân dốc.",
        status: "pending"
      },
      {
        offsetMin: 240, type: "ngap", terrain: 9, severity: "high",
        lat: 18.9370, lng: 105.0831, name: "Cầu tràn xóm 5",
        desc: "Nước tràn qua mặt cầu khoảng 30 cm, chảy xiết; xe máy không nên qua lại. Đã đặt dây cảnh báo tạm thời.",
        status: "verified"
      },
      {
        offsetMin: 330, type: "bosong", terrain: 4, severity: "medium",
        lat: 18.9253, lng: 105.0713, name: "Bờ sông Lam — đoạn gần cầu",
        desc: "Sạt lở bờ sông khoảng 8 m, mép đường còn cách bờ khoảng 2 m. Cần theo dõi khi nước sông tiếp tục dâng.",
        status: "verified"
      },
      {
        offsetMin: 470, type: "dalan", terrain: 7, severity: "medium",
        lat: 18.9351, lng: 105.0879, name: "Đường liên xóm Đồng Tiến",
        desc: "Đá lăn từ taluy xuống mặt đường, đã được dọn một phần nhưng vẫn còn đất đá trên mái dốc.",
        status: "verified"
      },
      {
        offsetMin: 560, type: "nuocchay", terrain: 7, severity: "low",
        lat: 18.9328, lng: 105.0792, name: "Cống thoát nước gần chợ",
        desc: "Dòng chảy mạnh tại cống thoát, nước dâng khoảng 20 cm trong ngõ. Không ảnh hưởng đến nhà dân.",
        status: "verified"
      },
      {
        offsetMin: 600, type: "satlo", terrain: 9, severity: "medium",
        lat: 18.9440, lng: 105.0666, name: "Taluy đường lên đồi chè",
        desc: "Mái đất bên đường bị rãnh nước cắt sâu, có nguy cơ trượt xuống đường khi mưa tiếp tục.",
        status: "pending"
      },
      {
        offsetMin: 710, type: "khac", terrain: 4, severity: "low",
        lat: 18.9311, lng: 105.0771, name: "Ngõ xóm 3",
        desc: "Báo cáo trùng với nội dung đã gửi trước đó, không có thêm thông tin mới.",
        status: "rejected"
      }
    ];
    return defs.map(function (d) {
      var created = now - d.offsetMin * 60000;
      var rep = {
        id: uid(), code: codeFrom(created), createdAt: new Date(created).toISOString(),
        lat: d.lat, lng: d.lng, locationName: d.name, type: d.type, terrain: d.terrain,
        severity: d.severity, desc: d.desc, photo: null, reporterName: "", reporterPhone: "",
        R: computeDemoR(d.terrain, demoRain, demoCommunity),
        wRain: demoRain, wTerrain: d.terrain, wCommunity: demoCommunity,
        status: d.status, demo: true, demoOffsetMin: d.offsetMin, source: "demo"
      };
      if (d.status === "verified") rep.verifiedAt = new Date(created + 10 * 60000).toISOString();
      return rep;
    });
  }

  function sanitizeReport(raw) {
    if (!raw || typeof raw !== "object") return null;
    var lat = Number(raw.lat), lng = Number(raw.lng);
    if (!isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    var created = new Date(raw.createdAt);
    if (isNaN(created.getTime())) created = new Date();
    var type = INCIDENTS[raw.type] ? raw.type : "khac";
    var terrain = Number(raw.terrain);
    if (!TERRAIN[terrain]) terrain = 4;
    var severity = SEVERITY[raw.severity] ? raw.severity : "medium";
    var status = STATUS[raw.status] ? raw.status : "pending";
    var R = Number(raw.R);
    if (!isFinite(R)) R = computeDemoR(terrain, 0, 2);
    var photo = typeof raw.photo === "string" && /^data:image\/(jpeg|png|webp);base64,/i.test(raw.photo) && raw.photo.length <= CONFIG.maxPhotoChars ? raw.photo : null;
    return {
      id: typeof raw.id === "string" && raw.id ? raw.id : uid(),
      code: typeof raw.code === "string" && /^AS-/.test(raw.code) ? raw.code : codeFrom(created.getTime()),
      createdAt: created.toISOString(),
      lat: lat, lng: lng,
      locationName: typeof raw.locationName === "string" ? raw.locationName.slice(0, 80) : "",
      type: type, terrain: terrain, severity: severity,
      desc: typeof raw.desc === "string" ? raw.desc.slice(0, 500) : "",
      photo: photo,
      reporterName: typeof raw.reporterName === "string" ? raw.reporterName.slice(0, 60) : "",
      reporterPhone: typeof raw.reporterPhone === "string" ? raw.reporterPhone.slice(0, 20) : "",
      R: round1(R),
      wRain: isFinite(Number(raw.wRain)) ? round1(raw.wRain) : 0,
      wTerrain: isFinite(Number(raw.wTerrain)) ? Number(raw.wTerrain) : terrain,
      wCommunity: isFinite(Number(raw.wCommunity)) ? round1(raw.wCommunity) : 2,
      status: status,
      demo: raw.demo === true,
      demoOffsetMin: isFinite(Number(raw.demoOffsetMin)) ? Number(raw.demoOffsetMin) : null,
      source: raw.source === "demo" ? "demo" : "web",
      verifiedAt: raw.verifiedAt ? new Date(raw.verifiedAt).toISOString() : null
    };
  }

  function refreshDemoTimes() {
    var now = Date.now();
    state.reports.forEach(function (r) {
      if (r.demo && isFinite(r.demoOffsetMin)) {
        var created = now - r.demoOffsetMin * 60000;
        r.createdAt = new Date(created).toISOString();
        if (r.status === "verified") r.verifiedAt = new Date(created + 10 * 60000).toISOString();
      }
    });
  }

  function loadReports() {
    var prefs = readPrefs();
    var raw = safeGet(STORAGE.reports);
    if (raw != null) {
      try {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          state.reports = arr.map(sanitizeReport).filter(Boolean);
        }
      } catch (e) {
        state.reports = [];
      }
    }
    if (!state.reports.length && !prefs.seeded) {
      state.reports = makeDemoReports();
      prefs.seeded = true;
      writePrefs(prefs);
      saveReports(true);
    }
    refreshDemoTimes();
  }

  function saveReports(silent) {
    var ok = safeSet(STORAGE.reports, JSON.stringify(state.reports));
    if (!ok) {
      var light = state.reports.map(function (r) {
        var copy = {};
        Object.keys(r).forEach(function (k) { copy[k] = r[k]; });
        copy.photo = null;
        return copy;
      });
      ok = safeSet(STORAGE.reports, JSON.stringify(light));
      if (!silent) {
        if (ok) showToast("warn", "Bộ nhớ thiết bị gần đầy", "Đã lưu báo cáo nhưng bỏ bớt ảnh để tiết kiệm dung lượng.");
        else showToast("error", "Không lưu được dữ liệu", "Trình duyệt đang chặn localStorage. Báo cáo chỉ tồn tại trong phiên này.");
      }
    }
    return ok;
  }

  function verifiedRecentReports() {
    var cutoff = Date.now() - CONFIG.reportWindowHours * 3600 * 1000;
    return state.reports.filter(function (r) {
      return r.status === "verified" && new Date(r.createdAt).getTime() >= cutoff;
    });
  }
  function pendingReports() {
    return state.reports.filter(function (r) { return r.status === "pending"; });
  }

  /* ---------- Chỉ số rủi ro ---------- */
  function scoreRainTotal(p24) { return clamp(Number(p24) / 15, 0, 10); }
  function scoreRainIntensity(mmh) {
    var v = Number(mmh);
    if (v >= 50) return 10;
    if (v >= 30) return 8;
    if (v >= 15) return 6;
    if (v >= 5) return 4;
    if (v > 0) return 2;
    return 0;
  }
  function scoreRain(p24, mmh) {
    return round1(Math.max(scoreRainTotal(p24), scoreRainIntensity(mmh)));
  }
  function scoreCommunity(n) { return round1(Math.min(10, 2 + 1.5 * Number(n || 0))); }
  function computeRisk(wRain, wTerrain, wCommunity) {
    return round1(
      CONFIG.weights.rain * Number(wRain) +
      CONFIG.weights.terrain * Number(wTerrain) +
      CONFIG.weights.community * Number(wCommunity)
    );
  }
  function classify(R) {
    if (R < 4) {
      return {
        key: "safe", label: "AN TOÀN", pill: "pill-safe",
        advice: "Theo dõi diễn biến mưa; giữ khoảng cách an toàn với sông suối, khe núi và sườn dốc. Chưa cần sơ tán nhưng không nên chủ quan."
      };
    }
    if (R < 7) {
      return {
        key: "watch", label: "CẢNH BÁO", pill: "pill-watch",
        advice: "Đề phòng ngập cục bộ và trượt lở nhẹ. Hạn chế đi lại vùng thấp trũng, bờ sông, chân dốc; chuẩn bị túi sơ tán và pin dự phòng."
      };
    }
    return {
      key: "danger", label: "NGUY HIỂM", pill: "pill-danger",
      advice: "Chủ động sơ tán khỏi vùng trũng thấp, ven sông và chân dốc. Không qua lại khu vực nguy hiểm; liên hệ chính quyền và lực lượng phòng chống thiên tai."
    };
  }

  /* ---------- Thời tiết ---------- */
  var DEMO_PRECIP = [0.2, 0.3, 0.8, 1.6, 3.2, 5.8, 9.4, 12.6, 16.2, 11.4, 7.8, 5.2, 3.6, 2.4, 1.6, 1.1, 0.7, 0.4, 0.2, 0.1, 0, 0, 0, 0];
  var DEMO_PROB = [55, 60, 65, 70, 75, 80, 85, 90, 95, 90, 85, 80, 75, 70, 65, 60, 55, 50, 45, 40, 35, 30, 25, 20];

  function demoWeatherModel() {
    var start = nowHourVN();
    var hours = DEMO_PRECIP.map(function (p, i) {
      return { t: start + i * 3600 * 1000, p: p, prob: DEMO_PROB[i] || 0 };
    });
    var total = 0, max = 0, maxIndex = 0, probMax = 0;
    hours.forEach(function (h, i) {
      total += h.p;
      if (h.p > max) { max = h.p; maxIndex = i; }
      if (h.prob > probMax) probMax = h.prob;
    });
    return {
      hours: hours,
      total: round1(total),
      max: round1(max),
      maxTime: hours[maxIndex] ? hours[maxIndex].t : null,
      pastTotal: 46.2,
      probMax: probMax,
      current: { temp: 23.8, humidity: 91, wind: 13, code: 63 },
      updatedAt: Date.now()
    };
  }

  function buildWeatherModel(data) {
    var hourly = data && data.hourly ? data.hourly : {};
    var times = hourly.time || [];
    var precs = hourly.precipitation || [];
    var probs = hourly.precipitation_probability || [];
    var start = nowHourVN();
    var now = Date.now();
    var hours = [];
    var pastTotal = 0;
    for (var i = 0; i < times.length; i++) {
      var t = parseApiTime(times[i]);
      if (!t) continue;
      var ms = t.getTime();
      var p = Number(precs[i]);
      if (!isFinite(p) || p < 0) p = 0;
      var prob = Number(probs[i]);
      if (!isFinite(prob) || prob < 0) prob = 0;
      if (ms >= start && hours.length < 24) hours.push({ t: ms, p: p, prob: prob });
      if (ms >= now - 24 * 3600 * 1000 && ms < now) pastTotal += p;
    }
    if (!hours.length) throw new Error("Dữ liệu mưa không hợp lệ");
    var total = 0, max = 0, maxIndex = 0, probMax = 0;
    hours.forEach(function (h, idx) {
      total += h.p;
      if (h.p > max) { max = h.p; maxIndex = idx; }
      if (h.prob > probMax) probMax = h.prob;
    });
    var cur = data.current || {};
    return {
      hours: hours,
      total: round1(total),
      max: round1(max),
      maxTime: hours[maxIndex] ? hours[maxIndex].t : null,
      pastTotal: round1(pastTotal),
      probMax: Math.round(probMax),
      current: {
        temp: isFinite(Number(cur.temperature_2m)) ? Number(cur.temperature_2m) : null,
        humidity: isFinite(Number(cur.relative_humidity_2m)) ? Number(cur.relative_humidity_2m) : null,
        wind: isFinite(Number(cur.wind_speed_10m)) ? Number(cur.wind_speed_10m) : null,
        code: isFinite(Number(cur.weather_code)) ? Number(cur.weather_code) : null
      },
      updatedAt: Date.now()
    };
  }

  function weatherLabel(code) {
    var c = Number(code);
    if (c === 0) return "Trời quang";
    if (c >= 1 && c <= 3) return "Ít mây / nhiều mây";
    if (c === 45 || c === 48) return "Sương mù";
    if (c >= 51 && c <= 57) return "Mưa phùn";
    if (c >= 61 && c <= 67) return "Mưa";
    if (c >= 71 && c <= 77) return "Mưa tuyết";
    if (c >= 80 && c <= 82) return "Mưa rào";
    if (c >= 85 && c <= 86) return "Mưa tuyết rào";
    if (c === 95) return "Dông";
    if (c === 96 || c === 99) return "Dông kèm mưa đá";
    return "Không xác định";
  }

  function readWeatherCache() {
    var raw = safeGet(STORAGE.weather);
    if (!raw) return null;
    try {
      var obj = JSON.parse(raw);
      if (!obj || !obj.model || !Array.isArray(obj.model.hours) || !obj.model.hours.length) return null;
      if (Date.now() - Number(obj.fetchedAt) > 24 * 3600 * 1000) return null;
      return obj;
    } catch (e) { return null; }
  }
  function saveWeatherCache(model) {
    if (!model) return;
    safeSet(STORAGE.weather, JSON.stringify({ fetchedAt: Date.now(), model: model }));
  }

  function applyWeather(model, source) {
    state.weather = {
      status: "ready",
      source: source,
      model: model,
      fetchedAt: model.updatedAt || Date.now(),
      error: null
    };
    state.wRain = scoreRain(model.total, model.max);
    refreshAll();
    if (source === "demo" && Date.now() - state.lastWeatherToast > 60000) {
      state.lastWeatherToast = Date.now();
      showToast("warn", "Đang dùng dữ liệu thời tiết minh họa", "Không kết nối được Open-Meteo. Các số liệu mưa chỉ để minh họa.");
    } else if (source === "cache") {
      /* hiển thị lặng lẽ, nhãn nguồn đã ghi rõ */
    } else if (source === "live") {
      saveWeatherCache(model);
    }
  }

  function setWeatherLoading() {
    state.weather.status = "loading";
    var btn = $("refreshWeather");
    if (btn) btn.classList.add("is-spinning");
    if (!state.weather.model) { renderSource(); renderAlert(); }
  }
  function clearWeatherLoading() {
    var btn = $("refreshWeather");
    if (btn) btn.classList.remove("is-spinning");
  }

  function fetchWeather(force) {
    if (CONFIG.demoMode) {
      applyWeather(demoWeatherModel(), "demo");
      clearWeatherLoading();
      return Promise.resolve();
    }
    var cached = readWeatherCache();
    if (!force && cached && Date.now() - cached.fetchedAt < CONFIG.weatherCacheMinutes * 60000) {
      applyWeather(cached.model, "cache");
      return Promise.resolve();
    }
    if (!navigator.onLine) {
      if (cached) applyWeather(cached.model, "cache");
      else applyWeather(demoWeatherModel(), "demo");
      clearWeatherLoading();
      return Promise.resolve();
    }
    setWeatherLoading();
    var url = "https://api.open-meteo.com/v1/forecast?latitude=" + BASE.lat +
      "&longitude=" + BASE.lng +
      "&hourly=precipitation,precipitation_probability" +
      "&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m" +
      "&forecast_days=2&past_days=1&timezone=Asia%2FBangkok";
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, CONFIG.weatherTimeoutMs);
    return fetch(url, { signal: controller.signal, cache: "no-store" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        var model = buildWeatherModel(data);
        applyWeather(model, "live");
        if (force) showToast("success", "Đã cập nhật dự báo mưa", "Nguồn Open-Meteo · " + fmtTime(model.updatedAt) + ".");
      })
      .catch(function (err) {
        state.weather.error = err && err.message ? err.message : "lỗi kết nối";
        if (cached) {
          applyWeather(cached.model, "cache");
          showToast("warn", "Không cập nhật được thời tiết", "Đang dùng dữ liệu lưu lúc " + fmtTime(cached.fetchedAt) + ".");
        } else {
          applyWeather(demoWeatherModel(), "demo");
        }
      })
      .finally(function () {
        clearTimeout(timer);
        clearWeatherLoading();
      });
  }

  /* ---------- Render ---------- */
  function getActiveRisk() {
    var wRain = state.wRain;
    var wTerrain = state.wTerrain;
    var wCommunity = scoreCommunity(verifiedRecentReports().length);
    if (state.sim.enabled) {
      wRain = scoreRain(state.sim.rain, state.sim.intensity);
      wTerrain = Number(state.sim.terrain) || CONFIG.defaultTerrain;
    }
    state.wCommunity = wCommunity;
    var R = computeRisk(wRain, wTerrain, wCommunity);
    return { wRain: wRain, wTerrain: wTerrain, wCommunity: wCommunity, R: R, level: classify(R) };
  }

  function renderClock() {
    var now = Date.now();
    var t = $("clockTime"), d = $("clockDate");
    if (t) t.textContent = fmtClock(now);
    if (d) d.textContent = fmtDate(now);
  }

  function renderSource() {
    var s = state.weather;
    var title = $("sourceTitle"), sub = $("sourceSub"), badge = $("dataBadge");
    var st = $("onlineStatus");
    if (st) {
      var online = navigator.onLine;
      st.innerHTML = '<span class="live-dot" style="width:7px;height:7px;border-radius:50%;background:' + (online ? "#0f6b4f" : "#b4232a") + ';display:inline-block"></span> ' + (online ? "Trực tuyến" : "Ngoại tuyến");
    }
    if (!s.model) {
      if (title) title.textContent = "Đang kết nối Open-Meteo…";
      if (sub) sub.textContent = "Dự báo mưa 24 giờ tới tại trạm Anh Sơn";
      if (badge) badge.innerHTML = icon("database") + "Đang tải";
      return;
    }
    var srcLabel = s.source === "live" ? "Open-Meteo (trực tiếp)" : s.source === "cache" ? "Open-Meteo (bộ nhớ đệm)" : "Dữ liệu minh họa";
    var srcCls = s.source === "demo" ? " pill-demo" : s.source === "cache" ? " pill-watch" : " pill-info";
    if (badge) {
      badge.className = "pill" + srcCls;
      badge.innerHTML = icon(s.source === "demo" ? "info" : "database") + srcLabel;
    }
    var ageMin = Math.floor((Date.now() - s.fetchedAt) / 60000);
    var stale = s.source === "cache" && ageMin > CONFIG.weatherStaleMinutes;
    if (title) title.textContent = stale ? "Dữ liệu dự báo đang cũ" : s.source === "demo" ? "Đang dùng dữ liệu minh họa" : "Dự báo mưa 24 giờ tới";
    var extra = "";
    if (s.model.current && s.model.current.temp != null) extra = " · " + fmt1(s.model.current.temp) + "°C, " + weatherLabel(s.model.current.code);
    if (sub) sub.textContent = "Cập nhật " + fmtDateTime(s.fetchedAt) + extra + (stale ? " · nên tải lại khi có mạng" : "");
    var up = $("updatedBadge");
    if (up) up.innerHTML = icon("clock") + "Cập nhật " + fmtTime(s.fetchedAt);
    var foot = $("footUpdated");
    if (foot) foot.textContent = fmtDateTime(s.fetchedAt);
  }

  function renderAlert() {
    var risk = getActiveRisk();
    state.R = risk.R;
    state.level = risk.level.key;
    state.wTerrain = risk.wTerrain;
    state.wCommunity = risk.wCommunity;
    state.wRain = state.sim.enabled ? scoreRain(state.weather.model ? state.weather.model.total : 0, state.weather.model ? state.weather.model.max : 0) : risk.wRain;

    var panel = $("alertPanel");
    if (panel) {
      panel.setAttribute("data-level", risk.level.key);
      panel.classList.toggle("is-sim", state.sim.enabled);
    }
    var ll = $("levelLabel"); if (ll) ll.textContent = risk.level.label;
    var at = $("alertTitle");
    if (at) {
      if (!state.weather.model) at.textContent = "Đang tải dữ liệu dự báo mưa…";
      else at.textContent = risk.level.key === "safe" ? "Khu vực hiện ở mức an toàn tương đối"
        : risk.level.key === "watch" ? "Có dấu hiệu cần theo dõi và đề phòng"
        : "Nguy cơ cao — cần chủ động phòng tránh";
    }
    var aa = $("alertAdvice");
    if (aa) aa.textContent = state.weather.model ? risk.level.advice : "Hệ thống đang kết nối Open-Meteo để lấy lượng mưa dự báo 24 giờ tới tại tọa độ trạm quan trắc.";
    var sc = $("alertScore");
    if (sc) sc.textContent = state.weather.model ? fmt1(risk.R) : "—";
    var simBadge = $("simBadge");
    if (simBadge) simBadge.hidden = !state.sim.enabled;
    var printR = $("printR");
    if (printR) printR.textContent = fmt1(risk.R) + " / 10 (" + risk.level.label + ")";
  }

  function renderStats() {
    var model = state.weather.model;
    var sr = $("statRain");
    if (sr) sr.innerHTML = model ? fmt1(model.total) + "<small>mm</small>" : "—<small>mm</small>";
    var rp = $("rainProb");
    if (rp) rp.textContent = model ? ("Xác suất mưa tối đa " + model.probMax + "%") : "Đang chờ dữ liệu";
    var sm = $("statMax");
    if (sm) sm.innerHTML = model ? fmt1(model.max) + "<small>mm/h</small>" : "—<small>mm/h</small>";
    var smt = $("statMaxTime");
    if (smt) smt.textContent = model && model.maxTime ? ("Đỉnh lúc " + fmtTime(model.maxTime)) : "Cường độ đỉnh";
    var sp = $("statPast");
    if (sp) sp.innerHTML = model ? fmt1(model.pastTotal) + "<small>mm</small>" : "—<small>mm</small>";
    var sv = $("statVerified");
    var verified = verifiedRecentReports();
    if (sv) sv.textContent = fmtInt(verified.length);
    var spn = $("statPending");
    var pending = pendingReports();
    if (spn) spn.textContent = pending.length + " báo cáo đang chờ";
  }

  function renderChart() {
    var wrap = $("rainChart");
    if (!wrap) return;
    var model = state.weather.model;
    if (!model || !model.hours || !model.hours.length) {
      wrap.innerHTML = '<div class="chart-empty">Chưa có dữ liệu mưa. <button type="button" class="btn btn-xs btn-ghost" id="retryChart">Thử tải lại</button></div>';
      var retry = $("retryChart");
      if (retry) retry.addEventListener("click", function () { fetchWeather(true); });
      return;
    }
    var max = 0;
    model.hours.forEach(function (h) { if (h.p > max) max = h.p; });
    var scale = Math.max(10, max * 1.15);
    var bars = model.hours.map(function (h, i) {
      var pct = clamp((h.p / scale) * 100, h.p > 0 ? 5 : 1.5, 100);
      var cls = "bar " + (h.p >= 15 ? "i4" : h.p >= 5 ? "i3" : h.p > 0 ? "i1" : "is-empty");
      var label = fmtTime(h.t) + ": " + fmt1(h.p) + " mm/h, xác suất " + Math.round(h.prob) + "%";
      return '<div class="' + cls + '" style="height:' + pct.toFixed(2) + '%" data-i="' + i + '" tabindex="0" role="img" aria-label="' + esc(label) + '"></div>';
    }).join("");
    wrap.innerHTML = bars;
    wrap.onmousemove = function (e) { chartHover(e); };
    wrap.onmouseleave = function () { hideChartTip(); };
    wrap.onfocusin = function (e) { chartFocus(e); };
    wrap.onfocusout = function () { hideChartTip(); };
  }

  function ensureChartTip() {
    if (state.chartTooltip) return state.chartTooltip;
    var el = document.createElement("div");
    el.className = "chart-tooltip";
    el.style.display = "none";
    document.body.appendChild(el);
    state.chartTooltip = el;
    return el;
  }
  function showChartTip(bar, idx) {
    var model = state.weather.model;
    if (!model || !model.hours[idx]) return;
    var h = model.hours[idx];
    var tip = ensureChartTip();
    tip.innerHTML = "<b>" + fmtTime(h.t) + "</b><br>" + fmt1(h.p) + " mm/h · xác suất " + Math.round(h.prob) + "%";
    tip.style.display = "block";
    var rect = bar.getBoundingClientRect();
    tip.style.left = (rect.left + rect.width / 2 + window.scrollX) + "px";
    tip.style.top = (rect.top + window.scrollY - 8) + "px";
    tip.style.transform = "translate(-50%, -100%)";
  }
  function hideChartTip() { if (state.chartTooltip) state.chartTooltip.style.display = "none"; }
  function chartHover(e) {
    var bar = e.target.closest ? e.target.closest(".bar") : null;
    if (!bar) { hideChartTip(); return; }
    showChartTip(bar, Number(bar.getAttribute("data-i")));
  }
  function chartFocus(e) {
    var bar = e.target.closest ? e.target.closest(".bar") : null;
    if (!bar) return;
    showChartTip(bar, Number(bar.getAttribute("data-i")));
  }

  function gaugeSVG(R) {
    var r = 74, cx = 100, cy = 88, sw = 13;
    var start = Math.PI, end = 2 * Math.PI;
    var len = Math.PI * r;
    var pct = clamp(R / 10, 0, 1);
    var off = len * (1 - pct);
    var col = R < 4 ? "#1d7a5b" : R < 7 ? "#c07a12" : "#b4232a";
    function arc(a1, a2) {
      var x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
      var x2 = cx + r * Math.cos(a2), y2 = cy + r * Math.sin(a2);
      return "M " + x1.toFixed(2) + " " + y1.toFixed(2) + " A " + r + " " + r + " 0 0 1 " + x2.toFixed(2) + " " + y2.toFixed(2);
    }
    var s1 = Math.PI, s2 = Math.PI + Math.PI * 0.4, s3 = Math.PI + Math.PI * 0.7, s4 = 2 * Math.PI;
    return '<svg viewBox="0 0 200 108" role="img" aria-label="Đồng hồ rủi ro R bằng ' + fmt1(R) + ' trên 10">' +
      '<path d="' + arc(start, end) + '" fill="none" stroke="#e4eded" stroke-width="' + sw + '" stroke-linecap="butt"/>' +
      '<path d="' + arc(s1, s2) + '" fill="none" stroke="#1d7a5b" stroke-width="' + sw + '" stroke-linecap="butt" opacity="0.22"/>' +
      '<path d="' + arc(s2, s3) + '" fill="none" stroke="#c07a12" stroke-width="' + sw + '" stroke-linecap="butt" opacity="0.22"/>' +
      '<path d="' + arc(s3, s4) + '" fill="none" stroke="#b4232a" stroke-width="' + sw + '" stroke-linecap="butt" opacity="0.22"/>' +
      '<path d="' + arc(start, end) + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round" stroke-dasharray="' + len.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '" style="transition:stroke-dashoffset .7s ease,stroke .4s"/>' +
      '<text x="100" y="72" text-anchor="middle" font-size="34" font-weight="800" fill="' + col + '" font-family="Be Vietnam Pro,sans-serif">' + fmt1(R) + '</text>' +
      '<text x="100" y="90" text-anchor="middle" font-size="11" fill="#5f7680" font-family="Be Vietnam Pro,sans-serif">trên 10</text>' +
      '<text x="22" y="102" text-anchor="middle" font-size="9" fill="#7a8c95" font-family="Be Vietnam Pro,sans-serif">0</text>' +
      '<text x="178" y="102" text-anchor="middle" font-size="9" fill="#7a8c95" font-family="Be Vietnam Pro,sans-serif">10</text>' +
      '</svg>';
  }

  function renderRiskCard() {
    var risk = getActiveRisk();
    var rg = $("riskGauge");
    if (rg) rg.innerHTML = gaugeSVG(risk.R);
    var gl = $("gaugeLabel");
    if (gl) gl.textContent = risk.level.label + " · R = " + fmt1(risk.R);
    var gh = $("gaugeHint");
    if (gh) gh.innerHTML = state.sim.enabled ? "Đang hiển thị kết quả mô phỏng" : "R = 0,40·W<sub>mưa</sub> + 0,35·W<sub>địa hình</sub> + 0,25·W<sub>cộng đồng</sub>";

    var pill = $("riskLevelPill");
    if (pill) {
      pill.className = "pill " + risk.level.pill;
      pill.innerHTML = icon(risk.level.key === "safe" ? "check-circle" : risk.level.key === "watch" ? "warning" : "alert-circle") + risk.level.label;
    }
    function setW(id, val, w, cid, bid, barCls) {
      var el = $(id); if (el) el.textContent = fmt1(val);
      var cel = $(cid); if (cel) cel.textContent = fmt1(round1(val * w));
      var bar = $(bid); if (bar) bar.style.width = clamp(val / 10 * 100, 0, 100) + "%";
    }
    setW("wRain", risk.wRain, CONFIG.weights.rain, "cRain", "barRain");
    setW("wTerrain", risk.wTerrain, CONFIG.weights.terrain, "cTerrain", "barTerrain");
    setW("wCommunity", risk.wCommunity, CONFIG.weights.community, "cCommunity", "barCommunity");

    var rh = $("rainHint");
    if (rh) rh.textContent = state.sim.enabled ? "Mô phỏng" : (state.weather.model ? fmt1(state.weather.model.total) + " mm/24h" : "Dự báo 24h");
    var th = $("terrainHint");
    if (th) th.textContent = TERRAIN[risk.wTerrain] ? TERRAIN[risk.wTerrain].short : "Địa hình";
    var ch = $("cdHint");
    var verified = verifiedRecentReports().length;
    if (ch) ch.textContent = verified + " báo cáo đã xác thực / 24h";
  }

  /* ---------- Bản đồ ---------- */
  function initMap() {
    var container = $("map");
    if (!container) return;
    if (typeof L === "undefined") {
      container.classList.add("is-unavailable");
      container.innerHTML = '<div class="map-fallback"><b>Không tải được thư viện bản đồ</b><p>Kiểm tra kết nối Internet hoặc mở trang qua máy chủ cục bộ. Bạn vẫn có thể nhập tọa độ trong biểu mẫu bên phải.</p></div>';
      return;
    }
    var street = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    });
    var topo = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
      maxZoom: 17,
      attribution: 'Bản đồ: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</a>)'
    });
    state.map = L.map(container, {
      center: [BASE.lat, BASE.lng],
      zoom: 13,
      layers: [street],
      zoomControl: true,
      preferCanvas: true
    });
    state.layers.base = { street: street, topo: topo };
    state.layers.station = L.layerGroup().addTo(state.map);
    state.layers.survey = L.layerGroup().addTo(state.map);
    state.layers.verified = L.layerGroup().addTo(state.map);
    state.layers.pending = L.layerGroup().addTo(state.map);

    L.control.scale({ metric: true, imperial: false, position: "bottomleft" }).addTo(state.map);
    addMapCTA();
    addStationMarker();
    renderSurveyMarkers();

    state.map.on("click", function (e) {
      setSelected(e.latlng.lat, e.latlng.lng, null, "map");
    });
    state.map.on("moveend", function () {
      var c = state.map.getCenter();
      var mc = $("mapCoords"); if (mc) mc.textContent = fmtCoords(c.lat, c.lng, 4);
      var mz = $("mapZoom"); if (mz) mz.textContent = String(state.map.getZoom());
    });
    state.map.fire("moveend");
    state.mapReady = true;
    renderReportMarkers();
    updateMapCount();
  }

  function addMapCTA() {
    var Cta = L.Control.extend({
      options: { position: "topright" },
      onAdd: function () {
        var div = L.DomUtil.create("div", "map-cta leaflet-bar");
        div.innerHTML =
          '<button type="button" data-act="locate" title="Về vị trí trạm" aria-label="Về vị trí trạm">' + icon("locate") + '</button>' +
          '<button type="button" data-act="fit" title="Xem tất cả điểm" aria-label="Xem tất cả điểm">' + icon("layers") + '</button>';
        L.DomEvent.disableClickPropagation(div);
        div.addEventListener("click", function (e) {
          var btn = e.target.closest("button");
          if (!btn) return;
          var act = btn.getAttribute("data-act");
          if (act === "locate") state.map.setView([BASE.lat, BASE.lng], 14, { animate: true });
          if (act === "fit") fitAllMarkers();
        });
        return div;
      }
    });
    state.map.addControl(new Cta());
  }

  function markerIcon(kind, level, pending) {
    var cls = "mk " + (kind === "station" ? "station" : kind === "shelter" ? "shelter" : level || "watch");
    if (pending) cls += " pending";
    var svg = kind === "station" ? icon("home") : kind === "shelter" ? icon("house") : icon(level === "danger" ? "warning" : level === "safe" ? "check" : "pin");
    var size = kind === "station" ? 34 : 30;
    var anchor = kind === "station" ? [17, 17] : [15, 30];
    return L.divIcon({ className: "mk-wrap", html: '<div class="' + cls + '">' + svg + '</div>', iconSize: [size, size], iconAnchor: anchor, popupAnchor: [0, kind === "station" ? -18 : -28] });
  }

  function addStationMarker() {
    var m = L.marker([BASE.lat, BASE.lng], { icon: markerIcon("station"), zIndexOffset: 900 }).addTo(state.layers.station);
    m.bindPopup(stationPopup(), { maxWidth: 320 });
  }

  function stationPopup() {
    var model = state.weather.model;
    var risk = getActiveRisk();
    var cur = model && model.current ? model.current : {};
    var rows = "";
    if (model) {
      rows += popupRow("Mưa 24h tới", fmt1(model.total) + " mm");
      rows += popupRow("Đỉnh mưa/giờ", fmt1(model.max) + " mm/h");
      if (cur.temp != null) rows += popupRow("Nhiệt độ", fmt1(cur.temp) + " °C");
      if (cur.humidity != null) rows += popupRow("Độ ẩm", Math.round(cur.humidity) + "%");
      if (cur.wind != null) rows += popupRow("Gió", fmt1(cur.wind) + " km/h");
      rows += popupRow("Thời tiết", weatherLabel(cur.code));
    } else {
      rows += '<div class="pop-desc">Đang tải dữ liệu dự báo…</div>';
    }
    var badge = '<span class="pill ' + risk.level.pill + '">' + risk.level.label + '</span>' +
      ' <span class="pill">R ' + fmt1(risk.R) + '/10</span>';
    return '<div class="pop-head"><div class="pop-kind">' + icon("home") + 'Trạm quan trắc</div><h4>' + esc(BASE.name) + '</h4></div>' +
      '<div class="pop-body">' + rows + '<div class="pop-badges">' + badge + '</div></div>';
  }

  function popupRow(k, v) {
    return '<div class="pop-row"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span></div>';
  }

  function renderSurveyMarkers() {
    if (!state.map) return;
    state.layers.survey.clearLayers();
    SURVEY_POINTS.forEach(function (p) {
      var kind = p.kind === "shelter" ? "shelter" : "survey";
      var iconKind = p.kind === "shelter" ? "shelter" : "survey";
      var m = L.marker([p.lat, p.lng], { icon: markerIcon(iconKind, p.kind === "shelter" ? "safe" : "watch") }).addTo(state.layers.survey);
      var body = popupRow("Loại điểm", p.kind === "shelter" ? "Nơi an toàn / sơ tán dự kiến" : "Điểm khảo sát nguy cơ") +
        popupRow("Địa hình", TERRAIN[p.terrain] ? TERRAIN[p.terrain].label : "—") +
        popupRow("Tọa độ", fmtCoords(p.lat, p.lng, 4)) +
        '<div class="pop-desc">' + esc(p.desc) + '</div>' +
        '<div class="pop-badges"><span class="pill pill-info">Dữ liệu mẫu</span></div>';
      m.bindPopup('<div class="pop-head"><div class="pop-kind">' + icon(p.kind === "shelter" ? "house" : "pin") + (p.kind === "shelter" ? "Nơi an toàn" : "Điểm khảo sát") + '</div><h4>' + esc(p.name) + '</h4></div><div class="pop-body">' + body + '</div>', { maxWidth: 320 });
    });
  }

  function reportPopup(r) {
    var inc = INCIDENTS[r.type] || INCIDENTS.khac;
    var sev = SEVERITY[r.severity] || SEVERITY.medium;
    var st = STATUS[r.status] || STATUS.pending;
    var body = popupRow("Loại", inc.label) +
      popupRow("Mức độ", sev.label) +
      popupRow("Địa hình", TERRAIN[r.terrain] ? TERRAIN[r.terrain].short : "—") +
      popupRow("Thời gian", fmtDateTime(new Date(r.createdAt).getTime())) +
      popupRow("Chỉ số lúc gửi", "R " + fmt1(r.R) + "/10") +
      popupRow("Trạng thái", st.label) +
      popupRow("Tọa độ", fmtCoords(r.lat, r.lng, 4));
    var desc = r.desc ? '<div class="pop-desc clamp">' + esc(r.desc) + '</div>' : '';
    var photo = r.photo ? '<img class="pop-photo" src="' + r.photo + '" alt="Ảnh hiện trường" loading="lazy">' : '';
    var badges = '<div class="pop-badges"><span class="pill ' + (st.cls === "safe" ? "pill-safe" : st.cls === "danger" ? "pill-danger" : "pill-watch") + '">' + st.label + '</span>' +
      (r.demo ? ' <span class="pill pill-info">MẪU</span>' : '') + '</div>';
    return '<div class="pop-head"><div class="pop-kind">' + icon(inc.icon) + esc(inc.short) + '</div><h4>' + esc(r.locationName || inc.label) + '</h4></div><div class="pop-body">' + body + desc + photo + badges + '</div>';
  }

  function renderReportMarkers() {
    if (!state.map) return;
    state.layers.verified.clearLayers();
    state.layers.pending.clearLayers();
    state.reportMarkers = {};
    var bounds = [];
    state.reports.forEach(function (r) {
      if (r.status === "rejected") return;
      var isPending = r.status === "pending";
      var level = r.R >= 7 ? "danger" : r.R >= 4 ? "watch" : "safe";
      var m = L.marker([r.lat, r.lng], {
        icon: markerIcon("report", level, isPending),
        zIndexOffset: isPending ? 400 : 500
      });
      m.bindPopup(reportPopup(r), { maxWidth: 320 });
      m.on("click", function () { highlightReportCard(r.id); });
      m.addTo(isPending ? state.layers.pending : state.layers.verified);
      state.reportMarkers[r.id] = m;
      bounds.push([r.lat, r.lng]);
    });
    updateMapCount();
  }

  function updateMapCount() {
    var total = 1 + SURVEY_POINTS.length + state.reports.filter(function (r) { return r.status !== "rejected"; }).length;
    var pill = $("mapDataPill");
    if (pill) pill.innerHTML = icon("layers") + "Đang hiển thị " + total + " điểm";
  }

  function fitAllMarkers() {
    if (!state.map) return;
    var pts = [[BASE.lat, BASE.lng]];
    SURVEY_POINTS.forEach(function (p) { pts.push([p.lat, p.lng]); });
    state.reports.forEach(function (r) { if (r.status !== "rejected") pts.push([r.lat, r.lng]); });
    if (pts.length === 1) { state.map.setView(pts[0], 14); return; }
    state.map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 });
  }

  function setSelected(lat, lng, accuracy, source) {
    var hasPoint = lat != null && lng != null && isFinite(lat) && isFinite(lng);
    state.selected.lat = hasPoint ? lat : null;
    state.selected.lng = hasPoint ? lng : null;
    state.selected.accuracy = hasPoint ? (accuracy || null) : null;
    var latEl = $("latInput"), lngEl = $("lngInput");
    if (latEl) latEl.value = hasPoint ? lat.toFixed(5).replace(".", ",") : "";
    if (lngEl) lngEl.value = hasPoint ? lng.toFixed(5).replace(".", ",") : "";
    var gs = $("gpsStatus");
    if (gs) {
      if (hasPoint) {
        gs.className = "gps-status ok";
        gs.textContent = (source === "gps" ? "Đã lấy vị trí GPS" : source === "map" ? "Đã chọn vị trí trên bản đồ" : "Đã nhập tọa độ") + ": " + fmtCoords(lat, lng, 5) + (accuracy ? " (±" + Math.round(accuracy) + " m)" : "");
      } else {
        gs.className = "gps-status";
        gs.textContent = "Bấm vào bản đồ hoặc dùng GPS để chọn vị trí. Nếu bỏ trống, hệ thống dùng vị trí trạm quan trắc.";
      }
    }
    updateTempMarker();
  }

  function updateTempMarker() {
    if (!state.map) return;
    var lat = state.selected.lat, lng = state.selected.lng;
    if (lat == null || lng == null || !isFinite(lat) || !isFinite(lng)) {
      if (state.tempMarker) { state.map.removeLayer(state.tempMarker); state.tempMarker = null; }
      if (state.accuracyCircle) { state.map.removeLayer(state.accuracyCircle); state.accuracyCircle = null; }
      return;
    }
    var iconTemp = L.divIcon({ className: "mk-wrap", html: '<div class="mk" style="--c:#0e7385">' + icon("pin") + '</div>', iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28] });
    if (!state.tempMarker) {
      state.tempMarker = L.marker([lat, lng], { icon: iconTemp, zIndexOffset: 1000 }).addTo(state.map);
      state.tempMarker.bindPopup('<div class="pop-head"><div class="pop-kind">' + icon("pin") + 'Vị trí báo cáo</div><h4>Vị trí đang chọn</h4></div><div class="pop-body"><div class="pop-desc">Vị trí này sẽ được dùng khi bạn gửi báo cáo.</div></div>');
    } else {
      state.tempMarker.setLatLng([lat, lng]);
    }
    if (state.selected.accuracy && state.selected.accuracy < 2000) {
      if (!state.accuracyCircle) state.accuracyCircle = L.circle([lat, lng], { radius: state.selected.accuracy, color: "#0e7385", weight: 1, fillColor: "#0e7385", fillOpacity: 0.08 }).addTo(state.map);
      else { state.accuracyCircle.setLatLng([lat, lng]); state.accuracyCircle.setRadius(state.selected.accuracy); }
    } else if (state.accuracyCircle) {
      state.map.removeLayer(state.accuracyCircle); state.accuracyCircle = null;
    }
  }

  function flyToReport(id) {
    var r = state.reports.find(function (x) { return x.id === id; });
    if (!r) return;
    var card = $("mapCard");
    if (card) {
      var rect = card.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
    if (state.map) {
      state.map.setView([r.lat, r.lng], Math.max(state.map.getZoom(), 15), { animate: true });
      var m = state.reportMarkers[r.id];
      if (m) setTimeout(function () { m.openPopup(); }, 250);
    }
    highlightReportCard(id);
  }

  function highlightReportCard(id) {
    var el = document.querySelector('.report-item[data-id="' + CSS.escape(id) + '"]');
    if (!el) return;
    el.classList.remove("is-highlight");
    void el.offsetWidth;
    el.classList.add("is-highlight");
  }

  /* ---------- Danh sách báo cáo ---------- */
  function filteredReports() {
    var status = state.view.status;
    var type = state.view.type;
    var q = state.view.q.trim().toLowerCase();
    var list = state.reports.filter(function (r) {
      if (status !== "all" && r.status !== status) return false;
      if (type !== "all" && r.type !== type) return false;
      if (q) {
        var hay = [r.code, r.locationName, r.desc, r.reporterName, INCIDENTS[r.type] ? INCIDENTS[r.type].label : ""].join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    list.sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
    return list;
  }

  function renderReports() {
    var all = state.reports;
    var counts = { all: all.length, pending: 0, verified: 0, rejected: 0 };
    all.forEach(function (r) { if (counts[r.status] != null) counts[r.status]++; });
    function setCount(id, n) { var el = $(id); if (el) el.textContent = String(n); }
    setCount("countAll", counts.all);
    setCount("countPending", counts.pending);
    setCount("countVerified", counts.verified);
    setCount("countRejected", counts.rejected);
    setCount("reportStatsTotal", counts.all);
    setCount("reportStatsPending", counts.pending);
    setCount("reportStatsRejected", counts.rejected);
    var recent = verifiedRecentReports().length;
    setCount("reportStatsVerified", recent);
    var fp = $("formPendingPill");
    if (fp) fp.innerHTML = icon("clock") + counts.pending + " chờ duyệt";

    var list = filteredReports();
    var shown = list.slice(0, state.view.limit);
    var wrap = $("reportList");
    if (!wrap) return;
    if (!shown.length) {
      wrap.innerHTML = '<div class="report-empty"><span class="re-ico">' + icon("search") + '</span><b>Không có báo cáo phù hợp</b><p>Thử đổi bộ lọc hoặc từ khóa tìm kiếm. Nếu đây là lần đầu, hãy gửi báo cáo đầu tiên hoặc khôi phục dữ liệu mẫu trong công cụ dữ liệu.</p></div>';
    } else {
      wrap.innerHTML = shown.map(reportCardHTML).join("");
    }
    var lc = $("listCount");
    if (lc) lc.textContent = "Đang hiển thị " + shown.length + " / " + list.length + " báo cáo" +
      (counts.rejected ? " · " + counts.rejected + " đã bị từ chối (ẩn trên bản đồ)" : "");
    var more = $("loadMore");
    if (more) more.hidden = shown.length >= list.length;
    var pd = $("printDate");
    if (pd) pd.textContent = todayVN();
  }

  function reportCardHTML(r) {
    var inc = INCIDENTS[r.type] || INCIDENTS.khac;
    var sev = SEVERITY[r.severity] || SEVERITY.medium;
    var st = STATUS[r.status] || STATUS.pending;
    var stCls = st.cls === "safe" ? "pill-safe" : st.cls === "danger" ? "pill-danger" : "pill-watch";
    var level = r.R >= 7 ? "danger" : r.R >= 4 ? "watch" : "safe";
    var actions = "";
    if (state.admin && r.status === "pending") {
      actions += '<button class="btn btn-xs btn-outline" data-act="verify" data-id="' + esc(r.id) + '">' + icon("check") + 'Xác thực</button>';
      actions += '<button class="btn btn-xs btn-ghost" data-act="reject" data-id="' + esc(r.id) + '" style="color:var(--danger)">' + icon("x") + 'Từ chối</button>';
    } else if (state.admin && r.status !== "pending") {
      actions += '<button class="btn btn-xs btn-ghost" data-act="reset" data-id="' + esc(r.id) + '">' + icon("refresh") + 'Chuyển về chờ</button>';
    }
    if (r.photo) actions += '<button class="btn btn-xs btn-ghost" data-act="photo" data-id="' + esc(r.id) + '">' + icon("eye") + 'Ảnh</button>';
    if (r.demo) actions += '<button class="btn btn-xs btn-ghost" data-act="delete" data-id="' + esc(r.id) + '" style="color:var(--danger)">' + icon("trash") + 'Xóa mẫu</button>';
    actions += '<button class="btn btn-xs btn-ghost" data-act="locate" data-id="' + esc(r.id) + '">' + icon("pin") + 'Xem bản đồ</button>';
    var photoEl = r.photo ? '<img class="ri-photo" src="' + r.photo + '" alt="Ảnh hiện trường" data-act="photo" data-id="' + esc(r.id) + '">' : "";
    var reason = r.status === "rejected" ? '<div class="pop-desc" style="color:var(--danger)">Báo cáo đã bị từ chối trong quá trình kiểm duyệt, không tính vào chỉ số.</div>' : "";
    return '<article class="report-item" data-id="' + esc(r.id) + '">' +
      '<div class="ri-top"><div class="ri-kind">' + icon(inc.icon) + '<span>' + esc(inc.label) + '</span></div>' +
      '<div class="ri-badges"><span class="pill ' + stCls + '">' + st.label + '</span>' +
      (r.demo ? '<span class="pill pill-info">MẪU</span>' : '') + '</div></div>' +
      '<div class="ri-body">' + photoEl +
      '<h4 class="ri-title">' + esc(r.locationName || inc.label) + '</h4>' +
      '<p class="ri-desc' + (r.desc ? "" : " empty") + '">' + (r.desc ? esc(r.desc) : "Không có mô tả chi tiết.") + '</p>' + reason + '</div>' +
      '<div class="ri-meta"><span title="Mức độ">' + icon(inc.icon) + esc(sev.label) + '</span>' +
      '<span title="Địa hình">' + icon("mountain") + esc(TERRAIN[r.terrain] ? TERRAIN[r.terrain].short : "—") + '</span>' +
      '<span title="Thời gian">' + icon("clock") + relTime(new Date(r.createdAt).getTime()) + '</span>' +
      '<span title="Mã báo cáo">' + esc(r.code) + '</span></div>' +
      '<div class="ri-foot"><div class="ri-actions">' + actions + '</div><div style="display:flex;align-items:center;gap:6px">' +
      '<span class="pill pill-' + level + '">R ' + fmt1(r.R) + '</span>' +
      '<span class="ri-id">' + fmtCoords(r.lat, r.lng, 3) + '</span></div></div></article>';
  }

  function handleReportAction(e) {
    var target = e.target.closest ? e.target.closest("[data-act]") : null;
    if (!target) return;
    var act = target.getAttribute("data-act");
    var id = target.getAttribute("data-id");
    var r = state.reports.find(function (x) { return x.id === id; });
    if (!r) return;
    if (act === "locate") { flyToReport(id); return; }
    if (act === "photo") { openPhoto(r.photo); return; }
    if (!state.admin) { showToast("error", "Chưa mở khóa quản trị", "Bấm nút Quản trị và nhập mật khẩu minh họa."); return; }
    if (act === "verify") {
      r.status = "verified";
      r.verifiedAt = new Date().toISOString();
      saveReports(); refreshAll();
      showToast("success", "Đã xác thực báo cáo", "Chỉ số cộng đồng và bản đồ đã được cập nhật.");
    } else if (act === "reject") {
      r.status = "rejected";
      r.verifiedAt = null;
      saveReports(); refreshAll();
      showToast("warn", "Đã từ chối báo cáo", "Báo cáo không còn hiển thị trên bản đồ và không tính vào chỉ số.");
    } else if (act === "reset") {
      r.status = "pending";
      r.verifiedAt = null;
      saveReports(); refreshAll();
    } else if (act === "delete") {
      confirmAction("Xóa báo cáo mẫu?", "Báo cáo này sẽ bị xóa khỏi thiết bị. Hành động không thể hoàn tác.", function () {
        state.reports = state.reports.filter(function (x) { return x.id !== id; });
        if (state.reportMarkers[id] && state.map) state.map.removeLayer(state.reportMarkers[id]);
        saveReports(); refreshAll();
        showToast("success", "Đã xóa báo cáo", "Báo cáo mẫu đã được gỡ khỏi danh sách và bản đồ.");
      });
    }
  }

  /* ---------- Biểu mẫu ---------- */
  function setFieldError(el, msg) {
    if (!el) return;
    if (msg) { el.setAttribute("aria-invalid", "true"); }
    else { el.removeAttribute("aria-invalid"); }
  }
  function formMessage(msg, type) {
    var el = $("formMsg");
    if (!el) return;
    el.textContent = msg || "";
    el.className = "form-msg" + (type ? " " + type : "");
  }

  function validateForm() {
    var lat = parseNumber($("latInput") && $("latInput").value);
    var lng = parseNumber($("lngInput") && $("lngInput").value);
    var hasCoord = $("latInput") && $("lngInput") && $("latInput").value.trim() && $("lngInput").value.trim();
    setFieldError($("latInput"), hasCoord && (!isFinite(lat) || lat < -90 || lat > 90) ? "Vĩ độ không hợp lệ" : "");
    setFieldError($("lngInput"), hasCoord && (!isFinite(lng) || lng < -180 || lng > 180) ? "Kinh độ không hợp lệ" : "");
    var type = document.querySelector('input[name="incident"]:checked');
    var consent = $("consentCheck") && $("consentCheck").checked;
    var desc = $("descInput") ? $("descInput").value.trim() : "";
    if (hasCoord && (!isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180)) {
      formMessage("Vui lòng nhập tọa độ hợp lệ hoặc bấm vào bản đồ.", "err"); return null;
    }
    if (!type) { formMessage("Vui lòng chọn loại sự cố.", "err"); return null; }
    if (desc.length < 10) { formMessage("Vui lòng mô tả hiện trường ít nhất 10 ký tự.", "err"); setFieldError($("descInput"), "Mô tả quá ngắn"); return null; }
    if (!consent) {
      setFieldError($("consentCheck"), "Cần xác nhận trước khi gửi");
      formMessage("Vui lòng xác nhận thông tin trước khi gửi.", "err"); return null;
    }
    setFieldError($("consentCheck"), "");
    var fLat = hasCoord ? lat : BASE.lat;
    var fLng = hasCoord ? lng : BASE.lng;
    return {
      lat: fLat, lng: fLng,
      locationName: ($("locationName").value || "").trim().slice(0, 80),
      type: type.value,
      severity: (document.querySelector('input[name="severity"]:checked') || {}).value || "medium",
      terrain: Number($("terrainSelect").value) || 4,
      desc: desc.slice(0, 500),
      reporterName: ($("reporterName").value || "").trim().slice(0, 60),
      reporterPhone: ($("reporterPhone").value || "").trim().slice(0, 20)
    };
  }

  function submitForm(e) {
    e.preventDefault();
    formMessage("");
    var data = validateForm();
    if (!data) return;
    var created = Date.now();
    var risk = getActiveRisk();
    var report = {
      id: uid(),
      code: codeFrom(created),
      createdAt: new Date(created).toISOString(),
      lat: data.lat, lng: data.lng,
      locationName: data.locationName,
      type: data.type,
      terrain: data.terrain,
      severity: data.severity,
      desc: data.desc,
      photo: state.photo,
      reporterName: data.reporterName,
      reporterPhone: data.reporterPhone,
      R: risk.R,
      wRain: risk.wRain,
      wTerrain: risk.wTerrain,
      wCommunity: risk.wCommunity,
      status: "pending",
      demo: false,
      source: "web",
      verifiedAt: null
    };
    state.reports.push(report);
    if (!saveReports()) { state.reports.pop(); formMessage("Không lưu được báo cáo. Vui lòng kiểm tra bộ nhớ trình duyệt.", "err"); return; }
    var success = $("formSuccess");
    if (success) success.classList.add("is-on");
    var st = $("successTitle"), sx = $("successText");
    if (st) st.textContent = "Đã gửi báo cáo!";
    if (sx) sx.textContent = "Mã " + report.code + " · đang chờ quản trị viên xác thực. Báo cáo chưa được tính vào chỉ số.";
    $("formSuccess").dataset.id = report.id;
    $("reportForm").reset();
    state.photo = null;
    var preview = $("photoPreview");
    if (preview) { preview.classList.remove("is-on"); preview.removeAttribute("src"); }
    var rp = $("removePhoto"); if (rp) rp.hidden = true;
    setSelected(null, null, null, "clear");
    var dc = $("descCount"); if (dc) dc.textContent = "0";
    formMessage("");
    refreshAll();
    showToast("success", "Báo cáo đã được gửi", "Đang chờ xác thực · " + report.code);
    var card = document.querySelector('.report-item[data-id="' + CSS.escape(report.id) + '"]');
    if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function getGPS() {
    var gs = $("gpsStatus");
    if (!navigator.geolocation) {
      if (gs) { gs.className = "gps-status err"; gs.textContent = "Trình duyệt không hỗ trợ định vị GPS. Hãy bấm vào bản đồ để chọn vị trí."; }
      showToast("error", "Không hỗ trợ GPS", "Hãy bấm vào bản đồ hoặc nhập tay tọa độ.");
      return;
    }
    if (gs) { gs.className = "gps-status"; gs.textContent = "Đang yêu cầu quyền định vị…"; }
    navigator.geolocation.getCurrentPosition(function (pos) {
      setSelected(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, "gps");
      if (state.map) state.map.flyTo([pos.coords.latitude, pos.coords.longitude], 16, { duration: 0.8 });
      showToast("success", "Đã lấy vị trí GPS", fmtCoords(pos.coords.latitude, pos.coords.longitude, 5));
    }, function (err) {
      var msg = err.code === 1 ? "Bạn chưa cấp quyền định vị. Hãy bấm vào bản đồ để chọn vị trí."
        : err.code === 2 ? "Không xác định được vị trí. Hãy thử lại hoặc bấm vào bản đồ."
        : "Yêu cầu định vị hết thời gian. Hãy thử lại.";
      if (gs) { gs.className = "gps-status err"; gs.textContent = msg; }
      showToast("warn", "Không lấy được GPS", msg);
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }

  function handlePhoto(file) {
    if (!file) return;
    if (!file.type || file.type.indexOf("image/") !== 0) { showToast("error", "Tệp không hợp lệ", "Vui lòng chọn tệp hình ảnh."); return; }
    if (file.size > 8 * 1024 * 1024) { showToast("error", "Ảnh quá lớn", "Vui lòng chọn ảnh nhỏ hơn 8 MB."); return; }
    var reader = new FileReader();
    reader.onload = function (ev) {
      var img = new Image();
      img.onload = function () {
        var maxSide = 960;
        var scale = Math.min(1, maxSide / Math.max(img.width || 960, img.height || 960));
        var w = Math.max(1, Math.round((img.width || 960) * scale));
        var h = Math.max(1, Math.round((img.height || 960) * scale));
        var canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        var ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        var data = canvas.toDataURL("image/jpeg", 0.68);
        if (data.length > CONFIG.maxPhotoChars) data = canvas.toDataURL("image/jpeg", 0.45);
        state.photo = data;
        var pv = $("photoPreview");
        if (pv) { pv.src = data; pv.classList.add("is-on"); }
        var rm = $("removePhoto"); if (rm) rm.hidden = false;
        showToast("success", "Đã thêm ảnh", "Ảnh sẽ được nén trước khi lưu.");
      };
      img.onerror = function () { showToast("error", "Không đọc được ảnh", "Hãy thử ảnh khác."); };
      img.src = ev.target.result;
    };
    reader.onerror = function () { showToast("error", "Không đọc được tệp", "Hãy thử lại."); };
    reader.readAsDataURL(file);
  }

  /* ---------- Quản trị, dialog, toast ---------- */
  function openDialog(dlg) { if (dlg && dlg.showModal) { try { dlg.showModal(); } catch (e) { dlg.setAttribute("open", ""); } } }
  function closeDialog(dlg) { if (dlg && dlg.close) { try { dlg.close(); } catch (e) { dlg.removeAttribute("open"); } } }
  function showToast(type, title, text) {
    var stack = $("toastStack");
    if (!stack) return;
    var iconName = type === "success" ? "check-circle" : type === "error" ? "alert-circle" : type === "warn" ? "warning" : "info";
    var el = document.createElement("div");
    el.className = "toast " + (type || "info");
    el.innerHTML = '<div class="t-ico">' + icon(iconName) + '</div><div class="t-body"><b>' + esc(title) + '</b>' + (text ? '<span>' + esc(text) + '</span>' : "") + '</div><button class="t-close" aria-label="Đóng thông báo">' + icon("x") + '</button>';
    stack.appendChild(el);
    var close = function () { if (el.parentNode) { el.style.opacity = "0"; el.style.transform = "translateY(6px)"; setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 180); } };
    el.querySelector(".t-close").addEventListener("click", close);
    setTimeout(close, 5200);
  }

  function setAdmin(on) {
    state.admin = !!on;
    safeSet(STORAGE.admin, on ? "1" : "0");
    var bar = $("adminBar"); if (bar) bar.hidden = !on;
    var btn = $("adminBtn");
    if (btn) btn.innerHTML = icon(on ? "unlock" : "lock") + (on ? "Khóa quản trị" : "Quản trị");
    renderReports();
  }

  function confirmAction(title, text, onOk) {
    var dlg = $("confirmDialog");
    var t = $("confirmTitle"), x = $("confirmText"), ok = $("confirmOk");
    if (t) t.textContent = title;
    if (x) x.textContent = text;
    if (ok) {
      ok.onclick = function () { closeDialog(dlg); onOk(); };
    }
    openDialog(dlg);
  }

  function openPhoto(src) {
    if (!src) return;
    var img = $("photoDialogImg");
    if (img) img.src = src;
    openDialog($("photoDialog"));
  }

  /* ---------- Xuất / nhập dữ liệu ---------- */
  function downloadFile(name, content, mime) {
    var blob = new Blob(["\ufeff" + content], { type: mime || "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function exportJSON() {
    var payload = {
      format: "anhson-safemap", version: 2, exportedAt: new Date().toISOString(),
      base: BASE, weights: CONFIG.weights, weather: state.weather.model,
      risk: { R: state.R, level: state.level, wRain: state.wRain, wTerrain: state.wTerrain, wCommunity: state.wCommunity },
      reports: state.reports
    };
    downloadFile("anhson-safemap-" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    showToast("success", "Đã xuất JSON", state.reports.length + " báo cáo đã được tải xuống.");
  }

  function exportCSV() {
    var header = ["Ma", "Thoi gian", "Loai", "Muc do", "Dia diem", "Mo ta", "Vido", "Kinhdo", "Dia hinh", "Trang thai", "R", "Nguon", "Nguoi gui"];
    var rows = state.reports.map(function (r) {
      return [
        r.code, fmtDateTime(new Date(r.createdAt).getTime()),
        INCIDENTS[r.type] ? INCIDENTS[r.type].label : r.type,
        SEVERITY[r.severity] ? SEVERITY[r.severity].label : r.severity,
        r.locationName, r.desc, r.lat, r.lng,
        TERRAIN[r.terrain] ? TERRAIN[r.terrain].label : r.terrain,
        STATUS[r.status] ? STATUS[r.status].label : r.status,
        fmt1(r.R), r.demo ? "mau" : "web", r.reporterName
      ];
    });
    var csv = [header].concat(rows).map(function (row) {
      return row.map(function (cell) {
        var s = String(cell == null ? "" : cell);
        return '"' + s.replace(/"/g, '""') + '"';
      }).join(",");
    }).join("\r\n");
    downloadFile("anhson-baocao-" + new Date().toISOString().slice(0, 10) + ".csv", csv, "text/csv;charset=utf-8");
    showToast("success", "Đã xuất CSV", state.reports.length + " báo cáo sẵn sàng mở trong Excel.");
  }

  function importJSON(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function (ev) {
      try {
        var obj = JSON.parse(String(ev.target.result).replace(/^\ufeff/, ""));
        var arr = Array.isArray(obj) ? obj : obj.reports;
        if (!Array.isArray(arr)) throw new Error("Không tìm thấy danh sách báo cáo");
        var cleaned = arr.map(sanitizeReport).filter(Boolean);
        if (!cleaned.length) throw new Error("Không có báo cáo hợp lệ");
        confirmAction("Nhập " + cleaned.length + " báo cáo?", "Dữ liệu hiện tại sẽ được thay thế. Hãy xuất JSON sao lưu nếu cần giữ lại.", function () {
          state.reports = cleaned;
          var prefs = readPrefs(); prefs.seeded = true; writePrefs(prefs);
          saveReports(); refreshAll();
          showToast("success", "Đã nhập dữ liệu", cleaned.length + " báo cáo đã được nạp.");
        });
      } catch (err) {
        showToast("error", "Nhập dữ liệu thất bại", err && err.message ? err.message : "Tệp JSON không hợp lệ.");
      }
    };
    reader.onerror = function () { showToast("error", "Không đọc được tệp", "Hãy thử lại với tệp JSON khác."); };
    reader.readAsText(file);
  }

  /* ---------- Mô phỏng ---------- */
  var PRESETS = {
    light: { rain: 25, intensity: 3 },
    medium: { rain: 120, intensity: 25 },
    heavy: { rain: 210, intensity: 42 },
    extreme: { rain: 300, intensity: 60 }
  };

  function applySimUI() {
    var s = state.sim;
    var er = $("simRain"), ei = $("simIntensity"), et = $("simTerrain"), en = $("simEnable");
    if (er) er.value = String(s.rain);
    if (ei) ei.value = String(s.intensity);
    if (et) et.value = String(s.terrain);
    if (en) en.checked = s.enabled;
    var ro = $("simRainOut"); if (ro) ro.textContent = s.rain + " mm";
    var io = $("simIntensityOut"); if (io) io.textContent = s.intensity + " mm/h";
    var st = $("simState");
    if (st) st.textContent = s.enabled ? "Đang dùng kịch bản mô phỏng" : "Đang dùng dự báo";
    $$(".sim-presets button").forEach(function (b) {
      var p = PRESETS[b.getAttribute("data-preset")];
      b.classList.toggle("is-active", !!p && p.rain === s.rain && p.intensity === s.intensity);
    });
    var prefs = readPrefs();
    prefs.simEnabled = s.enabled; prefs.simRain = s.rain; prefs.simIntensity = s.intensity; prefs.simTerrain = s.terrain;
    writePrefs(prefs);
  }

  function refreshAll() {
    renderAlert();
    renderStats();
    renderChart();
    renderRiskCard();
    renderSource();
    renderReports();
    renderReportMarkers();
    updateMapCount();
    var stationPopupEl = document.querySelector(".leaflet-popup-content");
    if (stationPopupEl && state.map && state.mapReady) {
      /* Giữ popup nhưng không tự cập nhật nội dung để tránh làm người dùng giật mình */
    }
  }

  /* ---------- Khởi tạo ---------- */
  function bindEvents() {
    var navToggle = $("navToggle"), mobileNav = $("mobileNav");
    if (navToggle && mobileNav) {
      navToggle.addEventListener("click", function () {
        var open = mobileNav.hidden;
        mobileNav.hidden = !open;
        navToggle.setAttribute("aria-expanded", open ? "true" : "false");
        navToggle.setAttribute("aria-label", open ? "Đóng menu điều hướng" : "Mở menu điều hướng");
      });
      $$("a", mobileNav).forEach(function (a) { a.addEventListener("click", function () { mobileNav.hidden = true; navToggle.setAttribute("aria-expanded", "false"); }); });
    }

    $$(".nav-link").forEach(function (a) {
      a.addEventListener("click", function () {
        $$(".nav-link").forEach(function (x) { x.classList.remove("is-active"); });
        a.classList.add("is-active");
      });
    });

    $("refreshWeather").addEventListener("click", function () { fetchWeather(true); });
    $("refreshMapBtn").addEventListener("click", function () { if (state.map) state.map.setView([BASE.lat, BASE.lng], 13, { animate: true }); });
    $("fullscreenBtn").addEventListener("click", function () {
      var card = $("mapCard");
      if (!document.fullscreenElement) { if (card.requestFullscreen) card.requestFullscreen().catch(function () {}); }
      else if (document.exitFullscreen) document.exitFullscreen();
    });
    document.addEventListener("fullscreenchange", function () {
      if (state.map) setTimeout(function () { state.map.invalidateSize(); }, 120);
    });

    $$("[data-base]").forEach(function (b) {
      b.addEventListener("click", function () {
        var base = b.getAttribute("data-base");
        state.base = base;
        $$("[data-base]").forEach(function (x) { x.classList.toggle("is-active", x === b); });
        if (state.map && state.layers.base) {
          state.map.removeLayer(state.layers.base.street);
          state.map.removeLayer(state.layers.base.topo);
          state.layers.base[base].addTo(state.map);
          state.layers.base[base].bringToBack();
        }
      });
    });

    [["layerStation", "station"], ["layerSurvey", "survey"], ["layerVerified", "verified"], ["layerPending", "pending"]].forEach(function (pair) {
      var el = $(pair[0]);
      if (!el) return;
      el.addEventListener("change", function () {
        if (!state.map || !state.layers[pair[1]]) return;
        if (el.checked) state.map.addLayer(state.layers[pair[1]]);
        else state.map.removeLayer(state.layers[pair[1]]);
      });
    });

    $("gpsBtn").addEventListener("click", getGPS);
    $("clearPoint").addEventListener("click", function () { setSelected(null, null, null, "clear"); });
    [["latInput", "lngInput"], ["lngInput", "latInput"]].forEach(function (pair) {
      var el = $(pair[0]);
      if (!el) return;
      el.addEventListener("change", function () {
        var a = parseNumber($(pair[0]).value), b = parseNumber($(pair[1]).value);
        if (isFinite(a) && a >= -90 && a <= 90 && isFinite(b) && b >= -180 && b <= 180) setSelected(a, b, null, "input");
        else updateTempMarker();
      });
    });
    var desc = $("descInput");
    if (desc) desc.addEventListener("input", function () { var c = $("descCount"); if (c) c.textContent = String(desc.value.length); });
    var consent = $("consentCheck");
    if (consent) consent.addEventListener("change", function () { if (consent.checked) setFieldError(consent, ""); });
    $("photoInput").addEventListener("change", function (e) { handlePhoto(e.target.files[0]); e.target.value = ""; });
    $("removePhoto").addEventListener("click", function () {
      state.photo = null;
      var pv = $("photoPreview"); if (pv) { pv.classList.remove("is-on"); pv.removeAttribute("src"); }
      this.hidden = true;
    });
    $("reportForm").addEventListener("submit", submitForm);
    $("successMapBtn").addEventListener("click", function () {
      var id = $("formSuccess").dataset.id;
      if (id) flyToReport(id);
      document.getElementById("ban-do").scrollIntoView({ behavior: "smooth" });
    });
    $("successNewBtn").addEventListener("click", function () {
      $("formSuccess").classList.remove("is-on");
      $("locationName").focus();
    });

    $$(".tab").forEach(function (tab) {
      tab.addEventListener("click", function () {
        state.view.status = tab.getAttribute("data-status");
        state.view.limit = CONFIG.pageSize;
        $$(".tab").forEach(function (t) {
          var on = t === tab;
          t.classList.toggle("is-active", on);
          t.setAttribute("aria-selected", on ? "true" : "false");
        });
        renderReports();
      });
    });
    $("typeFilter").addEventListener("change", function () { state.view.type = this.value; state.view.limit = CONFIG.pageSize; renderReports(); });
    $("reportSearch").addEventListener("input", debounce(function () { state.view.q = $("reportSearch").value; state.view.limit = CONFIG.pageSize; renderReports(); }, 180));
    $("loadMore").addEventListener("click", function () { state.view.limit += CONFIG.pageSize; renderReports(); });
    $("reportList").addEventListener("click", handleReportAction);

    $("adminBtn").addEventListener("click", function () {
      if (state.admin) { setAdmin(false); showToast("info", "Đã khóa quản trị", "Bạn cần mật khẩu để mở lại."); }
      else { $("adminPass").value = ""; $("adminMsg").textContent = ""; openDialog($("adminDialog")); }
    });
    $("adminForm").addEventListener("submit", function (e) {
      e.preventDefault();
      if ($("adminPass").value === CONFIG.adminPassword) {
        setAdmin(true); closeDialog($("adminDialog"));
        showToast("success", "Đã mở khóa quản trị", "Bạn có thể xác thực hoặc từ chối báo cáo.");
      } else {
        $("adminMsg").textContent = "Mật khẩu không đúng. Đây là mật khẩu minh họa của bản demo.";
        $("adminMsg").className = "form-msg err";
      }
    });
    $("adminLogout").addEventListener("click", function () { setAdmin(false); showToast("info", "Đã khóa quản trị", ""); });
    $("verifyAllBtn").addEventListener("click", function () {
      var pend = pendingReports();
      if (!pend.length) { showToast("info", "Không có báo cáo chờ", ""); return; }
      confirmAction("Xác thực " + pend.length + " báo cáo?", "Tất cả báo cáo đang chờ sẽ được đưa vào chỉ số cộng đồng. Hãy kiểm tra kỹ nội dung trước khi xác nhận.", function () {
        pend.forEach(function (r) { r.status = "verified"; r.verifiedAt = new Date().toISOString(); });
        saveReports(); refreshAll();
        showToast("success", "Đã xác thực " + pend.length + " báo cáo", "Chỉ số R đã được cập nhật.");
      });
    });

    $$("dialog [data-close]").forEach(function (b) { b.addEventListener("click", function () { closeDialog(b.closest("dialog")); }); });
    $$("dialog").forEach(function (d) {
      d.addEventListener("click", function (e) { if (e.target === d) closeDialog(d); });
    });
    $("confirmCancel").addEventListener("click", function () { closeDialog($("confirmDialog")); });

    $("exportJson").addEventListener("click", exportJSON);
    $("exportCsv").addEventListener("click", exportCSV);
    $("importInput").addEventListener("change", function (e) { importJSON(e.target.files[0]); e.target.value = ""; });
    $("seedDemo").addEventListener("click", function () {
      confirmAction("Khôi phục dữ liệu mẫu?", "Dữ liệu mẫu sẽ được thêm vào danh sách hiện tại để bạn thử nghiệm giao diện.", function () {
        var demos = makeDemoReports();
        state.reports = state.reports.filter(function (r) { return !r.demo; }).concat(demos);
        var prefs = readPrefs(); prefs.seeded = true; writePrefs(prefs);
        refreshDemoTimes(); saveReports(); refreshAll();
        showToast("success", "Đã khôi phục dữ liệu mẫu", demos.length + " báo cáo minh họa đã được thêm.");
      });
    });
    $("clearDemo").addEventListener("click", function () {
      confirmAction("Xóa dữ liệu mẫu?", "Chỉ các báo cáo được đánh dấu MẪU sẽ bị xóa. Báo cáo bạn tự gửi vẫn giữ lại.", function () {
        var n = state.reports.filter(function (r) { return r.demo; }).length;
        state.reports = state.reports.filter(function (r) { return !r.demo; });
        saveReports(); refreshAll();
        showToast("success", "Đã xóa dữ liệu mẫu", n + " báo cáo minh họa đã được gỡ bỏ.");
      });
    });
    $("clearAll").addEventListener("click", function () {
      confirmAction("Xóa toàn bộ báo cáo?", "Tất cả báo cáo trên thiết bị này sẽ bị xóa vĩnh viễn. Hãy xuất JSON trước nếu cần sao lưu.", function () {
        state.reports = [];
        var prefs = readPrefs(); prefs.seeded = true; writePrefs(prefs);
        saveReports(); refreshAll();
        showToast("warn", "Đã xóa toàn bộ dữ liệu", "Trang đã trở về trạng thái trống.");
      });
    });
    $("printBtn").addEventListener("click", function () { window.print(); });
    $("printBtn2").addEventListener("click", function () { window.print(); });

    var se = $("simEnable"), sr = $("simRain"), si = $("simIntensity"), st = $("simTerrain");
    if (se) se.addEventListener("change", function () { state.sim.enabled = se.checked; applySimUI(); refreshAll(); });
    if (sr) sr.addEventListener("input", function () { state.sim.rain = Number(sr.value); applySimUI(); refreshAll(); });
    if (si) si.addEventListener("input", function () { state.sim.intensity = Number(si.value); applySimUI(); refreshAll(); });
    if (st) st.addEventListener("change", function () { state.sim.terrain = Number(st.value); applySimUI(); refreshAll(); });
    $$(".sim-presets button").forEach(function (b) {
      b.addEventListener("click", function () {
        var p = PRESETS[b.getAttribute("data-preset")];
        if (!p) return;
        state.sim.rain = p.rain; state.sim.intensity = p.intensity;
        if (!state.sim.enabled) { state.sim.enabled = true; showToast("info", "Đã bật mô phỏng", "Đây không phải dự báo thực tế."); }
        applySimUI(); refreshAll();
      });
    });
    $("simReset").addEventListener("click", function () { state.sim.enabled = false; applySimUI(); refreshAll(); });

    window.addEventListener("online", function () { renderSource(); fetchWeather(false); });
    window.addEventListener("offline", function () { renderSource(); showToast("warn", "Mất kết nối mạng", "Bản đồ và dự báo mới sẽ không tải được; báo cáo vẫn dùng được."); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") { $$("dialog[open]").forEach(closeDialog); hideChartTip(); } });
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    var prefs = readPrefs();
    state.sim = {
      enabled: !!prefs.simEnabled,
      rain: isFinite(Number(prefs.simRain)) ? Number(prefs.simRain) : 120,
      intensity: isFinite(Number(prefs.simIntensity)) ? Number(prefs.simIntensity) : 25,
      terrain: TERRAIN[Number(prefs.simTerrain)] ? Number(prefs.simTerrain) : 7
    };
    state.admin = safeGet(STORAGE.admin) === "1";
    applySimUI();
    setAdmin(state.admin);
    renderClock();
    setInterval(renderClock, 1000);
    bindEvents();
    loadReports();
    initMap();
    refreshAll();
    fetchWeather(false);
    var y = $("footYear"); if (y) y.textContent = String(new Date().getFullYear());
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
