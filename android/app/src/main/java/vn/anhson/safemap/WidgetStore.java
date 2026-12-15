package vn.anhson.safemap;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

/** Dữ liệu widget lưu trong SharedPreferences (chỉ trên máy, không chứa thông tin cá nhân). */
public final class WidgetStore {
    private static final String PREFS = "safemap_widget";

    public static final class Snapshot {
        public double r = -1, rain24, past24, maxIntensity, terrainW = 7;
        /** Mô hình 2: tham số khu vực do ứng dụng gửi (độ trũng, độ dốc, điểm sông, điểm cộng đồng). */
        public double rFlood = -1, rSlide = -1, sLow = 5, sSlope = 5, wRiver, floodBonus, slideBonus;
        public double lat = 18.9325, lng = 105.0764;
        public int model = 1;
        public String dominant = "flood", areaName = "";
        public int community, pending;
        public String level = "safe", label = "", advice = "", topHazard = "", source = "none";
        public boolean simulated;
        public long updatedAt, appSyncedAt, weatherAt;

        public boolean hasData() { return r >= 0; }
    }

    private WidgetStore() {}

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static Snapshot load(Context c) {
        SharedPreferences p = prefs(c);
        Snapshot s = new Snapshot();
        s.r = p.getFloat("r", -1f);
        s.rain24 = p.getFloat("rain24", 0f);
        s.past24 = p.getFloat("past24", 0f);
        s.model = p.getInt("model", 1);
        s.rFlood = p.getFloat("rFlood", -1f);
        s.rSlide = p.getFloat("rSlide", -1f);
        s.sLow = p.getFloat("sLow", 5f);
        s.sSlope = p.getFloat("sSlope", 5f);
        s.wRiver = p.getFloat("wRiver", 0f);
        s.floodBonus = p.getFloat("floodBonus", 0f);
        s.slideBonus = p.getFloat("slideBonus", 0f);
        s.lat = p.getFloat("lat", 18.9325f);
        s.lng = p.getFloat("lng", 105.0764f);
        s.dominant = p.getString("dominant", "flood");
        s.areaName = p.getString("areaName", "");
        s.maxIntensity = p.getFloat("maxI", 0f);
        s.terrainW = p.getFloat("terrainW", 7f);
        s.community = p.getInt("community", 0);
        s.pending = p.getInt("pending", 0);
        s.level = p.getString("level", "safe");
        s.label = p.getString("label", "");
        s.advice = p.getString("advice", "");
        s.topHazard = p.getString("topHazard", "");
        s.source = p.getString("source", "none");
        s.simulated = p.getBoolean("simulated", false);
        s.updatedAt = p.getLong("updatedAt", 0);
        s.appSyncedAt = p.getLong("appSyncedAt", 0);
        s.weatherAt = p.getLong("weatherAt", 0);
        return s;
    }

    /** Trạng thái do ứng dụng tính (đầy đủ nhất: có báo cáo cộng đồng & địa hình theo hồ sơ). */
    public static void saveFromApp(Context c, JSONObject d) {
        long now = System.currentTimeMillis();
        SharedPreferences.Editor e = prefs(c).edit();
        if (d.optInt("model", 1) >= 2) {
            double lat = d.optDouble("lat", 18.9325), lng = d.optDouble("lng", 105.0764);
            // Chỉ nhận tọa độ trong vùng Anh Sơn (tránh URL lạ nếu dữ liệu hỏng).
            if (lat < 18.6 || lat > 19.3 || lng < 104.7 || lng > 105.4) { lat = 18.9325; lng = 105.0764; }
            e.putInt("model", 2)
                    .putFloat("rFlood", (float) d.optDouble("rFlood", -1))
                    .putFloat("rSlide", (float) d.optDouble("rSlide", -1))
                    .putFloat("sLow", (float) clamp10(d.optDouble("sLow", 5)))
                    .putFloat("sSlope", (float) clamp10(d.optDouble("sSlope", 5)))
                    .putFloat("wRiver", (float) clamp10(d.optDouble("wRiver", 0)))
                    .putFloat("floodBonus", (float) Math.max(0, Math.min(3, d.optDouble("floodBonus", 0))))
                    .putFloat("slideBonus", (float) Math.max(0, Math.min(3, d.optDouble("slideBonus", 0))))
                    .putFloat("past24", (float) d.optDouble("past24", 0))
                    .putFloat("lat", (float) lat)
                    .putFloat("lng", (float) lng)
                    .putString("dominant", "slide".equals(d.optString("dominant")) ? "slide" : "flood")
                    .putString("areaName", d.optString("areaName", ""));
        }
        e.putFloat("r", (float) d.optDouble("R", 0))
                .putFloat("rain24", (float) d.optDouble("rain24", 0))
                .putFloat("maxI", (float) d.optDouble("maxIntensity", 0))
                .putFloat("terrainW", (float) d.optDouble("wTerrain", 7))
                .putInt("community", d.optInt("communityCount", 0))
                .putInt("pending", d.optInt("pendingCount", 0))
                .putString("level", d.optString("level", "safe"))
                .putString("label", d.optString("label", ""))
                .putString("advice", d.optString("advice", ""))
                .putString("topHazard", d.optString("topHazard", ""))
                .putString("source", d.optString("weatherSource", "none"))
                .putBoolean("simulated", d.optBoolean("simulated", false))
                .putLong("updatedAt", d.optLong("updatedAt", now))
                .putLong("appSyncedAt", now)
                .putLong("weatherAt", "open-meteo".equals(d.optString("weatherSource")) ? now : 0)
                .apply();
    }

    private static double clamp10(double v) {
        return Math.max(0, Math.min(10, v));
    }

    /**
     * Widget tự lấy chuỗi mưa mới: tính lại R theo mô hình 2 (giống web) với độ trũng, độ dốc, điểm sông
     * và điểm cộng đồng đã biết từ lần mở ứng dụng gần nhất (chưa mở lần nào: giá trị trung bình 5/10).
     */
    public static Snapshot saveWeather(Context c, RiskCalc.Rain rain) {
        Snapshot s = load(c);
        double rf = RiskCalc.floodR(rain, s.sLow, s.wRiver, s.floodBonus);
        double rs = RiskCalc.slideR(rain, s.sSlope, s.slideBonus);
        double r = Math.max(rf, rs);
        String key = RiskCalc.levelKey(r);
        long now = System.currentTimeMillis();
        prefs(c).edit()
                .putFloat("r", (float) r)
                .putFloat("rFlood", (float) rf)
                .putFloat("rSlide", (float) rs)
                .putString("dominant", rs > rf ? "slide" : "flood")
                .putFloat("rain24", (float) rain.next24)
                .putFloat("past24", (float) rain.past24)
                .putFloat("maxI", (float) rain.maxI)
                .putString("level", key)
                .putString("label", RiskCalc.levelLabel(key))
                .putString("advice", RiskCalc.levelAdvice(key))
                .putString("source", "open-meteo")
                .putBoolean("simulated", false)
                .putLong("updatedAt", now)
                .putLong("weatherAt", now)
                .apply();
        return load(c);
    }
}
