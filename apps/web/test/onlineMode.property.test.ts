// @vitest-environment happy-dom
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { isVerdict } from "../src/demoStore";
import { verdictArb } from "./verdictArb";

// Feature: s8-autopsy-page, Property 6: The page shows ALLOW only for a valid ALLOW Verdict
// **Validates: Requirements 10.3, 10.11**

type Reply =
  | { kind: "response"; status: number; body: unknown }
  | { kind: "not-json"; status: number; text: string }
  | { kind: "rejected" };

const BREAKS: ((v: Record<string, unknown>) => void)[] = [
  (v) => delete v.package,
  (v) => delete v.signals,
  (v) => (v.action = "ALLOWED"),
  (v) => (v.diagnosis = 42),
  (v) => (v.reasons = "none"),
  (v) => (v.demo = "yes"),
  (v) => (v.checkedAt = null),
  (v) => (v.seams = {}),
];

const brokenVerdictArb = fc
  .tuple(verdictArb, fc.nat({ max: BREAKS.length - 1 }))
  .map(([verdict, index]) => {
    const copy = structuredClone(verdict) as unknown as Record<string, unknown>;
    BREAKS[index]?.(copy);
    return copy;
  });

const statusArb = fc.oneof(
  { weight: 3, arbitrary: fc.constant(200) },
  { weight: 2, arbitrary: fc.integer({ min: 100, max: 599 }) },
);

const replyArb: fc.Arbitrary<Reply> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("response" as const), status: statusArb, body: verdictArb }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("response" as const), status: statusArb, body: brokenVerdictArb }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("response" as const), status: statusArb, body: fc.jsonValue() }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("not-json" as const),
      status: statusArb,
      text: fc.constantFrom("", "<html>oops</html>", "{not json", "ALLOW"),
    }),
  },
  { weight: 1, arbitrary: fc.constant<Reply>({ kind: "rejected" }) },
);

function stubFetch(reply: Reply): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      if (reply.kind === "rejected") throw new TypeError("network down");
      return {
        status: reply.status,
        json: async (): Promise<unknown> => {
          if (reply.kind === "not-json") throw new SyntaxError("Unexpected token");
          // Round trip like a real response body.
          return JSON.parse(JSON.stringify(reply.body)) as unknown;
        },
      };
    }),
  );
}

function shouldShowAllow(reply: Reply): boolean {
  if (reply.kind !== "response" || reply.status !== 200) return false;
  const body: unknown = JSON.parse(JSON.stringify(reply.body));
  return isVerdict(body) && body.action === "ALLOW";
}

describe("Property 6: ALLOW only for a valid ALLOW Verdict (online mode)", () => {
  let root: HTMLElement;

  beforeAll(async () => {
    vi.resetModules();
    vi.stubEnv("VITE_PHANTOM_ONLINE", "1");
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app") as HTMLElement;
    await import("../src/main");
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("shows the ALLOW action word only for status 200 and a valid ALLOW Verdict", async () => {
    await fc.assert(
      fc.asyncProperty(replyArb, async (reply) => {
        stubFetch(reply);
        (root.querySelector("input") as HTMLInputElement).value = "some-package";
        (root.querySelector("form") as HTMLFormElement).dispatchEvent(
          new Event("submit", { cancelable: true }),
        );
        const status = root.querySelector('[role="status"]') as HTMLElement;
        await vi.waitFor(() => {
          expect(status.textContent).not.toContain("Summoning…");
        });

        // The oracle reads the action word element, not the whole text.
        const word = status.querySelector(".card-head .badge");
        const showsAllow = word !== null && (word.textContent ?? "").includes("ALLOW");
        expect(showsAllow).toBe(shouldShowAllow(reply));
        if (!shouldShowAllow(reply) && word === null) {
          expect(status.querySelector(".error")).not.toBeNull();
        }
      }),
      { numRuns: 100 },
    );
  }, 60_000);
});
