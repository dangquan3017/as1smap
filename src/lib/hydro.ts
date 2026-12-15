/**
 * src/lib/hydro.ts — Mưa theo khu vực, lưu lượng sông (GloFAS), độ cao địa hình và dự đoán đường ngập.
 *
 * Nguồn dữ liệu (miễn phí, không cần khóa):
 *  - Open-Meteo Forecast API: mưa theo giờ, 7 ngày qua và 7 ngày tới.
 *  - Open-Meteo Flood API: lưu lượng sông mô phỏng bởi GloFAS (Copernicus), theo ngày.
 *  - Open-Meteo Elevation API: độ cao địa hình Copernicus DEM (độ phân giải ~90 m).
 *  - OpenStreetMap qua Overpass API: các tuyến đường và sông suối.
 */

/** riverside: chịu ảnh hưởng nước sông Lam / xả lũ hồ Bản Vẽ (dùng trong R_ngập). */
export interface Area { id: string; name: string; lat: number; lng: number; note: string; radiusKm: number; riverside: boolean }

export const AREAS: Area[] = [
  { id: 'trung-tam', name: 'Trung tâm thị trấn Anh Sơn (trạm)', lat: 18.9325, lng: 105.0764, note: 'Khu dân cư trung tâm, chợ, trường học', radiusKm: 1.8, riverside: true },
  { id: 'ven-song', name: 'Ven sông Lam — bến cũ, xóm 3', lat: 18.912, lng: 105.064, note: 'Bờ sông, bãi bồi, dễ ngập khi nước sông lên', radiusKm: 1.6, riverside: true },
  { id: 'thuong-nguon', name: 'Thượng nguồn sông Lam (phía Tây)', lat: 19.03, lng: 104.87, note: 'Nước từ đây chảy về Anh Sơn sau vài giờ', radiusKm: 2, riverside: true },
  { id: 'ha-luu', name: 'Hạ lưu sông Lam (phía Đông)', lat: 18.88, lng: 105.25, note: 'Vùng trũng hạ lưu', radiusKm: 2, riverside: true },
  { id: 'doi-bac', name: 'Vùng đồi phía Bắc (đèo Khe)', lat: 19.0, lng: 105.06, note: 'Sườn dốc, nguy cơ sạt lở khi mưa lớn', radiusKm: 1.8, riverside: false },
  { id: 'phia-nam', name: 'Vùng phía Nam (Khe Cạn)', lat: 18.86, lng: 105.03, note: 'Khe suối, ngầm tràn', radiusKm: 1.8, riverside: false },
  { id: 'ban-ve', name: 'Thượng nguồn hồ Bản Vẽ (Tương Dương)', lat: 19.27, lng: 104.42, note: 'Lưu vực hồ thủy điện Bản Vẽ', radiusKm: 2, riverside: true },
];

export function findArea(q?: string | null): Area | null {
  if (!q) return null;
  const n = fold(q);
  return AREAS.find((a) => a.id === q) ||
    AREAS.find((a) => fold(a.name).includes(n) || n.includes(fold(a.id).replace(/-/g, ' '))) ||
    (n.includes('ban ve') || n.includes('tuong duong') ? AREAS.find((a) => a.id === 'ban-ve')! : null) ||
    (n.includes('trung tam') || n.includes('thi tran') ? AREAS[0] : null) ||
    (n.includes('thuong') ? AREAS.find((a) => a.id === 'thuong-nguon')! : null) ||
    (n.includes('ha luu') ? AREAS.find((a) => a.id === 'ha-luu')! : null) ||
    (n.includes('song') || n.includes('ben') ? AREAS.find((a) => a.id === 'ven-song')! : null) ||
    null;
}

export function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase().trim();
}

async function getJson(url: string, timeoutMs = 15000, init?: RequestInit): Promise<any> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = setTimeout(() => ctrl && ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl ? ctrl.signal : undefined, headers: { Accept: 'application/json', ...(init?.headers || {}) } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(t); }
}

/* ---------------- Rain per area ---------------- */

export interface AreaRain {
  lat: number; lng: number;
  times: string[]; mm: number[]; prob: number[];
  /** index of the current hour in times */
  nowIdx: number;
  fetchedAt: string;
}

