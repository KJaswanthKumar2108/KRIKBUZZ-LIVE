import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { env } from '../config/env.js';

export type DiagnosticThinkingMode = 'default' | 'low';

export interface SingleSdkDiagnosticResult {
  ok: boolean;
  model: string;
  thinkingConfig: 'none' | 'LOW';
  durationMs: number;
  httpStatus: number | null;
  textLength?: number;
  error?: string;
}

/**
 * Runs a single authenticated direct @google/genai SDK request with a bounded timeout.
 * Never logs or returns GEMINI_API_KEY or authorization headers.
 */
export async function runSingleGeminiSdkDiagnostic(
  mode: DiagnosticThinkingMode = 'default',
  timeoutMs = 15000,
  model = env.GEMINI_MODEL
): Promise<SingleSdkDiagnosticResult> {
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  const thinkingConfigLabel = mode === 'low' ? 'LOW' : 'none';
  if (!apiKey) {
    return {
      ok: false,
      model,
      thinkingConfig: thinkingConfigLabel,
      durationMs: 0,
      httpStatus: null,
      error: 'GEMINI_API_KEY is not set',
    };
  }

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { retryOptions: { attempts: 1 } },
    });
    const config: Record<string, unknown> = {
      maxOutputTokens: 64,
      temperature: 0.2,
      abortSignal: controller.signal,
    };
    if (mode === 'low') {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }

    const response = await ai.models.generateContent({
      model,
      contents: 'Reply with one short word: Ready.',
      config: config as never,
    });

    const text = response.text?.trim() ?? '';
    return {
      ok: text.length > 0,
      model,
      thinkingConfig: thinkingConfigLabel,
      durationMs: Date.now() - start,
      httpStatus: 200,
      textLength: text.length,
    };
  } catch (err) {
    const e = err as { status?: number; statusCode?: number; message?: string };
    return {
      ok: false,
      model,
      thinkingConfig: thinkingConfigLabel,
      durationMs: Date.now() - start,
      httpStatus: e?.status ?? e?.statusCode ?? null,
      error: (e?.message ?? 'Direct SDK request failed').slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
}
