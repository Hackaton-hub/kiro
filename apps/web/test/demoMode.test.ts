// @vitest-environment happy-dom
import { normalize } from "@phantom/core/normalize";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

// Every npm demo verdict is reachable by typing its name, so the oracle reads the folder.
// import.meta.glob, like demoStore.ts: it works in every test environment.
const DEMO_NAMES = Object.keys(import.meta.glob("../../../demo/verdicts/npm__*.json"))
  .map((path) => /npm__(.+)\.json$/.exec(path)?.[1])
  .filter((name): name is string => name !== undefined);

afterEach(() => {
  vi.unstubAllGlobals();
});

// Feature: s8-autopsy-page, Property 1: Demo mode never calls fetch
describe("Property 1: Demo mode never calls fetch", () => {
  it("submitting any string never calls fetch", async () => {
    const fetchStub = vi.fn();
    vi.stubGlobal("fetch", fetchStub);
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app") as HTMLElement;
    await import("../src/main");
    const input = root.querySelector("input") as HTMLInputElement;
    const form = root.querySelector("form") as HTMLFormElement;

    const submit = (value: string): void => {
      input.value = value;
      form.dispatchEvent(new Event("submit", { cancelable: true }));
      const status = root.querySelector('[role="status"]')?.textContent ?? "";
      if (!DEMO_NAMES.includes(normalize("npm", value))) {
        expect(status).toContain("No demo autopsy for this package");
      }
    };

    fc.assert(fc.property(fc.string(), submit), { numRuns: 100 });
    fc.assert(fc.property(fc.string({ unit: "binary" }), submit), { numRuns: 100 });

    // Demo names with random case and surrounding spaces: the found path (card, badges,
    // house) must also stay fetch-free, and the name must not be reported as unknown.
    const typedDemoName = fc
      .tuple(
        fc.constantFrom(...DEMO_NAMES),
        fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }),
        fc.stringOf(fc.constant(" "), { maxLength: 3 }),
        fc.stringOf(fc.constant(" "), { maxLength: 3 }),
      )
      .map(([name, upper, before, after]) => {
        const cased = [...name].map((c, i) => (upper[i] ? c.toUpperCase() : c)).join("");
        return before + cased + after;
      });
    fc.assert(
      fc.property(typedDemoName, (value) => {
        submit(value);
        const status = root.querySelector('[role="status"]')?.textContent ?? "";
        expect(status).not.toContain("No demo autopsy for this package");
        // The found path renders the card (badges only exist when the Verdict has seams).
        expect(root.querySelector(".card")).not.toBeNull();
      }),
      { numRuns: 100 },
    );
    expect(fetchStub).toHaveBeenCalledTimes(0);
  });
});
