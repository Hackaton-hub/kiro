import { afterEach, describe, expect, it, vi } from "vitest";
import { gzipSync } from "node:zlib";
import {
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_ENTRIES,
  MAX_DECOMPRESSED_BYTES,
  eyeProvider,
  scanFiles,
} from "../src/providers/eye.js";
import { gunzipInMemory, isSafeEntryPath, readArchiveFiles, readTarEntries } from "../src/providers/eye-archive.js";
import { HTTP_USER_AGENT } from "../src/providers/http.js";
import type { CheckContext, PackageRef } from "../src/types.js";
import { buildTar, buildTarGz } from "./helpers/fakeTar.js";

// Validates: Requirements 10.6
describe("isSafeEntryPath", () => {
  it("accepts a normal package entry", () => {
    expect(isSafeEntryPath("package/index.js")).toBe(true);
    expect(isSafeEntryPath("package/lib/a..b.js")).toBe(true);
  });

  it.each([
    ["parent traversal", "../x"],
    ["nested traversal", "a/../../x"],
    ["absolute path", "/etc/passwd"],
    ["empty name", ""],
    ["NUL byte", "package/a\0b"],
    ["backslash traversal", "a\\..\\x"],
    ["backslash root", "\\etc\\passwd"],
    ["drive letter", "C:\\x"],
  ])("rejects %s", (_label, name) => {
    expect(isSafeEntryPath(name)).toBe(false);
  });
});

const text = (data: Uint8Array): string => Buffer.from(data).toString("utf8");

// Validates: Requirements 10.5, 10.6, 10.7, 10.12, 10.13
describe("readTarEntries", () => {
  it("reads normal entries with their content", () => {
    const entries = readTarEntries(
      buildTar([
        { name: "package/index.js", content: "module.exports = 1;" },
        { name: "package/package.json", content: "{}" },
      ]),
    );
    expect(entries.map((e) => e.path)).toEqual(["package/index.js", "package/package.json"]);
    expect(text(entries[0]!.data)).toBe("module.exports = 1;");
  });

  it("joins the ustar prefix and name", () => {
    const entries = readTarEntries(buildTar([{ name: "a.js", prefix: "package/lib", content: "x" }]));
    expect(entries.map((e) => e.path)).toEqual(["package/lib/a.js"]);
  });

  it("skips entries with `..` or leading `/` paths and keeps the others", () => {
    const entries = readTarEntries(
      buildTar([
        { name: "../evil.js", content: "x" },
        { name: "/etc/passwd", content: "x" },
        { name: "package/ok.js", content: "ok" },
      ]),
    );
    expect(entries.map((e) => e.path)).toEqual(["package/ok.js"]);
  });

  it("skips non-regular entries such as directories", () => {
    const entries = readTarEntries(
      buildTar([{ name: "package/", typeFlag: "5" }, { name: "package/a.js", content: "a" }]),
    );
    expect(entries.map((e) => e.path)).toEqual(["package/a.js"]);
  });

  it("returns [] when the entry count exceeds MAX_ARCHIVE_ENTRIES", () => {
    const many = Array.from({ length: MAX_ARCHIVE_ENTRIES + 1 }, (_, i) => ({ name: `package/f${i}` }));
    expect(readTarEntries(buildTar(many))).toEqual([]);
  });

  it("accepts exactly MAX_ARCHIVE_ENTRIES entries", () => {
    const many = Array.from({ length: MAX_ARCHIVE_ENTRIES }, (_, i) => ({ name: `package/f${i}` }));
    expect(readTarEntries(buildTar(many))).toHaveLength(MAX_ARCHIVE_ENTRIES);
  });

  it("returns [] when declared sizes exceed MAX_DECOMPRESSED_BYTES", () => {
    // Header-only entry claiming a huge size: no large allocation needed.
    const rawSize = `${(MAX_DECOMPRESSED_BYTES + 1).toString(8).padStart(11, "0")}\0`;
    const tar = buildTar([{ name: "package/big.bin", rawSize, omitData: true }]);
    expect(readTarEntries(tar)).toEqual([]);
  });

  it("keeps earlier entries when the tar is truncated", () => {
    const full = buildTar([
      { name: "package/a.js", content: "a" },
      { name: "package/b.js", content: "b".repeat(2000) },
    ]);
    // First entry = 1 header + 1 data block; cut in the middle of the second one's data.
    const entries = readTarEntries(full.subarray(0, 1024 + 512 + 700));
    expect(entries.map((e) => e.path)).toEqual(["package/a.js"]);
  });

  it("stops without throwing on an unreadable size field", () => {
    const tar = buildTar([
      { name: "package/a.js", content: "a" },
      { name: "package/bad.js", rawSize: "-1" },
      { name: "package/c.js", content: "c" },
    ]);
    expect(readTarEntries(tar).map((e) => e.path)).toEqual(["package/a.js"]);
  });

  it("returns [] for empty input", () => {
    expect(readTarEntries(new Uint8Array(0))).toEqual([]);
  });
});

