import { gunzipSync } from "node:zlib";
import type { CheckContext, PackageRef } from "../types.js";
import { HTTP_USER_AGENT } from "./http.js";
import {
  BINARY_EXTENSION,
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_ENTRIES,
  MAX_DECOMPRESSED_BYTES,
  MAX_FILES,
  MAX_FILE_BYTES,
  TEXT_EXTENSION,
  magicFromBytes,
} from "./eye.js";
import type { FileEntry } from "./eye.js";

/**
 * Decompresses gzip bytes in memory, capped at MAX_DECOMPRESSED_BYTES.
 * Why: a gzip bomb must not exhaust memory; the cap makes zlib abort early.
 * Returns undefined on overflow or invalid gzip. Never throws, writes nothing.
 */
export function gunzipInMemory(bytes: Uint8Array): Uint8Array | undefined {
  try {
    return gunzipSync(bytes, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  } catch {
    return undefined;
  }
}

/**
 * Decides whether an archive entry name may be extracted.
 * Why: a crafted tarball can use `..` segments or absolute paths to write
 * outside the temporary directory (zip-slip), so such names are rejected
 * before any extraction happens. Pure: no I/O.
 */
export function isSafeEntryPath(name: string): boolean {
  if (name.length === 0) return false;
  if (name.includes("\0")) return false;
  // Absolute POSIX path, or backslash root / UNC form.
  if (name.startsWith("/") || name.startsWith("\\")) return false;
  // Windows drive letter such as `C:`.
  if (/^[A-Za-z]:/.test(name)) return false;
  // Treat both separators alike: tar entries from Windows may use `\`.
  if (name.split(/[/\\]/).includes("..")) return false;
  return true;
}

const BLOCK = 512;
const decoder = new TextDecoder("utf-8");

export interface TarEntry {
  path: string;
  data: Uint8Array;
}

function isZeroBlock(bytes: Uint8Array, offset: number): boolean {
  for (let i = offset; i < offset + BLOCK; i++) if (bytes[i] !== 0) return false;
  return true;
}

/** Reads a NUL-terminated string field from a header. */
function readField(bytes: Uint8Array, start: number, length: number): string {
  let end = start;
  while (end < start + length && bytes[end] !== 0) end++;
  return decoder.decode(bytes.subarray(start, end));
}

/** Parses an octal size field; returns undefined when unreadable or negative. */
function parseOctalSize(bytes: Uint8Array, start: number, length: number): number | undefined {
  const text = readField(bytes, start, length).trim();
  if (!/^[0-7]+$/.test(text)) return undefined;
  const size = parseInt(text, 8);
  return Number.isSafeInteger(size) ? size : undefined;
}

/**
 * Reads regular files from an uncompressed tar buffer, in memory only.
 * Why: the Eye must inspect a package archive without extracting it to disk
 * or running anything. Malformed or truncated data stops the read and keeps
 * earlier entries; a cap breach returns [] since the archive is hostile.
 * Never throws.
 */
export function readTarEntries(tarBytes: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  try {
    let offset = 0;
    let headers = 0;
    let totalBytes = 0;
    while (offset + BLOCK <= tarBytes.length) {
      // Zero block marks the end of the archive (normally two in a row).
      if (isZeroBlock(tarBytes, offset)) break;

      headers++;
      if (headers > MAX_ARCHIVE_ENTRIES) return [];

      const size = parseOctalSize(tarBytes, offset + 124, 12);
      if (size === undefined) break;
      totalBytes += size;
      if (totalBytes > MAX_DECOMPRESSED_BYTES) return [];

      const dataStart = offset + BLOCK;
      if (dataStart + size > tarBytes.length) break; // truncated entry

      const typeflag = tarBytes[offset + 156];
      // '0' (0x30) or NUL are regular files.
      if (typeflag === 0x30 || typeflag === 0) {
        const name = readField(tarBytes, offset, 100);
        const prefix = readField(tarBytes, offset + 345, 155);
        const path = prefix.length > 0 ? `${prefix}/${name}` : name;
        if (isSafeEntryPath(path)) {
          entries.push({ path, data: tarBytes.slice(dataStart, dataStart + size) });
        }
      }

      // Always advance by at least one header block so the loop terminates.
      offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;
    }
    return entries;
  } catch {
    return entries;
  }
}

const REGISTRY_HOST = "registry.npmjs.org";
const MAX_REDIRECT_HOPS = 3;
const MAX_METADATA_BYTES = 5_000_000;

type FetchImpl = typeof fetch;

/** True only for https URLs on the npm registry host. */
function isAllowedUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.hostname === REGISTRY_HOST && url.port === "";
  } catch {
    return false;
  }
}

/** GET with manual redirects; every hop must stay on the allowed host. */
async function getChecked(
  url: string,
  fetchImpl: FetchImpl,
  signal: AbortSignal,
  accept: string,
): Promise<Response | undefined> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    if (!isAllowedUrl(current)) return undefined;
    const res = await fetchImpl(current, {
      method: "GET",
      redirect: "manual",
      signal,
      headers: { "User-Agent": HTTP_USER_AGENT, Accept: accept },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return undefined;
      try {
        current = new URL(location, current).toString();
      } catch {
        return undefined;
      }
      continue;
    }
    return res.ok ? res : undefined;
  }
  return undefined;
}

