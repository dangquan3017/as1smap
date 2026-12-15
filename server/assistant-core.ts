/**
 * server/assistant-core.ts — máy chủ trung gian cho Trợ lý AI (Claude).
 *
 * Chạy phía máy chủ (Netlify Function / Vercel Function / Vite dev middleware).
 * Khóa ANTHROPIC_API_KEY chỉ đọc từ biến môi trường máy chủ, KHÔNG BAO GIỜ
 * đưa vào biến VITE_* hay mã phía trình duyệt.
 *
 * Mô hình: vòng lặp công cụ chạy ở trình duyệt. Mỗi lượt, trình duyệt gửi toàn
 * bộ hội thoại; máy chủ gắn system prompt + định nghĩa công cụ cố định (người
 * dùng không sửa được), gọi Claude một lần và trả về nội dung nguyên vẹn để
 * trình duyệt thực thi công cụ (tra báo cáo, tìm đường…) rồi gửi kết quả lại.
 */
import Anthropic from '@anthropic-ai/sdk';
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';
import { SYSTEM_PROMPT, TOOLS as TOOL_SPECS } from '../src/lib/assistant-spec';
import { callOpenAI, OpenAIError } from './providers/openai';
import { callGemini, GeminiError } from './providers/gemini';
import type { ChatMessage, ProviderResult } from './providers/types';

const TOOLS = TOOL_SPECS as unknown as Anthropic.Beta.BetaTool[];

export const MODEL = 'claude-opus-5-5';

const LIMITS = {
  bodyBytes: 300_000,
  messages: 60,
  userText: 2_000,
  toolResult: 24_000,
  /** Lượt gọi mô hình mỗi người dùng trong 1 giờ (mỗi phiên bản máy chủ). Một câu hỏi thường tốn 2–4 lượt. */
  perWindow: 60,
  windowMs: 60 * 60 * 1000,
};

/* ---------------- Kiểm tra đầu vào ---------------- */

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ASSISTANT_BLOCKS = new Set(['text', 'thinking', 'redacted_thinking', 'tool_use', 'fallback']);

function validateMessages(raw: unknown): Anthropic.Beta.BetaMessageParam[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'Thiếu nội dung hội thoại.');
  if (raw.length > LIMITS.messages) throw new HttpError(413, 'Cuộc trò chuyện quá dài, hãy bắt đầu cuộc mới.');
  raw.forEach((m: any, i) => {
    const expected = i % 2 === 0 ? 'user' : 'assistant';
    if (!m || m.role !== expected) throw new HttpError(400, 'Thứ tự hội thoại không hợp lệ.');
    if (expected === 'user') {
      if (typeof m.content === 'string') {
        if (m.content.length > LIMITS.userText) throw new HttpError(413, 'Câu hỏi quá dài (tối đa 2000 ký tự).');
        return;
      }
      if (!Array.isArray(m.content) || !m.content.length) throw new HttpError(400, 'Nội dung không hợp lệ.');
      for (const b of m.content) {
        if (b?.type === 'text') {
          if (typeof b.text !== 'string' || b.text.length > LIMITS.userText) throw new HttpError(413, 'Câu hỏi quá dài.');
        } else if (b?.type === 'tool_result') {
          const size = typeof b.content === 'string' ? b.content.length : JSON.stringify(b.content ?? '').length;
          if (size > LIMITS.toolResult) throw new HttpError(413, 'Kết quả công cụ quá lớn.');
        } else {
          throw new HttpError(400, 'Loại nội dung không được hỗ trợ.');
        }
      }
    } else {
      if (!Array.isArray(m.content)) throw new HttpError(400, 'Nội dung trợ lý không hợp lệ.');
      for (const b of m.content) {
        if (!ASSISTANT_BLOCKS.has(b?.type)) throw new HttpError(400, 'Loại nội dung trợ lý không được hỗ trợ.');
      }
    }
  });
  if (raw.length % 2 === 0) throw new HttpError(400, 'Lượt cuối phải là của người dùng.');
  return raw as Anthropic.Beta.BetaMessageParam[];
}

