import type { Document } from "@xmldom/xmldom";
import { describe, expect, it, vi } from "vitest";
import { before, blends, packed, runsOf, sharedStretch, type Direction } from "./helpers/compact";
import { HARD_RULES, hardRulesDoc } from "./helpers/hard-rules";
import { allPlaceBreaches } from "./helpers/places";
import { areaBoxes, cardById, connectorEnds, connectors, distanceToShape, lineParts, lines, outlineBox, overlapsAlong } from "./helpers/svg";

// ELK is watched at its loader, so `packed` can check each picture against ELK's own arrangement.
vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));

/**
 * The compact layout with area boxes drawn: cards packed inside their own
 * area's box, nested boxes inside their parents, the boxes apart, and lines
 * crossing between them clear of every area's name; and inside the boxes,
 * the rules each type keeps without them. Every test diagram is first
 * checked to be packed, so that none passes on ELK's own picture.
 */

/** A garden centre's classes: kinds of plant under one parent in the nursery, a till in the shop's tills, and pots that stack in pots. */
function gardenCentre(direction: Direction) {
  const kinds = ["Shrub", "Herb", "Bulb", "Fern", "Climber"];
  return {
    type: "class",
    direction,
    groupAreas: true,
    areas: [
      { id: "shop", label: "Shop" },
      { id: "tills", label: "Tills", parent: "shop" },
      { id: "nursery", label: "Nursery" },
    ],
    nodes: [
      { id: "plant", label: "Plant", abstract: true, area: "nursery", properties: [{ text: "name: string" }, { text: "price: Pence" }] },
      ...kinds.map((label) => ({ id: label.toLowerCase(), label, area: "nursery", properties: [{ text: `${label.toLowerCase()}Size: int` }] })),
      { id: "pot", label: "Pot", area: "nursery", properties: [{ text: "litres: int" }] },
      { id: "basket", label: "Basket", area: "shop", properties: [{ text: "items: int" }] },
      { id: "till", label: "Till", area: "tills", methods: [{ text: "ring(basket: Basket): Receipt" }] },
      { id: "receipt", label: "Receipt", area: "tills", properties: [{ text: "total: Pence" }] },
      { id: "customer", label: "Customer", properties: [{ text: "loyaltyCard: string" }] },
    ],
    edges: [
      ...kinds.map((label) => ({ from: label.toLowerCase(), to: "plant", kind: "inherits" })),
      { from: "pot", to: "pot", kind: "aggregation", label: "stacks in", fromLabel: "0..1", toLabel: "0..*" },
      { from: "customer", to: "basket", kind: "association", label: "fills", fromLabel: "1", toLabel: "0..*" },
      { from: "basket", to: "plant", kind: "aggregation", label: "holds", fromLabel: "1", toLabel: "0..*" },
      { from: "basket", to: "pot", kind: "association", fromLabel: "1", toLabel: "0..*" },
      { from: "till", to: "receipt", kind: "composition", label: "prints", fromLabel: "1", toLabel: "0..*" },
      { from: "receipt", to: "basket", kind: "dependency", label: "lists" },
    ],
  };
}

/** The ids of the cards in an area's box, at any depth, by what the input says. */
function cardsIn(input: { areas: readonly { id: string; parent?: string }[]; nodes: readonly { id: string; area?: string }[] }, area: string): string[] {
  const within = (id: string): string[] => [id, ...input.areas.filter((a) => a.parent === id).flatMap((a) => within(a.id))];
  const ids = within(area);
  return input.nodes.filter((node) => node.area !== undefined && ids.includes(node.area)).map((node) => node.id);
}

/** Every hard rule a drawn picture breaks: none, when it keeps them all. */
function breaches(doc: Document, input: object): Record<string, string[]> {
  return Object.fromEntries(HARD_RULES.map((rule) => [rule.name, rule.breaches(doc, input)] as const).filter(([, found]) => found.length > 0));
}

