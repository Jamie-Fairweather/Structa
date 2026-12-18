import type { Document } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { render } from "../src/index";
import { HARD_RULES, labelsClear, linesClearOfCards } from "./helpers/hard-rules";
import {
  alongRuns,
  cardById,
  cards,
  distanceOutside,
  distanceToRoute,
  distanceToShape,
  drawnTextBoxes,
  endLabels,
  fontsDoc,
  lineEnds,
  lineParts,
  lines,
  outlineBox,
  pills,
  svgDoc,
  type Box,
  type EndMark,
  type Point,
} from "./helpers/svg";

/**
 * The compact layout, which class and architecture diagrams without area
 * boxes get: cards packed closer than ELK lays them out, keeping the reading
 * order, and every line drawn again round them, its labels on it. Every
 * test diagram here is first checked to be packed, so that none passes on
 * ELK's own picture.
 */

type Direction = "down" | "right";

/** The step of the grid the compact layout draws lines on, in px. */
const GRID = 8;

/** A lending library's classes: kinds of item under one parent, an interface, and members borrowing, with labels and counts. */
function library(direction: Direction) {
  const items = ["Book", "Dvd", "Map", "Magazine", "Score", "Audiobook"];
  return {
    type: "class",
    direction,
    nodes: [
      { id: "item", label: "Item", abstract: true, properties: [{ text: "title: string" }, { text: "shelfMark: string" }] },
      { id: "lendable", label: "Lendable", stereotype: "interface", methods: [{ text: "lend(to: Member): Loan" }] },
      ...items.map((label) => ({ id: label.toLowerCase(), label })),
      { id: "member", label: "Member", properties: [{ text: "cardNumber: string" }] },
      { id: "loan", label: "Loan", properties: [{ text: "due: Date" }] },
      { id: "branch", label: "Branch", properties: [{ text: "name: string" }] },
      { id: "shelf", label: "Shelf" },
    ],
    edges: [
      ...items.map((label) => ({ from: label.toLowerCase(), to: "item", kind: "inherits" })),
      { from: "book", to: "lendable", kind: "implements" },
      { from: "dvd", to: "lendable", kind: "implements" },
      { from: "member", to: "loan", kind: "association", label: "borrows", fromLabel: "1", toLabel: "0..*" },
      { from: "loan", to: "item", kind: "association", label: "lends", fromLabel: "0..*", toLabel: "1" },
      { from: "branch", to: "shelf", kind: "composition", fromLabel: "1", toLabel: "1..*" },
      { from: "shelf", to: "item", kind: "aggregation", label: "holds", fromLabel: "1", toLabel: "0..*" },
      { from: "member", to: "branch", kind: "dependency", label: "visits" },
    ],
  };
}

/**
 * The library's systems: apps calling an API, which calls many services,
 * some of them saving to one database, with no line back. ELK lays the
 * services out in one long row going down, and one long column going right.
 */
function systems(direction: Direction) {
  const services = ["Loan", "Hold", "Search", "Fines", "Events", "Rooms", "Print"];
  return {
    type: "architecture",
    direction,
    nodes: [
      { id: "kiosk", label: "Self-service kiosk", kind: "ui" },
      { id: "web", label: "Catalogue website", kind: "ui" },
      { id: "api", label: "Lending API", kind: "api" },
      ...services.map((service) => ({ id: service.toLowerCase(), label: `${service} service`, kind: "service" })),
      { id: "db", label: "Library database", kind: "database" },
    ],
    edges: [
      { from: "kiosk", to: "api", label: "check out" },
      { from: "web", to: "api", label: "renew" },
      ...services.map((service) => ({ from: "api", to: service.toLowerCase() })),
      { from: "loan", to: "db", label: "save loan" },
      { from: "hold", to: "db" },
      { from: "fines", to: "db", kind: "async", label: "fine paid" },
    ],
  };
}

/** A gateway calling eight services: more calls than fit on its one side facing along the flow. */
function gateway(direction: Direction) {
  const services = ["Loans", "Holds", "Search", "Fines", "Events", "Members", "Rooms", "Printing"];
  return {
    type: "architecture",
    direction,
    nodes: [{ id: "gateway", label: "Gateway", kind: "api" }, ...services.map((service) => ({ id: service.toLowerCase(), label: `${service} service`, kind: "service" }))],
    edges: services.map((service) => ({ from: "gateway", to: service.toLowerCase() })),
  };
}

