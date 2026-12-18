import type { Document } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { render } from "../src/index";
import {
  alongRuns,
  cardById,
  cards,
  distanceOutside,
  distanceToRoute,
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
} from "./helpers/svg";

/**
 * The compact layout, which class and architecture diagrams without area
 * boxes get: cards packed closer than ELK lays them out, keeping the reading
 * order, and every line drawn again round them, its labels on it. Every
 * test diagram here is first checked to be packed, so that none passes on
 * ELK's own picture.
 */

type Direction = "down" | "right";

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
 * its cards fill a box at least a tenth smaller than ELK's cards do, laid
 * out with every card in one area box, as ELK lays out every diagram with
 * area boxes.
 */
async function packed(input: { nodes: readonly object[] }, draw: (input: object) => Promise<Document> = svgDoc): Promise<Document> {
  const doc = await draw(input);
  const elk = await svgDoc({ ...input, groupAreas: true, areas: [{ id: "all", label: "All" }], nodes: input.nodes.map((node) => ({ ...node, area: "all" })) });
  const [ours, theirs] = [cardBounds(doc), cardBounds(elk)];
  expect(ours.width * ours.height, "packed tighter than ELK lays it out").toBeLessThanOrEqual(0.9 * theirs.width * theirs.height);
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
    // ELK puts the services in one row going down, much wider than a screen, and one column going right, much taller than wide.
    if (direction === "down") expect(width).toBeLessThanOrEqual((16 / 9) * height);
    else expect(height).toBeLessThanOrEqual(width);
  });

  it("draws the same picture every time", async () => {
    const input = library("down");
    expect((await render(input, { embedFonts: false })).svg).toBe((await render(input, { embedFonts: false })).svg);
  });
});

