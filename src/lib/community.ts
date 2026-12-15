/**
 * src/lib/community.ts — Diễn đàn cộng đồng, Thông tin nóng và Bản tin thủy văn (Cloud Firestore).
 *
 * Collections:
 *  - forumPosts/{postId}                      bài viết (chữ + danh sách tệp đa phương tiện)
 *  - forumPosts/{postId}/media/{mid}/chunks/{i}  nội dung tệp (base64, mỗi phần ≤ ~900 KB)
 *  - forumPosts/{postId}/comments/{cid}       bình luận
 *  - forumPosts/{postId}/likes/{uid}          lượt thích (mỗi người một lần)
 *  - hotNews/{id}                             thông tin nóng do quản trị viên đăng
 *  - hydroBulletins/{id}                      thông báo xả lũ / bản tin thủy văn do quản trị viên nhập
 *
 * Ảnh, video và ghi âm được lưu trực tiếp trong Firestore (chia nhỏ) để chạy được trên
 * gói Firebase miễn phí, không cần Cloud Storage. Vì vậy có giới hạn dung lượng mỗi tệp.
 */
import {
  collection, doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, updateDoc, query, orderBy, limit,
  onSnapshot, serverTimestamp, Timestamp, increment, writeBatch, type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';

export const CHUNK_CHARS = 900_000;
export const MEDIA_LIMITS = { images: 4, videoBytes: 6 * 1024 * 1024, audioSeconds: 120 };

export type ForumTopic = 'tinh-hinh' | 'hoi-dap' | 'can-giup' | 'ho-tro' | 'khac';
export const FORUM_TOPICS: Record<ForumTopic, string> = {
  'tinh-hinh': 'Tình hình hiện trường',
  'hoi-dap': 'Hỏi đáp',
  'can-giup': 'Cần hỗ trợ',
  'ho-tro': 'Có thể hỗ trợ',
  khac: 'Khác',
};

export interface ForumMedia {
  id: string;
  kind: 'image' | 'video' | 'audio';
  mime: string;
  bytes: number;
  chunks: number;
  /** Ảnh nhỏ (data URL) để hiện ngay trong danh sách; chỉ có với ảnh và video có khung hình. */
  thumb?: string;
  width?: number;
  height?: number;
  duration?: number;
}

export interface ForumPost {
  id: string;
  authorUid: string;
  authorName: string;
  text: string;
  area: string;
  topic: ForumTopic;
  media: ForumMedia[];
  likeCount: number;
  commentCount: number;
  createdAt: string;
}

export interface ForumComment {
  id: string;
  authorUid: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface HotNews {
  id: string;
  title: string;
  body: string;
  level: 'info' | 'watch' | 'danger';
  pinned: boolean;
  expiresAt: string;
  authorUid: string;
  authorName: string;
  createdAt: string;
}

export interface HydroBulletin {
  id: string;
  source: 'banve' | 'kttv' | 'nchmf' | 'khac';
  level: 'info' | 'watch' | 'danger';
  title: string;
  body: string;
  waterLevel: number | null;
  inflow: number | null;
  outflow: number | null;
  url: string;
  authorUid: string;
  createdAt: string;
}

function iso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') return (val as { toDate: () => Date }).toDate().toISOString();
  return new Date().toISOString();
}

const numOrNull = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : null);

/* ---------------- Forum posts ---------------- */

function toPost(id: string, x: any): ForumPost {
  const topic = (x.topic in FORUM_TOPICS ? x.topic : 'khac') as ForumTopic;
  return {
    id,
    authorUid: x.authorUid || '',
    authorName: x.authorName || 'Thành viên',
    text: x.text || '',
    area: x.area || '',
    topic,
    media: Array.isArray(x.media) ? x.media.slice(0, 6) : [],
    likeCount: Math.max(0, Number(x.likeCount) || 0),
    commentCount: Math.max(0, Number(x.commentCount) || 0),
    createdAt: iso(x.createdAt),
  };
}

