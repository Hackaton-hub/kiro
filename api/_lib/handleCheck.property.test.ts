import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { normalize } from "@phantom/core/normalize";
import type { Verdict } from "@phantom/core";
import { handleCheck, type CheckDeps } from "./handleCheck.js";

// Feature: s8-autopsy-page, Property 5: The handler never invents an ALLOW
// **Validates: Requirements 14.9, 14.12**

const allowVerdict = { action: "ALLOW", diagnosis: "LIVING", headline: "ok" } as unknown as Verdict;
const blockVerdict = { action: "BLOCK", diagnosis: "GHOST", headline: "no" } as unknown as Verdict;
const reviewVerdict = { action: "REVIEW", diagnosis: "FOG", headline: "hm" } as unknown as Verdict;

type Mode = "allow" | "nonAllow" | "throw" | "reject";

function makeDeps(mode: Mode, nonAllow: Verdict) {
  const check = vi.fn<CheckDeps["check"]>(async () => {
    if (mode === "allow") return allowVerdict;
    if (mode === "nonAllow") return nonAllow;
    if (mode === "throw") throw new Error("secret internal message");
    throw "secret internal message";
  });
  return { check, deps: { check, normalize } satisfies CheckDeps };
}

const methodArb = fc.oneof(
  fc.constantFrom("POST", "GET", "PUT", "DELETE", "post", "OPTIONS"),
  fc.string(),
  fc.constant(undefined),
);

const nameArb = fc.oneof(
  fc.string(),
  fc.string({ minLength: 200, maxLength: 230 }),
  fc.constantFrom("", " ", "   ", "left-pad", "@scope/pkg", "Flask_SQLAlchemy"),
  fc.integer(),
  fc.constant(undefined),
);

const ecosystemArb = fc.oneof(
  fc.constantFrom("npm", "pypi"),
  fc.constantFrom("cargo", "NPM", ""),
  fc.string(),
  fc.integer(),
  fc.constant(undefined),
);

const bodyArb = fc.oneof(
  fc.anything(),
  fc.jsonValue(),
  fc.record({ ecosystem: ecosystemArb, name: nameArb }),
  fc.record({ ecosystem: fc.constantFrom("npm", "pypi"), name: nameArb }),
);

const modeArb = fc.constantFrom<Mode>("allow", "nonAllow", "throw", "reject");
const nonAllowArb = fc.constantFrom(blockVerdict, reviewVerdict);

describe("Property 5: The handler never invents an ALLOW", () => {
  it("holds for any method, body and check behavior", async () => {
    await fc.assert(
      fc.asyncProperty(methodArb, bodyArb, modeArb, nonAllowArb, async (method, body, mode, nonAllow) => {
        const { check, deps } = makeDeps(mode, nonAllow);
        const res = await handleCheck(method, body, deps); // must not throw
        const text = JSON.stringify(res.body);

        if (res.status === 200) {
          expect(check).toHaveBeenCalledOnce();
          expect(mode === "allow" || mode === "nonAllow").toBe(true);
          expect(res.body).toBe(mode === "allow" ? allowVerdict : nonAllow);
          return;
        }

        // Every non-200 response carries no Verdict.
        expect(res.body).not.toHaveProperty("action");
        expect(res.body).not.toHaveProperty("diagnosis");
        expect(text).not.toContain("ALLOW");
        expect(text).not.toContain("secret internal message");

        if (method !== "POST") {
          expect(res.status).toBe(405);
          expect(check).not.toHaveBeenCalled();
        } else if (res.status === 500) {
          expect(res.body).toEqual({ error: "Check failed" });
          expect(mode === "throw" || mode === "reject").toBe(true);
        } else {
          expect(res.status).toBe(400);
          expect(check).not.toHaveBeenCalled();
        }
      }),
      { numRuns: 200 },
    );
  });

  it("returns 400 without calling check when normalize gives an empty name", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("npm" as const, "pypi" as const),
        fc.stringMatching(/^[ \t]{1,20}$/),
        async (ecosystem, name) => {
          fc.pre(normalize(ecosystem, name) === "");
          const { check, deps } = makeDeps("allow", blockVerdict);
          const res = await handleCheck("POST", { ecosystem, name }, deps);
          expect(res.status).toBe(400);
          expect(check).not.toHaveBeenCalled();
        },
      ),
      { numRuns: 100 },
    );
  });
});
