import { describe, expect, it, vi } from "vitest";
import { packed, type Direction } from "./helpers/compact";
import { elkLayers } from "./helpers/elk";
import { render } from "../src/index";
import { problems, rejection } from "./helpers/errors";
import { HARD_RULES, hardRulesDoc } from "./helpers/hard-rules";
import { allPlaceBreaches, placeBreaches, service, services, unplaced, type Diagram } from "./helpers/places";
import { cardById, outlineBox, svgDoc } from "./helpers/svg";

// ELK is watched at its loader, so `packed` can check each picture against ELK's own arrangement.
vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));

/**
 * Cards placed at the picture's edges with "place". A placed card lies at
 * least as far that way as every other card, or with area boxes as every
 * other card and box in its own area's box. Lines along the flow still keep
 * their cards in order, so a hint that can't hold beside them is refused.
 */

/** A bike hire's system: an app and the hire API, the services behind it, and the docks in the street. */
function bikeHire(direction: Direction, groupAreas: boolean): Diagram {
  return {
    type: "architecture",
    direction,
    groupAreas,
    areas: [
      { id: "riders", label: "Riders" },
      { id: "hire", label: "Hire" },
      { id: "street", label: "Street" },
    ],
    nodes: [
      { id: "app", label: "Hire app", kind: "ui", area: "riders" },
      { id: "api", label: "Hire API", kind: "api", area: "hire" },
      { id: "bikes", label: "Bike service", kind: "service", area: "hire" },
      { id: "pay", label: "Card payments", kind: "external", area: "hire", place: "right" },
      { id: "store", label: "Bike store", kind: "database", area: "hire", place: "bottom" },
      { id: "returns", label: "Return events", kind: "queue", area: "street" },
      { id: "docks", label: "Dock sensors", kind: "external", area: "street", place: "left" },
      { id: "map", label: "Dock map", kind: "service", area: "hire" },
    ],
    edges: [
      { from: "app", to: "api", label: "hire a bike" },
      { from: "api", to: "bikes" },
      { from: "api", to: "pay", label: "take deposit" },
      { from: "bikes", to: "store" },
      { from: "docks", to: "returns", kind: "async" },
      { from: "returns", to: "bikes", kind: "async" },
      { from: "app", to: "map" },
      { from: "map", to: "store" },
    ],
  };
}

/** A library's classes: kinds of item under one parent, the members who borrow them, and the fines on late loans. */
function library(direction: Direction, groupAreas: boolean): Diagram {
  return {
    type: "class",
    direction,
    groupAreas,
    areas: [
      { id: "stock", label: "Stock" },
      { id: "desk", label: "Front desk" },
    ],
    nodes: [
      { id: "item", label: "Item", abstract: true, area: "stock", properties: [{ text: "title: string" }], place: "top" },
      { id: "book", label: "Book", area: "stock", properties: [{ text: "isbn: string" }] },
      { id: "dvd", label: "Dvd", area: "stock", properties: [{ text: "minutes: int" }] },
      { id: "atlas", label: "Atlas", area: "stock", properties: [{ text: "maps: int" }] },
      { id: "member", label: "Member", area: "desk", properties: [{ text: "card: string" }], place: "left" },
      { id: "loan", label: "Loan", area: "desk", properties: [{ text: "due: Date" }] },
      { id: "fine", label: "Fine", area: "desk", properties: [{ text: "pence: int" }], place: "bottom" },
      { id: "shelf", label: "Shelf", area: "stock", properties: [{ text: "bay: string" }] },
    ],
    edges: [
      { from: "book", to: "item", kind: "inherits" },
      { from: "dvd", to: "item", kind: "inherits" },
      { from: "atlas", to: "item", kind: "inherits" },
      { from: "member", to: "loan", kind: "association" },
      { from: "loan", to: "item", kind: "association" },
      { from: "loan", to: "fine", kind: "composition" },
      { from: "shelf", to: "item", kind: "aggregation" },
    ],
  };
}


