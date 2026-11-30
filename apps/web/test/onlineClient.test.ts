import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Verdict } from "@phantom/core";
import { lookup } from "../src/demoStore";
import { fetchVerdict, isOnlineMode } from "../src/onlineClient";

function fixture(): Verdict {
  const result = lookup("demo-ghost-lib");
  if (result.kind !== "found") throw new Error("fixture demo-ghost-lib not found");
  return result.verdict;
}

function variant(): Record<string, unknown> {
  return structuredClone(fixture()) as unknown as Record<string, unknown>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("isOnlineMode (10.10, 10.12)", () => {
  it("is true only for the string '1'", () => {
    expect(isOnlineMode("1")).toBe(true);
  });

  it.each([undefined, "", "0", "true", 1, " 1"])("is false for %j", (flag) => {
    expect(isOnlineMode(flag)).toBe(false);
  });
});

describe("fetchVerdict", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends exactly one POST with the exact URL, header and body (10.1)", async () => {
    fetchMock.mockResolvedValue(jsonResponse(fixture()));
    const controller = new AbortController();
    await fetchVerdict("Some-Name", controller.signal);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/check");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(init.body).toBe(JSON.stringify({ ecosystem: "npm", name: "Some-Name" }));
    expect(init.signal).toBe(controller.signal);
  });

  it("returns the Verdict for a valid 200 (10.2, 10.4)", async () => {
    const verdict = fixture();
    fetchMock.mockResolvedValue(jsonResponse(verdict));
    await expect(fetchVerdict("demo-ghost-lib", new AbortController().signal)).resolves.toEqual(verdict);
  });

  it("throws when fetch rejects (10.3, 10.4)", async () => {
    fetchMock.mockRejectedValue(new TypeError("network down"));
    await expect(fetchVerdict("x", new AbortController().signal)).rejects.toThrow();
  });

  it.each([400, 500, 204])("throws for status %i (10.3, 10.4)", async (status) => {
    const response = status === 204 ? new Response(null, { status }) : jsonResponse(fixture(), status);
    fetchMock.mockResolvedValue(response);
    await expect(fetchVerdict("x", new AbortController().signal)).rejects.toThrow();
  });

  it("throws for invalid JSON (10.3, 10.4)", async () => {
    fetchMock.mockResolvedValue(new Response("not json{", { status: 200 }));
    await expect(fetchVerdict("x", new AbortController().signal)).rejects.toThrow();
  });

  it("throws for an empty object (10.3, 10.4)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    await expect(fetchVerdict("x", new AbortController().signal)).rejects.toThrow();
  });

  it("throws for an unknown action (10.3, 10.4)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ...variant(), action: "MAYBE" }));
    await expect(fetchVerdict("x", new AbortController().signal)).rejects.toThrow();
  });

  it("throws when signals is not an array (10.3, 10.4)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ...variant(), signals: "nope" }));
    await expect(fetchVerdict("x", new AbortController().signal)).rejects.toThrow();
  });
});
