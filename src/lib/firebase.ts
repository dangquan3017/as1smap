/**
 * ============================================================================
 * src/lib/firebase.ts — Firebase App, Auth, Firestore & App Check Setup
 * ============================================================================
 *
 * SECURITY & ENVIRONMENT VARIABLE GUIDE (READ BEFORE DEPLOYING):
 * ----------------------------------------------------------------------------
 * 1. CLIENT-SAFE vs SERVER-ONLY KEYS:
 *    - Safe for public client usage (bundled into frontend JS):
 *      `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
 *      `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`,
 *      `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`,
 *      `VITE_FIREBASE_MEASUREMENT_ID`, and `VITE_FIREBASE_RECAPTCHA_SITE_KEY`.
 *      These identify your Firebase project in the browser; security is enforced
 *      by Firestore Security Rules + Firebase App Check + API Key HTTP referrer
 *      restrictions in Google Cloud Console.
 *    - MUST STAY SERVER-SIDE ONLY (never prefix with `VITE_` or `NEXT_PUBLIC_`):
 *      Firebase Admin SDK service account JSON (`FIREBASE_SERVICE_ACCOUNT`),
 *      private keys, and reCAPTCHA Secret Key.
 *
 * 2. REPLACE ALL `REPLACE_WITH_YOUR_...` PLACEHOLDERS:
 *    - Create `.env.local` from `.env.example` and fill in your Firebase Web App
 *      values from Firebase Console -> Project Settings -> Your apps -> SDK setup.
 *    - Register reCAPTCHA v3 in Google reCAPTCHA Admin & link it under
 *      Firebase Console -> App Check -> Apps -> Register (reCAPTCHA v3), then set
 *      `VITE_FIREBASE_RECAPTCHA_SITE_KEY`.
 *
 * 3. NETLIFY & VERCEL DEPLOYMENT NOTES:
 *    - Netlify: Site configuration -> Environment variables -> Add each
 *      `VITE_FIREBASE_*` variable for Production and Deploy Previews.
 *    - Vercel: Project Settings -> Environment Variables -> Add each
 *      `VITE_FIREBASE_*` variable for Production, Preview, and Development.
 *    - Redeploy required: Vite injects `import.meta.env.VITE_*` at build time,
 *      so whenever you change an env var in Netlify or Vercel, trigger a fresh
 *      redeploy / clear cache build for the change to take effect.
 *    - Authorized domains: Add your `.netlify.app` / `.vercel.app` domain in
 *      Firebase Console -> Authentication -> Settings -> Authorized domains.
 * ============================================================================
 */

import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  setPersistence,
  browserLocalPersistence,
  type Auth,
} from 'firebase/auth';
import {
  getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  connectFirestoreEmulator, type Firestore,
} from 'firebase/firestore';
import {
  initializeAppCheck,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check';

// Every value falls back to an explicit `REPLACE_WITH_YOUR_...` placeholder so
// misconfigured builds are immediately obvious without hardcoding secrets.
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'REPLACE_WITH_YOUR_FIREBASE_API_KEY',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'REPLACE_WITH_YOUR_FIREBASE_AUTH_DOMAIN',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'REPLACE_WITH_YOUR_FIREBASE_PROJECT_ID',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'REPLACE_WITH_YOUR_FIREBASE_STORAGE_BUCKET',
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || 'REPLACE_WITH_YOUR_FIREBASE_MESSAGING_SENDER_ID',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || 'REPLACE_WITH_YOUR_FIREBASE_APP_ID',
  measurementId:
    import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'REPLACE_WITH_YOUR_FIREBASE_MEASUREMENT_ID',
};

// Firebase App Check reCAPTCHA v3 Site Key (public site key only — never put the secret key here)
const reCaptchaSiteKey =
  import.meta.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY ||
  'REPLACE_WITH_YOUR_RECAPTCHA_SITE_KEY';

// Bootstrap admin emails (comma-separated). Accounts with these emails get role "admin"
// in users/{uid} on sign-up/profile sync, enabling access to the Admin dashboard.
// Keep this list small; admin elevation is also enforced by Firestore Security Rules.
const adminEmailsRaw = String(import.meta.env.VITE_ADMIN_EMAILS || 'admin@anhson.vn');
export const ADMIN_EMAILS = adminEmailsRaw
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export function isBootstrapAdminEmail(email?: string | null): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  return Boolean(normalized) && ADMIN_EMAILS.includes(normalized);
}

// Local testing against the Firebase Emulator Suite (never touches production data):
//   VITE_USE_EMULATORS=true npm run dev   (with `firebase emulators:start --only auth,firestore`)
export const useEmulators = import.meta.env.VITE_USE_EMULATORS === 'true';
if (useEmulators) {
  firebaseConfig.apiKey = firebaseConfig.apiKey.startsWith('REPLACE_WITH_') ? 'demo-key' : firebaseConfig.apiKey;
  firebaseConfig.projectId = import.meta.env.VITE_EMULATOR_PROJECT_ID || 'demo-safemap';
  firebaseConfig.appId = firebaseConfig.appId.startsWith('REPLACE_WITH_') ? 'demo-app' : firebaseConfig.appId;
}

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.startsWith('REPLACE_WITH_') &&
    firebaseConfig.projectId &&
    !firebaseConfig.projectId.startsWith('REPLACE_WITH_') &&
    firebaseConfig.appId &&
    !firebaseConfig.appId.startsWith('REPLACE_WITH_')
);

export const isAppCheckConfigured = Boolean(
  reCaptchaSiteKey && !reCaptchaSiteKey.startsWith('REPLACE_WITH_')
);

// Initialize Firebase App safely once (HMR / multi-import safe)
export const app: FirebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);

// Initialize Auth and enforce browserLocalPersistence so login survives refreshes
export const auth: Auth = getAuth(app);
if (useEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}
setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('[Firebase Auth] Could not set browserLocalPersistence:', err);
});

// Initialize Cloud Firestore — bộ nhớ đệm bền (IndexedDB): khi mất mạng vẫn xem được báo cáo đã tải,
// và báo cáo gửi lúc mất mạng nằm trong hàng đợi, tự gửi khi có mạng kể cả sau khi đóng/mở lại ứng dụng.
function createDb(): Firestore {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return getFirestore(app);
  try {
    return initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (err) {
    console.warn('[Firestore] Không bật được bộ nhớ đệm offline, dùng bộ nhớ tạm:', err);
    return getFirestore(app);
  }
}
export const db: Firestore = createDb();
if (useEmulators) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

// Initialize Firebase App Check (only in browser & when site key is configured)
export type AppCheckState = 'enabled' | 'placeholder' | 'error';
export let appCheckInstance: AppCheck | null = null;
export let appCheckState: AppCheckState = 'placeholder';

if (typeof window !== 'undefined' && isAppCheckConfigured && !useEmulators) {
  try {
    // Tip for local development: set `window.FIREBASE_APPCHECK_DEBUG_TOKEN = true;`
    // before initialization if you enforce App Check on localhost.
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(reCaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
    appCheckState = 'enabled';
  } catch (err) {
    appCheckState = 'error';
    console.warn('[Firebase App Check] Initialization warning:', err);
  }
}

export function getFirebaseStatus() {
  return {
    configured: isFirebaseConfigured,
    projectId: firebaseConfig.projectId + (useEmulators ? ' (emulator)' : ''),
    appCheck: appCheckState,
    hasRecaptchaKey: isAppCheckConfigured,
  };
}
