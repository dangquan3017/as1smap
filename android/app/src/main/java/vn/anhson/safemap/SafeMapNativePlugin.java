package vn.anhson.safemap;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Cầu nối web ↔ Android: cập nhật widget, thông báo hệ thống, mở trang theo nút widget. */
@CapacitorPlugin(
        name = "SafeMapNative",
        permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class SafeMapNativePlugin extends Plugin {
    public static final String EXTRA_ROUTE = "vn.anhson.safemap.ROUTE";
    static final String CHANNEL_ALERTS = "safemap_alerts";

    private String pendingRoute;
    private int notifySeq = 0;

    @Override
    public void load() {
        Intent intent = getActivity() != null ? getActivity().getIntent() : null;
        pendingRoute = takeRoute(intent);
        createChannel(getContext());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String route = takeRoute(intent);
        if (route != null) {
            JSObject data = new JSObject();
            data.put("route", route);
            notifyListeners("launchRoute", data, true);
        }
    }

    private static String takeRoute(Intent intent) {
        if (intent == null) return null;
        String route = intent.getStringExtra(EXTRA_ROUTE);
        intent.removeExtra(EXTRA_ROUTE);
        return route != null && route.matches("[a-z]{2,20}") ? route : null;
    }

    @PluginMethod
    public void updateWidget(PluginCall call) {
        WidgetStore.saveFromApp(getContext(), call.getData());
        RiskWidgetProvider.refreshAll(getContext(), false);
        call.resolve();
    }

    @PluginMethod
    public void consumeLaunchRoute(PluginCall call) {
        JSObject res = new JSObject();
        res.put("route", pendingRoute != null ? pendingRoute : JSObject.NULL);
        pendingRoute = null;
        call.resolve(res);
    }

    @PluginMethod
    public void checkNotifyPermission(PluginCall call) {
        resolveGranted(call);
    }

    @PluginMethod
    public void requestNotifyPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notifyPermissionCallback");
        } else {
            resolveGranted(call);
        }
    }

    @PermissionCallback
    private void notifyPermissionCallback(PluginCall call) {
        resolveGranted(call);
    }

    private void resolveGranted(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", notificationsAllowed(getContext()));
        call.resolve(res);
    }

    static boolean notificationsAllowed(Context c) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) return false;
        return NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    @PluginMethod
    public void notify(PluginCall call) {
        Context c = getContext();
        String title = call.getString("title", "Anh Sơn SafeMap");
        String body = call.getString("body", "");
        String route = call.getString("route", "feed");
        if (!notificationsAllowed(c)) {
            call.reject("Chưa được cấp quyền thông báo");
            return;
        }
        createChannel(c);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL_ALERTS)
                .setSmallIcon(R.drawable.ic_stat_safemap)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setColor(0xFFB91C1C)
                .setAutoCancel(true)
                .setContentIntent(openApp(c, route, 2000 + (notifySeq % 50)));
        try {
            NotificationManagerCompat.from(c).notify(1000 + (notifySeq++ % 50), b.build());
            call.resolve();
        } catch (SecurityException e) {
            call.reject("Không gửi được thông báo", e);
        }
    }

    static void createChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ALERTS) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ALERTS, "Cảnh báo thiên tai", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Tin Nguy hiểm từ cộng đồng và mức rủi ro cao tại xã Anh Sơn");
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
    }

    /** Mở ứng dụng ở một trang cụ thể (dùng cho thông báo và nút widget). */
    static PendingIntent openApp(Context c, String route, int requestCode) {
        Intent i = new Intent(c, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .putExtra(EXTRA_ROUTE, route)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, requestCode, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
