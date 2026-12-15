export type Block = { type: string; [k: string]: any };
export interface ChatMessage { role: 'user' | 'assistant'; content: string | Block[] }
export interface ProviderResult { content: Block[]; stop_reason: string }
