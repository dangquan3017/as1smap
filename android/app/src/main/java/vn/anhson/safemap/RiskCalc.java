package vn.anhson.safemap;

import java.util.Locale;

/**
 * Chỉ số rủi ro R — mô hình 2, bản Java của src/lib/risk.ts (PHẢI cho cùng kết quả;
 * RiskCalcTest đối chiếu với bộ số sinh từ bản web: src/test/resources/risk_vectors.json).
 *
 *   R_ngập = T_ngập × (0,4 + 0,6·S_trũng/10) + điểm cộng đồng ngập
 *   R_sạt  = T_sạt  × (0,3 + 0,7·S_dốc/10)   + điểm cộng đồng sạt
 *   R      = max(R_ngập, R_sạt)
 *
 * Widget dùng lớp này để tự tính lại phần MƯA khi ứng dụng chưa mở; độ trũng, độ dốc, điểm sông
 * và điểm cộng đồng lấy từ lần đồng bộ gần nhất của ứng dụng (WidgetStore).
 */
public final class RiskCalc {
    public static final double SAFE_BELOW = 4.0, DANGER_FROM = 7.0;
    static final double FLOOD_K = 0.4, FLOOD_RAIN24_FULL = 150, FLOOD_RAIN72_FULL = 300;
    static final double SLIDE_K = 0.3, SLIDE_RAIN72_FULL = 250, CAINE_FACTOR = 6;
    static final double CAINE_A = 14.82, CAINE_B = 0.39;
    static final int[] CAINE_D = {1, 3, 6, 12, 24, 48, 72};

    private RiskCalc() {}

    public static double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }

    private static double clamp(double v, double a, double b) {
        return Math.max(a, Math.min(b, v));
    }

    public static double scoreIntensity(double mmh) {
        if (mmh >= 50) return 10;
        if (mmh >= 30) return 8;
        if (mmh >= 15) return 6;
        if (mmh >= 5) return 4;
        if (mmh > 0) return 2;
        return 0;
    }

    /** Đặc trưng mưa quanh giờ hiện tại — giống rainFeatures() trên web. */
    public static final class Rain {
        public final double past24, next24, around72, maxI, caineRatio;
        Rain(double past24, double next24, double around72, double maxI, double caineRatio) {
            this.past24 = past24; this.next24 = next24; this.around72 = around72; this.maxI = maxI; this.caineRatio = caineRatio;
        }
    }

    private static double at(double[] mm, int i) {
        return i >= 0 && i < mm.length && !Double.isNaN(mm[i]) && !Double.isInfinite(mm[i]) ? Math.max(0, mm[i]) : 0;
    }

    private static double sum(double[] mm, int a, int b) {
        double s = 0;
        for (int i = a; i < b; i++) s += at(mm, i);
        return s;
    }

    public static Rain features(double[] mm, int nowIdx) {
        double maxI = 0;
        for (int i = nowIdx - 6; i < nowIdx + 24; i++) maxI = Math.max(maxI, at(mm, i));
        double caine = 0;
        int lo = nowIdx - 72, hi = nowIdx + 24;
        for (int d : CAINE_D) {
            double crit = CAINE_A * Math.pow(d, -CAINE_B);
            double s = sum(mm, lo, lo + d), best = s;
            for (int i = lo + d; i < hi; i++) { s += at(mm, i) - at(mm, i - d); if (s > best) best = s; }
            caine = Math.max(caine, best / d / crit);
        }
        return new Rain(round1(sum(mm, nowIdx - 24, nowIdx)), round1(sum(mm, nowIdx, nowIdx + 24)),
                round1(sum(mm, nowIdx - 48, nowIdx + 24)), round1(maxI), Math.round(caine * 100) / 100.0);
    }

    /** R ngập. sLow: độ trũng 0–10; wRiver: điểm sông/xả lũ 0–10 (0 nếu không ven sông). */
    public static double floodR(Rain r, double sLow, double wRiver, double bonus) {
        double wRain = clamp(Math.max(Math.max(Math.max(r.past24, r.next24) / FLOOD_RAIN24_FULL * 10,
                r.around72 / FLOOD_RAIN72_FULL * 10), scoreIntensity(r.maxI)), 0, 10);
        double t = Math.max(wRain, wRiver);
        return round1(clamp(t * (FLOOD_K + (1 - FLOOD_K) * sLow / 10) + bonus, 0, 10));
    }

    /** R sạt lở. sSlope: độ dốc 0–10. */
    public static double slideR(Rain r, double sSlope, double bonus) {
        double t = Math.max(Math.max(clamp(r.around72 / SLIDE_RAIN72_FULL * 10, 0, 10), scoreIntensity(r.maxI)),
                clamp(r.caineRatio * CAINE_FACTOR, 0, 10));
        return round1(clamp(t * (SLIDE_K + (1 - SLIDE_K) * sSlope / 10) + bonus, 0, 10));
    }

    /** "safe" | "watch" | "danger" */
    public static String levelKey(double r) {
        if (r < SAFE_BELOW) return "safe";
        if (r < DANGER_FROM) return "watch";
        return "danger";
    }

    public static String levelLabel(String key) {
        switch (key) {
            case "danger": return "NGUY HIỂM";
            case "watch": return "CẢNH BÁO";
            default: return "AN TOÀN";
        }
    }

    public static String levelAdvice(String key) {
        switch (key) {
            case "danger": return "Nguy cơ cao — chủ động phòng tránh";
            case "watch": return "Cần theo dõi và chuẩn bị";
            default: return "Rủi ro ở mức an toàn";
        }
    }

    /** Vị trí giờ hiện tại trong chuỗi giờ (khóa "2026-12-09T17:00"), cùng cách chọn với web. */
    public static int nowIndex(String[] time, String nowKey) {
        if (time == null || time.length == 0) throw new IllegalArgumentException("Không có dữ liệu giờ");
        int idx = -1;
        for (int i = 0; i < time.length; i++) {
            String key = time[i].length() >= 13 ? time[i].substring(0, 13) + ":00" : time[i];
            if (key.compareTo(nowKey) >= 0) { idx = i; break; }
        }
        if (idx < 0) idx = Math.max(0, time.length - 25);
        if (idx > 0 && time[idx].compareTo(nowKey) > 0) idx = Math.max(0, idx - 1);
        return idx;
    }

    /** Khóa giờ hiện tại theo múi giờ Việt Nam (UTC+7), giống bangkokHourKey() trên web. */
    public static String vietnamHourKey(long epochMs) {
        java.util.Calendar c = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"));
        c.setTimeInMillis(epochMs + 7L * 3600_000L);
        return String.format(Locale.ROOT, "%04d-%02d-%02dT%02d:00",
                c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH) + 1,
                c.get(java.util.Calendar.DAY_OF_MONTH), c.get(java.util.Calendar.HOUR_OF_DAY));
    }

    /** "5,4" — dấu phẩy thập phân kiểu Việt Nam. */
    public static String vn(double v) {
        return String.format(Locale.ROOT, "%.1f", v).replace('.', ',');
    }
}
