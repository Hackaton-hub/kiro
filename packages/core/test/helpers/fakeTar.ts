import { gzipSync } from "node:zlib";

// Test-only tar builder. Everything stays in memory: no file is written, and
// nothing built here is ever extracted or executed.

const BLOCK = 512;

export interface FakeTarEntry {
  /** Entry name, written as-is so hostile names like "../x" or "/etc/passwd" are possible. */
  name: string;
  /** File content. Strings are encoded as UTF-8. Defaults to empty. */
  content?: string | Uint8Array;
  /** ustar typeflag. Defaults to "0" (regular file). */
  typeFlag?: string;
  /** ustar prefix field; the reader is expected to join it as prefix + "/" + name. */
  prefix?: string;
  /** Raw 12-byte size field text that replaces the real octal size (e.g. "-1", "zzz", huge values). */
  rawSize?: string;
  /** Header-only entry: the data blocks are omitted even though the size field claims data. */
  omitData?: boolean;
}

export interface BuildTarOptions {
  /** Cut the finished tar to this many bytes to simulate a truncated archive. */
  truncateTo?: number;
  /** Skip the two zero end-of-archive blocks. */
  omitEndBlocks?: boolean;
}

function toBytes(content: string | Uint8Array | undefined): Uint8Array {
  if (content === undefined) return new Uint8Array(0);
  return typeof content === "string" ? Buffer.from(content, "utf8") : content;
}

function writeField(header: Buffer, offset: number, length: number, text: string): void {
  // Truncate silently: a too-long name must not spill into the next field.
  header.write(text.slice(0, length), offset, length, "latin1");
}

function buildHeader(entry: FakeTarEntry, size: number): Buffer {
  const header = Buffer.alloc(BLOCK);
  writeField(header, 0, 100, entry.name);
  writeField(header, 100, 8, "0000644\0");
  writeField(header, 108, 8, "0000000\0");
  writeField(header, 116, 8, "0000000\0");
  const sizeField = entry.rawSize ?? `${size.toString(8).padStart(11, "0")}\0`;
  writeField(header, 124, 12, sizeField);
  writeField(header, 136, 12, "00000000000\0");
  // Checksum is computed with the checksum field filled with spaces.
  header.fill(0x20, 148, 156);
  writeField(header, 156, 1, entry.typeFlag ?? "0");
  writeField(header, 257, 6, "ustar\0");
  writeField(header, 263, 2, "00");
  if (entry.prefix !== undefined) writeField(header, 345, 155, entry.prefix);

  let sum = 0;
  for (const byte of header) sum += byte;
  writeField(header, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
  return header;
}

export function buildTar(entries: FakeTarEntry[], options: BuildTarOptions = {}): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const data = toBytes(entry.content);
    parts.push(buildHeader(entry, data.length));
    if (!entry.omitData && data.length > 0) {
      const padded = Buffer.alloc(Math.ceil(data.length / BLOCK) * BLOCK);
      padded.set(data);
      parts.push(padded);
    }
  }
  if (!options.omitEndBlocks) parts.push(Buffer.alloc(BLOCK * 2));
  const tar = Buffer.concat(parts);
  return options.truncateTo === undefined ? tar : tar.subarray(0, Math.max(0, options.truncateTo));
}

export function buildTarGz(entries: FakeTarEntry[], options: BuildTarOptions = {}): Buffer {
  return gzipSync(buildTar(entries, options));
}
