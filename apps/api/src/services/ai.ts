import {
  executeWithProviderFallback,
  selectConfiguredProviders,
  type AiCompletionOptions,
  type AiCompletionResult,
} from './ai-provider.js';
import { geminiProvider } from './gemini.js';
import { groqProvider } from './groq.js';

export function isAnyAiProviderConfigured(): boolean {
  const { primary, fallback } = selectConfiguredProviders(geminiProvider, groqProvider);
  return primary.isConfigured() || Boolean(fallback && fallback.isConfigured());
}

export async function callAi(options: AiCompletionOptions): Promise<AiCompletionResult> {
  const { primary, fallback } = selectConfiguredProviders(geminiProvider, groqProvider);
  return executeWithProviderFallback(options, primary, fallback);
}
