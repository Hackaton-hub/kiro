import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildTar, buildTarGz } from "./fakeTar.js";

describe("fakeTar helper", () => {
  it("builds block-aligned ustar bytes with a valid checksum", () => {
    const tar = buildTar([{ name: "package/a.js", content: "x".repeat(600) }]);
    // header + 2 data blocks + 2 end blocks
    expect(tar.length).toBe(512 * 5);
    expect(tar.toString("latin1", 257, 262)).toBe("ustar");
    expect(parseInt(tar.toString("latin1", 124, 135), 8)).toBe(600);
    const header = Buffer.from(tar.subarray(0, 512));
    const stored = parseInt(header.toString("latin1", 148, 154), 8);
    header.fill(0x20, 148, 156);
    expect(header.reduce((a, b) => a + b, 0)).toBe(stored);
  });

  it("supports hostile names, prefix, raw size and truncation", () => {
    const tar = buildTar([{ name: "../x", prefix: "pre", rawSize: "-1" }], { truncateTo: 300 });
    expect(tar.length).toBe(300);
    expect(tar.toString("latin1", 0, 4)).toBe("../x");
    expect(buildTar([{ name: "n", prefix: "pre" }]).toString("latin1", 345, 348)).toBe("pre");
  });

  it("gzips to the same tar bytes", () => {
    const entries = [{ name: "package/a.js", content: "hi" }];
    expect(gunzipSync(buildTarGz(entries)).equals(buildTar(entries))).toBe(true);
  });
});
