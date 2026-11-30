import { describe, expect, it } from "vitest";
import type { Signal, SignalId, Verdict } from "@phantom/core";
import { lookup } from "../src/demoStore";
import { ROOMS, houseView } from "../src/houseView";
import type { RoomId } from "../src/houseView";

function fixture(name: string): Verdict {
  const result = lookup(name);
  if (result.kind !== "found") throw new Error(`fixture ${name} not found`);
  return result.verdict;
}

function signal(id: SignalId, values: string[] = ["v"]): Signal {
  return {
    id,
    organ: "eye",
    strength: "strong",
    summary: "A finding.",
    evidence: values.map((value) => ({
      label: "label",
      value,
      source: "test",
      observedAt: "2026-11-27T10:00:00.000Z",
    })),
  };
}

function withSignals(signals: unknown[]): Verdict {
  return { ...fixture("demo-healthy-lib"), signals: signals as Signal[] };
}

function litRooms(v: Verdict): RoomId[] {
  const house = houseView(v);
  return house ? house.rooms.filter((r) => r.lit).map((r) => r.room) : [];
}

describe("houseView", () => {
  it.each([
    ["entrance", "eye.install_script"],
    ["attic", "eye.network"],
    ["bedroom", "eye.secret_access"],
    ["cellar", "eye.obfuscation"],
    ["study", "eye.unexpected_binary"],
  ] as const)("%s is the only lit room for %s", (room, id) => {
    const house = houseView(withSignals([signal(id)]));
    expect(house).toBeDefined();
    expect(litRooms(withSignals([signal(id)]))).toEqual([room]);
    expect(house?.rooms.map((r) => r.room)).toEqual(ROOMS.map((r) => r.room));
  });

  it("lights entrance and attic for the possessed fixture", () => {
    expect(litRooms(fixture("demo-possessed-lib"))).toEqual(["entrance", "attic"]);
  });

  it("lights only the bedroom for the snooper fixture", () => {
    expect(litRooms(fixture("demo-snooper-lib"))).toEqual(["bedroom"]);
  });

  it("returns undefined for the healthy fixture", () => {
    expect(houseView(fixture("demo-healthy-lib"))).toBeUndefined();
  });

  it("returns undefined for the ghost fixture", () => {
    expect(houseView(fixture("demo-ghost-lib"))).toBeUndefined();
  });

  it("returns undefined when only non-eye signals are present", () => {
    expect(houseView(withSignals([{ ...signal("registry.not_found"), organ: "registry" }]))).toBeUndefined();
  });

  it("merges the evidence of duplicate ids into one room", () => {
    const house = houseView(withSignals([signal("eye.network", ["a"]), signal("eye.network", ["b", "c"])]));
    const attics = house?.rooms.filter((r) => r.room === "attic") ?? [];
    expect(attics).toHaveLength(1);
    expect(attics[0]?.lit).toBe(true);
    expect(attics[0]?.evidence.map((e) => e.value)).toEqual(["a", "b", "c"]);
  });

  it("keeps a room lit with no items when the evidence array is missing", () => {
    const { evidence: _omitted, ...bare } = signal("eye.obfuscation");
    const house = houseView(withSignals([bare]));
    const cellar = house?.rooms.find((r) => r.room === "cellar");
    expect(cellar?.lit).toBe(true);
    expect(cellar?.evidence).toEqual([]);
  });
});
