import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Ứng dụng điện thoại (Android) đóng gói bằng Capacitor.
 * Toàn bộ giao diện web (thư mục dist/) nằm sẵn trong ứng dụng, mở được cả khi mất mạng.
 * Build: npm run android:build  (xem README → "Ứng dụng điện thoại & widget").
 */
const config: CapacitorConfig = {
  appId: 'vn.anhson.safemap',
  appName: 'Anh Sơn SafeMap',
  webDir: 'dist',
  android: {
    backgroundColor: '#063b46',
    // Android 15 bắt buộc tràn viền: tự chừa lề thanh trạng thái / điều hướng để không che giao diện.
    adjustMarginsForEdgeToEdge: 'auto',
  },
  server: {
    androidScheme: 'https',
  },
  // Không dùng plugin Cordova nào; chỉ cho phép nguồn của chính ứng dụng (thay cho <access origin="*">).
  cordova: {
    accessOrigins: ['https://localhost'],
  },
};

export default config;
