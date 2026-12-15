/**
 * ============================================================================
 * src/lib/firestore.ts — Cloud Firestore CRUD & Real-Time Listeners
 * ============================================================================
 * Replaces IndexedDB completely with Cloud Firestore collections:
 * 1. `users/{uid}` — Account identity, role (`member` | `admin`), safety goal
 * 2. `memberSafetyProfiles/{uid}` — Protected Member Safety Dashboard data
 * 3. `reports/{reportId}` — Community flood/landslide reports (real-time listener)
 * 4. `liveAnnouncements/{docId}` — Real-time field check-ins & alerts feed
 * 5. `auditLogs/{logId}` — Activity / moderation audit trail
 * ============================================================================
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, isBootstrapAdminEmail } from './firebase';

/* ---------- Shared Types ---------- */

export interface UserProfileInput {
  userId: string;
  email: string;
  displayName: string;
  safetyGoal: string;
  homeArea: string;
}

export interface UserProfile extends UserProfileInput {
  role: 'member' | 'admin';
  createdAt: string;
  updatedAt: string;
}

export interface MemberSafetyProfile {
  userId: string;
  displayName: string;
  communeZone: string;
  preparednessLevel: 'co-ban' | 'nang-cao' | 'tinh-nguyen-vien';
  terrainType: 2 | 4 | 7 | 9;
  alertGoal: string;
  preferredCheckWindow: string;
  householdCount: number;
  notes: string;
  /** Evacuation-kit checklist item keys the member has prepared */
  checklist?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface HazardReport {
  id: string;
  code: string;
  authorUid: string;
  createdAt: string;
  updatedAt: string;
  lat: number;
  lng: number;
  locationName: string;
  type: string;
  terrain: number;
  severity: 'low' | 'medium' | 'high';
  desc: string;
  reporterName: string;
  reporterPhone: string;
  status: 'pending' | 'verified' | 'rejected';
  R: number;
  wRain: number;
  wTerrain: number;
  wCommunity: number;
  /** Mô hình 2: R riêng cho ngập và sạt lở tại vị trí báo cáo. */
  rFlood?: number | null;
  rSlide?: number | null;
  riskModel?: string;
  rainTotal: number;
  rainMax: number;
  weatherAt: string | null;
  weatherSource: string;
  photoDataUrl: string | null;
  photoWidth?: number | null;
  photoHeight?: number | null;
  photoBytes?: number | null;
  demo: boolean;
  source: string;
  usedDefaultPoint: boolean;
  verifiedAt: string | null;
  verifiedBy: string | null;
  rejectedAt: string | null;
  rejectReason: string;
}

export interface LiveAnnouncement {
  id: string;
  authorUid: string;
  authorName: string;
  zone: string;
  level: 'safe' | 'watch' | 'danger';
  message: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id?: string;
  ts: string;
  action: string;
  detail: string;
  entityId: string;
  actor: string;
  actorUid: string;
}

/* ---------- Timestamp helper ---------- */

function toIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

/* ============================================================================
 * 1. USER PROFILE (`users/{uid}`)
 * ============================================================================ */

export async function createUserProfileDocument(input: UserProfileInput, mayBeAdmin = false): Promise<void> {
  const ref = doc(db, 'users', input.userId);
  // Chỉ ghi role 'admin' khi Firestore Rules cho phép: có custom claim, hoặc email quản trị đã xác minh.
  const role: 'member' | 'admin' = mayBeAdmin ? 'admin' : 'member';
  await setDoc(ref, {
    userId: input.userId,
    email: input.email,
    displayName: input.displayName,
    safetyGoal: input.safetyGoal,
    homeArea: input.homeArea,
    role,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

function mapUserProfile(uid: string, data: Record<string, any>): UserProfile {
  return {
    userId: data.userId || uid,
    email: data.email || '',
    displayName: data.displayName || '',
    safetyGoal: data.safetyGoal || '',
    homeArea: data.homeArea || '',
    role: data.role === 'admin' ? 'admin' : 'member',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const snap = await getDoc(doc(db, 'users', uid));
  return snap.exists() ? mapUserProfile(uid, snap.data()) : null;
}

/**
 * Real-time listener on `users/{uid}`. Using a listener (instead of a one-off
 * read) avoids the sign-up race where onAuthStateChanged fires before the
 * profile document has been written, which previously left new admins
 * without their role until a page reload.
 */
export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfile | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => onData(snap.exists() ? mapUserProfile(uid, snap.data()) : null),
    (err) => { if (onError) onError(err); }
  );
}

/**
 * Creates the `users/{uid}` document if it is missing (e.g. account created in
 * the console, or sign-up interrupted) and promotes bootstrap admin e-mails.
 */
/** Người này có được tự nâng lên admin không (khớp hàm mayBecomeAdmin trong firestore.rules). */
export function mayBecomeAdmin(user: { email: string | null; emailVerified?: boolean }, adminClaim: boolean): boolean {
  return adminClaim || (isBootstrapAdminEmail(user.email) && user.emailVerified === true);
}

export async function ensureUserProfile(user: { uid: string; email: string | null; displayName: string | null; emailVerified?: boolean }, adminClaim = false): Promise<void> {
  const canAdmin = mayBecomeAdmin(user, adminClaim);
  const ref = doc(db, 'users', user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await createUserProfileDocument({
      userId: user.uid,
      email: user.email || 'unknown@email',
      displayName: (user.displayName || (user.email || 'Thành viên').split('@')[0] || 'Thành viên').slice(0, 80),
      safetyGoal: 'Theo dõi ngập lụt & sạt lở khu vực',
      homeArea: 'Anh Sơn, Nghệ An',
    }, canAdmin);
    return;
  }
  if (canAdmin && snap.data().role !== 'admin') {
    await updateDoc(ref, { role: 'admin', updatedAt: serverTimestamp() });
  }
}

/* ============================================================================
 * 2. PROTECTED MEMBER SAFETY PROFILE (`memberSafetyProfiles/{uid}`)
 * ============================================================================ */

export function subscribeMemberSafetyProfile(
  uid: string,
  onData: (profile: MemberSafetyProfile | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const ref = doc(db, 'memberSafetyProfiles', uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        userId: d.userId || uid,
        displayName: d.displayName || '',
        communeZone: d.communeZone || '',
        preparednessLevel: d.preparednessLevel || 'co-ban',
        terrainType: ([2, 4, 7, 9].includes(Number(d.terrainType)) ? Number(d.terrainType) : 7) as 2 | 4 | 7 | 9,
        alertGoal: d.alertGoal || '',
        preferredCheckWindow: d.preferredCheckWindow || '',
        householdCount: Number(d.householdCount) || 1,
        notes: d.notes || '',
        checklist: Array.isArray(d.checklist) ? d.checklist.filter((x: unknown) => typeof x === 'string') : [],
        createdAt: d.createdAt ? toIsoString(d.createdAt) : undefined,
        updatedAt: d.updatedAt ? toIsoString(d.updatedAt) : undefined,
      });
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function saveMemberSafetyProfile(
  uid: string,
  payload: Omit<MemberSafetyProfile, 'userId' | 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  const ref = doc(db, 'memberSafetyProfiles', uid);
  const body: Record<string, unknown> = {
    userId: uid,
    displayName: payload.displayName.trim().slice(0, 80),
    communeZone: payload.communeZone.trim().slice(0, 120),
    preparednessLevel: payload.preparednessLevel,
    terrainType: Number(payload.terrainType) || 7,
    alertGoal: payload.alertGoal.trim().slice(0, 120),
    preferredCheckWindow: payload.preferredCheckWindow.trim().slice(0, 80),
    householdCount: Math.max(1, Math.min(50, Number(payload.householdCount) || 1)),
    notes: payload.notes.trim().slice(0, 500),
    updatedAt: serverTimestamp(),
  };
  if (isNew) {
    body.createdAt = serverTimestamp();
  }
  await setDoc(ref, body, { merge: true });

  // Keep user's displayName / homeArea synced in `users/{uid}` as well
  await updateDoc(doc(db, 'users', uid), {
    displayName: body.displayName,
    homeArea: body.communeZone,
    updatedAt: serverTimestamp(),
  }).catch(() => {
    /* ignore if user doc not yet created */
  });
}

/** Saves only the evacuation-kit checklist (profile document must already exist). */
export async function saveEvacuationChecklist(uid: string, items: string[]): Promise<void> {
  await updateDoc(doc(db, 'memberSafetyProfiles', uid), {
    checklist: items.slice(0, 30).map((x) => String(x).slice(0, 40)),
    updatedAt: serverTimestamp(),
  });
}

/* ============================================================================
 * 3. COMMUNITY REPORTS (`reports/{reportId}`) — Real-Time Listener + CRUD
 * ============================================================================ */

export function subscribeReports(
  onData: (reports: HazardReport[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(120));
  return onSnapshot(
    q,
    (snapshot) => {
      const rows: HazardReport[] = snapshot.docs.map((d) => {
        const x = d.data();
        return {
          id: d.id,
          code: x.code || '',
          authorUid: x.authorUid || '',
          createdAt: toIsoString(x.createdAt),
          updatedAt: toIsoString(x.updatedAt),
          lat: Number(x.lat) || 18.9325,
          lng: Number(x.lng) || 105.0764,
          locationName: x.locationName || '',
          type: x.type || 'khac',
          terrain: Number(x.terrain) || 4,
          severity: x.severity || 'medium',
          desc: x.desc || '',
          reporterName: x.reporterName || '',
          reporterPhone: x.reporterPhone || '',
          status: x.status || 'pending',
          R: Number(x.R) || 0,
          wRain: Number(x.wRain) || 0,
          wTerrain: Number(x.wTerrain) || 4,
          wCommunity: Number(x.wCommunity) || 0,
          rFlood: x.rFlood != null ? Number(x.rFlood) : null,
          rSlide: x.rSlide != null ? Number(x.rSlide) : null,
          riskModel: x.riskModel || '1',
          rainTotal: Number(x.rainTotal) || 0,
          rainMax: Number(x.rainMax) || 0,
          weatherAt: x.weatherAt || null,
          weatherSource: x.weatherSource || 'none',
          photoDataUrl: x.photoDataUrl || null,
          photoWidth: x.photoWidth || null,
          photoHeight: x.photoHeight || null,
          photoBytes: x.photoBytes || null,
          demo: !!x.demo,
          source: x.source || 'community',
          usedDefaultPoint: !!x.usedDefaultPoint,
          verifiedAt: x.verifiedAt || null,
          verifiedBy: x.verifiedBy || null,
          rejectedAt: x.rejectedAt || null,
          rejectReason: x.rejectReason || '',
        };
      });
      onData(rows);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function saveReportToFirestore(report: HazardReport): Promise<void> {
  const ref = doc(db, 'reports', report.id);
  await setDoc(ref, report, { merge: true });
}

/**
 * Private contact details of a report (phone number). Stored outside the
 * publicly readable `reports` collection so only the author and admins can
 * read it (see firestore.rules → reportContacts).
 */
export async function saveReportContact(reportId: string, authorUid: string, phone: string, name = ''): Promise<void> {
  await setDoc(doc(db, 'reportContacts', reportId), {
    authorUid,
    phone: phone.trim().slice(0, 20),
    name: name.trim().slice(0, 60),
    createdAt: serverTimestamp(),
  });
}

export async function getReportContact(reportId: string): Promise<{ phone: string; name: string } | null> {
  const snap = await getDoc(doc(db, 'reportContacts', reportId));
  return snap.exists() ? { phone: String(snap.data().phone || ''), name: String(snap.data().name || '') } : null;
}

export async function deleteReportContact(reportId: string): Promise<void> {
  await deleteDoc(doc(db, 'reportContacts', reportId)).catch(() => { /* none stored */ });
}

export async function updateReportStatusInFirestore(
  reportId: string,
  patch: Partial<HazardReport>
): Promise<void> {
  await updateDoc(doc(db, 'reports', reportId), patch as Record<string, unknown>);
}

export async function deleteReportFromFirestore(reportId: string): Promise<void> {
  await deleteDoc(doc(db, 'reports', reportId));
}

/* ============================================================================
 * 4. LIVE FIELD FEED (`liveAnnouncements/{docId}`) — Real-Time Demo Feature
 * ============================================================================ */

export function subscribeLiveAnnouncements(
  onData: (items: LiveAnnouncement[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'liveAnnouncements'), orderBy('createdAt', 'desc'), limit(25));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: LiveAnnouncement[] = snapshot.docs.map((d) => {
        const x = d.data();
        return {
          id: d.id,
          authorUid: x.authorUid || '',
          authorName: x.authorName || 'Thành viên cộng đồng',
          zone: x.zone || 'Anh Sơn',
          level: x.level === 'danger' || x.level === 'watch' ? x.level : 'safe',
          message: x.message || '',
          createdAt: toIsoString(x.createdAt),
          updatedAt: toIsoString(x.updatedAt),
        };
      });
      onData(items);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function publishLiveAnnouncement(input: {
  authorUid: string;
  authorName: string;
  zone: string;
  level: 'safe' | 'watch' | 'danger';
  message: string;
}): Promise<string> {
  const ref = await addDoc(collection(db, 'liveAnnouncements'), {
    authorUid: input.authorUid,
    authorName: input.authorName.trim().slice(0, 80),
    zone: input.zone.trim().slice(0, 100),
    level: input.level,
    message: input.message.trim().slice(0, 320),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateLiveAnnouncement(
  id: string,
  patch: { message: string; level: 'safe' | 'watch' | 'danger' }
): Promise<void> {
  await updateDoc(doc(db, 'liveAnnouncements', id), {
    message: patch.message.trim().slice(0, 320),
    level: patch.level,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteLiveAnnouncement(id: string): Promise<void> {
  await deleteDoc(doc(db, 'liveAnnouncements', id));
}

/* ============================================================================
 * 5. AUDIT LOGS (`auditLogs/{logId}`)
 * ============================================================================ */

export async function writeAuditLog(entry: Omit<AuditLogEntry, 'id'>): Promise<void> {
  if (!entry.actorUid) return;
  await addDoc(collection(db, 'auditLogs'), entry);
}

export function subscribeAuditLogs(
  onData: (logs: AuditLogEntry[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'auditLogs'), orderBy('ts', 'desc'), limit(25));
  return onSnapshot(
    q,
    (snapshot) => {
      const logs: AuditLogEntry[] = snapshot.docs.map((d) => {
        const x = d.data();
        return {
          id: d.id,
          ts: toIsoString(x.ts),
          action: x.action || '',
          detail: x.detail || '',
          entityId: x.entityId || '',
          actor: x.actor || 'member',
          actorUid: x.actorUid || '',
        };
      });
      onData(logs);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function fetchAllReportsOnce(): Promise<HazardReport[]> {
  const snap = await getDocs(query(collection(db, 'reports'), orderBy('createdAt', 'desc')));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() } as HazardReport));
}