const rainCache = new Map<string, { at: number; data: AreaRain }>();

export async function fetchAreaRain(lat: number, lng: number): Promise<AreaRain> {
  const key = lat.toFixed(3) + ',' + lng.toFixed(3);
  const hit = rainCache.get(key);
  if (hit && Date.now() - hit.at < 20 * 60 * 1000) return hit.data;
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(4) + '&longitude=' + lng.toFixed(4) +
    '&hourly=precipitation,precipitation_probability&past_days=7&forecast_days=7&timezone=Asia%2FBangkok';
  const j = await getJson(url);
  const h = j && j.hourly;
  if (!h || !Array.isArray(h.time) || !h.time.length) throw new Error('Dữ liệu mưa không hợp lệ');
  const b = new Date(Date.now() + 7 * 3600 * 1000);
  const nowKey = b.toISOString().slice(0, 13);
  let nowIdx = h.time.findIndex((t: string) => t.slice(0, 13) >= nowKey);
  if (nowIdx < 0) nowIdx = h.time.length - 1;
  const data: AreaRain = {
    lat, lng,
    times: h.time,
    mm: h.time.map((_: string, i: number) => Number(h.precipitation?.[i]) || 0),
    prob: h.time.map((_: string, i: number) => Number(h.precipitation_probability?.[i]) || 0),
    nowIdx,
    fetchedAt: new Date().toISOString(),
  };
  rainCache.set(key, { at: Date.now(), data });
  return data;
}

export function summarizeRain(r: AreaRain, hours: number) {
  const past = r.mm.slice(Math.max(0, r.nowIdx - hours), r.nowIdx);
  const next = r.mm.slice(r.nowIdx, r.nowIdx + hours);
  const nextProb = r.prob.slice(r.nowIdx, r.nowIdx + hours);
  const sum = (a: number[]) => Math.round(a.reduce((s, x) => s + x, 0) * 10) / 10;
  let maxI = 0, maxIdx = r.nowIdx;
  next.forEach((v, i) => { if (v > maxI) { maxI = v; maxIdx = r.nowIdx + i; } });
  const wetHours = next.filter((v) => v >= 0.5).length;
  return {
    pastSum: sum(past), nextSum: sum(next), maxIntensity: Math.round(maxI * 10) / 10, maxTime: r.times[maxIdx],
    probMax: nextProb.reduce((m, x) => Math.max(m, x), 0), wetHours,
    next24: sum(r.mm.slice(r.nowIdx, r.nowIdx + 24)), next72: sum(r.mm.slice(r.nowIdx, r.nowIdx + 72)),
    past24: sum(r.mm.slice(Math.max(0, r.nowIdx - 24), r.nowIdx)), past72: sum(r.mm.slice(Math.max(0, r.nowIdx - 72), r.nowIdx)),
  };
}

/** Daily totals between [from, to) hour indices. */
export function dailyTotals(r: AreaRain, from: number, to: number): Array<{ day: string; mm: number; future: boolean }> {
  const out: Record<string, { mm: number; future: boolean }> = {};
  for (let i = Math.max(0, from); i < Math.min(r.times.length, to); i++) {
    const d = r.times[i].slice(0, 10);
    if (!out[d]) out[d] = { mm: 0, future: i >= r.nowIdx };
    out[d].mm += r.mm[i];
  }
  return Object.keys(out).map((day) => ({ day, mm: Math.round(out[day].mm * 10) / 10, future: out[day].future }));
}

/** Rain hazard class (same thresholds as the main R model's W_rain). */
export function rainLevel(next24: number, maxI: number): { key: 'safe' | 'watch' | 'danger'; label: string; w: number } {
  const wTotal = Math.min(10, next24 / 15);
  const wI = maxI >= 50 ? 10 : maxI >= 30 ? 8 : maxI >= 15 ? 6 : maxI >= 5 ? 4 : maxI > 0 ? 2 : 0;
  const w = Math.round(Math.max(wTotal, wI) * 10) / 10;
  if (w >= 7) return { key: 'danger', label: 'Mưa rất lớn', w };
  if (w >= 4) return { key: 'watch', label: 'Mưa đáng chú ý', w };
  return { key: 'safe', label: 'Mưa nhỏ / không mưa', w };
}

