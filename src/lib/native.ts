/**
 * Cầu nối với ứng dụng Android (Capacitor). Trên trình duyệt thường mọi hàm ở đây đều không làm gì.
 *
 *  - pushWidgetState(): gửi chỉ số R, mưa, số báo cáo… cho widget màn hình chính.
 *  - onLaunchRoute():   khi người dùng bấm nút trên widget ("Gửi báo cáo", "Bản đồ"), mở đúng trang.
 *  - nativeNotify():    thông báo hệ thống khi có tin Nguy hiểm (WebView không có Notification API).
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface WidgetState {
  R: number;
  level: 'safe' | 'watch' | 'danger';
  label: string;
  advice: string;
  rain24: number;
  maxIntensity: number;
  wTerrain: number;
  communityCount: number;
  pendingCount: number;
  topHazard: string;
  simulated: boolean;
  weatherSource: string;
  updatedAt: number;
  model?: number;
  rFlood?: number;
  rSlide?: number;
  /** Độ trũng / độ dốc (0–10), điểm sông, điểm cộng đồng của khu vực đang xem. */
  sLow?: number;
  sSlope?: number;
  wRiver?: number;
  floodBonus?: number;
  slideBonus?: number;
  dominant?: 'flood' | 'slide';
  areaName?: string;
  lat?: number;
  lng?: number;
  past24?: number;
}

interface SafeMapNativePlugin {
  updateWidget(state: WidgetState): Promise<void>;
  consumeLaunchRoute(): Promise<{ route: string | null }>;
  notify(opts: { title: string; body: string; route?: string }): Promise<void>;
  checkNotifyPermission(): Promise<{ granted: boolean }>;
  requestNotifyPermission(): Promise<{ granted: boolean }>;
  addListener(event: 'launchRoute', cb: (data: { route: string }) => void): Promise<PluginListenerHandle>;
}

export const isNativeApp = Capacitor.isNativePlatform();
const plugin = isNativeApp ? registerPlugin<SafeMapNativePlugin>('SafeMapNative') : null;

let lastKey = '';
/** Gửi trạng thái cho widget; bỏ qua nếu không có gì thay đổi. */
export function pushWidgetState(s: WidgetState) {
  if (!plugin) return;
  const key = JSON.stringify({ ...s, updatedAt: 0 });
  if (key === lastKey) return;
  lastKey = key;
  plugin.updateWidget(s).catch((err) => console.warn('[widget]', err));
}

/** Gọi cb(route) khi app được mở từ widget (lúc khởi động hoặc khi đang chạy nền). */
export async function onLaunchRoute(cb: (route: string) => void) {
  if (!plugin) return;
  try {
    const first = await plugin.consumeLaunchRoute();
    if (first && first.route) cb(first.route);
    await plugin.addListener('launchRoute', (d) => { if (d && d.route) cb(d.route); });
  } catch (err) {
    console.warn('[widget] launch route', err);
  }
}

export async function nativeNotifyPermission(request: boolean): Promise<boolean> {
  if (!plugin) return false;
  try {
    const res = request ? await plugin.requestNotifyPermission() : await plugin.checkNotifyPermission();
    return !!res.granted;
  } catch {
    return false;
  }
}

export function nativeNotify(title: string, body: string, route = 'feed') {
  if (!plugin) return;
  plugin.notify({ title, body, route }).catch(() => { /* bỏ qua */ });
}

/** Địa chỉ máy chủ cho các API (/api/assistant). Web: cùng tên miền. App: tên miền đã triển khai. */
export function apiUrl(path: string): string {
  const base = String(import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '');
  return isNativeApp && base ? base + path : path;
}
