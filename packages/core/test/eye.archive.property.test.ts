import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { gzipSync } from "node:zlib";
import { isSafeEntryPath, readArchiveFiles } from "../src/providers/eye-archive.js";
import { eyeProvider } from "../src/providers/eye.js";
import type { CheckContext, PackageRef } from "../src/types.js";
import { buildTar, buildTarGz } from "./helpers/fakeTar.js";
import type { FakeTarEntry } from "./helpers/fakeTar.js";

// Every call to a disk-writing function of node:fs or node:fs/promises is recorded here.
const { fsWrites, recordWrites } = vi.hoisted(() => {
  const writes: string[] = [];
  const writeFn =
    /write|append|mkdir|mkdtemp|rm|rmdir|unlink|rename|copy|cp|truncate|symlink|link|chmod|chown|utimes|createWriteStream/i;
  const record = async (name: string): Promise<Record<string, unknown>> => {
    const actual = (await vi.importActual(name)) as Record<string, unknown>;
    const wrapped: Record<string, unknown> = { ...actual };
    for (const [key, value] of Object.entries(actual)) {
      if (typeof value === "function" && writeFn.test(key)) {
        wrapped[key] = (...args: unknown[]) => {
          writes.push(`${name}.${key}`);
          return (value as (...a: unknown[]) => unknown)(...args);
        };
      }
    }
    return wrapped;
  };
  return { fsWrites: writes, recordWrites: record };
});

vi.mock("node:fs", async () => {
  const wrapped = await recordWrites("node:fs");
  return { ...wrapped, default: wrapped };
});
vi.mock("node:fs/promises", async () => {
  const wrapped = await recordWrites("node:fs/promises");
  return { ...wrapped, default: wrapped };
});

// Segments that never contain a separator or NUL, so they cannot make a path unsafe on their own.
const segment = fc
  .string({ maxLength: 8 })
  .filter((s) => !/[/\\\0]/.test(s) && s !== "..");
const segments = fc.array(segment, { maxLength: 4 });

describe("isSafeEntryPath properties", () => {
  // Feature: s7-eye, Property 12: isSafeEntryPath rejects every path with a .. segment, a leading /, a NUL byte or an empty name
  // **Validates: Requirements 10.6**
  it("rejects a path with a .. segment among arbitrary segments", () => {
    fc.assert(
      fc.property(segments, segments, fc.constantFrom("/", "\\"), (before, after, sep) => {
        const name = [...before, "..", ...after].join(sep);
        return isSafeEntryPath(name) === false;
      }),
      { numRuns: 200 },
    );
  });

  it("rejects a path with a leading slash", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), (rest) => isSafeEntryPath(`/${rest}`) === false),
      { numRuns: 200 },
    );
  });

  it("rejects a path containing a NUL byte", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 15 }), fc.string({ maxLength: 15 }), (a, b) => {
        return isSafeEntryPath(`${a}\0${b}`) === false;
      }),
      { numRuns: 200 },
    );
  });

  // Review: without this, a function that rejects everything would pass the property.
  it("accepts every relative path made of ordinary segments", () => {
    const safeSegment = fc
      .stringMatching(/^[A-Za-z0-9_.-]{1,12}$/)
      .filter((s) => s !== ".." && !/^[A-Za-z]:/.test(s));
    fc.assert(
      fc.property(fc.array(safeSegment, { minLength: 1, maxLength: 5 }), (parts) =>
        isSafeEntryPath(["package", ...parts].join("/")),
      ),
      { numRuns: 200 },
    );
  });

  it("rejects the empty name", () => {
    fc.assert(fc.property(fc.constant(""), (name) => isSafeEntryPath(name) === false), {
      numRuns: 100,
    });
  });
});

