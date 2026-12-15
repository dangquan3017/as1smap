package vn.anhson.safemap;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Widget màn hình chính: chỉ số rủi ro R, mức cảnh báo, mưa 24 giờ tới, điểm nguy hiểm nổi bật
 * và các nút nhanh (Gửi báo cáo, Bản đồ, Gọi 112, Làm mới).
 *
 * Mỗi 30 phút (hoặc khi bấm làm mới) widget tự tải dự báo mưa Open-Meteo và tính lại R theo đúng
 * công thức trên web, dùng trọng số địa hình và số báo cáo cộng đồng từ lần mở ứng dụng gần nhất.
 */
public class RiskWidgetProvider extends AppWidgetProvider {
    private static final String TAG = "SafeMapWidget";
    public static final String ACTION_REFRESH = "vn.anhson.safemap.WIDGET_REFRESH";
    /** Mưa 3 ngày qua + 2 ngày tới tại khu vực đang xem trong ứng dụng (mô hình 2 cần mưa tích lũy 72 giờ). */
    static String weatherUrl(double lat, double lng) {
        return String.format(java.util.Locale.ROOT,
                "https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f"
                        + "&hourly=precipitation&forecast_days=2&past_days=3&timezone=Asia%%2FBangkok", lat, lng);
    }
    private static final long STALE_MS = 25 * 60 * 1000L;