/* ---------------- River discharge (GloFAS) ---------------- */

export interface RiverData { days: string[]; q: number[]; mean: number[]; todayIdx: number; fetchedAt: string }

let riverCache: { at: number; data: RiverData } | null = null;

export async function fetchRiver(lat = 18.915, lng = 105.07): Promise<RiverData> {
  if (riverCache && Date.now() - riverCache.at < 60 * 60 * 1000) return riverCache.data;
  const url = 'https://flood-api.open-meteo.com/v1/flood?latitude=' + lat + '&longitude=' + lng +
    '&daily=river_discharge,river_discharge_mean&past_days=10&forecast_days=10';
  const j = await getJson(url);
  const d = j && j.daily;
  if (!d || !Array.isArray(d.time) || !d.time.length) throw new Error('Không có dữ liệu lưu lượng');
  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  let todayIdx = d.time.indexOf(today);
  if (todayIdx < 0) todayIdx = Math.min(d.time.length - 1, 10);
  const data: RiverData = {
    days: d.time,
    q: d.time.map((_: string, i: number) => Number(d.river_discharge?.[i]) || 0),
    mean: d.time.map((_: string, i: number) => Number(d.river_discharge_mean?.[i]) || 0),
    todayIdx,
    fetchedAt: new Date().toISOString(),
  };
  riverCache = { at: Date.now(), data };
  return data;
}

export function riverSummary(r: RiverData) {
  const now = r.q[r.todayIdx] || 0;
  const mean = r.mean[r.todayIdx] || 0;
  const future = r.q.slice(r.todayIdx, r.todayIdx + 7);
  let peak = now, peakIdx = r.todayIdx;
  future.forEach((v, i) => { if (v > peak) { peak = v; peakIdx = r.todayIdx + i; } });
  const ratio = mean > 0 ? peak / mean : 1;
  const trend = (r.q[r.todayIdx + 2] || now) - now;
  const level: 'safe' | 'watch' | 'danger' = ratio >= 3 ? 'danger' : ratio >= 1.8 ? 'watch' : 'safe';
  return { now, mean, peak, peakDay: r.days[peakIdx], ratio, trend, level };
}

/* ---------------- Elevation ---------------- */

const elevCache = new Map<string, number>();
const ekey = (lat: number, lng: number) => lat.toFixed(4) + ',' + lng.toFixed(4);

export async function fetchElevations(points: Array<[number, number]>, onProgress?: (done: number, total: number) => void): Promise<number[]> {
  const missing: Array<[number, number]> = [];
  const seen = new Set<string>();
  points.forEach(([la, ln]) => {
    const k = ekey(la, ln);
    if (!elevCache.has(k) && !seen.has(k)) { seen.add(k); missing.push([la, ln]); }
  });
  const batches = Math.ceil(missing.length / 100);
  for (let b = 0; b < batches; b++) {
    const part = missing.slice(b * 100, b * 100 + 100);
    const url = 'https://api.open-meteo.com/v1/elevation?latitude=' + part.map((p) => p[0].toFixed(4)).join(',') +
      '&longitude=' + part.map((p) => p[1].toFixed(4)).join(',');
    let j: any;
    try { j = await getJson(url, 15000); } catch (e) {
      await new Promise((r) => setTimeout(r, 1200));
      j = await getJson(url, 20000);
    }
    const arr = j && Array.isArray(j.elevation) ? j.elevation : [];
    part.forEach((p, i) => elevCache.set(ekey(p[0], p[1]), Number(arr[i])));
    if (onProgress) onProgress(b + 1, batches);
  }
  return points.map(([la, ln]) => elevCache.get(ekey(la, ln)) ?? NaN);
}

/* ---------------- Roads & rivers (OpenStreetMap) ---------------- */

export interface OsmWay { id: number; kind: 'road' | 'river' | 'stream' | 'water'; name: string; highway?: string; geom: Array<[number, number]> }

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const osmCache = new Map<string, OsmWay[]>();