/* ---------------- Xác thực người dùng (Firebase ID token) ---------------- */

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

export interface AssistantOptions {
  /** Cho phép khách chưa đăng nhập dùng trợ lý (mặc định: không). */
  allowGuests?: boolean;
  /** Chỉ dùng khi chạy dev với Firebase Emulator: đọc token mà không kiểm chữ ký. */
  insecureDecodeTokens?: boolean;
  firebaseProjectId?: string;
}

async function identify(request: Request, opts: AssistantOptions): Promise<string> {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    if (opts.allowGuests) return 'guest:' + (request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
    throw new HttpError(401, 'Vui lòng đăng nhập để dùng Trợ lý AI.');
  }
  if (opts.insecureDecodeTokens) {
    const claims = decodeJwt(token);
    return 'uid:' + String(claims.sub || 'emulator');
  }
  const projectId = opts.firebaseProjectId;
  if (!projectId) throw new HttpError(500, 'Máy chủ chưa cấu hình FIREBASE_PROJECT_ID.');
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: 'https://securetoken.google.com/' + projectId,
      audience: projectId,
    });
    if (!payload.sub) throw new Error('no sub');
    return 'uid:' + payload.sub;
  } catch {
    throw new HttpError(401, 'Phiên đăng nhập đã hết hạn, hãy tải lại trang.');
  }
}

const usage = new Map<string, number[]>();
function rateLimit(key: string) {
  const now = Date.now();
  const recent = (usage.get(key) || []).filter((t) => now - t < LIMITS.windowMs);
  if (recent.length >= LIMITS.perWindow) throw new HttpError(429, 'Bạn hỏi hơi nhanh, hãy thử lại sau ít phút.');
  recent.push(now);
  usage.set(key, recent);
  if (usage.size > 5000) usage.clear();
}

/* ---------------- Gọi Claude ---------------- */

let client: Anthropic | null = null;
function anthropic() {
  if (!client) client = new Anthropic(); // đọc ANTHROPIC_API_KEY từ môi trường máy chủ
  return client;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function optionsFromEnv(env: Record<string, string | undefined>): AssistantOptions {
  return {
    allowGuests: env.ASSISTANT_ALLOW_GUESTS === 'true',
    firebaseProjectId: env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || env.GCLOUD_PROJECT,
  };
}

/** Ứng dụng Android (Capacitor) chạy giao diện ở https://localhost nên cần CORS cho đúng các origin này. */
const APP_ORIGINS = new Set(['https://localhost', 'capacitor://localhost', 'http://localhost']);

function withCors(res: Response, origin: string | null): Response {
  if (!origin || !APP_ORIGINS.has(origin)) return res;
  const headers = new Headers(res.headers);
  headers.set('access-control-allow-origin', origin);
  headers.set('access-control-allow-headers', 'authorization, content-type');
  headers.set('access-control-allow-methods', 'GET, POST, OPTIONS');
  headers.set('access-control-max-age', '600');
  headers.append('vary', 'Origin');
  return new Response(res.body, { status: res.status, headers });
}

/** Bộ xử lý chuẩn Web (Request → Response), dùng chung cho Netlify, Vercel và Vite dev. */
export async function handleAssistantRequest(request: Request, opts: AssistantOptions): Promise<Response> {
  const origin = request.headers.get('origin');
  if (request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }), origin);
  return withCors(await handleInner(request, opts), origin);
}

/**
 * Chọn mô hình theo khóa có trên máy chủ: ANTHROPIC_API_KEY → Claude; nếu không có thì
 * OPENAI_API_KEY → ChatGPT (lỗi thì chuyển sang Gemini nếu có GEMINI_API_KEY); cuối cùng Gemini.
 */
type Provider = 'claude' | 'openai' | 'gemini' | null;
function provider(): Provider {
  if (process.env.ANTHROPIC_API_KEY) return 'claude';
  if (process.env.OPENAI_API_KEY) return 'openai';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return null;
}

let openaiSkipUntil = 0;

