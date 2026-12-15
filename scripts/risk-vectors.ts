// Sinh bộ số kiểm thử chung cho src/lib/risk.ts và RiskCalc.java (widget Android).
// Chạy: npx tsx scripts/risk-vectors.ts  → android/app/src/test/resources/risk_vectors.json
import { writeFileSync } from 'node:fs';
import { rainFeatures, floodRisk, slideRisk, lowlandScore, slopeScore, riverScore } from '../src/lib/risk';

let seed = 20261214;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const cases: unknown[] = [];
const patterns = ['dry', 'drizzle', 'storm', 'burst', 'long', 'random'];
for (let n = 0; n < 60; n++) {
  const kind = patterns[n % patterns.length];
  const mm = Array.from({ length: 120 }, (_, i) => {
    const r = rnd();
    switch (kind) {
      case 'dry': return 0;
      case 'drizzle': return r < 0.4 ? Math.round(r * 30) / 10 : 0;
      case 'storm': return i > 60 && i < 90 ? Math.round(r * 250) / 10 : 0;
      case 'burst': return i === 75 + (n % 10) ? 40 + n : Math.round(r * 20) / 10;
      case 'long': return Math.round((3 + r * 5) * 10) / 10;
      default: return r < 0.3 ? Math.round(r * r * 600) / 10 : 0;
    }
  });
  const nowIdx = 72;
  const site = { terrainClass: [2, 4, 7, 9][n % 4] as 2 | 4 | 7 | 9, riverside: n % 3 !== 0, ...(n % 2 ? { slopeDeg: Math.round(rnd() * 350) / 10, reliefM: Math.round(rnd() * 600) / 10 } : {}) };
  const river = { ratio: n % 5 === 0 ? null : Math.round(rnd() * 40) / 10, release: (['none', 'watch', 'danger', 'none'] as const)[n % 4] };
  const fb = Math.round(rnd() * 30) / 10 * (n % 2), sb = Math.round(rnd() * 30) / 10 * ((n + 1) % 2);
  const rain = rainFeatures(mm, nowIdx);
  const f = floodRisk(rain, site, river, fb), s = slideRisk(rain, site, sb);
  cases.push({
    mm, nowIdx, rain,
    sLow: lowlandScore(site), sSlope: slopeScore(site),
    wRiver: site.riverside === false ? 0 : riverScore(river),
    floodBonus: fb, slideBonus: sb, rFlood: f.R, rSlide: s.R,
  });
}
writeFileSync(new URL('../android/app/src/test/resources/risk_vectors.json', import.meta.url), JSON.stringify(cases));
console.log('Đã ghi', cases.length, 'bộ số');
