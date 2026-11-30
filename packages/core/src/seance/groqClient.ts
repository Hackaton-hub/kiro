export interface SeanceConfig {
  models: string[];
  runsPerModel: number;
  maxRetries: number;
}

export const DEFAULT_SEANCE_CONFIG: SeanceConfig = {
  models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
  runsPerModel: 1,
  maxRetries: 5,
};

export type GroqCallResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'timeout' | 'http_error' | 'retries_exhausted' };

export const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';

const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;

export type SleepFn = (ms: number) => Promise<void>;

const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Retry-After is either a number of seconds or an HTTP date. Returns ms, or undefined if unusable. */
export function parseRetryAfter(header: string | null, nowMs: number = Date.now()): number | undefined {
  if (header === null) return undefined;
  const value = header.trim();
  if (value === '') return undefined;
  if (/^\d+(\.\d+)?$/.test(value)) return Math.min(Number(value) * 1000, MAX_DELAY_MS);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(date - nowMs, 0), MAX_DELAY_MS);
}

export function backoffDelayMs(attempt: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_DELAY_MS);
}

type Attempt =
  | { kind: 'done'; result: GroqCallResult }
  | { kind: 'rate_limited'; retryAfterMs: number | undefined };

async function attemptOnce(
  model: string,
  prompt: string,
  apiKey: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<Attempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(GROQ_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': 'phantom-imports/0.1 (+https://github.com/Hackaton-hub/kiro; seance harvest)',
      },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }),
      signal: controller.signal,
    });
    if (response.status === 429) {
      return { kind: 'rate_limited', retryAfterMs: parseRetryAfter(response.headers.get('retry-after')) };
    }
    if (!response.ok) return { kind: 'done', result: { ok: false, reason: 'http_error' } };
    const body = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[];
    };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string') return { kind: 'done', result: { ok: false, reason: 'http_error' } };
    return { kind: 'done', result: { ok: true, text: content } };
  } catch {
    // Error messages are dropped on purpose so nothing from the request can leak.
    const reason = controller.signal.aborted ? 'timeout' : 'http_error';
    return { kind: 'done', result: { ok: false, reason } };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls Groq chat completions. Never throws and never returns the API key.
 * `maxRetries` counts retries after the first attempt, used only for HTTP 429.
 */
export async function callGroq(
  model: string,
  prompt: string,
  apiKey: string,
  timeoutMs: number,
  maxRetries: number,
  fetchImpl: typeof fetch = fetch,
  sleepImpl: SleepFn = defaultSleep,
): Promise<GroqCallResult> {
  try {
    for (let attempt = 0; ; attempt++) {
      const outcome = await attemptOnce(model, prompt, apiKey, timeoutMs, fetchImpl);
      if (outcome.kind === 'done') return outcome.result;
      if (attempt >= maxRetries) return { ok: false, reason: 'retries_exhausted' };
      await sleepImpl(outcome.retryAfterMs ?? backoffDelayMs(attempt));
    }
  } catch {
    return { ok: false, reason: 'http_error' };
  }
}
