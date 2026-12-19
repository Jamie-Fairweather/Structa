import { describe, expect, it, vi } from "vitest";
import { render } from "../src/index";
import { packed, type Direction } from "./helpers/compact";
import { problems, rejection } from "./helpers/errors";
import { HARD_RULES, hardRulesDoc } from "./helpers/hard-rules";
import { allPlaceBreaches, nextToBreaches, type Side } from "./helpers/places";
import { svgDoc } from "./helpers/svg";

// ELK is watched at its loader, so `packed` can check each picture against ELK's own arrangement.
vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));

/**
 * Cards placed next to another with "place": { "below": "<id>" }, or
 * above, left or right. The card sits on that side of the other, the two
 * overlapping across it, with nothing between them. Hints that can't hold
 * are refused, naming the cards and how to fix them.
 */

type Node = { readonly id: string; readonly place?: unknown; readonly area?: string } & Record<string, unknown>;
type Diagram = { readonly type: string; readonly nodes: readonly Node[]; readonly edges: readonly object[] } & Record<string, unknown>;

/**
 * The sides a diagram's hints use, going `direction`: `along` puts a card
 * after another along the flow and `back` before it; `beside` and `across`
 * put it beside the other, one way across the flow and the other.
 */
function sidesFor(direction: Direction): { along: Side; back: Side; beside: Side; across: Side } {
  return direction === "down" ? { along: "below", back: "above", beside: "right", across: "left" } : { along: "right", back: "left", beside: "below", across: "above" };
}

/** A seed library's system: kiosks and a website, the lending services behind them, and the stores they keep. */
function seedLibrary(direction: Direction, groupAreas: boolean): Diagram {
  const { along, beside, across } = sidesFor(direction);
  return {
    type: "architecture",
    direction,
    groupAreas,
    areas: [
      { id: "visitors", label: "Visitors" },
      { id: "lending", label: "Lending" },
      { id: "stores", label: "Stores" },
    ],
    nodes: [
      { id: "kiosk", label: "Library kiosk", kind: "ui", area: "visitors" },
      { id: "web", label: "Seed website", kind: "ui", area: "visitors", place: { [beside]: "kiosk" } },
      { id: "api", label: "Lending API", kind: "api", area: "lending" },
      { id: "loans", label: "Seed loans", kind: "service", area: "lending" },
      { id: "seeds", label: "Seed catalogue", kind: "service", area: "lending", place: { [beside]: "loans" } },
      { id: "mail", label: "Reminder emails", kind: "external", area: "lending", place: { [along]: "loans" } },
      { id: "db", label: "Loan records", kind: "database", area: "stores", place: direction === "down" ? "bottom" : "right" },
      { id: "photos", label: "Seed photos", kind: "database", area: "stores", place: { [across]: "db" } },
    ],
    edges: [
      { from: "kiosk", to: "api", label: "borrow seeds" },
      { from: "web", to: "api" },
      { from: "api", to: "loans" },
      { from: "api", to: "seeds" },
      { from: "loans", to: "mail", label: "remind" },
      { from: "loans", to: "db" },
      { from: "seeds", to: "db" },
      { from: "seeds", to: "photos" },
    ],
  };
}

/** A garden shed's classes: kinds of tool under one parent, and the shed that holds them, with its padlock and key. */
function gardenShed(direction: Direction, groupAreas: boolean): Diagram {
  const { along, beside } = sidesFor(direction);
  return {
    type: "class",
    direction,
    groupAreas,
    areas: [
      { id: "tools", label: "Tools" },
      { id: "yard", label: "Yard" },
    ],
    nodes: [
      { id: "tool", label: "Tool", abstract: true, area: "tools", properties: [{ text: "weight: int" }], place: direction === "down" ? "top" : "left" },
      { id: "spade", label: "Spade", area: "tools", properties: [{ text: "blade: string" }] },
      { id: "rake", label: "Rake", area: "tools", properties: [{ text: "tines: int" }], place: { [beside]: "spade" } },
      { id: "hoe", label: "Hoe", area: "tools", properties: [{ text: "edge: string" }], place: { [beside]: "rake" } },
      { id: "shed", label: "Shed", area: "yard", properties: [{ text: "door: string" }] },
      { id: "lock", label: "Padlock", area: "yard", properties: [{ text: "code: string" }], place: { [along]: "shed" } },
      { id: "key", label: "Key", area: "yard", properties: [{ text: "cut: string" }], place: { [beside]: "lock" } },
    ],
    edges: [
      { from: "spade", to: "tool", kind: "inherits" },
      { from: "rake", to: "tool", kind: "inherits" },
      { from: "hoe", to: "tool", kind: "inherits" },
      { from: "shed", to: "tool", kind: "aggregation" },
      { from: "shed", to: "lock", kind: "composition" },
      { from: "lock", to: "key", kind: "association" },
    ],
  };
}