export async function fetchOsm(lat: number, lng: number, radiusKm: number): Promise<OsmWay[]> {
  const key = lat.toFixed(3) + ',' + lng.toFixed(3) + ',' + radiusKm;
  const hit = osmCache.get(key);
  if (hit) return hit;
  const dLat = radiusKm / 111;
  const dLng = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));
  const bbox = [lat - dLat, lng - dLng, lat + dLat, lng + dLng].map((v) => v.toFixed(5)).join(',');
  const q = '[out:json][timeout:25];(' +
    'way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|track|road|path|footway)$"](' + bbox + ');' +
    'way["waterway"~"^(river|stream|canal|drain)$"](' + bbox + ');' +
    ');out geom;';
  let lastErr: unknown = null;
  for (const ep of OVERPASS) {
    try {
      const j = await getJson(ep, 30000, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      const ways: OsmWay[] = (j.elements || [])
        .filter((e: any) => e.type === 'way' && Array.isArray(e.geometry) && e.geometry.length > 1)
        .map((e: any) => {
          const t = e.tags || {};
          const kind = t.highway ? 'road' : t.waterway === 'river' ? 'river' : 'stream';
          return { id: e.id, kind, name: t.name || t.ref || '', highway: t.highway, geom: e.geometry.map((g: any) => [g.lat, g.lon]) } as OsmWay;
        });
      osmCache.set(key, ways);
      return ways;
    } catch (e) { lastErr = e; }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Không tải được dữ liệu đường đi');
}

/* ---------------- Flood road analysis ---------------- */

export interface FloodSegment { a: [number, number]; b: [number, number]; elev: number; state: 'flooded' | 'risk' | 'safe'; wayId: number }
export interface FloodRoad { name: string; highway: string; floodedM: number; riskM: number; totalM: number; minElev: number; center: [number, number] }
export interface FloodResult {
  area: Area; rise: number; riverRef: number; waterLevel: number;
  segments: FloodSegment[]; rivers: OsmWay[]; roads: FloodRoad[];
  floodedKm: number; riskKm: number; totalKm: number; samplePoints: number;
}

function distM(a: [number, number], b: [number, number]) {
  const R = 6371000, toR = Math.PI / 180;
  const dLa = (b[0] - a[0]) * toR, dLn = (b[1] - a[1]) * toR;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLn / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function resample(geom: Array<[number, number]>, step: number): Array<[number, number]> {
  const out: Array<[number, number]> = [geom[0]];
  let carry = 0;
  for (let i = 1; i < geom.length; i++) {
    const a = geom[i - 1], b = geom[i];
    const d = distM(a, b);
    let pos = step - carry;
    while (pos < d) {
      const t = pos / d;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      pos += step;
    }
    carry = d - (pos - step);
  }
  const last = geom[geom.length - 1];
  if (distM(out[out.length - 1], last) > step * 0.25) out.push(last);
  return out;
}

const HW_LABEL: Record<string, string> = {
  motorway: 'Cao tốc', trunk: 'Quốc lộ', primary: 'Đường chính', secondary: 'Tỉnh lộ', tertiary: 'Đường huyện', unclassified: 'Đường xã',
  residential: 'Đường khu dân cư', living_street: 'Ngõ xóm', service: 'Đường nội bộ', track: 'Đường đất', road: 'Đường', path: 'Đường mòn', footway: 'Lối đi bộ',
};
export const highwayLabel = (h?: string) => HW_LABEL[h || ''] || 'Đường';

export async function analyzeFloodRoads(area: Area, rise: number, onStage?: (msg: string) => void): Promise<FloodResult> {
  onStage?.('Đang tải đường đi và sông suối từ OpenStreetMap…');
  const ways = await fetchOsm(area.lat, area.lng, area.radiusKm);
  const roads = ways.filter((w) => w.kind === 'road');
  const rivers = ways.filter((w) => w.kind !== 'road');
  if (!roads.length) throw new Error('Không tìm thấy tuyến đường nào trong khu vực này trên OpenStreetMap.');

  const totalLen = roads.reduce((s, w) => s + w.geom.slice(1).reduce((t, p, i) => t + distM(w.geom[i], p), 0), 0);
  const riverLen = rivers.reduce((s, w) => s + w.geom.slice(1).reduce((t, p, i) => t + distM(w.geom[i], p), 0), 0);
  const budget = 1800;
  const step = Math.max(60, (totalLen + riverLen * 0.5) / budget);
  const roadSamples = roads.map((w) => resample(w.geom, step));
  const riverSamples = rivers.filter((w) => w.kind === 'river' || rivers.every((x) => x.kind !== 'river')).map((w) => resample(w.geom, step * 2));
  const all: Array<[number, number]> = [...roadSamples.flat(), ...riverSamples.flat()];
  onStage?.('Đang đo độ cao địa hình ' + all.length + ' điểm…');
  const elev = await fetchElevations(all, (d, t) => onStage?.('Đang đo độ cao địa hình… ' + Math.round((d / t) * 100) + '%'));

  let k = 0;
  const roadElev = roadSamples.map((pts) => pts.map(() => elev[k++]));
  const riverElev = riverSamples.flat().map(() => elev[k++]).filter((v) => isFinite(v));
  const allRoadElev = roadElev.flat().filter((v) => isFinite(v)).sort((a, b) => a - b);
  // Reference water surface: lowest river point in the area (or the 2nd percentile of road elevations).
  const riverRef = riverElev.length ? Math.min(...riverElev) : (allRoadElev[Math.floor(allRoadElev.length * 0.02)] ?? 0);
  const waterLevel = riverRef + rise;

  const segments: FloodSegment[] = [];
  const byName = new Map<string, FloodRoad>();
  roads.forEach((w, wi) => {
    const pts = roadSamples[wi], el = roadElev[wi];
    const label = w.name || highwayLabel(w.highway) + ' (không tên)';
    const rec = byName.get(label) || { name: label, highway: w.highway || '', floodedM: 0, riskM: 0, totalM: 0, minElev: Infinity, center: pts[Math.floor(pts.length / 2)] };
    for (let i = 1; i < pts.length; i++) {
      const e = Math.min(el[i - 1], el[i]);
      if (!isFinite(e)) continue;
      const st: FloodSegment['state'] = e <= waterLevel ? 'flooded' : e <= waterLevel + 1 ? 'risk' : 'safe';
      const len = distM(pts[i - 1], pts[i]);
      segments.push({ a: pts[i - 1], b: pts[i], elev: e, state: st, wayId: w.id });
      rec.totalM += len;
      if (st === 'flooded') rec.floodedM += len;
      if (st === 'risk') rec.riskM += len;
      if (e < rec.minElev) { rec.minElev = e; rec.center = pts[i]; }
    }
    byName.set(label, rec);
  });
  const roadsOut = Array.from(byName.values())
    .filter((r) => r.floodedM + r.riskM > 0)
    .sort((a, b) => (b.floodedM * 2 + b.riskM) - (a.floodedM * 2 + a.riskM));
  const sumKm = (st: string) => Math.round(segments.filter((s) => s.state === st).reduce((t, s) => t + distM(s.a, s.b), 0) / 100) / 10;
  return {
    area, rise, riverRef: Math.round(riverRef * 10) / 10, waterLevel: Math.round(waterLevel * 10) / 10,
    segments, rivers, roads: roadsOut,
    floodedKm: sumKm('flooded'), riskKm: sumKm('risk'), totalKm: Math.round(totalLen / 100) / 10, samplePoints: all.length,
  };
}

/** Rough rise estimate from forecast rain (72 h) and river discharge ratio — clearly a heuristic. */
export function estimateRise(next72mm: number, dischargeRatio?: number): number {
  let rise = next72mm <= 30 ? 0.5 : next72mm <= 100 ? 0.5 + (next72mm - 30) / 47 : next72mm <= 250 ? 2 + (next72mm - 100) / 50 : 5 + (next72mm - 250) / 100;
  if (dischargeRatio && dischargeRatio > 1.5) rise = Math.max(rise, Math.min(8, (dischargeRatio - 1) * 1.6));
  return Math.round(Math.min(10, Math.max(0.5, rise)) * 2) / 2;
}
