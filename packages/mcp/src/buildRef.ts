import { normalize, splitNameAndVersion } from '@phantom/core';
import type { Ecosystem, PackageRef, Source } from '@phantom/core';

export interface RefInput {
  ecosystem: unknown;
  name: unknown;
  version?: unknown;
  intent?: unknown;
}

export type BuildRefResult = { ok: true; ref: PackageRef } | { ok: false; error: string };

function isEcosystem(value: unknown): value is Ecosystem {
  return value === 'npm' || value === 'pypi';
}

function cleanOptional(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** Builds a PackageRef from untrusted tool input. Never throws. */
export function buildRef(input: RefInput, source: Source = 'mcp'): BuildRefResult {
  if (!isEcosystem(input.ecosystem)) {
    return { ok: false, error: 'Invalid ecosystem: use "npm" or "pypi".' };
  }
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    return { ok: false, error: 'Invalid package name: it must be a non-empty string.' };
  }
  const ecosystem = input.ecosystem;
  const token = input.name.trim();
  const explicitVersion = cleanOptional(input.version);
  const split = splitNameAndVersion(token, ecosystem);
  const name = split.name.trim();
  const normalizedName = normalize(ecosystem, name);
  if (name === '' || normalizedName === '') {
    return { ok: false, error: 'Invalid package name: it is empty once the version is removed.' };
  }
  // A scoped npm name needs a "/" ("@scope/pkg"); "@1.0.0" is a version typo, not a package.
  if (ecosystem === 'npm' && normalizedName.startsWith('@') && !normalizedName.includes('/')) {
    return { ok: false, error: 'Invalid package name: a scoped npm name looks like "@scope/name".' };
  }
  const version = explicitVersion ?? split.version;
  const intent = cleanOptional(input.intent);
  const ref: PackageRef = { ecosystem, name, normalizedName, source };
  if (version !== undefined) ref.version = version;
  if (intent !== undefined) ref.intent = intent;
  return { ok: true, ref };
}