describe("gunzipInMemory", () => {
  it("round-trips a gzipped tar", () => {
    const out = gunzipInMemory(buildTarGz([{ name: "package/a.js", content: "a" }]));
    expect(out).toBeDefined();
    expect(readTarEntries(out!).map((e) => e.path)).toEqual(["package/a.js"]);
  });

  it("returns undefined for bad gzip without throwing", () => {
    expect(gunzipInMemory(Buffer.from("definitely not gzip"))).toBeUndefined();
    expect(gunzipInMemory(new Uint8Array(0))).toBeUndefined();
  });

  it("returns undefined for truncated gzip without throwing", () => {
    const gz = buildTarGz([{ name: "package/a.js", content: "a".repeat(5000) }]);
    expect(gunzipInMemory(gz.subarray(0, 10))).toBeUndefined();
  });

  it("returns undefined when the output exceeds MAX_DECOMPRESSED_BYTES", () => {
    // Zeros compress ~1000:1, so the compressed input stays around 100 KB.
    const bomb = gzipSync(Buffer.alloc(MAX_DECOMPRESSED_BYTES + 1));
    expect(gunzipInMemory(bomb)).toBeUndefined();
  });
});

// ---- Download and wiring (task 15.4): injected fake fetch, in-memory archives only ----

const NOW = new Date("2026-11-27T10:00:00.000Z");
const onlineCtx: CheckContext = { now: NOW, offline: false, timeoutMs: 4000 };
const npmRef: PackageRef = {
  ecosystem: "npm",
  name: "demo-pkg",
  normalizedName: "demo-pkg",
  source: "cli",
};
const TARBALL_URL = "https://registry.npmjs.org/demo-pkg/-/demo-pkg-1.0.0.tgz";

const POSSESSED_FILES = [
  { name: "package.json", content: JSON.stringify({ name: "demo-pkg", scripts: { postinstall: "node scripts/postinstall.js" } }, null, 2) },
  { name: "scripts/postinstall.js", content: "fetch('http://phantom-demo.invalid/');\n" },
];

function withRoot(root: string): { name: string; content?: string }[] {
  return POSSESSED_FILES.map((f) => ({ ...f, name: `${root}/${f.name}` }));
}

interface FakeFetch {
  impl: typeof fetch;
  calls: { url: string; init?: RequestInit }[];
}

/** Serves metadata first, then the tarball body. */
function fakeFetch(tarball: Uint8Array, tarballHeaders: Record<string, string> = {}): FakeFetch {
  const calls: FakeFetch["calls"] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === TARBALL_URL) return new Response(Buffer.from(tarball), { status: 200, headers: tarballHeaders });
    return new Response(JSON.stringify({ dist: { tarball: TARBALL_URL } }), { status: 200 });
  }) as typeof fetch;
  return { impl, calls };
}

const ids = (signals: { id: string }[]): string[] => signals.map((s) => s.id);

// Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.14
describe("readArchiveFiles wiring", () => {
  it("sends an identifiable User-Agent on every request", async () => {
    const fake = fakeFetch(buildTarGz(withRoot("package")));
    await readArchiveFiles(npmRef, onlineCtx, fake.impl);
    expect(fake.calls.length).toBeGreaterThanOrEqual(2);
    for (const call of fake.calls) {
      const headers = call.init?.headers as Record<string, string>;
      expect(headers["User-Agent"]).toBe(HTTP_USER_AGENT);
      expect(HTTP_USER_AGENT.length).toBeGreaterThan(0);
    }
  });

  it("returns [] when the body exceeds MAX_ARCHIVE_BYTES (streamed, no content-length)", async () => {
    const big = new Uint8Array(MAX_ARCHIVE_BYTES + 1);
    const fake = fakeFetch(big);
    expect(await readArchiveFiles(npmRef, onlineCtx, fake.impl)).toEqual([]);
  });

  it("returns [] when content-length declares an oversized body", async () => {
    const fake = fakeFetch(buildTarGz(withRoot("package")), { "content-length": String(MAX_ARCHIVE_BYTES + 1) });
    expect(await readArchiveFiles(npmRef, onlineCtx, fake.impl)).toEqual([]);
  });

  it("aborts a slow response at ctx.timeoutMs and returns []", async () => {
    const slow = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as typeof fetch;
    const started = Date.now();
    const files = await readArchiveFiles(npmRef, { ...onlineCtx, timeoutMs: 50 }, slow);
    expect(files).toEqual([]);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("returns [] for pypi online without any fetch call", async () => {
    const fake = fakeFetch(buildTarGz(withRoot("package")));
    const pypi: PackageRef = { ...npmRef, ecosystem: "pypi" };
    expect(await readArchiveFiles(pypi, onlineCtx, fake.impl)).toEqual([]);
    expect(fake.calls).toEqual([]);
  });

  it("refuses a tarball URL on another host", async () => {
    const impl = (async (input: RequestInfo | URL) =>
      String(input).includes("/demo-pkg/")
        ? new Response(JSON.stringify({ dist: { tarball: "https://evil.example/x.tgz" } }), { status: 200 })
        : new Response("unreachable")) as typeof fetch;
    expect(await readArchiveFiles(npmRef, onlineCtx, impl)).toEqual([]);
  });

  // Review: a redirect from the registry to another host must not be followed.
  it("does not follow a redirect to another host", async () => {
    const calls: string[] = [];
    const impl = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } });
    }) as typeof fetch;
    expect(await readArchiveFiles(npmRef, onlineCtx, impl)).toEqual([]);
    expect(calls.every((url) => url.startsWith("https://registry.npmjs.org/"))).toBe(true);
  });

  it("flags install script and network access in a possessed-style archive", async () => {
    const fake = fakeFetch(buildTarGz(withRoot("package")));
    const files = await readArchiveFiles(npmRef, onlineCtx, fake.impl);
    expect(files.map((f) => f.path).sort()).toEqual(["package.json", "scripts/postinstall.js"]);
    const signals = scanFiles(files, NOW);
    expect(ids(signals)).toEqual(expect.arrayContaining(["eye.install_script", "eye.network"]));
  });

  // Review: a path that is safe as a whole can become absolute once the shared root
  // folder is stripped. Found by Property 13 with the prefix " " and the name "/etc/passwd".
  it.each([
    ["a double slash after the root", [{ name: "package//etc/passwd", content: "x" }]],
    ["a space prefix before an absolute name", [{ name: "/etc/passwd", prefix: " ", content: "x" }]],
    ["a root followed by `..`", [{ name: "package/../../x.js", content: "x" }]],
  ])("never yields an unsafe path after stripping the root: %s", async (_label, entries) => {
    const fake = fakeFetch(buildTarGz(entries));
    const files = await readArchiveFiles(npmRef, onlineCtx, fake.impl);
    for (const file of files) expect(isSafeEntryPath(file.path)).toBe(true);
    expect(files.map((f) => f.path)).not.toContain("/etc/passwd");
  });

  // The root folder name must not matter: some archives use "node/" instead of "package/".
  it("still emits eye.install_script when the root folder is `node/`", async () => {
    const fake = fakeFetch(buildTarGz(withRoot("node")));
    const files = await readArchiveFiles(npmRef, onlineCtx, fake.impl);
    expect(files.map((f) => f.path)).toContain("package.json");
    expect(ids(scanFiles(files, NOW))).toContain("eye.install_script");
  });
});

describe("eyeProvider.collect online", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("emits eye.install_script for a `node/`-rooted archive through collect", async () => {
    const fake = fakeFetch(buildTarGz(withRoot("node")));
    vi.stubGlobal("fetch", fake.impl);
    const signals = await eyeProvider.collect(npmRef, onlineCtx);
    expect(ids(signals)).toEqual(expect.arrayContaining(["eye.install_script", "eye.network"]));
  });

  it("returns [] for pypi online and never throws when fetch fails", async () => {
    const failing = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    vi.stubGlobal("fetch", failing);
    expect(await eyeProvider.collect({ ...npmRef, ecosystem: "pypi" }, onlineCtx)).toEqual([]);
    expect(await eyeProvider.collect(npmRef, onlineCtx)).toEqual([]);
  });
});
