// Vercel Function: POST/GET /api/assistant → Trợ lý AI (Claude / ChatGPT / Gemini).
// Đặt ANTHROPIC_API_KEY trong Project Settings → Environment Variables (không có tiền tố VITE_).
import { handleAssistantRequest, optionsFromEnv } from '../server/assistant-core';

export async function GET(request: Request) {
  return handleAssistantRequest(request, optionsFromEnv(process.env));
}

export async function POST(request: Request) {
  return handleAssistantRequest(request, optionsFromEnv(process.env));
}

export async function OPTIONS(request: Request) {
  return handleAssistantRequest(request, optionsFromEnv(process.env));
}
