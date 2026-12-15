/**
 * src/lib/risk.ts — Mô hình chỉ số rủi ro R, phiên bản 2 (tách NGẬP và SẠT LỞ).
 *
 * Vì sao tách: sạt lở tăng theo độ DỐC, còn ngập xảy ra ở vùng THẤP, bằng phẳng ven sông.
 * Một trọng số địa hình chung (mô hình v1) đánh giá thấp nhất đúng nơi ngập nhiều nhất.
 *
 * Cấu trúc cho mỗi hiện tượng: R = T × (k + (1 − k) · S/10)  (+ điểm cộng đồng, tối đa 3)
 *   T  = mức KÍCH HOẠT (mưa, nước sông, xả lũ) 0–10
 *   S  = mức NHẠY CẢM của địa điểm (độ trũng hoặc độ dốc) 0–10
 *   k  = phần rủi ro vẫn còn khi địa điểm ít nhạy cảm (ngập 0,4; sạt 0,3)
 * Dạng "kích hoạt × nhạy cảm" là cách tiếp cận chuẩn của bản đồ nguy cơ (hazard × susceptibility):
 * không mưa thì R = 0; mưa cực đoan ở vùng trũng hoặc sườn dốc thì R ≈ 9–10.
 * R chung = max(R_ngập, R_sạt), kèm hiện tượng chiếm ưu thế.
 *
 * Mã thuần (không DOM, không Firebase): dùng chung cho web, kịch bản kiểm chứng (scripts/backtest.ts)
 * và bộ số kiểm thử của widget Android (RiskCalc.java phải cho cùng kết quả).
 */

export const RISK_MODEL = {
  version: '2.0',
  thresholds: { safe: 4, danger: 7 },
  flood: { k: 0.4, rain24Full: 150, rain72Full: 300 },
  slide: { k: 0.3, rain72Full: 250, caineFactor: 6 },
  /** Ngưỡng cường độ – thời gian gây sạt lở I = a·D^(−b) (mm/h, D giờ) — Caine (1980). */
  caine: { a: 14.82, b: 0.39, durations: [1, 3, 6, 12, 24, 48, 72] },
  river: { ratioFull: 3 },
  community: { radiusKm: 3, halfDistKm: 1.5, windowH: 24, perReport: 1.5, maxBonus: 3 },
} as const;

export type Level = 'safe' | 'watch' | 'danger';
export type Hazard = 'flood' | 'slide';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const round1 = (v: number) => Math.round(v * 10) / 10;

export function classify(R: number): Level {
  if (R < RISK_MODEL.thresholds.safe) return 'safe';
  if (R < RISK_MODEL.thresholds.danger) return 'watch';
  return 'danger';
}

/* ---------------- Mưa ---------------- */

export interface RainFeatures {
  past24: number; next24: number; past72: number;
  /** Mưa tích lũy 72 giờ quanh hiện tại: 48 giờ qua + 24 giờ tới. */
  around72: number;
  /** Mưa giờ lớn nhất trong 6 giờ qua và 24 giờ tới. */
  maxI: number;
  /** Tỉ số vượt ngưỡng Caine lớn nhất (≥ 1 là vượt ngưỡng gây sạt). */
  caineRatio: number;
  caineD: number;
}

/** `mm`: lượng mưa từng giờ; `nowIdx`: vị trí giờ hiện tại trong chuỗi. */
export function rainFeatures(mm: number[], nowIdx: number): RainFeatures {
  const n = mm.length;
  const v = (i: number) => (i >= 0 && i < n && isFinite(mm[i]) ? Math.max(0, mm[i]) : 0);
  const sum = (a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += v(i); return s; };
  let maxI = 0;
  for (let i = nowIdx - 6; i < nowIdx + 24; i++) maxI = Math.max(maxI, v(i));
  // Cường độ trung bình lớn nhất trên mỗi khoảng D giờ, xét cửa sổ [now−72h, now+24h].
  let caineRatio = 0, caineD = 0;
  const lo = nowIdx - 72, hi = nowIdx + 24;
  for (const D of RISK_MODEL.caine.durations) {
    const crit = RISK_MODEL.caine.a * Math.pow(D, -RISK_MODEL.caine.b);
    let s = sum(lo, lo + D);
    let best = s;
    for (let i = lo + D; i < hi; i++) { s += v(i) - v(i - D); if (s > best) best = s; }
    const ratio = best / D / crit;
    if (ratio > caineRatio) { caineRatio = ratio; caineD = D; }
  }
  return {
    past24: round1(sum(nowIdx - 24, nowIdx)),
    next24: round1(sum(nowIdx, nowIdx + 24)),
    past72: round1(sum(nowIdx - 72, nowIdx)),
    around72: round1(sum(nowIdx - 48, nowIdx + 24)),
    maxI: round1(maxI),
    caineRatio: Math.round(caineRatio * 100) / 100,
    caineD,
  };
}

