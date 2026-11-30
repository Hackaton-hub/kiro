import type { SignalId, Verdict } from "@phantom/core";

export type RoomId = "entrance" | "attic" | "bedroom" | "cellar" | "study";
export type EyeSignalId = Extract<SignalId, `eye.${string}`>;

export interface RoomEvidence {
  label: string;
  value: string;
}

export interface RoomView {
  room: RoomId;
  roomName: string;
  signalId: EyeSignalId;
  topic: string;
  lit: boolean;
  evidence: RoomEvidence[];
}

export interface HouseView {
  rooms: RoomView[];
}

// Fixed order. The chronology uses the same order.
export const ROOMS: readonly {
  room: RoomId;
  roomName: string;
  signalId: EyeSignalId;
  topic: string;
}[] = [
  { room: "entrance", roomName: "Entrance", signalId: "eye.install_script", topic: "install script" },
  { room: "attic", roomName: "Attic", signalId: "eye.network", topic: "network call" },
  { room: "bedroom", roomName: "Bedroom", signalId: "eye.secret_access", topic: "secret file access" },
  { room: "cellar", roomName: "Cellar", signalId: "eye.obfuscation", topic: "obfuscated code" },
  { room: "study", roomName: "Study", signalId: "eye.unexpected_binary", topic: "unexpected binary" },
];

// Pure and DOM-free. The type guard on Verdict is shallow, so `evidence`
// may be missing or malformed: it is then treated as empty and the room
// stays lit because the signal exists.
export function houseView(v: Verdict): HouseView | undefined {
  const signals: unknown[] = Array.isArray(v.signals) ? v.signals : [];
  const rooms: RoomView[] = ROOMS.map((r) => {
    let lit = false;
    const evidence: RoomEvidence[] = [];
    for (const s of signals) {
      if (typeof s !== "object" || s === null) continue;
      const sig = s as { id?: unknown; evidence?: unknown };
      if (sig.id !== r.signalId) continue;
      lit = true;
      if (!Array.isArray(sig.evidence)) continue;
      for (const e of sig.evidence as unknown[]) {
        if (typeof e !== "object" || e === null) continue;
        const ev = e as { label?: unknown; value?: unknown };
        evidence.push({ label: String(ev.label ?? ""), value: String(ev.value ?? "") });
      }
    }
    return { ...r, lit, evidence };
  });
  return rooms.some((r) => r.lit) ? { rooms } : undefined;
}
