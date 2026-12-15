/**
 * ============================================================================
 * src/main.ts — Anh Sơn SafeMap v4.5 (Vite + Firebase Auth + Cloud Firestore)
 * ============================================================================
 * Replaces IndexedDB completely with Cloud Firestore real-time listeners,
 * Firebase Authentication (Email/Password), and Firebase App Check.
 * Zero localStorage / IndexedDB usage.
 * ============================================================================
 */

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
// Phông chữ đóng gói sẵn (không phụ thuộc Google Fonts, dùng được khi mất mạng) — chỉ tập Việt + Latin.
import '@fontsource/be-vietnam-pro/vietnamese-400.css';
import '@fontsource/be-vietnam-pro/latin-400.css';
import '@fontsource/be-vietnam-pro/vietnamese-500.css';
import '@fontsource/be-vietnam-pro/latin-500.css';
import '@fontsource/be-vietnam-pro/vietnamese-600.css';
import '@fontsource/be-vietnam-pro/latin-600.css';
import '@fontsource/be-vietnam-pro/vietnamese-700.css';
import '@fontsource/be-vietnam-pro/latin-700.css';
import '@fontsource/be-vietnam-pro/vietnamese-800.css';
import '@fontsource/be-vietnam-pro/latin-800.css';
import './styles.css';
import type { User } from 'firebase/auth';
import { isNativeApp, pushWidgetState, onLaunchRoute, nativeNotify, nativeNotifyPermission } from './lib/native';
import { getFirebaseStatus, isFirebaseConfigured, isBootstrapAdminEmail } from './lib/firebase';
import {
  signUpWithEmail,
  signInWithEmail,
  signOutUser,
  subscribeAuthState,
  sendResetEmail,
} from './lib/auth';
import {
  subscribeForumPosts, createForumPost, loadForumMedia, deleteForumPost, hasLiked, setLike, subscribeComments, addComment, deleteComment,
  subscribeHotNews, publishHotNews, deleteHotNews, subscribeHydroBulletins, publishHydroBulletin, deleteHydroBulletin,
  FORUM_TOPICS, MEDIA_LIMITS, type ForumPost, type ForumMedia, type ForumTopic, type ForumComment, type HotNews, type HydroBulletin,
} from './lib/community';
import {
  AREAS, findArea, fold, fetchAreaRain, summarizeRain, dailyTotals, rainLevel, fetchRiver, riverSummary, analyzeFloodRoads, estimateRise, highwayLabel,
  fetchElevations,
  type Area, type AreaRain, type RiverData, type FloodResult,
} from './lib/hydro';
import {
  computeRiskV2, rainFeatures, scenarioRain, communityBonus, siteFromElevations, RISK_MODEL, legacyRisk,
  type RiskResult, type Site, type RainFeatures, type CommunityReport,
} from './lib/risk';
import {
  subscribeUserProfile,
  ensureUserProfile,
  mayBecomeAdmin,
  subscribeMemberSafetyProfile,
  saveEvacuationChecklist,
  saveReportContact,
  getReportContact,
  deleteReportContact,
  saveMemberSafetyProfile,
  subscribeReports,
  saveReportToFirestore,
  updateReportStatusInFirestore,
  deleteReportFromFirestore,
  subscribeLiveAnnouncements,
  publishLiveAnnouncement,
  updateLiveAnnouncement,
  deleteLiveAnnouncement,
  writeAuditLog,
  subscribeAuditLogs,
  type UserProfile,
  type MemberSafetyProfile,
  type HazardReport,
  type LiveAnnouncement,
  type AuditLogEntry,
} from './lib/firestore';
import {
  preciseLocate, GPS_TARGET_M, loadGoogleMaps, hasGoogleMapsKey, onGoogleMapsAuthFailure, geocode, planRoutes, googleDirectionsUrl, isValidLatLng,
  type PreciseFix, type PlaceResult, type Hazard, type RouteOption,
} from './lib/geo';
import { runAssistantTurn, assistantStatus, AssistantError, AI_PROVIDER, type ChatMessage, type ToolHandler } from './lib/assistant';

declare global {
  interface Window {
    L?: any;
  }
}
declare const __BUILD_DATE__: string;

// Leaflet is bundled from npm (no CDN dependency); expose it for the map helpers.
window.L = L;

/* ================= 1. CONSTANTS & CONFIGURATION ================= */
const BASE = { lat: 18.9325, lng: 105.0764, name: 'Trạm Anh Sơn' };

const CONFIG = {
  appName: 'Anh Sơn SafeMap',
  version: '4.8.0',
  weights: { rain: 0.4, terrain: 0.35, community: 0.25 },
  thresholds: { safe: 4, danger: 7 },
  communityWindowMs: 24 * 60 * 60 * 1000,
  weatherTtlMs: 30 * 60 * 1000,
  weatherUrl:
    'https://api.open-meteo.com/v1/forecast?latitude=18.9325&longitude=105.0764' +
    '&hourly=precipitation,precipitation_probability' +
    '&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m' +
    '&forecast_days=2&past_days=3&timezone=Asia%2FBangkok',
  // Keep compressed JPEG compact (< ~120 KB) so photoDataUrl fits cleanly in Firestore docs
  photoMax: 800,
  photoQuality: 0.65,
  pageSize: 20,
  duplicateRadiusM: 200,
};

/** Evacuation kit checklist shown on the Guide page. */
const KIT_ITEMS: Array<{ key: string; label: string }> = [
  { key: 'giay-to', label: 'Giấy tờ tùy thân, sổ đỏ… bọc túi chống nước' },
  { key: 'nuoc', label: 'Nước uống đóng chai (ít nhất 2 lít/người)' },
  { key: 'luong-thuc', label: 'Lương khô, mì gói, đồ ăn liền cho 2–3 ngày' },
  { key: 'den-pin', label: 'Đèn pin, nến, bật lửa và pin dự phòng' },
  { key: 'sac', label: 'Sạc dự phòng đã sạc đầy cho điện thoại' },
  { key: 'thuoc', label: 'Thuốc thiết yếu, băng gạc, thuốc riêng của người già' },
  { key: 'ao-mua', label: 'Áo mưa, ủng, quần áo khô gói kín' },
  { key: 'radio', label: 'Radio cầm tay hoặc loa nghe bản tin địa phương' },
  { key: 'so-dien-thoai', label: 'Danh bạ số khẩn cấp ghi ra giấy' },
  { key: 'phao', label: 'Phao cứu sinh / can nhựa rỗng cho vùng ven sông' },
];


/** `code` is the letter drawn on map pins (unique per type, explained in the map legend). */
const TYPES: Record<string, { label: string; short: string; icon: string; code: string }> = {
  ngap: { label: 'Ngập lụt, nước dâng', short: 'Ngập lụt', icon: 'i-wave', code: 'N' },
  satlo: { label: 'Sạt lở sườn dốc', short: 'Sạt lở', icon: 'i-mountain', code: 'S' },
  bosong: { label: 'Sạt lở bờ sông', short: 'Sạt bờ sông', icon: 'i-wave', code: 'B' },
  dalan: { label: 'Đá lăn, đất trượt', short: 'Đá lăn', icon: 'i-mountain', code: 'Đ' },
  nuocchay: { label: 'Dòng chảy xiết', short: 'Nước xiết', icon: 'i-drop', code: 'X' },
  khac: { label: 'Loại khác', short: 'Khác', icon: 'i-info', code: 'K' },
};

const TERRAIN: Record<number, { label: string; hint: string; w: number }> = {
  2: { label: 'Bằng phẳng', hint: 'dốc < 5°', w: 2 },
  4: { label: 'Dốc nhẹ', hint: '5°–15°', w: 4 },
  7: { label: 'Dốc trung bình', hint: '15°–25°', w: 7 },
  9: { label: 'Dốc đứng', hint: '> 25°', w: 9 },
};

const SEVERITY: Record<string, string> = {
  low: 'Nhẹ',
  medium: 'Trung bình',
  high: 'Nghiêm trọng',
};

const STATUS: Record<string, string> = {
  pending: 'Chờ xác thực',
  verified: 'Đã xác thực',
  rejected: 'Từ chối',
};

const LIVE_LEVELS: Record<'safe' | 'watch' | 'danger', { label: string; badge: string }> = {
  safe: { label: 'Ổn định / An toàn', badge: 'pill-safe' },
  watch: { label: 'Cảnh báo / Theo dõi', badge: 'pill-watch' },
  danger: { label: 'Nguy hiểm / Khẩn cấp', badge: 'pill-danger' },
};

const WEATHER_CODES: Record<number, string> = {
  0: 'Trời quang', 1: 'Ít mây', 2: 'Có mây', 3: 'Nhiều mây',
  45: 'Sương mù', 48: 'Sương mù đóng băng',
  51: 'Mưa phùn nhẹ', 53: 'Mưa phùn', 55: 'Mưa phùn nặng',
  56: 'Mưa phùn lạnh', 57: 'Mưa phùn lạnh nặng',
  61: 'Mưa nhẹ', 63: 'Mưa vừa', 65: 'Mưa to',
  66: 'Mưa lạnh', 67: 'Mưa lạnh nặng',
  71: 'Mưa tuyết nhẹ', 73: 'Mưa tuyết', 75: 'Mưa tuyết dày',
  80: 'Mưa rào nhẹ', 81: 'Mưa rào', 82: 'Mưa rào rất to',
  95: 'Dông', 96: 'Dông kèm mưa đá', 99: 'Dông mạnh kèm mưa đá',
};

const SURVEY_POINTS = [
  { id: 'sv-1', name: 'Trường THPT Anh Sơn I', lat: 18.929, lng: 105.071, kind: 'shelter', note: 'Điểm tập kết cao ráo, có sân và nhà kiên cố.' },
  { id: 'sv-2', name: 'Trạm y tế khu vực', lat: 18.9446, lng: 105.0848, kind: 'shelter', note: 'Hỗ trợ y tế, sơ tán người yếu thế.' },
  { id: 'sv-3', name: 'Nhà văn hóa xóm 3', lat: 18.9208, lng: 105.0649, kind: 'shelter', note: 'Nơi tránh trú cộng đồng, gần đường lớn.' },
  { id: 'sv-4', name: 'Điểm sạt lở đèo Khe', lat: 18.9552, lng: 105.0956, kind: 'risk', note: 'Sườn dốc đứng, đã từng có đất trượt khi mưa lớn.' },
  { id: 'sv-5', name: 'Cầu tràn Khe Cạn', lat: 18.9151, lng: 105.0802, kind: 'risk', note: 'Nước dâng nhanh, không qua lại khi mưa to.' },
  { id: 'sv-6', name: 'Bờ sông Lam — bến cũ', lat: 18.9078, lng: 105.0604, kind: 'risk', note: 'Sạt lở bờ sông, mép đất yếu.' },
];

const DEMO_REPORTS = [
  { type: 'ngap', severity: 'high', terrain: 2, lat: 18.9251, lng: 105.0738, locationName: 'Cầu tràn xóm 5', desc: 'Nước ngập khoảng 0,6 m tại cầu tràn, dòng chảy mạnh, không nên qua lại bằng xe máy.', hoursAgo: 3, status: 'verified' },
  { type: 'satlo', severity: 'high', terrain: 9, lat: 18.9548, lng: 105.0948, locationName: 'Sườn đồi đèo Khe', desc: 'Vết nứt dài khoảng 8 m trên sườn đồi, có đất đá rơi xuống mặt đường sau trận mưa đêm.', hoursAgo: 5, status: 'verified' },
  { type: 'bosong', severity: 'medium', terrain: 7, lat: 18.9086, lng: 105.0612, locationName: 'Bờ sông Lam — bến cũ', desc: 'Mép bờ sông bị khoét sâu khoảng 2 m, cây bụi đổ nghiêng ra phía sông.', hoursAgo: 8, status: 'verified' },
  { type: 'nuocchay', severity: 'medium', terrain: 4, lat: 18.9174, lng: 105.0817, locationName: 'Ngầm Khe Cạn', desc: 'Nước chảy xiết qua ngầm, mực nước khoảng 0,3 m, đã đặt dây cảnh báo tạm.', hoursAgo: 11, status: 'verified' },
  { type: 'dalan', severity: 'medium', terrain: 9, lat: 18.9471, lng: 105.0872, locationName: 'Đường lên xóm 7', desc: 'Đá lăn từ taluy dương xuống lòng đường, một số tảng lớn chắn lối đi bộ.', hoursAgo: 14, status: 'verified' },
  { type: 'ngap', severity: 'medium', terrain: 2, lat: 18.9332, lng: 105.0781, locationName: 'Ngõ chợ trung tâm', desc: 'Nước đọng khoảng 0,25 m ở đoạn trũng trước chợ, đi lại khó khăn cho người già.', hoursAgo: 2, status: 'pending' },
  { type: 'satlo', severity: 'low', terrain: 7, lat: 18.9412, lng: 105.0695, locationName: 'Taluy đường liên xã', desc: 'Đất mặt bong tróc, rãnh thoát nước bị tắc, cần theo dõi thêm khi mưa kéo dài.', hoursAgo: 6, status: 'pending' },
  { type: 'khac', severity: 'low', terrain: 4, lat: 18.9301, lng: 105.0663, locationName: 'Cống thoát nước thôn 2', desc: 'Cống bị rác chắn một phần, nước rút chậm sau mưa. Đề nghị dọn thông thoáng.', hoursAgo: 5, status: 'pending' },
  { type: 'ngap', severity: 'low', terrain: 2, lat: 18.9368, lng: 105.0812, locationName: 'Sân vận động xã', desc: 'Một góc sân bị đọng nước nhưng không ảnh hưởng nhà dân.', hoursAgo: 26, status: 'rejected' },
] as const;

/* ================= 2. UTILITIES ================= */
function $<T extends Element = HTMLElement>(sel: string, root?: ParentNode): T | null {
  return (root || document).querySelector(sel) as T | null;
}
function $$<T extends Element = HTMLElement>(sel: string, root?: ParentNode): T[] {
  return Array.prototype.slice.call((root || document).querySelectorAll(sel));
}
function clamp(v: number, min: number, max: number) { return Math.min(max, Math.max(min, v)); }
function round1(v: number) { return Math.round(v * 10) / 10; }
function pad2(n: number) { return (n < 10 ? '0' : '') + n; }

function esc(v: unknown): string {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)
  );
}

function num(v: unknown, digits?: number): string {
  if (v == null || isNaN(Number(v))) return '—';
  return Number(v).toLocaleString('vi-VN', {
    minimumFractionDigits: digits || 0,
    maximumFractionDigits: digits == null ? 1 : digits,
  });
}

function parseCoord(raw: unknown): number {
  if (raw == null) return NaN;
  const s = String(raw).trim().replace(/\s/g, '').replace(',', '.');
  const v = parseFloat(s);
  return isFinite(v) ? v : NaN;
}

function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

function fmtTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function fmtDay(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

function timeAgo(iso?: string | null): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return '—';
  let diff = Date.now() - t;
  if (diff < 0) diff = 0;
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'vừa xong';
  if (m < 60) return m + ' phút trước';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' giờ trước';
  const d = Math.floor(h / 24);
  if (d < 30) return d + ' ngày trước';
  return fmtDay(iso);
}

function fmtBytes(b: number): string {
  if (!b || b < 1) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
  return (b / Math.pow(1024, i)).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' ' + units[i];
}

/**
 * Chờ một thao tác ghi Firestore; nếu mất mạng/mạng quá chậm thì không bắt người dùng chờ:
 * Firestore vẫn giữ thao tác trong hàng đợi và tự gửi khi có mạng. Trả về true nếu đang xếp hàng.
 */
async function awaitOrQueue(p: Promise<unknown>, label: string): Promise<boolean> {
  p.catch(() => { /* xử lý bên dưới */ });
  const queued = await Promise.race([
    p.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), navigator.onLine === false ? 400 : 9000)),
  ]);
  if (queued) {
    toast(label + ' đã lưu tạm, sẽ tự gửi khi có mạng (giữ trang mở).', 'warn', 7000);
    p.then(() => toast(label + ' đã được gửi lên máy chủ.', 'ok'))
      .catch((err) => toast(label + ' không gửi được: ' + esc((err as Error).message), 'err', 9000));
  }
  return queued;
}

function debounce<T extends (...args: any[]) => void>(fn: T, ms: number): T {
  let t: ReturnType<typeof setTimeout> | undefined;
  return ((...args: any[]) => { if (t) clearTimeout(t); t = setTimeout(() => fn(...args), ms); }) as T;
}

function uid(prefix = 'id'): string {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function makeCode(date?: Date): string {
  const d = date || new Date();
  const ymd = String(d.getFullYear()).slice(2) + pad2(d.getMonth() + 1) + pad2(d.getDate());
  const hm = pad2(d.getHours()) + pad2(d.getMinutes());
  const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
  return 'AS-' + ymd + '-' + hm + '-' + rand;
}

/** Great-circle distance in metres. */
function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function fmtDistance(m: number): string {
  if (!isFinite(m)) return '—';
  return m < 1000 ? Math.round(m / 10) * 10 + ' m' : num(m / 1000, 1) + ' km';
}

function icon(name: string, cls?: string): string {
  return '<svg aria-hidden="true"' + (cls ? ' class="' + cls + '"' : '') + '><use href="#' + name + '"></use></svg>';
}

/* ---------- Mức rủi ro (ngưỡng dùng chung, mô hình 2 ở src/lib/risk.ts) ---------- */
function scoreRainTotal(p24: number) { return clamp(Number(p24 || 0) / 15, 0, 10); }
function scoreRainIntensity(mmh: number) {
  const v = Number(mmh || 0);
  if (v >= 50) return 10;
  if (v >= 30) return 8;
  if (v >= 15) return 6;
  if (v >= 5) return 4;
  if (v > 0) return 2;
  return 0;
}
function scoreCommunity(n: number) { return Math.min(10, 2 + 1.5 * Math.max(0, n)); }

function classify(R: number) {
  if (R < CONFIG.thresholds.safe) return { key: 'safe', label: 'AN TOÀN', title: 'Rủi ro ở mức an toàn' };
  if (R < CONFIG.thresholds.danger) return { key: 'watch', label: 'CẢNH BÁO', title: 'Cần theo dõi và chuẩn bị' };
  return { key: 'danger', label: 'NGUY HIỂM', title: 'Nguy cơ cao — chủ động phòng tránh' };
}

function levelAdvice(level: string): string {
  if (level === 'danger') {
    return 'Chủ động sơ tán người và tài sản đến nơi cao ráo; tuyệt đối không qua sông, suối, ngầm tràn hoặc chân dốc. Theo dõi chỉ đạo của chính quyền địa phương và gọi 113/114/115 khi khẩn cấp.';
  }
  if (level === 'watch') {
    return 'Hạn chế đi qua vùng trũng, bờ sông và chân dốc; chuẩn bị túi sơ tán, đèn pin, pin dự phòng. Kiểm tra điểm cao ráo gần nhà và theo dõi bản tin mưa lũ.';
  }
  return 'Tiếp tục theo dõi diễn biến mưa, giữ khoảng cách với sông suối và khe núi. Kiểm tra nhà cửa, chuẩn bị phương án liên lạc cho người già và trẻ nhỏ.';
}

/* ---------- Toast & Confirm Dialog ---------- */
function toast(message: string, kind: 'ok' | 'warn' | 'err' = 'ok', timeout = 4000) {
  const stack = $('#toastStack');
  if (!stack) return;
  // Tự ẩn sau 3–4 giây (lỗi 5 giây, thông báo có số điện thoại/liên kết lâu hơn); chạm để đóng ngay.
  const hasLink = /<a\s/i.test(message);
  timeout = hasLink ? Math.min(timeout, 9000) : Math.min(timeout, kind === 'err' ? 5000 : 4000);
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  el.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('a')) return;
    el.classList.add('out');
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
  });
  const ico = kind === 'err' ? 'i-alert-circle' : kind === 'warn' ? 'i-warning' : 'i-check-circle';
  el.innerHTML = '<span class="t-ico">' + icon(ico) + '</span><div class="toast-body">' + message + '</div>';
  stack.appendChild(el);
  while (stack.children.length > 4 && stack.firstElementChild) stack.removeChild(stack.firstElementChild);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
  }, timeout);
}

let confirmResolve: ((val: boolean) => void) | null = null;
function confirmDialog(opt: { title?: string; text?: string; okLabel?: string; cancelLabel?: string; safe?: boolean } = {}): Promise<boolean> {
  const dlg = $<HTMLDialogElement>('#confirmDialog');
  if (!dlg) return Promise.resolve(window.confirm((opt.title || 'Xác nhận') + '\n\n' + (opt.text || '')));
  const titleEl = $('#confirmTitle');
  const textEl = $('#confirmText');
  const ok = $('#confirmOk');
  if (titleEl) titleEl.textContent = opt.title || 'Xác nhận';
  if (textEl) textEl.textContent = opt.text || 'Bạn có chắc chắn muốn thực hiện thao tác này?';
  if (ok) {
    ok.textContent = opt.okLabel || 'Xác nhận';
    ok.className = 'btn ' + (opt.safe ? 'btn-primary' : 'btn-danger') + ' btn-sm';
  }
  const cancel = $('#confirmCancel');
  if (cancel) cancel.textContent = opt.cancelLabel || 'Hủy';
  if (confirmResolve) { confirmResolve(false); confirmResolve = null; }
  return new Promise((resolve) => {
    confirmResolve = resolve;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else resolve(window.confirm(opt.text || 'Xác nhận?'));
  });
}

function settleConfirm(value: boolean) {
  const dlg = $<HTMLDialogElement>('#confirmDialog');
  if (dlg && dlg.open) dlg.close();
  if (confirmResolve) {
    const r = confirmResolve;
    confirmResolve = null;
    r(value);
  }
}

function openPhotoDialog(src: string, meta?: string) {
  const dlg = $<HTMLDialogElement>('#photoDialog');
  if (!dlg) { window.open(src, '_blank'); return; }
  const img = $<HTMLImageElement>('#photoDialogImg');
  const metaEl = $('#photoDialogMeta');
  if (img) img.src = src;
  if (metaEl) metaEl.textContent = meta || 'Ảnh do người gửi báo cáo cung cấp.';
  if (typeof dlg.showModal === 'function') dlg.showModal();
}

/* ================= 3. APPLICATION STATE ================= */
const state = {
  tab: 'overview',
  authReady: false,
  user: null as User | null,
  userProfile: null as UserProfile | null,
  memberProfile: null as MemberSafetyProfile | null,
  memberProfileLoading: false,
  authTab: 'login' as 'login' | 'signup',
  reports: [] as HazardReport[],
  reportsLoading: true,
  liveFeed: [] as LiveAnnouncement[],
  liveFeedLoading: true,
  liveFeedSyncedAt: null as string | null,
  liveFeedError: '',
  editingLiveId: null as string | null,
  firestoreStatus: 'connecting' as 'connecting' | 'live' | 'error' | 'unconfigured',
  weather: null as any,
  weatherSource: 'none',
  weatherLoading: false,
  areaTerrain: 7,
  /** Khu vực đang xem chỉ số R (một trong AREAS). */
  riskArea: 'trung-tam',
  /** Mưa theo giờ của khu vực đang xem (Open-Meteo, 7 ngày qua + 7 ngày tới). */
  riskAreaRain: null as AreaRain | null,
  /** Độ dốc / độ trũng từng khu vực, tính từ mô hình số độ cao (lưu đệm trên máy). */
  sites: {} as Record<string, { slopeDeg: number; reliefM: number }>,
  /** R của từng khu vực (bảng "Rủi ro theo khu vực"). */
  areaRisks: {} as Record<string, RiskResult>,
  sim: { on: false, rain: 120, intensity: 25, terrain: 7 },
  draft: null as { lat: number; lng: number; from: string } | null,
  photoDataUrl: null as string | null,
  photoMeta: null as { width: number; height: number; bytes: number } | null,
  filters: { status: 'all', type: 'all', q: '' },
  listLimit: CONFIG.pageSize,
  rejectTarget: null as HazardReport | null,
  mapView: 'field',
  windyOverlay: 'rain',
  windyProduct: 'ecmwf',
  audit: [] as AuditLogEntry[],
  feedFilter: 'all' as 'all' | 'safe' | 'watch' | 'danger',
  notify: false,
  feedPrimed: false,
  seenLiveIds: new Set<string>(),
  lastRiskKey: '',
  kit: [] as string[],
  shelterOrigin: null as { lat: number; lng: number; label: string } | null,
  /** Last time any network request (Firestore snapshot from server, weather…) succeeded. */
  lastNetOk: 0,
  hubTab: 'hot' as HubTab,
  hotNews: [] as HotNews[],
  hydro: [] as HydroBulletin[],
  forum: [] as ForumPost[],
  forumLoading: true,
  forumError: '',
  forumLimit: 15,
  forumSort: 'new' as 'new' | 'hot',
  forumTopic: 'all' as 'all' | ForumTopic,
};
type HubTab = 'hot' | 'live' | 'rain' | 'flood' | 'hydro';
const HUB_TABS: HubTab[] = ['hot', 'live', 'rain', 'flood', 'hydro'];

let unsubMemberProfile: (() => void) | null = null;
let unsubUserProfile: (() => void) | null = null;
let unsubAudit: (() => void) | null = null;
let ensureProfileTimer: ReturnType<typeof setTimeout> | null = null;
let kitSaveTimer: ReturnType<typeof setTimeout> | null = null;

/** Custom claim `admin` trong token đăng nhập (đặt bằng functions/set-admin.cjs). */
let adminClaim = false;

function isUserAdmin(): boolean {
  return !!(state.user && (adminClaim || (state.userProfile && state.userProfile.role === 'admin')));
}

function currentTerrainW(): number {
  return (TERRAIN[state.areaTerrain] || TERRAIN[7]).w;
}

function verifiedWithinWindow(): HazardReport[] {
  const cutoff = Date.now() - CONFIG.communityWindowMs;
  return state.reports.filter((r) => {
    if (r.status !== 'verified') return false;
    const t = new Date(r.verifiedAt || r.createdAt).getTime();
    return isFinite(t) && t >= cutoff;
  });
}

/** Loại báo cáo → hiện tượng trong mô hình R (ngập / sạt lở). */
const HAZARD_OF: Record<string, 'flood' | 'slide' | 'other'> = { ngap: 'flood', nuocchay: 'flood', satlo: 'slide', dalan: 'slide', bosong: 'slide', khac: 'other' };
const HAZARD_LABEL = { flood: 'ngập lụt', slide: 'sạt lở' } as const;

function riskAreaObj(): Area {
  return AREAS.find((a) => a.id === state.riskArea) || AREAS[0];
}

/** Báo cáo đã xác thực, có tọa độ thật (không dùng điểm mặc định), dạng đầu vào cho mô hình. */
function communityReportsForModel(): CommunityReport[] {
  const now = Date.now();
  return state.reports
    .filter((r) => r.status === 'verified' && !r.usedDefaultPoint && isValidLatLng(r.lat, r.lng))
    .map((r) => ({ lat: r.lat, lng: r.lng, hazard: HAZARD_OF[r.type] || 'other', ageH: (now - new Date(r.verifiedAt || r.createdAt).getTime()) / 3600e3 }));
}

/** Thông báo xả lũ Bản Vẽ (quản trị viên nhập) còn hiệu lực 48 giờ. */
function releaseStatus(): 'none' | 'watch' | 'danger' {
  const cutoff = Date.now() - 48 * 3600e3;
  const recent = state.hydro.filter((h) => h.source === 'banve' && new Date(h.createdAt).getTime() > cutoff);
  if (recent.some((h) => h.level === 'danger')) return 'danger';
  if (recent.some((h) => h.level === 'watch')) return 'watch';
  return 'none';
}

function riverRatio(): number | null {
  try { return v45.river ? riverSummary(v45.river).ratio : null; } catch { return null; }
}

/** Mưa của khu vực đang xem; nếu chưa tải được thì dùng chuỗi mưa tại trạm trung tâm. */
function currentRainFeatures(): RainFeatures | null {
  const ar = state.riskAreaRain;
  if (ar && ar.mm.length) return rainFeatures(ar.mm, ar.nowIdx);
  const w = state.weather && state.weather.data;
  if (w && Array.isArray(w.hourlyMm) && w.hourlyMm.length) return rainFeatures(w.hourlyMm, w.nowIdx);
  return null;
}

/**
 * Chỉ số rủi ro R — mô hình 2 (src/lib/risk.ts): R = max(R_ngập, R_sạt).
 * Trả về thêm các trường cũ (wRain, wTerrain, wCommunity…) để báo cáo cũ và widget vẫn đọc được.
 */
function computeRisk(opts: { rain?: RainFeatures; terrainClass?: number; at?: [number, number]; useDem?: boolean } = {}) {
  const area = riskAreaObj();
  const rain = opts.rain || currentRainFeatures() || scenarioRain(0, 0, 0);
  const at = opts.at || [area.lat, area.lng] as [number, number];
  const dem = opts.useDem === false || opts.at ? null : state.sites[area.id] || null;
  const site: Site = { ...(dem || {}), terrainClass: opts.terrainClass ?? state.areaTerrain, riverside: opts.at ? true : area.riverside };
  const reports = communityReportsForModel();
  const fb = communityBonus(at, reports, 'flood');
  const sb = communityBonus(at, reports, 'slide');
  const res = computeRiskV2({ rain, site, river: { ratio: riverRatio(), release: releaseStatus() }, floodBonus: fb.bonus, slideBonus: sb.bonus });
  const dom = res[res.dominant];
  return {
    R: res.R,
    model: RISK_MODEL.version,
    dominant: res.dominant,
    flood: res.flood,
    slide: res.slide,
    rainF: rain,
    site,
    siteFromDem: !!dem,
    area,
    floodCount: fb.count,
    slideCount: sb.count,
    communityCount: Math.max(fb.count, sb.count),
    rain24: rain.next24,
    past24: rain.past24,
    maxIntensity: rain.maxI,
    // Trường cũ (v1) giữ để tương thích: thành phần của hiện tượng chiếm ưu thế.
    wRain: round1(Math.max(res.flood.T, res.slide.T)),
    wTerrain: dom.S,
    wCommunity: dom.bonus,
    level: classify(res.R),
  };
}

function activeRisk() {
  if (state.sim.on) {
    return computeRisk({
      rain: scenarioRain(state.sim.rain, 24, state.sim.intensity),
      terrainClass: Number(state.sim.terrain) || state.areaTerrain,
      useDem: false,
    });
  }
  return computeRisk();
}

function countByStatus(status: string): number {
  return state.reports.filter((r) => r.status === status).length;
}

function pendingReports(): HazardReport[] {
  return state.reports
    .filter((r) => r.status === 'pending')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

async function logAudit(action: string, detail: string, entityId = '') {
  if (!state.user) return;
  try {
    await writeAuditLog({
      ts: new Date().toISOString(),
      action,
      detail,
      entityId,
      actor: isUserAdmin() ? 'admin' : (state.user.displayName || state.user.email || 'member'),
      actorUid: state.user.uid,
    });
  } catch {
    /* non-blocking */
  }
}

/* ================= 4. STATUS, AUTH UI & PROTECTED DASHBOARD ================= */
function renderDbStatus() {
  const chip = $('#dbChip');
  const text = $('#dbChipText');
  const fb = getFirebaseStatus();

  if (chip && text) {
    chip.classList.toggle('is-memory', state.firestoreStatus === 'error' || !fb.configured || !isOnline());
    if (!fb.configured) {
      text.textContent = 'Chưa cấu hình Firebase';
    } else if (!isOnline()) {
      text.textContent = 'Chờ có mạng';
    } else if (state.firestoreStatus === 'connecting') {
      text.textContent = 'Đang kết nối…';
    } else if (state.firestoreStatus === 'error') {
      text.textContent = 'Lỗi đồng bộ';
    } else {
      text.textContent = 'Đã đồng bộ';
    }
    chip.title = fb.hasRecaptchaKey
      ? 'Cloud Firestore Realtime + Firebase App Check (reCAPTCHA v3)'
      : 'Cloud Firestore Realtime · App Check đang ở chế độ placeholder';
  }

  const mode = $('#reportStorageMode');
  if (mode) mode.textContent = 'Cloud Firestore';
  const note = $('#reportStorageNote');
  if (note) {
    note.textContent =
      'Báo cáo và ảnh nén được đồng bộ trực tiếp lên Cloud Firestore theo thời gian thực (onSnapshot), bảo vệ bởi Firebase Auth & Security Rules.';
  }
  const gate = $('#gateDbInfo');
  if (gate) {
    gate.innerHTML =
      icon('i-database') +
      '<span>Dự án: <b>' + esc(fb.projectId) + '</b> · Cloud Firestore · App Check: <b>' + esc(appCheckText()) + '</b></span>';
  }
  const tech = $('#techAppCheck');
  if (tech) tech.textContent = appCheckText(true);
  renderTechStatus();
}

/** One wording for App Check everywhere, matching the real build configuration. */
function appCheckText(long = false): string {
  const fb = getFirebaseStatus();
  if (fb.appCheck === 'enabled') return long ? 'đang bật — mọi yêu cầu tới Firestore phải kèm mã xác minh reCAPTCHA v3 của đúng trang web này.' : 'Đang bật (reCAPTCHA v3)';
  return long
    ? 'chưa bật ở bản dựng này (chưa cấu hình Site Key). Dữ liệu vẫn được bảo vệ bởi Security Rules; bật App Check theo hướng dẫn ở mục T5 để chặn thêm ứng dụng giả mạo.'
    : 'Chưa bật (chưa có Site Key)';
}

function renderTechStatus() {
  const host = $('#techStatus');
  if (!host) return;
  const fb = getFirebaseStatus();
  const row = (k: string, v: string, ok: boolean) => '<div class="db-row"><span>' + esc(k) + '</span><b class="' + (ok ? 'ok' : 'warn') + '">' + esc(v) + '</b></div>';
  host.innerHTML =
    row('Firebase', fb.configured ? 'Đã cấu hình (' + fb.projectId + ')' : 'Chưa cấu hình', fb.configured) +
    row('Đồng bộ Firestore', state.firestoreStatus === 'live' ? 'Đang trực tuyến' : state.firestoreStatus === 'connecting' ? 'Đang kết nối' : state.firestoreStatus === 'error' ? 'Lỗi' : 'Chưa cấu hình', state.firestoreStatus === 'live') +
    row('App Check', appCheckText(), fb.appCheck === 'enabled') +
    row('Dự báo mưa', state.weatherSource === 'open-meteo' ? 'Open-Meteo (thật)' : state.weatherSource === 'cache' ? 'Open-Meteo (bản lưu)' : state.weatherSource === 'fallback' ? 'Dữ liệu minh họa (chưa tải được)' : 'Đang tải', state.weatherSource === 'open-meteo') +
    row('Trợ lý AI', ai.status ? (ai.status.configured ? 'Sẵn sàng' : 'Máy chủ chưa có khóa') : 'Chưa kết nối máy chủ', !!(ai.status && ai.status.configured)) +
    row('Phiên bản', CONFIG.version, true);
}

/* ---------- Điện thoại: thanh tiêu đề + thanh điều hướng dưới (5 mục) + trang "Thêm" ---------- */
const MNAV_OF: Record<string, string> = { overview: 'home', map: 'map', report: 'report', assistant: 'assistant' };
function syncMobileNav(tab: string) {
  document.documentElement.setAttribute('data-route', tab);
  const t = $('#mTitle');
  if (t) t.textContent = tab === 'overview' ? 'Anh Sơn SafeMap' : (ROUTE_TITLES[tab] || 'Anh Sơn SafeMap');
  const group = MNAV_OF[tab] || 'more';
  $$('.mnav-item').forEach((a) => {
    const on = a.getAttribute('data-mnav') === group;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (tab === 'more') renderMorePage();
}

function renderMorePage() {
  const user = state.user;
  const name = user ? (user.displayName || state.userProfile?.displayName || user.email || 'Thành viên') : '';
  const set = (id: string, v: string) => { const el = $('#' + id); if (el) el.textContent = v; };
  set('moreName', user ? name : 'Đăng nhập / Đăng ký');
  set('moreSub', user ? (isUserAdmin() ? 'Quản trị viên · ' : '') + (user.email || '') : 'Để gửi báo cáo, đăng bài và lưu hồ sơ an toàn');
  const av = $('#moreAvatar');
  if (av) av.innerHTML = user ? esc((name.trim().charAt(0) || 'U').toUpperCase()) : icon('i-lock');
  const adm = $('#moreAdmin');
  if (adm) adm.hidden = !isUserAdmin();
  const n = countByStatus('pending');
  set('moreReportsSub', n ? n + ' báo cáo chờ xác thực' : 'Báo cáo của cộng đồng');
  set('moreVersion', 'Anh Sơn SafeMap ' + CONFIG.version + ' · Công cụ hỗ trợ, không thay thế cảnh báo chính thức');
  const sw = $('#moreLargeText');
  if (sw) sw.setAttribute('aria-checked', String(document.documentElement.classList.contains('large-text')));
}

function renderHeaderAuth() {
  if (state.tab === 'more') renderMorePage();
  // Admin tab must be hidden for guests too (previously it stayed visible after logout).
  const adminTab = $('#tab-admin');
  if (adminTab) adminTab.hidden = !isUserAdmin();
  const footAdmin = $('#footAdminLink');
  if (footAdmin) footAdmin.hidden = !isUserAdmin();
  const host = $('#headerAuth');
  if (!host) return;
  if (!state.authReady) {
    host.innerHTML = '<span class="status-chip">Đang kiểm tra tài khoản…</span>';
    return;
  }
  if (!state.user) {
    host.innerHTML =
      '<a class="btn btn-sm btn-header-ghost' + (state.tab === 'account' ? ' is-current' : '') + '" href="#/account">' +
      icon('i-lock') + '<span>Đăng nhập</span></a>';
    return;
  }
  const name = state.user.displayName || state.userProfile?.displayName || state.user.email || 'Thành viên';
  const initial = name.trim().charAt(0).toUpperCase() || 'U';
  host.innerHTML =
    '<a class="user-pill' + (state.tab === 'account' ? ' is-current' : '') + '" href="#/account" title="Mở hồ sơ thành viên được bảo vệ">' +
    '<span class="user-avatar">' + esc(initial) + '</span>' +
    '<span class="user-name">' + esc(name) + '</span></a>' +
    '<button type="button" class="btn btn-sm btn-header-ghost" id="headerLogoutBtn" title="Đăng xuất">' +
    icon('i-unlock') + '<span>Đăng xuất</span></button>';

  const logoutBtn = $('#headerLogoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', handleSignOut);
  }
}

async function handleSignOut() {
  try {
    await signOutUser();
    toast('Đã đăng xuất khỏi tài khoản Firebase.', 'ok');
  } catch (err) {
    toast('Không đăng xuất được: ' + esc((err as Error).message), 'err');
  }
}

function setAuthTab(mode: 'login' | 'signup') {
  state.authTab = mode;
  $$('.auth-tab').forEach((b) => {
    const active = b.getAttribute('data-authtab') === mode;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  const loginForm = $('#loginForm');
  const signupForm = $('#signupForm');
  if (loginForm) loginForm.hidden = mode !== 'login';
  if (signupForm) signupForm.hidden = mode !== 'signup';
  const msg = $('#authFormMsg');
  if (msg) { msg.textContent = ''; msg.className = 'inline-alert'; msg.hidden = true; }
}

function showInlineAlert(sel: string, text: string, tone: 'ok' | 'err' | 'warn' | '' = 'err') {
  const el = $(sel);
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.className = 'inline-alert' + (tone ? ' ' + tone : '');
  el.textContent = text;
}

function renderReportAuthGate() {
  const gate = $('#reportAuthBanner');
  const btn = $<HTMLButtonElement>('#submitBtn');
  if (gate) gate.hidden = !!state.user;
  // Guests see the sign-in card instead of a form they cannot submit.
  $('#reportForm')?.classList.toggle('is-locked', state.authReady && !state.user && isFirebaseConfigured);
  if (btn) {
    btn.disabled = !state.user;
    btn.title = state.user ? 'Gửi báo cáo' : 'Đăng nhập để gửi báo cáo';
  }
}

function renderAccountView() {
  const guestView = $('#accountGuestView');
  const memberView = $('#accountMemberView');
  if (!guestView || !memberView) return;

  if (!state.user) {
    guestView.hidden = false;
    memberView.hidden = true;
    setAuthTab(state.authTab);
    return;
  }

  guestView.hidden = true;
  memberView.hidden = false;

  const u = state.user;
  const p = state.memberProfile;
  const up = state.userProfile;
  const name = p?.displayName || up?.displayName || u.displayName || 'Thành viên SafeMap';

  const set = (sel: string, val: string) => { const el = $(sel); if (el) el.textContent = val; };
  set('#dashAvatar', name.trim().charAt(0).toUpperCase() || 'M');
  set('#dashName', name);
  set('#dashEmail', u.email || '—');
  set('#dashRolePill', isUserAdmin() ? 'Quản trị viên (Admin)' : 'Thành viên đã xác thực');
  set('#dashUpdatedAt', p?.updatedAt ? 'Lưu lúc ' + fmtDateTime(p.updatedAt) : 'Chưa lưu hồ sơ an toàn');

  const profileLoader = $('#memberProfileSkeleton');
  const profileForm = $('#memberProfileForm');
  if (profileLoader) profileLoader.hidden = !state.memberProfileLoading;
  if (profileForm) profileForm.hidden = state.memberProfileLoading;

  if (!state.memberProfileLoading) {
    const setVal = (sel: string, val: string) => {
      const el = $<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(sel);
      if (el && document.activeElement !== el) el.value = val;
    };
    setVal('#mpDisplayName', name);
    setVal('#mpZone', p?.communeZone || up?.homeArea || 'Thị trấn Anh Sơn, Nghệ An');
    setVal('#mpPlan', p?.preparednessLevel || 'co-ban');
    setVal('#mpTerrain', String(p?.terrainType || state.areaTerrain || 7));
    setVal('#mpGoal', p?.alertGoal || up?.safetyGoal || 'Theo dõi ngập lụt & điểm sạt lở gần nhà');
    setVal('#mpWindow', p?.preferredCheckWindow || '24/7 khi có cảnh báo mưa lớn');
    setVal('#mpHousehold', String(p?.householdCount || 4));
    setVal('#mpNotes', p?.notes || '');
  }

  renderMyContributions();
}

function renderMyContributions() {
  const host = $('#myContributionsList');
  if (!host || !state.user) return;
  const myReports = state.reports.filter((r) => r.authorUid === state.user?.uid);
  const myLive = state.liveFeed.filter((x) => x.authorUid === state.user?.uid);

  if (!myReports.length && !myLive.length) {
    host.innerHTML =
      '<div class="empty-box">' + icon('i-info') +
      '<b>Chưa có đóng góp nào</b>' +
      '<span>Hãy thử gửi một báo cáo hiện trường hoặc phát tin trên trang Bảng tin để thấy dữ liệu thuộc quyền sở hữu của bạn.</span></div>';
    return;
  }

  const rows: string[] = [];
  myLive.slice(0, 4).forEach((item) => {
    rows.push(
      '<div class="live-item is-mine">' +
      '<div class="live-item-head"><b>Tin trực tiếp · ' + esc(item.zone) + '</b>' +
      '<span class="pill ' + LIVE_LEVELS[item.level].badge + '">' + esc(LIVE_LEVELS[item.level].label) + '</span></div>' +
      '<p class="live-item-msg">' + esc(item.message) + '</p>' +
      '<div class="live-item-foot"><span>' + fmtDateTime(item.createdAt) + '</span></div></div>'
    );
  });
  myReports.slice(0, 4).forEach((r) => {
    const t = TYPES[r.type] || TYPES.khac;
    rows.push(
      '<div class="live-item is-mine">' +
      '<div class="live-item-head"><b>' + esc(r.locationName || t.label) + ' (' + esc(r.code) + ')</b>' +
      '<span class="status-badge ' + esc(r.status) + '">' + esc(STATUS[r.status] || r.status) + '</span></div>' +
      '<p class="live-item-msg">' + esc(r.desc) + '</p>' +
      '<div class="live-item-foot"><span>' + fmtDateTime(r.createdAt) + '</span><span>R = ' + num(r.R, 1) + '</span></div></div>'
    );
  });
  host.innerHTML = rows.join('');
}

/* ================= 5. REAL-TIME LIVE FEED (`liveAnnouncements`) ================= */
function renderLiveFeed() {
  const syncPill = $('#liveSyncStatus');
  if (syncPill) {
    if (state.liveFeedError) {
      syncPill.className = 'live-sync-pill is-error';
      syncPill.innerHTML = '<span class="dot off"></span>Lỗi đồng bộ';
    } else if (state.liveFeedLoading) {
      syncPill.className = 'live-sync-pill is-syncing';
      syncPill.innerHTML = '<span class="live-dot"></span>Đang kết nối…';
    } else {
      syncPill.className = 'live-sync-pill';
      syncPill.innerHTML =
        '<span class="live-dot"></span>LIVE · Đồng bộ lúc ' +
        (state.liveFeedSyncedAt ? fmtTime(state.liveFeedSyncedAt) : '--:--');
    }
  }

  const compose = $('#liveComposeForm');
  const locked = $('#liveComposeLocked');
  if (compose && locked) {
    compose.hidden = !state.user;
    locked.hidden = !!state.user;
  }

  const zoneInput = $<HTMLInputElement>('#liveZone');
  if (zoneInput && state.user && !zoneInput.value) {
    zoneInput.value = state.memberProfile?.communeZone || state.userProfile?.homeArea || '';
  }

  renderHomeFeed();
  $$('#feedFilter button').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-level') === state.feedFilter));

  const host = $('#liveFeedList');
  if (!host) return;

  if (state.liveFeedLoading) {
    host.innerHTML =
      '<div class="skeleton-stack"><div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div></div>';
    return;
  }

  if (state.liveFeedError) {
    host.innerHTML =
      '<div class="empty-box">' + icon('i-warning') +
      '<b>Không đọc được luồng tin thời gian thực</b>' +
      '<span>' + esc(state.liveFeedError) + '</span></div>';
    return;
  }

  if (!state.liveFeed.length) {
    host.innerHTML =
      '<div class="empty-box">' + icon('i-radar') +
      '<b>Chưa có tin hiện trường trực tiếp nào</b>' +
      '<span>Hãy đăng nhập và phát bản tin đầu tiên (ví dụ mực nước cầu tràn hoặc tình trạng đường) để kiểm chứng đồng bộ 2 tab theo thời gian thực.</span></div>';
    return;
  }

  const items = state.feedFilter === 'all' ? state.liveFeed : state.liveFeed.filter((x) => x.level === state.feedFilter);
  if (!items.length) {
    host.innerHTML = '<div class="empty-box">' + icon('i-filter') + '<b>Không có tin ở mức độ này</b><span>Chọn "Tất cả" để xem toàn bộ bảng tin.</span></div>';
    return;
  }
  host.innerHTML = items
    .map((item) => {
      const mine = !!(state.user && item.authorUid === state.user.uid);
      const canManage = mine || isUserAdmin();
      const lvl = LIVE_LEVELS[item.level] || LIVE_LEVELS.safe;
      return (
        '<article class="live-item' + (mine ? ' is-mine' : '') + '">' +
        '<div class="live-item-head">' +
        '<div class="live-item-author"><b>' + esc(item.authorName) + '</b>' +
        '<span class="live-item-zone">' + esc(item.zone) + '</span>' +
        (mine ? '<span class="pill pill-info">Của bạn</span>' : '') +
        '</div>' +
        '<span class="pill ' + lvl.badge + '">' + esc(lvl.label) + '</span>' +
        '</div>' +
        '<p class="live-item-msg">' + esc(item.message) + '</p>' +
        '<div class="live-item-foot">' +
        '<span>' + icon('i-clock') + ' ' + esc(timeAgo(item.createdAt)) + ' (' + esc(fmtDateTime(item.createdAt)) + ')</span>' +
        (canManage
          ? '<div class="live-item-actions">' +
            '<button type="button" class="btn btn-ghost btn-xs" data-live-edit="' + esc(item.id) + '">Sửa</button>' +
            '<button type="button" class="btn btn-ghost btn-xs" data-live-del="' + esc(item.id) + '">Xóa</button>' +
            '</div>'
          : '') +
        '</div></article>'
      );
    })
    .join('');
}

/** Compact, read-only preview of the latest live posts on the home page. */
function renderHomeFeed() {
  const host = $('#homeFeedList');
  if (!host) return;
  if (state.liveFeedLoading) {
    host.innerHTML = '<div class="skeleton-stack"><div class="skeleton-card"></div><div class="skeleton-card"></div></div>';
    return;
  }
  if (state.liveFeedError || !state.liveFeed.length) {
    host.innerHTML = '<div class="hotspot-empty">' + (state.liveFeedError ? 'Không đọc được bảng tin.' : 'Chưa có tin hiện trường nào.') +
      ' <a href="#/overview?tab=live">Mở tin hiện trường</a></div>';
    return;
  }
  host.innerHTML = state.liveFeed.slice(0, 3).map((item) => {
    const lvl = LIVE_LEVELS[item.level] || LIVE_LEVELS.safe;
    return '<a class="home-feed-item" href="#/overview?tab=live">' +
      '<span class="hf-dot ' + esc(item.level) + '" aria-hidden="true"></span>' +
      '<span class="hf-body"><b>' + esc(item.zone) + '</b><span>' + esc(item.message) + '</span>' +
      '<small>' + esc(item.authorName) + ' · ' + esc(timeAgo(item.createdAt)) + '</small></span>' +
      '<span class="pill ' + lvl.badge + '">' + esc(lvl.label.split(' / ')[0]) + '</span></a>';
  }).join('');
}

/* ---------- Danger notifications (browser Notification API, session only) ---------- */
function canNotify() {
  if (isNativeApp) return state.notify;
  return typeof Notification !== 'undefined' && Notification.permission === 'granted' && state.notify;
}

function pushAlert(title: string, body: string) {
  if (isNativeApp) { if (state.notify) nativeNotify(title, body); return; }
  if (canNotify()) {
    try { new Notification(title, { body, tag: 'anhson-safemap', icon: '/icon.svg' }); } catch { /* some mobile browsers require SW */ }
  }
}

function renderNotifyToggle() {
  const btn = $('#notifyToggle');
  if (!btn) return;
  const supported = isNativeApp || typeof Notification !== 'undefined';
  const on = supported && state.notify;
  btn.classList.toggle('btn-primary', on);
  btn.classList.toggle('btn-outline', !on);
  btn.innerHTML = icon('i-bell') + '<span>' + (!supported ? 'Trình duyệt không hỗ trợ thông báo' : on ? 'Đang bật thông báo nguy hiểm' : 'Bật thông báo nguy hiểm') + '</span>';
  btn.title = 'Nhận thông báo trên thiết bị khi có tin mức Nguy hiểm hoặc chỉ số R chuyển sang Nguy hiểm (khi ' + (isNativeApp ? 'ứng dụng' : 'trang') + ' đang mở).';
}

async function toggleNotify() {
  if (isNativeApp) {
    if (state.notify) { state.notify = false; renderNotifyToggle(); toast('Đã tắt thông báo.', 'ok'); return; }
    state.notify = await nativeNotifyPermission(true);
    renderNotifyToggle();
    toast(state.notify ? 'Sẽ thông báo khi có tin Nguy hiểm (khi ứng dụng đang mở hoặc chạy nền).' : 'Bạn chưa cho phép ứng dụng gửi thông báo (Cài đặt → Ứng dụng → Anh Sơn SafeMap → Thông báo).', state.notify ? 'ok' : 'warn');
    return;
  }
  if (typeof Notification === 'undefined') { toast('Trình duyệt này không hỗ trợ thông báo.', 'warn'); return; }
  if (state.notify) { state.notify = false; renderNotifyToggle(); toast('Đã tắt thông báo.', 'ok'); return; }
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  state.notify = perm === 'granted';
  renderNotifyToggle();
  toast(state.notify ? 'Sẽ thông báo khi có tin Nguy hiểm (khi trang đang mở).' : 'Bạn chưa cấp quyền thông báo cho trang.', state.notify ? 'ok' : 'warn');
}

/** Called on every live-feed snapshot: alert on new "danger" posts from other people. */
function detectNewDangerPosts(items: LiveAnnouncement[]) {
  if (!state.feedPrimed) {
    items.forEach((x) => state.seenLiveIds.add(x.id));
    state.feedPrimed = true;
    return;
  }
  items.forEach((x) => {
    if (state.seenLiveIds.has(x.id)) return;
    state.seenLiveIds.add(x.id);
    const mine = !!(state.user && x.authorUid === state.user.uid);
    if (x.level === 'danger' && !mine) {
      toast('<b>Tin nguy hiểm mới</b> tại ' + esc(x.zone) + ': ' + esc(x.message.slice(0, 120)), 'err', 9000);
      pushAlert('⚠ Nguy hiểm tại ' + x.zone, x.message.slice(0, 180));
    }
  });
}

/* ================= 6. WEATHER, RISK GAUGE & CHART ================= */
function bangkokHourKey(date: Date) {
  const b = new Date(date.getTime() + 7 * 3600 * 1000);
  return b.getUTCFullYear() + '-' + pad2(b.getUTCMonth() + 1) + '-' + pad2(b.getUTCDate()) + 'T' + pad2(b.getUTCHours()) + ':00';
}

function buildFallbackWeather() {
  const now = new Date();
  const series: Array<{ t: string; mm: number; prob: number }> = [];
  const past: number[] = [];
  for (let i = -24; i < 24; i++) {
    const t = new Date(now.getTime() + i * 3600 * 1000);
    const peak = Math.exp(-Math.pow((i - 6) / 6.5, 2));
    const second = Math.exp(-Math.pow((i + 10) / 5, 2)) * 0.5;
    let mm = Math.max(0, (peak * 6.2 + second * 2.4) * (0.72 + 0.28 * Math.abs(Math.sin(i * 1.7))));
    mm = Math.round(mm * 10) / 10;
    const prob = Math.round(clamp(18 + peak * 76 + second * 30, 5, 98));
    if (i < 0) past.push(mm);
    else series.push({ t: t.toISOString(), mm, prob });
  }
  const rain24 = series.reduce((s, x) => s + x.mm, 0);
  const past24 = past.reduce((s, x) => s + x, 0);
  const maxI = series.reduce((m, x) => Math.max(m, x.mm), 0);
  const probMax = series.reduce((m, x) => Math.max(m, x.prob), 0);
  return {
    fetchedAt: now.toISOString(),
    source: 'fallback',
    data: {
      rain24: round1(rain24),
      past24: round1(past24),
      maxIntensity: round1(maxI),
      maxTime: (series.find((x) => x.mm === maxI) || series[0] || {}).t || now.toISOString(),
      probMax,
      series,
      current: { temp: 24.6, humidity: 88, wind: 12, precip: series[0] ? series[0].mm : 0, code: 61, time: now.toISOString() },
    },
  };
}

function normalizeWeather(payload: any) {
  const hourly = payload && payload.hourly;
  if (!hourly || !Array.isArray(hourly.time) || !hourly.time.length) throw new Error('Dữ liệu Open-Meteo không hợp lệ');
  const nowKey = bangkokHourKey(new Date());
  let idx = hourly.time.findIndex((t: string) => t.slice(0, 13) + ':00' >= nowKey);
  if (idx < 0) idx = Math.max(0, hourly.time.length - 25);
  if (idx > 0 && hourly.time[idx] > nowKey) idx = Math.max(0, idx - 1);

  const series: Array<{ t: string; mm: number; prob: number }> = [];
  let rain24 = 0, maxI = 0, maxTime = hourly.time[idx], probMax = 0;
  for (let i = idx; i < Math.min(hourly.time.length, idx + 24); i++) {
    const mm = Number(hourly.precipitation && hourly.precipitation[i]) || 0;
    const prob = Number(hourly.precipitation_probability && hourly.precipitation_probability[i]) || 0;
    series.push({ t: hourly.time[i], mm: round1(mm), prob });
    rain24 += mm;
    if (mm > maxI) { maxI = mm; maxTime = hourly.time[i]; }
    if (prob > probMax) probMax = prob;
  }
  let past24 = 0;
  for (let i = Math.max(0, idx - 24); i < idx; i++) {
    past24 += Number(hourly.precipitation && hourly.precipitation[i]) || 0;
  }
  const cur = payload.current || {};
  const hourlyMm: number[] = hourly.time.map((_: string, i: number) => Number(hourly.precipitation && hourly.precipitation[i]) || 0);
  return {
    fetchedAt: new Date().toISOString(),
    source: 'open-meteo',
    data: {
      hourlyMm,
      nowIdx: idx,
      rain24: round1(rain24),
      past24: round1(past24),
      maxIntensity: round1(maxI),
      maxTime,
      probMax,
      series,
      current: {
        temp: cur.temperature_2m != null ? cur.temperature_2m : null,
        humidity: cur.relative_humidity_2m != null ? cur.relative_humidity_2m : null,
        wind: cur.wind_speed_10m != null ? cur.wind_speed_10m : null,
        precip: cur.precipitation != null ? cur.precipitation : null,
        code: cur.weather_code != null ? cur.weather_code : null,
        time: cur.time || new Date().toISOString(),
      },
    },
  };
}

const WEATHER_CACHE_KEY = 'safemap.weather.v1';
const WEATHER_CACHE_MAX_MS = 36 * 3600e3;

/** Dự báo thật đã lưu (≤ 36 giờ; chuỗi có 3 ngày qua + 2 ngày tới nên vẫn còn mưa “24 giờ tới”). */
function loadCachedWeather(): any | null {
  try {
    const raw = JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY) || 'null');
    if (!raw || !raw.payload || !raw.at) return null;
    if (Date.now() - new Date(raw.at).getTime() > WEATHER_CACHE_MAX_MS) return null;
    const w = normalizeWeather(raw.payload);
    return { ...w, fetchedAt: raw.at, source: 'cache' };
  } catch { return null; }
}

/** Có số liệu mưa thật (tải mới, bản lưu, hoặc mưa riêng của khu vực) để tính R hay không. */
function hasRealRain(): boolean {
  if (state.weatherSource === 'open-meteo' || state.weatherSource === 'cache') return true;
  const ar = state.riskAreaRain;
  return !!(ar && ar.mm && ar.mm.length);
}

async function fetchWeather() {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, 12000);
  try {
    const res = await fetch(CONFIG.weatherUrl, {
      signal: ctrl ? ctrl.signal : undefined,
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const payload = await res.json();
    const normalized = normalizeWeather(payload);
    state.weather = normalized;
    state.weatherSource = 'open-meteo';
    // Lưu bản dự báo thật gần nhất để dùng khi mất mạng (có ghi rõ giờ cập nhật).
    try { localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({ at: normalized.fetchedAt, payload })); } catch { /* đầy bộ nhớ: bỏ qua */ }
    return normalized;
  } finally {
    clearTimeout(timer);
  }
}

async function initWeather(force = false) {
  state.weatherLoading = true;
  // No demo numbers while loading (they used to flash 4,6 then jump to the real 2,9): show skeletons.
  setWeatherLoading(!state.weather);
  renderWeather();
  renderRiskViews();
  renderChart();

  const age = state.weather && state.weather.source === 'open-meteo'
    ? Date.now() - new Date(state.weather.fetchedAt).getTime()
    : Infinity;
  if (!force && age < CONFIG.weatherTtlMs) {
    state.weatherLoading = false;
    return;
  }
  try {
    await fetchWeather();
    state.lastNetOk = Date.now();
    setWeatherLoading(false);
    updateOnlineStatus();
    renderWeather();
    renderRiskViews();
    renderChart();
    renderFormSummary();
    if (force) toast('Đã cập nhật dự báo mưa từ Open-Meteo.', 'ok');
  } catch {
    let msg = '';
    if (!state.weather || state.weather.source === 'fallback') {
      const cached = loadCachedWeather();
      if (cached) {
        state.weather = cached;
        state.weatherSource = 'cache';
        msg = 'Mất kết nối. Đang dùng <b>dự báo đã lưu lúc ' + esc(fmtTime(cached.fetchedAt)) + '</b>.';
      } else {
        state.weather = buildFallbackWeather();
        state.weatherSource = 'fallback';
        msg = 'Không tải được dự báo. <b>Chưa có dữ liệu</b> để tính chỉ số R; biểu đồ mưa chỉ là minh họa.';
      }
    } else {
      msg = 'Không cập nhật được dự báo, vẫn dùng số liệu lúc ' + esc(fmtTime(state.weather.fetchedAt)) + '.';
    }
    setWeatherLoading(false);
    toast(msg, 'warn', 4000);
    renderWeather();
    renderRiskViews();
    renderChart();
    renderFormSummary();
  } finally {
    state.weatherLoading = false;
  }
}

function setWeatherLoading(on: boolean) {
  document.body.classList.toggle('weather-loading', on);
}

function weatherSourceLabel(src: string) {
  if (src === 'open-meteo') return 'Open-Meteo';
  if (src === 'cache') return 'Open-Meteo (bản lưu khi mất mạng)';
  if (src === 'fallback') return 'Dữ liệu minh họa (chưa tải được dự báo)';
  return 'Đang tải dự báo…';
}

function renderWeather() {
  const src = state.weather ? state.weather.source : 'none';
  // Số liệu minh họa không hiện thành con số thời tiết (dễ bị hiểu là thật) — để trống “—”.
  const w = state.weather && state.weather.data && src !== 'fallback' ? state.weather.data : null;
  const label = weatherSourceLabel(src);
  const updated = state.weather ? (src === 'fallback' ? 'Chưa có dữ liệu thật' : 'Cập nhật ' + fmtTime(state.weather.fetchedAt)) : 'Chưa cập nhật';

  const nowLabel = $('#weatherNowLabel');
  if (nowLabel) {
    nowLabel.textContent = w && w.current && w.current.code != null
      ? (WEATHER_CODES[w.current.code] || 'Thời tiết hiện tại')
      : (w ? 'Thời tiết hiện tại' : src === 'fallback' ? 'Chưa có dữ liệu thời tiết' : 'Đang kết nối…');
  }

  const srcPill = $('#weatherSourcePill');
  if (srcPill) srcPill.innerHTML = icon(src === 'fallback' ? 'i-info' : 'i-rain') + esc(label);
  const srcBadge = $('#alertSourceBadge');
  if (srcBadge) srcBadge.innerHTML = icon(src === 'fallback' ? 'i-info' : 'i-rain') + esc(label);
  const timeBadge = $('#alertTimeBadge');
  if (timeBadge) timeBadge.innerHTML = icon('i-clock') + esc(updated);

  const set = (sel: string, val: string) => { const el = $(sel); if (el) el.textContent = val; };
  set('#weatherTemp', w && w.current && w.current.temp != null ? String(Math.round(w.current.temp)) : '—');
  set('#weatherHumidity', w && w.current && w.current.humidity != null ? Math.round(w.current.humidity) + '%' : '—');
  set('#weatherWind', w && w.current && w.current.wind != null ? Math.round(w.current.wind) + ' km/h' : '—');
  set('#weatherProb', w ? w.probMax + '%' : '—');
  set('#weatherTotal', w ? num(w.rain24, 1) + ' mm' : '—');
  set('#weatherNowSub', w ? 'Mưa 24 giờ tới: ' + num(w.rain24, 1) + ' mm · xác suất cao nhất ' + w.probMax + '%' : 'Dự báo mưa 24 giờ tới tại trạm Anh Sơn');
  set('#weatherUpdated', updated);

  if ($('#kpiRain')) $('#kpiRain')!.innerHTML = esc(w ? num(w.rain24, 1) : '—') + ' <small>mm</small>';
  set('#kpiRainProb', w ? 'Xác suất cao nhất ' + w.probMax + '%' : 'Đang chờ dữ liệu');
  if ($('#kpiMax') && !w) $('#kpiMax')!.innerHTML = '— <small>mm/h</small>';
  if ($('#kpiPast') && !w) $('#kpiPast')!.innerHTML = '— <small>mm</small>';
  if ($('#kpiMax') && w) $('#kpiMax')!.innerHTML = esc(num(w.maxIntensity, 1)) + ' <small>mm/h</small>';
  set('#kpiMaxTime', w ? 'Đỉnh lúc ' + fmtTime(w.maxTime) : 'Cường độ mưa lớn nhất');
  if ($('#kpiPast') && w) $('#kpiPast')!.innerHTML = esc(num(w.past24, 1)) + ' <small>mm</small>';
  set('#chartRange', w ? '24 giờ tới · từ ' + fmtTime(w.series[0] && w.series[0].t) : '24 giờ tới');

  set('#homeWeatherTemp', w && w.current && w.current.temp != null ? Math.round(w.current.temp) + '°C' : '—°C');
  set('#homeWeatherLabel', w
    ? (WEATHER_CODES[w.current && w.current.code] || 'Thời tiết hiện tại') + ' · mưa 24h ' + num(w.rain24, 1) + ' mm' + (src === 'cache' ? ' (bản lưu)' : '')
    : src === 'fallback' ? 'Mất mạng — chưa có dữ liệu thời tiết' : 'Đang tải thời tiết…');
}

function gaugeMarkup(R: number, compact = false) {
  const level = classify(R);
  const color = level.key === 'safe' ? '#0f6b4f' : level.key === 'watch' ? '#c98513' : '#b4232a';
  const C = 326.73;
  const off = C * (1 - clamp(R, 0, 10) / 10);
  return '<svg viewBox="0 0 120 120" role="img" aria-label="Điểm rủi ro ' + num(R, 1) + ' trên 10">' +
    '<circle cx="60" cy="60" r="52" fill="none" stroke="#e3ece9" stroke-width="10"></circle>' +
    '<circle cx="60" cy="60" r="52" fill="none" stroke="' + color + '" stroke-width="10" stroke-linecap="round" ' +
    'stroke-dasharray="' + C + '" stroke-dashoffset="' + off + '" transform="rotate(-90 60 60)"></circle>' +
    (compact ? '' : '<text x="60" y="58" text-anchor="middle" font-size="26" font-weight="800" fill="#0d2730">' + num(R, 1) + '</text>' +
      '<text x="60" y="76" text-anchor="middle" font-size="9" font-weight="700" fill="#5a7179">TRÊN 10</text>') +
    '</svg>';
}

function pillClass(levelKey: string) {
  return levelKey === 'safe' ? 'pill pill-safe' : levelKey === 'watch' ? 'pill pill-watch' : 'pill pill-danger';
}

function renderRiskViews() {
  const sim = state.sim.on;
  if (!sim && !hasRealRain()) { renderRiskNoData(); return; }
  document.body.classList.remove('risk-nodata');
  const risk = activeRisk();
  const lvl = risk.level;

  const panel = $('#alertPanel');
  if (panel) {
    panel.setAttribute('data-level', lvl.key);
    panel.classList.toggle('is-sim', sim);
  }
  const set = (sel: string, val: string) => { const el = $(sel); if (el) el.textContent = val; };
  set('#levelLabel', lvl.label + (sim ? ' · MÔ PHỎNG' : ''));
  set('#alertTitle', lvl.title + (risk.R >= RISK_MODEL.thresholds.safe ? ' — chủ yếu do ' + HAZARD_LABEL[risk.dominant] : ''));
  set('#alertAdvice', levelAdvice(lvl.key));
  set('#alertScore', num(risk.R, 1));
  const simBadge = $('#simBadge');
  if (simBadge) simBadge.hidden = !sim;

  const ring = $<SVGCircleElement>('#scoreRingValue');
  if (ring) {
    const C = 326.73;
    ring.style.strokeDashoffset = String(C * (1 - clamp(risk.R, 0, 10) / 10));
  }

  const areaSel = $<HTMLSelectElement>('#areaTerrain');
  if (areaSel) areaSel.value = String(state.areaTerrain);

  const gauge = $('#riskGauge');
  if (gauge) gauge.innerHTML = gaugeMarkup(risk.R, false);
  set('#gaugeLabel', lvl.label + ' — ' + lvl.title);
  const riskPill = $('#riskLevelPill');
  if (riskPill) {
    riskPill.className = pillClass(lvl.key);
    riskPill.innerHTML = icon('i-shield') + esc(lvl.label);
  }

  const f = risk.flood, sl = risk.slide;
  set('#rFlood', num(f.R, 1));
  set('#rSlide', num(sl.R, 1));
  set('#floodHint', 'kích hoạt ' + num(f.T, 1) + (f.parts.wRiver > 0 ? ' (sông ' + num(f.parts.wRiver, 1) + ')' : '') + ' × độ trũng ' + num(f.S, 0) + '/10');
  set('#slideHint', 'kích hoạt ' + num(sl.T, 1) + (risk.rainF.caineRatio >= 1 ? ' · vượt ngưỡng Caine' : '') + ' × độ dốc ' + num(sl.S, 0) + '/10');
  const bonus = Math.max(f.bonus, sl.bonus);
  set('#cdBonus', '+' + num(bonus, 1));
  set('#cdHint', risk.communityCount + ' báo cáo trong 3 km / 24h');
  set('#rainHint', 'Mưa 24h: ' + num(risk.rain24, 1) + ' mm');
  set('#gaugeHint', 'R = max(R ngập ' + num(f.R, 1) + ', R sạt ' + num(sl.R, 1) + ') · ưu thế: ' + HAZARD_LABEL[risk.dominant]);
  const siteInfo = $('#siteInfo');
  if (siteInfo) {
    const st = risk.site;
    siteInfo.textContent = sim ? 'Đang mô phỏng: dùng địa hình chọn bên dưới.'
      : risk.siteFromDem ? risk.area.name + ': độ dốc ≈ ' + num(st.slopeDeg || 0, 0) + '°, cao hơn điểm thấp nhất quanh đó ' + num(st.reliefM || 0, 0) + ' m (mô hình số độ cao Copernicus 90 m).'
      : risk.area.name + ': chưa có dữ liệu độ cao — dùng địa hình chọn bên dưới.';
  }
  const setBar = (id: string, val: number) => {
    const el = $<HTMLElement>('#' + id);
    if (el) el.style.width = clamp(val * 10, 0, 100) + '%';
  };
  setBar('barFlood', f.R);
  setBar('barSlide', sl.R);
  setBar('barCommunity', bonus / RISK_MODEL.community.maxBonus * 10);

  set('#kpiVerified', String(verifiedWithinWindow().length));
  set('#kpiPending', countByStatus('pending') + ' báo cáo đang chờ');

  const mapGauge = $('#mapRiskGauge');
  if (mapGauge) mapGauge.innerHTML = gaugeMarkup(risk.R, true);
  set('#mapRiskScore', num(risk.R, 1) + ' / 10');
  set('#mapRiskLabel', lvl.label + (sim ? ' (mô phỏng)' : ''));
  const mapPill = $('#mapRiskPill');
  if (mapPill) {
    mapPill.className = pillClass(lvl.key);
    mapPill.innerHTML = icon('i-shield') + esc(lvl.label);
  }
  if (!sim && state.weather && state.weather.source === 'open-meteo') {
    if (state.lastRiskKey && state.lastRiskKey !== 'danger' && lvl.key === 'danger') {
      pushAlert('Chỉ số rủi ro R = ' + num(risk.R, 1) + ' — NGUY HIỂM', levelAdvice('danger'));
    }
    state.lastRiskKey = lvl.key;
  }

  set('#mapWrain', num(f.R, 1));
  set('#mapWterrain', num(sl.R, 1));
  set('#mapWcommunity', '+' + num(bonus, 1));
  syncWidget(risk, sim);
}

/**
 * Chưa có số liệu mưa thật (đang tải hoặc mất mạng và chưa có bản lưu): KHÔNG tính R từ số liệu mẫu,
 * hiện “Chưa có dữ liệu” màu xám (báo cáo kiểm thử, mục 6).
 */
function renderRiskNoData() {
  document.body.classList.add('risk-nodata');
  const loading = state.weatherLoading || state.weatherSource === 'none';
  const title = loading ? 'Đang tải dữ liệu mưa…' : 'Không tải được dữ liệu mưa — chưa thể tính chỉ số R';
  const advice = loading ? 'Chỉ số R sẽ hiện khi có dự báo thật.'
    : 'Kiểm tra kết nối mạng rồi bấm làm mới. Khi có mưa to, hãy theo dõi loa phát thanh, chính quyền địa phương và gọi 112 khi khẩn cấp.';
  const panel = $('#alertPanel');
  if (panel) { panel.setAttribute('data-level', 'none'); panel.classList.remove('is-sim'); }
  const set = (sel: string, val: string) => { const el = $(sel); if (el) el.textContent = val; };
  set('#levelLabel', 'CHƯA CÓ DỮ LIỆU');
  set('#alertTitle', title);
  set('#alertAdvice', advice);
  set('#alertScore', '–');
  const simBadge = $('#simBadge');
  if (simBadge) simBadge.hidden = true;
  const ring = $<SVGCircleElement>('#scoreRingValue');
  if (ring) ring.style.strokeDashoffset = String(326.73);
  const gauge = $('#riskGauge');
  if (gauge) gauge.innerHTML = '<div class="gauge-empty">Chưa có dữ liệu</div>';
  set('#gaugeLabel', 'Chưa có dữ liệu');
  for (const id of ['#riskLevelPill', '#mapRiskPill']) {
    const p = $(id);
    if (p) { p.className = 'pill'; p.innerHTML = icon('i-info') + 'Chưa có dữ liệu'; }
  }
  for (const id of ['#rFlood', '#rSlide', '#mapWrain', '#mapWterrain']) set(id, '–');
  set('#cdBonus', '–');
  set('#floodHint', 'chưa có số liệu mưa');
  set('#slideHint', 'chưa có số liệu mưa');
  set('#rainHint', 'Mưa 24h: chưa có');
  set('#gaugeHint', title);
  for (const id of ['barFlood', 'barSlide', 'barCommunity']) { const el = $<HTMLElement>('#' + id); if (el) el.style.width = '0%'; }
  const mapGauge = $('#mapRiskGauge');
  if (mapGauge) mapGauge.innerHTML = '<div class="gauge-empty">–</div>';
  set('#mapRiskScore', '– / 10');
  set('#mapRiskLabel', 'Chưa có dữ liệu');
  set('#kpiVerified', String(verifiedWithinWindow().length));
  set('#kpiPending', countByStatus('pending') + ' báo cáo đang chờ');
}

function drawRainChart() {
  const host = $('#rainChart');
  if (!host) return;
  const w = state.weather && state.weather.data && state.weather.source !== 'fallback' ? state.weather.data : null;
  const series = w && Array.isArray(w.series) ? w.series : [];
  if (!series.length) {
    host.innerHTML = '<div class="chart-empty">Chưa có dữ liệu mưa theo giờ.</div>';
    return;
  }
  const hostW = host.clientWidth || 680;
  const W = Math.max(300, Math.round(hostW)), H = W < 520 ? 200 : 230, padL = 34, padR = 12, padT = 16, padB = 28;
  const iw = W - padL - padR, ih = H - padT - padB;
  const maxMm = Math.max(8, ...series.map((x: any) => Number(x.mm) || 0));
  const bw = iw / series.length;
  let grid = '', bars = '', labels = '';
  for (let g = 0; g <= 4; g++) {
    const gy = padT + (ih * g) / 4;
    const gv = round1(maxMm * (1 - g / 4));
    grid += '<line class="grid-line" x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '"></line>' +
      '<text class="axis-text" x="' + (padL - 6) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end">' + (gv === 0 ? '0' : num(gv, 1)) + '</text>';
  }
  const probPoints: number[][] = [];
  series.forEach((x: any, i: number) => {
    const bh = Math.max(x.mm > 0 ? 1.5 : 0, (x.mm / maxMm) * ih);
    const bx = padL + i * bw + bw * 0.18;
    const bwid = Math.max(2, bw * 0.64);
    const by = padT + ih - bh;
    bars += '<rect class="rain-bar" x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + bwid.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="2.5">' +
      '<title>' + fmtTime(x.t) + ' · ' + num(x.mm, 1) + ' mm/giờ · xác suất ' + x.prob + '%</title></rect>';
    const py = padT + ih - (x.prob / 100) * ih;
    probPoints.push([padL + i * bw + bw / 2, py]);
    const every = W < 420 ? 6 : W < 620 ? 4 : 3;
    if (i % every === 0) {
      labels += '<text class="axis-text" x="' + (padL + i * bw + bw / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + fmtTime(x.t) + '</text>';
    }
  });
  const probs = '<polyline points="' + probPoints.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') +
    '" fill="none" stroke="#0f6b4f" stroke-width="1.6" stroke-dasharray="4 3" opacity=".75"></polyline>';
  const last = probPoints[probPoints.length - 1];
  const first = probPoints[0];
  const area = '<path class="rain-area" d="M' + first[0].toFixed(1) + ',' + (padT + ih) + ' L' +
    probPoints.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' L') +
    ' L' + last[0].toFixed(1) + ',' + (padT + ih) + ' Z" opacity=".18"></path>';

  host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" aria-hidden="true">' +
    '<defs><linearGradient id="rainBarGrad" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0%" stop-color="#2f93b8"></stop><stop offset="100%" stop-color="#8ecad8"></stop></linearGradient>' +
    '<linearGradient id="rainAreaGrad" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0%" stop-color="#0f6b4f"></stop><stop offset="100%" stop-color="#bfe6d7"></stop></linearGradient></defs>' +
    grid + area + bars + probs + labels + '</svg>';
}

function renderChart() { drawRainChart(); }

function renderHotspots() {
  const host = $('#hotspotList');
  const mapHost = $('#mapHotspotList');
  const list = state.reports
    .filter((r) => r.status !== 'rejected')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const recent = list.slice(0, 4);

  if (host) {
    if (state.reportsLoading) {
      host.innerHTML = '<div class="skeleton-stack"><div class="skeleton-card"></div><div class="skeleton-card"></div></div>';
    } else if (!recent.length) {
      host.innerHTML = '<div class="hotspot-empty">Chưa có báo cáo cộng đồng.</div>';
    } else {
      host.innerHTML = recent.map((r) => {
        const lvl = classify(Number(r.R) || 0);
        const t = TYPES[r.type] || TYPES.khac;
        return '<a class="hotspot-item" href="#/map" data-focus-report="' + esc(r.id) + '">' +
          '<span class="hs-ico ' + lvl.key + '">' + icon(t.icon) + '</span>' +
          '<span class="hs-body"><b>' + esc(r.locationName || t.label) + '</b>' +
          '<span>' + esc(t.short) + ' · ' + timeAgo(r.createdAt) + ' · ' + esc(STATUS[r.status] || r.status) + '</span></span>' +
          '<span class="hs-meta"><span class="hs-r">' + num(Number(r.R) || 0, 1) + '</span>' +
          '<span class="status-badge ' + esc(r.status) + '">' + esc(STATUS[r.status] || '') + '</span></span></a>';
      }).join('');
    }
  }

  if (mapHost) {
    const all = list.slice(0, 14);
    const count = $('#mapHotspotCount');
    if (count) count.textContent = String(all.length);
    if (!all.length) {
      mapHost.innerHTML = '<div class="mini-empty">Chưa có điểm cộng đồng.</div>';
    } else {
      mapHost.innerHTML = all.map((r) => {
        const lvl = classify(Number(r.R) || 0);
        const t = TYPES[r.type] || TYPES.khac;
        return '<button type="button" class="map-hotspot-item" data-fly-report="' + esc(r.id) + '">' +
          '<span class="mh-dot ' + lvl.key + '"></span>' +
          '<span class="mh-body"><b>' + esc(r.locationName || t.label) + '</b>' +
          '<span>' + esc(t.short) + ' · ' + timeAgo(r.createdAt) + '</span></span>' +
          '<span class="mh-r">R ' + num(Number(r.R) || 0, 1) + '</span></button>';
      }).join('');
    }
  }

  const mapDataPill = $('#mapDataPill');
  if (mapDataPill) {
    const visible = state.reports.filter((r) => r.status === 'verified' || r.status === 'pending').length;
    mapDataPill.innerHTML = icon('i-layers') + visible + ' báo cáo trên bản đồ';
  }
}

/* ================= 7. LEAFLET MAP & WINDY ================= */
const mapCore = {
  main: null as any,
  picker: null as any,
  base: null as any,
  draftMarker: null as any,
  pickerMarker: null as any,
  layers: null as Record<string, any> | null,
  reportMarkers: {} as Record<string, any>,
  initialized: false,
  pickerReady: false,
  currentBase: 'street',
};

function hasLeaflet() { return typeof window.L !== 'undefined' && window.L && window.L.map; }

/**
 * Leaflet chỉ đo kích thước khung một lần lúc tạo: nếu khung đang ẩn (tab chưa mở) hoặc đang
 * co giãn, bản đồ chỉ vẽ một ô nhỏ ở góc và để xám phần còn lại. Theo dõi kích thước thật của
 * khung và gọi invalidateSize() mỗi khi nó thay đổi (kể cả lúc tab vừa hiện ra).
 */
function keepMapSized(map: any, host: HTMLElement) {
  const fix = () => { try { map.invalidateSize({ pan: false }); } catch { /* bản đồ đã bị gỡ */ } };
  if (typeof ResizeObserver !== 'undefined') {
    let raf = 0;
    new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fix); }).observe(host);
  }
  requestAnimationFrame(() => requestAnimationFrame(fix));
}
function fmtCoord(lat: number, lng: number) {
  if (!isFinite(lat) || !isFinite(lng)) return '—';
  return num(lat, 5) + '°B · ' + num(lng, 5) + '°Đ';
}

type BaseDef = { url: string; options: any; fallback?: string; label: string };
function baseLayerDefs(): Record<string, BaseDef> {
  // maxNativeZoom: mức zoom cao nhất mà máy chủ có ảnh. Phóng to hơn mức đó Leaflet sẽ
  // phóng ảnh mức gần nhất thay vì để trống (lỗi "zoom gần thì không thấy gì").
  return {
    // OpenStreetMap yêu cầu gửi Referer; thiếu Referer (một số WebView/trình duyệt chặn) là bị từ chối.
    street: { label: 'Đường phố', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', fallback: 'esri',
      options: { maxZoom: 20, maxNativeZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin', attribution: '&copy; OpenStreetMap contributors' } },
    // Dự phòng không cần khóa (CARTO nay bắt buộc API key, trả ảnh "API KEY REQUIRED").
    esri: { label: 'Đường phố (Esri)', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      options: { maxZoom: 20, maxNativeZoom: 18, attribution: 'Bản đồ &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors' } },
    topo: { label: 'Địa hình', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', fallback: 'esri',
      options: { maxZoom: 20, maxNativeZoom: 17, subdomains: 'abc', referrerPolicy: 'strict-origin-when-cross-origin', attribution: '&copy; OpenStreetMap, SRTM · OpenTopoMap' } },
    sat: { label: 'Vệ tinh', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', fallback: 'esri',
      options: { maxZoom: 20, maxNativeZoom: 18, attribution: 'Ảnh vệ tinh &copy; Esri' } },
  };
}

/**
 * Tạo lớp nền. Nếu máy chủ ảnh liên tục lỗi (bị chặn, mất mạng tới riêng máy chủ đó)
 * thì tự chuyển sang nguồn dự phòng để bản đồ không bị trống.
 */
/* ---------- Lưu ảnh nền bản đồ đã xem để dùng khi mất mạng ----------
 * Chỉ lưu ô ảnh người dùng ĐÃ XEM (không tải hàng loạt — chính sách của OpenStreetMap/Esri cấm tải trước
 * số lượng lớn). Tối đa TILE_CACHE_MAX ô (~20–40 MB), xóa ô cũ nhất khi vượt.
 */
const TILE_CACHE = 'safemap-tiles-v1';
const TILE_CACHE_MAX = 2500;
let tilePuts = 0;
const tileCacheOk = typeof window !== 'undefined' && 'caches' in window && window.isSecureContext;

async function trimTileCache() {
  try {
    const c = await caches.open(TILE_CACHE);
    const keys = await c.keys();
    if (keys.length > TILE_CACHE_MAX) await Promise.all(keys.slice(0, keys.length - TILE_CACHE_MAX).map((k) => c.delete(k)));
  } catch { /* bỏ qua */ }
}

function cachedTileLayer(url: string, options: any) {
  const L = window.L;
  if (!tileCacheOk) return L.tileLayer(url, options);
  const Cls = L.TileLayer.extend({
    createTile(this: any, coords: any, done: (err: any, tile: HTMLElement) => void) {
      const img = document.createElement('img');
      img.alt = '';
      img.setAttribute('role', 'presentation');
      const src = this.getTileUrl(coords);
      const show = (blob: Blob) => {
        const obj = URL.createObjectURL(blob);
        img.onload = () => { URL.revokeObjectURL(obj); done(null, img); };
        img.onerror = (e) => { URL.revokeObjectURL(obj); done(e, img); };
        img.src = obj;
      };
      const plain = () => {
        img.onload = () => done(null, img);
        img.onerror = (e) => done(e, img);
        if (options.referrerPolicy) img.referrerPolicy = options.referrerPolicy;
        img.src = src;
      };
      fetch(src, { mode: 'cors', referrerPolicy: options.referrerPolicy || 'strict-origin-when-cross-origin' })
        .then((res) => {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const copy = res.clone();
          caches.open(TILE_CACHE).then((c) => c.put(src, copy)).then(() => { if (++tilePuts % 100 === 0) trimTileCache(); }).catch(() => {});
          return res.blob();
        })
        .then(show)
        .catch(() => caches.match(src).then((hit) => (hit ? hit.blob().then(show) : plain())).catch(plain));
      return img;
    },
  });
  return new Cls(url, options);
}

function makeTileLayer(key: string) {
  const defs = baseLayerDefs();
  const def = defs[key] || defs.street;
  const layer = cachedTileLayer(def.url, def.options);
  let errors = 0, loads = 0, switched = false;
  layer.on('tileload', () => { loads++; });
  layer.on('tileerror', () => {
    errors++;
    const map = (layer as any)._map;
    if (switched || !def.fallback || !map || errors < 4 || loads > errors) return;
    switched = true;
    map.removeLayer(layer);
    const next = makeTileLayer(def.fallback).addTo(map);
    if (map === mapCore.main) mapCore.base = next;
    toast('Không tải được nền "' + esc(def.label) + '", đã chuyển sang "' + esc(defs[def.fallback].label) + '".', 'warn', 4500);
  });
  return layer;
}

function pinIcon(kind: string, label: string, anchor?: [number, number]) {
  return window.L.divIcon({
    className: 'pin-marker ' + kind,
    html: '<div class="pm"><span>' + esc(label || '') + '</span></div>',
    iconSize: [26, 26],
    iconAnchor: anchor || [13, 26],
    popupAnchor: [0, -22],
  });
}

function reportPopup(r: HazardReport) {
  const lvl = classify(Number(r.R) || 0);
  const type = TYPES[r.type] || TYPES.khac;
  return '<div class="lp-head"><b>' + esc(r.locationName || type.label) + '</b><span>' +
    esc(type.label) + ' · R ' + num(Number(r.R) || 0, 1) + ' (' + esc(lvl.label) + ')</span></div>' +
    '<div class="lp-body">' +
    (r.photoDataUrl ? '<img class="lp-photo" src="' + esc(r.photoDataUrl) + '" alt="Ảnh hiện trường" loading="lazy">' : '') +
    '<p>' + esc(r.desc || 'Không có mô tả.') + '</p>' +
    '<div class="lp-meta"><span>' + esc(STATUS[r.status]) + ' · ' + timeAgo(r.createdAt) + '</span>' +
    '<span>' + fmtCoord(Number(r.lat), Number(r.lng)) + '</span></div></div>';
}

function initMainMap() {
  if (!hasLeaflet() || mapCore.main) {
    if (mapCore.main) setTimeout(() => mapCore.main.invalidateSize(), 120);
    return;
  }
  const host = $('#map');
  if (!host) return;
  try {
    const map = window.L.map(host, { zoomControl: true, scrollWheelZoom: true, minZoom: 8, maxZoom: 20 }).setView([BASE.lat, BASE.lng], 13);
    mapCore.main = map;
    keepMapSized(map, host);
    mapCore.base = makeTileLayer(mapCore.currentBase).addTo(map);
    mapCore.layers = {
      station: window.L.layerGroup().addTo(map),
      survey: window.L.layerGroup().addTo(map),
      verified: window.L.layerGroup().addTo(map),
      pending: window.L.layerGroup().addTo(map),
    };

    window.L.marker([BASE.lat, BASE.lng], {
      icon: pinIcon('station', 'T', [13, 13]),
      title: 'Trạm quan trắc Anh Sơn',
      zIndexOffset: 900,
    }).bindPopup('<div class="lp-head"><b>Trạm quan trắc Anh Sơn</b><span>Điểm tham chiếu dữ liệu mưa</span></div><div class="lp-body"><p>18,9325°B · 105,0764°Đ</p></div>').addTo(mapCore.layers.station);

    SURVEY_POINTS.forEach((p) => {
      window.L.marker([p.lat, p.lng], {
        icon: pinIcon(p.kind === 'shelter' ? 'shelter' : 'survey', p.kind === 'shelter' ? 'A' : '!', [13, 13]),
        title: p.name,
      }).bindPopup('<div class="lp-head"><b>' + esc(p.name) + '</b><span>' + (p.kind === 'shelter' ? 'Nơi an toàn' : 'Điểm nguy cơ') + '</span></div><div class="lp-body"><p>' + esc(p.note) + '</p></div>').addTo(mapCore.layers!.survey);
    });

    renderMapLayers(true);

    map.on('click', (e: any) => {
      if (geoState.pickMe) { setManualLocation(e.latlng.lat, e.latlng.lng); return; }
      setDraft(e.latlng.lat, e.latlng.lng, 'map');
    });
    map.on('mousemove', (e: any) => {
      const el = $('#mapCoords');
      if (el) el.textContent = fmtCoord(e.latlng.lat, e.latlng.lng);
    });
    map.on('zoomend moveend', () => {
      const z = $('#mapZoom');
      if (z) z.textContent = String(map.getZoom());
    });
    setTimeout(() => map.invalidateSize(), 180);
    mapCore.initialized = true;
  } catch (err) {
    toast('Không khởi tạo được bản đồ Leaflet: ' + esc((err as Error).message), 'err');
  }
}

function renderMapLayers(first = false) {
  if (overlays.gmap) renderGoogleBase();
  const map = mapCore.main;
  if (!map || !mapCore.layers) return;
  mapCore.layers.verified.clearLayers();
  mapCore.layers.pending.clearLayers();
  mapCore.reportMarkers = {};

  state.reports.forEach((r) => {
    if (r.status === 'rejected' || r.usedDefaultPoint) return; // chưa rõ vị trí: chỉ ở danh sách
    const lat = Number(r.lat), lng = Number(r.lng);
    if (!isFinite(lat) || !isFinite(lng)) return;
    const lvl = classify(Number(r.R) || 0);
    const kind = r.status === 'pending' ? 'pending' : lvl.key;
    const type = TYPES[r.type] || TYPES.khac;
    const marker = window.L.marker([lat, lng], {
      icon: pinIcon(kind, type.code, [13, 26]),
      title: (r.locationName || type.label) + ' — ' + STATUS[r.status],
      zIndexOffset: r.status === 'pending' ? 300 : 500,
    });
    marker.bindPopup(reportPopup(r), { maxWidth: 260 });
    marker.addTo(mapCore.layers![r.status === 'pending' ? 'pending' : 'verified']);
    mapCore.reportMarkers[r.id] = marker;
  });

  if (first) {
    const zoom = $('#mapZoom');
    if (zoom) zoom.textContent = String(map.getZoom());
    const coords = $('#mapCoords');
    if (coords) coords.textContent = fmtCoord(BASE.lat, BASE.lng);
  }
}

function setDraft(lat: number, lng: number, from = 'map') {
  if (!isFinite(lat) || !isFinite(lng)) return;
  state.draft = { lat, lng, from };
  const banner = $('#mapDraftBanner');
  if (banner) banner.hidden = false;
  const coords = $('#mapDraftCoords');
  if (coords) coords.textContent = fmtCoord(lat, lng);
  if (mapCore.main) {
    updateDraftMarker(mapCore.main);
    const mc = $('#mapCoords');
    if (mc) mc.textContent = fmtCoord(lat, lng);
  }
  if (mapCore.picker) updatePickerMarker();
  syncDraftToForm();
  renderShelters();
  populateRouteTo();
  if (from === 'map') toast('Đã chọn vị trí. Bấm <b>Dùng vị trí này</b> để chuyển sang biểu mẫu.', 'ok', 3200);
}

function updateDraftMarker(map: any) {
  if (!map || !state.draft) return;
  if (!mapCore.draftMarker) {
    mapCore.draftMarker = window.L.marker([state.draft.lat, state.draft.lng], {
      icon: window.L.divIcon({ className: 'draft-pin', html: '<div class="dp"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      zIndexOffset: 1200,
      interactive: false,
    }).addTo(map);
  } else {
    mapCore.draftMarker.setLatLng([state.draft.lat, state.draft.lng]);
  }
}

function clearDraft(keepForm = false) {
  state.draft = null;
  const banner = $('#mapDraftBanner');
  if (banner) banner.hidden = true;
  if (mapCore.draftMarker && mapCore.main) { mapCore.main.removeLayer(mapCore.draftMarker); mapCore.draftMarker = null; }
  if (mapCore.pickerMarker && mapCore.picker) { mapCore.picker.removeLayer(mapCore.pickerMarker); mapCore.pickerMarker = null; }
  renderShelters();
  if (!keepForm) {
    const lat = $<HTMLInputElement>('#rLat'), lng = $<HTMLInputElement>('#rLng');
    if (lat) lat.value = '';
    if (lng) lng.value = '';
    setGpsStatus('Đã xóa vị trí. Bấm bản đồ hoặc dùng GPS để chọn lại.', '');
    renderFormSummary();
  }
}

function syncDraftToForm() {
  if (!state.draft) return;
  const lat = $<HTMLInputElement>('#rLat'), lng = $<HTMLInputElement>('#rLng');
  const fmt = (v: number) => (state.draft!.from === 'manual' ? String(v) : v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')).replace('.', ',');
  if (lat && document.activeElement !== lat) lat.value = fmt(state.draft.lat);
  if (lng && document.activeElement !== lng) lng.value = fmt(state.draft.lng);
  setGpsStatus('Đã chọn vị trí ' + fmtCoord(state.draft.lat, state.draft.lng) + (state.draft.from === 'gps' ? ' từ GPS.' : state.draft.from === 'manual' ? ' (nhập tay).' : ' trên bản đồ.'), 'ok');
  renderFormSummary();
}

function setGpsStatus(text: string, tone: string) {
  const el = $('#gpsStatus');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-ok', tone === 'ok');
  el.classList.toggle('is-warn', tone === 'warn');
}

function initPickerMap() {
  if (!hasLeaflet() || mapCore.picker) {
    if (mapCore.picker) setTimeout(() => mapCore.picker.invalidateSize(), 120);
    return;
  }
  const host = $('#pickerMap');
  if (!host) return;
  try {
    const center = state.draft ? [state.draft.lat, state.draft.lng] : [BASE.lat, BASE.lng];
    const map = window.L.map(host, { zoomControl: true, scrollWheelZoom: false, minZoom: 8, maxZoom: 20 }).setView(center, 14);
    mapCore.picker = map;
    keepMapSized(map, host);
    makeTileLayer('street').addTo(map);
    map.on('click', (e: any) => {
      setDraft(e.latlng.lat, e.latlng.lng, 'picker');
      map.setView([e.latlng.lat, e.latlng.lng], Math.max(map.getZoom(), 14));
    });
    updatePickerMarker();
    setTimeout(() => map.invalidateSize(), 180);
    mapCore.pickerReady = true;
  } catch (err) {
    toast('Không tải được bản đồ chọn vị trí: ' + esc((err as Error).message), 'err');
  }
}

function updatePickerMarker() {
  const map = mapCore.picker;
  if (!map || !state.draft) return;
  if (!mapCore.pickerMarker) {
    mapCore.pickerMarker = window.L.marker([state.draft.lat, state.draft.lng], {
      icon: window.L.divIcon({ className: 'draft-pin', html: '<div class="dp"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      zIndexOffset: 900,
      draggable: true,
      title: 'Kéo để chỉnh vị trí chính xác',
    }).addTo(map);
    // Kéo ghim để chỉnh tay khi GPS chưa đạt sai số mong muốn.
    mapCore.pickerMarker.on('dragend', () => {
      const ll = mapCore.pickerMarker.getLatLng();
      setDraft(ll.lat, ll.lng, 'picker');
      setGpsStatus('Đã chỉnh tay vị trí: ' + fmtCoord(ll.lat, ll.lng) + '.', 'ok');
    });
  } else {
    mapCore.pickerMarker.setLatLng([state.draft.lat, state.draft.lng]);
  }
}

function switchBase(key: string) {
  mapCore.currentBase = key;
  $$('#baseSwitcher button').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-base') === key));
  if (mapCore.main) {
    if (mapCore.base) mapCore.main.removeLayer(mapCore.base);
    mapCore.base = makeTileLayer(key).addTo(mapCore.main);
  }
}

function toggleLayer(name: string, on: boolean) {
  const map = mapCore.main;
  if (!map || !mapCore.layers || !mapCore.layers[name]) return;
  if (on && !map.hasLayer(mapCore.layers[name])) map.addLayer(mapCore.layers[name]);
  if (!on && map.hasLayer(mapCore.layers[name])) map.removeLayer(mapCore.layers[name]);
}

function fitMap() {
  const map = mapCore.main;
  if (!map || !mapCore.layers) return;
  const bounds = window.L.latLngBounds([]);
  let added = 0;
  Object.keys(mapCore.layers).forEach((k) => {
    if (!map.hasLayer(mapCore.layers![k])) return;
    mapCore.layers![k].eachLayer((m: any) => { if (m.getLatLng) { bounds.extend(m.getLatLng()); added++; } });
  });
  if (added >= 2 && bounds.isValid()) map.fitBounds(bounds.pad(0.18), { maxZoom: 15 });
  else map.setView([BASE.lat, BASE.lng], 13);
}

function focusReportOnMap(id: string) {
  const r = state.reports.find((x) => x.id === id);
  if (!r) return;
  navigateTo('map');
  setMapView('field');
  setTimeout(() => {
    initMainMap();
    const map = mapCore.main;
    if (!map) return;
    map.invalidateSize();
    map.setView([Number(r.lat), Number(r.lng)], 16);
    const marker = mapCore.reportMarkers[id];
    if (marker) setTimeout(() => marker.openPopup(), 260);
  }, 180);
}

function toggleFullscreenMap() {
  const card = $('#mapCard');
  if (!card) return;
  const on = card.classList.toggle('is-fullscreen');
  document.body.classList.toggle('has-fullscreen-map', on);
  const btn = $('#mapFullscreenBtn');
  if (btn) btn.innerHTML = icon('i-fullscreen') + (on ? 'Thoát toàn màn hình' : 'Toàn màn hình');
  setTimeout(() => {
    if (mapCore.main) mapCore.main.invalidateSize();
    if (mapCore.picker) mapCore.picker.invalidateSize();
  }, 160);
}

/* ---------- Nearest safe place finder ---------- */
function shelterOrigin(): { lat: number; lng: number; label: string } {
  if (state.shelterOrigin) return state.shelterOrigin;
  if (state.draft) return { lat: state.draft.lat, lng: state.draft.lng, label: 'Tính từ điểm bạn đã chọn trên bản đồ' };
  return { lat: BASE.lat, lng: BASE.lng, label: 'Tính từ trạm Anh Sơn · bấm "Vị trí của tôi" để dùng GPS' };
}

function renderShelters() {
  const host = $('#shelterList');
  if (!host) return;
  const o = shelterOrigin();
  const sub = $('#shelterOrigin');
  if (sub) sub.textContent = o.label;
  const rows = SURVEY_POINTS
    .map((p) => ({ ...p, d: distanceM(o.lat, o.lng, p.lat, p.lng) }))
    .sort((a, b) => a.d - b.d);
  const shelters = rows.filter((p) => p.kind === 'shelter');
  const risks = rows.filter((p) => p.kind === 'risk' && p.d < 600);
  const html: string[] = [];
  if (risks.length) {
    html.push('<div class="shelter-warn">' + icon('i-warning') + '<span>Gần <b>' + esc(risks[0].name) + '</b> (' + fmtDistance(risks[0].d) +
      '). ' + esc(risks[0].note) + '</span></div>');
  }
  shelters.forEach((p, i) => {
    const dir = 'https://www.google.com/maps/dir/?api=1&origin=' + o.lat.toFixed(6) + ',' + o.lng.toFixed(6) +
      '&destination=' + p.lat + ',' + p.lng + '&travelmode=walking';
    html.push('<div class="shelter-item' + (i === 0 ? ' is-nearest' : '') + '">' +
      '<span class="sh-rank">' + (i + 1) + '</span>' +
      '<span class="sh-body"><b>' + esc(p.name) + '</b><span>' + esc(p.note) + '</span></span>' +
      '<span class="sh-side"><b>' + fmtDistance(p.d) + '</b>' +
      '<span class="sh-actions"><button type="button" class="btn btn-ghost btn-xs" data-fly-point="' + esc(p.id) + '">Xem</button>' +
      '<a class="btn btn-outline btn-xs" href="' + esc(dir) + '" target="_blank" rel="noopener">' + icon('i-nav') + 'Chỉ đường</a></span></span></div>');
  });
  host.innerHTML = html.join('');
}

function locateForShelters() {
  locatePrecise($<HTMLButtonElement>('#shelterGpsBtn'))
    .then((fix) => { if (mapCore.main) mapCore.main.setView([fix.lat, fix.lng], 15); })
    .catch((err) => toast(esc((err as Error).message), 'warn'));
}

function flyToSurveyPoint(id: string) {
  const p = SURVEY_POINTS.find((x) => x.id === id);
  if (!p || !mapCore.main) return;
  setMapView('field');
  mapCore.main.setView([p.lat, p.lng], 16);
  if (mapCore.layers) {
    mapCore.layers.survey.eachLayer((m: any) => {
      const ll = m.getLatLng && m.getLatLng();
      if (ll && Math.abs(ll.lat - p.lat) < 1e-6 && Math.abs(ll.lng - p.lng) < 1e-6) setTimeout(() => m.openPopup(), 250);
    });
  }
}

/* ---------- Windy ---------- */
function buildWindyUrl() {
  const params = [
    'lat=' + BASE.lat, 'lon=' + BASE.lng, 'detailLat=' + BASE.lat, 'detailLon=' + BASE.lng,
    'zoom=10', 'level=surface', 'overlay=' + encodeURIComponent(state.windyOverlay),
    'product=' + encodeURIComponent(state.windyProduct), 'menu=', 'message=', 'marker=true',
    'calendar=now', 'pressure=', 'type=map', 'location=coordinates', 'detail=',
    'metricWind=km%2Fh', 'metricTemp=%C2%B0C',
  ];
  if (state.windyOverlay === 'radar') params.push('radarRange=-1');
  return 'https://embed.windy.com/embed2.html?' + params.join('&');
}

function ensureWindy() {
  const frame = $<HTMLIFrameElement>('#windyFrame');
  if (!frame) return;
  const src = buildWindyUrl();
  if (frame.getAttribute('data-src') !== src) {
    frame.setAttribute('data-src', src);
    frame.src = src;
  }
  const open = $<HTMLAnchorElement>('#windyOpen');
  if (open) open.href = 'https://www.windy.com/' + BASE.lat + '/' + BASE.lng + '?rain,location,' + BASE.lat + ',' + BASE.lng + ',10';
}

function setMapView(view: string) {
  state.mapView = view === 'windy' ? 'windy' : view === 'google' && hasGoogleMapsKey() ? 'google' : 'field';
  const windy = state.mapView === 'windy';
  const google = state.mapView === 'google';
  if ($('#gmap')) $('#gmap')!.hidden = !google;
  if ($('#mapSearchRow')) $('#mapSearchRow')!.hidden = windy;
  if ($('#baseSwitcher')) $('#baseSwitcher')!.hidden = windy || google;
  $$('.map-switch-btn').forEach((b) => {
    const active = b.getAttribute('data-mapview') === state.mapView;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  if ($('#windyWrap')) $('#windyWrap')!.hidden = !windy;
  if ($('#windyToolbar')) $('#windyToolbar')!.hidden = !windy;
  if ($('#layerDock')) $('#layerDock')!.hidden = windy || google;
  $('#mapCard')?.classList.toggle('is-windy', windy);
  if ($('#mapHint')) $('#mapHint')!.hidden = windy;
  const live = $('#mapLiveLabel');
  if (live) live.textContent = windy ? 'Windy.com · thời tiết động' : google ? 'Google Maps · ảnh vệ tinh' : 'Bản đồ cộng đồng';
  if (windy) ensureWindy();
  else if (google) {
    ensureGoogleMap().catch((err) => {
      toast('Không mở được Google Maps: ' + esc((err as Error).message), 'warn', 5200);
      setMapView('field');
    });
  }
  else { initMainMap(); setTimeout(() => { if (mapCore.main) mapCore.main.invalidateSize(); }, 140); }
}

/* ================= 8. NAVIGATION (hash routes) & REPORT FORM ================= */
/** Every page of the app, addressed as #/<route>. */
const ROUTES = ['overview', 'map', 'forecast', 'community', 'assistant', 'reports', 'report', 'guide', 'method', 'account', 'admin', 'more'];
/** Old routes kept working (home-screen widget, notifications, shared links). */
const ROUTE_ALIASES: Record<string, string> = { feed: 'overview?tab=live', forum: 'community', hydro: 'overview?tab=hydro', rain: 'overview?tab=rain', flood: 'overview?tab=flood', tech: 'guide' };
/** Main navigation buttons (Alt+1…8). Sub-pages highlight their parent. */
const NAV_TABS = ['overview', 'map', 'forecast', 'community', 'assistant', 'reports', 'guide', 'admin'];
const NAV_PARENT: Record<string, string> = { report: 'reports', method: 'guide' };
const ROUTE_TITLES: Record<string, string> = {
  overview: 'Bảng tin', forecast: 'Dự báo & rủi ro', map: 'Bản đồ', community: 'Cộng đồng', assistant: 'Trợ lý AI', reports: 'Danh sách báo cáo',
  report: 'Gửi báo cáo', guide: 'Hướng dẫn', method: 'Phương pháp', account: 'Tài khoản', admin: 'Quản trị', more: 'Thêm',
};

function parseHash(): { route: string | null; params: URLSearchParams } {
  const raw = (location.hash || '').replace(/^#\/?/, '');
  let [path, query] = raw.split('?');
  if (ROUTE_ALIASES[path]) {
    const [p2, q2] = ROUTE_ALIASES[path].split('?');
    path = p2;
    query = [q2, query].filter(Boolean).join('&');
  }
  if (!path) return { route: 'overview', params: new URLSearchParams(query || '') };
  return { route: ROUTES.indexOf(path) >= 0 ? path : null, params: new URLSearchParams(query || '') };
}

function tabFromHash(): string {
  return parseHash().route || state.tab || 'overview';
}

function navigateTo(tab: string, params?: Record<string, string>) {
  if (ROUTE_ALIASES[tab]) {
    const [p2, q2] = ROUTE_ALIASES[tab].split('?');
    tab = p2;
    params = { ...Object.fromEntries(new URLSearchParams(q2 || '')), ...(params || {}) };
  }
  if (ROUTES.indexOf(tab) < 0) tab = 'overview';
  if (tab === 'admin' && state.authReady && !isUserAdmin()) {
    toast('Khu vực quản trị chỉ dành cho tài khoản Admin.', 'warn');
    tab = 'account';
  }
  const qs = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString() : '';
  const target = '#/' + tab + (qs ? '?' + qs : '');
  if (location.hash === target || (!qs && parseHash().route === tab && !location.hash.includes('?'))) activateTab(tab);
  else location.hash = target;
}

function activateTab(tab: string, skipScroll = false) {
  if (ROUTES.indexOf(tab) < 0) tab = 'overview';
  if (tab === 'admin' && !isUserAdmin()) {
    // Before Firebase Auth has answered we cannot know the role yet: show the
    // gate and re-check once auth is ready (deep links to #/admin used to
    // fall back to the overview forever).
    if (state.authReady) {
      tab = 'account';
      history.replaceState(null, '', '#/account');
    }
  }
  state.tab = tab;
  const navActive = NAV_PARENT[tab] || tab;
  ROUTES.forEach((t) => {
    const panel = $('#panel-' + t);
    if (panel) { const active = t === tab; panel.hidden = !active; panel.classList.toggle('is-active', active); }
  });
  NAV_TABS.forEach((t) => {
    const btn = $('#tab-' + t);
    if (!btn) return;
    const active = t === navActive;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
    if (active) revealTab(btn);
  });
  document.title = (ROUTE_TITLES[tab] || 'Tổng quan') + ' · Anh Sơn SafeMap';
  syncMobileNav(tab);
  renderHeaderAuth();
  const fab = $('#aiFab');
  if (fab) fab.hidden = tab === 'assistant' || tab === 'map' || tab === 'report';

  if (tab === 'map') {
    initMainMap();
    setMapView(state.mapView);
    renderShelters();
    setTimeout(() => { if (mapCore.main) mapCore.main.invalidateSize(); }, 180);
  } else if (tab === 'assistant') {
    initAiMap();
    refreshAiStatus();
    if (!matchMedia('(pointer: coarse), (max-width: 820px)').matches) setTimeout(() => $<HTMLTextAreaElement>('#aiInput')?.focus({ preventScroll: true }), 200);
  } else if (tab === 'report') {
    initPickerMap();
    if (state.draft) {
      syncDraftToForm();
      updatePickerMarker();
      if (mapCore.picker) mapCore.picker.setView([state.draft.lat, state.draft.lng], 14);
    }
    setTimeout(() => { if (mapCore.picker) mapCore.picker.invalidateSize(); }, 180);
    renderReportAuthGate();
    renderFormSummary();
  } else if (tab === 'method') {
    renderMethodTables();
  } else if (tab === 'reports') {
    const q = parseHash().params.get('q');
    if (q != null) {
      state.filters = { status: 'all', type: 'all', q };
      const input = $<HTMLInputElement>('#reportSearch');
      if (input) input.value = q;
      const typeSel = $<HTMLSelectElement>('#typeFilter');
      if (typeSel) typeSel.value = 'all';
    }
    renderReportList();
  } else if (tab === 'account') {
    renderAccountView();
  } else if (tab === 'admin') {
    renderAdmin();
  } else if (tab === 'forecast') {
    renderRiskViews();
    renderChart();
    renderSimControls();
  } else if (tab === 'community') {
    renderForum();
  } else if (tab === 'guide') {
    renderKit();
  } else if (tab === 'overview') {
    renderRiskViews();
    renderHotspots();
    renderHomeFeed();
    const params = parseHash().params;
    const sub = params.get('tab') as HubTab | null;
    setHubTab(sub && HUB_TABS.includes(sub) ? sub : state.hubTab, params);
  }
  // Instant jump (smooth scrolling made the new page appear mid-way while it animated).
  if (!skipScroll) window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
}

function initTabs() {
  const tablist = $('.tablist');
  if (tablist) {
    tablist.addEventListener('click', (e) => {
      const btn = (e.target as Element).closest('.tabbtn');
      if (btn) navigateTo(btn.getAttribute('data-tab') || 'overview');
    });
    // Arrow-key navigation between tabs (WAI-ARIA tabs pattern)
    tablist.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key !== 'ArrowRight' && ke.key !== 'ArrowLeft') return;
      const btns = $$<HTMLButtonElement>('.tabbtn').filter((b) => !b.hidden);
      const idx = btns.indexOf(document.activeElement as HTMLButtonElement);
      if (idx < 0) return;
      const next = btns[(idx + (ke.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length];
      next.focus();
      navigateTo(next.getAttribute('data-tab') || 'overview');
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-8]$/.test(e.key)) {
      const visible = NAV_TABS.filter((t) => { const b = $('#tab-' + t); return b && !b.hidden; });
      const target = visible[parseInt(e.key, 10) - 1];
      if (target) { e.preventDefault(); navigateTo(target); }
    }
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      e.preventDefault();
      navigateTo('reports');
      setTimeout(() => { const s = $<HTMLInputElement>('#reportSearch'); if (s) s.focus(); }, 160);
    }
  });
  window.addEventListener('hashchange', () => {
    // Non-route anchors such as the skip link (#main) must not change the page.
    const { route } = parseHash();
    if (route) activateTab(route, route === state.tab && route === 'overview');
  });
}

/* ---------- Bàn phím ảo trên điện thoại: ẩn thanh điều hướng dưới khi đang gõ ---------- */
function initKeyboardWatch() {
  // Android (adjustResize) thu nhỏ cả cửa sổ khi bàn phím mở, trình duyệt thì thu nhỏ visualViewport:
  // so với chiều cao lớn nhất đã thấy ở cùng bề rộng màn hình.
  let baseW = window.innerWidth, baseH = window.innerHeight;
  const vv = window.visualViewport;
  const isField = (el: Element | null) => !!el && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=button]):not([type=submit]),textarea');
  let timer = 0;
  const update = () => {
    if (window.innerWidth !== baseW) { baseW = window.innerWidth; baseH = window.innerHeight; }
    const h = vv ? Math.min(vv.height, window.innerHeight) : window.innerHeight;
    baseH = Math.max(baseH, window.innerHeight);
    const open = window.innerWidth <= 820 && (baseH - h > 140 || isField(document.activeElement));
    document.documentElement.classList.toggle('kb-open', open);
  };
  const later = () => { clearTimeout(timer); timer = window.setTimeout(update, 350); };
  vv?.addEventListener('resize', later);
  window.addEventListener('resize', later);
  // Chạm vào ô nhập: ẩn thanh dưới ngay. Rời ô nhập: chờ một chút mới hiện lại, để thao tác chạm
  // (vd. nút Gửi ở sát đáy) không bị thanh điều hướng vừa hiện ra "cướp" mất.
  document.addEventListener('focusin', (e) => { if (isField(e.target as Element)) update(); else later(); });
  document.addEventListener('focusout', later);
}

/* ---------- Chữ lớn & tương phản cao (người lớn tuổi) ---------- */
function applyLargeText(on: boolean) {
  document.documentElement.classList.toggle('large-text', on);
  const b = $('#largeTextBtn');
  if (b) { b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Tắt chữ lớn' : 'Bật chữ lớn, tương phản cao'; }
  $('#moreLargeText')?.setAttribute('aria-checked', String(on));
  try { localStorage.setItem('safemap.largeText', on ? '1' : '0'); } catch { /* bỏ qua */ }
  syncLayoutVars();
}
function initLargeText() {
  let on = false;
  try { on = localStorage.getItem('safemap.largeText') === '1'; } catch { /* bỏ qua */ }
  applyLargeText(on);
  $('#largeTextBtn')?.addEventListener('click', () => applyLargeText(!document.documentElement.classList.contains('large-text')));
  $('#moreLargeText')?.addEventListener('click', () => applyLargeText(!document.documentElement.classList.contains('large-text')));
}

function tickClock() {
  const now = new Date();
  const timeEl = $('#clockTime'), dateEl = $('#clockDate');
  try {
    if (timeEl) timeEl.textContent = now.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    if (dateEl) dateEl.textContent = now.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    if (timeEl) timeEl.textContent = now.toLocaleTimeString('vi-VN');
    if (dateEl) dateEl.textContent = now.toLocaleDateString('vi-VN');
  }
}

/** Online if the browser says so, or if data arrived from the network recently (navigator.onLine can lie in WebViews). */
function isOnline(): boolean {
  if (navigator.onLine !== false) return true;
  return state.firestoreStatus === 'live' && Date.now() - state.lastNetOk < 90_000;
}

function updateOnlineStatus() {
  const online = isOnline();
  const dot = $('#onlineDot'), text = $('#onlineText');
  if (dot) dot.className = 'dot ' + (online ? 'on' : 'off');
  if (text) text.textContent = online ? 'Trực tuyến' : 'Ngoại tuyến';
  renderDbStatus();
  const bar = $('#offlineBar');
  if (bar) bar.hidden = online;
}

function renderPendingBadges() {
  const n = countByStatus('pending');
  ['headerPending', 'navPending', 'mnavPending'].forEach((id) => {
    const el = $('#' + id);
    if (el) { el.textContent = String(n); el.hidden = n === 0; }
  });
  const pill = $('#formPendingPill');
  if (pill) pill.innerHTML = icon('i-clock') + n + ' chờ xác thực';
  const statPending = $('#statPending');
  if (statPending) statPending.textContent = String(n);
}

/* ---------- Report Form ---------- */
function selectedType() { const el = $<HTMLInputElement>('input[name="incident"]:checked'); return el ? el.value : ''; }
function selectedSeverity() { const el = $<HTMLInputElement>('input[name="severity"]:checked'); return (el ? el.value : 'medium') as 'low' | 'medium' | 'high'; }
function formTerrain() { const sel = $<HTMLSelectElement>('#terrainSelect'); const v = sel ? Number(sel.value) : NaN; return TERRAIN[v] ? v : 4; }

function renderFormSummary() {
  const terrainKey = formTerrain();
  const d = state.draft;
  const risk = computeRisk({ terrainClass: terrainKey, at: d && isValidLatLng(d.lat, d.lng) ? [d.lat, d.lng] : undefined, useDem: false });
  const lvl = risk.level;
  const set = (sel: string, val: string) => { const el = $(sel); if (el) el.textContent = val; };
  if (hasRealRain()) {
    set('#formRiskR', num(risk.R, 1));
    set('#formRiskLabel', lvl.label);
    set('#formRiskHint', 'Mưa 24h ' + num(risk.rain24, 1) + ' mm · địa hình ' + (TERRAIN[terrainKey] || TERRAIN[4]).label);
  } else {
    set('#formRiskR', '–');
    set('#formRiskLabel', 'CHƯA CÓ DỮ LIỆU');
    set('#formRiskHint', 'Chưa tải được dữ liệu mưa; báo cáo vẫn gửi được.');
  }
  const type = selectedType();
  set('#formSummaryType', type ? (TYPES[type] || TYPES.khac).label : 'Chưa chọn');
  set('#formSummarySeverity', SEVERITY[selectedSeverity()] || 'Trung bình');
  set('#formSummaryTerrain', (TERRAIN[terrainKey] || TERRAIN[4]).label + ' (W=' + (TERRAIN[terrainKey] || TERRAIN[4]).w + ')');
  const lat = $<HTMLInputElement>('#rLat'), lng = $<HTMLInputElement>('#rLng');
  const latV = lat ? parseCoord(lat.value) : NaN, lngV = lng ? parseCoord(lng.value) : NaN;
  if (isFinite(latV) && isFinite(lngV)) set('#formSummaryCoords', fmtCoord(latV, lngV));
  else if (state.draft) set('#formSummaryCoords', fmtCoord(state.draft.lat, state.draft.lng));
  else set('#formSummaryCoords', 'Chưa chọn — dùng trạm');
  const draftState = $('#reportDraftState');
  if (draftState) {
    const hasPoint = !!(state.draft || (isFinite(latV) && isFinite(lngV)));
    draftState.innerHTML = icon('i-pin') + (hasPoint ? 'Đã chọn vị trí' : 'Chưa chọn vị trí');
  }
}

/** Typed coordinates override any earlier map/GPS selection (previously ignored). */
function handleManualCoords() {
  const latV = parseCoord($<HTMLInputElement>('#rLat')?.value);
  const lngV = parseCoord($<HTMLInputElement>('#rLng')?.value);
  if (isFinite(latV) && isFinite(lngV) && Math.abs(latV) <= 90 && Math.abs(lngV) <= 180) {
    state.draft = { lat: latV, lng: lngV, from: 'manual' };
    if (mapCore.picker) { updatePickerMarker(); mapCore.picker.setView([latV, lngV], Math.max(mapCore.picker.getZoom(), 14)); }
    if (mapCore.main) updateDraftMarker(mapCore.main);
    setGpsStatus('Dùng tọa độ nhập tay ' + fmtCoord(latV, lngV) + '.', 'ok');
  } else if (state.draft && state.draft.from === 'manual') {
    state.draft = null;
    setGpsStatus('Tọa độ chưa hợp lệ (ví dụ 18,93250 và 105,07640).', 'warn');
  }
  renderFormSummary();
}

function getGps() {
  const btn = $<HTMLButtonElement>('#gpsBtn');
  if (!navigator.geolocation) {
    setGpsStatus('Trình duyệt không hỗ trợ GPS. Hãy chọn vị trí trên bản đồ.', 'warn');
    return;
  }
  const restore = () => {
    if (!btn) return;
    btn.disabled = false;
    btn.classList.remove('is-loading');
    btn.innerHTML = icon('i-gps') + 'Lấy vị trí GPS';
  };
  if (btn) { btn.disabled = true; btn.classList.add('is-loading'); btn.innerHTML = icon('i-gps', 'spin') + 'Đang định vị…'; }
  setGpsStatus('Đang dò GPS, giữ máy yên ở chỗ thoáng để đạt sai số ≤ ' + GPS_TARGET_M + ' m…', '');
  preciseLocate({
    onProgress: (f) => setGpsStatus('Đang dò GPS: sai số hiện tại ±' + num(f.accuracy, 1) + ' m (' + (f.averaged || 1) + ' lần đo, mục tiêu ≤ ' + GPS_TARGET_M + ' m)…', ''),
  }).then((fix) => {
    geoState.myFix = { ...fix, at: Date.now() };
    setDraft(fix.lat, fix.lng, 'gps');
    if (mapCore.picker) mapCore.picker.setView([fix.lat, fix.lng], 17);
    if (mapCore.main) { mapCore.main.setView([fix.lat, fix.lng], 16); updateDraftMarker(mapCore.main); }
    drawMyLocation(fix);
    const tone = fix.reachedTarget ? 'ok' : 'warn';
    setGpsStatus('Đã lấy vị trí ' + fmtCoord(fix.lat, fix.lng) + ' (sai số ±' + num(fix.accuracy, 1) + ' m, gộp ' + (fix.averaged || 1) + ' lần đo)' +
      (fix.reachedTarget ? ' — đạt chuẩn ≤ ' + GPS_TARGET_M + ' m.' : '. Chưa đạt ≤ ' + GPS_TARGET_M + ' m: hãy kéo ghim trên bản đồ nhỏ tới đúng chỗ, hoặc ra chỗ thoáng và bấm lại.'), tone);
    toast('Đã lấy vị trí GPS (±' + num(fix.accuracy, 1) + ' m).', tone === 'ok' ? 'ok' : 'warn');
  }).catch((err) => {
    const msg = (err as Error).message || 'Không xác định được vị trí GPS.';
    setGpsStatus(msg + ' Hãy chọn trực tiếp trên bản đồ.', 'warn');
    toast(esc(msg), 'warn', 4800);
  }).finally(restore);
}

function compressImageToDataUrl(file: File): Promise<{ dataUrl: string; width: number; height: number; bytes: number }> {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) { reject(new Error('Tệp không phải ảnh hợp lệ.')); return; }
    if (file.size > 15 * 1024 * 1024) { reject(new Error('Ảnh quá lớn (trên 15 MB).')); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        const scale = Math.min(1, CONFIG.photoMax / Math.max(w, h));
        const tw = Math.max(1, Math.round(w * scale)), th = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = tw; canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, tw, th);
        ctx.drawImage(img, 0, 0, tw, th);
        URL.revokeObjectURL(url);
        const dataUrl = canvas.toDataURL('image/jpeg', CONFIG.photoQuality);
        const bytes = Math.round((dataUrl.length * 3) / 4);
        resolve({ dataUrl, width: tw, height: th, bytes });
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Không đọc được tệp ảnh.')); };
    img.src = url;
  });
}

function setPhotoPreview(dataUrl: string | null, meta?: { width: number; height: number; bytes: number } | null) {
  const img = $<HTMLImageElement>('#photoPreview');
  const remove = $('#removePhoto');
  state.photoDataUrl = dataUrl;
  state.photoMeta = meta || null;
  if (!dataUrl) {
    if (img) { img.removeAttribute('src'); img.classList.remove('has-photo'); }
    if (remove) remove.hidden = true;
    return;
  }
  if (img) { img.src = dataUrl; img.classList.add('has-photo'); }
  if (remove) remove.hidden = false;
}

async function handlePhotoFile(file: File) {
  try {
    toast('Đang nén ảnh…', 'ok', 1800);
    const out = await compressImageToDataUrl(file);
    setPhotoPreview(out.dataUrl, { width: out.width, height: out.height, bytes: out.bytes });
    toast('Đã nén ảnh còn ~' + Math.round(out.bytes / 1024) + ' KB (' + out.width + '×' + out.height + ').', 'ok');
  } catch (err) {
    toast((err as Error).message || 'Không xử lý được ảnh.', 'err');
  } finally {
    const input = $<HTMLInputElement>('#photoInput');
    if (input) input.value = '';
  }
}

function formMessage(text: string, ok = false) {
  const el = $('#formMsg');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('ok', ok);
}

function resetReportForm(keepSuccess = false, skipNativeReset = false) {
  const form = $<HTMLFormElement>('#reportForm');
  if (form && !skipNativeReset) form.reset();
  setPhotoPreview(null);
  clearDraft(false);
  state.draft = null;
  const count = $('#descCount');
  if (count) count.textContent = '0';
  formMessage('');
  if (!keepSuccess && $('#formSuccess')) $('#formSuccess')!.hidden = true;
  const terrain = $<HTMLSelectElement>('#terrainSelect');
  if (terrain) terrain.value = '4';
  setGpsStatus('Bấm trên bản đồ nhỏ hoặc dùng GPS. Nếu bỏ trống, hệ thống dùng vị trí trạm quan trắc.', '');
  if (mapCore.picker) mapCore.picker.setView([BASE.lat, BASE.lng], 14);
  renderFormSummary();
}

async function submitReport(e: Event) {
  e.preventDefault();
  if (!state.user) {
    formMessage('Vui lòng đăng nhập trong tab Tài khoản trước khi gửi báo cáo.');
    navigateTo('account');
    return;
  }
  const btn = $<HTMLButtonElement>('#submitBtn');
  if (btn && btn.disabled) return;
  formMessage('');
  if ($('#formSuccess')) $('#formSuccess')!.hidden = true;

  const type = selectedType();
  if (!type) { formMessage('Vui lòng chọn loại sự cố ở bước 2.'); return; }
  const desc = ($<HTMLTextAreaElement>('#descInput')?.value || '').trim();
  if (desc.length < 10) { formMessage('Vui lòng mô tả hiện trường ít nhất 10 ký tự.'); return; }
  const consent = $<HTMLInputElement>('#consentCheck');
  if (consent && !consent.checked) { formMessage('Vui lòng đánh dấu xác nhận thông tin trung thực.'); return; }

  const latInput = parseCoord($<HTMLInputElement>('#rLat')?.value);
  const lngInput = parseCoord($<HTMLInputElement>('#rLng')?.value);
  let lat: number, lng: number, usedDefault = false;
  if (state.draft && isFinite(state.draft.lat) && isFinite(state.draft.lng)) {
    lat = state.draft.lat; lng = state.draft.lng;
  } else if (isFinite(latInput) && isFinite(lngInput)) {
    lat = latInput; lng = lngInput;
  } else {
    // Không âm thầm dùng tọa độ trạm (báo cáo kiểm thử F4): yêu cầu chọn vị trí, hoặc gửi kèm nhãn rõ ràng.
    const pick = await confirmDialog({
      title: 'Chưa có vị trí sự cố',
      text: 'Chưa lấy được GPS và chưa chọn điểm trên bản đồ. Hãy bấm “Chọn trên bản đồ” hoặc “Lấy vị trí GPS”. ' +
        'Nếu vẫn gửi, báo cáo được đánh dấu “Chưa rõ vị trí”, không hiện như một điểm trên bản đồ và không làm tăng chỉ số rủi ro.',
      okLabel: 'Vẫn gửi (chưa rõ vị trí)',
      cancelLabel: 'Chọn vị trí',
      safe: true,
    });
    if (!pick) { formMessage('Hãy chọn vị trí sự cố trên bản đồ hoặc lấy vị trí GPS.'); return; }
    lat = BASE.lat; lng = BASE.lng; usedDefault = true;
  }

  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) { formMessage('Tọa độ không hợp lệ.'); return; }

  // Duplicate warning: same incident type within ~200 m during the last 24 h.
  const cutoff = Date.now() - CONFIG.communityWindowMs;
  const dup = state.reports.find((r) => r.status !== 'rejected' && r.type === type &&
    new Date(r.createdAt).getTime() >= cutoff &&
    distanceM(lat, lng, Number(r.lat), Number(r.lng)) <= CONFIG.duplicateRadiusM);
  if (dup) {
    const go = await confirmDialog({
      title: 'Có thể trùng báo cáo đã có',
      text: 'Đã có báo cáo "' + (dup.locationName || TYPES[dup.type]?.label || '') + '" (' + dup.code + ', ' + timeAgo(dup.createdAt) +
        ') cùng loại, cách khoảng ' + fmtDistance(distanceM(lat, lng, Number(dup.lat), Number(dup.lng))) + '. Vẫn gửi báo cáo mới?',
      okLabel: 'Vẫn gửi',
      safe: true,
    });
    if (!go) return;
  }

  const terrainKey = formTerrain();
  const phone = ($<HTMLInputElement>('#reporterPhone')?.value || '').trim().slice(0, 20);
  const reporterName = ($<HTMLInputElement>('#reporterName')?.value || state.user.displayName || '').trim().slice(0, 60);
  if (btn) { btn.disabled = true; btn.innerHTML = icon('i-refresh', 'spin') + 'Đang gửi…'; }

  try {
    const now = new Date();
    const realRain = hasRealRain();
    // Không có mưa thật: không dùng số liệu minh họa — R chỉ gồm phần cộng đồng (mưa = 0), ghi rõ nguồn 'none'.
    const risk = computeRisk({ terrainClass: terrainKey, at: [lat, lng], useDem: false, ...(realRain ? {} : { rain: scenarioRain(0, 0, 0) }) });
    const report: HazardReport = {
      id: uid('rep'),
      code: makeCode(now),
      authorUid: state.user.uid,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      locationName: ($<HTMLInputElement>('#locationName')?.value || '').trim().slice(0, 80),
      type,
      terrain: Number(terrainKey) || 4,
      severity: selectedSeverity(),
      desc: desc.slice(0, 500),
      reporterName: '', // tên & SĐT lưu riêng trong reportContacts/{id} (chỉ tác giả và admin đọc)
      reporterPhone: '',
      status: 'pending',
      R: risk.R,
      wRain: risk.wRain,
      wTerrain: risk.wTerrain,
      wCommunity: risk.wCommunity,
      rFlood: risk.flood.R,
      rSlide: risk.slide.R,
      riskModel: risk.model,
      rainTotal: risk.rain24,
      rainMax: risk.maxIntensity,
      weatherAt: realRain && state.weather ? state.weather.fetchedAt : null,
      weatherSource: realRain && state.weather ? state.weather.source : 'none',
      photoDataUrl: state.photoDataUrl,
      photoBytes: state.photoMeta?.bytes || null,
      photoWidth: state.photoMeta?.width || null,
      photoHeight: state.photoMeta?.height || null,
      demo: false,
      source: 'community',
      usedDefaultPoint: usedDefault,
      verifiedAt: null,
      verifiedBy: null,
      rejectedAt: null,
      rejectReason: '',
    };

    // Firestore giữ thao tác ghi trong hàng đợi khi mất mạng; không bắt người dùng chờ vô hạn.
    const savePromise = saveReportToFirestore(report);
    savePromise.catch(() => { /* xử lý bên dưới */ });
    const queued = await Promise.race([
      savePromise.then(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), navigator.onLine === false ? 400 : 9000)),
    ]);
    const afterSave = async () => {
      if (phone || reporterName) {
        await saveReportContact(report.id, state.user!.uid, phone, reporterName).catch(() => {
          toast('Báo cáo đã lưu nhưng chưa lưu được tên/số điện thoại (kiểm tra Firestore Rules).', 'warn');
        });
      }
      await logAudit('submit', 'Gửi báo cáo ' + report.code + ' · ' + (report.locationName || fmtCoord(lat, lng)), report.id);
    };
    if (queued) {
      savePromise
        .then(() => { toast('Báo cáo <b>' + esc(report.code) + '</b> đã được gửi lên máy chủ.', 'ok', 6000); return afterSave(); })
        .catch((err) => toast('Không gửi được báo cáo ' + esc(report.code) + ': ' + esc((err as Error).message), 'err', 9000));
    } else {
      await afterSave();
    }

    if ($('#formSuccess')) {
      $('#formSuccess')!.hidden = false;
      $('#successTitle')!.textContent = (queued ? 'Đã lưu tạm báo cáo ' : 'Đã gửi báo cáo ') + report.code;
      $('#successText')!.textContent = queued
        ? 'Mạng đang yếu hoặc mất kết nối. Báo cáo đã lưu trên máy này và sẽ tự gửi khi có mạng (kể cả khi tắt rồi mở lại ứng dụng). Nếu khẩn cấp, bấm “Gửi qua SMS” bên dưới.'
        : 'Dữ liệu đã đồng bộ thời gian thực trên mọi thiết bị. Trạng thái: Chờ xác thực.';
    }
    const smsBtn = $<HTMLButtonElement>('#successSmsBtn');
    if (smsBtn) smsBtn.hidden = !queued;
    if (queued) {
      lastQueuedSms = reportSmsText() + '\nMã: ' + report.code;
      toast('Đã lưu tạm <b>' + esc(report.code) + '</b>, sẽ tự gửi khi có mạng.', 'warn', 4000);
      resetReportForm(true);
      return;
    }
    toast('Đã lưu báo cáo <b>' + esc(report.code) + '</b>.', 'ok', 5000);
    resetReportForm(true);
  } catch (err) {
    formMessage('Không lưu được báo cáo: ' + (err as Error).message);
    toast('Không gửi được: ' + esc((err as Error).message), 'err');
  } finally {
    if (btn) {
      btn.disabled = !state.user;
      btn.innerHTML = icon('i-pin') + 'Gửi báo cáo &amp; ghim lên bản đồ';
    }
  }
}

/* ---------- Gửi báo cáo qua SMS khi mất mạng (sóng điện thoại thường còn khi mất 3G/4G) ---------- */
let lastQueuedSms = '';

function reportSmsText(): string {
  const type = selectedType();
  const t = type ? (TYPES[type] || TYPES.khac).label : 'Sự cố';
  const latIn = parseCoord($<HTMLInputElement>('#rLat')?.value || ''), lngIn = parseCoord($<HTMLInputElement>('#rLng')?.value || '');
  const pt = state.draft && isValidLatLng(state.draft.lat, state.draft.lng) ? state.draft
    : isValidLatLng(latIn, lngIn) ? { lat: latIn, lng: lngIn } : null;
  const place = ($<HTMLInputElement>('#locationName')?.value || '').trim();
  const desc = ($<HTMLTextAreaElement>('#descInput')?.value || '').trim().replace(/\s+/g, ' ').slice(0, 220);
  return ['[SafeMap Anh Sơn] ' + t + ' · mức ' + (SEVERITY[selectedSeverity()] || 'trung bình').toLowerCase(),
    place ? 'Tại: ' + place : '',
    pt ? 'Tọa độ: ' + pt.lat.toFixed(5) + ',' + pt.lng.toFixed(5) + ' https://maps.google.com/?q=' + pt.lat.toFixed(5) + ',' + pt.lng.toFixed(5) : 'Tọa độ: chưa xác định',
    desc].filter(Boolean).join('\n');
}

/** Mở ứng dụng tin nhắn với nội dung soạn sẵn; người dùng tự chọn người nhận (trưởng thôn, cán bộ xã…). */
function openReportSms(text?: string) {
  const body = text || reportSmsText();
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  window.location.href = 'sms:' + (ios ? '&' : '?') + 'body=' + encodeURIComponent(body);
}

/* ================= 9. REPORT LIST ================= */
function filteredReports() {
  const f = state.filters;
  const q = foldVi((f.q || '').trim());
  return state.reports.filter((r) => {
    if (f.status !== 'all' && r.status !== f.status) return false;
    if (f.type !== 'all' && r.type !== f.type) return false;
    if (q) {
      const hay = foldVi([r.code, r.locationName, r.desc, r.reporterName, (TYPES[r.type] || TYPES.khac).label, STATUS[r.status]].join(' '));
      if (!q.split(/\s+/).every((w) => hay.indexOf(w) >= 0)) return false;
    }
    return true;
  });
}

function statusBadge(status: string) {
  const ico = status === 'verified' ? 'i-check-circle' : status === 'rejected' ? 'i-x' : 'i-clock';
  return '<span class="status-badge ' + esc(status) + '">' + icon(ico) + esc(STATUS[status] || status) + '</span>';
}

function reportItemHtml(r: HazardReport) {
  const type = TYPES[r.type] || TYPES.khac;
  const isOwner = !!(state.user && r.authorUid === state.user.uid);
  const canDelete = isUserAdmin() || isOwner;
  let mainActions = '';
  if (r.photoDataUrl) {
    mainActions += '<button type="button" class="icon-btn" data-act="photo" data-id="' + esc(r.id) + '" title="Xem ảnh">' + icon('i-camera') + '</button>';
  }
  mainActions += '<button type="button" class="icon-btn" data-act="locate" data-id="' + esc(r.id) + '" title="Xem trên bản đồ">' + icon('i-pin') + '</button>';
  mainActions += '<button type="button" class="icon-btn" data-act="copy" data-id="' + esc(r.id) + '" title="Sao chép liên kết báo cáo">' + icon('i-copy') + '</button>';
  if (isUserAdmin()) {
    mainActions += '<button type="button" class="icon-btn" data-act="phone" data-id="' + esc(r.id) + '" title="Xem số điện thoại người gửi">' + icon('i-phone') + '</button>';
  }
  if (isUserAdmin() && r.status === 'pending') {
    mainActions += '<button type="button" class="icon-btn" data-act="verify" data-id="' + esc(r.id) + '" title="Xác thực">' + icon('i-check') + '</button>' +
      '<button type="button" class="icon-btn danger" data-act="reject" data-id="' + esc(r.id) + '" title="Từ chối">' + icon('i-x') + '</button>';
  }
  if (canDelete) {
    mainActions += '<button type="button" class="icon-btn danger" data-act="delete" data-id="' + esc(r.id) + '" title="Xóa báo cáo">' + icon('i-trash') + '</button>';
  }

  return '<article class="report-item ' + (r.status === 'rejected' ? 'is-rejected' : '') + '">' +
    '<div class="report-thumb">' +
    (r.photoDataUrl ? '<img src="' + esc(r.photoDataUrl) + '" alt="Ảnh hiện trường" loading="lazy">' : icon(type.icon)) +
    '<span class="rt-r">' + num(Number(r.R) || 0, 1) + '</span></div>' +
    '<div class="report-main">' +
    '<div class="report-title"><b>' + esc(r.locationName || type.label) + '</b><span class="code">' + esc(r.code || '') + '</span>' +
    (r.demo ? '<span class="pill pill-demo">Mẫu</span>' : '') +
    (isOwner ? '<span class="pill pill-info">Của bạn</span>' : '') + '</div>' +
    '<p class="report-desc">' + esc(r.desc || 'Không có mô tả.') + '</p>' +
    '<div class="report-meta">' +
    '<span>' + icon(type.icon) + esc(type.short) + '</span>' +
    '<span>' + icon('i-mountain') + esc((TERRAIN[Number(r.terrain)] || TERRAIN[4]).label) + '</span>' +
    '<span>' + icon('i-warning') + esc(SEVERITY[r.severity] || 'Trung bình') + '</span>' +
    '<span>' + icon('i-pin') + esc(fmtCoord(Number(r.lat), Number(r.lng))) + '</span>' +
    '<span>' + icon('i-clock') + esc(timeAgo(r.createdAt)) + '</span>' +
    '</div></div>' +
    '<div class="report-side">' + statusBadge(r.status) +
    '<div class="report-actions">' + mainActions + '</div></div></article>';
}

function renderReportList() {
  const list = filteredReports();
  const total = state.reports.length;
  const pending = countByStatus('pending');
  const verified = countByStatus('verified');
  const rejected = countByStatus('rejected');

  const set = (sel: string, val: string | number) => { const el = $(sel); if (el) el.textContent = String(val); };
  set('#statTotal', total);
  set('#statPending', pending);
  set('#statVerified', verifiedWithinWindow().length);
  set('#statRejected', rejected);
  set('#countAll', total);
  set('#countPending', pending);
  set('#countVerified', verified);
  set('#countRejected', rejected);
  if ($('#printDate')) $('#printDate')!.textContent = new Date().toLocaleDateString('vi-VN');

  $$('.status-tab').forEach((b) => {
    const active = b.getAttribute('data-status') === state.filters.status;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  const host = $('#reportList');
  if (!host) return;
  if (state.reportsLoading) {
    host.innerHTML = '<div style="padding:16px" class="skeleton-stack"><div class="skeleton-card"></div><div class="skeleton-card"></div></div>';
    return;
  }

  const shown = list.slice(0, state.listLimit);
  if (!list.length) {
    host.innerHTML = '<div class="report-empty"><span class="re-ico">' + icon('i-search') + '</span>' +
      '<b>Chưa có báo cáo phù hợp</b><span>Thử đổi bộ lọc hoặc gửi báo cáo mới.</span></div>';
  } else {
    host.innerHTML = shown.map(reportItemHtml).join('');
  }
  set('#listCount', 'Đang hiển thị ' + shown.length + ' / ' + list.length + ' báo cáo');
  const more = $('#loadMore');
  if (more) more.hidden = shown.length >= list.length;
}

async function handleReportAction(btn: Element) {
  const act = btn.getAttribute('data-act');
  const id = btn.getAttribute('data-id');
  const r = state.reports.find((x) => x.id === id);
  if (!r) return;
  if (act === 'photo') {
    if (r.photoDataUrl) openPhotoDialog(r.photoDataUrl, r.locationName + ' · ' + fmtDateTime(r.createdAt));
  } else if (act === 'locate') {
    focusReportOnMap(r.id);
  } else if (act === 'copy') {
    const link = location.origin + location.pathname + '#/reports?q=' + encodeURIComponent(r.code);
    try {
      await navigator.clipboard.writeText(link);
      toast('Đã sao chép liên kết báo cáo <b>' + esc(r.code) + '</b>.', 'ok');
    } catch {
      window.prompt('Sao chép liên kết báo cáo:', link);
    }
  } else if (act === 'phone') {
    try {
      const c = await getReportContact(r.id);
      const phone = c?.phone || r.reporterPhone;
      const name = c?.name || r.reporterName;
      if (phone) toast('Người gửi ' + esc(r.code) + (name ? ' (' + esc(name) + ')' : '') + ': <a href="tel:' + esc(phone) + '"><b>' + esc(phone) + '</b></a>', 'ok', 9000);
      else toast('Người gửi' + (name ? ' ' + esc(name) : '') + ' không để lại số điện thoại.', 'warn');
    } catch (err) {
      toast('Không đọc được số điện thoại: ' + esc((err as Error).message), 'err');
    }
  } else if (act === 'verify') {
    await verifyReport(r);
  } else if (act === 'reject') {
    openRejectDialog(r);
  } else if (act === 'delete') {
    await deleteReport(r);
  }
}

/* ================= 10. ADMIN & DATA TOOLS ================= */
const AUDIT_LABELS: Record<string, string> = {
  submit: 'Gửi báo cáo', verify: 'Xác thực', reject: 'Từ chối', delete: 'Xóa báo cáo',
  export: 'Xuất dữ liệu', 'demo-seed': 'Tạo dữ liệu mẫu', 'demo-clear': 'Xóa dữ liệu mẫu',
  'live-post': 'Phát tin trực tiếp', 'profile-save': 'Cập nhật hồ sơ an toàn', 'kit-save': 'Cập nhật túi sơ tán',
};

function renderAdmin() {
  const gate = $('#adminGate');
  const panel = $('#adminPanel');
  const admin = isUserAdmin();

  if (gate) gate.hidden = admin;
  if (panel) panel.hidden = !admin;

  const pill = $('#adminStatusPill');
  if (pill) {
    pill.className = 'pill ' + (admin ? 'pill-safe' : 'pill-watch');
    pill.innerHTML = icon(admin ? 'i-unlock' : 'i-lock') + (admin ? 'Quyền Quản trị (Admin)' : 'Chỉ dành cho Quản trị viên');
  }
  const verifyAllBtn = $<HTMLButtonElement>('#verifyAllBtn');
  if (verifyAllBtn) verifyAllBtn.disabled = !admin;

  renderDbStatus();
  if (admin) {
    renderAdminStats();
    renderPendingList();
    renderAdminAudit();
    renderDbHealth();
  }
}

function renderAdminStats() {
  const set = (sel: string, val: number) => { const el = $(sel); if (el) el.textContent = String(val); };
  set('#adminStatPending', countByStatus('pending'));
  set('#adminStatVerified', countByStatus('verified'));
  set('#adminStatRejected', countByStatus('rejected'));
  set('#adminStatPhotos', state.reports.filter((r) => !!r.photoDataUrl).length);
}

function renderPendingList() {
  const host = $('#pendingList');
  if (!host) return;
  const list = pendingReports();
  const admin = isUserAdmin();
  if (!list.length) {
    host.innerHTML = '<div class="pending-empty">' + icon('i-check-circle') + '<div>Hàng đợi kiểm duyệt đang trống.</div></div>';
    return;
  }
  host.innerHTML = list.map((r) => {
    const type = TYPES[r.type] || TYPES.khac;
    const isOwner = !!(state.user && r.authorUid === state.user.uid);
    const lvl = classify(Number(r.R) || 0);
    const sev = SEVERITY[r.severity] || '';
    const id = esc(r.id);
    const b = (act: string, cls: string, ic: string, label: string) =>
      '<button class="btn ' + cls + ' btn-xs" type="button" data-act="' + act + '" data-id="' + id + '">' + icon(ic) + label + '</button>';
    return '<div class="pending-item">' +
      '<div class="pi-main">' +
      '<div class="pi-head"><b>' + esc(r.locationName || type.label) + '</b><span class="code">' + esc(r.code) + '</span>' +
      (r.demo ? '<span class="pill pill-demo">Mẫu</span>' : '') +
      '<span class="pi-score">R <span class="status-badge ' + lvl.key + '">' + num(Number(r.R) || 0, 1) + '</span></span></div>' +
      '<p class="pi-desc">' + esc(r.desc) + '</p>' +
      '<div class="pi-meta"><span>' + icon(type.icon) + esc(type.label) + '</span>' +
      (sev ? '<span>' + icon('i-warning') + 'Mức độ: ' + esc(sev) + '</span>' : '') +
      '<span>' + icon('i-pin') + num(Number(r.lat) || 0, 4) + ', ' + num(Number(r.lng) || 0, 4) + '</span>' +
      '<span>' + icon('i-clock') + esc(timeAgo(r.createdAt)) + '</span></div></div>' +
      '<div class="pi-actions">' +
      (r.photoDataUrl ? b('photo', 'btn-ghost', 'i-camera', 'Xem ảnh') : '') +
      (admin ? b('locate', 'btn-ghost', 'i-map', 'Bản đồ') : '') +
      (admin ? b('phone', 'btn-ghost', 'i-phone', 'SĐT') : '') +
      '<span class="pi-spacer"></span>' +
      (admin ? b('reject', 'btn-outline', 'i-x', 'Từ chối') : '') +
      (admin ? b('verify', 'btn-primary', 'i-check', 'Xác thực') : '') +
      ((admin || isOwner) ? b('delete', 'btn-ghost', 'i-trash', 'Xóa') : '') +
      '</div></div>';
  }).join('');
}

function renderAdminAudit() {
  const host = $('#adminAuditList');
  if (!host) return;
  if (!state.audit.length) {
    host.innerHTML = '<div class="audit-empty">Chưa có nhật ký nào.</div>';
    return;
  }
  host.innerHTML = '<ul class="audit-list">' + state.audit.slice(0, 10).map((a) => {
    const cls = a.action === 'verify' ? 'verify' : a.action === 'reject' || a.action === 'delete' ? 'reject' : '';
    return '<li class="audit-item"><span class="audit-dot ' + cls + '"></span>' +
      '<span class="audit-body"><b>' + esc(AUDIT_LABELS[a.action] || a.action) + '</b>' +
      '<span>' + esc(a.detail) + '</span>' +
      '<span>' + esc(fmtDateTime(a.ts)) + ' · ' + esc(a.actor) + '</span></span></li>';
  }).join('') + '</ul>';
}

function renderDbHealth() {
  const fb = getFirebaseStatus();
  const set = (sel: string, val: string) => { const el = $(sel); if (el) el.textContent = val; };
  set('#dbName', fb.projectId);
  set('#dbMode', 'Cloud Firestore');
  set('#dbReports', String(state.reports.length));
  set('#dbPhotos', String(state.reports.filter((r) => !!r.photoDataUrl).length));
  set('#dbBytes', String(state.liveFeed.length) + ' tin live');
  set('#dbPersist', fb.appCheck === 'enabled' ? 'App Check: Bật' : 'App Check: Chờ key');
  const pill = $('#dbModePill');
  if (pill) pill.textContent = state.firestoreStatus === 'live' ? 'Realtime Live' : 'Kiểm tra';
}

async function verifyReport(r: HazardReport) {
  if (!isUserAdmin()) { toast('Chỉ tài khoản có role "admin" trong Firestore mới được xác thực báo cáo.', 'warn'); return; }
  const now = new Date().toISOString();
  try {
    await updateReportStatusInFirestore(r.id, {
      status: 'verified',
      verifiedAt: now,
      verifiedBy: state.user?.uid || 'admin',
      rejectedAt: null,
      rejectReason: '',
      updatedAt: now,
    });
    await logAudit('verify', 'Xác thực báo cáo ' + r.code, r.id);
    toast('Đã xác thực báo cáo <b>' + esc(r.code) + '</b>.', 'ok');
  } catch (err) {
    toast('Lỗi xác thực (kiểm tra Firestore Rules): ' + esc((err as Error).message), 'err');
  }
}

function openRejectDialog(r: HazardReport) {
  if (!isUserAdmin()) { toast('Chỉ tài khoản admin mới được từ chối báo cáo.', 'warn'); return; }
  state.rejectTarget = r;
  const reason = $<HTMLTextAreaElement>('#rejectReason');
  if (reason) reason.value = '';
  const dlg = $<HTMLDialogElement>('#rejectDialog');
  if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
}

async function submitReject(e: Event) {
  e.preventDefault();
  const r = state.rejectTarget;
  const reason = ($<HTMLTextAreaElement>('#rejectReason')?.value || '').trim();
  if (!r) return;
  if (reason.length < 8) {
    if ($('#rejectMsg')) $('#rejectMsg')!.textContent = 'Vui lòng nhập lý do từ chối (ít nhất 8 ký tự).';
    return;
  }
  const dlg = $<HTMLDialogElement>('#rejectDialog');
  if (dlg && dlg.open) dlg.close();
  state.rejectTarget = null;
  const now = new Date().toISOString();
  try {
    await updateReportStatusInFirestore(r.id, {
      status: 'rejected',
      rejectedAt: now,
      rejectReason: reason.slice(0, 240),
      verifiedAt: null,
      updatedAt: now,
    });
    await logAudit('reject', 'Từ chối ' + r.code + ': ' + reason, r.id);
    toast('Đã từ chối báo cáo.', 'ok');
  } catch (err) {
    toast('Không từ chối được: ' + esc((err as Error).message), 'err');
  }
}

async function verifyAllPending() {
  if (!isUserAdmin()) { toast('Cần quyền Admin trong Firestore để xác thực hàng loạt.', 'warn'); return; }
  const list = pendingReports();
  if (!list.length) { toast('Không có báo cáo chờ xác thực.', 'warn'); return; }
  const ok = await confirmDialog({ title: 'Xác thực tất cả', text: 'Xác thực ' + list.length + ' báo cáo đang chờ?', okLabel: 'Xác thực', safe: true });
  if (!ok) return;
  const now = new Date().toISOString();
  let done = 0;
  try {
    for (const r of list) {
      await updateReportStatusInFirestore(r.id, { status: 'verified', verifiedAt: now, verifiedBy: state.user?.uid || 'admin', rejectedAt: null, rejectReason: '', updatedAt: now });
      done++;
    }
    toast('Đã xác thực ' + done + ' báo cáo.', 'ok');
  } catch (err) {
    toast('Đã xác thực ' + done + '/' + list.length + ' báo cáo, lỗi: ' + esc((err as Error).message), 'err');
  }
  if (done) await logAudit('verify', 'Xác thực hàng loạt ' + done + ' báo cáo', 'batch');
}

async function deleteReport(r: HazardReport) {
  const isOwner = !!(state.user && r.authorUid === state.user.uid);
  if (!isOwner && !isUserAdmin()) { toast('Bạn chỉ có thể xóa báo cáo do chính bạn tạo.', 'warn'); return; }
  const ok = await confirmDialog({ title: 'Xóa báo cáo khỏi Firestore', text: 'Xóa vĩnh viễn báo cáo ' + r.code + '?', okLabel: 'Xóa vĩnh viễn' });
  if (!ok) return;
  try {
    await deleteReportFromFirestore(r.id);
    await deleteReportContact(r.id);
    await logAudit('delete', 'Xóa báo cáo ' + r.code, r.id);
    toast('Đã xóa báo cáo khỏi Firestore.', 'ok');
  } catch (err) {
    toast('Không xóa được: ' + esc((err as Error).message), 'err');
  }
}

async function seedDemo() {
  if (!state.user || !isUserAdmin()) { toast('Chỉ Admin mới được tạo dữ liệu mẫu.', 'warn'); return; }
  const existing = new Set(state.reports.filter((r) => r.demo).map((r) => r.type + '|' + r.locationName));
  let added = 0;
  try {
    for (const d of DEMO_REPORTS) {
      if (existing.has(d.type + '|' + d.locationName)) continue;
      const created = new Date(Date.now() - d.hoursAgo * 3600 * 1000);
      const risk = computeRisk({ terrainClass: d.terrain, at: [d.lat, d.lng], useDem: false });
      const report: HazardReport = {
        id: uid('demo'),
        code: makeCode(created),
        authorUid: state.user.uid,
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
        rFlood: risk.flood.R,
        rSlide: risk.slide.R,
        riskModel: risk.model,
        rainTotal: risk.rain24,
        rainMax: risk.maxIntensity,
        weatherAt: state.weather ? state.weather.fetchedAt : null,
        weatherSource: state.weather ? state.weather.source : 'fallback',
        photoDataUrl: null,
        demo: true,
        source: 'demo',
        usedDefaultPoint: false,
        verifiedAt: d.status === 'verified' ? created.toISOString() : null,
        verifiedBy: d.status === 'verified' ? 'demo' : null,
        rejectedAt: d.status === 'rejected' ? created.toISOString() : null,
        rejectReason: d.status === 'rejected' ? 'Dữ liệu mẫu minh họa.' : '',
      };
      await saveReportToFirestore(report);
      added++;
    }
    await logAudit('demo-seed', 'Tạo ' + added + ' báo cáo mẫu trên Firestore', 'demo');
    toast(added ? 'Đã thêm ' + added + ' báo cáo mẫu vào Cloud Firestore.' : 'Dữ liệu mẫu đã tồn tại.', 'ok');
  } catch (err) {
    toast('Không tạo được dữ liệu mẫu: ' + esc((err as Error).message), 'err');
  }
}

async function clearDemoData() {
  if (!isUserAdmin()) { toast('Chỉ Admin mới được xóa dữ liệu mẫu.', 'warn'); return; }
  const demos = state.reports.filter((r) => r.demo && (isUserAdmin() || r.authorUid === state.user?.uid));
  if (!demos.length) { toast('Không có dữ liệu mẫu thuộc quyền xóa của bạn.', 'warn'); return; }
  const ok = await confirmDialog({ title: 'Xóa dữ liệu mẫu', text: 'Xóa ' + demos.length + ' báo cáo mẫu khỏi Firestore?', okLabel: 'Xóa dữ liệu mẫu' });
  if (!ok) return;
  let done = 0;
  try {
    for (const r of demos) { await deleteReportFromFirestore(r.id); done++; }
    toast('Đã xóa ' + done + ' báo cáo mẫu.', 'ok');
  } catch (err) {
    toast('Đã xóa ' + done + '/' + demos.length + ', lỗi: ' + esc((err as Error).message), 'err');
  }
  if (done) await logAudit('demo-clear', 'Xóa ' + done + ' báo cáo mẫu', 'demo');
}

function downloadText(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportJson() {
  if (!isUserAdmin()) { toast('Chỉ Admin mới được xuất dữ liệu.', 'warn'); return; }
  const payload = {
    format: 'anhson-safemap-firestore-export',
    exportedAt: new Date().toISOString(),
    reports: state.reports,
    liveAnnouncements: state.liveFeed,
  };
  downloadText(JSON.stringify(payload, null, 2), 'anhson-safemap-' + new Date().toISOString().slice(0, 10) + '.json', 'application/json;charset=utf-8');
  logAudit('export', 'Xuất JSON ' + state.reports.length + ' báo cáo', 'backup');
  toast('Đã xuất JSON dữ liệu Firestore.', 'ok');
}

function exportCsv() {
  if (!isUserAdmin()) { toast('Chỉ Admin mới được xuất dữ liệu.', 'warn'); return; }
  const csvCell = (v: unknown) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['Mã', 'Thời gian', 'Vĩ độ', 'Kinh độ', 'Địa điểm', 'Loại', 'Mức độ', 'Địa hình', 'R', 'Mưa 24h (mm)', 'Trạng thái', 'Lý do từ chối', 'Người gửi', 'Mô tả'];
  const lines = [head.map(csvCell).join(',')];
  state.reports.forEach((r) => {
    lines.push([r.code, fmtDateTime(r.createdAt), r.lat, r.lng, r.locationName, (TYPES[r.type] || TYPES.khac).label,
      SEVERITY[r.severity] || r.severity, (TERRAIN[Number(r.terrain)] || TERRAIN[4]).label, r.R, r.rainTotal,
      STATUS[r.status] || r.status, r.rejectReason, r.reporterName, r.desc].map(csvCell).join(','));
  });
  downloadText('\ufeff' + lines.join('\r\n'), 'anhson-bao-cao-' + new Date().toISOString().slice(0, 10) + '.csv', 'text/csv;charset=utf-8');
  logAudit('export', 'Xuất CSV ' + state.reports.length + ' báo cáo', 'backup');
  toast('Đã xuất CSV.', 'ok');
}

/* ================= 10b. EVACUATION KIT CHECKLIST ================= */
function renderKit() {
  const host = $('#kitList');
  if (!host) return;
  const done = new Set(state.kit);
  host.innerHTML = KIT_ITEMS.map((it) =>
    '<label class="kit-item' + (done.has(it.key) ? ' is-done' : '') + '"><input type="checkbox" data-kit="' + esc(it.key) + '"' +
    (done.has(it.key) ? ' checked' : '') + '><span>' + esc(it.label) + '</span></label>'
  ).join('');
  const n = KIT_ITEMS.filter((it) => done.has(it.key)).length;
  const prog = $('#kitProgress');
  if (prog) {
    prog.textContent = n + '/' + KIT_ITEMS.length;
    prog.className = 'pill ' + (n === KIT_ITEMS.length ? 'pill-safe' : n >= KIT_ITEMS.length / 2 ? 'pill-watch' : 'pill-danger');
  }
  const bar = $<HTMLElement>('#kitBar');
  if (bar) bar.style.width = Math.round((n / KIT_ITEMS.length) * 100) + '%';
  const hint = $('#kitHint');
  if (hint) {
    hint.textContent = !state.user
      ? 'Đánh dấu những thứ đã chuẩn bị. Đăng nhập và lưu hồ sơ an toàn để giữ lại tiến độ trên mọi thiết bị.'
      : !state.memberProfile
        ? 'Hãy lưu "Hồ sơ an toàn" trong trang Tài khoản một lần để tiến độ này được lưu lại.'
        : 'Tiến độ được lưu tự động vào hồ sơ an toàn riêng tư của bạn.';
  }
}

function toggleKitItem(key: string, on: boolean) {
  const set = new Set(state.kit);
  if (on) set.add(key); else set.delete(key);
  state.kit = KIT_ITEMS.map((x) => x.key).filter((k) => set.has(k));
  renderKit();
  if (!state.user || !state.memberProfile) return;
  if (kitSaveTimer) clearTimeout(kitSaveTimer);
  const uidNow = state.user.uid;
  kitSaveTimer = setTimeout(() => {
    saveEvacuationChecklist(uidNow, state.kit)
      .then(() => logAudit('kit-save', 'Túi sơ tán ' + state.kit.length + '/' + KIT_ITEMS.length, uidNow))
      .catch((err) => toast('Không lưu được tiến độ túi sơ tán: ' + esc((err as Error).message), 'err'));
  }, 700);
}

/* ================= 11. EVENT BINDINGS & REAL-TIME BOOT ================= */
function renderSimControls() {
  const rain = $<HTMLInputElement>('#simRain'), intensity = $<HTMLInputElement>('#simIntensity'), terrain = $<HTMLSelectElement>('#simTerrain');
  if (rain) rain.value = String(state.sim.rain);
  if (intensity) intensity.value = String(state.sim.intensity);
  if (terrain) terrain.value = String(state.sim.terrain);
  if ($('#simRainOut')) $('#simRainOut')!.textContent = state.sim.rain + ' mm';
  if ($('#simIntensityOut')) $('#simIntensityOut')!.textContent = state.sim.intensity + ' mm/h';
  const enable = $<HTMLInputElement>('#simEnable');
  if (enable) enable.checked = state.sim.on;
  const statePill = $('#simState');
  if (statePill) statePill.textContent = state.sim.on ? 'Đang mô phỏng' : 'Đang dùng dự báo';
  if ($('.sim-card')) $('.sim-card')!.classList.toggle('is-active', state.sim.on);
  if ($('#simBadge')) $('#simBadge')!.hidden = !state.sim.on;
}

function attachEvents() {
  $('#refreshWeather')?.addEventListener('click', () => initWeather(true));
  $('#areaTerrain')?.addEventListener('change', (e) => {
    const v = Number((e.target as HTMLSelectElement).value);
    state.areaTerrain = TERRAIN[v] ? v : 7;
    renderRiskViews();
  });
  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);
  window.addEventListener('resize', () => { if (mapCore.main) mapCore.main.invalidateSize(); if (mapCore.picker) mapCore.picker.invalidateSize(); });

  /* Auth tabs & forms */
  $$('.auth-tab').forEach((b) => {
    b.addEventListener('click', () => setAuthTab((b.getAttribute('data-authtab') as 'login' | 'signup') || 'login'));
  });

  $('#loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $<HTMLButtonElement>('#loginSubmitBtn');
    const email = $<HTMLInputElement>('#loginEmail')?.value || '';
    const password = $<HTMLInputElement>('#loginPassword')?.value || '';
    showInlineAlert('#authFormMsg', '');
    if (btn) { btn.disabled = true; btn.innerHTML = icon('i-refresh', 'spin') + 'Đang đăng nhập…'; }
    try {
      await signInWithEmail({ email, password });
      toast('Đăng nhập thành công!', 'ok');
      const next = parseHash().params.get('next');
      if (next && ROUTES.indexOf(next) >= 0) setTimeout(() => navigateTo(next), 300);
    } catch (err) {
      showInlineAlert('#authFormMsg', (err as Error).message, 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = icon('i-unlock') + 'Đăng nhập'; }
    }
  });

  $('#signupForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $<HTMLButtonElement>('#signupSubmitBtn');
    const displayName = $<HTMLInputElement>('#signupName')?.value || '';
    const email = $<HTMLInputElement>('#signupEmail')?.value || '';
    const password = $<HTMLInputElement>('#signupPassword')?.value || '';
    const password2 = $<HTMLInputElement>('#signupPassword2')?.value || '';
    if (password !== password2) {
      showInlineAlert('#authFormMsg', 'Hai mật khẩu chưa khớp. Hãy nhập lại cho giống nhau.', 'err');
      $<HTMLInputElement>('#signupPassword2')?.focus();
      return;
    }
    const safetyGoal = $<HTMLInputElement>('#signupGoal')?.value || '';
    const homeArea = $<HTMLInputElement>('#signupArea')?.value || '';
    showInlineAlert('#authFormMsg', '');
    if (btn) { btn.disabled = true; btn.innerHTML = icon('i-refresh', 'spin') + 'Đang tạo tài khoản…'; }
    try {
      await signUpWithEmail({ email, password, displayName, safetyGoal, homeArea });
      toast('Đăng ký thành công!', 'ok', 4000);
    } catch (err) {
      showInlineAlert('#authFormMsg', (err as Error).message, 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = icon('i-shield') + 'Tạo tài khoản &amp; Bắt đầu'; }
    }
  });

  $('#dashLogoutBtn')?.addEventListener('click', handleSignOut);

  /* Protected Member Safety Profile Form */
  $('#memberProfileForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return;
    const btn = $<HTMLButtonElement>('#mpSaveBtn');
    const displayName = $<HTMLInputElement>('#mpDisplayName')?.value || '';
    const communeZone = $<HTMLInputElement>('#mpZone')?.value || '';
    const preparednessLevel = ($<HTMLSelectElement>('#mpPlan')?.value || 'co-ban') as MemberSafetyProfile['preparednessLevel'];
    const terrainType = (Number($<HTMLSelectElement>('#mpTerrain')?.value) || 7) as 2 | 4 | 7 | 9;
    const alertGoal = $<HTMLInputElement>('#mpGoal')?.value || '';
    const preferredCheckWindow = $<HTMLInputElement>('#mpWindow')?.value || '';
    const householdCount = Number($<HTMLInputElement>('#mpHousehold')?.value) || 1;
    const notes = $<HTMLTextAreaElement>('#mpNotes')?.value || '';

    showInlineAlert('#memberProfileMsg', '');
    if (displayName.trim().length < 2 || communeZone.trim().length < 2) {
      showInlineAlert('#memberProfileMsg', 'Vui lòng nhập đầy đủ Tên hiển thị và Khu vực sinh sống.', 'err');
      return;
    }
    if (btn) { btn.disabled = true; btn.innerHTML = icon('i-refresh', 'spin') + 'Đang lưu…'; }
    try {
      await saveMemberSafetyProfile(
        state.user.uid,
        { displayName, communeZone, preparednessLevel, terrainType, alertGoal, preferredCheckWindow, householdCount, notes },
        !state.memberProfile
      );
      state.areaTerrain = terrainType;
      renderRiskViews();
      await logAudit('profile-save', 'Cập nhật hồ sơ an toàn tại ' + communeZone, state.user.uid);
      showInlineAlert('#memberProfileMsg', 'Đã lưu hồ sơ.', 'ok');
      toast('Đã lưu hồ sơ an toàn.', 'ok');
    } catch (err) {
      showInlineAlert('#memberProfileMsg', 'Lỗi khi lưu: ' + (err as Error).message, 'err');
      toast('Không lưu được hồ sơ.', 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = icon('i-check') + 'Lưu hồ sơ'; }
    }
  });

  /* Real-time Live Feed Form & Actions */
  $('#liveComposeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) { navigateTo('account'); return; }
    const btn = $<HTMLButtonElement>('#liveSubmitBtn');
    const zone = ($<HTMLInputElement>('#liveZone')?.value || '').trim() || 'Anh Sơn';
    const level = ($<HTMLSelectElement>('#liveLevel')?.value || 'watch') as 'safe' | 'watch' | 'danger';
    const msgEl = $<HTMLTextAreaElement>('#liveMessage');
    const message = (msgEl?.value || '').trim();
    if (message.length < 5) {
      showInlineAlert('#liveFormMsg', 'Nội dung tin trực tiếp cần ít nhất 5 ký tự.', 'err');
      return;
    }
    showInlineAlert('#liveFormMsg', '');
    if (btn) { btn.disabled = true; btn.innerHTML = icon('i-refresh', 'spin') + 'Đang phát tin…'; }
    try {
      if (state.editingLiveId) {
        const queued = await awaitOrQueue(updateLiveAnnouncement(state.editingLiveId, { message, level }), 'Tin cập nhật');
        state.editingLiveId = null;
        if (!queued) toast('Đã cập nhật tin trực tiếp theo thời gian thực.', 'ok');
      } else {
        const queued = await awaitOrQueue(publishLiveAnnouncement({
          authorUid: state.user.uid,
          authorName: state.memberProfile?.displayName || state.user.displayName || state.user.email || 'Thành viên',
          zone,
          level,
          message,
        }), 'Tin trực tiếp');
        if (!queued) {
          await logAudit('live-post', 'Phát tin trực tiếp tại ' + zone, 'live');
          toast('Đã phát tin.', 'ok');
        }
      }
      if (msgEl) msgEl.value = '';
      if ($('#liveCancelEditBtn')) $('#liveCancelEditBtn')!.hidden = true;
    } catch (err) {
      showInlineAlert('#liveFormMsg', 'Lỗi: ' + (err as Error).message, 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = icon('i-send') + (state.editingLiveId ? 'Cập nhật tin' : 'Phát tin trực tiếp'); }
    }
  });

  $('#liveCancelEditBtn')?.addEventListener('click', () => {
    state.editingLiveId = null;
    if ($<HTMLTextAreaElement>('#liveMessage')) $<HTMLTextAreaElement>('#liveMessage')!.value = '';
    if ($('#liveCancelEditBtn')) $('#liveCancelEditBtn')!.hidden = true;
    if ($('#liveSubmitBtn')) $('#liveSubmitBtn')!.innerHTML = icon('i-send') + 'Phát tin trực tiếp';
  });

  $('#liveFeedList')?.addEventListener('click', async (e) => {
    const editBtn = (e.target as Element).closest('[data-live-edit]');
    if (editBtn) {
      const id = editBtn.getAttribute('data-live-edit');
      const item = state.liveFeed.find((x) => x.id === id);
      if (!item) return;
      state.editingLiveId = item.id;
      if ($<HTMLInputElement>('#liveZone')) $<HTMLInputElement>('#liveZone')!.value = item.zone;
      if ($<HTMLSelectElement>('#liveLevel')) $<HTMLSelectElement>('#liveLevel')!.value = item.level;
      if ($<HTMLTextAreaElement>('#liveMessage')) { $<HTMLTextAreaElement>('#liveMessage')!.value = item.message; $<HTMLTextAreaElement>('#liveMessage')!.focus(); }
      if ($('#liveCancelEditBtn')) $('#liveCancelEditBtn')!.hidden = false;
      if ($('#liveSubmitBtn')) $('#liveSubmitBtn')!.innerHTML = icon('i-check') + 'Cập nhật tin';
      return;
    }
    const delBtn = (e.target as Element).closest('[data-live-del]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-live-del');
      if (!id) return;
      const ok = await confirmDialog({ title: 'Xóa tin trực tiếp', text: 'Xóa bản tin này?', okLabel: 'Xóa' });
      if (!ok) return;
      try {
        await deleteLiveAnnouncement(id);
        toast('Đã xóa tin trực tiếp.', 'ok');
      } catch (err) {
        toast('Không xóa được: ' + esc((err as Error).message), 'err');
      }
    }
  });

  /* Live feed filter & notifications */
  $('#feedFilter')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-level]');
    if (!b) return;
    state.feedFilter = (b.getAttribute('data-level') || 'all') as typeof state.feedFilter;
    renderLiveFeed();
  });
  $('#notifyToggle')?.addEventListener('click', toggleNotify);

  /* Home hotspots → focus on map */
  $('#hotspotList')?.addEventListener('click', (e) => {
    const a = (e.target as Element).closest('[data-focus-report]');
    if (!a) return;
    e.preventDefault();
    focusReportOnMap(a.getAttribute('data-focus-report') || '');
  });

  /* Shelters */
  $('#shelterGpsBtn')?.addEventListener('click', locateForShelters);
  $('#shelterList')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-fly-point]');
    if (b) flyToSurveyPoint(b.getAttribute('data-fly-point') || '');
  });

  /* Evacuation kit */
  $('#kitList')?.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (input && input.matches('[data-kit]')) toggleKitItem(input.getAttribute('data-kit') || '', input.checked);
  });

  /* Back to top (was a link to the overview page) */
  $('#toTop')?.addEventListener('click', (e) => {
    e.preventDefault();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  attachV45Events();

  /* Simulation */
  $('#simEnable')?.addEventListener('change', (e) => {
    state.sim.on = (e.target as HTMLInputElement).checked;
    renderSimControls(); renderRiskViews();
  });
  $('#simRain')?.addEventListener('input', (e) => {
    state.sim.rain = Number((e.target as HTMLInputElement).value);
    renderSimControls(); renderRiskViews();
  });
  $('#simIntensity')?.addEventListener('input', (e) => {
    state.sim.intensity = Number((e.target as HTMLInputElement).value);
    renderSimControls(); renderRiskViews();
  });
  $('#simTerrain')?.addEventListener('change', (e) => {
    state.sim.terrain = Number((e.target as HTMLSelectElement).value) || 7;
    renderSimControls(); renderRiskViews();
  });
  $('.sim-presets')?.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest('[data-preset]');
    if (!btn) return;
    const map: Record<string, [number, number]> = { light: [20, 3], medium: [120, 25], heavy: [180, 40], extreme: [280, 58] };
    const vals = map[btn.getAttribute('data-preset') || 'medium'] || map.medium;
    state.sim.rain = vals[0]; state.sim.intensity = vals[1]; state.sim.on = true;
    $$('.sim-presets button').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderSimControls(); renderRiskViews();
  });
  $('#simReset')?.addEventListener('click', () => {
    state.sim = { on: false, rain: 120, intensity: 25, terrain: 7 };
    renderSimControls(); renderRiskViews();
  });

  /* Map & Windy */
  $$('.map-switch-btn').forEach((b) => b.addEventListener('click', () => setMapView(b.getAttribute('data-mapview') || 'field')));
  $$('#baseSwitcher button').forEach((b) => b.addEventListener('click', () => switchBase(b.getAttribute('data-base') || 'street')));
  $$('#windyLayers button').forEach((b) => b.addEventListener('click', () => {
    state.windyOverlay = b.getAttribute('data-overlay') || 'rain';
    $$('#windyLayers button').forEach((x) => x.classList.toggle('is-active', x === b));
    if (state.mapView === 'windy') ensureWindy();
  }));
  $('#windyProduct')?.addEventListener('change', (e) => {
    state.windyProduct = (e.target as HTMLSelectElement).value || 'ecmwf';
    if (state.mapView === 'windy') ensureWindy();
  });
  $('#mapFitBtn')?.addEventListener('click', fitMap);
  $('#mapFullscreenBtn')?.addEventListener('click', toggleFullscreenMap);
  $('#layerDock')?.addEventListener('change', (e) => {
    const input = (e.target as Element).closest('input[data-layer]') as HTMLInputElement | null;
    if (input) toggleLayer(input.getAttribute('data-layer') || '', input.checked);
  });
  $('#useDraftBtn')?.addEventListener('click', syncDraftToForm);
  $('#clearDraftBtn')?.addEventListener('click', () => clearDraft(false));
  $('#mapHotspotList')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-fly-report]');
    if (b) focusReportOnMap(b.getAttribute('data-fly-report') || '');
  });

  /* Report Form */
  const form = $('#reportForm');
  if (form) {
    form.addEventListener('submit', submitReport);
    form.addEventListener('reset', () => setTimeout(() => resetReportForm(true, true), 0));
    form.addEventListener('change', (e) => {
      if ((e.target as Element).matches('input[name="incident"],input[name="severity"],#terrainSelect')) renderFormSummary();
    });
    form.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key === 'Enter' && (ke.ctrlKey || ke.metaKey)) {
        e.preventDefault();
        (form as HTMLFormElement).requestSubmit();
      }
    });
  }
  ['#rLat', '#rLng'].forEach((sel) => $(sel)?.addEventListener('input', handleManualCoords));
  $('#gpsBtn')?.addEventListener('click', getGps);
  $('#clearPointBtn')?.addEventListener('click', () => clearDraft(false));
  $('#photoInput')?.addEventListener('change', (e) => {
    const inp = e.target as HTMLInputElement;
    if (inp.files && inp.files[0]) handlePhotoFile(inp.files[0]);
  });
  $('#removePhoto')?.addEventListener('click', () => setPhotoPreview(null));
  $('#descInput')?.addEventListener('input', (e) => {
    if ($('#descCount')) $('#descCount')!.textContent = String((e.target as HTMLTextAreaElement).value.length);
  });
  $('#successMapBtn')?.addEventListener('click', () => navigateTo('map'));
  $('#successNewBtn')?.addEventListener('click', () => resetReportForm(false));
  $('#smsReportBtn')?.addEventListener('click', () => openReportSms());
  $('#successSmsBtn')?.addEventListener('click', () => openReportSms(lastQueuedSms));

  /* Reports List */
  $('.status-tabs')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-status]');
    if (!b) return;
    state.filters.status = b.getAttribute('data-status') || 'all';
    state.listLimit = CONFIG.pageSize;
    renderReportList();
  });
  $('#typeFilter')?.addEventListener('change', (e) => {
    state.filters.type = (e.target as HTMLSelectElement).value;
    state.listLimit = CONFIG.pageSize;
    renderReportList();
  });
  $('#reportSearch')?.addEventListener('input', (e) => {
    state.filters.q = (e.target as HTMLInputElement).value;
    state.listLimit = CONFIG.pageSize;
    renderReportList();
  });
  $('#loadMore')?.addEventListener('click', () => { state.listLimit += CONFIG.pageSize; renderReportList(); });
  $('#reportList')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-act]');
    if (b) handleReportAction(b);
  });
  ['#printBtn', '#printBtn2'].forEach((sel) => $(sel)?.addEventListener('click', () => window.print()));

  /* Admin & Data Tools */
  $('#verifyAllBtn')?.addEventListener('click', verifyAllPending);
  $('#pendingList')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-act]');
    if (b) handleReportAction(b);
  });
  $('#rejectForm')?.addEventListener('submit', submitReject);
  $('.reject-quick')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-reason]');
    if (b && $<HTMLTextAreaElement>('#rejectReason')) $<HTMLTextAreaElement>('#rejectReason')!.value = b.getAttribute('data-reason') || '';
  });
  $('#exportJson')?.addEventListener('click', exportJson);
  $('#exportCsv')?.addEventListener('click', exportCsv);
  $('#seedDemo')?.addEventListener('click', seedDemo);
  $('#clearDemo')?.addEventListener('click', clearDemoData);
  $('#refreshWeatherCache')?.addEventListener('click', () => initWeather(true));

  /* Dialogs */
  $('#confirmCancel')?.addEventListener('click', () => settleConfirm(false));
  $('#confirmOk')?.addEventListener('click', () => settleConfirm(true));
  $$('[data-close]').forEach((b) => {
    b.addEventListener('click', () => {
      const dlg = b.closest('dialog') as HTMLDialogElement | null;
      if (dlg && dlg.open) dlg.close();
      if (dlg && dlg.id === 'rejectDialog') state.rejectTarget = null;
    });
  });
}

function startFirestoreStreams() {
  if (!isFirebaseConfigured) {
    state.firestoreStatus = 'unconfigured';
    state.reportsLoading = false;
    state.liveFeedLoading = false;
    state.liveFeedError = 'Chưa cấu hình biến môi trường VITE_FIREBASE_* trong .env.local.';
    state.authReady = true; // nothing to wait for: show the login button instead of a spinner forever
    renderHeaderAuth();
    renderReportAuthGate();
    renderAccountView();
    renderDbStatus();
    renderLiveFeed();
    renderReportList();
    renderHotspots();
    return;
  }

  // 1. Real-time community reports stream
  subscribeReports(
    (reports) => {
      state.reports = reports;
      state.reportsLoading = false;
      state.firestoreStatus = 'live';
      state.lastNetOk = Date.now();
      updateOnlineStatus();
      renderHotNews();
      renderDbStatus();
      renderMapLayers();
      renderHotspots();
      renderRiskViews();
      renderReportList();
      renderPendingBadges();
      renderAdminStats();
      renderPendingList();
      renderDbHealth();
      renderMyContributions();
    },
    (err) => {
      state.reportsLoading = false;
      state.firestoreStatus = 'error';
      renderDbStatus();
      toast('Lỗi đồng bộ báo cáo: ' + esc(err.message), 'err');
    }
  );

  // 2. Real-time Live Announcements / Field Check-ins stream (YouTube 2-tab demo feature)
  subscribeLiveAnnouncements(
    (items) => {
      state.liveFeed = items;
      state.liveFeedLoading = false;
      state.liveFeedError = '';
      state.liveFeedSyncedAt = new Date().toISOString();
      state.firestoreStatus = 'live';
      detectNewDangerPosts(items);
      renderDbStatus();
      renderLiveFeed();
      renderMyContributions();
      renderDbHealth();
    },
    (err) => {
      state.liveFeedLoading = false;
      state.liveFeedError = err.message;
      renderLiveFeed();
    }
  );

  startV45Streams();

  // 3. Firebase Auth persistence listener
  subscribeAuthState((user) => {
    state.authReady = true;
    state.user = user;

    if (unsubMemberProfile) { unsubMemberProfile(); unsubMemberProfile = null; }
    if (unsubUserProfile) { unsubUserProfile(); unsubUserProfile = null; }
    if (unsubAudit) { unsubAudit(); unsubAudit = null; }
    if (ensureProfileTimer) { clearTimeout(ensureProfileTimer); ensureProfileTimer = null; }
    state.userProfile = null;
    state.memberProfile = null;
    state.audit = [];

    if (!user) {
      state.memberProfileLoading = false;
      renderAfterAuthChange();
      return;
    }

    state.memberProfileLoading = true;
    renderAfterAuthChange();

    // users/{uid} — realtime, so the role shows up as soon as sign-up finishes writing it.
    adminClaim = false;
    user.getIdTokenResult()
      .then((t) => {
        const claim = t.claims.admin === true;
        if (claim !== adminClaim && state.user && state.user.uid === user.uid) { adminClaim = claim; renderAfterAuthChange(); }
      })
      .catch(() => { /* ngoại tuyến: dùng role trong hồ sơ */ });
    let firstUserSnap = true;
    unsubUserProfile = subscribeUserProfile(
      user.uid,
      (profile) => {
        const wasAdmin = isUserAdmin();
        state.userProfile = profile;
        if (profile && mayBecomeAdmin(user, adminClaim) && profile.role !== 'admin') {
          ensureUserProfile(user, adminClaim).catch(() => { /* rules may forbid; stays member */ });
        }
        if (!profile && firstUserSnap) {
          // Give sign-up a moment to create the document, then create it ourselves if still missing.
          ensureProfileTimer = setTimeout(() => {
            if (state.user && state.user.uid === user.uid && !state.userProfile) {
              ensureUserProfile(user, adminClaim).catch((err) => console.warn('[SafeMap] ensureUserProfile:', err));
            }
          }, 4000);
        }
        firstUserSnap = false;
        if (isUserAdmin() && !unsubAudit) {
          startAuditStream();
        } else if (!isUserAdmin() && unsubAudit) {
          unsubAudit(); unsubAudit = null; state.audit = [];
        }
        if (wasAdmin !== isUserAdmin()) renderMapLayers();
        renderAfterAuthChange();
      },
      (err) => console.warn('[SafeMap] users/{uid} listener:', err.message)
    );

    unsubMemberProfile = subscribeMemberSafetyProfile(
      user.uid,
      (profile) => {
        state.memberProfile = profile;
        state.memberProfileLoading = false;
        if (profile && TERRAIN[profile.terrainType]) {
          state.areaTerrain = profile.terrainType;
          renderRiskViews();
        }
        if (profile && profile.checklist) state.kit = profile.checklist.slice();
        renderHeaderAuth();
        renderAccountView();
        renderLiveFeed();
        renderKit();
      },
      () => {
        state.memberProfileLoading = false;
        renderAccountView();
      }
    );
  });
}

/**
 * Admin-only audit stream. The role can appear first from the local cache
 * (pending write right after sign-up) before the server has committed it, so
 * the first attempt may be rejected by the rules: retry a few times.
 */
function startAuditStream(attempt = 0) {
  if (unsubAudit || !isUserAdmin()) return;
  unsubAudit = subscribeAuditLogs(
    (logs) => { state.audit = logs; renderAdminAudit(); },
    (err) => {
      unsubAudit = null;
      if (attempt < 5) setTimeout(() => startAuditStream(attempt + 1), 1500 * (attempt + 1));
      else console.warn('[SafeMap] audit stream:', err.message);
    }
  );
}

/** Re-render everything that depends on who is signed in. */
function renderAfterAuthChange() {
  renderHeaderAuth();
  if (!state.user) newAiChat();
  if (state.tab === 'assistant') refreshAiStatus();
  renderReportAuthGate();
  renderAccountView();
  renderLiveFeed();
  renderReportList();
  renderAdmin();
  renderKit();
  renderForum();
  renderAdminPublish();
  // A deep link such as #/admin is resolved once the role is known.
  const route = parseHash().route;
  if (route && (route === 'admin' || state.tab === 'admin')) activateTab(route, true);
}


/* ================= 18. ĐỊNH VỊ CHÍNH XÁC, TÌM ĐƯỜNG AN TOÀN & TRỢ LÝ AI ================= */
type Pt = { lat: number; lng: number; label: string };
type PointKind = 'danger' | 'shelter' | 'place' | 'me';
type TravelMode = 'driving' | 'walking';

const geoState = {
  place: null as PlaceResult | null,
  placeResults: [] as PlaceResult[],
  myFix: null as (PreciseFix & { at: number; manual?: boolean }) | null,
  pickMe: false,
  searchSeq: 0,
  routeMode: 'driving' as TravelMode,
  routes: new Map<string, { route: RouteOption; from: Pt; to: Pt; mode: TravelMode; plan: string[] }>(),
  routeSeq: 0,
  lastDraw: null as null | { points: Array<Pt & { kind?: PointKind }>; routeIds: string[]; highlight?: string },
};
const overlays = {
  main: null as any, ai: null as any, aiMap: null as any,
  meMain: null as any, meAi: null as any,
  gmap: null as any, gm: null as any, gBase: [] as any[], gResult: [] as any[],
};

function foldVi(s: string) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
}

/** Điểm nguy hiểm dùng để chấm điểm tuyến đường: báo cáo 72 giờ (trừ bị từ chối) + điểm khảo sát nguy cơ. */
function currentHazards(): Hazard[] {
  const now = Date.now();
  const sevW: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const out: Hazard[] = [];
  state.reports.forEach((r) => {
    if (r.status === 'rejected') return;
    const t = new Date(r.createdAt).getTime();
    if (!isFinite(t) || now - t > 72 * 3600e3) return;
    const lat = Number(r.lat), lng = Number(r.lng);
    if (!isValidLatLng(lat, lng)) return;
    const type = TYPES[r.type] || TYPES.khac;
    out.push({
      lat, lng,
      name: r.locationName ? r.locationName + ' (' + type.short.toLowerCase() + ')' : type.label + ' · ' + (r.code || ''),
      weight: (sevW[r.severity] || 1) * (r.status === 'verified' ? 1 : 0.5),
      level: r.severity === 'high' ? 'danger' : 'watch',
      source: r.status === 'verified' ? 'báo cáo đã xác thực' : 'báo cáo chờ xác thực',
    });
  });
  SURVEY_POINTS.filter((p) => p.kind === 'risk').forEach((p) => out.push({ lat: p.lat, lng: p.lng, name: p.name, weight: 2, level: 'watch', source: 'điểm khảo sát nguy cơ' }));
  return out;
}

/* ---------- Vẽ kết quả lên bản đồ (Leaflet chính, bản đồ trợ lý, Google Maps) ---------- */
const POINT_PIN: Record<PointKind, [string, string]> = { danger: ['danger', '!'], shelter: ['shelter', 'A'], place: ['place', '★'], me: ['me', '•'] };

function leafletTargets(): Array<{ key: 'main' | 'ai'; map: any }> {
  const t: Array<{ key: 'main' | 'ai'; map: any }> = [];
  if (mapCore.main) t.push({ key: 'main', map: mapCore.main });
  if (overlays.aiMap) t.push({ key: 'ai', map: overlays.aiMap });
  return t;
}

function routeColor(r: RouteOption, highlighted: boolean) {
  if (!highlighted) return '#64748b';
  return r.hazards.length ? '#d97706' : '#15803d';
}

function drawResults(draw: { points?: Array<Pt & { kind?: PointKind }>; routeIds?: string[]; highlight?: string; fit?: boolean }) {
  geoState.lastDraw = { points: draw.points || [], routeIds: draw.routeIds || [], highlight: draw.highlight };
  if (hasLeaflet()) {
    leafletTargets().forEach(({ key, map }) => {
      map.invalidateSize();
      if (!overlays[key]) overlays[key] = window.L.layerGroup().addTo(map);
      const g = overlays[key];
      g.clearLayers();
      const bounds: Array<[number, number]> = [];
      const ids = [...(draw.routeIds || [])].sort((a, b) => (a === draw.highlight ? 1 : 0) - (b === draw.highlight ? 1 : 0)); // tuyến nổi bật vẽ sau cùng
      ids.forEach((id) => {
        const entry = geoState.routes.get(id);
        if (!entry) return;
        const hl = id === draw.highlight;
        const line = window.L.polyline(entry.route.path.map((p) => [p.lat, p.lng]), {
          color: routeColor(entry.route, hl), weight: hl ? 6 : 4, opacity: hl ? 0.95 : 0.6, dashArray: hl ? undefined : '6 8',
        }).addTo(g);
        line.bindTooltip(fmtDistance(entry.route.distanceM) + ' · ' + Math.max(1, Math.round(entry.route.durationS / 60)) + ' phút' +
          (entry.route.hazards.length ? ' · đi gần ' + entry.route.hazards.length + ' điểm nguy hiểm' : ' · tránh được điểm nguy hiểm đã biết'), { sticky: true });
        line.on('click', () => drawResults({ ...geoState.lastDraw!, highlight: id }));
        entry.route.path.forEach((p) => bounds.push([p.lat, p.lng]));
      });
      (draw.points || []).forEach((p) => {
        const [cls, label] = POINT_PIN[p.kind || 'place'] || POINT_PIN.place;
        window.L.marker([p.lat, p.lng], { icon: pinIcon(cls, label, [13, 13]), title: p.label, zIndexOffset: 800 })
          .bindPopup('<div class="lp-head"><b>' + esc(p.label) + '</b><span>' + fmtCoord(p.lat, p.lng) + '</span></div>')
          .addTo(g);
        bounds.push([p.lat, p.lng]);
      });
      if (draw.fit && bounds.length) {
        if (bounds.length === 1) map.setView(bounds[0], 16);
        else map.fitBounds(bounds, { padding: [28, 28], maxZoom: 16 });
      }
    });
  }
  drawGoogleResults(!!draw.fit);
}

function drawMyLocation(fix: PreciseFix) {
  if (!hasLeaflet()) return;
  (['main', 'ai'] as const).forEach((key) => {
    const map = key === 'main' ? mapCore.main : overlays.aiMap;
    if (!map) return;
    const slot = key === 'main' ? 'meMain' : 'meAi';
    if (!overlays[slot]) overlays[slot] = window.L.layerGroup().addTo(map);
    overlays[slot].clearLayers();
    window.L.circle([fix.lat, fix.lng], { radius: Math.max(5, fix.accuracy), color: '#2563eb', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(overlays[slot]);
    const mk = window.L.marker([fix.lat, fix.lng], { icon: pinIcon('me', '•', [13, 13]), title: 'Vị trí của tôi (kéo để chỉnh)', zIndexOffset: 1000, draggable: true })
      .bindPopup('<div class="lp-head"><b>Vị trí của tôi</b><span>' + (geoState.myFix?.manual ? 'Đã chỉnh tay' : 'Sai số ±' + fix.accuracy + ' m') + ' · kéo chấm xanh để chỉnh</span></div>')
      .addTo(overlays[slot]);
    mk.on('dragend', () => { const ll = mk.getLatLng(); setManualLocation(ll.lat, ll.lng); });
  });
  if (overlays.gmap && overlays.gm) {
    if (overlays.gm.meCircle) overlays.gm.meCircle.setMap(null);
    overlays.gm.meCircle = new overlays.gm.Circle({ map: overlays.gmap, center: fix, radius: Math.max(5, fix.accuracy), strokeColor: '#2563eb', strokeWeight: 1, fillColor: '#2563eb', fillOpacity: 0.15 });
  }
}

/* ---------- Google Maps (tùy chọn) ---------- */
function gSymbol(color: string) {
  const g = (window as any).google;
  return { path: g.maps.SymbolPath.CIRCLE, scale: 7, fillColor: color, fillOpacity: 1, strokeColor: '#ffffff', strokeWeight: 2 };
}

async function ensureGoogleMap() {
  if (overlays.gmap) return overlays.gmap;
  const g = await loadGoogleMaps();
  const { Map, Polyline, Circle } = await g.maps.importLibrary('maps');
  const { Marker } = await g.maps.importLibrary('marker');
  overlays.gm = { Marker, Polyline, Circle, meCircle: null };
  overlays.gmap = new Map($('#gmap'), {
    center: { lat: BASE.lat, lng: BASE.lng }, zoom: 13, mapTypeId: 'hybrid',
    streetViewControl: false, fullscreenControl: false, gestureHandling: 'greedy',
  });
  overlays.gmap.addListener('click', (e: any) => {
    if (!e.latLng) return;
    if (geoState.pickMe) { setManualLocation(e.latLng.lat(), e.latLng.lng()); return; }
    setDraft(e.latLng.lat(), e.latLng.lng(), 'map');
  });
  renderGoogleBase();
  drawGoogleResults(false);
  if (geoState.myFix) drawMyLocation(geoState.myFix);
  return overlays.gmap;
}

function renderGoogleBase() {
  if (!overlays.gmap || !overlays.gm) return;
  overlays.gBase.forEach((m) => m.setMap(null));
  overlays.gBase = [];
  const add = (lat: number, lng: number, title: string, color: string) => {
    overlays.gBase.push(new overlays.gm.Marker({ map: overlays.gmap, position: { lat, lng }, title, icon: gSymbol(color) }));
  };
  add(BASE.lat, BASE.lng, 'Trạm quan trắc Anh Sơn', '#0e7385');
  SURVEY_POINTS.forEach((p) => add(p.lat, p.lng, p.name, p.kind === 'shelter' ? '#0f6b4f' : '#7150a8'));
  state.reports.filter((r) => r.status !== 'rejected').forEach((r) => {
    const lvl = classify(Number(r.R) || 0).key;
    add(Number(r.lat), Number(r.lng), (r.locationName || 'Báo cáo') + ' · ' + STATUS[r.status],
      r.status === 'pending' ? '#c98513' : lvl === 'danger' ? '#b4232a' : lvl === 'watch' ? '#c98513' : '#0f6b4f');
  });
}

function drawGoogleResults(fit: boolean) {
  if (!overlays.gmap || !overlays.gm || !geoState.lastDraw) return;
  overlays.gResult.forEach((o) => o.setMap(null));
  overlays.gResult = [];
  const g = (window as any).google;
  const bounds = new g.maps.LatLngBounds();
  let any = false;
  const d = geoState.lastDraw;
  d.routeIds.forEach((id) => {
    const entry = geoState.routes.get(id);
    if (!entry) return;
    const hl = id === d.highlight;
    overlays.gResult.push(new overlays.gm.Polyline({
      map: overlays.gmap, path: entry.route.path, strokeColor: routeColor(entry.route, hl),
      strokeWeight: hl ? 6 : 4, strokeOpacity: hl ? 0.95 : 0.55, zIndex: hl ? 2 : 1,
    }));
    entry.route.path.forEach((p) => { bounds.extend(p); any = true; });
  });
  const colors: Record<string, string> = { danger: '#b4232a', shelter: '#0f6b4f', place: '#7c3aed', me: '#2563eb' };
  d.points.forEach((p) => {
    overlays.gResult.push(new overlays.gm.Marker({ map: overlays.gmap, position: { lat: p.lat, lng: p.lng }, title: p.label, icon: gSymbol(colors[p.kind || 'place']), zIndex: 10 }));
    bounds.extend(p); any = true;
  });
  if (fit && any) overlays.gmap.fitBounds(bounds, 40);
}

/* ---------- Định vị chính xác ---------- */
async function locatePrecise(btn?: HTMLButtonElement | null): Promise<PreciseFix> {
  const original = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = icon('i-gps', 'spin') + 'Đang định vị…'; }
  try {
    const fix = await preciseLocate({
      onProgress: (f) => { if (btn) btn.innerHTML = icon('i-gps', 'spin') + '±' + num(f.accuracy, 1) + ' m…'; },
    });
    geoState.myFix = { ...fix, at: Date.now() };
    state.shelterOrigin = { lat: fix.lat, lng: fix.lng, label: 'Tính từ vị trí của bạn (±' + num(fix.accuracy, 1) + ' m)' };
    renderShelters();
    drawMyLocation(fix);
    renderLocateBanner();
    return fix;
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = original; }
  }
}

async function handleLocateBtn() {
  try {
    const fix = await locatePrecise($<HTMLButtonElement>('#locateBtn'));
    const z = fix.accuracy <= 30 ? 18 : fix.accuracy <= 150 ? 16 : fix.accuracy <= 1500 ? 14 : 12;
    if (mapCore.main) mapCore.main.setView([fix.lat, fix.lng], z);
    if (overlays.gmap) { overlays.gmap.setCenter(fix); overlays.gmap.setZoom(z); }
    toast(fix.reachedTarget
      ? 'Đã định vị: sai số ±' + num(fix.accuracy, 1) + ' m (đạt chuẩn ≤ ' + GPS_TARGET_M + ' m).'
      : 'Đã định vị: sai số ±' + (fix.accuracy < 100 ? num(fix.accuracy, 1) + ' m' : fmtDistance(fix.accuracy)) + '. Kéo chấm xanh tới đúng chỗ để chính xác hơn.', fix.reachedTarget ? 'ok' : 'warn');
  } catch (err) {
    toast(esc((err as Error).message) + ' Bạn có thể tự chọn vị trí trên bản đồ.', 'warn', 6000);
    startPickMe();
  }
}

/** Người dùng tự đặt vị trí (bấm bản đồ hoặc kéo chấm xanh) khi GPS không đủ chính xác. */
function setManualLocation(lat: number, lng: number) {
  geoState.pickMe = false;
  geoState.myFix = { lat, lng, accuracy: 5, samples: 0, at: Date.now(), manual: true };
  state.shelterOrigin = { lat, lng, label: 'Tính từ vị trí bạn đã chỉnh trên bản đồ' };
  renderShelters();
  drawMyLocation(geoState.myFix);
  renderLocateBanner();
  toast('Đã cập nhật vị trí của bạn.', 'ok', 2500);
}

function startPickMe() {
  geoState.pickMe = true;
  if (state.mapView !== 'field') setMapView('field');
  renderLocateBanner();
}

/** Thanh thông báo trên bản đồ: sai số GPS lớn hoặc đang chờ người dùng bấm để đặt vị trí. */
function renderLocateBanner() {
  const el = $('#locateBanner');
  if (!el) return;
  const f = geoState.myFix;
  if (geoState.pickMe) {
    el.hidden = false;
    el.className = 'locate-banner is-pick';
    el.innerHTML = icon('i-pin') + '<span><b>Bấm vào bản đồ</b> đúng chỗ bạn đang đứng.</span><button type="button" class="btn btn-ghost btn-xs" data-pick-me-cancel>Hủy</button>';
  } else if (f && !f.manual && f.accuracy > Math.max(GPS_TARGET_M, 10)) {
    el.hidden = false;
    el.className = 'locate-banner';
    el.innerHTML = icon('i-warning') + '<span>Vị trí ước tính, sai số <b>±' + fmtDistance(f.accuracy) + '</b>' +
      (f.accuracy > 1000 ? ' (máy tính thường chỉ định vị theo mạng Internet)' : '') +
      ' (mục tiêu ≤ ' + GPS_TARGET_M + ' m). Kéo chấm xanh hoặc</span><button type="button" class="btn btn-primary btn-xs" data-pick-me>Chọn trên bản đồ</button>';
  } else {
    el.hidden = true;
    el.innerHTML = '';
  }
}

/* ---------- Tìm địa danh ---------- */
function localPlaceMatches(q: string): PlaceResult[] {
  const words = foldVi(q).split(/\s+/).filter(Boolean);
  if (!words.length || foldVi(q).length < 2) return [];
  const hit = (text: string) => { const t = foldVi(text); return words.every((w) => t.includes(w)); };
  const out: PlaceResult[] = [];
  if (hit('tram anh son quan trac')) out.push({ name: 'Trạm Anh Sơn', lat: BASE.lat, lng: BASE.lng, address: 'Trạm quan trắc', source: 'Điểm có sẵn' });
  SURVEY_POINTS.forEach((p) => { if (hit(p.name)) out.push({ name: p.name, lat: p.lat, lng: p.lng, address: p.note, source: 'Điểm khảo sát' }); });
  state.reports.forEach((r) => {
    if (r.status !== 'rejected' && r.locationName && hit(r.locationName)) {
      out.push({ name: r.locationName, lat: Number(r.lat), lng: Number(r.lng), address: (TYPES[r.type] || TYPES.khac).short + ' · ' + STATUS[r.status], source: 'Báo cáo ' + r.code });
    }
  });
  return out.slice(0, 4);
}

async function findPlaces(q: string): Promise<PlaceResult[]> {
  const local = localPlaceMatches(q);
  let remote: PlaceResult[] = [];
  try { remote = await geocode(q); } catch { remote = []; }
  const seen = new Set<string>();
  return [...local, ...remote].filter((p) => {
    const k = p.lat.toFixed(4) + ',' + p.lng.toFixed(4);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 6);
}

function renderPlaceResults(results: PlaceResult[], q: string, opts: { pending?: boolean; error?: string } = {}) {
  const box = $('#placeResults');
  if (!box) return;
  geoState.placeResults = results;
  box.hidden = false;
  const rows = results.map((p, i) => '<button type="button" class="pr-item" data-place-idx="' + i + '"><b>' + esc(p.name) + '</b><span>' +
    esc(p.address || fmtCoord(p.lat, p.lng)) + '</span><em>' + esc(p.source) + '</em></button>');
  if (opts.pending) rows.push('<div class="pr-empty">' + icon('i-refresh', 'spin') + 'Đang tìm trên bản đồ…</div>');
  else if (opts.error) rows.push('<div class="pr-empty err">' + icon('i-warning') + esc(opts.error) + '</div>');
  else if (!results.length) rows.push('<div class="pr-empty">Không tìm thấy "' + esc(q) + '". Thử tên ngắn hơn (ví dụ "Tường Sơn"), gõ tọa độ, hoặc bấm trực tiếp lên bản đồ.</div>');
  box.innerHTML = rows.join('');
}

async function runPlaceSearch(q: string, pickFirst = false) {
  q = q.trim();
  const seq = ++geoState.searchSeq;
  if (q.length < 2) { const box = $('#placeResults'); if (box) box.hidden = true; return; }
  const local = localPlaceMatches(q);
  renderPlaceResults(local, q, { pending: true });
  let remote: PlaceResult[] = [];
  let error = '';
  try { remote = await geocode(q); } catch (err) { error = (err as Error).message; }
  if (seq !== geoState.searchSeq) return; // đã có lần tìm mới hơn
  const seen = new Set<string>();
  const merged = [...local, ...remote].filter((p) => {
    const k = p.lat.toFixed(4) + ',' + p.lng.toFixed(4);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 8);
  renderPlaceResults(merged, q, { error: merged.length ? '' : error });
  if (pickFirst && merged.length === 1) pickPlace(0);
}

let placeSuggestTimer: ReturnType<typeof setTimeout> | null = null;
function onPlaceInput() {
  if (placeSuggestTimer) clearTimeout(placeSuggestTimer);
  const q = $<HTMLInputElement>('#placeQuery')?.value || '';
  placeSuggestTimer = setTimeout(() => runPlaceSearch(q), 550);
}

async function submitPlaceSearch(e: Event) {
  e.preventDefault();
  if (placeSuggestTimer) clearTimeout(placeSuggestTimer);
  await runPlaceSearch($<HTMLInputElement>('#placeQuery')?.value || '', true);
}

function pickPlace(i: number) {
  const p = geoState.placeResults[i];
  if (!p) return;
  geoState.place = p;
  const box = $('#placeResults');
  if (box) box.hidden = true;
  const input = $<HTMLInputElement>('#placeQuery');
  if (input) input.value = p.name;
  if (state.mapView === 'windy') setMapView('field');
  drawResults({ points: [{ lat: p.lat, lng: p.lng, label: p.name, kind: 'place' }], fit: true });
  populateRouteTo();
  const to = $<HTMLSelectElement>('#routeTo');
  if (to) to.value = 'place';
}

/* ---------- Tìm đường an toàn ---------- */
function populateRouteTo() {
  const sel = $<HTMLSelectElement>('#routeTo');
  if (!sel) return;
  const prev = sel.value;
  const opts: Array<[string, string]> = SURVEY_POINTS.filter((p) => p.kind === 'shelter').map((p) => ['sv:' + p.id, 'Nơi an toàn: ' + p.name]);
  opts.unshift(['nearest', 'Nơi an toàn gần nhất']);
  if (geoState.place) opts.push(['place', 'Địa danh: ' + geoState.place.name]);
  if (state.draft) opts.push(['draft', 'Điểm đã chọn trên bản đồ']);
  opts.push(['base', 'Trạm Anh Sơn']);
  sel.innerHTML = opts.map(([v, l]) => '<option value="' + esc(v) + '">' + esc(l) + '</option>').join('');
  if (opts.some(([v]) => v === prev)) sel.value = prev;
}

async function resolveEndpoint(v: string, from?: Pt): Promise<Pt> {
  if (v === 'me') {
    const f = geoState.myFix && Date.now() - geoState.myFix.at < 120000 ? geoState.myFix : await locatePrecise($<HTMLButtonElement>('#locateBtn'));
    return { lat: f.lat, lng: f.lng, label: 'Vị trí của tôi' };
  }
  if (v === 'base') return { lat: BASE.lat, lng: BASE.lng, label: 'Trạm Anh Sơn' };
  if (v === 'draft') {
    if (!state.draft) throw new Error('Chưa chọn điểm nào: hãy bấm lên bản đồ trước.');
    return { lat: state.draft.lat, lng: state.draft.lng, label: 'Điểm đã chọn' };
  }
  if (v === 'place') {
    if (!geoState.place) throw new Error('Chưa tìm địa danh nào: dùng ô tìm kiếm phía trên bản đồ.');
    return { lat: geoState.place.lat, lng: geoState.place.lng, label: geoState.place.name };
  }
  if (v === 'nearest') {
    const o = from || { lat: BASE.lat, lng: BASE.lng };
    const s = SURVEY_POINTS.filter((p) => p.kind === 'shelter').sort((a, b) => distanceM(o.lat, o.lng, a.lat, a.lng) - distanceM(o.lat, o.lng, b.lat, b.lng))[0];
    return { lat: s.lat, lng: s.lng, label: s.name };
  }
  const sv = SURVEY_POINTS.find((p) => 'sv:' + p.id === v);
  if (sv) return { lat: sv.lat, lng: sv.lng, label: sv.name };
  throw new Error('Điểm không hợp lệ.');
}

async function computeSafeRoutes(from: Pt, to: Pt, mode: TravelMode) {
  const { routes, note } = await planRoutes(from, to, mode, currentHazards());
  const ids = routes.map((r) => {
    const id = 'r' + (++geoState.routeSeq);
    r.id = id;
    return id;
  });
  routes.forEach((r) => geoState.routes.set(r.id, { route: r, from, to, mode, plan: ids }));
  while (geoState.routes.size > 40) geoState.routes.delete(geoState.routes.keys().next().value as string);
  return { ids, routes, note, from, to, mode };
}

function routeResultHtml(res: { routes: RouteOption[]; note: string; from: Pt; to: Pt; mode: TravelMode }) {
  const html: string[] = [];
  html.push('<p class="route-head"><b>' + esc(res.from.label) + '</b> → <b>' + esc(res.to.label) + '</b></p>');
  res.routes.forEach((r, i) => {
    const mins = Math.max(1, Math.round(r.durationS / 60));
    const hz = r.hazards.slice(0, 3).map((h) => '<li>' + esc(h.name) + ' <small>(' + fmtDistance(h.distanceM) + ', ' + esc(h.source) + ')</small></li>').join('');
    html.push('<div class="route-opt' + (r.recommended ? ' is-best' : '') + (r.hazards.length ? ' has-risk' : '') + '">' +
      '<div class="ro-head"><b>' + (r.recommended ? 'Khuyên dùng' : 'Phương án ' + (i + 1)) + '</b><span>' + fmtDistance(r.distanceM) + ' · ' + mins + ' phút</span></div>' +
      (r.hazards.length
        ? '<p class="ro-risk">' + icon('i-warning') + 'Đi gần ' + r.hazards.length + ' điểm nguy hiểm:</p><ul class="ro-hz">' + hz + '</ul>'
        : '<p class="ro-safe">' + icon('i-check-circle') + 'Không đi gần điểm nguy hiểm đã biết</p>') +
      '<div class="ro-actions"><button type="button" class="btn btn-ghost btn-xs" data-route-show="' + esc(r.id) + '">Xem tuyến</button>' +
      '<a class="btn btn-outline btn-xs" target="_blank" rel="noopener" href="' + esc(googleDirectionsUrl(res.from, res.to, res.mode)) + '">' + icon('i-nav') + 'Google Maps</a></div></div>');
  });
  if (res.note) html.push('<p class="hint">' + esc(res.note) + '</p>');
  html.push('<p class="hint">Tuyến tính tự động theo các điểm đã báo cáo. Luôn quan sát thực tế; không đi qua ngầm, cầu tràn hay dòng nước xiết.</p>');
  return html.join('');
}

function showPlan(id: string) {
  const entry = geoState.routes.get(id);
  if (!entry) return;
  drawResults({
    routeIds: entry.plan, highlight: id, fit: true,
    points: [{ ...entry.from, kind: entry.from.label === 'Vị trí của tôi' ? 'me' : 'place' }, { ...entry.to, kind: 'shelter' }],
  });
}

async function submitRoute(e: Event) {
  e.preventDefault();
  const out = $('#routeResult');
  const btn = $<HTMLButtonElement>('#routeBtn');
  if (!out) return;
  if (btn) { btn.disabled = true; btn.innerHTML = icon('i-refresh', 'spin') + 'Đang tính…'; }
  out.innerHTML = '';
  try {
    const from = await resolveEndpoint($<HTMLSelectElement>('#routeFrom')?.value || 'base');
    const to = await resolveEndpoint($<HTMLSelectElement>('#routeTo')?.value || 'nearest', from);
    if (distanceM(from.lat, from.lng, to.lat, to.lng) < 30) throw new Error('Điểm đi và điểm đến quá gần nhau.');
    const res = await computeSafeRoutes(from, to, geoState.routeMode);
    out.innerHTML = routeResultHtml(res);
    if (state.mapView === 'windy') setMapView('field');
    showPlan(res.ids[0]);
  } catch (err) {
    out.innerHTML = '<p class="inline-alert err">' + esc((err as Error).message) + '</p>';
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = icon('i-route') + 'Tìm đường'; }
  }
}

/* ---------- Trợ lý AI (Claude) ---------- */
const ai = {
  history: [] as ChatMessage[],
  busy: false,
  status: null as null | { configured: boolean; guests: boolean },
  statusChecked: false,
};

const AI_SUGGESTIONS = [
  'Hiện có nơi nào đang ngập hoặc sạt lở nguy hiểm không?',
  'Tìm đường an toàn từ vị trí của tôi tới nơi trú ẩn gần nhất',
  'Hồ Bản Vẽ có đang xả lũ không? Sông Lam lên chưa?',
  'Nếu nước sông dâng 3 m thì đường nào ở trung tâm bị ngập?',
  'Tôi muốn gửi báo cáo điểm sạt lở',
  'Mưa ở thượng nguồn 3 ngày tới thế nào?',
];

const AI_TOOL_LABELS: Record<string, string> = {
  get_situation: 'Đang xem tình hình chung…',
  search_reports: 'Đang tra báo cáo hiện trường…',
  find_place: 'Đang tìm địa danh…',
  get_my_location: 'Đang định vị GPS…',
  nearest_shelters: 'Đang tìm nơi trú ẩn…',
  plan_safe_route: 'Đang tính tuyến đường an toàn…',
  show_on_map: 'Đang hiển thị trên bản đồ…',
  open_page: 'Đang mở trang…',
  rain_by_area: 'Đang xem lượng mưa khu vực…',
  hydro_status: 'Đang xem thủy văn, xả lũ…',
  flood_road_risk: 'Đang phân tích đường ngập (vài giây)…',
  community_posts: 'Đang đọc diễn đàn cộng đồng…',
};

/** Hiển thị markdown rút gọn: **đậm**, gạch đầu dòng, xuống dòng. */
function mdLite(text: string): string {
  const lines = esc(text).split('\n');
  const out: string[] = [];
  let inList = false;
  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    const m = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (m) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push('<li>' + m[1] + '</li>');
    } else {
      if (inList) { out.push('</ul>'); inList = false; }
      const t = line.replace(/^#{1,4}\s+/, '');
      if (t.trim()) out.push('<p>' + t + '</p>');
    }
  }
  if (inList) out.push('</ul>');
  return out.join('');
}

function aiBubble(role: 'user' | 'ai' | 'err', html: string) {
  const log = $('#aiLog');
  if (!log) return;
  const div = document.createElement('div');
  div.className = 'ai-msg ai-' + role;
  div.innerHTML = html;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

function setAiTyping(text: string | null) {
  const log = $('#aiLog');
  if (!log) return;
  let el = $('#aiTyping');
  if (text == null) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'aiTyping';
    el.className = 'ai-msg ai-typing';
  }
  el.innerHTML = '<span class="dots"><i></i><i></i><i></i></span>' + esc(text);
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
}

function renderAiWelcome() {
  const log = $('#aiLog');
  if (!log) return;
  log.innerHTML = '<div class="ai-msg ai-ai ai-welcome"><p>Xin chào! Mình là trợ lý an toàn của Anh Sơn SafeMap, chạy bằng <b>' + esc(AI_PROVIDER.model) + '</b>.</p>' +
    '<p>Mình tra được báo cáo ngập, sạt lở, tìm nơi trú ẩn và gợi ý tuyến đường tránh điểm nguy hiểm. Bạn có thể hỏi:</p>' +
    '<div class="ai-chips">' + AI_SUGGESTIONS.map((q) => '<button type="button" class="ai-chip" data-ai-q="' + esc(q) + '">' + esc(q) + '</button>').join('') + '</div></div>';
}

function aiNotice(html: string | null) {
  const n = $('#aiNotice');
  if (!n) return;
  n.hidden = !html;
  n.innerHTML = html ? icon('i-info') + '<span>' + html + '</span>' : '';
}

async function refreshAiStatus() {
  if (!ai.statusChecked) {
    ai.statusChecked = true;
    ai.status = await assistantStatus();
    const prov = document.getElementById('aiProvider');
    const ready = !!(ai.status && ai.status.configured);
    if (prov) prov.textContent = ready ? AI_PROVIDER.model + ' · ' + AI_PROVIDER.company : 'Trợ lý AI · chế độ cơ bản';
    const welcome = $('.ai-welcome b');
    if (welcome) welcome.textContent = ready ? AI_PROVIDER.model : 'chế độ cơ bản (dữ liệu trong ứng dụng)';
  }
  const fb = getFirebaseStatus();
  const basic = 'Đang dùng <b>chế độ cơ bản</b>: vẫn trả lời tình hình, nơi trú ẩn, đường sơ tán, xả lũ và mưa bằng dữ liệu trong ứng dụng.';
  if (!ai.status) aiNotice(basic + ' Máy chủ AI chưa hoạt động nên chưa hỏi đáp tự do được.');
  else if (!ai.status.configured) aiNotice(basic + ' Máy chủ AI chưa được cài khóa.');
  else if (!state.user && !ai.status.guests && fb.configured) aiNotice(basic + ' <a href="#/account">Đăng nhập</a> để hỏi đáp tự do với AI.');
  else aiNotice(null);
}

function initAiMap() {
  if (!hasLeaflet() || overlays.aiMap) {
    if (overlays.aiMap) setTimeout(() => overlays.aiMap.invalidateSize(), 120);
    return;
  }
  const host = $('#aiMap');
  if (!host) return;
  const map = window.L.map(host, { zoomControl: true, scrollWheelZoom: false, minZoom: 8, maxZoom: 20 }).setView([BASE.lat, BASE.lng], 12);
  makeTileLayer('street').addTo(map);
  overlays.aiMap = map;
  keepMapSized(map, host);
  currentHazards().forEach((h) => {
    window.L.circleMarker([h.lat, h.lng], { radius: 6, color: '#fff', weight: 2, fillColor: h.level === 'danger' ? '#b4232a' : '#c98513', fillOpacity: 0.9 })
      .bindTooltip(h.name + ' · ' + h.source).addTo(map);
  });
  SURVEY_POINTS.filter((p) => p.kind === 'shelter').forEach((p) => {
    window.L.circleMarker([p.lat, p.lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#0f6b4f', fillOpacity: 0.9 })
      .bindTooltip('Nơi an toàn: ' + p.name).addTo(map);
  });
  if (geoState.lastDraw) drawResults({ ...geoState.lastDraw, fit: true });
  if (geoState.myFix) drawMyLocation(geoState.myFix);
  setTimeout(() => map.invalidateSize(), 180);
}

function clampInt(v: unknown, min: number, max: number, def: number) {
  const n = Math.round(Number(v));
  return isFinite(n) ? clamp(n, min, max) : def;
}

function requireLatLng(lat: unknown, lng: unknown, what: string): { lat: number; lng: number } {
  if (!isValidLatLng(lat, lng)) throw new Error('Tọa độ ' + what + ' không hợp lệ.');
  return { lat: lat as number, lng: lng as number };
}

function reportSummary(r: HazardReport, from?: { lat: number; lng: number }) {
  const type = TYPES[r.type] || TYPES.khac;
  return {
    code: r.code,
    place: r.locationName || '(không tên)',
    type: type.label,
    severity: SEVERITY[r.severity],
    status: STATUS[r.status],
    lat: Number(r.lat), lng: Number(r.lng),
    reported: fmtDateTime(r.createdAt) + ' (' + timeAgo(r.createdAt) + ')',
    description: String(r.desc || '').slice(0, 240),
    ...(from ? { distance_m: Math.round(distanceM(from.lat, from.lng, Number(r.lat), Number(r.lng))) } : {}),
  };
}

/* ================= 19. v4.5 — BẢNG TIN (TIN NÓNG · MƯA KHU VỰC · ĐƯỜNG NGẬP · THỦY VĂN) & CỘNG ĐỒNG ================= */

const LEVEL_PILL: Record<string, string> = { info: 'pill-info', safe: 'pill-safe', watch: 'pill-watch', danger: 'pill-danger' };
const LEVEL_TEXT: Record<string, string> = { info: 'Thông tin', safe: 'An toàn', watch: 'Cảnh báo', danger: 'Khẩn cấp' };
const HYDRO_SOURCES: Record<string, string> = { banve: 'Thủy điện Bản Vẽ', kttv: 'Đài KTTV Nghệ An', nchmf: 'TT Dự báo KTTV Quốc gia', khac: 'Nguồn khác' };

const v45 = {
  rainArea: '' as string,
  rainRange: 24,
  myArea: null as Area | null,
  floodMap: null as any,
  floodLayer: null as any,
  floodResult: null as FloodResult | null,
  floodBusy: false,
  river: null as RiverData | null,
  riverError: '',
  upstream: null as AreaRain | null,
  hydroLoaded: false,
  forumLiked: new Set<string>(),
  forumLikeChecked: new Set<string>(),
  openComments: new Map<string, () => void>(),
  comments: new Map<string, ForumComment[]>(),
  compose: [] as Array<{ meta: Omit<ForumMedia, 'chunks'>; dataUrl: string }>,
  recorder: null as MediaRecorder | null,
  recordTimer: 0 as any,
  forumUnsub: null as null | (() => void),
};

function allAreas(): Area[] {
  return v45.myArea ? [v45.myArea, ...AREAS] : AREAS;
}
function areaById(id?: string | null): Area | null {
  if (!id) return null;
  return allAreas().find((a) => a.id === id) || findArea(id);
}

/* ---------- Mô hình R v2: khu vực, độ cao (DEM), mưa từng khu vực ---------- */
const SITES_KEY = 'safemap.sites.v1';

/** Độ dốc & độ trũng từng khu vực từ API độ cao Open-Meteo (Copernicus DEM 90 m); lưu đệm trên máy vì địa hình không đổi. */
async function loadSites() {
  try {
    const cached = JSON.parse(localStorage.getItem(SITES_KEY) || '{}');
    if (cached && typeof cached === 'object') state.sites = cached;
  } catch { /* bỏ qua */ }
  const missing = AREAS.filter((a) => !state.sites[a.id]);
  if (!missing.length) return;
  const STEP = 150, RING = 1500;
  const pts: Array<[number, number]> = [];
  for (const a of missing) {
    const dLat = (m: number) => m / 111320, dLng = (m: number) => m / (111320 * Math.cos(a.lat * Math.PI / 180));
    pts.push([a.lat, a.lng], [a.lat + dLat(STEP), a.lng], [a.lat, a.lng + dLng(STEP)], [a.lat - dLat(STEP), a.lng], [a.lat, a.lng - dLng(STEP)]);
    for (let k = 0; k < 8; k++) { const t = k * Math.PI / 4; pts.push([a.lat + dLat(RING * Math.cos(t)), a.lng + dLng(RING * Math.sin(t))]); }
  }
  try {
    const z = await fetchElevations(pts);
    missing.forEach((a, i) => {
      const o = i * 13;
      if (!z.slice(o, o + 13).every((v) => isFinite(v))) return;
      state.sites[a.id] = siteFromElevations(z[o], [z[o + 1], z[o + 2], z[o + 3], z[o + 4]], STEP, z.slice(o + 5, o + 13));
    });
    localStorage.setItem(SITES_KEY, JSON.stringify(state.sites));
    renderRiskViews();
    renderAreaRisks();
  } catch (err) {
    console.warn('[risk] không tải được độ cao:', (err as Error).message);
  }
}

async function selectRiskArea(id: string) {
  const area = AREAS.find((a) => a.id === id);
  if (!area) return;
  state.riskArea = id;
  try { localStorage.setItem('safemap.riskArea', id); } catch { /* bỏ qua */ }
  const sel = $<HTMLSelectElement>('#riskArea');
  if (sel && sel.value !== id) sel.value = id;
  state.riskAreaRain = null;
  renderRiskViews();
  try {
    const rain = await fetchAreaRain(area.lat, area.lng);
    if (state.riskArea === id) { state.riskAreaRain = rain; renderRiskViews(); }
  } catch (err) {
    console.warn('[risk] mưa khu vực:', (err as Error).message);
  }
}

/** R cho từng khu vực, mỗi khu vực dùng mưa của chính nó. */
async function loadAreaRisks() {
  for (const a of AREAS) {
    try {
      const rain = await fetchAreaRain(a.lat, a.lng);
      const at: [number, number] = [a.lat, a.lng];
      const reports = communityReportsForModel();
      const site: Site = { ...(state.sites[a.id] || {}), terrainClass: state.areaTerrain, riverside: a.riverside };
      state.areaRisks[a.id] = computeRiskV2({
        rain: rainFeatures(rain.mm, rain.nowIdx), site,
        river: { ratio: riverRatio(), release: releaseStatus() },
        floodBonus: communityBonus(at, reports, 'flood').bonus, slideBonus: communityBonus(at, reports, 'slide').bonus,
      });
    } catch { /* khu vực này chưa có mưa */ }
    renderAreaRisks();
  }
}

function renderAreaRisks() {
  const host = $('#areaRiskList');
  if (!host) return;
  if (state.weatherSource === 'fallback' && !Object.keys(state.areaRisks).length) {
    host.innerHTML = '<p class="muted small">Chưa có dữ liệu mưa thật (mất mạng) — không hiển thị chỉ số.</p>';
    return;
  }
  const rows = AREAS.map((a) => ({ a, r: state.areaRisks[a.id] })).sort((x, y) => (y.r ? y.r.R : -1) - (x.r ? x.r.R : -1));
  host.innerHTML = rows.map(({ a, r }) => {
    if (!r) return '<button type="button" class="ar-row" data-risk-area="' + esc(a.id) + '"><span class="ar-name">' + esc(a.name) + '</span><span class="muted small">đang tải…</span></button>';
    const lvl = classify(r.R);
    return '<button type="button" class="ar-row' + (a.id === state.riskArea ? ' is-active' : '') + '" data-risk-area="' + esc(a.id) + '">' +
      '<span class="ar-name">' + esc(a.name) + '<small>Ngập ' + num(r.flood.R, 1) + ' · Sạt ' + num(r.slide.R, 1) + (state.sites[a.id] ? ' · dốc ' + num(state.sites[a.id].slopeDeg, 0) + '°' : '') + '</small></span>' +
      '<span class="' + pillClass(lvl.key) + '">' + esc(num(r.R, 1)) + ' · ' + esc(lvl.label) + '</span></button>';
  }).join('');
}

function initRiskAreas() {
  const sel = $<HTMLSelectElement>('#riskArea');
  if (sel && !sel.options.length) sel.innerHTML = AREAS.map((a) => '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>').join('');
  let saved = 'trung-tam';
  try { saved = localStorage.getItem('safemap.riskArea') || saved; } catch { /* bỏ qua */ }
  sel?.addEventListener('change', () => selectRiskArea(sel.value));
  $('#areaRiskList')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-risk-area]');
    if (b) { selectRiskArea(b.dataset.riskArea || 'trung-tam'); renderAreaRisks(); }
  });
  if (!v45.river) fetchRiver().then((r) => { v45.river = r; renderRiskViews(); }).catch(() => { /* tùy chọn */ });
  selectRiskArea(AREAS.some((a) => a.id === saved) ? saved : 'trung-tam');
  loadSites().finally(() => loadAreaRisks());
}

/* ---------- Trang Phương pháp: bảng so sánh mô hình 1/2 và độ nhạy (tính từ chính mã mô hình) ---------- */
function renderMethodTables() {
  const cmp = $('#methodCompare'), sens = $('#methodSensitivity');
  if (!cmp || !sens || cmp.childElementCount) return;
  const lvl = (r: number) => { const c = classify(r); return '<span class="lvl-chip ' + c.key + '">' + num(r, 1) + ' · ' + esc(c.label) + '</span>'; };
  const sites: Array<{ name: string; tc: 2 | 4 | 7 | 9; site: Site }> = [
    { name: 'Trũng ven sông', tc: 2, site: { reliefM: 2, slopeDeg: 1, riverside: true } },
    { name: 'Dốc trung bình', tc: 7, site: { reliefM: 25, slopeDeg: 20, riverside: false } },
    { name: 'Sườn dốc đứng', tc: 9, site: { reliefM: 60, slopeDeg: 32, riverside: false } },
  ];
  const scen: Array<{ name: string; total: number; peak: number; past: number }> = [
    { name: 'Trời khô', total: 0, peak: 0, past: 0 },
    { name: 'Mưa vừa 40 mm', total: 40, peak: 8, past: 10 },
    { name: 'Mưa to 100 mm', total: 100, peak: 20, past: 60 },
    { name: 'Mưa 3 ngày 250 mm', total: 80, peak: 10, past: 170 },
    { name: 'Mưa cực đoan 200 mm', total: 200, peak: 55, past: 80 },
  ];
  let h = '<table class="data"><thead><tr><th>Kịch bản</th><th>Địa điểm</th><th class="num">Mô hình 1</th><th class="num">Mô hình 2</th></tr></thead><tbody>';
  for (const sc of scen) {
    for (const st of sites) {
      const rain = scenarioRain(sc.total, 24, sc.peak, sc.past);
      const v1 = legacyRisk(rain.next24, rain.maxI, st.tc, 0);
      const v2 = computeRiskV2({ rain, site: st.site });
      h += '<tr><td>' + esc(sc.name) + '</td><td>' + esc(st.name) + '</td><td class="num">' + lvl(v1) + '</td><td class="num">' + lvl(v2.R) +
        ' <small class="muted">' + (v2.dominant === 'flood' ? 'ngập' : 'sạt') + '</small></td></tr>';
    }
  }
  cmp.innerHTML = h + '</tbody></table>';

  // Độ nhạy: đổi từng đại lượng ±20% quanh kịch bản tham chiếu, ghi R thấp nhất / cao nhất.
  const base = { total: 100, peak: 20, past: 60 };
  const refSites: Array<{ name: string; site: Site }> = [
    { name: 'Dốc TB', site: { reliefM: 25, slopeDeg: 20, riverside: false } },
    { name: 'Trũng', site: { reliefM: 2, slopeDeg: 1, riverside: true } },
  ];
  const runR = (o: { total?: number; peak?: number; past?: number; kF?: number; kS?: number; sMul?: number }, site: Site) => {
    const rain = scenarioRain(o.total ?? base.total, 24, o.peak ?? base.peak, o.past ?? base.past);
    const r = computeRiskV2({ rain, site });
    const kF = o.kF ?? RISK_MODEL.flood.k, kS = o.kS ?? RISK_MODEL.slide.k, m = o.sMul ?? 1;
    const sF = Math.min(10, r.flood.S * m), sS = Math.min(10, r.slide.S * m);
    return round1(Math.max(r.flood.T * (kF + (1 - kF) * sF / 10), r.slide.T * (kS + (1 - kS) * sS / 10)));
  };
  const params: Array<{ name: string; lo: object; hi: object }> = [
    { name: 'Mưa 24 giờ tới', lo: { total: base.total * 0.8 }, hi: { total: base.total * 1.2 } },
    { name: 'Cường độ đỉnh', lo: { peak: base.peak * 0.8 }, hi: { peak: base.peak * 1.2 } },
    { name: 'Mưa 48 giờ trước', lo: { past: base.past * 0.8 }, hi: { past: base.past * 1.2 } },
    { name: 'Độ nhạy S', lo: { sMul: 0.8 }, hi: { sMul: 1.2 } },
    { name: 'Hằng số k', lo: { kF: RISK_MODEL.flood.k * 0.8, kS: RISK_MODEL.slide.k * 0.8 }, hi: { kF: RISK_MODEL.flood.k * 1.2, kS: RISK_MODEL.slide.k * 1.2 } },
  ];
  let t = '<table class="data"><thead><tr><th>Tham số (±20%)</th>' + refSites.map((r) => '<th class="num">' + esc(r.name) + ' (gốc ' + num(runR({}, r.site), 1) + ')</th>').join('') + '</tr></thead><tbody>';
  for (const p of params) {
    t += '<tr><td>' + esc(p.name) + '</td>' + refSites.map((r) => {
      const a = runR(p.lo, r.site), b = runR(p.hi, r.site), base0 = runR({}, r.site);
      const d = Math.max(Math.abs(a - base0), Math.abs(b - base0));
      return '<td class="num">' + num(Math.min(a, b), 1) + ' – ' + num(Math.max(a, b), 1) + ' <small class="muted">(±' + num(d, 1) + ')</small></td>';
    }).join('') + '</tr>';
  }
  sens.innerHTML = t + '</tbody></table>';
}

function initV45() {
  const opts = (sel: string, withEmpty: boolean) => {
    const el = $<HTMLSelectElement>(sel);
    if (!el) return;
    el.innerHTML = (withEmpty ? '<option value="">— Chọn khu vực —</option>' : '') +
      allAreas().map((a) => '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>').join('');
  };
  opts('#rainAreaSelect', true);
  opts('#floodArea', false);
  const fa = $<HTMLSelectElement>('#floodArea');
  if (fa && !fa.value) fa.value = 'trung-tam';
}

/* ---------- Hub sub-tabs ---------- */
function setHubTab(tab: HubTab, params?: URLSearchParams) {
  state.hubTab = tab;
  $$('#hubTabs .hub-tab').forEach((b) => {
    const on = b.getAttribute('data-hub') === tab;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    if (on && b.parentElement && b.parentElement.scrollWidth > b.parentElement.clientWidth + 2) {
      b.parentElement.scrollTo({ left: Math.max(0, (b as HTMLElement).offsetLeft - 16), behavior: 'smooth' });
    }
  });
  HUB_TABS.forEach((t) => { const p = $('#hub-' + t); if (p) p.hidden = t !== tab; });
  const area = params && params.get('area');
  if (tab === 'hot') renderHotNews();
  else if (tab === 'live') { renderLiveFeed(); renderNotifyToggle(); }
  else if (tab === 'rain') {
    if (area && areaById(area)) selectRainArea(areaById(area)!.id);
    else renderRainArea();
  } else if (tab === 'flood') {
    initFloodMap();
    if (area && areaById(area)) { const sel = $<HTMLSelectElement>('#floodArea'); if (sel) sel.value = areaById(area)!.id; }
    const rise = params && Number(params.get('rise'));
    if (rise) setFloodRise(rise);
    if (params && params.get('run') === '1') runFlood();
  } else if (tab === 'hydro') loadHydro();
}

/* ---------- Tin nóng ---------- */
interface HotItem { level: 'info' | 'watch' | 'danger'; icon: string; title: string; body: string; source: string; at: string; href?: string; pinned?: boolean; adminId?: string }

function collectHotItems(): HotItem[] {
  const now = Date.now();
  const items: HotItem[] = [];
  state.hotNews.filter((n) => new Date(n.expiresAt).getTime() > now).forEach((n) => items.push({
    level: n.level, icon: n.level === 'danger' ? 'i-alert-circle' : 'i-bell', title: n.title, body: n.body,
    source: 'Quản trị viên · ' + n.authorName, at: n.createdAt, pinned: n.pinned, adminId: n.id,
  }));
  const risk = activeRisk();
  if (!state.sim.on && state.weatherSource === 'open-meteo' && risk.level.key !== 'safe') {
    items.push({ level: risk.level.key as 'watch' | 'danger', icon: 'i-shield', title: 'Chỉ số rủi ro R = ' + num(risk.R, 1) + ' — ' + risk.level.label,
      body: levelAdvice(risk.level.key), source: 'Tự động · mô hình R 2', at: state.weather.fetchedAt, href: '#/forecast' });
  }
  const w = state.weather && state.weather.data;
  if (w && state.weatherSource === 'open-meteo' && (w.rain24 >= 50 || w.maxIntensity >= 15)) {
    items.push({ level: w.rain24 >= 100 || w.maxIntensity >= 30 ? 'danger' : 'watch', icon: 'i-rain',
      title: 'Mưa lớn trong 24 giờ tới: ' + num(w.rain24, 1) + ' mm', body: 'Cường độ cao nhất ' + num(w.maxIntensity, 1) + ' mm/giờ lúc ' + fmtTime(w.maxTime) + '. Hạn chế đi qua ngầm tràn, bờ sông và chân dốc.',
      source: 'Tự động · Open-Meteo', at: state.weather.fetchedAt, href: '#/overview?tab=rain&area=trung-tam' });
  }
  state.hydro.filter((h) => h.level !== 'info' && now - new Date(h.createdAt).getTime() < 48 * 3600e3).slice(0, 2).forEach((h) => items.push({
    level: h.level, icon: 'i-dam', title: h.title, body: h.body || hydroNumbers(h), source: HYDRO_SOURCES[h.source], at: h.createdAt, href: '#/overview?tab=hydro',
  }));
  if (v45.river) {
    const rs = riverSummary(v45.river);
    if (rs.level !== 'safe') items.push({ level: rs.level, icon: 'i-wave', title: 'Sông Lam có thể lên cao: đỉnh ~' + num(Math.round(rs.peak)) + ' m³/s ngày ' + fmtDay(rs.peakDay),
      body: 'Gấp ' + num(rs.ratio, 1) + ' lần lưu lượng trung bình mùa này (mô hình GloFAS).', source: 'Tự động · GloFAS', at: v45.river.fetchedAt, href: '#/overview?tab=hydro' });
  }
  state.liveFeed.filter((x) => x.level === 'danger' && now - new Date(x.createdAt).getTime() < 24 * 3600e3).slice(0, 3).forEach((x) => items.push({
    level: 'danger', icon: 'i-radar', title: 'Tin hiện trường: ' + x.zone, body: x.message, source: x.authorName, at: x.createdAt, href: '#/overview?tab=live',
  }));
  state.reports.filter((r) => r.status === 'verified' && r.severity === 'high' && now - new Date(r.verifiedAt || r.createdAt).getTime() < 24 * 3600e3).slice(0, 3).forEach((r) => {
    const t = TYPES[r.type] || TYPES.khac;
    items.push({ level: 'danger', icon: t.icon, title: t.short + ' nghiêm trọng: ' + (r.locationName || r.code), body: String(r.desc || '').slice(0, 220),
      source: 'Báo cáo đã xác thực', at: r.verifiedAt || r.createdAt, href: '#/reports?q=' + encodeURIComponent(r.code) });
  });
  state.forum.filter((p) => p.topic === 'can-giup' && now - new Date(p.createdAt).getTime() < 24 * 3600e3).slice(0, 2).forEach((p) => items.push({
    level: 'watch', icon: 'i-chat', title: 'Cần hỗ trợ' + (p.area ? ' · ' + p.area : ''), body: p.text.slice(0, 220), source: 'Cộng đồng · ' + p.authorName, at: p.createdAt, href: '#/community',
  }));
  const rank = { danger: 0, watch: 1, info: 2 };
  return items.sort((a, b) => (Number(!!b.pinned) - Number(!!a.pinned)) || (rank[a.level] - rank[b.level]) || (new Date(b.at).getTime() - new Date(a.at).getTime()));
}

function renderHotNews() {
  const host = $('#hotNewsList');
  if (!host) return;
  const items = collectHotItems();
  const count = $('#hotNewsCount');
  if (count) count.textContent = items.length ? items.length + ' tin' : 'Không có tin';
  if (!items.length) {
    host.innerHTML = '<div class="empty-box">' + icon('i-check-circle') + '<b>Chưa có tin nóng</b><span>Hiện không có thông báo khẩn hay cảnh báo nào. Trang tự cập nhật khi có tin mới.</span></div>';
    return;
  }
  host.innerHTML = items.slice(0, 12).map((it) => {
    const inner = '<span class="hn-ico ' + it.level + '">' + icon(it.icon) + '</span>' +
      '<span class="hn-body"><span class="hn-top"><span class="pill ' + LEVEL_PILL[it.level] + '">' + (it.pinned ? icon('i-pin') : '') + esc(LEVEL_TEXT[it.level]) + '</span>' +
      '<small>' + esc(it.source) + ' · ' + esc(timeAgo(it.at)) + '</small></span>' +
      '<b class="hn-title">' + esc(it.title) + '</b><span class="hn-text">' + esc(it.body) + '</span></span>';
    return it.href
      ? '<a class="hot-item ' + it.level + '" href="' + esc(it.href) + '">' + inner + '</a>'
      : '<article class="hot-item ' + it.level + '">' + inner + '</article>';
  }).join('');
}

/* ---------- Mưa theo khu vực ---------- */
async function selectRainArea(id: string) {
  v45.rainArea = id;
  const sel = $<HTMLSelectElement>('#rainAreaSelect');
  if (sel && sel.value !== id) sel.value = id;
  await renderRainArea();
}

async function renderRainArea() {
  const host = $('#rainAreaResult');
  if (!host) return;
  $$('#rainRange [data-range]').forEach((b) => b.classList.toggle('is-active', Number(b.getAttribute('data-range')) === v45.rainRange));
  const area = areaById(v45.rainArea);
  if (!area) return;
  host.innerHTML = '<div class="skeleton-stack"><div class="skeleton-card"></div><div class="skeleton-card short"></div></div>';
  let data: AreaRain;
  try {
    data = await fetchAreaRain(area.lat, area.lng);
    state.lastNetOk = Date.now();
  } catch (err) {
    host.innerHTML = '<div class="empty-box">' + icon('i-warning') + '<b>Không tải được dữ liệu mưa</b><span>' + esc((err as Error).message) + '. Kiểm tra kết nối mạng rồi thử lại.</span>' +
      '<button type="button" class="btn btn-outline btn-xs" data-rain-retry>Thử lại</button></div>';
    return;
  }
  if (v45.rainArea !== area.id) return;
  const h = v45.rainRange;
  const s = summarizeRain(data, h);
  const lvl = rainLevel(s.next24, summarizeRain(data, 24).maxIntensity);
  const rangeTxt = h === 24 ? '24 giờ' : h === 72 ? '3 ngày' : '7 ngày';
  const advice = lvl.key === 'danger'
    ? 'Mưa rất lớn: chủ động di chuyển người và tài sản khỏi vùng trũng, ven sông và chân dốc; không qua ngầm tràn.'
    : lvl.key === 'watch' ? 'Mưa đáng chú ý: theo dõi mực nước suối, chuẩn bị túi sơ tán, tránh đi qua bờ sông và chân taluy.'
      : 'Mưa nhỏ hoặc không mưa: sinh hoạt bình thường, tiếp tục theo dõi bản tin.';
  host.innerHTML =
    '<div class="rain-area-head"><div><b>' + esc(area.name) + '</b><span>' + esc(area.note) + ' · ' + num(area.lat, 4) + ', ' + num(area.lng, 4) + '</span></div>' +
    '<span class="pill ' + LEVEL_PILL[lvl.key] + '">' + icon('i-rain') + esc(lvl.label) + ' · <span class="sym">W<sub>mưa</sub></span> ' + num(lvl.w, 1) + '</span></div>' +
    '<div class="rain-stats">' +
    statBox('Đã mưa ' + rangeTxt + ' qua', num(s.pastSum, 1), 'mm') +
    statBox('Dự báo ' + rangeTxt + ' tới', num(s.nextSum, 1), 'mm') +
    statBox('Mưa to nhất', num(s.maxIntensity, 1), 'mm/giờ', s.maxIntensity > 0 ? 'lúc ' + fmtTime(s.maxTime) + ' ' + fmtDay(s.maxTime) : 'không có') +
    statBox('Xác suất mưa cao nhất', String(s.probMax), '%', s.wetHours + ' giờ có mưa') +
    '</div>' +
    '<div class="rain-area-chart" role="img" aria-label="Biểu đồ lượng mưa ' + esc(rangeTxt) + ' qua và tới">' + rainAreaChart(data, h) + '</div>' +
    '<div class="callout ' + (lvl.key === 'safe' ? 'info' : 'warn') + '">' + icon(lvl.key === 'safe' ? 'i-info' : 'i-warning') + '<span>' + esc(advice) + '</span></div>' +
    '<div class="rain-area-actions">' +
    '<a class="btn btn-outline btn-sm" href="#/overview?tab=flood&area=' + esc(area.id) + '">' + icon('i-road') + 'Dự đoán đường ngập ở khu vực này</a>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ask-ai="' + esc('Phân tích lượng mưa ' + rangeTxt + ' tới ở khu vực ' + area.name + ' và cho tôi lời khuyên') + '">' + icon('i-ai') + 'Hỏi AI</button>' +
    '<small class="muted">Nguồn: Open-Meteo · cập nhật ' + esc(fmtTime(data.fetchedAt)) + '</small></div>';
}

function statBox(label: string, value: string, unit: string, sub?: string) {
  return '<div class="stat-box"><span>' + esc(label) + '</span><b>' + esc(value) + ' <small>' + esc(unit) + '</small></b>' + (sub ? '<em>' + esc(sub) + '</em>' : '') + '</div>';
}

function rainAreaChart(r: AreaRain, hours: number): string {
  const daily = hours > 24;
  const bars = daily
    ? dailyTotals(r, r.nowIdx - hours, r.nowIdx + hours).map((d) => ({ label: fmtDay(d.day + 'T12:00'), mm: d.mm, future: d.future, title: fmtDay(d.day + 'T12:00') + ': ' + num(d.mm, 1) + ' mm' }))
    : r.mm.slice(Math.max(0, r.nowIdx - 24), r.nowIdx + 24).map((mm, i) => {
      const idx = Math.max(0, r.nowIdx - 24) + i;
      return { label: fmtTime(r.times[idx]), mm, future: idx >= r.nowIdx, title: fmtTime(r.times[idx]) + ' ' + fmtDay(r.times[idx]) + ': ' + num(mm, 1) + ' mm' };
    });
  const W = 720, H = 190, pl = 34, pr = 8, pt = 12, pb = 26;
  const iw = W - pl - pr, ih = H - pt - pb;
  const max = Math.max(daily ? 20 : 5, ...bars.map((b) => b.mm));
  const bw = iw / Math.max(1, bars.length);
  const nowX = pl + bars.findIndex((b) => b.future) * bw;
  let g = '';
  for (let i = 0; i <= 3; i++) {
    const y = pt + (ih * i) / 3;
    g += '<line class="grid-line" x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"></line>' +
      '<text class="axis-text" x="' + (pl - 5) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end">' + num(round1(max * (1 - i / 3)), 0) + '</text>';
  }
  const every = daily ? (bars.length > 10 ? 2 : 1) : 6;
  const rects = bars.map((b, i) => {
    const bh = Math.max(b.mm > 0 ? 1.5 : 0, (b.mm / max) * ih);
    const x = pl + i * bw + bw * 0.15;
    return '<rect class="' + (b.future ? 'bar-future' : 'bar-past') + '" x="' + x.toFixed(1) + '" y="' + (pt + ih - bh).toFixed(1) + '" width="' + Math.max(1.5, bw * 0.7).toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="2"><title>' + esc(b.title) + '</title></rect>' +
      (i % every === 0 ? '<text class="axis-text" x="' + (pl + i * bw + bw / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(b.label) + '</text>' : '');
  }).join('');
  const now = nowX > pl ? '<line x1="' + nowX.toFixed(1) + '" x2="' + nowX.toFixed(1) + '" y1="' + pt + '" y2="' + (pt + ih) + '" stroke="#b4232a" stroke-dasharray="3 3"></line>' +
    '<text class="axis-text" x="' + (nowX + 4).toFixed(1) + '" y="' + (pt + 10) + '" fill="#b4232a">Bây giờ</text>' : '';
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + g + rects + now + '</svg>' +
    '<div class="chart-key"><span><i class="k-past"></i>Đã mưa (mm' + (daily ? '/ngày' : '/giờ') + ')</span><span><i class="k-future"></i>Dự báo</span></div>';
}

async function useMyAreaForRain() {
  const btn = $<HTMLButtonElement>('#rainAreaGps');
  try {
    const fix = await locatePrecise(btn);
    v45.myArea = { id: 'vi-tri-cua-toi', name: 'Vị trí của tôi (±' + num(fix.accuracy, 0) + ' m)', lat: fix.lat, lng: fix.lng, note: 'Theo GPS của bạn', radiusKm: 1.5, riverside: true };
    initV45();
    selectRainArea('vi-tri-cua-toi');
  } catch (err) {
    toast('Không lấy được vị trí: ' + esc((err as Error).message), 'warn');
  }
}

/* ---------- Dự đoán đường ngập ---------- */
function initFloodMap() {
  if (!hasLeaflet()) return;
  if (v45.floodMap) { setTimeout(() => v45.floodMap.invalidateSize(), 60); return; }
  const host = $('#floodMap');
  if (!host) return;
  const map = window.L.map(host, { zoomControl: true, scrollWheelZoom: false, minZoom: 9, maxZoom: 18 }).setView([BASE.lat, BASE.lng], 14);
  makeTileLayer('street').addTo(map);
  v45.floodMap = map;
  v45.floodLayer = window.L.layerGroup().addTo(map);
  keepMapSized(map, host);
  const area = areaById($<HTMLSelectElement>('#floodArea')?.value) || AREAS[0];
  drawFloodArea(area);
}

function drawFloodArea(area: Area) {
  if (!v45.floodMap) return;
  v45.floodLayer.clearLayers();
  window.L.circle([area.lat, area.lng], { radius: area.radiusKm * 1000, color: '#0f6b4f', weight: 1.5, dashArray: '5 5', fill: false }).addTo(v45.floodLayer);
  v45.floodMap.setView([area.lat, area.lng], area.radiusKm > 1.9 ? 13 : 14);
}

function setFloodRise(v: number) {
  const input = $<HTMLInputElement>('#floodRise');
  const val = clamp(Math.round(v * 2) / 2, 0.5, 10);
  if (input) input.value = String(val);
  const out = $('#floodRiseOut');
  if (out) out.textContent = num(val, 1) + ' m';
}

async function autoFloodRise(area: Area): Promise<{ rise: number; why: string }> {
  const r = await fetchAreaRain(area.lat, area.lng);
  const s = summarizeRain(r, 72);
  let ratio: number | undefined;
  try { v45.river = v45.river || await fetchRiver(); ratio = riverSummary(v45.river).ratio; } catch { /* optional */ }
  const rise = estimateRise(s.next72 + s.past24, ratio);
  return { rise, why: 'mưa 24h qua ' + num(s.past24, 0) + ' mm + 72h tới ' + num(s.next72, 0) + ' mm' + (ratio ? ', lưu lượng sông gấp ' + num(ratio, 1) + ' lần trung bình' : '') };
}

async function runFlood(areaOverride?: Area, riseOverride?: number): Promise<FloodResult | null> {
  if (v45.floodBusy) return null;
  initFloodMap();
  const area = areaOverride || areaById($<HTMLSelectElement>('#floodArea')?.value) || AREAS[0];
  const sel = $<HTMLSelectElement>('#floodArea');
  if (sel) sel.value = area.id;
  if (riseOverride != null) setFloodRise(riseOverride);
  const rise = Number($<HTMLInputElement>('#floodRise')?.value) || 2;
  const host = $('#floodResult');
  const sub = $('#floodResultSub');
  const btn = $<HTMLButtonElement>('#floodRun');
  v45.floodBusy = true;
  if (btn) { btn.disabled = true; btn.innerHTML = icon('i-refresh', 'spin') + 'Đang phân tích…'; }
  drawFloodArea(area);
  const stage = (m: string) => { if (host) host.innerHTML = '<div class="flood-progress">' + icon('i-refresh', 'spin') + '<span>' + esc(m) + '</span></div>'; };
  try {
    const res = await analyzeFloodRoads(area, rise, stage);
    state.lastNetOk = Date.now();
    v45.floodResult = res;
    drawFloodResult(res);
    if (sub) sub.textContent = area.name + ' · nước dâng ' + num(rise, 1) + ' m';
    renderFloodResult(res);
    const ask = $<HTMLButtonElement>('#floodAskAi');
    if (ask) ask.disabled = false;
    return res;
  } catch (err) {
    if (host) host.innerHTML = '<div class="empty-box">' + icon('i-warning') + '<b>Không phân tích được</b><span>' + esc((err as Error).message) +
      '. Dịch vụ bản đồ có thể đang bận, hãy thử lại sau ít phút.</span></div>';
    throw err;
  } finally {
    v45.floodBusy = false;
    if (btn) { btn.disabled = false; btn.innerHTML = icon('i-road') + 'Phân tích đường ngập'; }
  }
}

function drawFloodResult(res: FloodResult) {
  if (!v45.floodMap) return;
  const L = window.L;
  res.rivers.forEach((w) => L.polyline(w.geom, { color: '#2f93b8', weight: w.kind === 'river' ? 5 : 2, opacity: 0.7 }).addTo(v45.floodLayer));
  const colors = { flooded: '#b4232a', risk: '#e08a0b', safe: '#5aa37f' };
  const groups: Record<string, Array<Array<[number, number]>>> = { flooded: [], risk: [], safe: [] };
  res.segments.forEach((s) => groups[s.state].push([s.a, s.b]));
  (['safe', 'risk', 'flooded'] as const).forEach((st) => {
    if (groups[st].length) L.polyline(groups[st], { color: colors[st], weight: st === 'safe' ? 2 : 5, opacity: st === 'safe' ? 0.55 : 0.95, interactive: false }).addTo(v45.floodLayer);
  });
  res.roads.slice(0, 8).forEach((r, i) => {
    L.marker(r.center, { icon: L.divIcon({ className: 'flood-num', html: '<span>' + (i + 1) + '</span>', iconSize: [22, 22], iconAnchor: [11, 11] }) })
      .bindTooltip(r.name + ': ngập ~' + fmtDistance(r.floodedM) + ', cao độ thấp nhất ' + num(r.minElev, 0) + ' m').addTo(v45.floodLayer);
  });
}

function renderFloodResult(res: FloodResult) {
  const host = $('#floodResult');
  if (!host) return;
  const pct = res.totalKm > 0 ? Math.round((res.floodedKm / res.totalKm) * 100) : 0;
  host.innerHTML =
    '<div class="flood-summary">' +
    statBox('Mực nước tham chiếu', num(res.waterLevel, 1), 'm', 'mặt sông ~' + num(res.riverRef, 1) + ' m + ' + num(res.rise, 1) + ' m') +
    statBox('Đường bị ngập', num(res.floodedKm, 1), 'km', pct + '% tổng ' + num(res.totalKm, 1) + ' km') +
    statBox('Có nguy cơ', num(res.riskKm, 1), 'km', 'cao hơn mực nước < 1 m') +
    '</div>' +
    (res.roads.length
      ? '<ol class="flood-roads">' + res.roads.slice(0, 12).map((r, i) =>
        '<li><button type="button" data-flood-zoom="' + r.center[0] + ',' + r.center[1] + '"><span class="fr-num">' + (i + 1) + '</span>' +
        '<span class="fr-body"><b>' + esc(r.name) + '</b><small>' + esc(highwayLabel(r.highway)) + ' · cao độ thấp nhất ' + num(r.minElev, 0) + ' m</small></span>' +
        '<span class="fr-len">' + (r.floodedM > 0 ? '<em class="fl">' + fmtDistance(r.floodedM) + ' ngập</em>' : '') + (r.riskM > 0 ? '<em class="rk">' + fmtDistance(r.riskM) + ' nguy cơ</em>' : '') + '</span></button></li>').join('') + '</ol>'
      : '<div class="empty-box">' + icon('i-check-circle') + '<b>Chưa có đoạn đường nào bị ngập ở mức nước này</b><span>Thử tăng mức nước dâng để xem các đoạn trũng nhất.</span></div>') +
    '<p class="hint">Phân tích ' + num(res.samplePoints) + ' điểm độ cao. Đây là ước tính theo địa hình, không tính đê, cống hay dòng chảy thực tế.</p>';
}

function floodResultForAi(res: FloodResult) {
  return {
    area: res.area.name, rise_m: res.rise, river_surface_m: res.riverRef, water_level_m: res.waterLevel,
    flooded_km: res.floodedKm, at_risk_km: res.riskKm, total_road_km: res.totalKm,
    roads: res.roads.slice(0, 10).map((r) => ({ name: r.name, type: highwayLabel(r.highway), flooded_m: Math.round(r.floodedM), at_risk_m: Math.round(r.riskM), lowest_elevation_m: Math.round(r.minElev), lat: +r.center[0].toFixed(5), lng: +r.center[1].toFixed(5) })),
    caveat: 'Ước tính từ mô hình độ cao 90 m, sai số vài mét; không tính đê, cống, dòng chảy.',
  };
}

/* ---------- Thủy văn & xả lũ ---------- */
function hydroNumbers(h: HydroBulletin): string {
  const parts: string[] = [];
  if (h.waterLevel != null) parts.push('Mực nước hồ ' + num(h.waterLevel, 1) + ' m');
  if (h.inflow != null) parts.push('lưu lượng về ' + num(h.inflow, 0) + ' m³/s');
  if (h.outflow != null) parts.push('xả ' + num(h.outflow, 0) + ' m³/s');
  return parts.join(' · ');
}

function renderHydroBulletins() {
  const host = $('#hydroBulletins');
  if (!host) return;
  if (!state.hydro.length) {
    host.innerHTML = '<div class="empty-box">' + icon('i-dam') + '<b>Chưa có thông báo xả lũ nào được cập nhật</b>' +
      '<span>Quản trị viên sẽ đăng lại thông báo chính thức của Thủy điện Bản Vẽ và Đài KTTV tại đây. Trong lúc chờ, hãy xem các nguồn chính thức bên cạnh.</span></div>';
    return;
  }
  const admin = isUserAdmin();
  host.innerHTML = state.hydro.slice(0, 8).map((h) => {
    const nums = hydroNumbers(h);
    return '<article class="hydro-item ' + h.level + '">' +
      '<div class="hi-top"><span class="pill ' + LEVEL_PILL[h.level] + '">' + esc(LEVEL_TEXT[h.level]) + '</span><small>' + esc(HYDRO_SOURCES[h.source]) + ' · ' + esc(fmtDateTime(h.createdAt)) + '</small></div>' +
      '<b>' + esc(h.title) + '</b>' +
      (nums ? '<div class="hi-nums">' + esc(nums) + '</div>' : '') +
      (h.body ? '<p>' + esc(h.body) + '</p>' : '') +
      '<div class="hi-foot">' + (h.url && /^https:\/\//.test(h.url) ? '<a href="' + esc(h.url) + '" target="_blank" rel="noopener">Văn bản gốc ' + icon('i-external') + '</a>' : '') +
      (admin ? '<button type="button" class="btn btn-ghost btn-xs" data-hydro-del="' + esc(h.id) + '">Xóa</button>' : '') + '</div></article>';
  }).join('');
}

async function loadHydro(force = false) {
  renderHydroBulletins();
  const rHost = $('#hydroRiver'), uHost = $('#hydroUpstream'), pill = $('#hydroRiverPill');
  if (v45.hydroLoaded && !force) { renderRiver(); renderUpstream(); return; }
  v45.hydroLoaded = true;
  if (rHost) rHost.innerHTML = '<div class="skeleton-stack"><div class="skeleton-card"></div></div>';
  if (uHost) uHost.innerHTML = '<div class="skeleton-stack"><div class="skeleton-card short"></div></div>';
  const [river, up] = await Promise.allSettled([fetchRiver(), fetchAreaRain(19.27, 104.42)]);
  if (river.status === 'fulfilled') { v45.river = river.value; v45.riverError = ''; state.lastNetOk = Date.now(); }
  else { v45.riverError = (river.reason as Error)?.message || 'lỗi'; if (pill) pill.textContent = 'Không tải được'; }
  if (up.status === 'fulfilled') v45.upstream = up.value;
  renderRiver();
  renderUpstream();
  renderHotNews();
}

function renderRiver() {
  const host = $('#hydroRiver'), pill = $('#hydroRiverPill');
  if (!host) return;
  if (!v45.river) {
    host.innerHTML = '<div class="empty-box">' + icon('i-warning') + '<b>Không tải được lưu lượng sông</b><span>' + esc(v45.riverError || '') + '</span><button type="button" class="btn btn-outline btn-xs" data-hydro-retry>Thử lại</button></div>';
    return;
  }
  const r = v45.river, s = riverSummary(r);
  if (pill) { pill.className = 'pill ' + LEVEL_PILL[s.level]; pill.textContent = s.level === 'safe' ? 'Bình thường' : s.level === 'watch' ? 'Lên cao' : 'Lũ lớn'; }
  const from = Math.max(0, r.todayIdx - 7), to = Math.min(r.days.length, r.todayIdx + 8);
  const q = r.q.slice(from, to), mean = r.mean.slice(from, to), days = r.days.slice(from, to);
  const W = 520, H = 150, pl = 40, pb = 22, pt = 10;
  const max = Math.max(...q, ...mean, 10) * 1.1;
  const x = (i: number) => pl + (i * (W - pl - 8)) / Math.max(1, q.length - 1);
  const y = (v: number) => pt + (H - pt - pb) * (1 - v / max);
  const line = (arr: number[]) => arr.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1)).join(' ');
  const ti = r.todayIdx - from;
  host.innerHTML =
    '<div class="rain-stats three">' +
    statBox('Hôm nay', num(Math.round(s.now)), 'm³/s', 'trung bình mùa: ' + num(Math.round(s.mean)) + ' m³/s') +
    statBox('Đỉnh 7 ngày tới', num(Math.round(s.peak)), 'm³/s', 'ngày ' + fmtDay(s.peakDay)) +
    statBox('So với trung bình', '×' + num(s.ratio, 1), '', s.trend > 5 ? 'đang tăng' : s.trend < -5 ? 'đang giảm' : 'ổn định') +
    '</div>' +
    '<svg class="river-chart" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' +
    '<path d="' + line(mean) + '" fill="none" stroke="#8aa1a8" stroke-dasharray="4 3" stroke-width="1.5"></path>' +
    '<path d="' + line(q) + '" fill="none" stroke="#2f93b8" stroke-width="2.5"></path>' +
    (ti >= 0 && ti < q.length ? '<line x1="' + x(ti).toFixed(1) + '" x2="' + x(ti).toFixed(1) + '" y1="' + pt + '" y2="' + (H - pb) + '" stroke="#b4232a" stroke-dasharray="3 3"></line>' : '') +
    days.map((d, i) => (i % 3 === 0 ? '<text class="axis-text" x="' + x(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + fmtDay(d + 'T12:00') + '</text>' : '')).join('') +
    '<text class="axis-text" x="' + (pl - 4) + '" y="' + (y(max / 1.1) + 3).toFixed(1) + '" text-anchor="end">' + num(Math.round(max / 1.1)) + '</text>' +
    '</svg><div class="chart-key"><span><i class="k-line"></i>Lưu lượng (mô hình)</span><span><i class="k-dash"></i>Trung bình nhiều năm</span></div>' +
    '<p class="hint">GloFAS mô phỏng lưu lượng theo ngày (lưới ~5 km), không phải số đo tại trạm và chưa tính đầy đủ điều tiết của hồ thủy điện.</p>';
}

function renderUpstream() {
  const host = $('#hydroUpstream');
  if (!host) return;
  if (!v45.upstream) { host.innerHTML = '<div class="empty-box">' + icon('i-warning') + '<b>Không tải được mưa thượng nguồn</b></div>'; return; }
  const s24 = summarizeRain(v45.upstream, 24), s72 = summarizeRain(v45.upstream, 72);
  const warn = s72.nextSum >= 100 || s24.pastSum >= 80;
  host.innerHTML =
    '<div class="rain-stats">' +
    statBox('Đã mưa 24h qua', num(s24.pastSum, 1), 'mm') + statBox('Đã mưa 3 ngày qua', num(s72.pastSum, 1), 'mm') +
    statBox('Dự báo 24h tới', num(s24.nextSum, 1), 'mm') + statBox('Dự báo 3 ngày tới', num(s72.nextSum, 1), 'mm') +
    '</div>' +
    '<div class="callout ' + (warn ? 'warn' : 'info') + '">' + icon(warn ? 'i-warning' : 'i-info') + '<span>' +
    (warn ? '<b>Mưa thượng nguồn lớn.</b> Hồ Bản Vẽ có thể phải vận hành xả lũ; theo dõi thông báo chính thức và tránh xa bãi bồi, bến đò ven sông Lam.'
      : 'Mưa thượng nguồn chưa đáng kể. Tiếp tục theo dõi trước các đợt mưa lớn.') + '</span></div>' +
    '<a class="btn btn-ghost btn-sm" href="#/overview?tab=rain&area=ban-ve">' + icon('i-rain') + 'Xem chi tiết mưa thượng nguồn</a>';
}

/* ---------- Firestore streams for v4.5 collections ---------- */
function startV45Streams() {
  subscribeHotNews((items) => { state.hotNews = items; renderHotNews(); renderAdminPublish(); }, (e) => console.warn('[hotNews]', e.message));
  subscribeHydroBulletins((items) => { state.hydro = items; renderHydroBulletins(); renderHotNews(); renderRiskViews(); }, (e) => console.warn('[hydro]', e.message));
  resubscribeForum();
  // River summary feeds automatic hot-news alerts; load quietly in the background.
  setTimeout(() => { fetchRiver().then((r) => { v45.river = r; renderHotNews(); }).catch(() => { /* optional */ }); }, 2500);
}

function resubscribeForum() {
  if (v45.forumUnsub) v45.forumUnsub();
  v45.forumUnsub = subscribeForumPosts(state.forumLimit + 1, (items) => {
    state.forum = items;
    state.forumLoading = false;
    state.forumError = '';
    renderForum();
    renderHotNews();
  }, (e) => { state.forumLoading = false; state.forumError = e.message; renderForum(); });
}

/* ---------- Cộng đồng (diễn đàn) ---------- */
function renderForum() {
  const compose = $('#forumCompose'), locked = $('#forumLocked');
  if (compose && locked) {
    compose.hidden = !state.user;
    locked.hidden = !!state.user;
  }
  if (state.user) {
    const name = state.user.displayName || state.userProfile?.displayName || state.user.email || 'Bạn';
    const n = $('#forumComposeName'); if (n) n.textContent = name;
    const av = $('#forumAvatar'); if (av) av.textContent = name.trim().charAt(0).toUpperCase() || 'B';
    const areaIn = $<HTMLInputElement>('#forumArea');
    if (areaIn && !areaIn.value) areaIn.value = state.memberProfile?.communeZone || state.userProfile?.homeArea || '';
  }
  $$('#forumSort [data-sort]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-sort') === state.forumSort));
  $$('#forumFilter [data-topic]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-topic') === state.forumTopic));
  const host = $('#forumList');
  if (!host) return;
  if (!isFirebaseConfigured) { host.innerHTML = '<div class="empty-box">' + icon('i-database') + '<b>Chưa kết nối máy chủ dữ liệu</b></div>'; return; }
  if (state.forumLoading) { host.innerHTML = '<div class="skeleton-stack"><div class="skeleton-card tall"></div><div class="skeleton-card tall"></div></div>'; return; }
  if (state.forumError) { host.innerHTML = '<div class="empty-box">' + icon('i-warning') + '<b>Không tải được diễn đàn</b><span>' + esc(state.forumError) + '</span></div>'; return; }
  let posts = state.forum.slice(0, state.forumLimit);
  if (state.forumTopic !== 'all') posts = posts.filter((p) => p.topic === state.forumTopic);
  if (state.forumSort === 'hot') posts = posts.slice().sort((a, b) => (b.likeCount * 2 + b.commentCount) - (a.likeCount * 2 + a.commentCount));
  const more = $('#forumMore');
  if (more) more.hidden = state.forum.length <= state.forumLimit;
  if (!posts.length) {
    host.innerHTML = '<div class="empty-box">' + icon('i-chat') + '<b>Chưa có bài viết' + (state.forumTopic !== 'all' ? ' trong chủ đề này' : '') + '</b><span>' +
      (state.user ? 'Hãy là người đầu tiên chia sẻ tình hình nơi bạn ở.' : 'Đăng nhập để bắt đầu chia sẻ.') + '</span></div>';
    return;
  }
  // Keep open comment boxes and loaded media across re-renders.
  const keep = new Map<string, HTMLElement>();
  $$('.forum-post', host).forEach((el) => { const id = el.getAttribute('data-post'); if (id) keep.set(id, el); });
  const html = posts.map((p) => forumPostHtml(p)).join('');
  host.innerHTML = html;
  posts.forEach((p) => {
    const old = keep.get(p.id);
    const el = host.querySelector('[data-post="' + CSS.escape(p.id) + '"]');
    if (!old || !el) return;
    old.querySelectorAll('[data-media-slot]').forEach((slot) => {
      if (slot.getAttribute('data-loaded') === '1') {
        const target = el.querySelector('[data-media-slot="' + slot.getAttribute('data-media-slot') + '"]');
        if (target) target.replaceWith(slot);
      }
    });
    if (v45.openComments.has(p.id)) renderCommentBox(p.id);
  });
  checkLikes(posts);
}

function forumPostHtml(p: ForumPost): string {
  const mine = !!(state.user && p.authorUid === state.user.uid);
  const canDel = mine || isUserAdmin();
  const liked = v45.forumLiked.has(p.id);
  const imgs = p.media.filter((m) => m.kind === 'image');
  const others = p.media.filter((m) => m.kind !== 'image');
  const mediaHtml =
    (imgs.length ? '<div class="fp-images n' + Math.min(imgs.length, 4) + '">' + imgs.map((m) =>
      '<button type="button" class="fp-img" data-forum-img="' + esc(p.id) + '|' + esc(m.id) + '" aria-label="Xem ảnh lớn">' +
      (m.thumb ? '<img src="' + esc(m.thumb) + '" alt="Ảnh do ' + esc(p.authorName) + ' chia sẻ" loading="lazy">' : icon('i-image')) + '</button>').join('') + '</div>' : '') +
    others.map((m) => '<div class="fp-media" data-media-slot="' + esc(m.id) + '">' +
      '<button type="button" class="fp-play ' + m.kind + '" data-forum-media="' + esc(p.id) + '|' + esc(m.id) + '">' +
      (m.kind === 'video' && m.thumb ? '<img src="' + esc(m.thumb) + '" alt="">' : '') +
      '<span class="fp-play-btn">' + icon(m.kind === 'video' ? 'i-video' : 'i-mic') + '<b>' + (m.kind === 'video' ? 'Xem video' : 'Nghe ghi âm') + '</b>' +
      '<small>' + (m.duration ? fmtDur(m.duration) + ' · ' : '') + fmtBytes(m.bytes) + '</small></span></button></div>').join('');
  return '<article class="card forum-post' + (mine ? ' is-mine' : '') + '" data-post="' + esc(p.id) + '">' +
    '<header class="fp-head"><span class="user-avatar">' + esc((p.authorName.trim().charAt(0) || '?').toUpperCase()) + '</span>' +
    '<div class="fp-who"><b>' + esc(p.authorName) + '</b><small>' + esc(timeAgo(p.createdAt)) + (p.area ? ' · ' + esc(p.area) : '') + '</small></div>' +
    '<span class="pill topic-' + esc(p.topic) + '">' + esc(FORUM_TOPICS[p.topic]) + '</span></header>' +
    (p.text ? '<p class="fp-text">' + esc(p.text).replace(/\n/g, '<br>') + '</p>' : '') + mediaHtml +
    '<footer class="fp-actions">' +
    '<button type="button" class="fp-act' + (liked ? ' is-on' : '') + '" data-forum-like="' + esc(p.id) + '" aria-pressed="' + liked + '">' + icon('i-heart') + '<span>' + (p.likeCount || '') + ' Thích</span></button>' +
    '<button type="button" class="fp-act" data-forum-comments="' + esc(p.id) + '">' + icon('i-chat') + '<span>' + (p.commentCount || '') + ' Bình luận</span></button>' +
    (canDel ? '<button type="button" class="fp-act danger" data-forum-del="' + esc(p.id) + '">Xóa</button>' : '') +
    '</footer><div class="fp-comments" id="fpc-' + esc(p.id) + '" hidden></div></article>';
}

function fmtDur(sec: number) { const s = Math.round(sec); return Math.floor(s / 60) + ':' + pad2(s % 60); }

async function checkLikes(posts: ForumPost[]) {
  if (!state.user) return;
  const uid = state.user.uid;
  const todo = posts.filter((p) => !v45.forumLikeChecked.has(p.id)).slice(0, 20);
  if (!todo.length) return;
  todo.forEach((p) => v45.forumLikeChecked.add(p.id));
  const res = await Promise.allSettled(todo.map((p) => hasLiked(p.id, uid)));
  let changed = false;
  res.forEach((r, i) => { if (r.status === 'fulfilled' && r.value) { v45.forumLiked.add(todo[i].id); changed = true; } });
  if (changed) renderForum();
}

async function toggleForumLike(postId: string) {
  if (!state.user) { toast('Đăng nhập để thả tim bài viết.', 'warn'); return; }
  const on = !v45.forumLiked.has(postId);
  if (on) v45.forumLiked.add(postId); else v45.forumLiked.delete(postId);
  const p = state.forum.find((x) => x.id === postId);
  if (p) p.likeCount = Math.max(0, p.likeCount + (on ? 1 : -1));
  renderForum();
  try { await setLike(postId, state.user.uid, on); }
  catch (err) {
    if (on) v45.forumLiked.delete(postId); else v45.forumLiked.add(postId);
    toast('Không lưu được lượt thích: ' + esc((err as Error).message), 'err');
  }
}

function toggleComments(postId: string) {
  const box = $('#fpc-' + CSS.escape(postId));
  if (!box) return;
  if (v45.openComments.has(postId)) {
    v45.openComments.get(postId)!();
    v45.openComments.delete(postId);
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = '<div class="skeleton-card short"></div>';
  const unsub = subscribeComments(postId, (items) => { v45.comments.set(postId, items); renderCommentBox(postId); },
    (e) => { box.innerHTML = '<p class="hint">Không tải được bình luận: ' + esc(e.message) + '</p>'; });
  v45.openComments.set(postId, unsub);
}

function renderCommentBox(postId: string) {
  const box = $('#fpc-' + CSS.escape(postId));
  if (!box) return;
  box.hidden = false;
  const items = v45.comments.get(postId) || [];
  const post = state.forum.find((p) => p.id === postId);
  const draft = (box.querySelector('textarea') as HTMLTextAreaElement | null)?.value || '';
  box.innerHTML = (items.length ? items.map((c) => {
    const canDel = !!state.user && (c.authorUid === state.user.uid || isUserAdmin() || post?.authorUid === state.user.uid);
    return '<div class="fc-item"><span class="user-avatar sm">' + esc((c.authorName.charAt(0) || '?').toUpperCase()) + '</span><div><b>' + esc(c.authorName) + '</b> <small>' + esc(timeAgo(c.createdAt)) + '</small>' +
      '<p>' + esc(c.text) + '</p>' + (canDel ? '<button type="button" class="link-btn" data-comment-del="' + esc(postId) + '|' + esc(c.id) + '">Xóa</button>' : '') + '</div></div>';
  }).join('') : '<p class="hint">Chưa có bình luận.</p>') +
    (state.user
      ? '<form class="fc-form" data-comment-form="' + esc(postId) + '"><label class="sr-only" for="fcin-' + esc(postId) + '">Viết bình luận</label><textarea id="fcin-' + esc(postId) + '" rows="1" maxlength="600" placeholder="Viết bình luận…" required>' + esc(draft) + '</textarea><button type="submit" class="btn btn-primary btn-xs">Gửi</button></form>'
      : '<p class="hint"><a href="#/account?next=community">Đăng nhập</a> để bình luận.</p>');
}

async function openForumImage(postId: string, mediaId: string) {
  const p = state.forum.find((x) => x.id === postId);
  const m = p?.media.find((x) => x.id === mediaId);
  if (!p || !m) return;
  if (m.thumb) openPhotoDialog(m.thumb, 'Đang tải ảnh đầy đủ…');
  try {
    const src = await loadForumMedia(postId, m);
    if (!src) { toast('Ảnh đang được tải lên, thử lại sau giây lát.', 'warn'); return; }
    openPhotoDialog(src, p.authorName + (p.area ? ' · ' + p.area : '') + ' · ' + fmtDateTime(p.createdAt));
  } catch (err) { toast('Không tải được ảnh: ' + esc((err as Error).message), 'err'); }
}

async function playForumMedia(postId: string, mediaId: string, btn: HTMLElement) {
  const p = state.forum.find((x) => x.id === postId);
  const m = p?.media.find((x) => x.id === mediaId);
  const slot = btn.closest('[data-media-slot]') as HTMLElement | null;
  if (!p || !m || !slot) return;
  btn.setAttribute('disabled', '');
  const label = btn.querySelector('b');
  if (label) label.textContent = 'Đang tải…';
  try {
    const src = await loadForumMedia(postId, m);
    if (!src) { if (label) label.textContent = 'Đang tải lên, thử lại sau'; btn.removeAttribute('disabled'); return; }
    slot.innerHTML = m.kind === 'video'
      ? '<video controls autoplay playsinline preload="metadata" src="' + src + '"></video>'
      : '<audio controls autoplay src="' + src + '"></audio>';
    slot.setAttribute('data-loaded', '1');
  } catch (err) {
    if (label) label.textContent = 'Lỗi tải, bấm để thử lại';
    btn.removeAttribute('disabled');
    toast('Không tải được tệp: ' + esc((err as Error).message), 'err');
  }
}

/* --- compose: images, video, audio --- */
function shrinkImage(file: File | Blob, maxSide: number, quality: number): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      const k = Math.min(1, maxSide / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const ctx = c.getContext('2d');
      if (!ctx) { URL.revokeObjectURL(url); reject(new Error('Canvas')); return; }
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve({ dataUrl: c.toDataURL('image/jpeg', quality), width: c.width, height: c.height });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Không đọc được ảnh')); };
    img.src = url;
  });
}

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(b); });
}

function videoPoster(file: File): Promise<{ thumb?: string; duration?: number; width?: number; height?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = url;
    const done = (r: { thumb?: string; duration?: number; width?: number; height?: number }) => { URL.revokeObjectURL(url); resolve(r); };
    const timer = setTimeout(() => done({}), 6000);
    v.onloadedmetadata = () => { try { v.currentTime = Math.min(1, (v.duration || 2) / 3); } catch { clearTimeout(timer); done({ duration: v.duration }); } };
    v.onseeked = () => {
      clearTimeout(timer);
      try {
        const k = Math.min(1, 480 / Math.max(v.videoWidth, v.videoHeight));
        const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
        c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
        done({ thumb: c.toDataURL('image/jpeg', 0.6), duration: v.duration, width: v.videoWidth, height: v.videoHeight });
      } catch { done({ duration: v.duration }); }
    };
    v.onerror = () => { clearTimeout(timer); done({}); };
  });
}

async function addForumImages(files: FileList | null) {
  if (!files || !files.length) return;
  const room = MEDIA_LIMITS.images - v45.compose.filter((x) => x.meta.kind === 'image').length;
  if (room <= 0) { toast('Tối đa ' + MEDIA_LIMITS.images + ' ảnh mỗi bài.', 'warn'); return; }
  for (const f of Array.from(files).slice(0, room)) {
    if (!/^image\//.test(f.type)) continue;
    try {
      const full = await shrinkImage(f, 1280, 0.72);
      const thumb = await shrinkImage(f, 360, 0.6);
      v45.compose.push({ meta: { id: uid('m'), kind: 'image', mime: 'image/jpeg', bytes: Math.round(full.dataUrl.length * 0.75), width: full.width, height: full.height, thumb: thumb.dataUrl }, dataUrl: full.dataUrl });
    } catch (err) { toast('Bỏ qua một ảnh: ' + esc((err as Error).message), 'warn'); }
  }
  renderComposeMedia();
}

async function addForumVideo(file: File | undefined) {
  if (!file) return;
  if (!/^video\//.test(file.type)) { toast('Tệp không phải video.', 'warn'); return; }
  if (file.size > MEDIA_LIMITS.videoBytes) { toast('Video ' + fmtBytes(file.size) + ' quá lớn. Hãy quay ngắn hơn (tối đa ' + fmtBytes(MEDIA_LIMITS.videoBytes) + ', khoảng 30 giây ở chất lượng thấp).', 'warn', 7000); return; }
  if (v45.compose.some((x) => x.meta.kind === 'video')) { toast('Mỗi bài chỉ một video.', 'warn'); return; }
  const poster = await videoPoster(file);
  const dataUrl = await blobToDataUrl(file);
  v45.compose.push({ meta: { id: uid('m'), kind: 'video', mime: file.type, bytes: file.size, ...poster }, dataUrl });
  renderComposeMedia();
}

async function toggleRecording() {
  const btn = $('#forumRecord');
  if (v45.recorder && v45.recorder.state === 'recording') { v45.recorder.stop(); return; }
  if (v45.compose.some((x) => x.meta.kind === 'audio')) { toast('Mỗi bài chỉ một đoạn ghi âm. Xóa đoạn cũ để ghi lại.', 'warn'); return; }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { toast('Thiết bị này không hỗ trợ ghi âm trên trình duyệt.', 'warn'); return; }
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { toast('Bạn chưa cho phép dùng micro.', 'warn'); return; }
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
  const parts: Blob[] = [];
  const started = Date.now();
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  rec.onstop = async () => {
    clearInterval(v45.recordTimer);
    stream.getTracks().forEach((t) => t.stop());
    if (btn) { btn.classList.remove('is-recording'); btn.innerHTML = icon('i-mic') + '<span>Ghi âm</span>'; }
    const blob = new Blob(parts, { type: rec.mimeType || 'audio/webm' });
    if (blob.size < 500) return;
    const dataUrl = await blobToDataUrl(blob);
    v45.compose.push({ meta: { id: uid('m'), kind: 'audio', mime: blob.type, bytes: blob.size, duration: (Date.now() - started) / 1000 }, dataUrl });
    renderComposeMedia();
  };
  rec.start(1000);
  v45.recorder = rec;
  const tick = () => {
    const sec = (Date.now() - started) / 1000;
    if (btn) btn.innerHTML = '<span class="rec-dot"></span><span>Dừng · ' + fmtDur(sec) + '</span>';
    if (sec >= MEDIA_LIMITS.audioSeconds && rec.state === 'recording') rec.stop();
  };
  if (btn) btn.classList.add('is-recording');
  tick();
  v45.recordTimer = setInterval(tick, 500);
}

function renderComposeMedia() {
  const host = $('#forumMediaPreview');
  if (!host) return;
  host.innerHTML = v45.compose.map((x, i) => {
    const m = x.meta;
    const body = m.kind === 'image' ? '<img src="' + esc(m.thumb || '') + '" alt="">'
      : m.kind === 'video' ? (m.thumb ? '<img src="' + esc(m.thumb) + '" alt="">' : '') + '<span class="fm-tag">' + icon('i-video') + (m.duration ? fmtDur(m.duration) : 'Video') + '</span>'
        : '<audio controls src="' + x.dataUrl + '"></audio>';
    return '<div class="fm-item ' + m.kind + '">' + body + '<small>' + fmtBytes(m.bytes) + '</small>' +
      '<button type="button" class="fm-del" data-compose-del="' + i + '" aria-label="Bỏ tệp này">×</button></div>';
  }).join('');
}

async function submitForumPost(e: Event) {
  e.preventDefault();
  if (!state.user) { toast('Đăng nhập để đăng bài.', 'warn'); return; }
  if (v45.recorder && v45.recorder.state === 'recording') { toast('Hãy dừng ghi âm trước khi đăng.', 'warn'); return; }
  const text = ($<HTMLTextAreaElement>('#forumText')?.value || '').trim();
  const area = $<HTMLInputElement>('#forumArea')?.value || '';
  const topic = ($<HTMLSelectElement>('#forumTopic')?.value || 'tinh-hinh') as ForumTopic;
  if (!text && !v45.compose.length) { showInlineAlert('#forumMsg', 'Hãy viết nội dung hoặc thêm ảnh, video, ghi âm.', 'err'); return; }
  showInlineAlert('#forumMsg', '');
  const btn = $<HTMLButtonElement>('#forumSubmit');
  if (btn) { btn.disabled = true; btn.innerHTML = icon('i-refresh', 'spin') + 'Đang đăng…'; }
  const name = state.user.displayName || state.memberProfile?.displayName || state.userProfile?.displayName || (state.user.email || 'Thành viên').split('@')[0];
  try {
    await createForumPost({ authorUid: state.user.uid, authorName: name, text, area, topic }, v45.compose, (d, t) => {
      if (btn) btn.innerHTML = icon('i-refresh', 'spin') + 'Đang tải tệp ' + Math.round((d / t) * 100) + '%';
    });
    v45.compose = [];
    renderComposeMedia();
    const ta = $<HTMLTextAreaElement>('#forumText'); if (ta) ta.value = '';
    toast('Đã đăng bài lên diễn đàn cộng đồng.', 'ok');
    logAudit('forum.post', 'Đăng bài diễn đàn' + (area ? ' · ' + area : ''));
  } catch (err) {
    showInlineAlert('#forumMsg', 'Không đăng được: ' + (err as Error).message, 'err');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = icon('i-send') + 'Đăng bài'; }
  }
}

/* ---------- Admin: hot news & hydro bulletins ---------- */
function renderAdminPublish() {
  const host = $('#annAdminList');
  if (!host) return;
  const now = Date.now();
  const items = state.hotNews.slice(0, 10);
  host.innerHTML = items.length ? '<b class="aml-title">Đã đăng</b>' + items.map((n) => {
    const expired = new Date(n.expiresAt).getTime() <= now;
    return '<div class="aml-item' + (expired ? ' is-expired' : '') + '"><span class="pill ' + LEVEL_PILL[n.level] + '">' + esc(LEVEL_TEXT[n.level]) + '</span>' +
      '<span class="aml-text"><b>' + esc(n.title) + '</b><small>' + (expired ? 'Đã hết hạn' : 'Hiển thị tới ' + fmtDateTime(n.expiresAt)) + '</small></span>' +
      '<button type="button" class="btn btn-ghost btn-xs" data-ann-del="' + esc(n.id) + '">Xóa</button></div>';
  }).join('') : '';
}

function parseNumOrNull(v: string | undefined): number | null {
  const n = parseCoord(v);
  return isFinite(n) ? n : null;
}

/* ---------- Local intent router (works without the AI server) ---------- */
function localIntent(q: string): { page: string; params?: Record<string, string>; label: string; hint?: string } | null {
  const t = fold(q);
  const has = (...w: string[]) => w.some((x) => t.includes(x));
  if (has('gui bao cao', 'bao cao diem', 'bao cao sat', 'bao cao ngap', 'muon bao cao', 'bao diem')) return { page: 'report', label: 'Gửi báo cáo', hint: 'Chọn loại sự cố, bấm “Lấy vị trí GPS” rồi thêm ảnh và mô tả.' };
  if (has('xa lu', 'ban ve', 'thuy dien', 'muc nuoc ho', 'thuy van', 'luu luong')) return { page: 'overview', params: { tab: 'hydro' }, label: 'Thủy văn & xả lũ' };
  if (has('duong nao ngap', 'duong ngap', 'ngap duong', 'nuoc dang', 'nuoc len', 'dang 1 m', 'dang 2 m', 'dang 3 m')) return { page: 'overview', params: { tab: 'flood' }, label: 'Dự đoán đường ngập', hint: 'Chọn khu vực, kéo thanh mực nước rồi bấm Phân tích.' };
  if (has('dang bai', 'chia se', 'dien dan', 'cong dong', 'quay video', 'ghi am', 'dang anh')) return { page: 'community', label: 'Cộng đồng' };
  if (has('dang nhap', 'dang ky', 'tai khoan', 'mat khau', 'quen mat khau')) return { page: 'account', label: 'Tài khoản' };
  if (has('tin nong', 'thong bao moi', 'tin moi')) return { page: 'overview', params: { tab: 'hot' }, label: 'Tin nóng' };
  if (has('tin hien truong', 'bang tin')) return { page: 'overview', params: { tab: 'live' }, label: 'Tin hiện trường' };
  if (has('mua o', 'mua tai', 'luong mua', 'mua khu vuc', 'thuong nguon', 'mua bao nhieu')) {
    const a = findArea(q);
    return { page: 'overview', params: { tab: 'rain', ...(a ? { area: a.id } : {}) }, label: 'Mưa theo khu vực' };
  }
  if (has('du bao', 'chi so r', 'rui ro', 'mo phong')) return { page: 'forecast', label: 'Dự báo & rủi ro' };
  if (has('ban do', 'tru an', 'noi an toan', 'tim duong', 'chi duong', 'so tan', 'vi tri cua toi')) return { page: 'map', label: 'Bản đồ' };
  if (has('danh sach bao cao', 'tim bao cao', 'xem bao cao')) return { page: 'reports', label: 'Danh sách báo cáo' };
  if (has('huong dan', 'tui so tan', 'so khan cap', 'cach dung', 'chuan bi gi')) return { page: 'guide', label: 'Hướng dẫn' };
  if (has('cong thuc', 'phuong phap', 'ahp')) return { page: 'method', label: 'Phương pháp' };
  return null;
}

/* ---------- AI tools added in v4.5 ---------- */
const V45_AI_TOOLS: Record<string, ToolHandler> = {
  open_page: (input: any) => {
    const page = String(input.page || '');
    if (ROUTES.indexOf(page) < 0) throw new Error('Trang không tồn tại.');
    if (page === 'admin') throw new Error('Không mở trang quản trị qua trợ lý.');
    const params: Record<string, string> = {};
    if (page === 'overview' && HUB_TABS.includes(input.tab)) params.tab = input.tab;
    if (input.area && areaById(String(input.area))) params.area = areaById(String(input.area))!.id;
    if (page === 'reports' && input.query) params.q = String(input.query).slice(0, 80);
    // Keep the chat visible: on wide screens navigate right away, on phones after a short delay so the reply is seen.
    setTimeout(() => navigateTo(page, params), window.innerWidth < 900 ? 1800 : 300);
    return { opened: page + (params.tab ? ' › ' + params.tab : ''), title: ROUTE_TITLES[page] };
  },

  rain_by_area: async (input: any) => {
    let area: Area | null = input.area ? areaById(String(input.area)) : null;
    if (!area && isValidLatLng(input.lat, input.lng)) area = { id: 'toa-do', name: 'Tọa độ ' + num(input.lat, 4) + ', ' + num(input.lng, 4), lat: input.lat, lng: input.lng, note: '', radiusKm: 1.5, riverside: true };
    if (!area) return { areas: AREAS.map((a) => ({ id: a.id, name: a.name, note: a.note })), note: 'Hãy chọn một khu vực (id) hoặc truyền tọa độ.' };
    const r = await fetchAreaRain(area.lat, area.lng);
    const s24 = summarizeRain(r, 24), s72 = summarizeRain(r, 72), s7 = summarizeRain(r, 168);
    const lvl = rainLevel(s24.nextSum, s24.maxIntensity);
    return {
      area: area.name, area_id: area.id,
      past_mm: { h24: s24.pastSum, h72: s72.pastSum, d7: s7.pastSum },
      forecast_mm: { h24: s24.nextSum, h72: s72.nextSum, d7: s7.nextSum },
      max_intensity_next24_mm_h: s24.maxIntensity, peak_at: s24.maxIntensity > 0 ? fmtTime(s24.maxTime) + ' ' + fmtDay(s24.maxTime) : null,
      max_probability_pct: s24.probMax, rain_level: lvl.label, w_rain: lvl.w, source: 'Open-Meteo',
    };
  },

  hydro_status: async () => {
    const [river, up] = await Promise.allSettled([fetchRiver(), fetchAreaRain(19.27, 104.42)]);
    if (river.status === 'fulfilled') v45.river = river.value;
    const rs = river.status === 'fulfilled' ? riverSummary(river.value) : null;
    const u24 = up.status === 'fulfilled' ? summarizeRain(up.value, 24) : null;
    const u72 = up.status === 'fulfilled' ? summarizeRain(up.value, 72) : null;
    return {
      official_bulletins: state.hydro.slice(0, 5).map((h) => ({ source: HYDRO_SOURCES[h.source], level: LEVEL_TEXT[h.level], title: h.title, details: [hydroNumbers(h), h.body].filter(Boolean).join(' — ').slice(0, 400), posted: fmtDateTime(h.createdAt) + ' (' + timeAgo(h.createdAt) + ')' })),
      bulletins_note: state.hydro.length ? 'Do quản trị viên nhập lại từ văn bản chính thức.' : 'Chưa có thông báo xả lũ nào được cập nhật trong ứng dụng; khuyên người dùng xem hochuathuydien.evn.com.vn và nchmf.gov.vn.',
      song_lam_discharge: rs ? { today_m3s: Math.round(rs.now), seasonal_mean_m3s: Math.round(rs.mean), peak_next7d_m3s: Math.round(rs.peak), peak_day: fmtDay(rs.peakDay), ratio_to_mean: +rs.ratio.toFixed(2), level: rs.level, source: 'GloFAS (mô hình)' } : 'không tải được',
      ban_ve_upstream_rain_mm: u24 && u72 ? { past24: u24.pastSum, past72: u72.pastSum, next24: u24.nextSum, next72: u72.nextSum } : 'không tải được',
      reservoir_reference: { normal_water_level_m: 200, dead_water_level_m: 155 },
    };
  },

  flood_road_risk: async (input: any) => {
    const area = (input.area && areaById(String(input.area))) || AREAS[0];
    let rise = Number(input.rise_m);
    let why = 'do người dùng chọn';
    if (!isFinite(rise) || rise <= 0) {
      try { const a = await autoFloodRise(area); rise = a.rise; why = 'ước lượng thô từ ' + a.why; } catch { rise = 2; why = 'mặc định (không tải được mưa)'; }
    }
    rise = clamp(rise, 0.5, 10);
    if (state.tab !== 'overview' || state.hubTab !== 'flood') navigateTo('overview', { tab: 'flood', area: area.id });
    await new Promise((r) => setTimeout(r, 350));
    const res = await runFlood(area, rise);
    if (!res) throw new Error('Đang có một phân tích khác chạy, thử lại sau.');
    return { ...floodResultForAi(res), rise_reason: why };
  },

  community_posts: (input: any) => {
    const q = fold(String(input.query || ''));
    const lim = clampInt(input.limit, 1, 15, 8);
    const rows = state.forum.filter((p) => (!input.topic || input.topic === 'any' || p.topic === input.topic) && (!q || fold(p.text + ' ' + p.area).includes(q)));
    return {
      posts: rows.slice(0, lim).map((p) => ({ author: p.authorName, area: p.area || null, topic: FORUM_TOPICS[p.topic], text: p.text.slice(0, 300), media: p.media.map((m) => m.kind), likes: p.likeCount, comments: p.commentCount, posted: timeAgo(p.createdAt) })),
      total: rows.length,
      note: 'Bài viết của người dân, chưa được kiểm chứng.',
    };
  },
};

/* ---------- v4.5 event wiring ---------- */
function attachV45Events() {
  $('#hubTabs')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-hub]');
    if (!b) return;
    const t = b.getAttribute('data-hub') as HubTab;
    history.replaceState(null, '', '#/overview?tab=' + t);
    setHubTab(t);
  });
  $('#hubTabs')?.addEventListener('keydown', (e) => {
    const ke = e as KeyboardEvent;
    if (ke.key !== 'ArrowRight' && ke.key !== 'ArrowLeft') return;
    const i = HUB_TABS.indexOf(state.hubTab);
    const t = HUB_TABS[(i + (ke.key === 'ArrowRight' ? 1 : HUB_TABS.length - 1)) % HUB_TABS.length];
    history.replaceState(null, '', '#/overview?tab=' + t);
    setHubTab(t);
    ($('#hubTabs [data-hub="' + t + '"]') as HTMLElement | null)?.focus();
  });

  // rain
  $('#rainAreaSelect')?.addEventListener('change', (e) => { const v = (e.target as HTMLSelectElement).value; if (v) selectRainArea(v); });
  $('#rainRange')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-range]');
    if (!b) return;
    v45.rainRange = Number(b.getAttribute('data-range')) || 24;
    renderRainArea();
  });
  $('#rainAreaGps')?.addEventListener('click', useMyAreaForRain);

  // flood
  $('#floodRise')?.addEventListener('input', (e) => setFloodRise(Number((e.target as HTMLInputElement).value)));
  $('#floodArea')?.addEventListener('change', (e) => { const a = areaById((e.target as HTMLSelectElement).value); if (a) { initFloodMap(); drawFloodArea(a); } });
  $('#floodRun')?.addEventListener('click', () => { runFlood().catch(() => { /* shown in panel */ }); });
  $('.flood-presets')?.addEventListener('click', async (e) => {
    const b = (e.target as Element).closest('[data-rise]') as HTMLButtonElement | null;
    if (!b) return;
    const v = b.getAttribute('data-rise');
    if (v === 'auto') {
      const area = areaById($<HTMLSelectElement>('#floodArea')?.value) || AREAS[0];
      b.disabled = true;
      try { const a = await autoFloodRise(area); setFloodRise(a.rise); toast('Ước lượng mức dâng ' + num(a.rise, 1) + ' m (' + esc(a.why) + '). Đây là ước lượng thô.', 'ok', 7000); }
      catch (err) { toast('Không tải được mưa dự báo: ' + esc((err as Error).message), 'warn'); }
      finally { b.disabled = false; }
    } else setFloodRise(Number(v));
  });
  $('#floodResult')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-flood-zoom]');
    if (!b || !v45.floodMap) return;
    const [la, ln] = (b.getAttribute('data-flood-zoom') || '').split(',').map(Number);
    if (isFinite(la) && isFinite(ln)) { v45.floodMap.setView([la, ln], 16); $('#floodMap')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  });
  $('#floodAskAi')?.addEventListener('click', () => {
    const r = v45.floodResult;
    if (!r) return;
    navigateTo('assistant');
    setTimeout(() => askAi('Mình vừa xem dự đoán đường ngập ở "' + r.area.name + '" với nước dâng ' + num(r.rise, 1) + ' m: ' + num(r.floodedKm, 1) + ' km đường ngập, các tuyến: ' +
      r.roads.slice(0, 5).map((x) => x.name).join(', ') + '. Hãy giải thích và gợi ý cách di chuyển an toàn.'), 400);
  });

  // hydro
  document.addEventListener('click', async (e) => {
    const t = e.target as Element;
    if (t.closest('[data-hydro-retry]')) loadHydro(true);
    if (t.closest('[data-rain-retry]')) renderRainArea();
    const askB = t.closest('[data-ask-ai]');
    if (askB) { const q = askB.getAttribute('data-ask-ai') || ''; navigateTo('assistant'); setTimeout(() => askAi(q), 400); }
    const op = t.closest('[data-open-page]');
    if (op) navigateTo(op.getAttribute('data-open-page') || 'overview', Object.fromEntries(new URLSearchParams(op.getAttribute('data-open-params') || '')));
    const hd = t.closest('[data-hydro-del]');
    if (hd && isUserAdmin()) {
      if (await confirmDialog({ title: 'Xóa thông báo thủy văn?', text: 'Thông báo sẽ biến mất khỏi Bảng tin của mọi người.', okLabel: 'Xóa' })) {
        deleteHydroBulletin(hd.getAttribute('data-hydro-del') || '').then(() => toast('Đã xóa.', 'ok')).catch((err) => toast(esc(err.message), 'err'));
      }
    }
    const ad = t.closest('[data-ann-del]');
    if (ad && isUserAdmin()) {
      if (await confirmDialog({ title: 'Xóa thông tin nóng?', text: 'Tin sẽ biến mất khỏi Bảng tin của mọi người.', okLabel: 'Xóa' })) {
        deleteHotNews(ad.getAttribute('data-ann-del') || '').then(() => toast('Đã xóa.', 'ok')).catch((err) => toast(esc(err.message), 'err'));
      }
    }
  });

  // forum
  $('#forumCompose')?.addEventListener('submit', submitForumPost);
  $('#forumImages')?.addEventListener('change', (e) => { const i = e.target as HTMLInputElement; addForumImages(i.files).finally(() => { i.value = ''; }); });
  $('#forumVideo')?.addEventListener('change', (e) => { const i = e.target as HTMLInputElement; addForumVideo(i.files?.[0]).finally(() => { i.value = ''; }); });
  $('#forumRecord')?.addEventListener('click', toggleRecording);
  $('#forumMediaPreview')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-compose-del]');
    if (!b) return;
    v45.compose.splice(Number(b.getAttribute('data-compose-del')), 1);
    renderComposeMedia();
  });
  $('#forumSort')?.addEventListener('click', (e) => { const b = (e.target as Element).closest('[data-sort]'); if (b) { state.forumSort = b.getAttribute('data-sort') === 'hot' ? 'hot' : 'new'; renderForum(); } });
  $('#forumFilter')?.addEventListener('click', (e) => { const b = (e.target as Element).closest('[data-topic]'); if (b) { state.forumTopic = (b.getAttribute('data-topic') || 'all') as typeof state.forumTopic; renderForum(); } });
  $('#forumMore')?.addEventListener('click', () => { state.forumLimit += 15; resubscribeForum(); });
  $('#forumList')?.addEventListener('click', async (e) => {
    const t = e.target as Element;
    const like = t.closest('[data-forum-like]');
    if (like) { toggleForumLike(like.getAttribute('data-forum-like') || ''); return; }
    const cm = t.closest('[data-forum-comments]');
    if (cm) { toggleComments(cm.getAttribute('data-forum-comments') || ''); return; }
    const img = t.closest('[data-forum-img]');
    if (img) { const [p, m] = (img.getAttribute('data-forum-img') || '').split('|'); openForumImage(p, m); return; }
    const md = t.closest('[data-forum-media]') as HTMLElement | null;
    if (md) { const [p, m] = (md.getAttribute('data-forum-media') || '').split('|'); playForumMedia(p, m, md); return; }
    const cd = t.closest('[data-comment-del]');
    if (cd) { const [p, c] = (cd.getAttribute('data-comment-del') || '').split('|'); deleteComment(p, c).catch((err) => toast('Không xóa được: ' + esc(err.message), 'err')); return; }
    const del = t.closest('[data-forum-del]');
    if (del) {
      const post = state.forum.find((x) => x.id === del.getAttribute('data-forum-del'));
      if (!post) return;
      if (!(await confirmDialog({ title: 'Xóa bài viết?', text: 'Bài viết cùng ảnh, video, bình luận sẽ bị xóa vĩnh viễn.', okLabel: 'Xóa bài' }))) return;
      try { await deleteForumPost(post); toast('Đã xóa bài viết.', 'ok'); logAudit('forum.delete', 'Xóa bài diễn đàn', post.id); }
      catch (err) { toast('Không xóa được: ' + esc((err as Error).message), 'err'); }
    }
  });
  $('#forumList')?.addEventListener('submit', async (e) => {
    const form = (e.target as Element).closest('[data-comment-form]') as HTMLFormElement | null;
    if (!form || !state.user) return;
    e.preventDefault();
    const ta = form.querySelector('textarea') as HTMLTextAreaElement;
    const text = ta.value.trim();
    if (!text) return;
    const postId = form.getAttribute('data-comment-form') || '';
    const name = state.user.displayName || state.userProfile?.displayName || (state.user.email || 'Thành viên').split('@')[0];
    ta.value = '';
    try { await addComment(postId, { authorUid: state.user.uid, authorName: name, text }); }
    catch (err) { ta.value = text; toast('Không gửi được bình luận: ' + esc((err as Error).message), 'err'); }
  });
  $('#forumList')?.addEventListener('keydown', (e) => {
    const ke = e as KeyboardEvent;
    const ta = (ke.target as Element).closest('.fc-form textarea');
    if (ta && ke.key === 'Enter' && !ke.shiftKey && !ke.isComposing) { e.preventDefault(); (ta.closest('form') as HTMLFormElement).requestSubmit(); }
  });

  // admin publishing
  $('#annForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user || !isUserAdmin()) return;
    const title = $<HTMLInputElement>('#annTitleInput')?.value || '';
    const body = $<HTMLTextAreaElement>('#annBody')?.value || '';
    const level = ($<HTMLSelectElement>('#annLevel')?.value || 'info') as HotNews['level'];
    const hours = Number($<HTMLSelectElement>('#annHours')?.value) || 24;
    const pinned = !!$<HTMLInputElement>('#annPinned')?.checked;
    try {
      await publishHotNews({ title, body, level, pinned, expiresAt: new Date(Date.now() + hours * 3600e3).toISOString(), authorUid: state.user.uid, authorName: state.user.displayName || state.userProfile?.displayName || 'Quản trị viên' });
      (e.target as HTMLFormElement).reset();
      toast('Đã đăng thông tin nóng lên Bảng tin.', 'ok');
      logAudit('hotnews.publish', title.slice(0, 80));
      if (level === 'danger') pushAlert('⚠ ' + title, body.slice(0, 180));
    } catch (err) { toast('Không đăng được: ' + esc((err as Error).message), 'err'); }
  });
  $('#hydroForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user || !isUserAdmin()) return;
    const url = ($<HTMLInputElement>('#hyUrl')?.value || '').trim();
    if (url && !/^https:\/\//.test(url)) { toast('Đường dẫn phải bắt đầu bằng https://', 'warn'); return; }
    try {
      await publishHydroBulletin({
        source: ($<HTMLSelectElement>('#hySource')?.value || 'banve') as HydroBulletin['source'],
        level: ($<HTMLSelectElement>('#hyLevel')?.value || 'info') as HydroBulletin['level'],
        title: $<HTMLInputElement>('#hyTitle')?.value || '',
        body: $<HTMLTextAreaElement>('#hyBody')?.value || '',
        waterLevel: parseNumOrNull($<HTMLInputElement>('#hyWater')?.value),
        inflow: parseNumOrNull($<HTMLInputElement>('#hyInflow')?.value),
        outflow: parseNumOrNull($<HTMLInputElement>('#hyOutflow')?.value),
        url, authorUid: state.user.uid,
      });
      (e.target as HTMLFormElement).reset();
      toast('Đã đăng thông báo thủy văn.', 'ok');
      logAudit('hydro.publish', ($<HTMLInputElement>('#hyTitle')?.value || '').slice(0, 80));
    } catch (err) { toast('Không đăng được: ' + esc((err as Error).message), 'err'); }
  });

  // account: show/hide password, forgot password, confirm match
  document.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-pw-toggle]') as HTMLButtonElement | null;
    if (!b) return;
    const input = document.getElementById(b.getAttribute('data-pw-toggle') || '') as HTMLInputElement | null;
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    b.setAttribute('aria-pressed', String(show));
    b.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    b.innerHTML = icon(show ? 'i-eye-off' : 'i-eye');
  });
  const matchHint = () => {
    const a = $<HTMLInputElement>('#signupPassword')?.value || '', b = $<HTMLInputElement>('#signupPassword2')?.value || '';
    const el = $('#signupPwMatch');
    if (!el) return;
    if (!b) { el.textContent = ''; el.className = 'field-hint'; return; }
    const ok = a === b;
    el.textContent = ok ? '✓ Mật khẩu khớp' : 'Mật khẩu chưa khớp';
    el.className = 'field-hint ' + (ok ? 'ok' : 'err');
  };
  $('#signupPassword')?.addEventListener('input', matchHint);
  $('#signupPassword2')?.addEventListener('input', matchHint);
  $('#forgotPasswordBtn')?.addEventListener('click', async () => {
    const email = ($<HTMLInputElement>('#loginEmail')?.value || '').trim();
    if (!email) { showInlineAlert('#authFormMsg', 'Nhập email của bạn vào ô Email ở trên, rồi bấm “Quên mật khẩu?” lần nữa.', 'warn'); $<HTMLInputElement>('#loginEmail')?.focus(); return; }
    try {
      await sendResetEmail(email);
      showInlineAlert('#authFormMsg', 'Nếu email này đã đăng ký, thư đặt lại mật khẩu đã được gửi tới ' + email + '. Hãy kiểm tra cả hộp thư Spam.', 'ok');
    } catch (err) { showInlineAlert('#authFormMsg', (err as Error).message, 'err'); }
  });
}

const AI_TOOLS: Record<string, ToolHandler> = {
  get_situation: () => {
    const risk = activeRisk();
    const w = state.weather && state.weather.data ? state.weather.data : null;
    const recent = state.reports.filter((r) => r.status !== 'rejected' && Date.now() - new Date(r.createdAt).getTime() < 72 * 3600e3);
    return {
      risk_index_R: !hasRealRain() && !state.sim.on ? 'chưa có dữ liệu mưa thật — không tính R' : risk.R,
      level: risk.level.label + ' — ' + risk.level.title,
      model: 'Mô hình 2: R = max(R_ngập, R_sạt)',
      area: risk.area.name,
      R_flood: risk.flood.R, R_landslide: risk.slide.R,
      dominant_hazard: risk.dominant === 'flood' ? 'ngập lụt' : 'sạt lở',
      rain_past_72h_mm: risk.rainF.past72, caine_threshold_ratio: risk.rainF.caineRatio,
      simulated: state.sim.on,
      weather: w ? {
        now: WEATHER_CODES[w.current && w.current.code] || null,
        rain_next_24h_mm: w.rain24, max_intensity_mm_h: w.maxIntensity, peak_at: fmtTime(w.maxTime),
        rain_past_24h_mm: w.past24, max_rain_probability_pct: w.probMax,
        source: state.weather.source === 'fallback' ? 'dữ liệu minh họa (chưa tải được dự báo thật)' : weatherSourceLabel(state.weather.source),
      } : 'chưa có dữ liệu thời tiết',
      reports_72h: {
        verified: recent.filter((r) => r.status === 'verified').length,
        pending: recent.filter((r) => r.status === 'pending').length,
      },
      hotspots: recent.sort((a, b) => (Number(b.R) || 0) - (Number(a.R) || 0)).slice(0, 5).map((r) => reportSummary(r)),
      latest_danger_posts: state.liveFeed.filter((x) => x.level === 'danger').slice(0, 3).map((x) => ({ zone: x.zone, message: x.message, at: timeAgo(x.createdAt) })),
      known_risk_points: SURVEY_POINTS.filter((p) => p.kind === 'risk').map((p) => ({ name: p.name, lat: p.lat, lng: p.lng, note: p.note })),
    };
  },

  search_reports: (input: any) => {
    const hours = clamp(Number(input.within_hours) || 72, 1, 24 * 30);
    const limit = clampInt(input.limit, 1, 20, 10);
    const q = foldVi(String(input.query || '').slice(0, 100)).trim();
    const near = isValidLatLng(input.near_lat, input.near_lng) ? { lat: input.near_lat, lng: input.near_lng } : null;
    const radius = clamp(Number(input.radius_km) || 3, 0.1, 50) * 1000;
    const cutoff = Date.now() - hours * 3600e3;
    const rows = state.reports.filter((r) => {
      if (r.status === 'rejected') return false;
      if (input.status === 'verified' && r.status !== 'verified') return false;
      if (input.status === 'pending' && r.status !== 'pending') return false;
      if (input.type && input.type !== 'any' && r.type !== input.type) return false;
      if (new Date(r.createdAt).getTime() < cutoff) return false;
      if (q && !foldVi([r.locationName, r.desc, r.code, (TYPES[r.type] || TYPES.khac).label].join(' ')).includes(q)) return false;
      if (near && distanceM(near.lat, near.lng, Number(r.lat), Number(r.lng)) > radius) return false;
      return true;
    });
    if (near) rows.sort((a, b) => distanceM(near.lat, near.lng, Number(a.lat), Number(a.lng)) - distanceM(near.lat, near.lng, Number(b.lat), Number(b.lng)));
    const posts = state.liveFeed.filter((x) => (!q || foldVi(x.zone + ' ' + x.message).includes(q)) && new Date(x.createdAt).getTime() >= cutoff).slice(0, 5);
    return {
      reports: rows.slice(0, limit).map((r) => reportSummary(r, near || undefined)),
      total_matching_reports: rows.length,
      live_posts: posts.map((x) => ({ zone: x.zone, level: LIVE_LEVELS[x.level].label, message: x.message, at: timeAgo(x.createdAt), note: 'tin bảng tin không có tọa độ' })),
    };
  },

  find_place: async (input: any) => {
    const q = String(input.query || '').trim();
    if (!q) throw new Error('Thiếu tên địa danh.');
    const results = await findPlaces(q);
    if (results[0]) geoState.place = results[0];
    populateRouteTo();
    return results.length
      ? { results: results.map((p) => ({ name: p.name, address: p.address, lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), source: p.source })) }
      : { results: [], note: 'Không tìm thấy. Hãy hỏi người dùng địa danh gần đó hoặc nhờ họ bấm chọn trên bản đồ.' };
  },

  get_my_location: async () => {
    const fix = await locatePrecise($<HTMLButtonElement>('#locateBtn'));
    return { lat: +fix.lat.toFixed(6), lng: +fix.lng.toFixed(6), accuracy_m: fix.accuracy };
  },

  nearest_shelters: (input: any) => {
    const o = requireLatLng(input.lat, input.lng, 'điểm gốc');
    const limit = clampInt(input.limit, 1, 5, 3);
    const hazards = currentHazards();
    return {
      shelters: SURVEY_POINTS.filter((p) => p.kind === 'shelter')
        .map((p) => ({ p, d: distanceM(o.lat, o.lng, p.lat, p.lng) }))
        .sort((a, b) => a.d - b.d).slice(0, limit)
        .map(({ p, d }) => {
          const near = hazards.filter((h) => distanceM(h.lat, h.lng, p.lat, p.lng) < 500).map((h) => h.name);
          return { name: p.name, note: p.note, lat: p.lat, lng: p.lng, straight_distance_m: Math.round(d), hazards_within_500m: near };
        }),
    };
  },

  plan_safe_route: async (input: any) => {
    const a = requireLatLng(input.from_lat, input.from_lng, 'điểm đi');
    const b = requireLatLng(input.to_lat, input.to_lng, 'điểm đến');
    const mode: TravelMode = input.mode === 'walking' ? 'walking' : 'driving';
    const from: Pt = { ...a, label: String(input.from_label || 'Điểm đi').slice(0, 80) };
    const to: Pt = { ...b, label: String(input.to_label || 'Điểm đến').slice(0, 80) };
    const res = await computeSafeRoutes(from, to, mode);
    showPlan(res.ids[0]);
    const box = $('#aiRouteBox');
    if (box) box.innerHTML = routeResultHtml(res);
    return {
      provider: res.routes[0]?.provider,
      note: res.note || undefined,
      routes: res.routes.map((r) => ({
        route_id: r.id,
        recommended: !!r.recommended,
        distance_km: Math.round(r.distanceM / 100) / 10,
        duration_min: Math.max(1, Math.round(r.durationS / 60)),
        via: r.summary || undefined,
        hazards_near_route: r.hazards.slice(0, 6).map((h) => ({ name: h.name, distance_m: h.distanceM, source: h.source })),
        risk_score: r.riskScore,
      })),
      google_maps_link: googleDirectionsUrl(from, to, mode),
    };
  },

  ...V45_AI_TOOLS,

  show_on_map: (input: any) => {
    const pts = (Array.isArray(input.points) ? input.points : []).slice(0, 10)
      .filter((p: any) => isValidLatLng(p?.lat, p?.lng))
      .map((p: any) => ({ lat: p.lat, lng: p.lng, label: String(p.label || '').slice(0, 80), kind: (['danger', 'shelter', 'place', 'me'].includes(p.kind) ? p.kind : 'place') as PointKind }));
    const entry = input.route_id ? geoState.routes.get(String(input.route_id)) : null;
    drawResults({ points: pts, routeIds: entry ? entry.plan : [], highlight: entry ? entry.route.id : undefined, fit: true });
    return { shown_points: pts.length, route_shown: !!entry };
  },
};

/* ---------- Trợ lý chế độ cơ bản: trả lời bằng dữ liệu trong ứng dụng khi máy chủ AI chưa hoạt động ---------- */
function aiServerReady(): boolean {
  const fb = getFirebaseStatus();
  return !!(ai.status && ai.status.configured && (state.user || ai.status.guests || !fb.configured));
}

async function localAnswer(q: string): Promise<string | null> {
  const t = fold(q);
  const has = (...w: string[]) => w.some((x) => t.includes(x));
  const li = (items: string[]) => '<ul>' + items.map((x) => '<li>' + x + '</li>').join('') + '</ul>';
  // Yêu cầu thao tác (gửi báo cáo, đăng bài, phân tích đường ngập…) thì mở đúng trang thay vì trả lời.
  const nav = localIntent(q);
  if (nav && (['report', 'account', 'community', 'guide', 'method', 'reports'].includes(nav.page) || (nav.params && nav.params.tab === 'flood'))) return null;

  // 1. Đường an toàn / nơi trú ẩn
  if (has('tim duong', 'chi duong', 'duong an toan', 'tru an', 'noi an toan', 'so tan', 'lanh nan')) {
    setAiTyping('Đang lấy vị trí của bạn…');
    let me: { lat: number; lng: number }, meNote = '';
    try {
      me = await Promise.race([
        AI_TOOLS.get_my_location({}) as Promise<{ lat: number; lng: number }>,
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 9000)),
      ]);
    }
    catch { me = { lat: BASE.lat, lng: BASE.lng }; meNote = ' (chưa lấy được GPS — tính từ trung tâm thị trấn)'; }
    const sh = (AI_TOOLS.nearest_shelters({ lat: me.lat, lng: me.lng, limit: 3 }) as any).shelters as any[];
    if (!sh.length) return '<p>Chưa có dữ liệu nơi an toàn.</p>';
    let html = '<p><b>Nơi an toàn gần bạn nhất</b>' + esc(meNote) + ':</p>' + li(sh.map((x) => '<b>' + esc(x.name) + '</b> — cách ~' + esc(fmtDistance(x.straight_distance_m)) + (x.hazards_within_500m.length ? ' · ⚠ gần ' + esc(x.hazards_within_500m.join(', ')) : '')));
    if (has('tim duong', 'chi duong', 'duong an toan', 'so tan')) {
      setAiTyping('Đang tìm tuyến đường tránh điểm nguy hiểm…');
      try {
        const r: any = await AI_TOOLS.plan_safe_route({ from_lat: me.lat, from_lng: me.lng, from_label: 'Vị trí của tôi', to_lat: sh[0].lat, to_lng: sh[0].lng, to_label: sh[0].name });
        const best = r.routes.find((x: any) => x.recommended) || r.routes[0];
        if (best) {
          html += '<p><b>Tuyến khuyên dùng tới ' + esc(sh[0].name) + ':</b> ' + num(best.distance_km, 1) + ' km, khoảng ' + best.duration_min + ' phút' +
            (best.hazards_near_route.length ? '; đi gần: ' + esc(best.hazards_near_route.map((h: any) => h.name).join(', ')) + ' — đi chậm, quan sát kỹ.' : '; không đi gần điểm nguy hiểm nào đã biết.') + '</p>' +
            '<p>Tuyến đã vẽ trên bản đồ bên dưới. <a href="' + esc(r.google_maps_link) + '" target="_blank" rel="noopener">Mở bằng Google Maps</a>.</p>';
        }
      } catch (e) { html += '<p>Chưa tìm được tuyến đường (' + esc((e as Error).message) + '). Bạn có thể đi theo hướng tới điểm gần nhất ở trên.</p>'; }
    } else {
      AI_TOOLS.show_on_map({ points: [{ ...me, label: 'Vị trí của tôi', kind: 'me' }, ...sh.map((x) => ({ lat: x.lat, lng: x.lng, label: x.name, kind: 'shelter' }))] });
    }
    return html;
  }

  // 2. Xả lũ / sông
  if (has('xa lu', 'ban ve', 'thuy dien', 'song lam', 'nuoc song', 'muc nuoc')) {
    setAiTyping('Đang xem thủy văn…');
    const h: any = await AI_TOOLS.hydro_status({});
    const items: string[] = [];
    if (h.official_bulletins.length) h.official_bulletins.slice(0, 2).forEach((b: any) => items.push('<b>' + esc(b.level) + ':</b> ' + esc(b.title) + ' <small>(' + esc(b.source) + ', ' + esc(b.posted) + ')</small>'));
    else items.push('Chưa có thông báo xả lũ Bản Vẽ nào được cập nhật trong ứng dụng. Xem trực tiếp tại hochuathuydien.evn.com.vn.');
    if (typeof h.song_lam_discharge === 'object') {
      const d = h.song_lam_discharge;
      items.push('Sông Lam (mô hình GloFAS): hôm nay ~' + d.today_m3s + ' m³/s, đỉnh 7 ngày tới ~' + d.peak_next7d_m3s + ' m³/s ngày ' + esc(d.peak_day) + ' (gấp ' + num(d.ratio_to_mean, 1) + ' lần trung bình mùa).');
    }
    if (typeof h.ban_ve_upstream_rain_mm === 'object') items.push('Mưa thượng nguồn Bản Vẽ: 72 giờ qua ' + num(h.ban_ve_upstream_rain_mm.past72, 0) + ' mm, 72 giờ tới ' + num(h.ban_ve_upstream_rain_mm.next72, 0) + ' mm.');
    return li(items);
  }

  // 3. Mưa theo khu vực
  if (has('mua o', 'mua tai', 'luong mua', 'mua khu vuc', 'mua bao nhieu', 'thuong nguon', 'troi mua', 'du bao mua')) {
    setAiTyping('Đang tải mưa theo khu vực…');
    const a = findArea(q) || (has('thuong nguon') ? areaById('thuong-nguon') : null) || AREAS[0];
    const r: any = await AI_TOOLS.rain_by_area({ area: a.id });
    return '<p><b>' + esc(r.area) + '</b></p>' + li([
      'Đã mưa: 24 giờ qua ' + num(r.past_mm.h24, 1) + ' mm · 3 ngày qua ' + num(r.past_mm.h72, 1) + ' mm',
      'Dự báo: 24 giờ tới ' + num(r.forecast_mm.h24, 1) + ' mm · 3 ngày tới ' + num(r.forecast_mm.h72, 1) + ' mm',
      'Mưa giờ lớn nhất ' + num(r.max_intensity_next24_mm_h, 1) + ' mm/h' + (r.peak_at ? ' lúc ' + esc(r.peak_at) : '') + ' · mức: <b>' + esc(r.rain_level) + '</b>',
    ]);
  }

  // 4. Tình hình chung / điểm nguy hiểm
  if (has('tinh hinh', 'nguy hiem', 'dang ngap', 'noi nao', 'sat lo', 'ngap', 'rui ro', 'chi so r', 'an toan khong')) {
    const sit: any = AI_TOOLS.get_situation({});
    const items: string[] = [];
    items.push(typeof sit.risk_index_R === 'number'
      ? 'Chỉ số rủi ro <b>R = ' + num(sit.risk_index_R, 1) + '</b> (' + esc(sit.level) + ') tại ' + esc(sit.area) + ' — ngập ' + num(sit.R_flood, 1) + ', sạt lở ' + num(sit.R_landslide, 1) + '.'
      : 'Chưa có dữ liệu mưa thật nên chưa tính được chỉ số R.');
    items.push('Báo cáo 72 giờ qua: ' + sit.reports_72h.verified + ' đã xác thực, ' + sit.reports_72h.pending + ' chờ xác thực.');
    sit.hotspots.slice(0, 4).forEach((r: any) => items.push('⚠ <b>' + esc(r.place) + '</b>: ' + esc(r.type) + ', ' + esc(r.severity) + ' (' + esc(r.status) + ', ' + esc(r.reported) + ')'));
    sit.latest_danger_posts.slice(0, 2).forEach((x: any) => items.push('📢 ' + esc(x.zone) + ': ' + esc(x.message) + ' (' + esc(x.at) + ')'));
    AI_TOOLS.show_on_map({ points: sit.hotspots.slice(0, 8).map((r: any) => ({ lat: r.lat, lng: r.lng, label: r.place, kind: 'danger' })) });
    return li(items) + (sit.hotspots.length ? '<p>Các điểm đã hiện trên bản đồ bên dưới.</p>' : '');
  }
  return null;
}

async function askAi(question: string) {
  const q = question.trim().slice(0, 1800);
  if (!q || ai.busy) return;
  await refreshAiStatus();
  const fb = getFirebaseStatus();
  const local = localIntent(q);
  if (!aiServerReady()) {
    // Máy chủ AI chưa hoạt động (hoặc khách chưa đăng nhập): trả lời bằng dữ liệu trong ứng dụng.
    const input = $<HTMLTextAreaElement>('#aiInput');
    if (input) input.value = '';
    $$('.ai-welcome .ai-chips').forEach((c) => c.remove());
    aiBubble('user', '<p>' + esc(q) + '</p>');
    ai.busy = true;
    setAiTyping('Đang tra dữ liệu…');
    try {
      const html = await localAnswer(q);
      setAiTyping(null);
      if (html) { aiBubble('ai', html); return; }
      if (local) {
        aiBubble('ai', '<p>Mình mở trang <b>' + esc(local.label) + '</b> cho bạn.</p>' + (local.hint ? '<p>' + esc(local.hint) + '</p>' : ''));
        setTimeout(() => navigateTo(local.page, local.params), 900);
        return;
      }
      aiBubble('ai', '<p>Ở chế độ cơ bản, mình trả lời được: <b>tình hình ngập, sạt lở</b>; <b>nơi an toàn và đường sơ tán</b> gần bạn; <b>xả lũ Bản Vẽ, sông Lam</b>; <b>mưa theo khu vực</b>; và mở đúng trang (gửi báo cáo, hướng dẫn…). Câu hỏi tự do cần máy chủ AI.</p>');
    } catch (e) {
      setAiTyping(null);
      aiBubble('err', '<p>' + esc((e as Error).message || 'Không tra được dữ liệu.') + '</p>');
    } finally { ai.busy = false; }
    return;
  }
  if (ai.status && !state.user && !ai.status.guests && fb.configured) {
    toast('Đăng nhập để dùng Trợ lý AI.', 'warn');
    return;
  }
  const input = $<HTMLTextAreaElement>('#aiInput');
  const send = $<HTMLButtonElement>('#aiSend');
  if (input) input.value = '';
  $$('.ai-welcome .ai-chips').forEach((c) => c.remove());
  aiBubble('user', '<p>' + esc(q) + '</p>');
  ai.busy = true;
  if (send) send.disabled = true;
  setAiTyping('Đang suy nghĩ…');
  const stamp = ai.history.length === 0
    ? '[Thời điểm: ' + new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) + (state.user ? '' : ' · người dùng chưa đăng nhập') + ']\n'
    : '';
  try {
    await runAssistantTurn(ai.history, stamp + q, AI_TOOLS, async () => (state.user ? state.user.getIdToken() : null), {
      onText: (t) => { setAiTyping(null); aiBubble('ai', mdLite(t)); setAiTyping('Đang xử lý…'); },
      onTool: (name) => setAiTyping(AI_TOOL_LABELS[name] || 'Đang xử lý…'),
    });
  } catch (err) {
    const local = localIntent(q);
    if (local && err instanceof AssistantError && (err.status === 404 || err.status === 503 || err.status === 0 || err.status >= 500)) {
      aiBubble('ai', '<p>Máy chủ AI chưa sẵn sàng, mình mở giúp bạn trang phù hợp: <b>' + esc(local.label) + '</b>.</p>');
      navigateTo(local.page, local.params);
    } else {
      aiBubble('err', '<p>' + esc((err as Error).message) + '</p>' + (local ? '<p><button type="button" class="btn btn-outline btn-xs" data-open-page="' + esc(local.page) + '" data-open-params="' + esc(new URLSearchParams(local.params || {}).toString()) + '">Mở ' + esc(local.label) + '</button></p>' : ''));
    }
    if (err instanceof AssistantError && (err.status === 404 || err.status === 503)) { ai.statusChecked = false; refreshAiStatus(); }
  } finally {
    setAiTyping(null);
    ai.busy = false;
    if (send) send.disabled = false;
  }
}

function newAiChat() {
  if (ai.busy) return;
  ai.history = [];
  renderAiWelcome();
  const box = $('#aiRouteBox');
  if (box) box.innerHTML = '';
}

function attachGeoAiEvents() {
  $('#placeSearchForm')?.addEventListener('submit', submitPlaceSearch);
  $('#placeResults')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-place-idx]');
    if (b) pickPlace(Number(b.getAttribute('data-place-idx')));
  });
  $('#locateBtn')?.addEventListener('click', handleLocateBtn);
  $('#placeQuery')?.addEventListener('input', onPlaceInput);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('#mapCard')?.classList.contains('is-fullscreen') && !document.querySelector('dialog[open]')) toggleFullscreenMap();
  });
  $('#placeQuery')?.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape') { const box = $('#placeResults'); if (box) box.hidden = true; }
  });
  document.addEventListener('click', (e) => {
    const t = e.target as Element;
    if (!t.closest('#mapSearchRow')) { const box = $('#placeResults'); if (box) box.hidden = true; }
    const pm = t.closest('[data-pick-me]');
    if (pm) startPickMe();
    if (t.closest('[data-pick-me-cancel]')) { geoState.pickMe = false; renderLocateBanner(); }
  });
  $('#routeForm')?.addEventListener('submit', submitRoute);
  $('#routeMode')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-mode]');
    if (!b) return;
    geoState.routeMode = b.getAttribute('data-mode') === 'walking' ? 'walking' : 'driving';
    $$('#routeMode [data-mode]').forEach((x) => x.classList.toggle('is-active', x === b));
  });
  document.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-route-show]');
    if (!b) return;
    const id = b.getAttribute('data-route-show') || '';
    showPlan(id);
    if (b.closest('#routeResult')) { if (state.mapView === 'windy') setMapView('field'); }
  });
  $('#aiForm')?.addEventListener('submit', (e) => { e.preventDefault(); askAi($<HTMLTextAreaElement>('#aiInput')?.value || ''); });
  $('#aiInput')?.addEventListener('keydown', (e) => {
    const ke = e as KeyboardEvent;
    if (ke.key === 'Enter' && !ke.shiftKey && !ke.isComposing) { e.preventDefault(); askAi((e.target as HTMLTextAreaElement).value); }
  });
  $('#aiLog')?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-ai-q]');
    if (b) askAi(b.getAttribute('data-ai-q') || '');
  });
  $('#aiNewChat')?.addEventListener('click', newAiChat);
  const gbtn = $('#mapGoogleBtn');
  if (gbtn) gbtn.hidden = !hasGoogleMapsKey();
  onGoogleMapsAuthFailure(() => {
    if (gbtn) gbtn.hidden = true;
    if (state.mapView === 'google') setMapView('field');
    toast('Khóa Google Maps không hợp lệ hoặc chưa bật Maps JavaScript API. Đã chuyển về bản đồ OpenStreetMap.', 'warn', 6500);
  });
  populateRouteTo();
  renderAiWelcome();
}

async function boot() {
  initV45();
  renderDbStatus();
  renderHeaderAuth();
  initTabs();
  attachEvents();
  attachGeoAiEvents();
  updateOnlineStatus();
  tickClock();
  // Đồng hồ 1 giây: dừng khi ứng dụng chạy nền / màn hình tắt để tiết kiệm pin (báo cáo kiểm thử, mục 7).
  let clockTimer: ReturnType<typeof setInterval> | null = setInterval(tickClock, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (clockTimer) clearInterval(clockTimer); clockTimer = null; }
    else if (!clockTimer) { tickClock(); clockTimer = setInterval(tickClock, 1000); }
  });
  initLargeText();
  initKeyboardWatch();
  if ($('#footYear')) $('#footYear')!.textContent = String(new Date().getFullYear());
  if ($('#footUpdated')) $('#footUpdated')!.textContent = CONFIG.version + ' · bản dựng ' + (typeof __BUILD_DATE__ !== 'undefined' ? __BUILD_DATE__ : '—');
  renderKit();
  renderShelters();
  renderNotifyToggle();

  syncLayoutVars();
  window.addEventListener('resize', debounce(() => { syncLayoutVars(); if (state.tab === 'forecast') renderChart(); }, 160));
  activateTab(tabFromHash(), true);
  if (isNativeApp) {
    document.documentElement.classList.add('is-native-app');
    onLaunchRoute((route) => { if (ROUTES.indexOf(route) >= 0 || ROUTE_ALIASES[route]) navigateTo(route); });
  }
  startFirestoreStreams();
  await initWeather(false);
  initRiskAreas();
  renderSimControls();
  renderRiskViews();
  renderChart();
}

/** Ứng dụng Android: gửi chỉ số hiện tại cho widget màn hình chính (bỏ qua trên trình duyệt). */
function syncWidget(risk: ReturnType<typeof activeRisk>, sim: boolean) {
  // Chỉ gửi số liệu thật: khi đang mô phỏng hoặc dùng dữ liệu mưa dự phòng (mất mạng), widget giữ
  // số liệu cũ và tự tải dự báo Open-Meteo, tránh hiện "AN TOÀN" giả trên màn hình chính.
  if (!isNativeApp || sim || state.weatherSource !== 'open-meteo') return;
  const dayAgo = Date.now() - 24 * 3600e3;
  const recent = state.reports
    .filter((r) => r.status !== 'rejected' && new Date(r.createdAt).getTime() > dayAgo)
    .sort((a, b) => (Number(b.R) || 0) - (Number(a.R) || 0));
  const top = recent[0];
  const t = top ? (TYPES[top.type] || TYPES.khac) : null;
  pushWidgetState({
    R: risk.R,
    level: risk.level.key as 'safe' | 'watch' | 'danger',
    label: risk.level.label,
    advice: risk.level.title,
    rain24: round1(risk.rain24 || 0),
    maxIntensity: round1(risk.maxIntensity || 0),
    wTerrain: risk.wTerrain,
    communityCount: risk.communityCount,
    pendingCount: countByStatus('pending'),
    topHazard: top && t ? (top.locationName || t.label) + ' · ' + t.short : '',
    simulated: false,
    weatherSource: state.weatherSource,
    updatedAt: Date.now(),
    // Mô hình 2: widget tự tính lại phần mưa bằng đúng các tham số này (RiskCalc.java).
    model: 2,
    rFlood: risk.flood.R,
    rSlide: risk.slide.R,
    sLow: risk.flood.S,
    sSlope: risk.slide.S,
    wRiver: risk.flood.parts.wRiver || 0,
    floodBonus: risk.flood.bonus,
    slideBonus: risk.slide.bonus,
    dominant: risk.dominant,
    areaName: risk.area.name,
    lat: risk.area.lat,
    lng: risk.area.lng,
    past24: round1(risk.past24 || 0),
  });
}

/** Chiều cao header (thay đổi theo màn hình) để khung bản đồ dính đúng chỗ khi cuộn. */
function syncLayoutVars() {
  const h = $('.app-header');
  if (h) document.documentElement.style.setProperty('--header-h', Math.round(h.getBoundingClientRect().height) + 'px');
  if (state.tab === 'map' && mapCore.main) setTimeout(() => mapCore.main && mapCore.main.invalidateSize(), 60);
}

/** Cuộn thanh tab (trên điện thoại) để tab đang mở luôn nằm trong tầm nhìn. */
function revealTab(btn: HTMLElement) {
  const list = btn.parentElement;
  if (!list || list.scrollWidth <= list.clientWidth + 2) return;
  const left = btn.offsetLeft - (list.clientWidth - btn.offsetWidth) / 2;
  list.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
}

/** Service Worker (chỉ bản build): giữ vỏ ứng dụng để vẫn mở được trang khi mất sóng. */
function registerServiceWorker() {
  if (!import.meta.env.PROD || isNativeApp || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('[sw] không đăng ký được:', err));
  });
}
registerServiceWorker();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