/** Bậc theo cường độ mưa giờ (giữ như mô hình v1, theo phân cấp mưa của KTTV). */
export function scoreIntensity(mmh: number): number {
  if (mmh >= 50) return 10;
  if (mmh >= 30) return 8;
  if (mmh >= 15) return 6;
  if (mmh >= 5) return 4;
  if (mmh > 0) return 2;
  return 0;
}

/* ---------------- Địa điểm ---------------- */

/** Lớp địa hình người dùng chọn (mô hình v1): 2 bằng phẳng, 4 dốc nhẹ, 7 dốc trung bình, 9 dốc đứng. */
export type TerrainClass = 2 | 4 | 7 | 9;

export interface Site {
  /** Độ dốc (độ) tính từ mô hình số độ cao; null nếu chưa có. */
  slopeDeg?: number | null;
  /** Độ cao so với điểm thấp nhất trong bán kính ~1,5 km (m) — nhỏ là vùng trũng. */
  reliefM?: number | null;
  /** Lớp địa hình tự chọn, dùng khi chưa có dữ liệu độ cao. */
  terrainClass?: number;
  /** Địa điểm chịu ảnh hưởng nước sông Lam / xả lũ hồ Bản Vẽ. */
  riverside?: boolean;
}

/** Độ nhạy NGẬP: nơi càng thấp so với xung quanh càng dễ ngập. */
export function lowlandScore(site: Site): number {
  const h = site.reliefM;
  if (h != null && isFinite(h)) {
    if (h < 3) return 10;
    if (h < 6) return 8;
    if (h < 10) return 6;
    if (h < 20) return 4;
    if (h < 40) return 2;
    return 1;
  }
  const map: Record<number, number> = { 2: 9, 4: 6, 7: 3, 9: 1 };
  return map[Number(site.terrainClass)] ?? 5;
}

/** Độ nhạy SẠT LỞ theo độ dốc. */
export function slopeScore(site: Site): number {
  const d = site.slopeDeg;
  if (d != null && isFinite(d)) {
    if (d < 5) return 1;
    if (d < 10) return 3;
    if (d < 15) return 5;
    if (d < 25) return 7;
    if (d < 35) return 9;
    return 10;
  }
  const map: Record<number, number> = { 2: 1, 4: 4, 7: 7, 9: 9 };
  return map[Number(site.terrainClass)] ?? 5;
}

/** Độ dốc (độ) và độ trũng (m) từ độ cao tâm, 4 điểm cách `stepM` và vòng điểm xa. */
export function siteFromElevations(center: number, cross: [number, number, number, number], stepM: number, ring: number[]): { slopeDeg: number; reliefM: number } {
  const [n, e, s, w] = cross;
  const dzdy = (n - s) / (2 * stepM);
  const dzdx = (e - w) / (2 * stepM);
  const slopeDeg = Math.atan(Math.hypot(dzdx, dzdy)) * 180 / Math.PI;
  const lowest = Math.min(center, ...cross, ...ring);
  return { slopeDeg: round1(slopeDeg), reliefM: round1(center - lowest) };
}

/* ---------------- Sông & xả lũ ---------------- */

export interface RiverInput {
  /** Lưu lượng đỉnh 7 ngày tới / lưu lượng trung bình nhiều năm (GloFAS). */
  ratio?: number | null;
  /** Thông báo xả lũ hồ Bản Vẽ còn hiệu lực (quản trị viên nhập từ văn bản chính thức). */
  release?: 'none' | 'watch' | 'danger';
}

export function riverScore(river: RiverInput | null | undefined): number {
  if (!river) return 0;
  let w = 0;
  if (river.ratio != null && isFinite(river.ratio)) w = clamp((river.ratio - 1) / (RISK_MODEL.river.ratioFull - 1) * 10, 0, 10);
  if (river.release === 'danger') w = Math.max(w, 9);
  else if (river.release === 'watch') w = Math.max(w, 6);
  return w;
}

/* ---------------- Cộng đồng ---------------- */

export interface CommunityReport { lat: number; lng: number; hazard: Hazard | 'other'; ageH: number }