export function subscribeForumPosts(max: number, onData: (items: ForumPost[]) => void, onError?: (e: Error) => void): Unsubscribe {
  const q = query(collection(db, 'forumPosts'), orderBy('createdAt', 'desc'), limit(max));
  return onSnapshot(q, (snap) => onData(snap.docs.map((d) => toPost(d.id, d.data()))), (e) => onError && onError(e));
}

/** Creates the post first (so media chunks can be checked against its author), then uploads chunks. */
export async function createForumPost(
  input: { authorUid: string; authorName: string; text: string; area: string; topic: ForumTopic },
  files: Array<{ meta: Omit<ForumMedia, 'chunks'>; dataUrl: string }>,
  onProgress?: (done: number, total: number) => void,
): Promise<string> {
  const ref = doc(collection(db, 'forumPosts'));
  const media: ForumMedia[] = files.map((f) => ({ ...f.meta, chunks: Math.max(1, Math.ceil(f.dataUrl.length / CHUNK_CHARS)) }));
  await setDoc(ref, {
    authorUid: input.authorUid,
    authorName: input.authorName.trim().slice(0, 80) || 'Thành viên',
    text: input.text.trim().slice(0, 2000),
    area: input.area.trim().slice(0, 80),
    topic: input.topic,
    media: media.map((m) => JSON.parse(JSON.stringify(m))),
    likeCount: 0,
    commentCount: 0,
    createdAt: serverTimestamp(),
  });
  const total = media.reduce((s, m) => s + m.chunks, 0);
  let done = 0;
  for (let i = 0; i < files.length; i++) {
    const m = media[i];
    const data = files[i].dataUrl;
    for (let c = 0; c < m.chunks; c++) {
      await setDoc(doc(db, 'forumPosts', ref.id, 'media', m.id, 'chunks', String(c)), {
        authorUid: input.authorUid,
        i: c,
        data: data.slice(c * CHUNK_CHARS, (c + 1) * CHUNK_CHARS),
      });
      done++;
      if (onProgress) onProgress(done, total);
    }
  }
  return ref.id;
}

const mediaCache = new Map<string, string>();

/** Reassembles a media file. Returns null while the author's upload is still in progress. */
export async function loadForumMedia(postId: string, m: ForumMedia): Promise<string | null> {
  const key = postId + '/' + m.id;
  const hit = mediaCache.get(key);
  if (hit) return hit;
  const snap = await getDocs(collection(db, 'forumPosts', postId, 'media', m.id, 'chunks'));
  if (snap.size < m.chunks) return null;
  const parts = snap.docs.map((d) => d.data()).sort((a, b) => Number(a.i) - Number(b.i)).map((x) => String(x.data || ''));
  const dataUrl = parts.join('');
  mediaCache.set(key, dataUrl);
  return dataUrl;
}

export async function deleteForumPost(post: ForumPost): Promise<void> {
  const del = async (path: string[]) => {
    const snap = await getDocs(collection(db, path[0], ...path.slice(1)));
    for (const d of snap.docs) await deleteDoc(d.ref);
  };
  for (const m of post.media) await del(['forumPosts', post.id, 'media', m.id, 'chunks']);
  await del(['forumPosts', post.id, 'comments']);
  await del(['forumPosts', post.id, 'likes']);
  await deleteDoc(doc(db, 'forumPosts', post.id));
}

export async function hasLiked(postId: string, uid: string): Promise<boolean> {
  const s = await getDoc(doc(db, 'forumPosts', postId, 'likes', uid));
  return s.exists();
}

export async function setLike(postId: string, uid: string, like: boolean): Promise<void> {
  const b = writeBatch(db);
  const likeRef = doc(db, 'forumPosts', postId, 'likes', uid);
  if (like) b.set(likeRef, { uid, createdAt: serverTimestamp() });
  else b.delete(likeRef);
  b.update(doc(db, 'forumPosts', postId), { likeCount: increment(like ? 1 : -1) });
  await b.commit();
}

