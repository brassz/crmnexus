import { config } from '../../config/index.js';

export interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface OllamaChatResponse {
  message?: { content?: string };
  error?: string;
  total_duration?: number;
  eval_count?: number;
  prompt_eval_count?: number;
}

function extractJsonObject(content: string): Record<string, unknown> | null {
  const trimmed = content.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    /* try fenced or embedded */
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) {
    try {
      return JSON.parse(fence[1].trim()) as Record<string, unknown>;
    } catch {
      /* continue */
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

export class OllamaService {
  isConfigured(): boolean {
    return Boolean(config.ollama?.url);
  }

  async chatJson(params: {
    system: string;
    user: string;
    temperature?: number;
    timeoutMs?: number;
    model?: string;
    numPredict?: number;
    numCtx?: number;
    keepAlive?: string;
  }): Promise<Record<string, unknown> | null> {
    if (!this.isConfigured()) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 5_000);
    const model = params.model || config.ollama.model;
    const started = Date.now();
    try {
      const res = await fetch(`${config.ollama.url.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          stream: false,
          format: 'json',
          keep_alive: params.keepAlive ?? '30m',
          options: {
            temperature: params.temperature ?? 0,
            num_ctx: params.numCtx ?? 2048,
            ...(params.numPredict ? { num_predict: params.numPredict } : {}),
          },
          messages: [
            { role: 'system', content: params.system },
            { role: 'user', content: params.user },
          ] satisfies OllamaChatMessage[],
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        console.warn('[Ollama] HTTP', res.status, model, body.slice(0, 300));
        return null;
      }
      const data = (await res.json()) as OllamaChatResponse;
      if (data.error) {
        console.warn('[Ollama] error field:', data.error);
        return null;
      }
      const content = data.message?.content?.trim();
      console.info(
        '[Ollama] ok',
        model,
        `${Date.now() - started}ms`,
        `prompt=${data.prompt_eval_count ?? '?'}`,
        `eval=${data.eval_count ?? '?'}`
      );
      if (!content) {
        console.warn('[Ollama] empty content from', model);
        return null;
      }
      const parsed = extractJsonObject(content);
      if (!parsed) {
        console.warn('[Ollama] JSON parse fail:', content.slice(0, 300));
        return null;
      }
      return parsed;
    } catch (err) {
      console.warn(
        '[Ollama] falhou:',
        model,
        `${Date.now() - started}ms`,
        err instanceof Error ? err.name + ' ' + err.message : err
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const ollamaService = new OllamaService();
