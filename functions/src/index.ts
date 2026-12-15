/**
 * Firebase Cloud Function cho Trợ lý AI: https://<dự-án>.web.app/api/assistant
 *
 * Khóa AI KHÔNG nằm trong ứng dụng. Lưu bằng Secret Manager:
 *   firebase functions:secrets:set GEMINI_API_KEY     (hoặc OPENAI_API_KEY / ANTHROPIC_API_KEY)
 * rồi ghi tên các khóa đã đặt vào functions/.env, ví dụ: AI_SECRETS=GEMINI_API_KEY,OPENAI_API_KEY
 * Dùng chung mã máy chủ với Netlify/Vercel (server/assistant-core.ts).
 */
import { onRequest } from 'firebase-functions/v2/https';
import { handleAssistantRequest, optionsFromEnv } from '../../server/assistant-core';

const SECRETS = String(process.env.AI_SECRETS || 'GEMINI_API_KEY').split(',').map((s) => s.trim()).filter(Boolean);

export const assistant = onRequest(
  { region: 'asia-southeast1', secrets: SECRETS, memory: '256MiB', timeoutSeconds: 120, maxInstances: 5 },
  async (req, res) => {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    // Cloud Functions đã đọc sẵn thân yêu cầu vào rawBody; khi chạy thử ngoài Firebase thì tự đọc.
    let raw: Buffer | undefined = (req as any).rawBody;
    if (hasBody && !raw) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      raw = Buffer.concat(chunks);
    }
    const request = new Request('https://' + (req.get('host') || 'localhost') + req.originalUrl, {
      method: req.method,
      headers,
      body: hasBody ? raw : undefined,
    });
    const response = await handleAssistantRequest(request, optionsFromEnv(process.env));
    res.status(response.status);
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.send(Buffer.from(await response.arrayBuffer()));
  }
);