export function subscribeComments(postId: string, onData: (items: ForumComment[]) => void, onError?: (e: Error) => void): Unsubscribe {
  const q = query(collection(db, 'forumPosts', postId, 'comments'), orderBy('createdAt', 'asc'), limit(100));
  return onSnapshot(q, (snap) => onData(snap.docs.map((d) => {
    const x = d.data();
    return { id: d.id, authorUid: x.authorUid || '', authorName: x.authorName || 'Thành viên', text: x.text || '', createdAt: iso(x.createdAt) };
  })), (e) => onError && onError(e));
}

export async function addComment(postId: string, input: { authorUid: string; authorName: string; text: string }): Promise<void> {
  const b = writeBatch(db);
  b.set(doc(collection(db, 'forumPosts', postId, 'comments')), {
    authorUid: input.authorUid,
    authorName: input.authorName.trim().slice(0, 80) || 'Thành viên',
    text: input.text.trim().slice(0, 600),
    createdAt: serverTimestamp(),
  });
  b.update(doc(db, 'forumPosts', postId), { commentCount: increment(1) });
  await b.commit();
}

export async function deleteComment(postId: string, commentId: string): Promise<void> {
  const b = writeBatch(db);
  b.delete(doc(db, 'forumPosts', postId, 'comments', commentId));
  b.update(doc(db, 'forumPosts', postId), { commentCount: increment(-1) });
  await b.commit();
}

/* ---------------- Hot news (admin) ---------------- */

export function subscribeHotNews(onData: (items: HotNews[]) => void, onError?: (e: Error) => void): Unsubscribe {
  const q = query(collection(db, 'hotNews'), orderBy('createdAt', 'desc'), limit(30));
  return onSnapshot(q, (snap) => onData(snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      title: x.title || '',
      body: x.body || '',
      level: x.level === 'danger' || x.level === 'watch' ? x.level : 'info',
      pinned: !!x.pinned,
      expiresAt: iso(x.expiresAt),
      authorUid: x.authorUid || '',
      authorName: x.authorName || 'Quản trị viên',
      createdAt: iso(x.createdAt),
    } as HotNews;
  })), (e) => onError && onError(e));
}

export async function publishHotNews(input: Omit<HotNews, 'id' | 'createdAt'>): Promise<void> {
  await addDoc(collection(db, 'hotNews'), {
    ...input,
    title: input.title.trim().slice(0, 120),
    body: input.body.trim().slice(0, 1200),
    expiresAt: Timestamp.fromDate(new Date(input.expiresAt)),
    createdAt: serverTimestamp(),
  });
}

export async function deleteHotNews(id: string): Promise<void> { await deleteDoc(doc(db, 'hotNews', id)); }
export async function unpinHotNews(id: string, pinned: boolean): Promise<void> { await updateDoc(doc(db, 'hotNews', id), { pinned }); }

/* ---------------- Hydro bulletins (admin) ---------------- */

export function subscribeHydroBulletins(onData: (items: HydroBulletin[]) => void, onError?: (e: Error) => void): Unsubscribe {
  const q = query(collection(db, 'hydroBulletins'), orderBy('createdAt', 'desc'), limit(15));
  return onSnapshot(q, (snap) => onData(snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      source: ['banve', 'kttv', 'nchmf'].includes(x.source) ? x.source : 'khac',
      level: x.level === 'danger' || x.level === 'watch' ? x.level : 'info',
      title: x.title || '',
      body: x.body || '',
      waterLevel: numOrNull(x.waterLevel),
      inflow: numOrNull(x.inflow),
      outflow: numOrNull(x.outflow),
      url: x.url || '',
      authorUid: x.authorUid || '',
      createdAt: iso(x.createdAt),
    } as HydroBulletin;
  })), (e) => onError && onError(e));
}

export async function publishHydroBulletin(input: Omit<HydroBulletin, 'id' | 'createdAt'>): Promise<void> {
  await addDoc(collection(db, 'hydroBulletins'), {
    ...input,
    title: input.title.trim().slice(0, 140),
    body: input.body.trim().slice(0, 1500),
    url: input.url.trim().slice(0, 300),
    createdAt: serverTimestamp(),
  });
}

export async function deleteHydroBulletin(id: string): Promise<void> { await deleteDoc(doc(db, 'hydroBulletins', id)); }