/** Reads a body while counting bytes; aborts past maxBytes. */
async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array | undefined> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    return undefined;
  }
  if (!res.body) return undefined;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

/**
 * Downloads the npm tarball of a package, in memory only.
 * Why: the Eye needs the archive bytes to inspect them statically. The
 * tarball URL comes from registry metadata and must stay on the registry
 * host over https, so a hostile redirect cannot steer the download.
 * Returns undefined on timeout, oversize, bad host or any error. Never throws.
 */
export async function downloadArchive(
  ref: PackageRef,
  ctx: CheckContext,
  fetchImpl: FetchImpl = globalThis.fetch,
): Promise<Uint8Array | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ctx.timeoutMs);
  try {
    if (ref.ecosystem !== "npm") return undefined;
    const exact = ref.version !== undefined && /^\d+\.\d+\.\d+([-+][0-9A-Za-z.+-]+)?$/.test(ref.version);
    const segment = exact ? (ref.version as string) : "latest";
    const metaUrl = `https://${REGISTRY_HOST}/${encodeURIComponent(ref.name)}/${encodeURIComponent(segment)}`;

    const metaRes = await getChecked(metaUrl, fetchImpl, controller.signal, "application/json");
    if (!metaRes) return undefined;
    const metaBytes = await readCapped(metaRes, MAX_METADATA_BYTES);
    if (!metaBytes) return undefined;
    const meta: unknown = JSON.parse(new TextDecoder().decode(metaBytes));
    const tarball = (meta as { dist?: { tarball?: unknown } })?.dist?.tarball;
    if (typeof tarball !== "string" || !isAllowedUrl(tarball)) return undefined;

    const tarRes = await getChecked(tarball, fetchImpl, controller.signal, "application/octet-stream");
    if (!tarRes) return undefined;
    return await readCapped(tarRes, MAX_ARCHIVE_BYTES);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** npm tarballs wrap every file in a `package/` folder; scanFiles expects paths without it. */
// npm tarballs usually wrap everything in "package/", but some use another top folder
// (for example "node/" in @types/node). If every entry shares one top folder, strip it,
// so package.json is found at the root whatever the folder is called.
function commonRoot(paths: string[]): string {
  let root: string | undefined;
  for (const path of paths) {
    const slash = path.indexOf("/");
    if (slash <= 0) return "";
    const top = path.slice(0, slash + 1);
    if (root === undefined) root = top;
    else if (root !== top) return "";
  }
  return root ?? "";
}

function stripRoot(path: string, root: string): string {
  return root !== "" && path.startsWith(root) ? path.slice(root.length) : path;
}

/** Converts one tar entry. Binaries are only sniffed on 4 bytes, never parsed. */
function toFileEntry(entry: TarEntry, root: string): FileEntry | undefined {
  const path = stripRoot(entry.path, root);
  // Check again after stripping: `package//etc/passwd` is safe as a whole, but
  // becomes the absolute path `/etc/passwd` once the root folder is removed.
  if (!isSafeEntryPath(path)) return undefined;
  if (TEXT_EXTENSION.test(path)) {
    if (entry.data.length > MAX_FILE_BYTES) return undefined;
    try {
      return { path, text: new TextDecoder("utf-8", { fatal: true }).decode(entry.data) };
    } catch {
      return undefined;
    }
  }
  const magic = magicFromBytes(entry.data.subarray(0, 4));
  if (magic !== undefined) return { path, text: "", magicNumber: magic };
  // Binary extensions are flagged by path alone.
  if (BINARY_EXTENSION.test(path)) return { path, text: "" };
  if (entry.data.length > MAX_FILE_BYTES) return undefined;
  try {
    return { path, text: new TextDecoder("utf-8", { fatal: true }).decode(entry.data) };
  } catch {
    return undefined;
  }
}

/**
 * Downloads an npm tarball and turns it into FileEntry[] for scanFiles, in memory only.
 * Why: the Eye inspects real package content statically; nothing is written to
 * disk, installed, imported or executed. PyPI is out of scope and returns [].
 * Never throws; any failure returns [].
 */
export async function readArchiveFiles(
  ref: PackageRef,
  ctx: CheckContext,
  fetchImpl: FetchImpl = globalThis.fetch,
): Promise<FileEntry[]> {
  try {
    if (ref.ecosystem === "pypi") return [];
    const archive = await downloadArchive(ref, ctx, fetchImpl);
    if (!archive) return [];
    const tar = gunzipInMemory(archive);
    if (!tar) return [];
    const entries = readTarEntries(tar);
    const root = commonRoot(entries.map((e) => e.path));
    const files: FileEntry[] = [];
    for (const entry of entries) {
      if (files.length >= MAX_FILES) break;
      const file = toFileEntry(entry, root);
      if (file) files.push(file);
    }
    return files;
  } catch {
    return [];
  }
}
