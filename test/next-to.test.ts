import { readFileSync } from "node:fs";
import type { Document } from "@xmldom/xmldom";
import { describe, expect, it, vi } from "vitest";
import { render, StructaError } from "../src/index";
import { before, packed, type Direction } from "./helpers/compact";
import { problems } from "./helpers/errors";
import { elkRuns } from "./helpers/elk";
import { HARD_RULES, hardRulesDoc } from "./helpers/hard-rules";
import { allPlaceBreaches, drawsKeepingAll, nextToBreaches, service, services, unplaced, type Diagram, type Side } from "./helpers/places";
import { lineGeometry, lines, svgDoc } from "./helpers/svg";

// ELK is watched at its loader, so `packed` can check each picture against ELK's own arrangement.
vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));

/**
 * Cards placed next to another with "place": { "below": "<id>" }, or
 * above, left or right. The card sits on that side of the other, the two
 * overlapping across it, with nothing between them. Hints that can't hold
 * are refused, naming the cards and how to fix them.
 */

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

/**
 * The lines of `input` that keep their cards in order along the flow, each
 * as its two cards, the first first: in a class diagram the inherits and
 * implements lines, parent first, and in the others every line but the
 * pond cleaning's loop back from the water check to the scrubbing. With
 * area boxes, the line from the water check to closing the gate, placed
 * at the end in the gate's box, is left out too: the layout of edge hints
 * in area boxes runs it back with no card placed next to another at all.
 */
function forward(input: Diagram): (readonly [string, string])[] {
  const edges = input.edges as readonly { from: string; to: string; kind?: string }[];
  if (input.type === "class") return edges.flatMap(({ from, to, kind }) => (kind === "inherits" || kind === "implements" ? [[to, from] as const] : []));
  const back = (from: string, to: string) => (from === "clear" && to === "scrub") || (input.groupAreas === true && from === "clear" && to === "close");
  return edges.flatMap(({ from, to }) => (back(from, to) ? [] : [[from, to] as const]));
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
    for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
    for (const [first, then] of forward(input)) expect(before(doc, first, then, direction), `${first} before ${then}`).toBe(true);
  });

  it.each(["down", "right"] as const)("sit elsewhere without their hints, going %s, so the hints moved them", async (direction) => {
    const input = diagram(direction, false);

    expect(allPlaceBreaches(await svgDoc(unplaced(input)), input)).not.toEqual([]);
  });
});

/** The usual gap between two cards, measured between their outlines. */
const USUAL_GAP = 56;

/** A line from `from` to `to`. */
const line = (from: string, to: string) => ({ from, to });