export function distanceKm(a: [number, number], b: [number, number]): number {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/**
 * Điểm cộng từ báo cáo ĐÃ XÁC THỰC quanh địa điểm: mỗi báo cáo nặng 1 nếu ngay tại chỗ và vừa gửi,
 * giảm theo khoảng cách (một nửa sau 1,5 km) và theo thời gian (về 0 sau 24 giờ); ngoài 3 km bỏ qua.
 * Không có báo cáo → 0 (mô hình v1 luôn cộng nền 2 điểm).
 */
export function communityBonus(at: [number, number], reports: CommunityReport[], hazard: Hazard): { bonus: number; count: number; weight: number } {
  const C = RISK_MODEL.community;
  let weight = 0, count = 0;
  for (const r of reports) {
    if (r.hazard !== hazard && r.hazard !== 'other') continue;
    if (!(r.ageH >= 0 && r.ageH < C.windowH)) continue;
    const d = distanceKm(at, [r.lat, r.lng]);
    if (d > C.radiusKm) continue;
    const w = Math.pow(0.5, d / C.halfDistKm) * (1 - r.ageH / C.windowH) * (r.hazard === 'other' ? 0.5 : 1);
    weight += w;
    count++;
  }
  return { bonus: round1(Math.min(C.maxBonus, C.perReport * weight)), count, weight: Math.round(weight * 100) / 100 };
}

/* ---------------- Tổng hợp ---------------- */

export interface RiskInput {
  rain: RainFeatures;
  site: Site;
  river?: RiverInput | null;
  floodBonus?: number;
  slideBonus?: number;
}

export interface HazardResult {
  R: number; level: Level;
  /** Mức kích hoạt T và độ nhạy S (0–10). */
  T: number; S: number;
  bonus: number;
  parts: Record<string, number>;
}

export interface RiskResult {
  R: number; level: Level; dominant: Hazard;
  flood: HazardResult; slide: HazardResult;
}

export function floodRisk(rain: RainFeatures, site: Site, river?: RiverInput | null, bonus = 0): HazardResult {
  const F = RISK_MODEL.flood;
  const wRain = clamp(Math.max(
    Math.max(rain.past24, rain.next24) / F.rain24Full * 10,
    rain.around72 / F.rain72Full * 10,
    scoreIntensity(rain.maxI),
  ), 0, 10);
  const wRiver = site.riverside === false ? 0 : riverScore(river);
  const T = Math.max(wRain, wRiver);
  const S = lowlandScore(site);
  const R = round1(clamp(T * (F.k + (1 - F.k) * S / 10) + bonus, 0, 10));
  return { R, level: classify(R), T: round1(T), S, bonus, parts: { wRain: round1(wRain), wRiver: round1(wRiver) } };
}

export function slideRisk(rain: RainFeatures, site: Site, bonus = 0): HazardResult {
  const L = RISK_MODEL.slide;
  const wAccum = clamp(rain.around72 / L.rain72Full * 10, 0, 10);
  const wIntensity = scoreIntensity(rain.maxI);
  // Chạm ngưỡng Caine (tỉ số 1) tương đương mức kích hoạt 6; vượt gấp ~1,7 lần → tối đa.
  const wCaine = clamp(rain.caineRatio * L.caineFactor, 0, 10);
  const T = Math.max(wAccum, wIntensity, wCaine);
  const S = slopeScore(site);
  const R = round1(clamp(T * (L.k + (1 - L.k) * S / 10) + bonus, 0, 10));
  return { R, level: classify(R), T: round1(T), S, bonus, parts: { wAccum: round1(wAccum), wIntensity, wCaine: round1(wCaine) } };
}

export function computeRiskV2(input: RiskInput): RiskResult {
  const flood = floodRisk(input.rain, input.site, input.river, input.floodBonus || 0);
  const slide = slideRisk(input.rain, input.site, input.slideBonus || 0);
  const dominant: Hazard = slide.R > flood.R ? 'slide' : 'flood';
  const R = Math.max(flood.R, slide.R);
  return { R, level: classify(R), dominant, flood, slide };
}

/** Mô hình v1 (để so sánh trước/sau): R = 0,40·W_mưa + 0,35·W_địa hình + 0,25·W_cộng đồng. */
export function legacyRisk(rain24: number, maxI: number, terrainW: number, verifiedCount: number): number {
  const wRain = Math.max(clamp(rain24 / 15, 0, 10), scoreIntensity(maxI));
  const wComm = Math.min(10, 2 + 1.5 * Math.max(0, verifiedCount));
  return round1(0.4 * wRain + 0.35 * terrainW + 0.25 * wComm);
}

/** Chuỗi mưa đều để mô phỏng kịch bản: `total` mm trong `hours` giờ tới, đỉnh `peak` mm/h. */
export function scenarioRain(total: number, hours: number, peak: number, pastTotal = 0): RainFeatures {
  const mm = new Array(72 + 48).fill(0);
  const nowIdx = 72;
  for (let i = 0; i < 48; i++) mm[nowIdx - 48 + i] = pastTotal / 48;
  const base = hours > 0 ? Math.max(0, total - peak) / Math.max(1, hours - 1) : 0;
  for (let i = 0; i < hours; i++) mm[nowIdx + i] = base;
  if (hours > 0) mm[nowIdx + Math.floor(hours / 2)] = Math.max(peak, base);
  return rainFeatures(mm, nowIdx);
}