/** The box round every card in a picture. */
function cardBounds(doc: Document): Box {
  const boxes = cards(doc).map(outlineBox);
  const [left, top] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
  return { x: left, y: top, width: Math.max(...boxes.map((b) => b.x + b.width)) - left, height: Math.max(...boxes.map((b) => b.y + b.height)) - top };
}

/**
 * The picture of `input`, drawn by `draw`, once it's checked to be packed:
 * its cards fill a box at most `most` the size of ELK's cards' box, a tenth
 * smaller unless said, laid out with every card in one area box, as ELK lays
 * out every diagram with area boxes.
 */
async function packed(input: { nodes: readonly object[] }, draw: (input: object) => Promise<Document> = svgDoc, most = 0.9): Promise<Document> {
  const doc = await draw(input);
  const elk = await svgDoc({ ...input, groupAreas: true, areas: [{ id: "all", label: "All" }], nodes: input.nodes.map((node) => ({ ...node, area: "all" })) });
  const [ours, theirs] = [cardBounds(doc), cardBounds(elk)];
  expect(ours.width * ours.height, "packed tighter than ELK lays it out").toBeLessThanOrEqual(most * theirs.width * theirs.height);
  return doc;
}

/** Whether card `a` ends before card `b` starts along the flow: above it going down, left of it going right. */
function before(doc: Document, a: string, b: string, direction: Direction): boolean {
  const [first, then] = [outlineBox(cardById(doc, a)), outlineBox(cardById(doc, b))];
  return direction === "down" ? first.y + first.height <= then.y : first.x + first.width <= then.x;
}

describe("the compact layout's reading order", () => {
  it.each<Direction>(["down", "right"])("keeps every parent class above its children going down, and left of them going right: %s", async (direction) => {
    const input = library(direction);
    const doc = await packed(input);

    const parents = input.edges.filter((edge) => edge.kind === "inherits" || edge.kind === "implements");
    for (const { from, to } of parents) expect(before(doc, to, from, direction), `${to} before ${from}`).toBe(true);
  });

  it.each<Direction>(["down", "right"])("points each triangle into its parent along the flow, %s", async (direction) => {
    const doc = await packed(library(direction));

    for (const line of lines(doc).filter((l) => ["inherits", "implements"].includes(l.getAttribute("data-kind")!))) {
      const { route, end } = lineParts(line);
      const base = route.at(-1)!;
      if (direction === "down") expect(end!.tip.y, line.getAttribute("data-id")!).toBeLessThan(base.y);
      else expect(end!.tip.x, line.getAttribute("data-id")!).toBeLessThan(base.x);
    }
  });

  it.each<Direction>(["down", "right"])("puts every part of a system after the parts that call it, %s", async (direction) => {
    const input = systems(direction);
    const doc = await packed(input);

    for (const { from, to } of input.edges) expect(before(doc, from, to, direction), `${from} before ${to}`).toBe(true);
  });
});

describe("the compact layout's labels", () => {
  /** Every line's own drawn route, by its id. */
  function routes(doc: Document): Map<string, readonly { x: number; y: number }[]> {
    return new Map(lines(doc).map((line) => [line.getAttribute("data-id")!, lineParts(line).route]));
  }

  it.each([
    ["a class diagram", library("down")],
    ["a class diagram going right", library("right")],
    ["an architecture diagram", systems("down")],
    ["an architecture diagram going right", systems("right")],
  ])("puts each line's label on its own line, in %s", async (_, input) => {
    const doc = await packed(input);

    const own = routes(doc);
    const labelled = pills(doc);
    expect(labelled).toHaveLength(input.edges.filter((edge) => "label" in edge).length);
    for (const { line, box } of labelled) {
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      expect(distanceToRoute(middle, own.get(line!)!), `${line}'s label`).toBeLessThanOrEqual(1);
    }
  });

  it.each<Direction>(["down", "right"])("puts each count beside its own end of its own line, clear of the line, %s", async (direction) => {
    const doc = await packed(library(direction), fontsDoc);
    const boxes = drawnTextBoxes(doc);

    let counted = 0;
    for (const line of lines(doc)) {
      const id = line.getAttribute("data-id");
      const { route, start, end } = lineParts(line);
      const [from, to] = lineEnds(line);
      for (const [name, { box }] of endLabels(doc, line, boxes)) {
        counted++;
        const [own, other, mark] = name === "from" ? [from, to, start] : [to, from, end];
        // Past the mark at its end, if any, and the band a badge overhangs, but no further than 16px more.
        const reach = 16 + (mark ? Math.max(...mark.corners.map((c) => Math.hypot(c.x - mark.tip.x, c.y - mark.tip.y))) : 0) + 8;
        expect(distanceOutside(own, box), `${id}'s ${name} count near its end`).toBeLessThanOrEqual(reach);
        expect(distanceOutside(own, box), `${id}'s ${name} count nearer its own end`).toBeLessThan(distanceOutside(other, box));
        expect(Math.min(...alongRuns(route).map((p) => distanceOutside(p, box))), `${id}'s ${name} count beside its line`).toBeLessThanOrEqual(8);
        expect(
          alongRuns(route).some((p) => distanceOutside(p, box) === 0),
          `${id}'s ${name} count clear of its line`,
        ).toBe(false);
      }
    }
    expect(counted).toBe(8);
  });
});

