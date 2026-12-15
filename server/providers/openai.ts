/**
 * server/providers/openai.ts — CHỈ CHẠY TRÊN MÁY CHỦ. Gọi ChatGPT (OpenAI Chat
 * Completions) bằng khóa OPENAI_API_KEY của máy chủ. Hội thoại lưu theo định dạng
 * khối (text / tool_use / tool_result); ở đây chuyển đổi qua lại với OpenAI.
 */
import { SYSTEM_PROMPT, TOOLS } from '../../src/lib/assistant-spec';
import type { Block, ChatMessage, ProviderResult } from './types';

const ENDPOINT = 'https://api.openai.com/v1/chat/completions';
export const OPENAI_DEFAULT_MODEL = 'gpt-4.1-mini';

const FUNCTIONS = TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));

function toMessages(history: ChatMessage[]): any[] {
  const out: any[] = [{ role: 'system', content: SYSTEM_PROMPT }];
  for (const m of history) {
    if (typeof m.content === 'string') { out.push({ role: m.role, content: m.content }); continue; }
    if (m.role === 'assistant') {
      const text = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const calls = m.content.filter((b) => b.type === 'tool_use')
        .map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
      out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of m.content) {
        if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: String(b.content) });
        else if (b.type === 'text') out.push({ role: 'user', content: b.text });
      }
    }
  }
  return out;
}

export class OpenAIError extends Error {
  /** permanent = thử lại vô ích (hết tiền, sai khóa) → nên chuyển sang mô hình khác. */
  constructor(message: string, public status = 0, public permanent = false) { super(message); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function callOpenAI(history: ChatMessage[], key: string, model = OPENAI_DEFAULT_MODEL): Promise<ProviderResult> {
  const MODEL = model;
  const KEY = key;
  const body = JSON.stringify({ model: MODEL, messages: toMessages(history), tools: FUNCTIONS, max_completion_tokens: 3000 });
  let res: Response | null = null;
  let data: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45000);
    try {
      res = await fetch(ENDPOINT, { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY }, body });
      data = null;
      try { data = await res.json(); } catch { /* không phải JSON */ }
    } catch {
      res = null;
    } finally {
      clearTimeout(timer);
    }
    if (res && res.ok) break;
    const status = res ? res.status : 0;
    const code = String(data?.error?.code || data?.error?.type || '');
    const noMoney = code === 'insufficient_quota' || code === 'credit_balance_exhausted' || code === 'billing_hard_limit_reached';
    const transient = !noMoney && (status === 0 || status === 429 || status >= 500);
    if (!transient || attempt === 2) break;
    await sleep(1200 * 2 ** attempt);
  }
  if (!res) throw new OpenAIError('Không kết nối được tới ChatGPT (mạng yếu hoặc quá thời gian).', 0);
  if (!res.ok) {
    const code = String(data?.error?.code || data?.error?.type || '');
    console.warn('[openai]', res.status, code, String(data?.error?.message || '').slice(0, 160));
    if (code === 'insufficient_quota' || code === 'credit_balance_exhausted' || code === 'billing_hard_limit_reached') {
      throw new OpenAIError('Tài khoản OpenAI đã hết tiền (credit). Nạp thêm tại platform.openai.com → Billing.', res.status, true);
    }
    if (res.status === 401 || res.status === 403) throw new OpenAIError('Khóa ChatGPT không hợp lệ hoặc đã bị thu hồi.', res.status, true);
    if (res.status === 404) throw new OpenAIError('Mô hình ' + MODEL + ' không dùng được với khóa này.', res.status, true);
    if (res.status === 429) throw new OpenAIError('ChatGPT đang giới hạn số lượt hỏi. Đợi khoảng 1 phút rồi hỏi lại.', 429);
    if (res.status >= 500) throw new OpenAIError('Máy chủ ChatGPT đang quá tải. Thử lại sau ít phút.', res.status);
    throw new OpenAIError('Lỗi ChatGPT (' + res.status + ').', res.status, true);
  }
  const choice = data?.choices?.[0];
  const msg = choice?.message;
  if (!msg) throw new OpenAIError('Phản hồi không hợp lệ.', 502);
  if (msg.refusal) return { content: [], stop_reason: 'refusal' };
  const content: Block[] = [];
  if (typeof msg.content === 'string' && msg.content.trim()) content.push({ type: 'text', text: msg.content });
  for (const c of msg.tool_calls || []) {
    if (c.type !== 'function') continue;
    let input: any = {};
    try { input = JSON.parse(c.function.arguments || '{}'); } catch { input = {}; }
    content.push({ type: 'tool_use', id: c.id, name: c.function.name, input });
  }
  const stop = content.some((b) => b.type === 'tool_use') ? 'tool_use' : choice.finish_reason === 'content_filter' ? 'refusal' : 'end_turn';
  return { content, stop_reason: stop };
}
