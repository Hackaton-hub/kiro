import { PASS, isEntry, normalizePath, parseEvent, runMain, type HookResult } from './lib.js';

interface SecretPattern {
  label: string;
  regex: RegExp;
}

// Shapes only: the minimum lengths keep prose like "sk-" or "gsk_" in docs from matching.
export const SECRET_PATTERNS: readonly SecretPattern[] = [
  { label: 'Groq API key', regex: /gsk_[A-Za-z0-9]{20,}/ },
  { label: 'OpenAI API key', regex: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/ },
  { label: 'GitHub token', regex: /ghp_[A-Za-z0-9]{30,}/ },
  { label: 'GitHub token', regex: /github_pat_[A-Za-z0-9_]{22,}/ },
  { label: 'AWS access key', regex: /AKIA[0-9A-Z]{16}/ },
  { label: 'PEM private key', regex: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/ },
];

/** Label of the first secret shape found in the text, or undefined. */
export function findSecret(text: string): string | undefined {
  return SECRET_PATTERNS.find((p) => p.regex.test(text))?.label;
}

/** `.env` is git-ignored, so it may hold secrets. `.env.example` is committed and goes through the scan. */
function isGitIgnoredEnv(path: string): boolean {
  return normalizePath(path).split('/').pop() === '.env';
}

export function runSecretsGuard(stdinText: string): HookResult {
  const event = parseEvent(stdinText);
  if (event.content === undefined) return PASS;
  if (event.path !== undefined && isGitIgnoredEnv(event.path)) return PASS;
  const label = findSecret(event.content);
  if (label === undefined) return PASS;
  // The message never echoes the secret itself.
  return {
    exitCode: 2,
    stderr: `SECRETS GUARD · write blocked: the content looks like a ${label}. Put it in .env (git-ignored) and read it from the environment.`,
  };
}

if (isEntry(import.meta.url)) {
  // Fail closed: if the guard itself crashes, the write is stopped.
  void runMain(runSecretsGuard, { exitCode: 2, stderr: 'SECRETS GUARD · could not check this write, so it was stopped. Retry.' });
}
