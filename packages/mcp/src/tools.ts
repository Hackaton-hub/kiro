import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { CheckContext, PackageRef, Verdict } from '@phantom/core';
import { buildRef } from './buildRef.js';
import { formatAutopsy } from './formatAutopsy.js';
import {
  MANIFEST_KINDS,
  ecosystemOf,
  inferKind,
  parseManifest,
  type ManifestKind,
} from './parseManifest.js';

export const MAX_MANIFEST_BYTES = 1024 * 1024;
export const MAX_DEPENDENCIES = 100;
const CONCURRENCY = 4;

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

export interface ToolDeps {
  check: (ref: PackageRef, ctx: CheckContext) => Promise<Verdict>;
  getContext: () => CheckContext;
  readFile?: (path: string) => Promise<string>;
}

export const ecosystemSchema = z.enum(['npm', 'pypi']);
export const manifestKindSchema = z.enum(['package.json', 'requirements.txt', 'pyproject.toml']);

const checkPackageSchema = z.object({
  ecosystem: ecosystemSchema,
  name: z.string(),
  version: z.string().optional(),
  intent: z.string().optional(),
});
const manifestSchema = z.object({
  path: z.string().optional(),
  content: z.string().optional(),
  kind: manifestKindSchema.optional(),
});
const explainSchema = z.object({ ecosystem: ecosystemSchema, name: z.string() });

function text(value: string): ToolResult {
  return { content: [{ type: 'text', text: value }] };
}

function toolError(message: string): ToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

function checkFailed(name: string): ToolResult {
  return toolError(
    `Could not check ${name}: the check failed. Do not install it until it is verified.`,
  );
}

async function defaultReadFile(path: string): Promise<string> {
  const full = resolve(path);
  const info = await stat(full);
  if (!info.isFile()) throw new Error('not a file');
  if (info.size > MAX_MANIFEST_BYTES) throw new Error('too large');
  return readFile(full, 'utf8');
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function createHandlers(deps: ToolDeps) {
  const read = deps.readFile ?? defaultReadFile;

  async function checkPackage(args: unknown): Promise<ToolResult> {
    try {
      const parsed = checkPackageSchema.safeParse(args);
      if (!parsed.success) return toolError('Invalid input: ecosystem must be "npm" or "pypi" and name must be a string.');
      const built = buildRef(parsed.data, 'mcp');
      if (!built.ok) return toolError(built.error);
      try {
        const verdict = await deps.check(built.ref, deps.getContext());
        return text(JSON.stringify(verdict, null, 2));
      } catch {
        return checkFailed(built.ref.name);
      }
    } catch {
      return toolError('Unexpected error while handling check_package.');
    }
  }

  async function checkManifest(args: unknown): Promise<ToolResult> {
    try {
      const parsed = manifestSchema.safeParse(args);
      if (!parsed.success) return toolError('Invalid input: give { path } or { content, kind }.');
      const { path, content: inline, kind: givenKind } = parsed.data;
      if ((path === undefined) === (inline === undefined)) {
        return toolError('Invalid input: give either { path } or { content, kind }, not both and not neither.');
      }
      let kind: ManifestKind | undefined = givenKind;
      let content = inline;
      if (path !== undefined) {
        kind ??= inferKind(path);
        if (kind === undefined) {
          return toolError(`Cannot tell the manifest kind from the file name. Pass kind: ${MANIFEST_KINDS.join(', ')}.`);
        }
        try {
          content = await read(path);
        } catch {
          return toolError(`Cannot read ${path}: the file is missing, not a file, unreadable or larger than 1 MiB.`);
        }
      } else if (kind === undefined) {
        return toolError(`Missing kind: pass kind as one of ${MANIFEST_KINDS.join(', ')}.`);
      }
      if (content === undefined || Buffer.byteLength(content, 'utf8') > MAX_MANIFEST_BYTES) {
        return toolError('The manifest is larger than 1 MiB.');
      }
      const manifest = parseManifest(content, kind);
      if (!manifest.ok) return toolError(manifest.error);
      if (manifest.entries.length > MAX_DEPENDENCIES) {
        return toolError(`Too many dependencies (${manifest.entries.length}): the limit is ${MAX_DEPENDENCIES} per call.`);
      }
      const refs: PackageRef[] = [];
      for (const entry of manifest.entries) {
        const built = buildRef({ ecosystem: ecosystemOf(kind), name: entry.name, version: entry.version }, 'manifest');
        if (!built.ok) return toolError(`Invalid dependency "${entry.name.slice(0, 80)}": ${built.error}`);
        refs.push(built.ref);
      }
      const ctx = deps.getContext();
      let verdicts: Verdict[];
      try {
        verdicts = await mapLimited(refs, CONCURRENCY, (ref) => deps.check(ref, ctx));
      } catch {
        return toolError('Could not check the manifest: a check failed. Do not install these dependencies until they are verified.');
      }
      const result: ToolResult = text(JSON.stringify(verdicts, null, 2));
      if (manifest.skipped.length > 0) {
        const list = manifest.skipped.map((s) => `- ${s.name.replace(/[\r\n]+/g, ' ')}: ${s.reason}`).join('\n');
        result.content.push({ type: 'text', text: `Skipped, not checked:\n${list}` });
      }
      return result;
    } catch {
      return toolError('Unexpected error while handling check_manifest.');
    }
  }

  async function explainVerdict(args: unknown): Promise<ToolResult> {
    try {
      const parsed = explainSchema.safeParse(args);
      if (!parsed.success) return toolError('Invalid input: ecosystem must be "npm" or "pypi" and name must be a string.');
      const built = buildRef(parsed.data, 'mcp');
      if (!built.ok) return toolError(built.error);
      try {
        const verdict = await deps.check(built.ref, deps.getContext());
        return text(formatAutopsy(verdict));
      } catch {
        return checkFailed(built.ref.name);
      }
    } catch {
      return toolError('Unexpected error while handling explain_verdict.');
    }
  }

  return { checkPackage, checkManifest, explainVerdict };
}

export type Handlers = ReturnType<typeof createHandlers>;
