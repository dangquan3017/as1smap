/**
 * src/lib/assistant.ts — vòng lặp công cụ của Trợ lý AI phía trình duyệt.
 *
 * Trình duyệt giữ toàn bộ hội thoại và gửi lên /api/assistant mỗi lượt. Máy chủ
 * gọi Claude rồi trả về các khối nội dung NGUYÊN VẸN (kể cả khối thinking) —
 * phải gửi lại đúng như vậy ở lượt sau. Khi Claude yêu cầu công cụ, trình duyệt
 * chạy công cụ trên dữ liệu đang có (báo cáo, bản đồ, GPS) và gửi kết quả lên.
 */
import { apiUrl, isNativeApp } from './native';
import { callGemini, GeminiError } from '../../server/providers/gemini';

/**
 * Khóa Gemini gắn trong ỨNG DỤNG ANDROID (như bản 4.5.1) để Trợ lý chạy được khi chưa có máy chủ AI.
 * Chỉ có trong bản build Android (`vite build --mode android` đọc `.env.android.local`); bản web không chứa khóa.
 * Lưu ý: ai có tệp APK đều trích được khóa — dùng khóa riêng, giới hạn chỉ Generative Language API và đặt hạn mức.
 */
const EMBED_KEY: string = isNativeApp ? String(import.meta.env.VITE_APP_GEMINI_KEY || '') : '';
let direct = false;


export type Block = { type: string; [k: string]: any };
export interface ChatMessage { role: 'user' | 'assistant'; content: string | Block[] }

export type ToolHandler = (input: any) => Promise<unknown> | unknown;

export interface AssistantCallbacks {
  /** Hiển thị đoạn chữ Claude viết (có thể gọi nhiều lần trong một câu hỏi). */
  onText(text: string): void;
  /** Báo công cụ đang chạy để hiển thị trạng thái. */
  onTool(name: string, input: any): void;
}

const ENDPOINT = apiUrl('/api/assistant');
/** Tên mô hình hiển thị cho người dùng (máy chủ cho biết đang dùng mô hình nào). */
export const AI_PROVIDER = { model: 'Trợ lý AI', company: 'máy chủ SafeMap' };
const PROVIDER_LABELS: Record<string, { model: string; company: string }> = {
  claude: { model: 'Claude', company: 'Anthropic' },
  openai: { model: 'ChatGPT', company: 'OpenAI' },
  gemini: { model: 'Gemini', company: 'Google' },
  'openai+gemini': { model: 'ChatGPT / Gemini', company: 'OpenAI / Google' },
};
const MAX_STEPS = 8;

export class AssistantError extends Error {
  constructor(message: string, public status = 0) { super(message); }
}

export async function assistantStatus(): Promise<{ configured: boolean; guests: boolean } | null> {
  let server: { configured: boolean; guests: boolean } | null = null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(ENDPOINT, { method: 'GET', headers: { Accept: 'application/json' }, signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data === 'object' && 'configured' in data) {
        server = { configured: !!data.configured, guests: !!data.guests };
        const label = PROVIDER_LABELS[String(data.provider || '')];
        if (label && server.configured) Object.assign(AI_PROVIDER, label);
      }
    }
  } catch { /* máy chủ chưa triển khai hoặc mất mạng */ }
  if (server && server.configured) { direct = false; return server; }
  if (EMBED_KEY) {
    direct = true;
    Object.assign(AI_PROVIDER, PROVIDER_LABELS.gemini);
    return { configured: true, guests: true };
  }
  return server;
}

async function callDirect(messages: ChatMessage[]): Promise<{ content: Block[]; stop_reason: string }> {
  try {
    return await callGemini(messages as any, EMBED_KEY);
  } catch (err) {
    if (err instanceof GeminiError) throw new AssistantError(err.message, err.status || 503);
    throw new AssistantError('Không kết nối được Gemini. Kiểm tra mạng và thử lại.');
  }
}

async function callServer(messages: ChatMessage[], idToken: string | null): Promise<{ content: Block[]; stop_reason: string }> {
  if (direct) return callDirect(messages);
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: 'Bearer ' + idToken } : {}),
      },
      body: JSON.stringify({ messages }),
    });
  } catch {
    throw new AssistantError('Không kết nối được máy chủ. Kiểm tra mạng và thử lại.');
  }
  let data: any = null;
  try { data = await res.json(); } catch { /* không phải JSON */ }
  if (!res.ok) {
    const fallback = res.status === 404 ? 'Chưa triển khai máy chủ Trợ lý AI (/api/assistant).' : 'Lỗi máy chủ (' + res.status + ').';
    throw new AssistantError(data?.error || fallback, res.status);
  }
  if (!data || !Array.isArray(data.content)) throw new AssistantError('Phản hồi không hợp lệ.');
  return data;
}

/**
 * Chạy một câu hỏi: gọi máy chủ, thực thi công cụ, lặp tới khi Claude trả lời xong.
 * `history` được cập nhật tại chỗ để lượt sau tiếp tục được ngữ cảnh.
 */
export async function runAssistantTurn(
  history: ChatMessage[],
  question: string,
  tools: Record<string, ToolHandler>,
  getIdToken: () => Promise<string | null>,
  cb: AssistantCallbacks
): Promise<void> {
  const startLen = history.length;
  history.push({ role: 'user', content: question });
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const reply = await callServer(history, await getIdToken());
      history.push({ role: 'assistant', content: reply.content });

      for (const b of reply.content) if (b.type === 'text' && b.text?.trim()) cb.onText(b.text);

      if (reply.stop_reason === 'refusal') {
        cb.onText('Xin lỗi, mình không thể hỗ trợ yêu cầu này.');
        history.splice(startLen);
        return;
      }
      if (reply.stop_reason !== 'tool_use') return;

      const calls = reply.content.filter((b) => b.type === 'tool_use');
      const results = await Promise.all(calls.map(async (call) => {
        cb.onTool(call.name, call.input);
        const handler = tools[call.name];
        try {
          if (!handler) throw new Error('Công cụ không tồn tại: ' + call.name);
          const out = await handler(call.input || {});
          return { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(out).slice(0, 20000) };
        } catch (err) {
          return { type: 'tool_result', tool_use_id: call.id, content: 'Lỗi: ' + (err as Error).message, is_error: true };
        }
      }));
      history.push({ role: 'user', content: results });
    }
    history.splice(startLen);
    cb.onText('Mình đã thử nhiều bước nhưng chưa xong. Bạn hãy hỏi cụ thể hơn nhé.');
  } catch (err) {
    // Bỏ lượt dở dang để hội thoại vẫn hợp lệ cho lần hỏi sau.
    history.splice(startLen);
    throw err;
  }
}