    @Override
    public void onUpdate(Context context, AppWidgetManager mgr, int[] ids) {
        refreshAsync(context, false);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager mgr, int id, Bundle newOptions) {
        mgr.updateAppWidget(id, build(context, WidgetStore.load(context), newOptions, false));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_REFRESH.equals(intent.getAction())) {
            refreshAll(context, true);
            refreshAsync(context, true);
            return;
        }
        super.onReceive(context, intent);
    }

    /** Lấy dự báo ở luồng nền (goAsync cho phép tối đa ~10 giây). */
    private void refreshAsync(Context context, boolean force) {
        final Context app = context.getApplicationContext();
        WidgetStore.Snapshot s = WidgetStore.load(app);
        boolean stale = System.currentTimeMillis() - Math.max(s.weatherAt, s.appSyncedAt) > STALE_MS;
        if (!force && !stale) {
            refreshAll(app, false);
            return;
        }
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                fetchWeather(app);
            } catch (Exception e) {
                Log.w(TAG, "Không tải được dự báo: " + e.getMessage());
            } finally {
                refreshAll(app, false);
                pending.finish();
            }
        }, "safemap-widget").start();
    }

    static void fetchWeather(Context c) throws Exception {
        WidgetStore.Snapshot cur = WidgetStore.load(c);
        HttpURLConnection con = (HttpURLConnection) new URL(weatherUrl(cur.lat, cur.lng)).openConnection();
        con.setConnectTimeout(6000);
        con.setReadTimeout(6000);
        con.setRequestProperty("Accept", "application/json");
        try {
            if (con.getResponseCode() != 200) throw new IllegalStateException("HTTP " + con.getResponseCode());
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(con.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = r.readLine()) != null) sb.append(line);
            }
            JSONObject hourly = new JSONObject(sb.toString()).getJSONObject("hourly");
            JSONArray t = hourly.getJSONArray("time");
            JSONArray p = hourly.getJSONArray("precipitation");
            String[] time = new String[t.length()];
            double[] mm = new double[t.length()];
            for (int i = 0; i < t.length(); i++) {
                time[i] = t.getString(i);
                mm[i] = i < p.length() ? p.optDouble(i, 0) : 0;
            }
            int nowIdx = RiskCalc.nowIndex(time, RiskCalc.vietnamHourKey(System.currentTimeMillis()));
            WidgetStore.saveWeather(c, RiskCalc.features(mm, nowIdx));
        } finally {
            con.disconnect();
        }
    }

    /** Vẽ lại mọi widget đang đặt trên màn hình chính. */
    public static void refreshAll(Context context, boolean loading) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(context, RiskWidgetProvider.class));
        if (ids == null || ids.length == 0) return;
        WidgetStore.Snapshot s = WidgetStore.load(context);
        for (int id : ids) mgr.updateAppWidget(id, build(context, s, mgr.getAppWidgetOptions(id), loading));
    }

    /** Kiểu bố cục theo kích thước ô widget (dp, theo chiều dọc màn hình). */
    enum Size { SMALL, SQUARE, MEDIUM, LARGE }

    static Size sizeFor(int w, int h) {
        if (w <= 0 || h <= 0) return Size.MEDIUM;
        if (w < 200) return h >= 120 ? Size.SQUARE : Size.SMALL;
        if (h < 96) return Size.SMALL;
        return h >= 200 ? Size.LARGE : Size.MEDIUM;
    }

    static RemoteViews build(Context c, WidgetStore.Snapshot s, Bundle options, boolean loading) {
        int w = options != null ? options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) : 0;
        int h = options != null ? options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0) : 0;
        Size size = sizeFor(w, h);
        int layout = size == Size.SMALL ? R.layout.widget_risk_small
                : size == Size.SQUARE ? R.layout.widget_risk_square : R.layout.widget_risk;
        RemoteViews v = new RemoteViews(c.getPackageName(), layout);

        boolean has = s.hasData();
        String key = has ? s.level : "none";
        // Vòng R: mỗi mức một ProgressBar có sẵn màu (màu theo chế độ sáng/tối do launcher tự chọn).
        for (String lv : new String[]{"safe", "watch", "danger", "none"}) {
            int id = ringId(lv);
            v.setViewVisibility(id, lv.equals(key) ? View.VISIBLE : View.GONE);
        }
        v.setProgressBar(ringId(key), 100, has ? pct(s.r) : 0, false);
        v.setTextViewText(R.id.w_r, has ? RiskCalc.vn(s.r) : "–");
        v.setInt(R.id.w_level, "setBackgroundResource", pillFor(key));
        boolean small = size == Size.SMALL;
        String label = has ? RiskCalc.levelLabel(key) : "CHƯA CÓ DỮ LIỆU";
        if (small) label = has ? sentence(label) : "Chưa có";
        v.setTextViewText(R.id.w_level, label);
        v.setTextViewText(R.id.w_rain, has
                ? (small ? (s.rain24 >= 10 ? String.valueOf(Math.round(s.rain24)) : RiskCalc.vn(s.rain24)) + " mm" : "Mưa 24h tới " + RiskCalc.vn(s.rain24) + " mm")
                : (small ? "Chạm để mở" : "Mở ứng dụng hoặc bấm ⟳"));
        String time = loading ? "Đang cập nhật…"
                : (s.updatedAt > 0 ? (small ? "Lúc " + hhmm(s.updatedAt).substring(0, 5) : "Cập nhật " + hhmm(s.updatedAt)) : "");
        v.setTextViewText(R.id.w_updated, time);
        v.setContentDescription(R.id.widget_root, has
                ? "Chỉ số rủi ro " + RiskCalc.vn(s.r) + " trên 10, " + RiskCalc.levelLabel(key).toLowerCase(new Locale("vi"))
                : "Chưa có dữ liệu rủi ro");

        v.setOnClickPendingIntent(R.id.widget_root, SafeMapNativePlugin.openApp(c, "overview", 10));
        // Cỡ nhỏ không có nút làm mới: chạm mở ứng dụng (ứng dụng tự đồng bộ widget), ngoài ra tự cập nhật 30 phút/lần.
        if (small) {
            v.setViewVisibility(R.id.w_updated, h > 0 && h < 64 ? View.GONE : View.VISIBLE);
            return v;
        }
        v.setOnClickPendingIntent(R.id.w_refresh, refreshIntent(c));

        v.setOnClickPendingIntent(R.id.w_btn_report, SafeMapNativePlugin.openApp(c, "report", 11));
        if (size == Size.SQUARE) return v;

        String area = s.areaName != null && !s.areaName.isEmpty() ? s.areaName : "Xã Anh Sơn";
        v.setTextViewText(R.id.w_area, area);
        v.setViewVisibility(R.id.w_header, size == Size.LARGE ? View.VISIBLE : View.GONE);
        if (size == Size.MEDIUM && !time.isEmpty() && s.areaName != null && !s.areaName.isEmpty())
            v.setTextViewText(R.id.w_updated, area + " · " + time);

        boolean split = has && s.rFlood >= 0 && s.rSlide >= 0;
        v.setViewVisibility(R.id.w_bars, split && h >= 165 ? View.VISIBLE : View.GONE);
        if (split) {
            v.setProgressBar(R.id.w_bar_flood, 100, pct(s.rFlood), false);
            v.setProgressBar(R.id.w_bar_slide, 100, pct(s.rSlide), false);
            v.setTextViewText(R.id.w_val_flood, RiskCalc.vn(s.rFlood));
            v.setTextViewText(R.id.w_val_slide, RiskCalc.vn(s.rSlide));
        }

        String hazard = s.topHazard != null && !s.topHazard.isEmpty() ? s.topHazard
                : (has ? (s.advice.isEmpty() ? RiskCalc.levelAdvice(key) : s.advice) : "");
        v.setTextViewText(R.id.w_hazard, hazard);
        v.setViewVisibility(R.id.w_hazard, size == Size.LARGE && !hazard.isEmpty() ? View.VISIBLE : View.GONE);

        v.setOnClickPendingIntent(R.id.w_btn_map, SafeMapNativePlugin.openApp(c, "map", 12));
        Intent dial = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:112")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.w_btn_call, PendingIntent.getActivity(c, 13, dial,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        return v;
    }

    private static String sentence(String upper) {
        Locale vi = new Locale("vi");
        String low = upper.toLowerCase(vi);
        return low.isEmpty() ? low : low.substring(0, 1).toUpperCase(vi) + low.substring(1);
    }

    private static int pct(double r) {
        return (int) Math.round(Math.max(0, Math.min(10, r)) * 10);
    }

    static int ringId(String key) {
        switch (key) {
            case "danger": return R.id.w_ring_danger;
            case "watch": return R.id.w_ring_watch;
            case "safe": return R.id.w_ring_safe;
            default: return R.id.w_ring_none;
        }
    }

    static int pillFor(String key) {
        switch (key) {
            case "danger": return R.drawable.widget_pill_danger;
            case "watch": return R.drawable.widget_pill_watch;
            case "safe": return R.drawable.widget_pill_safe;
            default: return R.drawable.widget_pill_none;
        }
    }

    private static PendingIntent refreshIntent(Context c) {
        Intent i = new Intent(c, RiskWidgetProvider.class).setAction(ACTION_REFRESH);
        return PendingIntent.getBroadcast(c, 20, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String hhmm(long ms) {
        SimpleDateFormat f = new SimpleDateFormat("HH:mm, dd/MM", Locale.ROOT);
        f.setTimeZone(TimeZone.getTimeZone("Asia/Ho_Chi_Minh"));
        return f.format(new Date(ms));
    }
}