describe.each<Direction>(["down", "right"])("a class diagram packed in area boxes, going %s", (direction) => {
  const input = gardenCentre(direction);
  // Drawn with its fonts, so its counts can be measured.
  const drawn = packed(input, hardRulesDoc);

  it("keeps every hard rule: every card in its own area's box, nested boxes in their parents, the boxes apart and their names clear", async () => {
    const doc = await drawn;

    expect(breaches(doc, input)).toEqual({});
    expect(areaBoxes(doc).map(({ id, parent }) => [id, parent])).toEqual([
      ["shop", undefined],
      ["tills", "shop"],
      ["nursery", undefined],
    ]);
  });

  it("packs each box tight round what it holds: its cards span it, but for its padding and name", async () => {
    const doc = await drawn;

    for (const { id, box } of areaBoxes(doc)) {
      const held = cardsIn(input, id).map((card) => outlineBox(cardById(doc, card)));
      const right = Math.max(...held.map((b) => b.x + b.width));
      const bottom = Math.max(...held.map((b) => b.y + b.height));
      // 16px of padding at the side and bottom, and a box inside it pads its own cards that much again.
      expect(box.x + box.width - right, `${id}'s right edge`).toBeLessThanOrEqual(33);
      expect(box.y + box.height - bottom, `${id}'s bottom edge`).toBeLessThanOrEqual(33);
    }
  });

  it("keeps every parent class before its children along the flow, inside its box", async () => {
    const doc = await drawn;

    for (const { from, to } of input.edges.filter((edge) => edge.kind === "inherits")) expect(before(doc, to, from, direction), `${to} before ${from}`).toBe(true);
  });

  it("joins the lines into the parent under one triangle", async () => {
    const doc = await drawn;
    const into = lines(doc).filter((line) => line.getAttribute("data-to") === "plant" && line.getAttribute("data-kind") === "inherits");

    expect(into).toHaveLength(5);
    expect(new Set(into.map((line) => lineParts(line).end!.element.getAttribute("d"))).size).toBe(1);
    expect(distanceToShape(lineParts(into[0]!).end!.tip, cardById(doc, "plant"))).toBeLessThanOrEqual(1);
  });

  it("loops the pot's line to itself out and back on the pot", async () => {
    const doc = await drawn;
    const loop = lines(doc).find((line) => line.getAttribute("data-from") === "pot" && line.getAttribute("data-to") === "pot")!;
    const { route, start, end } = lineParts(loop);
    const pot = outlineBox(cardById(doc, "pot"));

    // Each end on the pot: the tip of its mark, where it has one.
    for (const tip of [start?.tip ?? route[0]!, end?.tip ?? route.at(-1)!]) expect(distanceToShape(tip, cardById(doc, "pot"))).toBeLessThanOrEqual(1);
    const out = Math.max(...route.map((p) => Math.max(pot.x - p.x, p.x - pot.x - pot.width, pot.y - p.y, p.y - pot.y - pot.height)));
    expect(out, "how far the loop runs out").toBeGreaterThanOrEqual(24);
  });
});

/**
 * A work day at an allotment, in boxes: the shed hands the jobs out, the
 * jobs are done on the plot, some of them in its raised beds, and they're
 * checked at the potting bench, looping back while some are left. Two
 * notes.
 */
function allotment(direction: Direction) {
  const jobs = [
    ["compost", "Turn the compost", "plot"],
    ["fence", "Mend the fence", "plot"],
    ["beans", "Sow the broad beans", "beds"],
    ["brassicas", "Net the brassicas", "beds"],
    ["onions", "Weed the onions", "beds"],
  ] as const;
  return {
    type: "flow",
    direction,
    groupAreas: true,
    areas: [
      { id: "shed", label: "Shed" },
      { id: "plot", label: "The plot" },
      { id: "beds", label: "Raised beds", parent: "plot" },
      { id: "bench", label: "Potting bench" },
    ],
    nodes: [
      { id: "gates", label: "Open the allotment gates", shape: "start", area: "shed" },
      { id: "rota", label: "Hand out the jobs", shape: "step", area: "shed" },
      ...jobs.map(([id, label, area]) => ({ id, label, shape: "step", area })),
      { id: "done", label: "Every job done?", shape: "decision", area: "bench" },
      { id: "tea", label: "Share a pot of tea", shape: "io", area: "bench" },
      { id: "lock", label: "Lock the gates", shape: "end" },
      { id: "posts", label: "Spare posts are behind the shed", shape: "note", about: "fence" },
      { id: "dusk", label: "Stop at dusk whatever is left", shape: "note", about: "done" },
    ],
    edges: [
      { from: "gates", to: "rota" },
      ...jobs.map(([id]) => ({ from: "rota", to: id })),
      ...jobs.map(([id]) => ({ from: id, to: "done" })),
      { from: "done", to: "rota", label: "not yet" },
      { from: "done", to: "tea", label: "yes" },
      { from: "tea", to: "lock" },
    ],
  };
}