/** A community garden's work day: pick a job, do it in the beds, and check what's left, until the shed is locked. */
function gardenDay(direction: Direction, groupAreas: boolean): Diagram {
  const jobs = [
    ["weed", "Weed the paths"],
    ["mow", "Mow the lawn"],
    ["prune", "Prune the roses"],
    ["sweep", "Sweep the yard"],
    ["water", "Water the beds"],
  ] as const;
  return {
    type: "flow",
    direction,
    groupAreas,
    areas: [
      { id: "shed", label: "Shed" },
      { id: "beds", label: "Beds" },
    ],
    nodes: [
      { id: "open", label: "Open the garden", shape: "start", area: "shed", place: "left" },
      { id: "pick", label: "Pick a job", shape: "step", area: "shed" },
      ...jobs.map(([id, label]) => ({ id, label, shape: "step", area: "beds" })),
      { id: "rain", label: "Log the rainfall", shape: "io", area: "beds", place: "right" },
      { id: "left", label: "Jobs left?", shape: "decision", area: "shed" },
      { id: "lock", label: "Lock the shed", shape: "end", area: "shed", place: "bottom" },
    ],
    edges: [
      { from: "open", to: "pick" },
      ...jobs.map(([id]) => ({ from: "pick", to: id })),
      ...jobs.map(([id]) => ({ from: id, to: "left" })),
      { from: "water", to: "rain" },
      { from: "left", to: "pick", label: "yes" },
      { from: "left", to: "lock", label: "no" },
    ],
  };
}

/** A library's tables: members hold cards, borrow books, reserve them and owe fines, and authors write the books. */
function lending(direction: Direction, groupAreas: boolean): Diagram {
  const pk = { name: "id", type: "uuid", pk: true };
  const fk = (name: string) => ({ name, type: "uuid", fk: true });
  const table = (id: string, area: string, columns: readonly object[], place?: string) => ({ id, label: id, area, columns: [pk, ...columns], ...(place ? { place } : {}) });
  const edge = (from: string, column: string, to: string) => ({ from, to, fromColumn: column, toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "one" });
  return {
    type: "er",
    direction,
    groupAreas,
    areas: [
      { id: "people", label: "People" },
      { id: "lending", label: "Lending" },
      { id: "stock", label: "Stock" },
    ],
    nodes: [
      table("fines", "lending", [fk("member_id"), fk("loan_id"), { name: "pence", type: "int" }], "left"),
      table("loans", "lending", [fk("member_id"), fk("book_id"), { name: "due_on", type: "date" }]),
      table("holds", "lending", [fk("member_id"), fk("book_id")]),
      table("cards", "people", [fk("member_id"), { name: "number", type: "text" }]),
      table("visits", "people", [fk("member_id"), { name: "on", type: "date" }]),
      table("members", "people", [{ name: "email", type: "text" }], "bottom"),
      table("books", "stock", [fk("author_id"), { name: "title", type: "text" }]),
      table("authors", "stock", [{ name: "name", type: "text" }], "right"),
    ],
    edges: [
      edge("fines", "member_id", "members"),
      edge("fines", "loan_id", "loans"),
      edge("loans", "member_id", "members"),
      edge("loans", "book_id", "books"),
      edge("holds", "member_id", "members"),
      edge("holds", "book_id", "books"),
      edge("cards", "member_id", "members"),
      edge("visits", "member_id", "members"),
      edge("books", "author_id", "authors"),
    ],
  };
}

const DIAGRAMS = { architecture: bikeHire, class: library, flow: gardenDay, er: lending };
const WAYS = (["down", "right"] as const).flatMap((direction) => [false, true].map((groupAreas) => ({ direction, groupAreas, boxes: groupAreas ? "boxes" : "tags" })));

/**
 * How much room a picture may take beside ELK's arrangement, where it's
 * more than the tenth less `packed` asks by default. ELK's arrangement keeps
 * only the hints at the ends of the flow, so a card held at an edge beside
 * the flow, or in its area's box, can cost room it doesn't pay.
 */
const ROOM: Record<string, number> = { "flow right tags": 1.1, "er down boxes": 1, "er right boxes": 1.3 };

