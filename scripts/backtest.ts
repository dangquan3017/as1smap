/**
 * Kiểm chứng mô hình R trên mưa lịch sử (báo cáo kiểm thử, mục 5): ma trận nhầm lẫn, ROC/AUC,
 * so sánh mô hình 1 và mô hình 2.
 *
 *   npx tsx scripts/backtest.ts --events scripts/events.csv [--from 2018-01-01 --to 2025-12-31]
 *        [--lat 18.9325 --lng 105.0764] [--relief 5 --slope 8] [--rain mua.json]
 *
 * events.csv: mỗi dòng "YYYY-MM-DD,loai,mo ta" (loai = ngap | sat) — ngày đã xảy ra ngập/sạt tại khu vực
 * (lấy từ báo cáo thiên tai của huyện/xã, báo chí). Ngày không có trong danh sách được coi là "không xảy ra".
 * Mưa lấy từ Open-Meteo Historical (archive-api.open-meteo.com, ERA5); có thể đưa file --rain
 * (JSON {time:[...], precipitation:[...]}) khi máy không có mạng.
 */
import { readFileSync } from 'node:fs';
import { rainFeatures, computeRiskV2, legacyRisk, type Site } from '../src/lib/risk';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
const lat = Number(args.get('lat') ?? 18.9325), lng = Number(args.get('lng') ?? 105.0764);
const from = args.get('from') ?? '2018-01-01', to = args.get('to') ?? '2025-12-31';
const site: Site = { reliefM: Number(args.get('relief') ?? 5), slopeDeg: Number(args.get('slope') ?? 8), riverside: true };
const terrainV1 = Number(args.get('terrain') ?? 4);

async function loadRain(): Promise<{ time: string[]; precipitation: number[] }> {
  const file = args.get('rain');
  if (file) return JSON.parse(readFileSync(file, 'utf8')).hourly ?? JSON.parse(readFileSync(file, 'utf8'));
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}&start_date=${from}&end_date=${to}&hourly=precipitation&timezone=Asia%2FBangkok`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Open-Meteo archive HTTP ' + res.status);
  return (await res.json()).hourly;
}

const evFile = args.get('events');
if (!evFile) { console.error('Thiếu --events <file.csv>'); process.exit(1); }
const events = new Map<string, string>();
for (const line of readFileSync(evFile, 'utf8').split(/\r?\n/)) {
  const [d, kind] = line.split(',');
  if (/^\d{4}-\d{2}-\d{2}$/.test((d || '').trim())) events.set(d.trim(), (kind || 'ngap').trim());
}

const h = await loadRain();
const mm = h.precipitation.map((v) => Number(v) || 0);
// Điểm số mỗi ngày = R lớn nhất trong ngày, đánh giá lúc 00h, 06h, 12h, 18h (như người dùng mở ứng dụng).
// Mưa "24 giờ tới" dùng chính số đo lịch sử (giả định dự báo đúng hoàn toàn — giới hạn trên của kỹ năng).
const days = new Map<string, { v1: number; v2: number }>();
for (let i = 72; i < mm.length - 24; i++) {
  const t = h.time[i];
  if (!/T(00|06|12|18):00$/.test(t)) continue;
  const rain = rainFeatures(mm, i);
  const v2 = computeRiskV2({ rain, site }).R;
  const v1 = legacyRisk(rain.next24, rain.maxI, terrainV1, 0);
  const d = t.slice(0, 10);
  const cur = days.get(d) ?? { v1: 0, v2: 0 };
  days.set(d, { v1: Math.max(cur.v1, v1), v2: Math.max(cur.v2, v2) });
}
const rows = [...days.entries()].map(([d, s]) => ({ d, ...s, y: events.has(d) ? 1 : 0 }));
const pos = rows.filter((r) => r.y).length, neg = rows.length - pos;
if (!pos) { console.error('Không có ngày sự kiện nào nằm trong khoảng mưa đã tải.'); process.exit(1); }

function confusion(key: 'v1' | 'v2', thr: number) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) { const p = r[key] >= thr; if (p && r.y) tp++; else if (p) fp++; else if (r.y) fn++; else tn++; }
  const pod = tp / (tp + fn), far = fp / Math.max(1, tp + fp), csi = tp / Math.max(1, tp + fp + fn);
  return { tp, fp, fn, tn, POD: +pod.toFixed(3), FAR: +far.toFixed(3), CSI: +csi.toFixed(3) };
}
function auc(key: 'v1' | 'v2') {
  const pts: Array<[number, number]> = [[0, 0]];
  for (let thr = 10; thr >= 0; thr -= 0.1) {
    const c = confusion(key, thr);
    pts.push([c.fp / neg, c.tp / pos]);
  }
  pts.push([1, 1]);
  let a = 0;
  for (let i = 1; i < pts.length; i++) a += (pts[i][0] - pts[i - 1][0]) * (pts[i][1] + pts[i - 1][1]) / 2;
  return { auc: +a.toFixed(3), roc: pts };
}

console.log(`Khoảng ${rows[0].d} → ${rows[rows.length - 1].d}: ${rows.length} ngày, ${pos} ngày có sự kiện.`);
for (const key of ['v1', 'v2'] as const) {
  console.log(`\nMô hình ${key === 'v1' ? 1 : 2}: AUC = ${auc(key).auc}`);
  console.table({ 'R ≥ 4 (Cảnh báo)': confusion(key, 4), 'R ≥ 7 (Nguy hiểm)': confusion(key, 7) });
}
if (args.get('roc')) {
  const out = { v1: auc('v1').roc, v2: auc('v2').roc };
  (await import('node:fs')).writeFileSync(args.get('roc')!, JSON.stringify(out));
  console.log('Đã ghi đường ROC vào', args.get('roc'));
}