/** Cleaning a garden pond: drain it, net and skim it, scrub and refill it until the water's clear. */
function pondCleaning(direction: Direction, groupAreas: boolean): Diagram {
  const { along, beside, across } = sidesFor(direction);
  return {
    type: "flow",
    direction,
    groupAreas,
    areas: [
      { id: "gate", label: "Gate" },
      { id: "pond", label: "Pond" },
    ],
    nodes: [
      { id: "open", label: "Open the pond gate", shape: "start", area: "gate" },
      { id: "drain", label: "Drain the pond", shape: "step", area: "pond" },
      { id: "net", label: "Net the leaves", shape: "step", area: "pond" },
      { id: "skim", label: "Skim the algae", shape: "step", area: "pond", place: { [beside]: "net" } },
      { id: "frogs", label: "Look out for frogs", shape: "note", about: "net" },
      { id: "scrub", label: "Scrub the liner", shape: "step", area: "pond" },
      { id: "refill", label: "Refill with rainwater", shape: "step", area: "pond", place: { [along]: "scrub" } },
      { id: "clear", label: "Water clear?", shape: "decision", area: "pond" },
      { id: "close", label: "Close the gate", shape: "end", area: "gate", place: direction === "down" ? "bottom" : "right" },
      { id: "waders", label: "Wear waders", shape: "note", area: "pond", place: { [across]: "drain" } },
    ],
    edges: [
      { from: "open", to: "drain" },
      { from: "drain", to: "net" },
      { from: "drain", to: "skim" },
      { from: "net", to: "scrub" },
      { from: "skim", to: "scrub" },
      { from: "scrub", to: "refill" },
      { from: "refill", to: "clear" },
      { from: "clear", to: "scrub", label: "no" },
      { from: "clear", to: "close", label: "yes" },
    ],
  };
}

/** An allotment society's tables: plot holders, their plots, payments and the waiting list, and the sheds and their keys. */
function allotments(direction: Direction, groupAreas: boolean): Diagram {
  const { beside, back } = sidesFor(direction);
  const pk = { name: "id", type: "uuid", pk: true };
  const fk = (name: string) => ({ name, type: "uuid", fk: true });
  const table = (id: string, area: string, columns: readonly object[], place?: unknown) => ({ id, label: id, area, columns: [pk, ...columns], ...(place ? { place } : {}) });
  const edge = (from: string, column: string, to: string) => ({ from, to, fromColumn: column, toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "one" });
  return {
    type: "er",
    direction,
    groupAreas,
    areas: [
      { id: "site", label: "Site" },
      { id: "store", label: "Store" },
    ],
    nodes: [
      table("holders", "site", [{ name: "name", type: "text" }], direction === "down" ? "bottom" : "right"),
      table("plots", "site", [fk("holder_id"), { name: "size", type: "int" }]),
      table("payments", "site", [fk("holder_id"), { name: "pence", type: "int" }], { [beside]: "plots" }),
      table("waitlist", "site", [fk("holder_id"), { name: "since", type: "date" }], { [beside]: "payments" }),
      table("sheds", "store", [fk("plot_id"), { name: "colour", type: "text" }]),
      table("keys", "store", [fk("shed_id"), { name: "cut", type: "text" }], { [back]: "sheds" }),
    ],
    edges: [edge("plots", "holder_id", "holders"), edge("payments", "holder_id", "holders"), edge("waitlist", "holder_id", "holders"), edge("sheds", "plot_id", "plots"), edge("keys", "shed_id", "sheds")],
  };
}

/** `input` with no "place" on any node. */
function unplaced(input: Diagram): Diagram {
  return { ...input, nodes: input.nodes.map(({ place: _, ...node }) => node as Node) };
}

const DIAGRAMS = { architecture: seedLibrary, class: gardenShed, flow: pondCleaning, er: allotments };
const WAYS = (["down", "right"] as const).flatMap((direction) => [false, true].map((groupAreas) => ({ direction, groupAreas, boxes: groupAreas ? "boxes" : "tags" })));

