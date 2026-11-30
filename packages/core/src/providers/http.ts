import type { CheckContext } from '../types.js';

export interface HttpResult {
  status: number;
  body: unknown;
}

export interface HttpSession {
  getJson(url: string, init?: { method?: 'POST'; body?: string }): Promise<HttpResult>;
}

export const HTTP_USER_AGENT = 'phantom-imports/0.1 (+https://github.com/Hackaton-hub/kiro)';

/**
 * One session per collect() call: the cache lives in this closure only.
 * Throws on network error or timeout; providers must catch.
 */
export function createSession(ctx: CheckContext, fetchImpl: typeof fetch): HttpSession {
  const cache = new Map<string, Promise<HttpResult>>();

  async function request(url: string, method: 'GET' | 'POST', body?: string): Promise<HttpResult> {
    const headers: Record<string, string> = {
      'User-Agent': HTTP_USER_AGENT,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetchImpl(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(ctx.timeoutMs),
    });
    // An unreadable body is kept as null so callers can treat it as unverifiable.
    let parsed: unknown = null;
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }
    return { status: res.status, body: parsed };
  }

  return {
    getJson(url, init) {
      const method = init?.method ?? 'GET';
      const body = init?.body;
      const key = `${method} ${url} ${body ?? ''}`;
      const hit = cache.get(key);
      if (hit) return hit;
      const pending = request(url, method, body);
      cache.set(key, pending);
      return pending;
    },
  };
}
