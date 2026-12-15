/**
 * ============================================================================
 * src/lib/auth.ts — Modular Firebase Authentication (Email / Password)
 * ============================================================================
 * Handles:
 * - User registration (Firebase Auth + creating `users/{uid}` in Firestore)
 * - User login & logout
 * - Auth state persistence listener (`onAuthStateChanged`)
 * - Friendly Vietnamese validation & Firebase Auth error messages
 * ============================================================================
 */

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  onAuthStateChanged,
  sendPasswordResetEmail,
  type User,
} from 'firebase/auth';
import { auth, isFirebaseConfigured } from './firebase';
import { createUserProfileDocument, type UserProfileInput } from './firestore';

export interface SignUpPayload {
  email: string;
  password: string;
  displayName: string;
  safetyGoal: string;
  homeArea?: string;
}

export interface SignInPayload {
  email: string;
  password: string;
}

/**
 * Translates Firebase Auth error codes into clear, user-friendly Vietnamese messages.
 */
export function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-email':
      return 'Địa chỉ email không đúng định dạng.';
    case 'auth/user-disabled':
      return 'Tài khoản này đã bị vô hiệu hóa.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Email hoặc mật khẩu không chính xác. Vui lòng kiểm tra lại.';
    case 'auth/email-already-in-use':
      return 'Email này đã được đăng ký. Hãy chuyển sang tab Đăng nhập.';
    case 'auth/weak-password':
      return 'Mật khẩu quá yếu — cần ít nhất 6 ký tự.';
    case 'auth/too-many-requests':
      return 'Bạn thao tác quá nhiều lần. Vui lòng chờ một lát rồi thử lại.';
    case 'auth/network-request-failed':
      return 'Lỗi kết nối mạng. Vui lòng kiểm tra Internet và thử lại.';
    case 'auth/operation-not-allowed':
      return 'Phương thức Email/Password chưa được bật trong Firebase Console -> Authentication -> Sign-in method.';
    default:
      return (err as Error)?.message || 'Không thể xác thực. Vui lòng thử lại.';
  }
}

function validateEmail(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return 'Vui lòng nhập địa chỉ email.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return 'Email không hợp lệ.';
  return null;
}

/**
 * Registers a new user with Firebase Auth and creates `users/{uid}` in Firestore.
 */
export async function signUpWithEmail(payload: SignUpPayload): Promise<User> {
  if (!isFirebaseConfigured) {
    throw new Error('Firebase chưa được cấu hình. Hãy điền biến môi trường VITE_FIREBASE_*.');
  }

  const emailErr = validateEmail(payload.email);
  if (emailErr) throw new Error(emailErr);

  const name = payload.displayName.trim();
  if (name.length < 2) {
    throw new Error('Họ tên hiển thị cần ít nhất 2 ký tự.');
  }
  if (!payload.password || payload.password.length < 6) {
    throw new Error('Mật khẩu cần ít nhất 6 ký tự.');
  }

  try {
    const cred = await createUserWithEmailAndPassword(auth, payload.email.trim(), payload.password);
    await updateProfile(cred.user, { displayName: name });

    const profileInput: UserProfileInput = {
      userId: cred.user.uid,
      email: cred.user.email || payload.email.trim(),
      displayName: name,
      safetyGoal: payload.safetyGoal.trim() || 'Theo dõi ngập lụt & sạt lở khu vực',
      homeArea: (payload.homeArea || '').trim() || 'Anh Sơn, Nghệ An',
    };

    await createUserProfileDocument(profileInput);
    return cred.user;
  } catch (err) {
    throw new Error(mapAuthError(err));
  }
}

/**
 * Signs in an existing user using Email & Password.
 */
export async function signInWithEmail(payload: SignInPayload): Promise<User> {
  if (!isFirebaseConfigured) {
    throw new Error('Firebase chưa được cấu hình. Hãy điền biến môi trường VITE_FIREBASE_*.');
  }

  const emailErr = validateEmail(payload.email);
  if (emailErr) throw new Error(emailErr);
  if (!payload.password) throw new Error('Vui lòng nhập mật khẩu.');

  try {
    const cred = await signInWithEmailAndPassword(auth, payload.email.trim(), payload.password);
    return cred.user;
  } catch (err) {
    throw new Error(mapAuthError(err));
  }
}

/**
 * Sends a password-reset email (Firebase Auth). For privacy Firebase does not reveal
 * whether the address has an account, so the caller always shows the same message.
 */
export async function sendResetEmail(email: string): Promise<void> {
  if (!isFirebaseConfigured) throw new Error('Firebase chưa được cấu hình.');
  const emailErr = validateEmail(email);
  if (emailErr) throw new Error(emailErr);
  try {
    auth.languageCode = 'vi';
    await sendPasswordResetEmail(auth, email.trim());
  } catch (err) {
    const code = (err as { code?: string }).code || '';
    if (code === 'auth/user-not-found') return;
    throw new Error(mapAuthError(err));
  }
}

/**
 * Signs out the current authenticated user.
 */
export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

/**
 * Subscribes to Firebase Auth state changes (persists automatically across refresh).
 */
export function subscribeAuthState(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}
