import { describe, expect, it, vi } from 'vitest';
import { createSession, HTTP_USER_AGENT } from '../../src/providers/http.js';
import type { CheckContext } from '../../src/types.js';

const ctx = (timeoutMs = 4000): CheckContext => ({
  now: new Date('2026-11-30T10:00:00.000Z'),
  offline: false,
  timeoutMs,
});

const okResponse = (body: unknown = { ok: true }): Response =>
  new Response(JSON.stringify(body), { status: 200 });

const fakeFetch = () =>
  vi.fn<typeof fetch>(async () => okResponse());

describe('http session', () => {
  it('sends the User-Agent on GET and POST requests', async () => {
    const f = fakeFetch();
    const s = createSession(ctx(), f);
    await s.getJson('https://example.test/a');
    await s.getJson('https://example.test/b', { method: 'POST', body: '{}' });
    expect(f).toHaveBeenCalledTimes(2);
    for (const call of f.mock.calls) {
      const headers = call[1]?.headers as Record<string, string>;
      expect(headers['User-Agent']).toBe(HTTP_USER_AGENT);
    }
  });

  it('aborts a request that exceeds timeoutMs', async () => {
    const hanging = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener('abort', () => reject(signal.reason));
        }),
    );
    const s = createSession(ctx(20), hanging);
    await expect(s.getJson('https://example.test/slow')).rejects.toBeDefined();
    expect(hanging).toHaveBeenCalledTimes(1);
  });

  it('makes one fetch call for the same URL requested twice', async () => {
    const f = fakeFetch();
    const s = createSession(ctx(), f);
    const [a, b] = await Promise.all([
      s.getJson('https://example.test/x'),
      s.getJson('https://example.test/x'),
    ]);
    await s.getJson('https://example.test/x');
    expect(f).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
  });

  it('shares no cache between two sessions', async () => {
    const f = fakeFetch();
    await createSession(ctx(), f).getJson('https://example.test/x');
    await createSession(ctx(), f).getJson('https://example.test/x');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('does not conflate POST requests with different bodies', async () => {
    const f = fakeFetch();
    const s = createSession(ctx(), f);
    await s.getJson('https://example.test/q', { method: 'POST', body: '{"a":1}' });
    await s.getJson('https://example.test/q', { method: 'POST', body: '{"a":2}' });
    await s.getJson('https://example.test/q', { method: 'POST', body: '{"a":1}' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('does not conflate GET and POST on the same URL', async () => {
    const f = fakeFetch();
    const s = createSession(ctx(), f);
    await s.getJson('https://example.test/q');
    await s.getJson('https://example.test/q', { method: 'POST', body: '{}' });
    expect(f).toHaveBeenCalledTimes(2);
  });
});
