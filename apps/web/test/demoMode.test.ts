// @vitest-environment happy-dom
import { normalize } from "@phantom/core/normalize";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

const DEMO_NAMES = ["demo-healthy-lib", "demo-ghost-lib", "demo-possessed-lib", "demo-snooper-lib"];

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
        fc.array(fc.boolean(), { minLength: 20, maxLength: 20 }),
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
        expect(root.querySelector(".seam-badges")).not.toBeNull();
      }),
      { numRuns: 100 },
    );
    expect(fetchStub).toHaveBeenCalledTimes(0);
  });
});