describe("a card's hint to sit next to another", () => {
  it("is refused when it names no card, or the card itself", async () => {
    expect(await problems(services([service("dock"), service("app", { place: { below: "depot" } }), service("rides", { place: { right: "rides" } })]))).toEqual([
      { path: "nodes[1].place.below", message: 'no node with id "depot"', hint: "use the id of one of the nodes" },
      { path: "nodes[2].place", message: 'can\'t put "rides" right of itself', hint: 'name another card, or remove "place"' },
    ]);
  });

  it("is refused with no side, two sides, another field, or something that isn't an id", async () => {
    const input = services([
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
    const direct = services([service("dock"), service("app", { place: { above: "dock" } })], [line("dock", "app")]);
    const through = services([service("dock"), service("rides"), service("app", { place: { above: "dock" } })], [line("dock", "rides"), line("rides", "app")]);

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
    const input = services([service("dock"), service("rides"), service("app", { place: { below: "dock" } })], [line("dock", "rides"), line("rides", "app")]);

    expect(await problems(input)).toEqual([
      { path: "nodes[2].place", message: 'can\'t put "app" below "dock": "rides" comes between them along the lines, through edges[0] and edges[1]', hint: 'put "app" below "rides" instead, or remove "place"' },
    ]);
  });

  it("is refused across the flow when the lines put one card before the other, going down and going right", async () => {
    const input = (direction: Direction, side: Side) => services([service("dock"), service("app", { place: { [side]: "dock" } })], [line("dock", "app")], { direction });

    expect(await problems(input("down", "right"))).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "app" right of "dock": edges[0] puts "dock" above "app", so they can\'t sit side by side', hint: 'put "app" below "dock" instead: lines along the flow keep their order' },
    ]);
    expect(await problems(input("right", "above"))).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "app" above "dock": edges[0] puts "dock" left of "app", so they can\'t sit side by side', hint: 'put "app" right of "dock" instead: lines along the flow keep their order' },
    ]);
  });

  it("is refused when the lines and the hints before it put the two cards out of line, through the cards next to them", async () => {
    // Each hint holds against the lines on its own, but not with another hint.
    const besideTheFirst = services([service("dock"), service("app", { place: { below: "dock" } }), service("rides", { place: { right: "dock" } })], [line("app", "rides")]);
    const besideTheSecond = services([service("dock"), service("app", { place: { below: "dock" } }), service("rides", { place: { right: "app" } })], [line("rides", "dock")]);

    expect(await problems(besideTheFirst)).toEqual([
      {
        path: "nodes[2].place",
        message: 'can\'t put "rides" right of "dock": the lines and hints already put "rides" below "dock": "app" is below "dock" and edges[0] puts "app" above "rides"',
        hint: 'remove "place", or another hint it names: lines along the flow keep their order',
      },
    ]);
    expect(await problems(besideTheSecond)).toEqual([
      {
        path: "nodes[2].place",
        message: 'can\'t put "rides" right of "app": the lines and hints already put "rides" above "app": edges[0] puts "rides" above "dock" and "app" is below "dock"',
        hint: 'remove "place", or another hint it names: lines along the flow keep their order',
      },
    ]);
  });

  it("is refused when it and a hint between two other cards can't both hold beside the lines, going down and going right", async () => {
    // Going down, "dock" sits beside "app" and "bikes" beside "rides", but the lines lead from "dock" to "rides" and from "bikes" through "tills" to "app".
    const twoPairs = services(
      [service("dock", { place: { right: "app" } }), service("rides"), service("bikes", { place: { right: "rides" } }), service("tills"), service("app")],
      [line("dock", "rides"), line("bikes", "tills"), line("tills", "app")],
    );
    const goingRight = services([service("dock", { place: { left: "rides" } }), service("rides"), service("app", { place: { above: "dock" } })], [line("rides", "app")], { direction: "right" });

    expect(await problems(twoPairs)).toEqual([
      {
        path: "nodes[2].place",
        message:
          'can\'t put "bikes" right of "rides": the lines and hints already put "bikes" above "rides": edges[1] puts "bikes" above "tills", edges[2] puts "tills" above "app", "dock" is right of "app" and edges[0] puts "dock" above "rides"',
        hint: 'remove "place", or another hint it names: lines along the flow keep their order',
      },
    ]);
    expect(await problems(goingRight)).toEqual([
      {
        path: "nodes[2].place",
        message: 'can\'t put "app" above "dock": the lines and hints already put "app" right of "dock": "dock" is left of "rides" and edges[0] puts "rides" left of "app"',
        hint: 'remove "place", or another hint it names: lines along the flow keep their order',
      },
    ]);
  });

  it("is refused when the lines and the other hints put a card between two cards next to each other along the flow", async () => {
    const input = services(
      [service("dock"), service("rides"), service("bikes", { place: { right: "rides" } }), service("app", { place: { above: "rides" } }), service("tills", { place: { below: "dock" } })],
      [line("dock", "app"), line("bikes", "tills")],
    );

    expect(await problems(input)).toEqual([
      {
        path: "nodes[4].place",
        message:
          'can\'t put "tills" below "dock": the lines and hints already put "tills" more than one card below "dock": edges[0] puts "dock" above "app", "app" is above "rides", "bikes" is right of "rides" and edges[1] puts "bikes" above "tills"',
        hint: 'remove "place", or another hint it names: lines along the flow keep their order',
      },
    ]);
  });

  it("is refused beside a card placed at the end of the flow with a line out of it, or at the start with a line into it", async () => {
    const atBottom = services([service("dock", { place: "bottom" }), service("app", { place: { right: "dock" } }), service("rides")], [line("app", "rides")]);
    const atTop = services([service("dock", { place: "top" }), service("app", { place: { right: "dock" } }), service("rides")], [line("rides", "app")]);

    expect(await problems(atBottom)).toEqual([
      {
        path: "nodes[1].place",
        message: 'can\'t put "app" right of "dock": the lines and hints already put "app" above "dock": edges[0] puts "app" above "rides" and "dock" is placed at the bottom',
        hint: 'remove "place", or another hint it names: lines along the flow keep their order',
      },
    ]);
    expect(await problems(atTop)).toEqual([
      {
        path: "nodes[1].place",
        message: 'can\'t put "app" right of "dock": the lines and hints already put "app" below "dock": "dock" is placed at the top and edges[0] puts "rides" above "app"',
        hint: 'remove "place", or another hint it names: lines along the flow keep their order',
      },
    ]);
  });

  it("holds beside a card placed at the end of its area's box with a line out to a card in another box, in order", async () => {
    const input = services(
      [service("dock", { area: "street", place: "bottom" }), service("app", { area: "street", place: { right: "dock" } }), service("rides", { area: "office" })],
      [line("app", "rides")],
      { groupAreas: true, areas: [{ id: "street", label: "Street" }, { id: "office", label: "Office" }] },
    );
    const doc = await hardRulesDoc(input);

    expect(allPlaceBreaches(doc, input)).toEqual([]);
    expect(before(doc, "app", "rides", "down")).toBe(true);
  });

  describe("with area boxes, each moving as one block", () => {
    const BEDS = { groupAreas: true, areas: [{ id: "beds", label: "Beds" }] };
    /** The garden gate leads into the beds at the carrots, and out of them from the beans to the path, which has `place`. */
    const garden = (path: object, more: object = {}) =>
      services([service("gate"), service("carrots", { area: "beds" }), service("beans", { area: "beds" }), service("path", { place: path })], [line("gate", "carrots"), line("beans", "path")], { ...BEDS, ...more });

    it("holds next to a card along the flow when the lines lead from it into a box and out of the box to the other, the box beside the two", async () => {
      // Nothing in the beds orders the beans and the carrots, so the layout puts the beans first, level with the gate, and the carrots level with the path.
      await drawsKeepingAll(garden({ below: "gate" }));
      await drawsKeepingAll(garden({ right: "gate" }, { direction: "right" }));
    });

    it("holds when something in the box puts the card lines leave it from first, so the box can sit beside the two cards", async () => {
      // A line from the beans to the carrots inside the beds, going down; a hint putting the carrots below or right of the beans.
      const byLine = services(
        [service("gate"), service("carrots", { area: "beds" }), service("beans", { area: "beds" }), service("path", { place: { below: "gate" } })],
        [line("gate", "carrots"), line("beans", "path"), line("beans", "carrots")],
        BEDS,
      );
      const byHint = (direction: Direction) => {
        const { along } = sidesFor(direction);
        return services(
          [service("gate"), service("beans", { area: "beds" }), service("carrots", { area: "beds", place: { [along]: "beans" } }), service("path", { place: { [along]: "gate" } })],
          [line("gate", "carrots"), line("beans", "path")],
          { ...BEDS, direction },
        );
      };

      for (const input of [byLine, byHint("down"), byHint("right")]) await drawsKeepingAll(input);
    });

    it("holds in a flowchart whose lines lead from a step into a box and out of it to the step next to it, going down and going right", async () => {
      // Boiling leads into the prep box at seasoning, and washing leaves it for draining, which sits next to boiling.
      const kitchen = (direction: Direction): Diagram => ({
        type: "flow",
        direction,
        groupAreas: true,
        areas: [
          { id: "prep", label: "Prep" },
          { id: "serve", label: "Serve" },
        ],
        nodes: [
          { id: "wash", label: "Wash", shape: "step", area: "prep" },
          { id: "chop", label: "Chop", shape: "step", area: "prep" },
          { id: "boil", label: "Boil", shape: "step" },
          { id: "drain", label: "Drain", shape: "step", place: { [sidesFor(direction).along]: "boil" } },
          { id: "fry", label: "Fry", shape: "step", area: "prep" },
          { id: "plate", label: "Plate", shape: "step", area: "serve" },
          { id: "season", label: "Season", shape: "step", area: "prep" },
        ],
        edges: [line("wash", "drain"), line("chop", "fry"), line("boil", "season")],
      });

      await drawsKeepingAll(kitchen("down"));
      await drawsKeepingAll(kitchen("right"));
    });

    it("holds when the box has to put a card lines leave it from first, though nothing in it asks for that", async () => {
      // The trough sits above the paddock and feeds the barn, which the saddle leaves for the paddock: the saddle has to come before the feed.
      const input = services(
        [
          service("hay", { area: "barn" }),
          service("paddock"),
          service("feed", { area: "barn" }),
          service("saddle", { area: "barn" }),
          service("gate"),
          service("trough", { place: { above: "paddock" } }),
          service("stable", { area: "barn" }),
          service("field"),
        ],
        [line("hay", "stable"), line("gate", "paddock"), line("trough", "feed"), line("saddle", "paddock"), line("stable", "field"), line("paddock", "hay")],
        { groupAreas: true, areas: [{ id: "barn", label: "Barn" }] },
      );

      await drawsKeepingAll(input);
    });

    it("holds when a box reaches before and past two cards side by side across the flow", async () => {
      // Taking the order leads into the kitchen, and kneading leaves it to pay, which sits beside the order: the kitchen sits beside both.
      const input: Diagram = {
        type: "flow",
        groupAreas: true,
        areas: [{ id: "kitchen", label: "Kitchen" }],
        nodes: [
          { id: "order", label: "Order", shape: "step" },
          { id: "knead", label: "Knead", shape: "step", area: "kitchen" },
          { id: "pay", label: "Pay", shape: "step", place: { right: "order" } },
          { id: "rise", label: "Rise", shape: "step", area: "kitchen" },
          { id: "shape", label: "Shape", shape: "step", area: "kitchen", place: { left: "bake" } },
          { id: "bake", label: "Bake", shape: "step", area: "kitchen" },
        ],
        edges: [line("order", "shape"), line("knead", "rise"), line("knead", "pay"), line("rise", "bake")],
      };

      await drawsKeepingAll(input);
    });

    it("keeps two cards next to each other the usual gap apart where ELK drew them further apart", async () => {
      const input = services(
        [
          service("tools", { area: "shop" }),
          service("bikes", { area: "yard" }),
          service("bookings", { area: "desk" }),
          service("app"),
          service("kiosk", { place: { left: "app" } }),
          service("payments", { area: "desk" }),
          service("repairs", { area: "shop" }),
        ],
        [line("bikes", "bookings"), line("app", "bookings"), line("repairs", "kiosk"), line("bookings", "bikes"), line("payments", "app")],
        {
          groupAreas: true,
          areas: [
            { id: "shop", label: "Shop" },
            { id: "yard", label: "Yard" },
            { id: "desk", label: "Desk", parent: "shop" },
          ],
        },
      );

      const doc = await drawsKeepingAll(input);
      expect(nextToBreaches(doc, "kiosk", "left", "app", USUAL_GAP)).toEqual([]);
    });

    it("holds when the hints need one particular line round a loop to run back, whichever one ELK kept in order", async () => {
      // In the workshop, the pump's line round to the bell; in the library, the line from its reading room to the returns; in the garden, the pond's line to the roses.
      const workshop = services(
        [service("bell", { place: { above: "rack" } }), service("pump"), service("bench", { area: "workshop" }), service("rack"), service("lock"), service("vise", { area: "workshop" })],
        [line("lock", "bell"), line("rack", "pump"), line("bench", "rack"), line("pump", "lock"), line("pump", "vise")],
        { groupAreas: true, areas: [{ id: "workshop", label: "Workshop" }] },
      );
      const library = services(
        [
          service("desk", { area: "library" }),
          service("returns", { area: "library", place: { right: "desk" } }),
          service("atlas", { area: "maps" }),
          service("globe", { area: "reading" }),
          service("chart", { area: "maps" }),
          service("lamp", { area: "reading" }),
          service("compass", { area: "maps" }),
        ],
        [line("chart", "globe"), line("returns", "atlas"), line("compass", "desk"), line("lamp", "returns")],
        {
          direction: "right",
          groupAreas: true,
          areas: [
            { id: "library", label: "Library" },
            { id: "reading", label: "Reading room", parent: "library" },
            { id: "maps", label: "Map room", parent: "library" },
          ],
        },
      );
      const pond = services(
        [service("pond", { area: "garden" }), service("bench", { area: "garden", place: { left: "roses" } }), service("gate"), service("roses", { area: "garden" })],
        [line("bench", "pond"), line("roses", "gate"), line("gate", "pond"), line("pond", "roses")],
        { groupAreas: true, areas: [{ id: "garden", label: "Garden" }] },
      );

      for (const input of [workshop, library, pond]) await drawsKeepingAll(input);
    });

    it("holds next to a card along the flow when the lines put the card a box leaves from two cards before the one they come into it at, the box stretching to fit, going down and going right", async () => {
      // The gate leads to the beds through the shed, so the carrots are two cards past it, and the beans before the path: the beds stretch beside the gate, the path and the shed.
      const shed = (direction: Direction, groupAreas = true) =>
        services(
          [service("gate"), service("shed"), service("carrots", { area: "beds" }), service("beans", { area: "beds" }), service("path", { place: { [sidesFor(direction).along]: "gate" } })],
          [line("gate", "shed"), line("shed", "carrots"), line("beans", "path")],
          { ...BEDS, direction, groupAreas },
        );

      for (const input of [shed("down"), shed("right"), shed("down", false)]) await drawsKeepingAll(input);
    });

    it("is refused next to a card along the flow when something in the box puts the card lines leave it from level with the one they come into it at", async () => {
      const input = services(
        [service("gate"), service("carrots", { area: "beds" }), service("beans", { area: "beds", place: { right: "carrots" } }), service("path", { place: { below: "gate" } })],
        [line("gate", "carrots"), line("beans", "path")],
        BEDS,
      );

      expect(await problems(input)).toEqual([
        {
          path: "nodes[3].place",
          message:
            'can\'t put "path" below "gate": the lines and hints already put "path" more than one card below "gate": edges[0] puts "gate" above "carrots", "beans" is right of "carrots" and edges[1] puts "beans" above "path"',
          hint: 'remove "place", or another hint it names: lines along the flow keep their order',
        },
      ]);
    });

    it("holds beside a card across the flow when the lines lead from one into a box and out of it to the other, the box stretching beside both", async () => {
      // The beans come before the path and the carrots after the gate, beside it: the beds reach from a card before the two to one after them.
      await drawsKeepingAll(garden({ right: "gate" }));
    });

    it("holds when the hints before it put the card lines come into a box at further along, the box stretching to fit", async () => {
      // The shed sits right of the gate, and the path below the shed, so the carrots, past the hose, are two cards after the beans.
      const input = services(
        [service("gate"), service("shed", { place: { right: "gate" } }), service("hose"), service("carrots", { area: "beds" }), service("beans", { area: "beds" }), service("path", { place: { below: "shed" } })],
        [line("gate", "hose"), line("hose", "carrots"), line("beans", "path")],
        BEDS,
      );

      await drawsKeepingAll(input);
    });

    it("holds when lines join two boxes both ways and the hints need one particular line to run back", async () => {
      // The shed and the greenhouse are joined both ways, so one line between them runs back; the hints decide which.
      const areas = [
        { id: "shed", label: "Shed" },
        { id: "greenhouse", label: "Greenhouse" },
      ];
      const pair = services(
        [service("mower", { area: "shed" }), service("hose", { area: "shed", place: { below: "mower" } }), service("seeds", { area: "greenhouse" }), service("trays", { area: "greenhouse", place: { below: "seeds" } })],
        [line("mower", "seeds"), line("trays", "hose")],
        { groupAreas: true, areas },
      );
      const loop = services(
        [service("mower", { area: "shed" }), service("hose", { area: "shed" }), service("seeds", { area: "greenhouse" }), service("trays", { area: "greenhouse" }), service("rake", { area: "shed", place: { below: "hose" } })],
        [line("mower", "seeds"), line("trays", "hose"), line("seeds", "trays"), line("rake", "mower")],
        { groupAreas: true, areas },
      );

      for (const input of [pair, loop]) await drawsKeepingAll(input);
    });

    it("holds when lines come into and leave a box at several cards, weighed from one arrangement of the box", async () => {
      // In the yard the porch sits above the deck, which leads to the fish in the pond, and the porch leads to the lawn: the lawn comes in and leaves.
      const input = services(
        [
          service("apples", { area: "orchard" }),
          service("shop"),
          service("deck", { area: "yard" }),
          service("fish", { area: "pond" }),
          service("lawn", { area: "yard" }),
          service("porch", { area: "yard", place: { above: "deck" } }),
        ],
        [line("lawn", "shop"), line("shop", "deck"), line("porch", "shop"), line("apples", "fish"), line("deck", "fish"), line("apples", "lawn"), line("porch", "lawn")],
        {
          groupAreas: true,
          areas: [
            { id: "yard", label: "Yard" },
            { id: "pond", label: "Pond", parent: "yard" },
            { id: "orchard", label: "Orchard" },
          ],
        },
      );
      const doc = await hardRulesDoc(input);

      expect(nextToBreaches(doc, "porch", "above", "deck")).toEqual([]);
      for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
    });

    it("holds across the flow in a box joined to another both ways, which it's refused through with areas as tags", async () => {
      // The loans lead to the shelves and the shelves back to the returns: with boxes, one of those lines runs back.
      const library = (groupAreas: boolean) =>
        services(
          [service("loans", { area: "desk" }), service("returns", { area: "desk", place: { right: "loans" } }), service("shelves", { area: "stacks" }), service("atlas", { area: "stacks" })],
          [line("loans", "shelves"), line("shelves", "returns"), line("atlas", "loans")],
          {
            groupAreas,
            areas: [
              { id: "desk", label: "Desk" },
              { id: "stacks", label: "Stacks" },
            ],
          },
        );

      expect(await problems(library(false))).toEqual([
        {
          path: "nodes[1].place",
          message: 'can\'t put "returns" right of "loans": "loans" is above "returns" along the lines, through edges[0] and edges[1], so they can\'t sit side by side',
          hint: 'put "returns" below "loans" instead: lines along the flow keep their order',
        },
      ]);
      await drawsKeepingAll(library(true));
    });

    it("holds when the card lines leave a box from has a longer chain after it in the box than the card they come into it at", async () => {
      // The till leads on to the stockroom and the shelves inside the shop, yet comes two cards before the counter, beside the porch and the door.
      const shop = services(
        [
          service("shelves", { area: "shop" }),
          service("counter", { area: "shop" }),
          service("porch"),
          service("stock", { area: "shop" }),
          service("till", { area: "shop" }),
          service("door", { place: { below: "porch" } }),
          service("sign", { area: "shop" }),
        ],
        [line("stock", "shelves"), line("till", "door"), line("till", "stock"), line("porch", "counter")],
        { direction: "right", groupAreas: true, areas: [{ id: "shop", label: "Shop" }] },
      );
      // The yard's hose leads on through three more cards inside it, and comes two cards before the pump, beside the well and the tap.
      const yard = services(
        [service("well"), service("pump", { area: "yard" }), service("hose", { area: "yard" }), service("can", { area: "yard" }), service("tub", { area: "yard" }), service("pot", { area: "yard" }), service("tap", { place: { right: "well" } })],
        [line("well", "pump"), line("hose", "tap"), line("hose", "can"), line("can", "tub"), line("tub", "pot")],
        { groupAreas: true, areas: [{ id: "yard", label: "Yard" }] },
      );

      for (const input of [shop, yard]) await drawsKeepingAll(input);
    });

    it("holds when a line comes into two cards next to each other, the first placed at the top, at the card away from the edge", async () => {
      // The gate is at the top and the path below it; the shed's line comes into the path, and the path's line leads on into the barn.
      const input = (groupAreas: boolean) =>
        services(
          [service("rake", { area: "barn" }), service("shed", { area: "sheds" }), service("gate", { place: "top" }), service("path", { place: { below: "gate" } }), service("pond", { area: "ponds" })],
          [line("shed", "pond"), line("path", "rake"), line("shed", "path")],
          {
            groupAreas,
            areas: [
              { id: "barn", label: "Barn" },
              { id: "sheds", label: "Sheds" },
              { id: "ponds", label: "Ponds" },
            ],
          },
        );

      for (const groupAreas of [true, false]) await drawsKeepingAll(input(groupAreas));
    });

    it("holds when the card lines come into a box at is placed at its far edge, the box stretching past the card they leave it from, going down and going right", async () => {
      const edged = (direction: Direction) =>
        services(
          [service("gate"), service("carrots", { area: "beds", place: direction === "down" ? "bottom" : "right" }), service("beans", { area: "beds" }), service("path", { place: { [sidesFor(direction).along]: "gate" } })],
          [line("gate", "carrots"), line("beans", "path")],
          { ...BEDS, direction },
        );

      for (const direction of ["down", "right"] as const) await drawsKeepingAll(edged(direction));
    });

    it("holds across the flow beside a tall box whose cards nothing orders", async () => {
      // The hoe, the rake and the spade make the beds three cards tall; the beans come before the path, the carrots after the gate.
      const input = services(
        [
          service("gate"),
          service("carrots", { area: "beds" }),
          service("beans", { area: "beds" }),
          service("path", { place: { right: "gate" } }),
          service("hoe", { area: "beds" }),
          service("rake", { area: "beds" }),
          service("spade", { area: "beds" }),
        ],
        [line("gate", "carrots"), line("beans", "path"), line("hoe", "rake"), line("rake", "spade")],
        BEDS,
      );

      await drawsKeepingAll(input);
    });

    it("is refused when the lines round a loop of boxes can't all run back where the hints need them to", async () => {
      // Each line joining the coop and the pen would have to run back, round a loop through the cards outside them, yet one of the two has to run with the flow.
      const input = services(
        [
          service("hens", { area: "coop" }),
          service("eggs", { area: "coop" }),
          service("goats", { area: "pen" }),
          service("milk", { area: "pen" }),
          service("barrow"),
          service("bucket", { place: { right: "barrow" } }),
          service("crate"),
          service("churn", { place: { right: "crate" } }),
        ],
        [line("hens", "goats"), line("milk", "eggs"), line("goats", "barrow"), line("bucket", "hens"), line("eggs", "crate"), line("churn", "milk")],
        {
          groupAreas: true,
          areas: [
            { id: "coop", label: "Coop" },
            { id: "pen", label: "Pen" },
          ],
        },
      );

      expect(await problems(input)).toEqual([
        {
          path: "nodes[7].place",
          message:
            'can\'t put "churn" right of "crate": the lines round a loop can\'t all run back where they\'d need to: edges[0] puts "hens" above "goats", edges[2] puts "goats" above "barrow", "bucket" is right of "barrow" and edges[3] puts "bucket" above "hens"',
          hint: 'remove "place", or another hint it names: lines along the flow keep their order, and an area\'s box moves as one block',
        },
      ]);
      // Without the churn's hint, the coop's line to the pen runs back.
      await drawsKeepingAll({ ...input, nodes: input.nodes.map((node) => (node.id === "churn" ? service("churn") : node)) });
    });

    it("is refused as the stricter rules refuse it, never failing as a bug, when the layout can't fit a hint those rules refuse", async () => {
      const step = (id: string, more: object = {}) => ({ id, label: id[0]!.toUpperCase() + id.slice(1), shape: "step", ...more });
      // The shelf's box joins the table's both ways, so the validator lets a line round that loop run back, yet the layout finds no picture.
      const cups = {
        type: "flow",
        direction: "down",
        groupAreas: true,
        areas: [
          { id: "shelf", label: "Shelf" },
          { id: "table", label: "The long table by the window" },
        ],
        nodes: [step("kettle"), step("cups", { area: "shelf", place: { above: "saucers" } }), step("tray", { area: "table" }), step("saucers", { area: "shelf" })],
        edges: [line("kettle", "cups"), line("kettle", "tray"), line("tray", "saucers"), line("cups", "tray")],
      };

      expect(await problems(cups)).toEqual([
        {
          path: "nodes[1].place",
          message: 'can\'t put "cups" above "saucers": "tray" comes between them along the lines, through edges[3] and edges[2]',
          hint: 'put "cups" above "tray" instead, or remove "place"',
        },
      ]);
    });

    it("draws, rather than refusing, a hint the stricter rules refuse when the layout finds room for it", async () => {
      const step = (id: string, more: object = {}) => ({ id, label: id[0]!.toUpperCase() + id.slice(1), shape: "step", ...more });
      // The soil, outside the shed, comes between the seeds and the pots, each in the shed, going right: it sits outside the shed's box.
      const seeds = {
        type: "flow",
        direction: "right",
        groupAreas: true,
        areas: [{ id: "shed", label: "Shed" }],
        nodes: [
          step("seeds", { area: "shed", place: "top" }),
          step("soil"),
          step("pots", { area: "shed", place: { right: "seeds" } }),
          { id: "water", label: "Water daily", shape: "note", about: "pots" },
        ],
        edges: [line("seeds", "soil"), line("soil", "pots")],
      };
      // The gate, at the right of the yard, leads out of it and round to the pump, back in the yard: the line from the well runs back.
      const yard = {
        type: "flow",
        direction: "right",
        groupAreas: true,
        areas: [{ id: "yard", label: "Yard" }],
        nodes: [step("gate", { area: "yard", place: "right" }), step("lane"), step("hut", { area: "yard", place: { left: "gate" } }), step("pump", { area: "yard" }), step("well"), step("field")],
        edges: [line("gate", "lane"), line("hut", "pump"), line("field", "well"), line("well", "pump"), line("lane", "field")],
      };

      for (const input of [seeds, yard]) await drawsKeepingAll(input);
    });

    it("holds with a label on a line, going right, keeping ELK's own choice of the line round the box's loop that runs back", async () => {
      // The path leads back into the beds, so lines join them both ways; ELK runs one of them back, and that keeps the hint.
      const watered = services(
        [service("gate"), service("beans", { area: "beds" }), service("path", { place: { right: "gate" } }), service("carrots", { area: "beds" })],
        [line("gate", "carrots"), line("beans", "path"), { from: "path", to: "carrots", label: "waters" }],
        { ...BEDS, direction: "right" },
      );
      const kitchen: Diagram = {
        type: "flow",
        direction: "right",
        groupAreas: true,
        areas: [{ id: "kitchen", label: "Kitchen" }],
        nodes: [
          { id: "order", label: "Order", shape: "step" },
          { id: "knead", label: "Knead", shape: "step", area: "kitchen" },
          { id: "pay", label: "Pay", shape: "step", place: { right: "order" } },
          { id: "rise", label: "Rise", shape: "step", area: "kitchen" },
        ],
        edges: [line("order", "pay"), line("knead", "pay"), line("pay", "rise"), { from: "order", to: "rise", label: "reads from" }],
      };
      const peas = services(
        [service("gate"), service("carrots", { area: "beds" }), service("beans", { area: "beds" }), service("path", { place: { right: "gate" } }), service("peas", { area: "beds" })],
        [line("gate", "carrots"), line("beans", "path"), { from: "path", to: "peas", label: "waters" }],
        { ...BEDS, direction: "right" },
      );

      for (const input of [watered, kitchen, peas]) await drawsKeepingAll(input);
    });

    it("holds going down with cards next to each other inside a box and outside it, and with two boxes joined through cards next to each other", async () => {
      // The feed sits below the hay in the barn, the trough left of the gate outside it; the barrow and the bucket below it join the coop and the pen.
      const barn = services(
        [
          service("hay", { area: "barn" }),
          service("oats", { area: "barn" }),
          service("gate"),
          service("trough", { place: { left: "gate" } }),
          service("feed", { area: "barn", place: { below: "hay" } }),
          service("stable", { area: "barn" }),
          service("field", { area: "barn" }),
        ],
        [line("hay", "gate"), line("trough", "stable"), line("hay", "feed"), line("feed", "field"), line("gate", "stable")],
        { groupAreas: true, areas: [{ id: "barn", label: "Barn" }] },
      );
      const yard = services(
        [
          service("hens", { area: "coop" }),
          service("barrow"),
          service("bucket", { place: { below: "barrow" } }),
          service("goats", { area: "pen" }),
          service("milk", { area: "pen" }),
          service("crate"),
          service("eggs", { area: "coop" }),
        ],
        [line("milk", "crate"), line("bucket", "goats"), line("hens", "barrow"), line("crate", "eggs"), line("barrow", "bucket")],
        {
          groupAreas: true,
          areas: [
            { id: "pen", label: "Pen" },
            { id: "coop", label: "Coop" },
          ],
        },
      );

      for (const input of [barn, yard]) await drawsKeepingAll(input);
    });

    it("holds when the lines into and out of the box have labels, going right, the box stretching past them", async () => {
      const WATERS = "a fairly long label on this line that needs room";
      // The gate's line into the beds has a label; so do both lines of the second garden, into the beds and out of them.
      const labelled = (type: "flow" | "architecture", both: boolean): Diagram => {
        const card = (id: string, more: object = {}) => ({ id, label: id, ...(type === "flow" ? { shape: "step" } : { kind: "service" }), ...more });
        return {
          type,
          direction: "right",
          ...BEDS,
          nodes: [card("gate"), card("beans", { area: "beds" }), card("path", { place: { right: "gate" } }), card("carrots", { area: "beds" })],
          edges: [{ from: "gate", to: "carrots", label: both ? WATERS : "reads from" }, both ? { from: "beans", to: "path", label: WATERS } : line("beans", "path")],
        };
      };

      for (const type of ["flow", "architecture"] as const) for (const both of [false, true]) await drawsKeepingAll(labelled(type, both));
    });

    it("holds with a tall card elsewhere in the picture, the box stretching only as far as the cards beside it, going down and going right", async () => {
      // The steps r to v sit next to each other in a chain; the box's cards come in from r and s and go out to t and v. The note is tall, or a decision is.
      const chain = (direction: Direction, tall: object): Diagram => {
        const { along } = sidesFor(direction);
        const step = (id: string, more: object = {}) => ({ id, label: id.toUpperCase(), shape: "step", ...more });
        return {
          type: "flow",
          direction,
          groupAreas: true,
          areas: [{ id: "a", label: "Area A" }],
          nodes: [
            step("r"),
            step("q", { place: { [along]: "r" } }),
            step("t", { place: { [along]: "q" } }),
            step("s", { place: { [along]: "t" } }),
            step("u", { place: { [along]: "s" } }),
            step("v", { place: { [along]: "u" } }),
            step("x", { area: "a" }),
            step("e", { area: "a" }),
            { id: "z", ...tall },
          ],
          edges: [line("r", "x"), line("x", "t"), line("s", "e"), line("e", "v")],
        };
      };
      const LONG = { label: "A long unrelated step whose label wraps onto several lines of text so the card is tall and wide too", shape: "step" };
      const DECISION = { label: "Is it ready?", shape: "decision" };

      for (const direction of ["down", "right"] as const) for (const tall of [LONG, DECISION]) await drawsKeepingAll(chain(direction, tall));
    });

    it("holds when two cards next to each other are joined both ways by labelled lines, though ELK drew them further apart", async () => {
      const input: Diagram = {
        type: "flow",
        direction: "down",
        groupAreas: true,
        areas: [
          { id: "a0", label: "Area 0" },
          { id: "a1", label: "Area 1" },
        ],
        nodes: [
          { id: "n0", label: "Card 0", shape: "step", place: { below: "n3" } },
          { id: "n2", label: "Card 2", shape: "step", area: "a1" },
          { id: "n3", label: "Card 3", shape: "step" },
          { id: "n4", label: "Card 4", shape: "step", area: "a0" },
        ],
        edges: [line("n4", "n2"), { from: "n3", to: "n0", label: "a label on this line" }, line("n4", "n0"), line("n4", "n3"), { from: "n0", to: "n3", label: "a label on this line" }],
      };

      await drawsKeepingAll(input);
    });

    it("keeps ELK's own choice of the line round a loop of boxes that runs back, when that keeps every hint", async () => {
      // ELK runs back a line round the loop through the swaps box that keeps every hint, so it isn't laid out again to turn another round.
      const garden = { ...(JSON.parse(readFileSync("scripts/layout-fixtures/architecture-garden-swaps.json", "utf8")) as Diagram), groupAreas: true };
      const runs = async (input: Diagram) => {
        const before = elkRuns();
        await drawsKeepingAll(input);
        return elkRuns() - before;
      };

      expect(await runs(garden)).toBe(await runs(unplaced(garden)));
    });

    it("holds when the cards outside a box rise as many levels as those inside it but reach further, a card outside being long, going down and going right", async () => {
      // Inside the box, x leads through m1 and m2 to e; outside, x leads to the long step p, with q next to it and a line from q into e.
      const LONG = "This step has a very long label that wraps over several lines so the card is long along the flow";
      const chain = (direction: Direction): Diagram => {
        const step = (id: string, more: object = {}) => ({ id, label: id.toUpperCase(), shape: "step", ...more });
        return {
          type: "flow",
          direction,
          groupAreas: true,
          areas: [{ id: "a", label: "Box" }],
          nodes: [
            step("x", { area: "a" }),
            step("m1", { area: "a" }),
            step("m2", { area: "a" }),
            step("e", { area: "a" }),
            step("p", { label: LONG }),
            step("q", { label: LONG, place: { [sidesFor(direction).along]: "p" } }),
          ],
          edges: [line("x", "m1"), line("m1", "m2"), line("m2", "e"), line("x", "p"), line("q", "e")],
        };
      };

      for (const direction of ["down", "right"] as const) await drawsKeepingAll(chain(direction));
    });

    it("holds when two boxes joined through cards next to each other outside them both stretch beside the two", async () => {
      // Lines lead from c6 into box b, from b into box a, and out of a to c2, which c6 sits beside: the boxes together reach from before c2 to past c6.
      const input: Diagram = {
        type: "flow",
        direction: "down",
        groupAreas: true,
        areas: [
          { id: "a", label: "Area A" },
          { id: "b", label: "Area B" },
        ],
        nodes: [
          { id: "c1", label: "Card 1", shape: "step", area: "a" },
          { id: "c2", label: "Card 2", shape: "step" },
          { id: "c4", label: "Card 4", shape: "step", area: "b" },
          { id: "c5", label: "Card 5", shape: "step", area: "a" },
          { id: "c6", label: "Card 6", shape: "step", place: { right: "c2" } },
          { id: "c7", label: "Card 7", shape: "step", area: "b" },
        ],
        edges: [line("c6", "c7"), line("c4", "c5"), line("c1", "c2")],
      };

      await drawsKeepingAll(input);
    });

    it("draws as it would without its hints where ELK's picture keeps them, though packing finds none, its cards next to each other a little further apart", async () => {
      const input: Diagram = {
        type: "flow",
        direction: "down",
        groupAreas: true,
        areas: [{ id: "a0", label: "Area 0" }],
        nodes: [
          { id: "n0", label: "Card 0", area: "a0", shape: "decision" },
          { id: "n1", label: "Card 1", area: "a0", shape: "decision", place: { below: "n0" } },
          { id: "n2", label: "Card 2", area: "a0", shape: "step", place: { below: "n1" } },
        ],
        edges: [{ from: "n0", to: "n2", label: "reads from" }, line("n0", "n1"), { from: "n1", to: "n2", label: "reads from" }],
      };

      await drawsKeepingAll(input);
      const svg = async (diagram: Diagram) => (await render(diagram, { embedFonts: false })).svg;
      expect(await svg(input)).toBe(await svg(unplaced(input)));
    });

    it("never draws a line ELK ran with the flow running back, where ELK couldn't turn it round as the hints would have it, going down and going right", async () => {
      // n2 is placed at the start of the flow, so ELK keeps the line from it to n7 in order, though the hints would turn that line round.
      const loop = (direction: Direction): Diagram => {
        const { along } = sidesFor(direction);
        return {
          type: "architecture",
          direction,
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }],
          nodes: [
            service("n0", { area: "a0" }),
            service("n2", { place: direction === "down" ? "top" : "left" }),
            service("n3"),
            service("n4", { place: { [along]: "n2" } }),
            service("n5"),
            service("n7", { area: "a0" }),
          ],
          edges: [line("n0", "n3"), line("n3", "n5"), line("n2", "n0"), line("n0", "n4"), line("n2", "n7"), line("n5", "n2")],
        };
      };

      for (const direction of ["down", "right"] as const) {
        const input = loop(direction);
        const drawn = await hardRulesDoc(input).then(
          (doc) => doc,
          (error: unknown) => error,
        );
        // Such a card placed at an edge, next to another, may still find no room (#91): then its hint is refused, never a picture that breaks the reading order.
        if (drawn instanceof StructaError) {
          expect(drawn.code).toBe("INVALID_INPUT");
          for (const { path } of drawn.problems) expect(path).toMatch(/^nodes\[\d+\]\.place$/);
        } else for (const rule of HARD_RULES) expect(rule.breaches(drawn as Document, input), rule.name).toEqual([]);
      }
    });

    /** Diagrams found by drawing random ones, with labelled lines, decisions and long labels: each draws, keeping every hint and hard rule. */
    it.each([
      [
        "two cards side by side across the flow, a line between them round a loop through a box, down",
        {
          type: "flow",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "box0", label: "Box 0" }],
          nodes: [
            { id: "c0", label: "Card 0", shape: "step", area: "box0" },
            { id: "c1", label: "Card 1", shape: "decision", area: "box0" },
            { id: "c2", label: "Card 2", shape: "step", area: "box0" },
            { id: "c3", label: "Card 3", shape: "step" },
            { id: "c4", label: "Card 4", shape: "step", place: { right: "c3" } },
            { id: "c5", label: "Card 5", shape: "step", area: "box0" },
            { id: "c6", label: "Card 6", shape: "step", area: "box0" },
          ],
          edges: [{ from: "c4", to: "c5" }, { from: "c1", to: "c3" }, { from: "c2", to: "c5" }, { from: "c4", to: "c6" }, { from: "c0", to: "c2", label: "reads from" }, { from: "c3", to: "c4" }, { from: "c5", to: "c6" }, { from: "c1", to: "c2" }, { from: "c3", to: "c0" }],
        },
      ],
      [
        "a box inside another beside two cards next to each other, down",
        {
          type: "flow",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "box0", label: "Box 0" }, { id: "box1", label: "Box 1", parent: "box0" }],
          nodes: [
            { id: "c0", label: "Card 0", shape: "step", area: "box1" },
            { id: "c1", label: "Card 1", shape: "step", area: "box0" },
            { id: "c2", label: "Card 2", shape: "step" },
            { id: "c3", label: "Card 3", shape: "step", place: { left: "c2" } },
            { id: "c4", label: "Card 4", shape: "step", area: "box0" },
            { id: "c5", label: "Card 5", shape: "step", area: "box1" },
          ],
          edges: [{ from: "c1", to: "c2" }, { from: "c1", to: "c4" }, { from: "c3", to: "c4" }, { from: "c0", to: "c5" }, { from: "c4", to: "c5" }],
        },
      ],
      [
        "labelled lines, a decision and a long label, cards next to each other along and across the flow, right",
        {
          type: "flow",
          direction: "right",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }, { id: "a1", label: "Area 1" }],
          nodes: [
            { id: "n0", label: "Card 0 with a much longer label that wraps over lines", shape: "step" },
            { id: "n1", label: "Card 1", shape: "step" },
            { id: "n2", label: "Card 2", shape: "step", area: "a1" },
            { id: "n3", label: "Card 3", shape: "step", place: { right: "n0" } },
            { id: "n4", label: "Card 4", shape: "step", area: "a0" },
            { id: "n5", label: "Card 5", shape: "step", area: "a1" },
            { id: "n6", label: "Card 6", shape: "step", area: "a1" },
            { id: "n7", label: "Card 7", shape: "decision", area: "a1", place: { above: "n6" } },
            { id: "n8", label: "Card 8", shape: "step", place: { left: "n0" } },
          ],
          edges: [{ from: "n5", to: "n0", label: "a label on this line" }, { from: "n8", to: "n2", label: "a label on this line" }, { from: "n6", to: "n2", label: "a label on this line" }, { from: "n7", to: "n4" }, { from: "n7", to: "n1" }, { from: "n1", to: "n4" }, { from: "n0", to: "n7" }, { from: "n7", to: "n8" }],
        },
      ],
      [
        "labelled lines and long labels, three cards next to each other along the flow, right",
        {
          type: "flow",
          direction: "right",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }, { id: "a1", label: "Area 1" }],
          nodes: [
            { id: "n0", label: "Card 0", shape: "step", area: "a0" },
            { id: "n1", label: "Card 1", shape: "step", place: { right: "n3" } },
            { id: "n2", label: "Card 2", shape: "step", area: "a1" },
            { id: "n3", label: "Card 3 with a much longer label that wraps over lines", shape: "step", place: { right: "n7" } },
            { id: "n4", label: "Card 4", shape: "step", area: "a1" },
            { id: "n5", label: "Card 5", shape: "step" },
            { id: "n6", label: "Card 6 with a much longer label that wraps over lines", shape: "step" },
            { id: "n7", label: "Card 7", shape: "step" },
          ],
          edges: [{ from: "n1", to: "n3" }, { from: "n1", to: "n0", label: "a label on this line" }, { from: "n3", to: "n2" }, { from: "n6", to: "n0", label: "a label on this line" }, { from: "n4", to: "n0" }, { from: "n7", to: "n2", label: "a label on this line" }, { from: "n4", to: "n1" }, { from: "n5", to: "n1" }],
        },
      ],
      [
        "a decision with a card below it, joined both ways by labelled lines, down",
        {
          type: "flow",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }, { id: "a1", label: "Area 1" }],
          nodes: [
            { id: "n0", label: "Card 0", shape: "step", area: "a1" },
            { id: "n1", label: "Card 1", shape: "step", area: "a0" },
            { id: "n3", label: "Card 3", shape: "step", place: { below: "n4" } },
            { id: "n4", label: "Card 4", shape: "decision" },
          ],
          edges: [{ from: "n3", to: "n4" }, { from: "n0", to: "n1" }, { from: "n4", to: "n3", label: "a label on this line" }, { from: "n3", to: "n1", label: "a label on this line" }, { from: "n4", to: "n3", label: "a label on this line" }],
        },
      ],
      [
        "a card at the top of a box, and a box inside another, down",
        {
          type: "flow",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }, { id: "a1", label: "Area 1", parent: "a0" }, { id: "a2", label: "Area 2" }],
          nodes: [
            { id: "n0", label: "Card 0", shape: "step" },
            { id: "n1", label: "Card 1", shape: "step", area: "a1" },
            { id: "n2", label: "Card 2", shape: "step", place: { below: "n0" } },
            { id: "n3", label: "Card 3", area: "a2", shape: "step", place: "top" },
            { id: "n4", label: "Card 4", area: "a0", shape: "step" },
            { id: "n5", label: "Card 5", shape: "step", area: "a2" },
            { id: "n6", label: "Card 6", area: "a1", shape: "step" },
            { id: "n7", label: "Card 7", shape: "step" },
          ],
          edges: [{ from: "n0", to: "n5" }, { from: "n3", to: "n4" }, { from: "n0", to: "n7" }, { from: "n2", to: "n4" }, { from: "n0", to: "n2" }, { from: "n7", to: "n1" }, { from: "n5", to: "n7" }, { from: "n3", to: "n1" }, { from: "n6", to: "n7" }, { from: "n2", to: "n5" }, { from: "n0", to: "n4" }, { from: "n1", to: "n2" }],
        },
      ],
      [
        "labelled lines and a card at the right, down",
        {
          type: "architecture",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }],
          nodes: [
            { id: "n0", label: "Card 0", kind: "service", area: "a0" },
            { id: "n1", label: "Card 1", area: "a0", kind: "service" },
            { id: "n2", label: "Card 2", kind: "external" },
            { id: "n3", label: "Card 3", area: "a0", kind: "service" },
            { id: "n4", label: "Card 4", area: "a0", kind: "external" },
            { id: "n5", label: "Card 5", kind: "ui", place: { left: "n2" } },
            { id: "n6", label: "Card 6", kind: "ui" },
            { id: "n7", label: "Card 7", area: "a0", kind: "service" },
            { id: "n8", label: "Card 8", kind: "service", place: "right" },
          ],
          edges: [{ from: "n1", to: "n2" }, { from: "n1", to: "n8" }, { from: "n0", to: "n6" }, { from: "n4", to: "n8" }, { from: "n1", to: "n3" }, { from: "n4", to: "n7", label: "yes" }, { from: "n5", to: "n6" }, { from: "n5", to: "n7" }, { from: "n3", to: "n5", label: "yes" }],
        },
      ],
      [
        "two decisions and a labelled line, down",
        {
          type: "flow",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }, { id: "a1", label: "Area 1" }, { id: "a2", label: "Area 2", parent: "a0" }],
          nodes: [
            { id: "n0", label: "Card 0", area: "a0", shape: "step" },
            { id: "n1", label: "Card 1", shape: "step" },
            { id: "n2", label: "Card 2", area: "a1", shape: "step" },
            { id: "n3", label: "Card 3", area: "a2", shape: "step" },
            { id: "n4", label: "Card 4", area: "a2", shape: "step" },
            { id: "n5", label: "Card 5", shape: "step", place: { left: "n1" } },
            { id: "n6", label: "Card 6", area: "a2", shape: "step" },
            { id: "n7", label: "Card 7", area: "a2", shape: "decision" },
            { id: "n8", label: "Card 8", area: "a1", shape: "step" },
            { id: "n9", label: "Card 9", shape: "decision" },
          ],
          edges: [{ from: "n1", to: "n2" }, { from: "n0", to: "n8" }, { from: "n3", to: "n7" }, { from: "n4", to: "n6", label: "reads from" }, { from: "n5", to: "n3" }, { from: "n5", to: "n7" }, { from: "n0", to: "n3" }, { from: "n0", to: "n1" }, { from: "n0", to: "n7" }],
        },
      ],
      [
        "two decisions and labelled lines, cards side by side across the flow, down",
        {
          type: "flow",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }],
          nodes: [
            { id: "n0", label: "Card 0", area: "a0", shape: "step" },
            { id: "n1", label: "Card 1", area: "a0", shape: "decision" },
            { id: "n2", label: "Card 2", area: "a0", shape: "decision" },
            { id: "n3", label: "Card 3", shape: "step" },
            { id: "n4", label: "Card 4", shape: "step", place: { right: "n3" } },
            { id: "n5", label: "Card 5", area: "a0", shape: "step" },
            { id: "n6", label: "Card 6", area: "a0", shape: "step" },
          ],
          edges: [{ from: "n4", to: "n5" }, { from: "n1", to: "n3" }, { from: "n2", to: "n5" }, { from: "n1", to: "n6", label: "no" }, { from: "n4", to: "n6" }, { from: "n0", to: "n2", label: "reads from" }, { from: "n3", to: "n4" }, { from: "n5", to: "n6" }, { from: "n1", to: "n2" }, { from: "n3", to: "n0" }],
        },
      ],
      [
        "four hints round two boxes, down",
        {
          type: "flow",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }, { id: "a1", label: "Area 1" }],
          nodes: [
            { id: "n0", label: "Card 0", shape: "step", area: "a1" },
            { id: "n1", label: "Card 1", area: "a1", shape: "step" },
            { id: "n2", label: "Card 2", area: "a0", shape: "step" },
            { id: "n3", label: "Card 3", shape: "step" },
            { id: "n4", label: "Card 4", area: "a0", shape: "step", place: { right: "n2" } },
            { id: "n5", label: "Card 5", shape: "step", place: { left: "n3" } },
            { id: "n6", label: "Card 6", area: "a0", shape: "step", place: { below: "n4" } },
            { id: "n7", label: "Card 7", area: "a1", shape: "step", place: { right: "n1" } },
            { id: "n8", label: "Card 8", shape: "step" },
            { id: "n9", label: "Card 9", area: "a1", shape: "step" },
          ],
          edges: [{ from: "n0", to: "n3" }, { from: "n2", to: "n6" }, { from: "n7", to: "n9" }, { from: "n6", to: "n9" }, { from: "n4", to: "n6" }, { from: "n3", to: "n7" }, { from: "n4", to: "n5" }, { from: "n1", to: "n5" }, { from: "n5", to: "n7" }, { from: "n0", to: "n5" }, { from: "n5", to: "n8" }, { from: "n0", to: "n2" }],
        },
      ],
      [
        "two decisions beside cards side by side across the flow, down",
        {
          type: "flow",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }, { id: "a1", label: "Area 1", parent: "a0" }, { id: "a2", label: "Area 2", parent: "a1" }],
          nodes: [
            { id: "n0", label: "Card 0", area: "a2", shape: "decision" },
            { id: "n1", label: "Card 1", area: "a1", shape: "step" },
            { id: "n2", label: "Card 2", area: "a0", shape: "step" },
            { id: "n3", label: "Card 3", area: "a0", shape: "step", place: { left: "n2" } },
            { id: "n4", label: "Card 4", shape: "step" },
            { id: "n5", label: "Card 5", area: "a1", shape: "step" },
            { id: "n6", label: "Card 6", area: "a2", shape: "decision" },
          ],
          edges: [{ from: "n4", to: "n6" }, { from: "n1", to: "n2" }, { from: "n2", to: "n4" }, { from: "n3", to: "n4" }, { from: "n0", to: "n4" }, { from: "n1", to: "n5" }, { from: "n3", to: "n5" }, { from: "n4", to: "n5" }, { from: "n0", to: "n6" }, { from: "n5", to: "n6" }],
        },
      ],
      [
        "two cards below others, a decision and a labelled line, right",
        {
          type: "flow",
          direction: "right",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }],
          nodes: [
            { id: "n0", label: "Card 0", area: "a0", shape: "step" },
            { id: "n1", label: "Card 1", shape: "step" },
            { id: "n2", label: "Card 2", area: "a0", shape: "step" },
            { id: "n3", label: "Card 3", shape: "step", place: { below: "n1" } },
            { id: "n4", label: "Card 4", area: "a0", shape: "decision" },
            { id: "n5", label: "Card 5", shape: "step" },
            { id: "n6", label: "Card 6", area: "a0", shape: "step", place: { below: "n4" } },
            { id: "n7", label: "Card 7", area: "a0", shape: "step" },
          ],
          edges: [{ from: "n0", to: "n2" }, { from: "n3", to: "n4" }, { from: "n0", to: "n3" }, { from: "n1", to: "n4" }, { from: "n5", to: "n6" }, { from: "n1", to: "n7", label: "reads from" }, { from: "n6", to: "n7" }, { from: "n0", to: "n5" }, { from: "n1", to: "n6" }],
        },
      ],
      [
        "two decisions and a labelled line beside cards side by side, down",
        {
          type: "flow",
          direction: "down",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }, { id: "a1", label: "Area 1", parent: "a0" }],
          nodes: [
            { id: "n0", label: "Card 0", shape: "step" },
            { id: "n1", label: "Card 1", area: "a1", shape: "step" },
            { id: "n2", label: "Card 2", shape: "decision" },
            { id: "n3", label: "Card 3", area: "a1", shape: "step" },
            { id: "n4", label: "Card 4", shape: "step" },
            { id: "n5", label: "Card 5", area: "a1", shape: "step" },
            { id: "n6", label: "Card 6", shape: "step", area: "a1" },
            { id: "n7", label: "Card 7", area: "a0", shape: "decision" },
            { id: "n8", label: "Card 8", area: "a1", shape: "step" },
            { id: "n9", label: "Card 9", shape: "step", place: { right: "n0" } },
          ],
          edges: [{ from: "n2", to: "n3" }, { from: "n1", to: "n5" }, { from: "n4", to: "n5" }, { from: "n3", to: "n5" }, { from: "n0", to: "n2" }, { from: "n7", to: "n4" }, { from: "n4", to: "n9" }, { from: "n2", to: "n8", label: "yes" }, { from: "n1", to: "n6" }],
        },
      ],
      [
        "a decision, a labelled line and twelve lines, right",
        {
          type: "flow",
          direction: "right",
          groupAreas: true,
          areas: [{ id: "a0", label: "Area 0" }],
          nodes: [
            { id: "n0", label: "Card 0", shape: "step" },
            { id: "n1", label: "Card 1", shape: "step" },
            { id: "n2", label: "Card 2", area: "a0", shape: "decision" },
            { id: "n3", label: "Card 3", shape: "step" },
            { id: "n4", label: "Card 4", shape: "step", place: { below: "n0" } },
            { id: "n5", label: "Card 5", shape: "step", area: "a0" },
            { id: "n6", label: "Card 6", shape: "step" },
            { id: "n7", label: "Card 7", area: "a0", shape: "step" },
            { id: "n8", label: "Card 8", area: "a0", shape: "step" },
            { id: "n9", label: "Card 9", shape: "step" },
          ],
          edges: [{ from: "n2", to: "n4" }, { from: "n0", to: "n3" }, { from: "n2", to: "n7" }, { from: "n4", to: "n5", label: "reads from" }, { from: "n8", to: "n4" }, { from: "n1", to: "n7" }, { from: "n3", to: "n5" }, { from: "n6", to: "n7" }, { from: "n2", to: "n9" }, { from: "n6", to: "n9" }, { from: "n0", to: "n6" }, { from: "n4", to: "n9" }],
        },
      ],
    ] as [string, Diagram][])("draws %s", async (_, input) => {
      await drawsKeepingAll(input);
    });
  });

  it("is refused, without area boxes, beside a card the lines lead to it from through a loop, as ELK keeps the line out of the loop in order", async () => {
    // The loop back from "In tune?" runs back, but the line on to the log still runs down from it, so "Play on" is below "Pluck it again".
    const tuning = JSON.parse(readFileSync("examples/flow.json", "utf8")) as Diagram;
    const input = { ...tuning, nodes: tuning.nodes.map((node) => (node.id === "play" ? { ...node, place: { right: "again" } } : node)) };

    expect(await problems(input)).toEqual([
      {
        path: "nodes[9].place",
        message: 'can\'t put "play" right of "again": "again" is above "play" along the lines, through edges[7], edges[8] and edges[10], so they can\'t sit side by side',
        hint: 'put "play" below "again" instead: lines along the flow keep their order',
      },
    ]);
  });

  it("keeps the two cards the usual gap apart, wider for a label on a line between them", async () => {
    const input = (label?: string) => services([service("dock"), service("rides"), service("app", { place: { below: "dock" } })], [line("rides", "dock"), { ...line("dock", "app"), ...(label ? { label } : {}) }]);
    const plain = await hardRulesDoc(input());
    const labelled = await hardRulesDoc(input("unlock a bike for the rider"));

    expect(nextToBreaches(plain, "app", "below", "dock", USUAL_GAP)).toEqual([]);
    expect(nextToBreaches(labelled, "app", "below", "dock", USUAL_GAP)).not.toEqual([]);
    expect(nextToBreaches(labelled, "app", "below", "dock")).toEqual([]);
  });

  it("holds against lines round a loop, which may run back", async () => {
    const input = services([service("dock"), service("app", { place: { above: "dock" } })], [line("dock", "app"), line("app", "dock")]);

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
    const same = services([service("dock"), service("app", { place: { below: "dock" } }), service("rides", { place: { below: "dock" } })]);
    const opposite = services([service("dock"), service("rides", { place: { below: "app" } }), service("app", { place: { above: "dock" } })]);

    expect(await problems(same)).toEqual([
      { path: "nodes[2].place", message: 'can\'t put "rides" below "dock": "app" is already below "dock"', hint: 'put "rides" below "app" instead, or on another side of "dock"' },
    ]);
    expect(await problems(opposite)).toEqual([
      { path: "nodes[2].place", message: 'can\'t put "app" above "dock": "rides" is already below "app"', hint: 'put "app" on another side of "dock", or remove one of the two hints' },
    ]);
  });

  it("is refused when the hints go round in a loop, once, at the loop's first card", async () => {
    const two = services([service("dock", { place: { below: "app" } }), service("app", { place: { below: "dock" } })]);
    const three = services([service("dock", { place: { left: "app" } }), service("app", { place: { left: "rides" } }), service("rides", { place: { left: "dock" } })]);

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
    const input = services([service("dock", { place: "bottom" }), service("app", { place: { below: "dock" } }), service("rides", { place: { right: "dock" } }), service("bikes", { place: { below: "rides" } })]);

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
      services([service("dock", { area: "street" }), service("app", { area: "office", place: { right: "dock" } })], [], { groupAreas, areas: [{ id: "street", label: "Street" }, { id: "office", label: "Office" }] });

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
    const input = services(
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

  it("is refused, naming the card, when the cards next to the same cards leave it no room", async () => {
    // "bikes" right of "app" and "tills" below "rides" would both sit below and right of "dock".
    const input = services([
      service("dock"),
      service("app", { place: { below: "dock" } }),
      service("rides", { place: { right: "dock" } }),
      service("bikes", { place: { right: "app" } }),
      service("tills", { place: { below: "rides" } }),
    ]);

    expect(await problems(input)).toEqual([
      {
        path: "nodes[4].place",
        message: "the layout couldn't find room to keep this card below the card it names: the other cards placed next to the same cards take its room",
        hint: 'remove "place" here, or move fewer cards next to the same card',
      },
    ]);
  });
});

describe("hints the layout finds no room for, though the rules allow them", () => {
  const labelled = (from: string, to: string, label: string) => ({ from, to, label });
  /** `input` with the hint of the card `id` removed. */
  const without = (input: Diagram, id: string): Diagram => ({ ...input, nodes: input.nodes.map(({ place, ...node }) => (node.id === id ? node : { ...node, ...(place === undefined ? {} : { place }) })) });

  it("is refused at the card's place, blaming its notes, when the notes about it take its room beside a card at an edge", async () => {
    // Going right, the oven is at the top, so the batter card beside it can't reach higher, and its two notes stacked round it would.
    const batter = (notes: Diagram["nodes"]): Diagram => ({
      type: "flow",
      direction: "right",
      groupAreas: true,
      areas: [{ id: "bake", label: "Baking" }],
      nodes: [
        { id: "weigh", label: "Weigh the flour", area: "bake", shape: "step" },
        { id: "stir", label: "Stir the batter until it's smooth 1", area: "bake", shape: "step", place: { left: "oven" } },
        { id: "oven", label: "Heat the oven up", shape: "io", area: "bake", place: "top" },
        ...notes,
      ],
      edges: [labelled("stir", "oven", "yes"), line("weigh", "oven")],
    });
    const bowl = { id: "bowl", label: "Use the big bowl, not the small one with the crack", shape: "note", about: "stir" };
    const sift = { id: "sift", label: "Sift it", shape: "note", about: "stir", area: "bake" };
    const input = batter([bowl, sift]);

    expect(await problems(input)).toEqual([
      {
        path: "nodes[1].place",
        message: "the layout couldn't find room to keep this card left of the card it names: the notes about it take the room",
        hint: 'remove "place" here, or write fewer or shorter notes about this card',
      },
    ]);
    // Either way out the hint gives draws.
    await drawsKeepingAll(without(input, "stir"));
    await drawsKeepingAll(batter([sift]));
  });

  it("is refused at the card's place, never as a bug, when no picture keeps every hint with the lines in order", async () => {
    // The bank at the top, the fees above the rides and the rides right of the docks leave the layout no picture that keeps them all.
    const input: Diagram = {
      type: "architecture",
      direction: "right",
      areas: [{ id: "hire", label: "Hire" }],
      nodes: [
        service("docks", { label: "Docks", area: "hire", kind: "external" }),
        service("rides", { label: "Rides", area: "hire", kind: "database", place: { right: "docks" } }),
        service("maps", { label: "Maps 2", area: "hire" }),
        service("fees", { label: "Fees 3", area: "hire", place: { above: "rides" } }),
        service("bank", { label: "Bank 4", area: "hire", kind: "external", place: "top" }),
        service("app", { label: "App 5", kind: "ui" }),
        service("kiosk", { label: "Kiosk", area: "hire", kind: "ui", place: { right: "maps" } }),
      ],
      edges: [line("rides", "bank"), line("app", "bank"), line("maps", "kiosk"), labelled("docks", "kiosk", "yes"), labelled("maps", "fees", "no"), line("docks", "fees"), labelled("app", "docks", "reads from")],
    };

    // Each hint ELK's own picture breaks is named, as a way out to pick from: removing one of them may be enough.
    // No other card is placed next to the same card as any of them, so moving cards isn't offered.
    const kept = "with the other placement hints and the lines along the flow in order";
    const hint = 'remove "place" here or at one of the other cards listed: one change may be enough, so make one and run it again';
    expect(await problems(input)).toEqual([
      { path: "nodes[1].place", message: `the layout couldn't find room to keep this card right of the card it names, ${kept}`, hint },
      { path: "nodes[3].place", message: `the layout couldn't find room to keep this card above the card it names, ${kept}`, hint },
      { path: "nodes[4].place", message: `the layout couldn't find room to keep this card at the top, ${kept}`, hint },
      { path: "nodes[6].place", message: `the layout couldn't find room to keep this card right of the card it names, ${kept}`, hint },
    ]);
    await drawsKeepingAll(without(input, "rides"));
  });

  it("offers to move cards only when another card is placed next to the same card", async () => {
    // As above, with the till below the maps too: the kiosk and the till are both placed next to the maps, so only their refusals offer to move fewer cards there.
    const input: Diagram = {
      type: "architecture",
      direction: "right",
      areas: [{ id: "hire", label: "Hire" }],
      nodes: [
        service("docks", { label: "Docks", area: "hire", kind: "external" }),
        service("rides", { label: "Rides", area: "hire", kind: "database", place: { right: "docks" } }),
        service("maps", { label: "Maps 2", area: "hire" }),
        service("fees", { label: "Fees 3", area: "hire", place: { above: "rides" } }),
        service("bank", { label: "Bank 4", area: "hire", kind: "external", place: "top" }),
        service("app", { label: "App 5", kind: "ui" }),
        service("kiosk", { label: "Kiosk", area: "hire", kind: "ui", place: { right: "maps" } }),
        service("till", { label: "Till", area: "hire", place: { below: "maps" } }),
      ],
      edges: [line("rides", "bank"), line("app", "bank"), line("maps", "kiosk"), labelled("docks", "kiosk", "yes"), labelled("maps", "fees", "no"), line("docks", "fees"), labelled("app", "docks", "reads from")],
    };

    const hint = (move: boolean) => `remove "place" here or at one of the other cards listed${move ? ", or move fewer cards next to the same card" : ""}: one change may be enough, so make one and run it again`;
    expect((await problems(input)).map(({ path, hint }) => ({ path, hint }))).toEqual([
      { path: "nodes[1].place", hint: hint(false) },
      { path: "nodes[3].place", hint: hint(false) },
      { path: "nodes[4].place", hint: hint(false) },
      { path: "nodes[6].place", hint: hint(true) },
      { path: "nodes[7].place", hint: hint(true) },
    ]);
  });

  it("draws again, rather than leave two cards next to each other far apart across an empty gap", async () => {
    // The first attempt stood "c6" 448 px above "c7", with nothing level with the gap: a later attempt keeps them their gap apart.
    const slow = { description: "Takes about ten minutes, longer on a busy day" };
    const card = (id: string, label: string, more: object = {}) => ({ id, label, shape: "step", ...more });
    const input: Diagram = {
      type: "flow",
      direction: "down",
      nodes: [
        card("c0", "Open", { shape: "start", ...slow }),
        card("c1", "Check the tyres 1"),
        card("c2", "Write the repair in the workshop log 2"),
        card("c3", "Write the repair in the workshop log"),
        card("c4", "Bike 4", slow),
        card("c5", "Bike 5", { place: { left: "c7" } }),
        card("c6", "Ask the rider whether they still want the repair 6", { place: { above: "c7" } }),
        card("c7", "Ok? 7", { place: { left: "c13" } }),
        card("c8", "Oil 8"),
        card("c9", "Write the repair in the workshop log 9"),
        card("c10", "Ok? 10", { shape: "io" }),
        card("c11", "Check the tyres", { shape: "decision" }),
        card("c12", "Ok? 12", { shape: "subprocess", place: "left" }),
        card("c13", "Oil 13"),
      ],
      edges: [
        line("c0", "c1"),
        line("c1", "c2"),
        line("c0", "c3"),
        line("c3", "c4"),
        labelled("c4", "c5", "only when the repair has been paid in full"),
        line("c2", "c6"),
        line("c6", "c7"),
        line("c5", "c8"),
        line("c7", "c9"),
        labelled("c8", "c10", "after an hour"),
        line("c9", "c11"),
        line("c8", "c12"),
        labelled("c12", "c13", "no"),
        labelled("c10", "c11", "no"),
        line("c8", "c3"),
        line("c6", "c8"),
        line("c13", "c3"),
        labelled("c0", "c7", "reads"),
      ],
    };

    await drawsKeepingAll(input);
  });

  it("is refused, rather than drawn by a later attempt with two cards next to each other far apart and nothing that may widen their gap level with it", async () => {
    // A later attempt stood "c8" 272 px left of "c11", joined only by a line, with only cards that may not widen their gap level with it.
    const card = (id: string, label: string, more: object = {}) => ({ id, label, shape: "step", ...more });
    const ask = "Ask the customer whether they still want it";
    const log = "Log the result in the ledger for later";
    const input: Diagram = {
      type: "flow",
      direction: "right",
      groupAreas: true,
      areas: [0, 1, 2, 3].map((g) => ({ id: `g${g}`, label: `Group ${g}` })),
      nodes: [
        card("c0", `${log} 0`, { area: "g3", shape: "decision", place: { below: "c6" } }),
        card("c1", "Ok?", { area: "g2", place: { below: "c7" } }),
        card("c2", `${ask} 2`, { area: "g1", shape: "end" }),
        card("c3", ask, { area: "g3", shape: "subprocess", place: "left" }),
        card("c4", "Send the parcel by courier 4", { place: { left: "t0" } }),
        card("c5", "Send the parcel by courier", { area: "g0" }),
        card("c6", "Refund 6", { area: "g3", shape: "decision" }),
        card("c7", ask, { area: "g2", shape: "subprocess" }),
        card("c8", log, { place: { left: "c11" } }),
        card("c9", "Card 9", { area: "g1", description: "Takes about ten minutes, longer on a busy day" }),
        card("c10", "Pack 10", { area: "g3", shape: "io", place: { below: "c0" } }),
        card("c11", "Ok? 11"),
        card("c12", `${ask} 12`, { shape: "decision", place: { above: "t0" } }),
        card("t0", "Keep it short", { shape: "note", place: "bottom" }),
        card("t1", "Ask first", { shape: "note", about: "c4" }),
        card("t2", "Keep it short", { shape: "note", about: "c9" }),
      ],
      edges: [
        labelled("c0", "c1", "after an hour"),
        line("c1", "c2"),
        line("c1", "c3"),
        line("c3", "c4"),
        line("c1", "c5"),
        line("c4", "c6"),
        labelled("c6", "c7", "no"),
        line("c5", "c8"),
        labelled("c6", "c9", "only when the order has been paid in full"),
        line("c8", "c10"),
        line("c8", "c11"),
        line("c8", "c12"),
        line("c7", "c9"),
        line("c4", "c11"),
        line("c7", "c10"),
        line("c1", "c8"),
      ],
    };

    expect((await problems(input)).length).toBeGreaterThan(0);
  });
});

describe("a card next to one placed at the edge the flow starts or ends at", () => {
  const step = (id: string, more: object = {}) => ({ id, label: id[0]!.toUpperCase() + id.slice(1), shape: "step", ...more });
  const labelled = (from: string, to: string, label: string) => ({ from, to, label });

  it("draws with a line making a third card level with the edge card, going down and going right, with tags and with boxes", async () => {
    // The desk is above the dock, the dock at the far edge, and the desk's line to repairs puts repairs level with the dock.
    const depot = (direction: Direction, groupAreas: boolean) => {
      const area = groupAreas ? { area: "depot" } : {};
      return services(
        [
          service("desk", { ...area, place: { [sidesFor(direction).back]: "dock" } }),
          service("repairs", area),
          service("dock", { ...area, place: direction === "down" ? "bottom" : "right" }),
        ],
        [line("desk", "repairs")],
        { direction, ...(groupAreas ? { groupAreas, areas: [{ id: "depot", label: "Depot" }] } : {}) },
      );
    };

    for (const { direction, groupAreas } of WAYS) {
      const doc = await drawsKeepingAll(depot(direction, groupAreas));
      expect(before(doc, "desk", "repairs", direction)).toBe(true);
    }
  });

  it("draws when the card level with the edge card is taller, or a labelled line comes into it", async () => {
    // The night count is a tall job, and comes before the racks, which are below the gate at the top.
    const gate = services(
      [service("gate", { kind: "ui", place: "top" }), { id: "count", label: "Count the bikes left in every rack overnight", kind: "job" }, service("racks", { kind: "external", place: { below: "gate" } })],
      [line("count", "racks")],
    );
    // The mailer is level with the ledger at the bottom, and the line that leads to it has a label, so it needs a wider gap.
    const ledger = services(
      [
        service("app", { kind: "job" }),
        service("bookings", { place: { above: "ledger" } }),
        service("ledger", { kind: "job", place: "bottom" }),
        service("refunds", { kind: "queue", label: "Refunds to send", place: { right: "ledger" } }),
        service("mailer", { kind: "job" }),
      ],
      [line("app", "bookings"), line("bookings", "ledger"), labelled("bookings", "mailer", "sends receipts"), labelled("app", "ledger", "writes"), line("app", "refunds")],
    );
    // In the hub's box, the lights, the locks and the panel at the top all lead to the bus below the panel.
    const hub = services(
      [
        service("lights", { kind: "external", area: "hub" }),
        service("locks", { area: "hub" }),
        service("panel", { area: "hub", place: "top" }),
        service("bus", { area: "hub", place: { below: "panel" } }),
      ],
      [line("locks", "bus"), line("lights", "bus"), line("panel", "bus")],
      { groupAreas: true, areas: [{ id: "hub", label: "Hub" }] },
    );

    for (const input of [gate, ledger, hub]) await drawsKeepingAll(input);
  });

  it("draws a flowchart's notes about the cards next to each other", async () => {
    // Paid? is above Done, at the bottom, and its lines lead to cards level with Done; the notes go with their cards.
    const returns = {
      type: "flow",
      nodes: [
        { id: "paid", label: "Paid?", shape: "decision", place: { above: "done" } },
        step("receipt", { shape: "subprocess" }),
        { id: "late", label: "Was the bike brought back after closing time", shape: "decision", place: { below: "count" } },
        step("count", { label: "Count the bikes in the yard" }),
        { id: "done", label: "Done", shape: "end", place: "bottom" },
        { id: "fee", label: "Late returns pay the next day's fee as well", shape: "note", about: "late" },
        { id: "hours", label: "The desk closes at six in winter and eight in summer", shape: "note", about: "done" },
        { id: "lock", label: "Lock up", shape: "note", about: "done" },
      ],
      edges: [labelled("paid", "receipt", "yes"), labelled("paid", "late", "no"), labelled("paid", "done", "later")],
    };
    // The note about opening up would reach past the sweep, at the left: it moves to the other side of its card.
    const opening = {
      type: "flow",
      nodes: [
        { id: "open", label: "Open the shop", shape: "start", description: "Takes about ten minutes, longer on a busy day", place: { above: "sweep" } },
        { id: "pumps", label: "Check every tyre pump still works before the first hire", shape: "subprocess" },
        { id: "sweep", label: "Sweep", shape: "subprocess", place: "left" },
        { id: "ask", label: "Ask first", shape: "note" },
        { id: "short", label: "Keep it short", shape: "note", about: "pumps" },
        { id: "quick", label: "Keep it short", shape: "note", about: "open" },
      ],
      edges: [labelled("open", "pumps", "then"), line("open", "sweep")],
    };

    for (const input of [returns, opening]) await drawsKeepingAll(input);
  });

  it("draws a card with a note wider than it above it, next to a card at the edge", async () => {
    // Brakes, above Wheels at the left, has a note wider than it above it: the note keeps no further left than Brakes.
    const checks = {
      type: "flow",
      direction: "right",
      nodes: [
        { id: "pumped", label: "Pumped", shape: "decision" },
        { id: "wheels", label: "Wheels", shape: "step", place: "left" },
        { id: "brakes", label: "Brakes", shape: "decision", place: { above: "wheels" } },
        { id: "chains", label: "Chains", shape: "decision" },
        { id: "gauge", label: "Pump both tyres to the number on their walls", shape: "note", about: "pumped" },
        { id: "levers", label: "Pump both tyres to the number on their walls", shape: "note", about: "brakes" },
      ],
      edges: [labelled("pumped", "brakes", "then it"), line("brakes", "pumped")],
    };

    await drawsKeepingAll(checks);
  });

  it("draws several notes wider than their card on one side of it, next to a card at the edge, without them landing on each other", async () => {
    // Three wide notes about the till, which is above or below the shelf at the right or left edge: drawn in together, they keep apart.
    const shelf = (edge: "left" | "right", side: "above" | "below") => ({
      type: "flow",
      direction: "right",
      nodes: [
        { id: "shelf", label: "Shelf", shape: "step", place: edge },
        { id: "till", label: "Till", shape: "step", place: { [side]: "shelf" } },
        ...["first", "second", "third"].map((id) => ({ id, label: "Count the helmets on the shelf before the shop opens", shape: "note", about: "till" })),
      ],
      edges: [],
    });
    // Refund, below Card 1 at the right, has three notes of different widths.
    const refund = {
      type: "flow",
      direction: "right",
      nodes: [
        { id: "c0", label: "Card 0", shape: "start" },
        { id: "c1", label: "Card 1", shape: "step", place: "right" },
        { id: "c2", label: "Refund", shape: "io", place: { below: "c1" } },
        { id: "t0", label: "Keep it short", shape: "note", about: "c2" },
        { id: "t1", label: "This step is often skipped when the queue is long", shape: "note", about: "c2" },
        { id: "t2", label: "Ask first", shape: "note", about: "c2" },
      ],
      edges: [line("c0", "c1"), line("c0", "c2")],
    };

    for (const edge of ["left", "right"] as const) for (const side of ["above", "below"] as const) await drawsKeepingAll(shelf(edge, side));
    await drawsKeepingAll(refund);
  });
});

describe("cards next to each other round a loop of lines", () => {
  it("draws when ELK runs the loop the way round that leaves the cards next to each other no room, going down and going right", async () => {
    // The desk and bookings lead to each other; the cash, next to the desk, leads to the ledger, next to bookings.
    const shop = (direction: Direction) => {
      const { along, beside } = sidesFor(direction);
      return services(
        [service("desk"), service("bookings"), service("cash", { place: { [beside]: "desk" } }), service("ledger", { place: { [along]: "bookings" } })],
        [line("desk", "bookings"), line("bookings", "desk"), line("cash", "ledger")],
        { direction },
      );
    };

    for (const direction of ["down", "right"] as const) {
      const doc = await drawsKeepingAll(shop(direction));
      expect(before(doc, "cash", "ledger", direction)).toBe(true);
    }
  });

  it("brings a flowchart's line back round the side of the loop where it runs back, whichever line ELK ran back", async () => {
    // Bookings listed first, ELK runs the line from the desk back up; packing puts the desk above bookings, so the other line runs back.
    const shop = (first: "bookings" | "desk") => {
      const nodes = {
        bookings: { id: "bookings", label: "Bookings", shape: "step" },
        desk: { id: "desk", label: "Desk", shape: "step" },
      };
      return {
        type: "flow",
        nodes: [nodes[first], nodes[first === "desk" ? "bookings" : "desk"], { id: "cash", label: "Cash", shape: "step", place: { right: "desk" } }, { id: "ledger", label: "Ledger", shape: "step", place: { below: "bookings" } }],
        edges: [line("desk", "bookings"), line("bookings", "desk"), line("cash", "ledger")],
      };
    };
    const route = (doc: Document, from: string, to: string) =>
      lineGeometry(lines(doc).find((l) => l.getAttribute("data-from") === from && l.getAttribute("data-to") === to)!).route.flatMap(({ points }) => points);

    for (const first of ["bookings", "desk"] as const) {
      const doc = await drawsKeepingAll(shop(first));
      expect(before(doc, "desk", "bookings", "down"), `${first} first`).toBe(true);
      // The line down from the desk runs straight; the one back up from bookings comes round its side.
      expect(new Set(route(doc, "desk", "bookings").map(({ x }) => x)).size, `${first} first`).toBe(1);
      expect(new Set(route(doc, "bookings", "desk").map(({ x }) => x)).size, `${first} first`).toBeGreaterThan(1);
    }
  });
});

describe("cards next to each other with a card the lines put between them", () => {
  it("push a card out further from the one it's next to, for the card next to it to find room", async () => {
    // Lower is below Pump, which is right of Fits?, and the labelled line from Fits? puts Lower after it: Pump moves further right.
    const fitting = {
      type: "flow",
      direction: "right",
      nodes: [
        { id: "fits", label: "Fits?", shape: "decision", area: "desk" },
        { id: "pump", label: "Pump", shape: "step", place: { right: "fits" } },
        { id: "lower", label: "Ask whether the rider wants the saddle lower", shape: "decision", area: "yard", place: { below: "pump" } },
        { id: "ride", label: "Ride?", shape: "decision", area: "yard" },
      ],
      edges: [line("fits", "pump"), { from: "fits", to: "lower", label: "reads" }, line("pump", "ride")],
      areas: [
        { id: "desk", label: "Desk" },
        { id: "yard", label: "Yard" },
      ],
    };

    const doc = await drawsKeepingAll(fitting);
    expect(before(doc, "fits", "lower", "right")).toBe(true);
  });

  it("stand further apart, the card between them beside them, round a loop of lines", async () => {
    // Adjust comes after Fits? and before Ride?, below Fits?, the line from Measure back to Fits? closing the loop.
    const fitting = {
      type: "flow",
      nodes: [
        { id: "fit", label: "Fits?", shape: "decision" },
        { id: "adjust", label: "Adjust", shape: "step" },
        { id: "measure", label: "Measure", shape: "step" },
        { id: "ride", label: "Ride?", shape: "decision", place: { below: "fit" } },
      ],
      edges: [{ from: "adjust", to: "ride", label: "done" }, line("fit", "adjust"), line("measure", "fit"), line("adjust", "measure"), line("fit", "ride")],
    };

    const doc = await drawsKeepingAll(fitting);
    expect(before(doc, "fit", "adjust", "down") && before(doc, "adjust", "ride", "down")).toBe(true);
  });

  it("draws two blocks of cards next to each other joined both ways, one of them in an area's box", async () => {
    // The tills lead out of the shop to the wash, and the pumps back in to the lockers, right of the tills.
    const input = services(
      [
        service("tills", { area: "shop" }),
        service("racks", { kind: "external" }),
        service("pumps", { kind: "external", place: { below: "racks" } }),
        service("returns", { kind: "external", area: "shop" }),
        service("wash", { place: { right: "racks" } }),
        service("lockers", { kind: "external", area: "shop", place: { right: "tills" } }),
      ],
      [line("pumps", "lockers"), line("tills", "wash"), { from: "returns", to: "wash", label: "reads from" }],
      { direction: "right", groupAreas: true, areas: [{ id: "shop", label: "Shop" }] },
    );

    await drawsKeepingAll(input);
  });
});
