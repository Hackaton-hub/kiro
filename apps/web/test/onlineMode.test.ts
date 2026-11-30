// @vitest-environment happy-dom
import type { Verdict } from "@phantom/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lookup } from "../src/demoStore";

function demoVerdict(name: string): Verdict {
  const result = lookup(name);
  if (result.kind !== "found") throw new Error(`fixture ${name} not found`);
  return structuredClone(result.verdict);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

const fetchMock = vi.fn();

interface Page {
  root: HTMLElement;
  submit(value: string): void;
  status(): HTMLElement;
}

// Fresh module graph and DOM for every load, so the build flag is read again.
async function load(flag: string | undefined): Promise<Page> {
  vi.resetModules();
  vi.unstubAllEnvs();
  if (flag !== undefined) vi.stubEnv("VITE_PHANTOM_ONLINE", flag);
  document.body.innerHTML = '<div id="app"></div>';
  const root = document.getElementById("app") as HTMLElement;
  await import("../src/main");
  return {
    root,
    submit(value) {
      (root.querySelector("input") as HTMLInputElement).value = value;
      (root.querySelector("form") as HTMLFormElement).dispatchEvent(
        new Event("submit", { cancelable: true }),
      );
    },
    status: () => root.querySelector('[role="status"]') as HTMLElement,
  };
}

function expectErrorState(page: Page): void {
  const status = page.status();
  expect(status.querySelector(".error")).not.toBeNull();
  expect(status.querySelector(".error")?.getAttribute("role")).toBe("alert");
  expect(status.textContent).toContain("Retry");
  expect(status.textContent).not.toContain("ALLOW");
  expect(status.querySelector(".fill-ectoplasm")).toBeNull();
}

function retryButton(page: Page): HTMLButtonElement {
  const found = [...page.status().querySelectorAll("button")].find((b) => b.textContent === "Retry");
  if (!found) throw new Error("Retry button missing");
  return found;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("online mode (10.1, 10.2, 10.5)", () => {
  it("sends one same-origin POST with the JSON body and an AbortSignal", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    const page = await load("1");
    page.submit("left-pad");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/check");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ ecosystem: "npm", name: "left-pad" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("shows Summoning… while pending", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    const page = await load("1");
    page.submit("left-pad");
    expect(page.status().textContent).toContain("Summoning…");
  });

  it("renders card, badges and house for a valid POSSESSED response", async () => {
    fetchMock.mockResolvedValue(jsonResponse(demoVerdict("demo-possessed-lib")));
    const page = await load("1");
    page.submit("demo-possessed-lib");
    await vi.waitFor(() => expect(page.status().querySelector(".card")).not.toBeNull());

    expect(page.status().querySelector(".seam-badges")).not.toBeNull();
    expect(page.status().querySelector(".house-section svg")).not.toBeNull();
    expect(page.status().textContent).toContain("Possessed".toUpperCase());
  });

  it("renders the ALLOW card for a valid ALLOW response", async () => {
    fetchMock.mockResolvedValue(jsonResponse(demoVerdict("demo-healthy-lib")));
    const page = await load("1");
    page.submit("demo-healthy-lib");
    await vi.waitFor(() => expect(page.status().querySelector(".card")).not.toBeNull());

    expect(page.status().querySelector(".badge")?.textContent).toContain("ALLOW");
    expect(page.status().querySelector(".fill-ectoplasm")).not.toBeNull();
  });
});

describe("online errors (10.3, 10.6)", () => {
  const cases: [string, () => void][] = [
    ["fetch rejects", () => fetchMock.mockRejectedValue(new TypeError("network down"))],
    ["status 500", () => fetchMock.mockResolvedValue(jsonResponse(demoVerdict("demo-healthy-lib"), 500))],
    ["status 400", () => fetchMock.mockResolvedValue(jsonResponse({ error: "bad" }, 400))],
    ["status 200 with an invalid body", () => fetchMock.mockResolvedValue(jsonResponse({ action: "ALLOW" }))],
  ];

  it.each(cases)("%s shows an error with Retry, and Retry fetches again", async (_label, arrange) => {
    arrange();
    const page = await load("1");
    page.submit("demo-healthy-lib");
    await vi.waitFor(() => expect(page.status().querySelector(".error")).not.toBeNull());
    expectErrorState(page);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    retryButton(page).click();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(page.status().querySelector(".error")).not.toBeNull());
    expectErrorState(page);
  });
});

describe("timeout and stale responses (10.7, 10.8)", () => {
  it("shows an error after 15 s without a response", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const page = await load("1");
    page.submit("slow-pkg");
    expect(page.status().textContent).toContain("Summoning…");

    await vi.advanceTimersByTimeAsync(14_999);
    expect(page.status().textContent).toContain("Summoning…");
    await vi.advanceTimersByTimeAsync(1);
    expectErrorState(page);
  });

  it("ignores a late response from an earlier submit", async () => {
    const resolvers: ((r: Response) => void)[] = [];
    fetchMock.mockImplementation(
      () => new Promise<Response>((resolve) => resolvers.push(resolve)),
    );
    const page = await load("1");
    page.submit("demo-ghost-lib");
    page.submit("demo-healthy-lib");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    resolvers[1]?.(jsonResponse(demoVerdict("demo-healthy-lib")));
    await vi.waitFor(() => expect(page.status().querySelector(".card")).not.toBeNull());
    resolvers[0]?.(jsonResponse(demoVerdict("demo-ghost-lib")));
    await new Promise((r) => setTimeout(r, 20));

    expect(page.status().textContent).toContain("demo-healthy-lib");
    expect(page.status().textContent).not.toContain("demo-ghost-lib");
    expect(page.status().querySelector(".badge")?.textContent).toContain("ALLOW");
  });
});

describe("examples and suggestions (10.9)", () => {
  function clickByText(page: Page, text: string): void {
    const found = [...page.root.querySelectorAll("button")].find((b) => b.textContent === text);
    if (!found) throw new Error(`button ${text} missing`);
    found.click();
  }

  it("examples make zero fetch calls in the online build", async () => {
    const page = await load("1");
    for (const name of ["demo-healthy-lib", "demo-ghost-lib", "demo-possessed-lib"]) {
      clickByText(page, name);
      expect(page.status().querySelector(".card")).not.toBeNull();
    }
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it("a suggestion on an online verdict makes one request", async () => {
    const ghost = demoVerdict("demo-ghost-lib");
    fetchMock.mockResolvedValue(jsonResponse(ghost));
    const page = await load("1");
    page.submit("demo-ghost-lib");
    await vi.waitFor(() => expect(page.status().querySelector(".suggestion")).not.toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    (page.status().querySelector(".suggestion") as HTMLButtonElement).click();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const init = (fetchMock.mock.calls[1] as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string).name).toBe(ghost.suggestion?.name);
  });

  it("a suggestion on a demo verdict makes no request, even in the online build", async () => {
    const page = await load("1");
    clickByText(page, "demo-ghost-lib");
    const suggestion = page.status().querySelector(".suggestion") as HTMLButtonElement;
    expect(suggestion).not.toBeNull();
    suggestion.click();
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });
});

describe("demo isolation (10.10)", () => {
  it.each([undefined, "0", "true"])("flag %j: a typed name makes zero fetch calls", async (flag) => {
    const page = await load(flag);
    page.submit("left-pad");
    page.submit("demo-ghost-lib");
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });
});
