import type { HouseView, RoomId, RoomView } from "./houseView";
import type { ColorToken } from "./verdictView";

const SVG_NS = "http://www.w3.org/2000/svg";

// Ids of the shared <defs>. One house is shown at a time, so fixed ids are enough.
const LIT_ID = "ph-lit";
const GLOW_ID = "ph-glow";
const SOFT_ID = "ph-soft";
const MOON_ID = "ph-moonlight";
const VIGNETTE_ID = "ph-vignette";
const BEAM_ID = "ph-beam";

type Attrs = Record<string, string | number>;

// Every shape is set with attributes and classes, never with a style attribute (strict CSP).
// Attribute values are fixed in this file; Verdict data only ever reaches textContent.
function el(tag: string, attrs: Attrs = {}, text?: string): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node as SVGElement;
}

function group(attrs: Attrs, children: SVGElement[]): SVGElement {
  const g = el("g", attrs);
  for (const child of children) g.appendChild(child);
  return g;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Floor plan seen from above (viewBox 800 x 560). The front door opens on the bottom wall.
const PLAN: Record<RoomId, Box> = {
  bedroom: { x: 120, y: 60, w: 230, h: 200 },
  attic: { x: 350, y: 60, w: 330, h: 200 },
  study: { x: 120, y: 260, w: 230, h: 200 },
  entrance: { x: 350, y: 260, w: 160, h: 200 },
  cellar: { x: 510, y: 260, w: 170, h: 200 },
};

/** Lit rooms get 1, 2, ... in ROOMS order. Dark rooms get no number. */
export function roomNumbers(house: HouseView): Map<RoomId, number> {
  const numbers = new Map<RoomId, number>();
  let next = 1;
  for (const room of house.rooms) {
    if (room.lit) numbers.set(room.room, next++);
  }
  return numbers;
}

function roomSentence(room: RoomView, n: number | undefined): string {
  const state = room.lit ? `found, number ${n ?? ""}`.trimEnd() : "nothing found";
  return `${room.roomName}, ${room.topic}: ${state}.`;
}

function defs(): SVGElement {
  const lit = el("radialGradient", { id: LIT_ID, cx: "50%", cy: "50%", r: "65%" });
  lit.append(
    el("stop", { offset: "0", class: "lit-core" }),
    el("stop", { offset: "0.55", class: "lit-mid" }),
    el("stop", { offset: "1", class: "lit-edge" }),
  );
  const moon = el("radialGradient", { id: MOON_ID, cx: "92%", cy: "4%", r: "75%" });
  moon.append(el("stop", { offset: "0", class: "moon-core" }), el("stop", { offset: "1", class: "moon-edge" }));
  const glow = el("filter", { id: GLOW_ID, x: "-30%", y: "-30%", width: "160%", height: "160%" });
  glow.append(el("feGaussianBlur", { stdDeviation: 14 }));
  const soft = el("filter", { id: SOFT_ID, x: "-50%", y: "-50%", width: "200%", height: "200%" });
  soft.append(el("feGaussianBlur", { stdDeviation: 6 }));
  const vignette = el("radialGradient", { id: VIGNETTE_ID, cx: "50%", cy: "50%", r: "75%" });
  vignette.append(
    el("stop", { offset: "0.55", class: "vignette-clear" }),
    el("stop", { offset: "1", class: "vignette-dark" }),
  );
  const beam = el("linearGradient", { id: BEAM_ID, x1: 0, y1: 0, x2: 0, y2: 1 });
  beam.append(el("stop", { offset: "0", class: "beam-start" }), el("stop", { offset: "1", class: "beam-end" }));
  const d = el("defs");
  d.append(lit, moon, glow, soft, vignette, beam);
  return d;
}

// Garden around the house: moonlight, fence, path, graves, dead trees, pumpkins and mist.
function garden(): SVGElement {
  const parts: SVGElement[] = [
    el("rect", { class: "garden", x: 0, y: 0, width: 800, height: 560 }),
    el("rect", { class: "moonlight", x: 0, y: 0, width: 800, height: 560, fill: `url(#${MOON_ID})` }),
    el("rect", { class: "fence", x: 30, y: 24, width: 740, height: 516, rx: 10 }),
    el("path", { class: "garden-path", d: "M405 460 C400 495 420 515 412 548" }),
    el("path", { class: "stepping", d: "M396 478 h22 M400 500 h22 M404 522 h22" }),
    el("rect", { class: "gate", x: 384, y: 534, width: 52, height: 12, rx: 2 }),
    // Graves in the lower left corner, with their shadows.
    ...[[52, 470], [84, 488], [56, 412]].flatMap(([x, y]) => [
      el("rect", { class: "grave-shadow", x: (x ?? 0) + 4, y: (y ?? 0) + 4, width: 22, height: 34, rx: 9 }),
      el("rect", { class: "grave", x: x ?? 0, y: y ?? 0, width: 22, height: 34, rx: 9 }),
      el("path", { class: "grave-cross", d: `M${(x ?? 0) + 11} ${(y ?? 0) + 8} v14 M${(x ?? 0) + 6} ${(y ?? 0) + 13} h10` }),
    ]),
    // Dead trees seen from above: a trunk and bare branches.
    ...[[72, 110, 1], [728, 470, 0.85], [742, 120, 0.7]].map(([x, y, k]) =>
      el("path", {
        class: "tree",
        transform: `translate(${x} ${y}) scale(${k})`,
        d: "M0 0 L-34 -18 M-22 -12 L-30 -34 M0 0 L28 -30 M16 -16 L36 -14 M0 0 L30 22 M18 12 L22 36 M0 0 L-26 28 M-14 16 L-36 20",
      }),
    ),
    // Pumpkins by the path.
    ...[[452, 500, 11], [470, 520, 8], [352, 512, 9]].map(([x, y, r]) =>
      group({ class: "pumpkin" }, [
        el("circle", { class: "pumpkin-body", cx: x ?? 0, cy: y ?? 0, r: r ?? 8 }),
        el("path", { class: "pumpkin-rib", d: `M${x} ${(y ?? 0) - (r ?? 8)} V${(y ?? 0) + (r ?? 8)}` }),
      ]),
    ),
    // Ground mist.
    el("ellipse", { class: "mist", cx: 160, cy: 500, rx: 150, ry: 26, filter: `url(#${SOFT_ID})` }),
    el("ellipse", { class: "mist", cx: 640, cy: 36, rx: 170, ry: 22, filter: `url(#${SOFT_ID})` }),
    // Dark corners lead the eye to the house; the blurred shadow lifts the house off the garden.
    el("rect", { class: "vignette", x: 0, y: 0, width: 800, height: 560, fill: `url(#${VIGNETTE_ID})` }),
    el("rect", { class: "house-shadow", x: 134, y: 78, width: 560, height: 400, rx: 6, filter: `url(#${SOFT_ID})` }),
  ];
  return group({ class: "scenery", "aria-hidden": "true" }, parts);
}

// Faint floor texture: planks, rough attic boards or cellar flagstones. Decoration only.
function floorTexture(id: RoomId): SVGElement {
  const b = PLAN[id];
  const lines: string[] = [];
  if (id === "cellar") {
    for (let y = b.y + 28; y < b.y + b.h; y += 28) lines.push(`M${b.x} ${y} H${b.x + b.w}`);
    for (let x = b.x + 34; x < b.x + b.w; x += 34) lines.push(`M${x} ${b.y} V${b.y + b.h}`);
  } else if (id === "attic") {
    for (let x = b.x + 26; x < b.x + b.w; x += 26) lines.push(`M${x} ${b.y} V${b.y + b.h}`);
  } else {
    for (let y = b.y + 18; y < b.y + b.h; y += 18) lines.push(`M${b.x} ${y} H${b.x + b.w}`);
  }
  return el("path", { class: "floor-texture", d: lines.join(" ") });
}

// Light of a lit room leaking through its doorways; the entrance also lights the garden path.
const LEAKS: Record<RoomId, [number, number, number, number][]> = {
  bedroom: [[252, 278, 34, 16]],
  attic: [[472, 278, 34, 16]],
  study: [[252, 242, 34, 16], [372, 352, 16, 34]],
  entrance: [[334, 352, 16, 34], [526, 352, 16, 34], [472, 242, 34, 16]],
  cellar: [[494, 352, 16, 34]],
};

function lightLeaks(id: RoomId): SVGElement[] {
  const leaks = LEAKS[id].map(([cx, cy, rx, ry]) =>
    el("ellipse", { class: "room-leak", cx, cy, rx, ry, filter: `url(#${SOFT_ID})` }),
  );
  if (id === "entrance") {
    leaks.push(el("polygon", { class: "room-beam", points: "395,462 445,462 470,548 370,548", fill: `url(#${BEAM_ID})` }));
  }
  return leaks;
}

// Furniture and details of each room, seen from above. Decoration only.
function furniture(id: RoomId): SVGElement[] {
  // The top band of each room (about 70 units) holds its name and badge, so furniture stays below it.
  switch (id) {
    case "bedroom":
      return [
        el("rect", { class: "rug", x: 146, y: 172, width: 170, height: 76, rx: 6 }),
        el("rect", { class: "furn", x: 160, y: 132, width: 92, height: 116, rx: 6 }),
        el("rect", { class: "furn", x: 170, y: 140, width: 72, height: 22, rx: 6 }),
        el("path", { class: "furn-line", d: "M160 172 H252" }),
        el("rect", { class: "furn", x: 270, y: 136, width: 30, height: 30, rx: 3 }),
        el("circle", { class: "furn", cx: 285, cy: 151, r: 7 }),
        el("path", { class: "web", d: "M348 258 l-34 0 M348 258 l0 -34 M348 258 l-26 -26 M336 258 q-2 -12 12 -12 M324 258 q-3 -22 24 -24" }),
      ];
    case "attic":
      return [
        el("path", { class: "beam", d: "M350 140 H680 M350 200 H680" }),
        ...[[376, 150], [418, 168], [596, 196]].flatMap(([x, y]) => [
          el("rect", { class: "furn", x: x ?? 0, y: y ?? 0, width: 36, height: 36, rx: 2 }),
          el("path", { class: "furn-line", d: `M${x} ${y} l36 36 M${(x ?? 0) + 36} ${y} l-36 36` }),
        ]),
        el("rect", { class: "furn", x: 486, y: 150, width: 78, height: 46, rx: 8 }),
        el("path", { class: "furn-line", d: "M486 170 H564 M525 150 V196" }),
        el("path", { class: "ladder", d: "M640 116 V172 M664 116 V172 M640 128 H664 M640 142 H664 M640 156 H664" }),
        el("path", { class: "web", d: "M352 258 l34 0 M352 258 l0 -34 M352 258 l26 -26 M364 258 q2 -12 -12 -12 M376 258 q3 -22 -24 -24" }),
      ];
    case "study":
      return [
        el("rect", { class: "furn", x: 124, y: 330, width: 18, height: 124, rx: 2 }),
        el("path", { class: "furn-line", d: "M124 356 H142 M124 382 H142 M124 408 H142 M124 432 H142" }),
        el("rect", { class: "furn", x: 180, y: 336, width: 130, height: 60, rx: 4 }),
        el("rect", { class: "paper", x: 196, y: 348, width: 26, height: 18, rx: 1 }),
        el("rect", { class: "paper", x: 232, y: 356, width: 22, height: 16, rx: 1 }),
        el("circle", { class: "candle", cx: 288, cy: 352, r: 5 }),
        el("circle", { class: "furn", cx: 244, cy: 422, r: 16 }),
      ];
    case "entrance":
      return [
        el("rect", { class: "rug", x: 388, y: 410, width: 84, height: 40, rx: 4 }),
        el("circle", { class: "furn", cx: 488, cy: 350, r: 12 }),
        el("path", { class: "furn-line", d: "M488 338 V362 M476 350 H500" }),
        el("path", { class: "footprints", d: "M418 440 l4 -10 M434 424 l4 -10 M418 404 l4 -10 M434 388 l4 -10 M418 372 l4 -10 M434 356 l4 -10" }),
      ];
    case "cellar":
      return [
        ...[0, 1, 2, 3, 4].map((i) =>
          el("rect", { class: "step", x: 526 + i * 6, y: 336 + i * 22, width: 70 - i * 12, height: 20, rx: 1 }),
        ),
        ...[[648, 352], [648, 404]].flatMap(([x, y]) => [
          el("circle", { class: "furn", cx: x ?? 0, cy: y ?? 0, r: 20 }),
          el("circle", { class: "furn-line", cx: x ?? 0, cy: y ?? 0, r: 12 }),
        ]),
        el("path", { class: "web", d: "M678 458 l-34 0 M678 458 l0 -24 M678 458 l-24 -18" }),
      ];
  }
}

function roomGroup(room: RoomView, n: number | undefined, sentence: string): SVGElement {
  const b = PLAN[room.room];
  const order = n === undefined ? "" : ` room-order-${Math.min(n, 5)}`;
  const g = el("g", { class: `room room-${room.room} ${room.lit ? "room-lit" : "room-dark"}${order}` });
  const detail =
    room.lit && room.evidence.length > 0
      ? ` ${room.evidence.map((e) => `${e.label}: ${e.value}.`).join(" ")}`
      : "";
  g.appendChild(el("title", {}, `${sentence}${detail}`));

  if (room.lit) {
    // The light turns on once when the verdict appears (see styles.css), then stays on.
    g.appendChild(
      group({ class: "room-light" }, [
        el("rect", { class: "room-halo", x: b.x + 10, y: b.y + 10, width: b.w - 20, height: b.h - 20, filter: `url(#${GLOW_ID})` }),
        ...lightLeaks(room.room),
        el("rect", { class: "room-glow", x: b.x + 3, y: b.y + 3, width: b.w - 6, height: b.h - 6, fill: `url(#${LIT_ID})` }),
      ]),
    );
  }
  g.appendChild(group({ class: "room-furniture", "aria-hidden": "true" }, furniture(room.room)));
  g.appendChild(el("rect", { class: "room-box", x: b.x, y: b.y, width: b.w, height: b.h }));

  // Room name and topic come from the ROOMS table in code, never from the Verdict.
  g.appendChild(el("text", { class: "room-name", x: b.x + 16, y: b.y + 34 }, room.roomName));
  g.appendChild(el("text", { class: "room-topic", x: b.x + 16, y: b.y + 56 }, room.topic));

  const bx = b.x + b.w - 26;
  const by = b.y + 26;
  if (room.lit && n !== undefined) {
    g.appendChild(el("circle", { class: "room-badge", cx: bx, cy: by, r: 16 }));
    g.appendChild(el("text", { class: "room-mark", x: bx, y: by }, String(n)));
  } else {
    g.appendChild(el("text", { class: "room-mark", x: bx, y: by }, "○"));
  }
  return g;
}

// Outer walls, inner door gaps and the front door, drawn over the rooms.
function walls(): SVGElement {
  return group({ class: "house-walls", "aria-hidden": "true" }, [
    el("rect", { class: "wall-outer", x: 120, y: 60, width: 560, height: 400, rx: 4 }),
    el("rect", { class: "door-gap", x: 395, y: 452, width: 50, height: 16 }),
    el("path", { class: "door-swing", d: "M395 460 A50 50 0 0 1 445 410" }),
    el("rect", { class: "door-gap", x: 230, y: 252, width: 44, height: 16 }),
    el("rect", { class: "door-gap", x: 342, y: 330, width: 16, height: 44 }),
    el("rect", { class: "door-gap", x: 502, y: 330, width: 16, height: 44 }),
    el("rect", { class: "door-gap", x: 450, y: 252, width: 44, height: 16 }),
  ]);
}

// All floors first, so the light leaking from a lit room is drawn over its neighbours' floors.
function floors(house: HouseView): SVGElement {
  return group(
    { class: "house-floors", "aria-hidden": "true" },
    house.rooms.map((room) => {
      const b = PLAN[room.room];
      return group({ class: `floor-${room.room} ${room.lit ? "room-lit" : "room-dark"}` }, [
        el("rect", { class: "room-floor", x: b.x, y: b.y, width: b.w, height: b.h }),
        floorTexture(room.room),
      ]);
    }),
  );
}

export function buildHouseSvg(
  house: HouseView,
  opts: { packageName: string; color: ColorToken },
): SVGSVGElement {
  const svg = el("svg", {
    class: `house house-${opts.color}`,
    viewBox: "0 0 800 560",
    role: "img",
    "aria-labelledby": "house-title house-desc",
  }) as SVGSVGElement;

  const numbers = roomNumbers(house);
  const sentences = house.rooms.map((r) => roomSentence(r, numbers.get(r.room)));
  svg.appendChild(el("title", { id: "house-title" }, `Haunted house for ${opts.packageName}, seen from above`));
  svg.appendChild(el("desc", { id: "house-desc" }, sentences.join(" ")));
  svg.appendChild(defs());
  svg.appendChild(garden());
  svg.appendChild(floors(house));

  house.rooms.forEach((room, i) => {
    svg.appendChild(roomGroup(room, numbers.get(room.room), sentences[i] ?? ""));
  });
  svg.appendChild(walls());

  return svg;
}
