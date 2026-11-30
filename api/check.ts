// SPIKE: minimal serverless endpoint to validate the deployment path.
// It is replaced by the real handler in task 9.4 and must not be merged as is.
import type { Ecosystem, PackageRef, Verdict } from '@phantom/core';
import { check } from '@phantom/core';
import { normalize } from '@phantom/core/normalize';

interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  status(code: number): ApiResponse;
  json(body: unknown): void;
}

function isEcosystem(value: unknown): value is Ecosystem {
  return value === 'npm' || value === 'pypi';
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<
    string,
    unknown
  >;
  const { ecosystem, name } = body;
  if (!isEcosystem(ecosystem) || typeof name !== 'string' || name.trim() === '') {
    res.status(400).json({ error: 'Body must be JSON with ecosystem (npm|pypi) and name.' });
    return;
  }

  const ref: PackageRef = {
    ecosystem,
    name,
    normalizedName: normalize(ecosystem, name),
    source: 'web',
  };
  const verdict: Verdict = await check(ref, {
    now: new Date(),
    offline: false,
    timeoutMs: 4000,
  });
  res.status(200).json(verdict);
}