describe.each(Object.entries(DIAGRAMS))("a %s diagram's placed cards", (type, diagram) => {
  it.each(WAYS)("land at their edges, packed, going $direction with areas as $boxes", async ({ direction, groupAreas, boxes }) => {
    const input = diagram(direction, groupAreas);
    const doc = await packed(input, hardRulesDoc, ROOM[`${type} ${direction} ${boxes}`]);

    expect(input.nodes.filter((node) => node.place).length, "several hints on one diagram").toBeGreaterThan(1);
    expect(allPlaceBreaches(doc, input)).toEqual([]);
    for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
  });

  it.each(["down", "right"] as const)("sit elsewhere without their hints, going %s, so the hints moved them", async (direction) => {
    const input = diagram(direction, false);

    expect(allPlaceBreaches(await svgDoc(unplaced(input)), input)).not.toEqual([]);
  });
});

const SHOP_AREAS = { areas: [{ id: "shop", label: "Shop" }] };

describe("a placed card's hint", () => {
  it.each(["middle", "Top", 1])("is refused when it isn't an edge: %j", async (place) => {
    expect(await problems(services([service("till", { place })], []))).toEqual([
      { path: "nodes[0].place", message: `${JSON.stringify(place)} is not a valid place`, hint: 'use "top", "bottom", "left" or "right", or {"below": "<id>"} to put it next to another card' },
    ]);
  });

  it("is refused going down at the top of a card a line comes into, since the line keeps its cards in order", async () => {
    expect(await problems(services([service("gate"), service("till", { place: "top" })], [{ from: "gate", to: "till" }]))).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "till" at the top: edges[0] puts "gate" above it', hint: 'remove "place": lines along the flow keep their order, so "gate" stays above "till"' },
    ]);
  });

  it("is refused going down at the bottom of a card a line leaves", async () => {
    expect(await problems(services([service("gate", { place: "bottom" }), service("till")], [{ from: "gate", to: "till" }]))).toEqual([
      { path: "nodes[0].place", message: 'can\'t put "gate" at the bottom: edges[0] puts "till" below it', hint: 'remove "place": lines along the flow keep their order, so "till" stays below "gate"' },
    ]);
  });

  it('is refused going right at the left of a card a line comes into, but "top" and "bottom" lie beside the flow there', async () => {
    const input = (place: string) => services([service("gate"), service("till", { place })], [{ from: "gate", to: "till" }], { direction: "right" });

    expect(await problems(input("left"))).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "till" at the left: edges[0] puts "gate" left of it', hint: 'remove "place": lines along the flow keep their order, so "gate" stays left of "till"' },
    ]);
    for (const place of ["top", "bottom"]) {
      const doc = await svgDoc(input(place));
      expect(placeBreaches(doc, "till", place as "top")).toEqual([]);
    }
  });

  it("is refused at its area box's top when a card in the box is above it through cards outside it", async () => {
    const input = services(
      [service("kiosk", { area: "shop" }), service("bank"), service("till", { area: "shop", place: "top" })],
      [
        { from: "kiosk", to: "bank" },
        { from: "bank", to: "till" },
      ],
      { ...SHOP_AREAS, groupAreas: true },
    );

    expect(await problems(input)).toEqual([
      {
        path: "nodes[2].place",
        message: 'can\'t put "till" at the top of its area "shop": "kiosk" is above it along the lines, through edges[1]',
        hint: 'remove "place": lines along the flow keep their order, so "kiosk" stays above "till"',
      },
    ]);
  });

  it("is refused when it and a card placed before it can't both hold, through lines between their area boxes, and either alone holds", async () => {
    // The mower at the bottom of the shed comes after the hose, which comes after the trays, and the seeds at the top of the greenhouse before them.
    const garden = (mower: unknown, seeds: unknown) =>
      services(
        [
          service("mower", { area: "shed", ...(mower ? { place: mower } : {}) }),
          service("hose", { area: "shed" }),
          service("seeds", { area: "greenhouse", ...(seeds ? { place: seeds } : {}) }),
          service("trays", { area: "greenhouse" }),
        ],
        [
          { from: "mower", to: "seeds" },
          { from: "trays", to: "hose" },
        ],
        {
          areas: [
            { id: "shed", label: "Shed" },
            { id: "greenhouse", label: "Greenhouse" },
          ],
          groupAreas: true,
        },
      );

    expect(await problems(garden("bottom", "top"))).toEqual([
      {
        path: "nodes[2].place",
        message:
          'can\'t put "seeds" at the top of its area "greenhouse": the lines and the cards placed at edges before it put "trays" above it, ' +
          'as edges[1] puts "trays" above "hose", "mower" is placed at the bottom and edges[0] puts "mower" above "seeds"',
        hint: 'remove "place" from "seeds", or from a card placed at an edge that it clashes with: lines along the flow keep their order',
      },
    ]);
    const error = await rejection(render(garden("bottom", "top")));
    expect(error.message).toContain('"seeds"');
    for (const [mower, seeds] of [
      ["bottom", undefined],
      [undefined, "top"],
      ["bottom", "left"],
    ] as const) {
      const input = garden(mower, seeds);
      const doc = await hardRulesDoc(input);
      expect(allPlaceBreaches(doc, input), `${mower} and ${seeds}`).toEqual([]);
      for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
    }
  });

  it("is refused in a class diagram at the top of a child, which stays below its parent, but an association doesn't order its cards", async () => {
    const tools = (kind: string) => ({ type: "class", nodes: [{ id: "tool", label: "Tool" }, { id: "rake", label: "Rake", place: "top" }], edges: [{ from: "rake", to: "tool", kind }] });

    expect(await problems(tools("inherits"))).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "rake" at the top: edges[0] puts "tool" above it', hint: 'remove "place": lines along the flow keep their order, so "tool" stays above "rake"' },
    ]);
    const doc = await svgDoc({ ...tools("association"), edges: [{ from: "tool", to: "rake", kind: "association" }] });
    expect(placeBreaches(doc, "rake", "top")).toEqual([]);
    expect(outlineBox(cardById(doc, "rake")).y).toBeLessThan(outlineBox(cardById(doc, "tool")).y);
  });

  it("is refused in an ER diagram going right at the left of a table a line points to", async () => {
    const pk = { name: "id", type: "uuid", pk: true };
    const input = {
      type: "er",
      nodes: [
        { id: "plots", label: "plots", columns: [pk, { name: "site_id", type: "uuid", fk: true }] },
        { id: "sites", label: "sites", place: "left", columns: [pk] },
      ],
      edges: [{ from: "plots", to: "sites", fromColumn: "site_id", toColumn: "id", fromCardinality: "many", toCardinality: "one" }],
    };

    expect(await problems(input)).toEqual([
      { path: "nodes[1].place", message: 'can\'t put "sites" at the left: edges[0] puts "plots" left of it', hint: 'remove "place": lines along the flow keep their order, so "plots" stays left of "sites"' },
    ]);
  });

  it("is refused on a note about a shape, which goes with that shape", async () => {
    const input = {
      type: "flow",
      nodes: [
        { id: "sow", label: "Sow the seeds", shape: "step" },
        { id: "thin", label: "Thin them out in a fortnight", shape: "note", about: "sow", place: "right" },
      ],
      edges: [],
    };

    expect(await problems(input)).toEqual([
      { path: "nodes[1].place", message: "a note about a shape sits beside it, so it can't be placed itself", hint: 'remove "place", or put it on "sow": its notes go with it' },
    ]);
  });

  it("holds against a line that closes a loop: that line runs back", async () => {
    const input = services(
      [service("water", { place: "top" }), service("pick")],
      [
        { from: "water", to: "pick" },
        { from: "pick", to: "water" },
      ],
    );

    expect(placeBreaches(await svgDoc(input), "water", "top")).toEqual([]);
  });

  it("asks ELK for the first layer at the start of the flow, and the last at its end, but for no layer beside the flow", async () => {
    const input = services(
      [service("gate", { place: "top" }), service("till"), service("bins", { place: "bottom" }), service("bank", { place: "right" })],
      [
        { from: "gate", to: "till" },
        { from: "till", to: "bins" },
        { from: "till", to: "bank" },
      ],
    );

    const doc = await svgDoc(input);

    expect(elkLayers()).toEqual(["FIRST", undefined, "LAST", undefined]);
    expect(allPlaceBreaches(doc, input)).toEqual([]);
  });

  it("asks ELK for no layer at the top of its area's box when a line comes in from outside the box, which keeps its order", async () => {
    const input = services(
      [service("bank"), service("kiosk", { area: "shop" }), service("till", { area: "shop", place: "top" })],
      [
        { from: "bank", to: "till" },
        { from: "till", to: "kiosk" },
      ],
      { ...SHOP_AREAS, groupAreas: true },
    );

    const doc = await svgDoc(input);

    expect(elkLayers()).toEqual([undefined, undefined, undefined]);
    expect(placeBreaches(doc, "till", "top")).toEqual([]);
  });

  it("holds in its area's box against a line from a card outside the box, which isn't refused, though it is without the boxes", async () => {
    const input = (groupAreas: boolean) =>
      services(
        [service("bank"), service("kiosk", { area: "shop" }), service("till", { area: "shop", place: "top" })],
        [
          { from: "bank", to: "till" },
          { from: "till", to: "kiosk" },
        ],
        { ...SHOP_AREAS, groupAreas },
      );

    const doc = await hardRulesDoc(input(true));
    expect(placeBreaches(doc, "till", "top")).toEqual([]);
    for (const rule of HARD_RULES) expect(rule.breaches(doc, input(true)), rule.name).toEqual([]);
    expect((await problems(input(false))).map(({ path }) => path)).toEqual(["nodes[2].place"]);
  });

  it.each([
    ["flow", "down", "left"],
    ["flow", "right", "top"],
    ["architecture", "down", "right"],
    ["architecture", "right", "bottom"],
  ] as const)("holds in a %s diagram going %s at the %s, beside the flow, for a card that goes side by side with an area box", async (type, direction, place) => {
    // Digging comes after picking the tools out of the shed and before putting them back, so it sits beside the shed's box, in one row with it.
    const card = (id: string, label: string, more: object) => ({ id, label, ...(type === "flow" ? { shape: "step" } : { kind: "service" }), ...more });
    const input = {
      type,
      direction,
      groupAreas: true,
      areas: [{ id: "shed", label: "Shed" }],
      nodes: [card("pick", "Pick tools", { area: "shed" }), card("put", "Put tools back", { area: "shed" }), card("dig", "Dig", { place })],
      edges: [
        { from: "pick", to: "dig" },
        { from: "dig", to: "put" },
      ],
    };

    const doc = await hardRulesDoc(input);
    expect(allPlaceBreaches(doc, input)).toEqual([]);
    for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
  });

  it.each([
    ["down", "below"],
    ["down", "left"],
    ["right", "right"],
    ["right", "above"],
  ] as const)("holds going %s %s a card that goes side by side with an area box, the two side by side with it as one", async (direction, side) => {
    // Watering the bed goes next to digging it, which comes after picking the tools out of the shed and before putting them back.
    const input = {
      type: "flow",
      direction,
      groupAreas: true,
      areas: [{ id: "shed", label: "Shed" }],
      nodes: [
        { id: "pick", label: "Pick tools", shape: "step", area: "shed" },
        { id: "put", label: "Put tools back", shape: "step", area: "shed" },
        { id: "dig", label: "Dig the bed", shape: "step" },
        { id: "water", label: "Water the bed", shape: "step", place: { [side]: "dig" } },
      ],
      edges: [
        { from: "pick", to: "dig" },
        { from: "dig", to: "put" },
      ],
    };

    const doc = await hardRulesDoc(input);
    expect(allPlaceBreaches(doc, input)).toEqual([]);
    for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
  });

  it("holds for cards placed at one edge together and for a note about nothing, and takes the notes about a card with it", async () => {
    const input = {
      type: "flow",
      nodes: [
        { id: "open", label: "Open the hire hut", shape: "start" },
        { id: "check", label: "Check the bikes", shape: "step" },
        { id: "pump", label: "Pump the tyres", shape: "step", place: "right" },
        { id: "oil", label: "Oil the chains", shape: "step", place: "right" },
        { id: "spare", label: "Spare pumps are in the van", shape: "note", about: "pump" },
        { id: "ready", label: "Ready to hire", shape: "end" },
        { id: "rota", label: "The rota is on the door", shape: "note", place: "left" },
      ],
      edges: [
        { from: "open", to: "check" },
        { from: "check", to: "pump" },
        { from: "check", to: "oil" },
        { from: "pump", to: "ready" },
        { from: "oil", to: "ready" },
      ],
    };

    const doc = await hardRulesDoc(input);
    expect(allPlaceBreaches(doc, input)).toEqual([]);
    for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
  });
});