describe("the compact layout's shape", () => {
  /** A parent with many children, which ELK lays out in one long row under it. */
  function sheds(direction: Direction) {
    const kinds = ["Potting", "Tool", "Bike", "Log", "Garden", "Wood", "Summer", "Storage"];
    return {
      type: "class",
      direction,
      nodes: [{ id: "shed", label: "Shed", abstract: true }, ...kinds.map((kind) => ({ id: kind.toLowerCase(), label: `${kind}Shed` }))],
      edges: kinds.map((kind) => ({ from: kind.toLowerCase(), to: "shed", kind: "inherits" })),
    };
  }

  it("folds a long row of children going down into rows, no wider than a 16:9 screen", async () => {
    const doc = await packed(sheds("down"));

    const { width, height } = cardBounds(doc);
    expect(width).toBeLessThanOrEqual((16 / 9) * height);
    // The parent still comes first.
    for (const id of ["potting", "tool", "bike", "log", "garden", "wood", "summer", "storage"]) expect(before(doc, "shed", id, "down")).toBe(true);
  });

  it.each<Direction>(["down", "right"])("draws a gateway calling more services than fit on its side facing them, %s", async (direction) => {
    const input = gateway(direction);
    const doc = await packed(input);

    for (const { from, to } of input.edges) expect(before(doc, from, to, direction), `${from} before ${to}`).toBe(true);
    const { width, height } = cardBounds(doc);
    // ELK puts the services in one row going down, much wider than a screen, and one column going right, much taller than wide:
    // packed, it's square or wider, to within a step of the grid lines are drawn on.
    if (direction === "down") expect(width).toBeLessThanOrEqual((16 / 9) * height);
    else expect(height).toBeLessThanOrEqual(width + GRID);
  });

  it("draws the same picture every time", async () => {
    const input = library("down");
    expect((await render(input, { embedFonts: false })).svg).toBe((await render(input, { embedFonts: false })).svg);
  });
});

/** A run of a route between two of its points, level or upright: where it is across, and the stretch it covers along. */
interface Run {
  readonly level: boolean;
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

/** A route's level and upright runs, its bends squared off at their control points. */
function runsOf(route: readonly Point[]): Run[] {
  return route.slice(1).flatMap((b, k): Run[] => {
    const a = route[k]!;
    if (Math.abs(a.y - b.y) < 0.01 && Math.abs(a.x - b.x) > 0.01) return [{ level: true, at: a.y, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) }];
    if (Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) > 0.01) return [{ level: false, at: a.x, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) }];
    return [];
  });
}

/** How long a stretch two routes run along together. */
function sharedStretch(a: readonly Point[], b: readonly Point[]): number {
  let shared = 0;
  for (const r of runsOf(a)) {
    for (const s of runsOf(b)) {
      if (r.level !== s.level || Math.abs(r.at - s.at) > 0.5) continue;
      shared += Math.max(0, Math.min(r.to, s.to) - Math.max(r.from, s.from));
    }
  }
  return shared;
}

/**
 * How far two routes into one point run together from it, back along both:
 * the stretch next to their shared end that they both cover, to the half
 * pixel.
 */
function sharedFromEnd(a: readonly Point[], b: readonly Point[]): number {
  const back = alongRuns([...a].reverse());
  const together = back.findIndex((p) => distanceToRoute(p, b) > 0.5);
  return (together === -1 ? back.length : together) / 2;
}

