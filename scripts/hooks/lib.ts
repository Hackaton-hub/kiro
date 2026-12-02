import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface HookResult {
  exitCode: number;
  stderr: string;
}

export interface HookEvent {
  path?: string;
  /** Text the tool is about to write (content, new_str or file_text). */
  content?: string;
  command?: string;
}

const PASS: HookResult = { exitCode: 0, stderr: '' };
export { PASS };

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Same stdin format as phantom-gate: { tool_input: { path | file_path, content, command } }. Never throws. */
export function parseEvent(stdinText: string): HookEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdinText);
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null) return {};
  const input = (parsed as { tool_input?: unknown }).tool_input;
  if (typeof input !== 'object' || input === null) return {};
  const rec = input as Record<string, unknown>;
  const event: HookEvent = {};
  const path = str(rec.path) ?? str(rec.file_path) ?? str(rec.filePath);
  if (path !== undefined) event.path = path;
  // The write tool uses content, newStr or file_text depending on the command.
  const content = [rec.content, rec.newStr, rec.new_str, rec.file_text].filter((v) => typeof v === 'string').join('\n');
  if (content !== '') event.content = content;
  const command = str(rec.command);
  if (command !== undefined) event.command = command;
  return event;
}

export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/');
}

export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Runs a hook from stdin. `onError` is the result used if the hook itself crashes:
 * guards that block fail closed, advisory hooks fail open.
 */
export async function runMain(
  hook: (stdinText: string) => HookResult | Promise<HookResult>,
  onError: HookResult,
): Promise<void> {
  try {
    const result = await hook(await readStdin());
    if (result.stderr !== '') process.stderr.write(`${result.stderr}\n`);
    process.exitCode = result.exitCode;
  } catch {
    if (onError.stderr !== '') process.stderr.write(`${onError.stderr}\n`);
    process.exitCode = onError.exitCode;
  }
}

/** True when the module is the process entry point, so imports in tests never read stdin. */
export function isEntry(metaUrl: string): boolean {
  return Boolean(process.argv[1]) && metaUrl === pathToFileURL(resolve(process.argv[1] as string)).href;
}