describe.each<Direction>(["down", "right"])("a flowchart packed in area boxes, going %s", (direction) => {
  const input = allotment(direction);
  // Going right, the jobs stand in one column however they're packed, so packing saves little: the picture is just no bigger than ELK's.
  const drawn = packed(input, undefined, direction === "right" ? 1 : 0.9);

  it("keeps every hard rule, the boxes' among them", async () => {
    expect(breaches(await drawn, input)).toEqual({});
  });

  it("keeps every step after the one before it along the flow, across the boxes", async () => {
    const doc = await drawn;
    const forward = input.edges.filter((edge) => !(edge.from === "done" && edge.to === "rota"));

    for (const { from, to } of forward) expect(before(doc, from, to, direction), `${from} before ${to}`).toBe(true);
  });

  it("runs the loop back round the side of the check, along no other line", async () => {
    const doc = await drawn;
    const back = lines(doc).find((line) => line.getAttribute("data-from") === "done" && line.getAttribute("data-to") === "rota")!;
    const { route } = lineParts(back);
    const runs = runsOf(route);

    expect(runs[0]!.level, "out of the check, across the flow").toBe(direction === "down");
    for (const other of lines(doc).filter((line) => line !== back)) expect(sharedStretch(route, lineParts(other).route), other.getAttribute("data-id")!).toBe(0);
  });

  it("puts each note beside the step it's about, in that step's box, joined by a short straight connector", async () => {
    const doc = await drawn;
    const boxes = new Map(areaBoxes(doc).map(({ id, box }) => [id, box]));

    expect(connectors(doc)).toHaveLength(2);
    for (const connector of connectors(doc)) {
      const [note, about] = [connector.getAttribute("data-from")!, connector.getAttribute("data-to")!];
      const [start, end] = connectorEnds(connector);
      const level = Math.abs(start.y - end.y) < 0.5;
      expect(level || Math.abs(start.x - end.x) < 0.5, `${note}'s connector is straight`).toBe(true);
      expect(Math.hypot(end.x - start.x, end.y - start.y), `${note}'s connector is short`).toBeLessThanOrEqual(40);
      const [noteBox, aboutBox] = [outlineBox(cardById(doc, note)), outlineBox(cardById(doc, about))];
      expect(overlapsAlong(noteBox, aboutBox, level ? "y" : "x"), `${note} beside ${about}`).toBe(true);
      const area = cardById(doc, about).getAttribute("data-area")!;
      const box = boxes.get(area)!;
      expect(noteBox.x >= box.x && noteBox.x + noteBox.width <= box.x + box.width, `${note} in ${area}'s box`).toBe(true);
    }
  });
});

/**
 * A town library's change map, in boxes: a new self-service kiosk and the
 * catalogue website call the lending API, which calls services that save
 * to one database, lines of every status crossing between the boxes.
 */
