// Netlify Function: POST/GET /api/assistant → Trợ lý AI (Claude / ChatGPT / Gemini).
// Đặt ANTHROPIC_API_KEY (và FIREBASE_PROJECT_ID nếu khác VITE_FIREBASE_PROJECT_ID)
// trong Site configuration → Environment variables, phạm vi "Functions".
import { handleAssistantRequest, optionsFromEnv } from '../../server/assistant-core';

export default async (request: Request) => handleAssistantRequest(request, optionsFromEnv(process.env));

export const config = { path: '/api/assistant' };