/**
 * How much room a picture may take beside ELK's arrangement, where it's
 * more than the tenth less `packed` asks by default. ELK doesn't keep the
 * hints, so a picture that does can take more room than ELK's: going right
 * the flowchart's skimming and netting sit one above the other, and its
 * notes beside them, so the picture is taller than ELK's long row; and the
 * seed library's loan records, at the right edge with the photos beside
 * them, end up below the column of cards ELK put them in.
 */
const ROOM: Record<string, number> = {
  "architecture right tags": 1.45,
  "architecture right boxes": 1.6,
  "flow down boxes": 1,
  "flow right tags": 1.6,
  "flow right boxes": 1.1,
  "er down tags": 0.95,
  "er down boxes": 0.95,
  "er right tags": 1.1,
  "er right boxes": 1.1,
};

describe.each(Object.entries(DIAGRAMS))("a %s diagram's cards placed next to others", (type, diagram) => {
  it.each(WAYS)("sit next to them, packed, going $direction with areas as $boxes", async ({ direction, groupAreas, boxes }) => {
    const input = diagram(direction, groupAreas);
    const doc = await packed(input, hardRulesDoc, ROOM[`${type} ${direction} ${boxes}`]);

    expect(input.nodes.filter((node) => typeof node.place === "object").length, "several next-to hints on one diagram").toBeGreaterThan(1);
    expect(input.nodes.some((node) => typeof node.place === "string"), "an edge hint beside them").toBe(true);
    expect(allPlaceBreaches(doc, input)).toEqual([]);
    for (const rule of HARD_RULES) expect(rule.breaches(doc), rule.name).toEqual([]);
  });

  it.each(["down", "right"] as const)("sit elsewhere without their hints, going %s, so the hints moved them", async (direction) => {
    const input = diagram(direction, false);

    expect(allPlaceBreaches(await svgDoc(unplaced(input)), input)).not.toEqual([]);
  });
});

/** A bike hire's services, `nodes` and `edges` with anything else the diagram has. */
function hire(nodes: readonly Node[], edges: readonly object[] = [], more: object = {}): Diagram {
  return { type: "architecture", nodes, edges, ...more };
}

/** A service called `id`, with anything more it has. */
function service(id: string, more: object = {}): Node {
  return { id, label: id, kind: "service", ...more };
}

/** The usual gap between two cards, measured between their outlines. */
const USUAL_GAP = 56;

/** A line from `from` to `to`. */
const line = (from: string, to: string) => ({ from, to });