function libraryChanges(direction: Direction) {
  return {
    type: "architecture",
    direction,
    groupAreas: true,
    areas: [
      { id: "front", label: "Front of house" },
      { id: "api", label: "API" },
      { id: "services", label: "Services" },
      { id: "data", label: "Data" },
    ],
    nodes: [
      { id: "kiosk", label: "Self-service kiosk", kind: "ui", area: "front", status: "new" },
      { id: "web", label: "Catalogue website", kind: "ui", area: "front" },
      { id: "desk", label: "Desk terminal", kind: "ui", area: "front", status: "removed" },
      { id: "lending", label: "Lending API", kind: "api", area: "api", status: "changed" },
      { id: "loans", label: "Loan service", kind: "service", area: "services", status: "changed" },
      { id: "holds", label: "Hold service", kind: "service", area: "services" },
      { id: "fines", label: "Fines service", kind: "service", area: "services", status: "new" },
      { id: "db", label: "Library database", kind: "database", area: "data" },
    ],
    edges: [
      { from: "kiosk", to: "lending", label: "check out", status: "new" },
      { from: "web", to: "lending", label: "renew" },
      { from: "desk", to: "lending", status: "removed" },
      { from: "lending", to: "loans", status: "changed" },
      { from: "lending", to: "holds" },
      { from: "lending", to: "fines", status: "new" },
      { from: "loans", to: "db", label: "save loan", status: "changed" },
      { from: "holds", to: "db" },
      { from: "fines", to: "db", label: "fine due", status: "new" },
      { from: "desk", to: "db", label: "read loans", status: "removed" },
    ],
  };
}

describe("a change map packed in area boxes", () => {
  it.each<Direction>(["down", "right"])("never runs lines of different statuses along one stretch between the boxes, %s", async (direction) => {
    // Going right, the boxes' padding and names take much of what packing saves: the picture is just no bigger than ELK's.
    const input = libraryChanges(direction);
    const doc = await packed(input, undefined, direction === "right" ? 1 : 0.9);

    expect(breaches(doc, input)).toEqual({});
    expect(blends(doc)).toEqual([]);
  });
});

/** A library's returns: the desk takes a book back and shelves it, and the mending room checks it in between, so the desk's box comes both before and after the mending room's. */
function bookReturns(direction: Direction) {
  return {
    type: "flow",
    direction,
    groupAreas: true,
    areas: [
      { id: "desk", label: "Returns desk" },
      { id: "mending", label: "Mending room" },
    ],
    nodes: [
      { id: "take", label: "Take the book back", shape: "start", area: "desk" },
      { id: "check", label: "Check for damage", shape: "step", area: "mending" },
      { id: "torn", label: "Torn pages?", shape: "decision", area: "mending" },
      { id: "tape", label: "Tape the pages", shape: "step", area: "mending" },
      { id: "shelve", label: "Put it back on the shelf", shape: "end", area: "desk" },
    ],
    edges: [
      { from: "take", to: "check" },
      { from: "check", to: "torn" },
      { from: "torn", to: "tape", label: "yes" },
      { from: "torn", to: "shelve", label: "no" },
      { from: "tape", to: "shelve" },
    ],
  };
}

/** A gift shop's classes: a voucher in the extras box is a kind of product, and a gift card in the core box a kind of voucher, so each box holds a parent of the other's. */
function giftShop(direction: Direction) {
  return {
    type: "class",
    direction,
    groupAreas: true,
    areas: [
      { id: "core", label: "Core" },
      { id: "extras", label: "Extras" },
    ],
    nodes: [
      { id: "product", label: "Product", abstract: true, area: "core", properties: [{ text: "price: Pence" }] },
      { id: "giftCard", label: "GiftCard", area: "core", properties: [{ text: "design: string" }] },
      { id: "voucher", label: "Voucher", area: "extras", properties: [{ text: "code: string" }] },
      { id: "wrapping", label: "Wrapping", area: "extras", properties: [{ text: "colour: string" }] },
    ],
    edges: [
      { from: "voucher", to: "product", kind: "inherits" },
      { from: "giftCard", to: "voucher", kind: "inherits" },
      { from: "wrapping", to: "product", kind: "inherits" },
    ],
  };
}

/**
 * Two boxes whose lines along the flow need each of them both before and
 * after the other: ELK runs one of those lines back, and the compact
 * layout keeps them all in order by putting the boxes side by side.
 */
describe("area boxes that lines along the flow need both before and after each other", () => {
  it.each([
    ["a flowchart", bookReturns, "desk", "mending"],
    ["a class diagram", giftShop, "core", "extras"],
  ] as const)("keep every line in order, the boxes side by side: %s", async (_name, diagram, a, b) => {
    for (const direction of ["down", "right"] as const) {
      const input = diagram(direction);
      const doc = await hardRulesDoc(input);

      expect(breaches(doc, input), direction).toEqual({});
      const boxes = areaBoxes(doc);
      const [first, second] = [boxes.find(({ id }) => id === a)!.box, boxes.find(({ id }) => id === b)!.box];
      expect(overlapsAlong(first, second, direction === "down" ? "x" : "y"), `${direction}: the boxes side by side across the flow`).toBe(false);
    }
  });
});