describe("the compact layout's gaps", () => {
  /**
   * A garden's tools: six kinds under one parent, four of them sharpenable
   * too, kept in a shed a gardener keeps. Two trees and an aggregation line
   * all run through the gap beside the parent.
   */
  function tools(direction: Direction) {
    const kinds = ["Spade", "Rake", "Hoe", "Trowel", "Shears", "Loppers"];
    const sharp = ["spade", "hoe", "shears", "loppers"];
    return {
      type: "class",
      direction,
      nodes: [
        { id: "tool", label: "Tool", abstract: true, properties: [{ text: "name: string" }, { text: "weight: Grams" }] },
        { id: "sharpenable", label: "Sharpenable", stereotype: "interface", methods: [{ text: "sharpen(stone: Whetstone): void" }] },
        ...kinds.map((label) => ({ id: label.toLowerCase(), label, properties: [{ text: `${label.toLowerCase()}Size: int` }] })),
        { id: "shed", label: "Shed", properties: [{ text: "padlock: Code" }] },
        { id: "gardener", label: "Gardener", properties: [{ text: "name: string" }] },
        { id: "whetstone", label: "Whetstone" },
      ],
      edges: [
        ...kinds.map((label) => ({ from: label.toLowerCase(), to: "tool", kind: "inherits" })),
        ...sharp.map((id) => ({ from: id, to: "sharpenable", kind: "implements" })),
        { from: "shed", to: "tool", kind: "aggregation", label: "stores", fromLabel: "1", toLabel: "0..*" },
        { from: "gardener", to: "shed", kind: "association", label: "keeps", fromLabel: "1", toLabel: "1..2" },
        { from: "gardener", to: "whetstone", kind: "dependency", label: "sharpens with" },
      ],
    };
  }

  /** Each straight run of a route: level or upright, where it sits across, and where it starts and ends along. */
  function runsOf(route: readonly Point[]) {
    const runs: { level: boolean; at: number; from: number; to: number }[] = [];
    for (let k = 1; k < route.length; k++) {
      const [a, b] = [route[k - 1]!, route[k]!];
      if (a.y === b.y && a.x !== b.x) runs.push({ level: true, at: a.y, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) });
      if (a.x === b.x && a.y !== b.y) runs.push({ level: false, at: a.x, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) });
    }
    return runs;
  }

  /** Every two lines that run side by side, closer than a lane apart, for longer than a lane: none when each gap has room for its lines. */
  function crowded(doc: Document, lane = 16): string[] {
    const drawn = lines(doc).map((line) => ({ id: line.getAttribute("data-id"), runs: runsOf(lineParts(line).route) }));
    const found: string[] = [];
    drawn.forEach((a, i) => {
      for (const b of drawn.slice(i + 1)) {
        for (const r of a.runs) {
          for (const s of b.runs) {
            const apart = Math.abs(r.at - s.at);
            const alongside = Math.min(r.to, s.to) - Math.max(r.from, s.from);
            if (r.level === s.level && apart > 0 && apart < lane && alongside > lane) found.push(`${a.id} and ${b.id}, ${apart}px apart`);
          }
        }
      }
    });
    return found;
  }

  // Going right, the tools' trees and the systems' calls still bunch: widening their gap makes the
  // lines longer in all than ELK's, so the picture with room is given up on.
  it.each<[string, object]>([
    ["the tools going down", tools("down")],
    ["the library going down", library("down")],
    ["the library going right", library("right")],
    ["the library's systems going down", systems("down")],
  ])("leaves each gap room for the lines through it, a lane apart: %s", async (_, input) => {
    expect(crowded(await packed(input as { nodes: readonly object[] }))).toEqual([]);
  });
});