describe("a card's hint to sit next to another", () => {
  it("is refused when it names no card, or the card itself", async () => {
    expect(await problems(hire([service("dock"), service("app", { place: { below: "depot" } }), service("rides", { place: { right: "rides" } })]))).toEqual([
      { path: "nodes[1].place.below", message: 'no node with id "depot"', hint: "use the id of one of the nodes" },
      { path: "nodes[2].place", message: 'can\'t put "rides" right of itself', hint: 'name another card, or remove "place"' },
    ]);
  });

  it("is refused with no side, two sides, another field, or something that isn't an id", async () => {
    const input = hire([
      service("dock"),
      service("app", { place: {} }),
      service("rides", { place: { above: "dock", left: "dock" } }),
      service("bikes", { place: { beside: "dock" } }),
      service("repairs", { place: { below: 3 } }),
      service("tills", { place: "near" }),
    ]);

    expect(await problems(input)).toEqual([
      { path: "nodes[1].place", message: 'must have one of "above", "below", "left" or "right"', hint: 'give just one, such as {"above": "<id>"}' },
      { path: "nodes[2].place", message: 'has "above" and "left", but can have only one of them', hint: "keep just one" },
      { path: "nodes[3].place.beside", message: 'unknown field "beside"', hint: "allowed fields: above, below, left, right" },
      { path: "nodes[3].place", message: 'must have one of "above", "below", "left" or "right"', hint: 'give just one, such as {"above": "<id>"}' },
      { path: "nodes[4].place.below", message: "must be a node id", hint: "use the id of one of the nodes" },
      { path: "nodes[5].place", message: '"near" is not a valid place', hint: 'use "top", "bottom", "left" or "right", or {"below": "<id>"} to put it next to another card' },
    ]);
  });

  it("is refused when the lines put the two cards the other way round along the flow, directly or through other cards", async () => {
    const direct = hire([service("dock"), service("app", { place: { above: "dock" } })], [line("dock", "app")]);
    const through = hire([service("dock"), service("rides"), service("app", { place: { above: "dock" } })], [line("dock", "rides"), line("rides", "app")]);

    expect(await problems(direct)).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "app" above "dock": edges[0] puts "dock" above "app"', hint: 'remove "place": lines along the flow keep their order, so "dock" stays above "app"' },
    ]);
    expect(await problems(through)).toEqual([
      {
        path: "nodes[2].place",
        message: 'can\'t put "app" above "dock": "dock" is above "app" along the lines, through edges[0] and edges[1]',
        hint: 'remove "place": lines along the flow keep their order, so "dock" stays above "app"',
      },
    ]);
  });

  it("is refused when the lines lead from one card through another to the second, which would have to sit between them", async () => {
    const input = hire([service("dock"), service("rides"), service("app", { place: { below: "dock" } })], [line("dock", "rides"), line("rides", "app")]);

    expect(await problems(input)).toEqual([
      { path: "nodes[2].place", message: 'can\'t put "app" below "dock": "rides" comes between them along the lines, through edges[0] and edges[1]', hint: 'put "app" below "rides" instead, or remove "place"' },
    ]);
  });

  it("is refused across the flow when the lines put one card before the other, going down and going right", async () => {
    const input = (direction: Direction, side: Side) => hire([service("dock"), service("app", { place: { [side]: "dock" } })], [line("dock", "app")], { direction });

    expect(await problems(input("down", "right"))).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "app" right of "dock": edges[0] puts "dock" above "app", so they can\'t sit side by side', hint: 'put "app" below "dock" instead: lines along the flow keep their order' },
    ]);
    expect(await problems(input("right", "above"))).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "app" above "dock": edges[0] puts "dock" left of "app", so they can\'t sit side by side', hint: 'put "app" right of "dock" instead: lines along the flow keep their order' },
    ]);
  });

  it("keeps the two cards the usual gap apart, wider for a label on a line between them", async () => {
    const input = (label?: string) => hire([service("dock"), service("rides"), service("app", { place: { below: "dock" } })], [line("rides", "dock"), { ...line("dock", "app"), ...(label ? { label } : {}) }]);
    const plain = await hardRulesDoc(input());
    const labelled = await hardRulesDoc(input("unlock a bike for the rider"));

    expect(nextToBreaches(plain, "app", "below", "dock", USUAL_GAP)).toEqual([]);
    expect(nextToBreaches(labelled, "app", "below", "dock", USUAL_GAP)).not.toEqual([]);
    expect(nextToBreaches(labelled, "app", "below", "dock")).toEqual([]);
  });

  it("holds against lines round a loop, which may run back", async () => {
    const input = hire([service("dock"), service("app", { place: { above: "dock" } })], [line("dock", "app"), line("app", "dock")]);

    expect(nextToBreaches(await hardRulesDoc(input), "app", "above", "dock")).toEqual([]);
  });

  it("holds across the flow in a class diagram between cards an association joins, which it doesn't order, but not a parent and child", async () => {
    const tools = (kind: string) => ({ type: "class", nodes: [{ id: "tool", label: "Tool" }, { id: "rake", label: "Rake", place: { right: "tool" } }], edges: [{ from: "rake", to: "tool", kind }] });

    expect(await problems(tools("inherits"))).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "rake" right of "tool": edges[0] puts "tool" above "rake", so they can\'t sit side by side', hint: 'put "rake" below "tool" instead: lines along the flow keep their order' },
    ]);
    expect(nextToBreaches(await hardRulesDoc(tools("association")), "rake", "right", "tool")).toEqual([]);
  });

  it("is refused when another hint already holds that side of either card", async () => {
    const same = hire([service("dock"), service("app", { place: { below: "dock" } }), service("rides", { place: { below: "dock" } })]);
    const opposite = hire([service("dock"), service("rides", { place: { below: "app" } }), service("app", { place: { above: "dock" } })]);

    expect(await problems(same)).toEqual([
      { path: "nodes[2].place", message: 'can\'t put "rides" below "dock": "app" is already below "dock"', hint: 'put "rides" below "app" instead, or on another side of "dock"' },
    ]);
    expect(await problems(opposite)).toEqual([
      { path: "nodes[2].place", message: 'can\'t put "app" above "dock": "rides" is already below "app"', hint: 'put "app" on another side of "dock", or remove one of the two hints' },
    ]);
  });

  it("is refused when the hints go round in a loop, once, at the loop's first card", async () => {
    const two = hire([service("dock", { place: { below: "app" } }), service("app", { place: { below: "dock" } })]);
    const three = hire([service("dock", { place: { left: "app" } }), service("app", { place: { left: "rides" } }), service("rides", { place: { left: "dock" } })]);

    expect(await problems(two)).toEqual([
      { path: "nodes[0].place", message: 'can\'t put "dock" below "app": the hints go round in a loop: "dock" is below "app", "app" is below "dock"', hint: 'remove "place" from one of them' },
    ]);
    expect(await problems(three)).toEqual([
      {
        path: "nodes[0].place",
        message: 'can\'t put "dock" left of "app": the hints go round in a loop: "dock" is left of "app", "app" is left of "rides", "rides" is left of "dock"',
        hint: 'remove "place" from one of them',
      },
    ]);
  });

  it("is refused past a card placed at an edge, directly or next to a card next to it", async () => {
    const input = hire([service("dock", { place: "bottom" }), service("app", { place: { below: "dock" } }), service("rides", { place: { right: "dock" } }), service("bikes", { place: { below: "rides" } })]);

    expect(await problems(input)).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "app" below "dock": "dock" is placed at the bottom, so no card next to it can go further that way', hint: 'put "app" on another side of "dock", or remove "place" from "dock"' },
      {
        path: "nodes[3].place",
        message: 'can\'t put "bikes" below "rides": "rides" is next to "dock", which is placed at the bottom, so no card next to it can go further that way',
        hint: 'put "bikes" on another side of "rides", or remove "place" from "dock"',
      },
    ]);
  });

  it("is refused with groupAreas between cards in different area boxes, but holds with areas as tags", async () => {
    const input = (groupAreas: boolean) =>
      hire([service("dock", { area: "street" }), service("app", { area: "office", place: { right: "dock" } })], [], { groupAreas, areas: [{ id: "street", label: "Street" }, { id: "office", label: "Office" }] });

    expect(await problems(input(true))).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "app" right of "dock": with groupAreas they\'re in different boxes: "app" is in the area "office", "dock" in the area "street"', hint: 'put them in the same area, or remove "place"' },
    ]);
    expect(nextToBreaches(await hardRulesDoc(input(false)), "app", "right", "dock")).toEqual([]);
  });

  it("is refused next to a note about a shape, or on one, which sits beside its shape", async () => {
    const input = {
      type: "flow",
      nodes: [
        { id: "pump", label: "Pump the tyres", shape: "step" },
        { id: "psi", label: "Check the pressure", shape: "note", about: "pump" },
        { id: "oil", label: "Oil the chain", shape: "step", place: { right: "psi" } },
        { id: "rag", label: "Use a clean rag", shape: "note", about: "oil", place: { right: "pump" } },
      ],
      edges: [{ from: "pump", to: "oil" }],
    };

    expect(await problems(input)).toEqual([
      { path: "nodes[3].place", message: "a note about a shape sits beside it, so it can't be placed itself", hint: 'remove "place", or put it on "oil": its notes go with it' },
      { path: "nodes[2].place", message: 'can\'t put "oil" right of "psi": a note about a shape sits beside that shape', hint: 'put it right of "pump" instead' },
    ]);
  });

  it("reports every problem at once", async () => {
    const input = hire(
      [
        service("dock", { place: { below: "depot" } }),
        service("app", { place: { right: "app" } }),
        service("rides", { place: { below: "bikes" } }),
        service("bikes", { place: { below: "rides" } }),
        service("tills", { place: { above: "rides" } }),
      ],
      [line("rides", "tills")],
    );

    expect((await problems(input)).map(({ path }) => path)).toEqual(["nodes[0].place.below", "nodes[1].place", "nodes[2].place", "nodes[4].place"]);
  });

  it("fails the layout, naming the card, when the cards next to the same cards leave it no room", async () => {
    // "bikes" right of "app" and "tills" below "rides" would both sit below and right of "dock".
    const input = hire([
      service("dock"),
      service("app", { place: { below: "dock" } }),
      service("rides", { place: { right: "dock" } }),
      service("bikes", { place: { right: "app" } }),
      service("tills", { place: { below: "rides" } }),
    ]);

    const error = await rejection(render(input));
    expect(error.code).toBe("LAYOUT_FAILED");
    expect(error.problems.map(({ path }) => path)).toEqual([expect.stringMatching(/^nodes\[[34]\]\.place$/)]);
  });
});