/**
 * A flowchart of plain steps in area boxes, written short: each node as
 * `id:area`, with `:place` for a placed card, and each edge as `from>to`.
 * With `start`, the first step is a start.
 */
function steps(direction: Direction, start: boolean, areas: readonly string[], nodes: readonly string[], edges: readonly string[]) {
  return {
    type: "flow",
    direction,
    groupAreas: true,
    areas: areas.map((id, i) => ({ id, label: `Area ${i}` })),
    nodes: nodes.map((node, i) => {
      const [id, area, place] = node.split(":");
      return { id: id!, label: `Step ${i}`, shape: start && i === 0 ? "start" : "step", area: area!, ...(place ? { place } : {}) };
    }),
    edges: edges.map((edge) => {
      const [from, to] = edge.split(">");
      return { from: from!, to: to! };
    }),
  };
}

/**
 * Flowcharts found by drawing random ones, whose boxes lines need both
 * before and after each other through many steps, so the order that steps
 * in each other's way in a box are kept in has to follow those lines too:
 * kept in the order ELK left them, the orders to keep went round in a
 * loop and the layout failed. Two have hints at the flow's ends and beside
 * it, which a row of things side by side keeps.
 */
describe("random flowcharts whose area boxes lines need both before and after each other", () => {
  it.each([
    [
      "no hints, down",
      steps(
        "down",
        true,
        ["a0", "a1"],
        ["n0:a0", "n1:a1", "n2:a1", "n3:a0", "n4:a0", "n5:a0", "n6:a0", "n7:a1", "n8:a0", "n9:a0", "n10:a0", "n11:a1"],
        ["n0>n1", "n1>n2", "n1>n3", "n1>n4", "n4>n5", "n0>n6", "n6>n7", "n2>n8", "n6>n9", "n6>n10", "n6>n11", "n5>n11", "n5>n6", "n2>n3"],
      ),
    ],
    [
      "no hints, down, starting in the second box",
      steps(
        "down",
        true,
        ["a0", "a1"],
        ["n0:a1", "n1:a1", "n2:a0", "n3:a0", "n4:a1", "n5:a1", "n6:a1", "n7:a1", "n8:a0", "n9:a1", "n10:a0", "n11:a1", "n12:a1"],
        ["n0>n1", "n1>n2", "n2>n3", "n2>n4", "n3>n5", "n0>n6", "n4>n7", "n6>n8", "n6>n9", "n3>n10", "n7>n11", "n10>n12", "n2>n6", "n4>n6", "n0>n9"],
      ),
    ],
    [
      "cards at the top and bottom of a box, down",
      steps(
        "down",
        false,
        ["a0", "a1"],
        ["n0:a0", "n1:a1", "n2:a0", "n3:a1:bottom", "n4:a0", "n5:a0", "n6:a0", "n7:a0", "n8:a1:bottom", "n9:a1:top"],
        ["n0>n1", "n0>n2", "n1>n3", "n1>n4", "n2>n5", "n5>n6", "n1>n7", "n5>n8", "n2>n9"],
      ),
    ],
    [
      "cards at the left and right of boxes, right",
      steps(
        "right",
        false,
        ["a0", "a1", "a2"],
        ["n0:a0", "n1:a1:right", "n2:a2:left", "n3:a0", "n4:a1", "n5:a2", "n6:a0", "n7:a2:left"],
        ["n0>n1", "n1>n2", "n0>n3", "n3>n4", "n1>n5", "n2>n6", "n4>n7", "n4>n5"],
      ),
    ],
  ])("draw, keeping every hard rule, every line in order among them, and every hint: %s", async (_name, input) => {
    const doc = await hardRulesDoc(input);

    expect(breaches(doc, input)).toEqual({});
    expect(allPlaceBreaches(doc, input)).toEqual([]);
  });
});