async function callOtherProvider(p: 'openai' | 'gemini', messages: ChatMessage[]): Promise<ProviderResult> {
  const gemini = () => callGemini(messages, process.env.GEMINI_API_KEY!, process.env.GEMINI_MODEL || undefined);
  if (p === 'gemini') return gemini();
  // ChatGPT lỗi không tự hết (hết tiền, sai khóa) → bỏ qua 10 phút, đi thẳng Gemini cho nhanh.
  if (process.env.GEMINI_API_KEY && Date.now() < openaiSkipUntil) return gemini();
  try {
    return await callOpenAI(messages, process.env.OPENAI_API_KEY!, process.env.OPENAI_MODEL || undefined);
  } catch (err) {
    if ((err as OpenAIError).permanent) openaiSkipUntil = Date.now() + 10 * 60 * 1000;
    if (!process.env.GEMINI_API_KEY) throw err;
    console.warn('[assistant] OpenAI lỗi, chuyển sang Gemini:', (err as Error).message);
    return gemini();
  }
}

async function handleInner(request: Request, opts: AssistantOptions): Promise<Response> {
  const p = provider();
  if (request.method === 'GET') {
    // Cho trình duyệt biết trợ lý đã được cấu hình hay chưa (không lộ khóa).
    return json(200, { ok: true, configured: !!p, provider: p === 'openai' && process.env.GEMINI_API_KEY ? 'openai+gemini' : p, model: p === 'claude' ? MODEL : undefined, guests: !!opts.allowGuests });
  }
  if (request.method !== 'POST') return json(405, { error: 'Phương thức không hỗ trợ.' });

  try {
    if (!p) throw new HttpError(503, 'Trợ lý AI chưa được cấu hình trên máy chủ.');
    const text = await request.text();
    if (text.length > LIMITS.bodyBytes) throw new HttpError(413, 'Yêu cầu quá lớn.');
    let body: any;
    try { body = JSON.parse(text); } catch { throw new HttpError(400, 'JSON không hợp lệ.'); }

    const who = await identify(request, opts);
    rateLimit(who);
    const messages = validateMessages(body?.messages);

    if (p !== 'claude') {
      const out = await callOtherProvider(p, messages as unknown as ChatMessage[]);
      return json(200, { content: out.content, stop_reason: out.stop_reason });
    }

    const response = await anthropic().beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      system: SYSTEM_PROMPT,
      tools: TOOLS,
      messages,
      // Trợ lý cần chọn đúng công cụ và trang để dẫn người dùng: effort vừa, thinking thích ứng.
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      // Lưu đệm phần đầu cố định (công cụ + system + lịch sử) giữa các lượt.
      cache_control: { type: 'ephemeral' },
      // Nếu bộ lọc an toàn từ chối nhầm, API tự chạy lại trên model dự phòng phù hợp.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });

    return json(200, {
      content: response.content,
      stop_reason: response.stop_reason,
      model: response.model,
    });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    if (err instanceof OpenAIError || err instanceof GeminiError) {
      console.error('[assistant] provider error', err.status, err.message);
      return json(err.status === 429 ? 429 : 502, { error: err.message });
    }
    if (err instanceof Anthropic.RateLimitError) return json(429, { error: 'Trợ lý đang quá tải, hãy thử lại sau ít phút.' });
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      console.error('[assistant] API key error', err.status);
      return json(500, { error: 'Máy chủ cấu hình sai khóa API.' });
    }
    if (err instanceof Anthropic.BadRequestError) {
      console.error('[assistant] bad request', err.message);
      return json(400, { error: 'Yêu cầu không hợp lệ, hãy bắt đầu cuộc trò chuyện mới.' });
    }
    if (err instanceof Anthropic.APIError) {
      console.error('[assistant] API error', err.status, err.message);
      return json(502, { error: 'Không kết nối được tới Claude, hãy thử lại.' });
    }
    console.error('[assistant] unexpected', err);
    return json(500, { error: 'Lỗi máy chủ.' });
  }
}
