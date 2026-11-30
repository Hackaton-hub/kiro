import { describe, expect, it, vi } from "vitest";
import { normalize } from "@phantom/core/normalize";
import type { Verdict } from "@phantom/core";
import { handleCheck, parseCheckBody, type CheckDeps } from "./handleCheck.js";

const verdict = { action: "ALLOW", diagnosis: "LIVING" } as unknown as Verdict;

function makeDeps(impl?: () => Promise<Verdict>) {
  const check = vi.fn<CheckDeps["check"]>(impl ?? (async () => verdict));
  return { check, deps: { check, normalize } };
}

const ok = { ecosystem: "npm", name: "left-pad" };

describe("handleCheck method", () => {
  it.each([["GET"], ["PUT"], [undefined]])("returns 405 for %s", async (method) => {
    const { check, deps } = makeDeps();
    const res = await handleCheck(method, ok, deps);
    expect(res.status).toBe(405);
    expect(check).not.toHaveBeenCalled();
  });
});

describe("handleCheck validation", () => {
  const cases: Array<[string, unknown]> = [
    ["undefined body", undefined],
    ["null body", null],
    ["string body", "left-pad"],
    ["array body", [ok]],
    ["missing ecosystem", { name: "left-pad" }],
    ["unknown ecosystem", { ecosystem: "cargo", name: "left-pad" }],
    ["non-string ecosystem", { ecosystem: 1, name: "left-pad" }],
    ["missing name", { ecosystem: "npm" }],
    ["non-string name", { ecosystem: "npm", name: 42 }],
    ["empty name", { ecosystem: "npm", name: "" }],
    ["name of 215 characters", { ecosystem: "npm", name: "a".repeat(215) }],
    ["name of spaces", { ecosystem: "npm", name: "   " }],
  ];

  it.each(cases)("returns 400 for %s without calling check", async (_label, body) => {
    const { check, deps } = makeDeps();
    const res = await handleCheck("POST", body, deps);
    expect(res.status).toBe(400);
    expect(check).not.toHaveBeenCalled();
  });

  it("accepts a name of 214 characters", async () => {
    const { check, deps } = makeDeps();
    const res = await handleCheck("POST", { ecosystem: "npm", name: "a".repeat(214) }, deps);
    expect(res.status).toBe(200);
    expect(check).toHaveBeenCalledOnce();
  });

  it("does not repeat the input in the 400 body", async () => {
    const { deps } = makeDeps();
    const secret = "x".repeat(215) + "SECRET-INPUT";
    const res = await handleCheck("POST", { ecosystem: "npm", name: secret }, deps);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain("SECRET-INPUT");
    const spaces = await handleCheck("POST", { ecosystem: "weird-eco", name: "  " }, deps);
    expect(JSON.stringify(spaces.body)).not.toContain("weird-eco");
  });
});

describe("handleCheck success", () => {
  it("calls check once with the normalized ref and a web context", async () => {
    const { check, deps } = makeDeps();
    const res = await handleCheck("POST", { ecosystem: "npm", name: "  Left-Pad@1.0.0 " }, deps);
    expect(check).toHaveBeenCalledOnce();
    const [ref, ctx] = check.mock.calls[0]!;
    expect(ref).toEqual({
      ecosystem: "npm",
      name: "  Left-Pad@1.0.0 ",
      normalizedName: normalize("npm", "  Left-Pad@1.0.0 "),
      source: "web",
    });
    expect(ctx.offline).toBe(false);
    expect(ctx.timeoutMs).toBe(4000);
    expect(ctx.now).toBeInstanceOf(Date);
    expect("fixturesDir" in ctx).toBe(false);
    expect(res.status).toBe(200);
    expect(res.body).toBe(verdict);
  });

  it("normalizes a pypi body with the pypi rules", async () => {
    const { check, deps } = makeDeps();
    await handleCheck("POST", { ecosystem: "pypi", name: "Flask_SQLAlchemy" }, deps);
    const [ref] = check.mock.calls[0]!;
    expect(ref.normalizedName).toBe("flask-sqlalchemy");
    expect(ref.ecosystem).toBe("pypi");
  });
});

describe("handleCheck failures", () => {
  const boom = new Error("secret internal message");
  const throwers: Array<[string, () => Promise<Verdict>]> = [
    [
      "throws an Error",
      () => {
        throw boom;
      },
    ],
    ["rejects", () => Promise.reject(boom)],
    [
      "throws a non-Error",
      () => {
        throw "secret internal message";
      },
    ],
  ];

  it.each(throwers)("returns 500 Check failed when check %s", async (_label, impl) => {
    const { deps } = makeDeps(impl);
    const res = await handleCheck("POST", ok, deps);
    expect(res).toEqual({ status: 500, body: { error: "Check failed" } });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("secret internal message");
    expect(text).not.toContain("at ");
    expect(boom.stack).toBeTruthy();
    expect(text).not.toContain(boom.stack!);
  });
});

describe("parseCheckBody", () => {
  it("returns the fields for a valid body", () => {
    expect(parseCheckBody({ ecosystem: "pypi", name: "requests", extra: 1 })).toEqual({
      ecosystem: "pypi",
      name: "requests",
    });
  });

  it("returns undefined for invalid bodies and throwing getters", () => {
    expect(parseCheckBody(null)).toBeUndefined();
    expect(parseCheckBody({ ecosystem: "npm", name: "a".repeat(215) })).toBeUndefined();
    const hostile = {
      get name(): string {
        throw new Error("nope");
      },
      ecosystem: "npm",
    };
    expect(parseCheckBody(hostile)).toBeUndefined();
  });
});
