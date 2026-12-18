import type { Document } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { render } from "../src/index";
import {
  alongRuns,
  cardById,
  distanceOutside,
  distanceToRoute,
  drawnTextBoxes,
  endLabels,
  lineEnds,
  lineParts,
  lines,
  outlineBox,
  parseSvg,
  pills,
  svgDoc,
} from "./helpers/svg";

/**
 * The compact layout, which class and architecture diagrams without area
 * boxes get: cards packed closer than ELK lays them out, keeping the reading
 * order, and every line drawn again round them, its labels on it.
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

/** The library's systems: apps calling services, which call stores and send messages, with no line back. */
function systems(direction: Direction) {
  return {
    type: "architecture",
    direction,
    nodes: [
      { id: "kiosk", label: "Self-service kiosk", kind: "ui" },
      { id: "web", label: "Catalogue website", kind: "ui" },
      { id: "api", label: "Lending API", kind: "api" },
      { id: "loans", label: "Loan service", kind: "service" },
      { id: "holds", label: "Hold service", kind: "service" },
      { id: "search", label: "Search service", kind: "service" },
      { id: "db", label: "Loans database", kind: "database" },
      { id: "index", label: "Catalogue index", kind: "cache" },
      { id: "notices", label: "Notices", kind: "queue" },
      { id: "mailer", label: "Mail sender", kind: "external" },
    ],
    edges: [
      { from: "kiosk", to: "api", label: "check out" },
      { from: "web", to: "api", label: "renew" },
      { from: "web", to: "search", label: "find a title" },
      { from: "api", to: "loans", label: "lend" },
      { from: "api", to: "holds", label: "place hold" },
      { from: "loans", to: "db", label: "save loan" },
      { from: "holds", to: "db" },
      { from: "search", to: "index", label: "look up" },
      { from: "loans", to: "notices", kind: "async", label: "loan due" },
      { from: "holds", to: "notices", kind: "async", label: "hold ready" },
      { from: "notices", to: "mailer", label: "send email" },
    ],
  };
}

/** Whether card `a` ends before card `b` starts along the flow: above it going down, left of it going right. */
function before(doc: Document, a: string, b: string, direction: Direction): boolean {
  const [first, then] = [outlineBox(cardById(doc, a)), outlineBox(cardById(doc, b))];
  return direction === "down" ? first.y + first.height <= then.y : first.x + first.width <= then.x;
}

async function fontsDoc(input: object): Promise<Document> {
  return parseSvg((await render(input)).svg);
}

describe("the compact layout's reading order", () => {
  it.each<Direction>(["down", "right"])("keeps every parent class above its children going down, and left of them going right: %s", async (direction) => {
    const input = library(direction);
    const doc = await svgDoc(input);

    const parents = input.edges.filter((edge) => edge.kind === "inherits" || edge.kind === "implements");
    for (const { from, to } of parents) expect(before(doc, to, from, direction), `${to} before ${from}`).toBe(true);
  });

  it.each<Direction>(["down", "right"])("points each triangle into its parent along the flow, %s", async (direction) => {
    const doc = await svgDoc(library(direction));

    for (const line of lines(doc).filter((l) => ["inherits", "implements"].includes(l.getAttribute("data-kind")!))) {
      const { route, end } = lineParts(line);
      const base = route.at(-1)!;
      if (direction === "down") expect(end!.tip.y, line.getAttribute("data-id")!).toBeLessThan(base.y);
      else expect(end!.tip.x, line.getAttribute("data-id")!).toBeLessThan(base.x);
    }
  });

  it.each<Direction>(["down", "right"])("puts every part of a system after the parts that call it, %s", async (direction) => {
    const input = systems(direction);
    const doc = await svgDoc(input);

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
    const doc = await svgDoc(input);

    const own = routes(doc);
    const labelled = pills(doc);
    expect(labelled).toHaveLength(input.edges.filter((edge) => "label" in edge).length);
    for (const { line, box } of labelled) {
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      expect(distanceToRoute(middle, own.get(line!)!), `${line}'s label`).toBeLessThanOrEqual(1);
    }
  });

  it.each<Direction>(["down", "right"])("puts each count beside its own end of its own line, clear of the line, %s", async (direction) => {
    const doc = await fontsDoc(library(direction));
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

  it.each<Direction>(["down", "right"])("folds a long row of children into rows, no wider than a 16:9 screen, %s", async (direction) => {
    const doc = await svgDoc(sheds(direction));

    const boxes = ["shed", "potting", "tool", "bike", "log", "garden", "wood", "summer", "storage"].map((id) => outlineBox(cardById(doc, id)));
    const width = Math.max(...boxes.map((b) => b.x + b.width)) - Math.min(...boxes.map((b) => b.x));
    const height = Math.max(...boxes.map((b) => b.y + b.height)) - Math.min(...boxes.map((b) => b.y));
    expect(width).toBeLessThanOrEqual((16 / 9) * height);
    // The parent still comes first.
    for (const id of ["potting", "tool", "bike", "log", "garden", "wood", "summer", "storage"]) expect(before(doc, "shed", id, direction)).toBe(true);
  });

  it("draws the same picture every time", async () => {
    const input = library("down");
    expect((await render(input, { embedFonts: false })).svg).toBe((await render(input, { embedFonts: false })).svg);
  });
});

