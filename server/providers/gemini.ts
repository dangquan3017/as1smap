/**
 * server/providers/gemini.ts — CHỈ CHẠY TRÊN MÁY CHỦ. Gọi Gemini bằng khóa
 * GEMINI_API_KEY của máy chủ. Hội thoại lưu theo định dạng khối (text / tool_use /
 * tool_result); ở đây chuyển đổi qua lại với Gemini API.
 */
import { SYSTEM_PROMPT, TOOLS } from '../../src/lib/assistant-spec';
import type { Block, ChatMessage, ProviderResult } from './types';

export const GEMINI_DEFAULT_MODEL = 'gemini-flash-latest';

const FUNCTIONS = TOOLS.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema }));

function toContents(history: ChatMessage[]): any[] {
  const names = new Map<string, string>();
  const out: any[] = [];
  for (const m of history) {
    if (typeof m.content === 'string') { out.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }); continue; }
    const parts: any[] = [];
    for (const b of m.content) {
      if (b.type === 'text') parts.push({ text: b.text, ...(b.signature ? { thoughtSignature: b.signature } : {}) });
      else if (b.type === 'tool_use') {
        names.set(b.id, b.name);
        // Lệnh gọi công cụ do mô hình khác tạo (ChatGPT) không có chữ ký: dùng giá trị bỏ qua kiểm tra theo tài liệu Gemini.
        parts.push({ functionCall: { name: b.name, args: b.input || {} }, thoughtSignature: b.signature || 'skip_thought_signature_validator' });
      } else if (b.type === 'tool_result') {
        let result: unknown = b.content;
        try { result = JSON.parse(b.content); } catch { /* giữ nguyên chuỗi */ }
        parts.push({ functionResponse: { name: names.get(b.tool_use_id) || 'tool', response: b.is_error ? { error: result } : { result } } });
      }
    }
    if (parts.length) out.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
  }
  return out;
}

export class GeminiError extends Error {
  constructor(message: string, public status = 0) { super(message); }
}

const FALLBACK_MODEL = 'gemini-flash-lite-latest';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Thời gian chờ Google gợi ý (RetryInfo.retryDelay, ví dụ "7s"). */
function retryDelayMs(data: any): number {
  const info = (data?.error?.details || []).find((d: any) => String(d['@type'] || '').includes('RetryInfo'));
  const sec = parseFloat(String(info?.retryDelay || ''));
  return Number.isFinite(sec) ? sec * 1000 : 0;
}
/** Hết hạn mức trong ngày: thử lại cũng vô ích. */
function dailyQuota(data: any): boolean {
  return JSON.stringify(data?.error?.details || []).includes('PerDay');
}

async function post(model: string, body: string, KEY: string): Promise<{ res: Response | null; data: any }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
      body,
    });
    let data: any = null;
    try { data = await res.json(); } catch { /* không phải JSON */ }
    return { res, data };
  } catch {
    return { res: null, data: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function callGemini(history: ChatMessage[], key: string, model = GEMINI_DEFAULT_MODEL): Promise<ProviderResult> {
  const KEY = key;
  const MODEL = model;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: toContents(history),
    tools: [{ functionDeclarations: FUNCTIONS }],
    generationConfig: { maxOutputTokens: 4096 },
  });
  // Gemini hay báo 503 (quá tải) / 429 (vượt số lượt mỗi phút) / 500 tạm thời:
  // tự thử lại tối đa 4 lần, từ lần thứ 3 chuyển sang mô hình nhẹ hơn.
  let res: Response | null = null;
  let data: any = null;
  // Mô hình nhẹ có hạn mức riêng: hết lượt (trong ngày) ở mô hình chính thì chuyển ngay sang nó.
  let useLite = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    const model = (useLite || attempt >= 2) && MODEL !== FALLBACK_MODEL ? FALLBACK_MODEL : MODEL;
    ({ res, data } = await post(model, body, KEY));
    if (res && res.ok) break;
    const status = res ? res.status : 0;
    const transient = status === 0 || status === 429 || status === 500 || status === 503 || status === 504;
    if (!transient || attempt === 3) break;
    if (status === 429 && dailyQuota(data)) {
      if (model === FALLBACK_MODEL) break;
      useLite = true;
      continue;
    }
    await sleep(Math.min(retryDelayMs(data) || 1200 * 2 ** attempt, 10000));
  }
  if (!res) throw new GeminiError('Không kết nối được tới Gemini (mạng yếu hoặc quá thời gian). Thử lại sau.', 0);
  if (!res.ok) {
    const google = String(data?.error?.message || '').slice(0, 160);
    console.warn('[gemini]', res.status, google);
    const msg = res.status === 429 ? (dailyQuota(data)
        ? 'Khóa Gemini đã hết hạn mức miễn phí của hôm nay. Thử lại vào ngày mai hoặc nâng hạn mức ở Google AI Studio.'
        : 'Gemini đang giới hạn số lượt hỏi mỗi phút. Đợi khoảng 1 phút rồi hỏi lại.')
      : res.status === 503 || res.status === 500 || res.status === 504 ? 'Máy chủ Gemini của Google đang quá tải. Thử lại sau ít phút.'
      : res.status === 403 || res.status === 401 ? 'Khóa Gemini không hợp lệ hoặc đã bị khóa/giới hạn.'
      : 'Lỗi Gemini (' + res.status + ')' + (google ? ': ' + google : '.');
    throw new GeminiError(msg, res.status);
  }
  const cand = data?.candidates?.[0];
  if (!cand) {
    if (data?.promptFeedback?.blockReason) return { content: [], stop_reason: 'refusal' };
    throw new GeminiError('Phản hồi không hợp lệ.');
  }
  const content: Block[] = [];
  let n = 0;
  for (const p of cand.content?.parts || []) {
    if (p.thought) continue;
    if (p.functionCall) {
      content.push({ type: 'tool_use', id: p.functionCall.id || 'g' + Date.now().toString(36) + '_' + n++, name: p.functionCall.name, input: p.functionCall.args || {}, ...(p.thoughtSignature ? { signature: p.thoughtSignature } : {}) });
    } else if (typeof p.text === 'string') {
      content.push({ type: 'text', text: p.text, ...(p.thoughtSignature ? { signature: p.thoughtSignature } : {}) });
    }
  }
  const stop = content.some((b) => b.type === 'tool_use') ? 'tool_use'
    : cand.finishReason === 'SAFETY' || cand.finishReason === 'PROHIBITED_CONTENT' ? 'refusal' : 'end_turn';
  return { content, stop_reason: stop };
}