describe("the compact layout's inheritance trees", () => {
  /** A garden's tools: kinds of tool under one parent, some sharpenable, kept in a shed by a gardener. */
  function tools(direction: Direction) {
    const kinds = ["Spade", "Rake", "Hoe", "Trowel", "Shears", "Loppers"];
    const sharp = ["spade", "hoe", "shears", "loppers"];
    return {
      type: "class",
      direction,
      nodes: [
        { id: "tool", label: "Tool", abstract: true, properties: [{ text: "name: string" }, { text: "weight: Grams" }] },
        { id: "sharpenable", label: "Sharpenable", stereotype: "interface", methods: [{ text: "sharpen(stone: Whetstone): void" }] },
        ...kinds.map((label) => ({ id: label.toLowerCase(), label, properties: [{ text: `${label.toLowerCase()}Size: int` }] })),
        { id: "shed", label: "Shed", properties: [{ text: "padlock: Code" }] },
        { id: "gardener", label: "Gardener", properties: [{ text: "name: string" }] },
        { id: "whetstone", label: "Whetstone" },
      ],
      edges: [
        ...kinds.map((label) => ({ from: label.toLowerCase(), to: "tool", kind: "inherits" })),
        ...sharp.map((id) => ({ from: id, to: "sharpenable", kind: "implements" })),
        { from: "shed", to: "tool", kind: "aggregation", label: "stores", fromLabel: "1", toLabel: "0..*" },
        { from: "gardener", to: "shed", kind: "association", label: "keeps", fromLabel: "1", toLabel: "1..2" },
        { from: "gardener", to: "whetstone", kind: "dependency", label: "sharpens with" },
      ],
    };
  }

  it.each<Direction>(["down", "right"])(
    "joins the lines into each parent under one triangle and runs them in as one tree, clear of the cards, %s",
    async (direction) => {
      const doc = await packed(tools(direction));

      expect(linesClearOfCards.breaches(doc)).toEqual([]);
      for (const [parent, kind, children] of [
        ["tool", "inherits", 6],
        ["sharpenable", "implements", 4],
      ] as const) {
        const into = lines(doc).filter((line) => line.getAttribute("data-to") === parent && line.getAttribute("data-kind") === kind);
        expect(into).toHaveLength(children);
        const parts = into.map((line) => ({ id: line.getAttribute("data-from")!, ...lineParts(line) }));
        // One triangle, drawn once over another, its tip on the parent.
        expect(new Set(parts.map(({ end }) => end!.element.getAttribute("d"))).size, `${parent}'s triangles`).toBe(1);
        expect(distanceToShape(parts[0]!.end!.tip, cardById(doc, parent))).toBeLessThanOrEqual(1);
        for (const [k, a] of parts.entries()) {
          for (const b of parts.slice(k + 1)) {
            const what = `${a.id} and ${b.id} into ${parent}`;
            // From the triangle they run as one trunk, then part and never meet again.
            const together = sharedFromEnd(a.route, b.route);
            expect(together, `${what} share a trunk`).toBeGreaterThanOrEqual(8);
            expect(sharedStretch(a.route, b.route), `${what} share no more than their trunk`).toBeLessThanOrEqual(together + 1);
            const apart = alongRuns([...a.route].reverse()).slice(together * 2 + 2);
            expect(
              apart.filter((p) => distanceToRoute(p, b.route) < 0.5),
              `${what} meet only where they join`,
            ).toEqual([]);
          }
        }
      }
    },
  );
});

