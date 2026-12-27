export const LIMITS = {
  maxFileBytes: 10 * 1024 * 1024,
  /** Extracted text only; Vercel rejects request bodies above 4.5 MB. */
  maxTextChars: 1_000_000,
  maxRefs: 150,
  maxRefChars: 1_200,
  maxClaimsPerRef: 2,
  maxResolverSteps: 4,
  concurrency: 6,
  /** Hard stop for a run. Must stay below `maxDuration` of the route (300 s). */
  runDeadlineMs: 270_000,
  maxLlmCalls: 80,
  maxLlmTokens: 120_000,
  requestsPerWindow: 12,
  requestWindowMs: 10 * 60_000,
} as const;

const list = (value: string | undefined, fallback: string[]) =>
  value?.split(',').map((s) => s.trim()).filter(Boolean) ?? fallback;

export interface ProviderConfig {
  name: 'groq' | 'gemini';
  baseUrl: string;
  apiKey: string;
  /** Preference order. The first model that the provider's GET /models lists is used. */
  models: string[];
}

/** Both providers expose an OpenAI-compatible API, so one client serves both. */
export function llmProviders(env: Record<string, string | undefined> = process.env): ProviderConfig[] {
  const all: ProviderConfig[] = [
    {
      name: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: env.GROQ_API_KEY?.trim() ?? '',
      models: list(env.GROQ_MODELS || undefined, ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b']),
    },
    {
      name: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: env.GEMINI_API_KEY?.trim() ?? '',
      models: list(env.GEMINI_MODELS || undefined, ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']),
    },
  ];
  return all.filter((p) => p.apiKey);
}
