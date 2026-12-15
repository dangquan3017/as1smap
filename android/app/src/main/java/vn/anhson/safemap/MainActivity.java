package vn.anhson.safemap;

import android.os.Bundle;
import android.webkit.WebSettings;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /**
     * WebView tự nhân cỡ chữ theo "Cỡ chữ" của hệ thống (có máy để 130–200%), làm vỡ bố cục:
     * tên ứng dụng bị nút che, thanh điều hướng xuống dòng. Giới hạn ở 115%; người cần chữ to hơn
     * dùng nút "AA" (chữ lớn, tương phản cao) của ứng dụng — bố cục được thiết kế cho chế độ đó.
     */
    private static final int MAX_TEXT_ZOOM = 115;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugin gốc của ứng dụng (widget, thông báo, mở đúng trang từ widget) phải đăng ký trước super.onCreate.
        registerPlugin(SafeMapNativePlugin.class);
        super.onCreate(savedInstanceState);
        clampTextZoom();
    }

    @Override
    public void onResume() {
        super.onResume();
        clampTextZoom(); // người dùng có thể đổi cỡ chữ hệ thống khi ứng dụng đang chạy nền
    }

    private void clampTextZoom() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        WebSettings s = getBridge().getWebView().getSettings();
        float scale = getResources().getConfiguration().fontScale;
        s.setTextZoom(Math.max(100, Math.min(MAX_TEXT_ZOOM, Math.round(scale * 100))));
    }
}