describe("the compact layout's loops", () => {
  /** A choir: sections split into smaller sections, singers mentoring singers and songs in medleys of songs. */
  function choir(direction: Direction) {
    return {
      type: "class",
      direction,
      nodes: [
        { id: "choir", label: "Choir", properties: [{ text: "name: string" }] },
        { id: "section", label: "Section", properties: [{ text: "voice: Voice" }, { text: "seats: int" }] },
        { id: "singer", label: "Singer", properties: [{ text: "name: string" }, { text: "range: Range" }] },
        { id: "song", label: "Song", properties: [{ text: "title: string" }] },
        { id: "concert", label: "Concert", properties: [{ text: "on: Date" }] },
        { id: "hall", label: "Hall" },
        { id: "conductor", label: "Conductor" },
      ],
      edges: [
        { from: "choir", to: "section", kind: "composition", fromLabel: "1", toLabel: "1..*" },
        { from: "section", to: "singer", kind: "aggregation", label: "seats", fromLabel: "1", toLabel: "0..*" },
        { from: "section", to: "section", kind: "composition", label: "splits into", fromLabel: "1", toLabel: "0..*" },
        { from: "singer", to: "singer", kind: "association", label: "mentors", fromLabel: "0..1", toLabel: "0..*" },
        { from: "song", to: "song", kind: "dependency" },
        { from: "choir", to: "concert", kind: "association", label: "gives" },
        { from: "concert", to: "song", kind: "association", label: "includes", toLabel: "1..*" },
        { from: "concert", to: "hall", kind: "association", label: "held in" },
        { from: "conductor", to: "choir", kind: "association", label: "leads" },
        { from: "conductor", to: "song", kind: "dependency", label: "picks" },
      ],
    };
  }

  it.each<Direction>(["down", "right"])("loops a card's line to itself out and back, clear of the card and every label, %s", async (direction) => {
    const doc = await packed(choir(direction), fontsDoc);

    expect(labelsClear.breaches(doc)).toEqual([]);
    expect(linesClearOfCards.breaches(doc)).toEqual([]);
    const loops = lines(doc).filter((line) => line.getAttribute("data-from") === line.getAttribute("data-to"));
    expect(loops).toHaveLength(3);
    // How far each kind of mark reaches from its tip at full size, as other lines draw it.
    const reachOf = (mark: EndMark) => Math.max(...mark.corners.map((c) => Math.hypot(c.x - mark.tip.x, c.y - mark.tip.y)));
    const fullSize = new Map(
      lines(doc)
        .filter((line) => !loops.includes(line))
        .flatMap((line) => [lineParts(line).start, lineParts(line).end])
        .flatMap((mark) => (mark ? [[mark.shape, reachOf(mark)] as const] : [])),
    );
    for (const line of loops) {
      const id = line.getAttribute("data-from")!;
      const card = cardById(doc, id);
      const box = outlineBox(card);
      const [from, to] = lineEnds(line);
      const { route, start, end } = lineParts(line);
      // Both ends on the card, apart.
      for (const p of [from, to]) expect(distanceToShape(p, card), `${id}'s loop ends on it`).toBeLessThanOrEqual(1);
      expect(Math.hypot(from.x - to.x, from.y - to.y), `${id}'s loop's ends apart`).toBeGreaterThanOrEqual(16);
      // Out of the card and clear of it all the way round, far enough out to be seen.
      const along = alongRuns(route);
      expect(
        along.filter((p) => distanceOutside(p, box) === 0 && distanceToShape(p, card) > 0.5),
        `${id}'s loop clear of its card`,
      ).toEqual([]);
      expect(Math.max(...along.map((p) => distanceOutside(p, box))), `${id}'s loop goes out`).toBeGreaterThanOrEqual(24);
      // Each mark is whole: the loop runs straight out of the card past it before it bends.
      for (const mark of [start, end].filter((m) => m !== undefined)) expect(reachOf(mark), `${id}'s ${mark.shape} at full size`).toBeCloseTo(fullSize.get(mark.shape)!, 1);
    }
  });
});