const TARBALL_URL = "https://registry.npmjs.org/demo-pkg/-/demo-pkg-1.0.0.tgz";
const ref: PackageRef = {
  ecosystem: "npm",
  name: "demo-pkg",
  normalizedName: "demo-pkg",
  version: "1.0.0",
  source: "cli",
};
const ctx: CheckContext = { now: new Date("2026-11-26T00:00:00Z"), offline: false, timeoutMs: 2000 };

/** Fake fetch: metadata first, then the given archive bytes. Never touches the network. */
function fakeFetch(archive: Uint8Array): typeof fetch {
  return (async (input: unknown) => {
    const url = String(input);
    if (url === TARBALL_URL) return new Response(Buffer.from(archive), { status: 200 });
    return new Response(JSON.stringify({ dist: { tarball: TARBALL_URL } }), { status: 200 });
  }) as typeof fetch;
}

const hostileName = fc.oneof(
  fc.constantFrom("../evil.js", "package/../../etc/passwd", "/etc/passwd", "\\\\host\\share", "C:\\x.js", "a\\..\\b", "pkg/\0x"),
  fc.string({ maxLength: 40 }),
);
const safeName = fc.stringMatching(/^package\/[a-z]{1,8}\.js$/);
const entryArb: fc.Arbitrary<FakeTarEntry> = fc.record(
  {
    name: fc.oneof(hostileName, safeName),
    content: fc.string({ maxLength: 60 }),
    typeFlag: fc.constantFrom("0", "5", "2", "x", "g", "\0"),
    prefix: fc.oneof(fc.constant("../up"), fc.constant("/abs"), fc.string({ maxLength: 20 })),
    rawSize: fc.constantFrom("-1\0", "zzz", "77777777777\0", "99999999999\0", "", "00000000000\0"),
    omitData: fc.boolean(),
  },
  { requiredKeys: ["name"] },
);

const archiveArb: fc.Arbitrary<Uint8Array> = fc.oneof(
  fc.uint8Array({ maxLength: 2000 }),
  fc.tuple(fc.uint8Array({ maxLength: 2000 })).map(([b]) => gzipSync(b)),
  fc
    .tuple(fc.array(entryArb, { maxLength: 6 }), fc.nat({ max: 3000 }))
    .map(([entries, cut]) => buildTarGz(entries).subarray(0, cut)),
  fc
    .tuple(fc.array(entryArb, { maxLength: 6 }), fc.boolean(), fc.nat({ max: 3000 }))
    .map(([entries, omitEndBlocks, cut]) => gzipSync(buildTar(entries, { omitEndBlocks, truncateTo: cut }))),
  fc.array(entryArb, { maxLength: 6 }).map((entries) => buildTarGz(entries)),
);

// Review: control case. Without it, a spy that is not wired in would see no write
// and the "zero writes" assertion of Property 13 would pass without proving anything.
describe("write spy control", () => {
  it("records a real write through node:fs", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    fsWrites.length = 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "phantom-spy-"));
    fs.rmSync(dir, { recursive: true, force: true });
    expect(fsWrites).toContain("node:fs.mkdtempSync");
    fsWrites.length = 0;
  });
});

describe("hostile archive properties", () => {
  beforeEach(() => {
    fsWrites.length = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Feature: s7-eye, Property 13: Malformed or hostile archives are harmless (team invariant I7)
  // **Validates: Requirements 10.5, 10.6, 10.7, 10.8**
  it("never throws, never writes to disk and never yields an unsafe path", async () => {
    await fc.assert(
      fc.asyncProperty(archiveArb, async (archive) => {
        const files = await readArchiveFiles(ref, ctx, fakeFetch(archive));
        expect(Array.isArray(files)).toBe(true);
        for (const file of files) expect(isSafeEntryPath(file.path)).toBe(true);

        vi.stubGlobal("fetch", fakeFetch(archive));
        const signals = await eyeProvider.collect(ref, ctx);
        expect(Array.isArray(signals)).toBe(true);
        for (const signal of signals) expect(signal.organ).toBe("eye");

        expect(fsWrites).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });
});
