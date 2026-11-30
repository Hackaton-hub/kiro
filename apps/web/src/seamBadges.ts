import type { Organ, Seam, Verdict } from "@phantom/core";

// Single home of the organ display names (Requirement 4.3).
export const ORGAN_NAMES: Record<Organ, string> = {
  registry: "Registry",
  osv: "OSV",
  name: "Name",
  grimoire: "Grimoire",
  ledger: "Ledger",
  clock: "Clock",
  medium: "Medium",
  eye: "Eye",
};

export interface SeamBadgeView {
  organ: Organ;
  organName: string;
  worlds: [string, string];
  text: string;
}

// Own-property check so inherited keys such as "constructor" count as unknown.
function isKnownOrgan(x: unknown): x is Organ {
  return typeof x === "string" && Object.prototype.hasOwnProperty.call(ORGAN_NAMES, x);
}

function toBadge(seam: unknown): SeamBadgeView | undefined {
  if (typeof seam !== "object" || seam === null) return undefined;
  const { organ, worlds } = seam as Partial<Seam>;
  if (!isKnownOrgan(organ)) return undefined;
  if (!Array.isArray(worlds) || worlds.length !== 2) return undefined;
  const [first, second] = worlds as unknown[];
  if (typeof first !== "string" || typeof second !== "string") return undefined;
  const organName = ORGAN_NAMES[organ];
  return {
    organ,
    organName,
    worlds: [first, second],
    text: `${organName} · ${first} × ${second}`,
  };
}

// A badge is decoration: malformed seams are dropped, never thrown on.
export function seamBadges(v: Verdict): SeamBadgeView[] {
  try {
    const seams: unknown = v?.seams;
    if (!Array.isArray(seams)) return [];
    const out: SeamBadgeView[] = [];
    for (const seam of seams) {
      const badge = toBadge(seam);
      if (badge) out.push(badge);
    }
    return out;
  } catch {
    return [];
  }
}