describe("the compact layout's statuses", () => {
  /**
   * A library's systems changing: callers and services calling the same few
   * others, the calls new, changed, going or staying, so lines of every
   * status crowd the same gaps.
   */
  function changes(direction: Direction) {
    const statuses = ["new", "changed", "removed", "unchanged", undefined] as const;
    const status = (k: number) => (statuses[k % 5] ? { status: statuses[k % 5] } : {});
    const callers = ["Kiosk", "Website", "App"];
    const services = ["Loans", "Holds", "Fines", "Search", "Events", "Rooms", "Print", "Members"];
    return {
      type: "architecture",
      direction,
      nodes: [
        ...callers.map((label, i) => ({ id: label.toLowerCase(), label, kind: "ui", ...status(i) })),
        { id: "api", label: "Lending API", kind: "api", status: "changed" },
        ...services.map((label, i) => ({ id: label.toLowerCase(), label: `${label} service`, kind: "service", ...status(i + 2) })),
        { id: "db", label: "Library database", kind: "database" },
        { id: "queue", label: "Event queue", kind: "queue", status: "new" },
      ],
      edges: [
        ...callers.map((label, i) => ({ from: label.toLowerCase(), to: "api", ...status(i) })),
        ...services.map((label, i) => ({ from: "api", to: label.toLowerCase(), ...status(i + 1) })),
        ...services.slice(0, 3).map((label, i) => ({ from: label.toLowerCase(), to: "db", ...status(i + 3) })),
        ...services.slice(2, 4).map((label, i) => ({ from: label.toLowerCase(), to: "queue", kind: "async", ...status(i) })),
      ],
    };
  }

  /**
   * An allotment's first `count` things, nearly every two of them joined,
   * the lines new, changed, removed and unchanged in turn: so many lines
   * that, left to themselves, some of different statuses would run along
   * one stretch where they bend. A pair is left out when its places, the
   * first plus twice the second, leave `skip` over when divided by `every`.
   */
  function allotment(direction: Direction, count: number, every: number, skip: number) {
    const statuses = ["new", "changed", "removed", "unchanged"];
    const ids = ["allotment", "bed", "plot", "shed", "path", "gate", "pond", "hedge", "fence"].slice(0, count);
    const pairs = ids.flatMap((a, i) => ids.flatMap((b, j) => (j > i && (i + 2 * j) % every !== skip ? [{ from: a, to: b }] : [])));
    return {
      type: "class",
      direction,
      nodes: ids.map((id) => ({ id, label: id[0]!.toUpperCase() + id.slice(1), properties: [{ text: "size: Metres" }] })),
      edges: pairs.map((pair, k) => ({ ...pair, kind: "association", status: statuses[k % 4] })),
    };
  }

  /** Every two lines of different statuses in a picture, a line with none counted as unchanged, and how long a stretch they share. */
  function blends(doc: Document): string[] {
    const drawn = lines(doc).map((line) => ({ id: line.getAttribute("data-id")!, status: line.getAttribute("data-status") ?? "unchanged", route: lineParts(line).route }));
    return drawn.flatMap((a, k) =>
      drawn
        .slice(k + 1)
        .filter((b) => a.status !== b.status && sharedStretch(a.route, b.route) > 1)
        .map((b) => `${a.id} (${a.status}) along ${b.id} (${b.status})`),
    );
  }

  it.each<Direction>(["down", "right"])("never runs lines of different statuses along one stretch in a change map, %s", async (direction) => {
    expect(blends(await packed(changes(direction)))).toEqual([]);
  });

  it.each<[Direction, number, number, number]>([
    ["down", 9, 4, 0],
    ["right", 6, 4, 1],
  ])("never runs lines of different statuses along one stretch, even crowded, %s", async (direction, count, every, skip) => {
    expect(blends(await packed(allotment(direction, count, every, skip)))).toEqual([]);
  });

  /**
   * A bike hire's fleet, going right: two changed lines meet Rentable under
   * one triangle, where a removed line, drawn before either, would run along
   * the triangle's one way out and leave them nowhere to end.
   */
  const fleet = {
    type: "class",
    direction: "right",
    nodes: [
      { id: "dock", label: "Dock", properties: [{ text: "bays: int" }] },
      { id: "rentable", label: "Rentable" },
      { id: "ebike", label: "Ebike" },
      { id: "chargeable", label: "Chargeable", properties: [{ text: "charge: Percent" }] },
      { id: "bike", label: "Bike" },
      { id: "trailer", label: "Trailer", properties: [{ text: "load: Kilograms" }, { text: "hitch: Hitch" }] },
      { id: "tandem", label: "Tandem", properties: [{ text: "seats: int" }] },
    ],
    edges: [
      { from: "ebike", to: "rentable", kind: "implements", label: "owns" },
      { from: "bike", to: "bike", kind: "aggregation", status: "new" },
      { from: "bike", to: "rentable", kind: "dependency", status: "removed" },
      { from: "ebike", to: "chargeable", kind: "implements" },
      { from: "dock", to: "dock", kind: "composition", status: "changed", label: "uses" },
      { from: "bike", to: "trailer", kind: "implements", status: "new", fromLabel: "1", toLabel: "0..*" },
      { from: "tandem", to: "rentable", kind: "implements", status: "changed" },
      { from: "trailer", to: "tandem", kind: "aggregation", status: "changed" },
      { from: "ebike", to: "rentable", kind: "implements", status: "changed", label: "owns" },
      { from: "tandem", to: "dock", kind: "implements", label: "uses" },
    ],
  };

  it("keeps a shared triangle's way out for its own status, so a line of another drawn first can't take it", async () => {
    // ELK's own picture of the fleet, kept when the lines can't all be drawn, already fills under nine
    // tenths of the area box's, so the packed picture must beat four fifths of it.
    const doc = await packed(fleet, fontsDoc, 0.8);

    for (const rule of HARD_RULES) expect(rule.breaches(doc), rule.name).toEqual([]);
    expect(blends(doc)).toEqual([]);
    const changed = lines(doc).filter((line) => line.getAttribute("data-to") === "rentable" && line.getAttribute("data-status") === "changed");
    expect(changed).toHaveLength(2);
    expect(new Set(changed.map((line) => lineParts(line).end!.element.getAttribute("d"))).size, "one triangle").toBe(1);
  });
});

