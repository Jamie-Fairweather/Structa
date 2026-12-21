import { describe, expect, it, vi } from "vitest";
import { drawsKeepingAll, NEAR, type Diagram } from "./helpers/places";
import { cards, outlineBox } from "./helpers/svg";

// ELK is watched at its loader, so the reading order can be checked against the lines ELK ran with the flow.
vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));

/**
 * Class and ER diagrams a fuzz of the compact layout once drew breaking a
 * hard rule or a placement hint, each kind drawn again with content of its
 * own: every hard rule and every hint holds in each picture.
 */

/** A column of a table. */
function column(name: string, type: string, more: object = {}) {
  return { name, type, ...more };
}

/** A class's row. */
function row(text: string, visibility = "public") {
  return { text, visibility };
}

describe("a table's links to itself, going right", () => {
  it("keeps their labels apart when two run between the same rows", async () => {
    await drawsKeepingAll({
      type: "er",
      direction: "right",
      nodes: [
        { id: "depot", label: "depot", columns: [column("id", "uuid", { pk: true }), column("opened", "date"), column("chief", "uuid", { fk: true }), column("town", "text")] },
        {
          id: "driver",
          label: "driver",
          columns: [
            column("id", "uuid", { pk: true }),
            column("buddy", "date", { fk: true }),
            column("grade", "int"),
            column("hired", "date"),
            column("depot", "uuid"),
            column("route", "int", { fk: true }),
          ],
        },
      ],
      edges: [
        { from: "driver", to: "depot", fromColumn: "depot", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "one" },
        { from: "driver", to: "driver", fromColumn: "buddy", toColumn: "id", fromCardinality: "one", toCardinality: "one", label: "has" },
        { from: "driver", to: "driver", fromColumn: "buddy", toColumn: "id", fromCardinality: "many", toCardinality: "one", label: "has" },
      ],
    });
  });

  it("keeps their labels apart when one runs round the rows of others", async () => {
    await drawsKeepingAll({
      type: "er",
      direction: "right",
      nodes: [
        { id: "crate", label: "crate", columns: [column("id", "uuid", { pk: true }), column("lid", "text"), column("base", "int"), column("stack", "text", { fk: true })] },
        { id: "pallet", label: "pallet", columns: [column("id", "uuid", { pk: true }), column("crate", "uuid", { fk: true }), column("load", "int", { fk: true }), column("row", "uuid")] },
      ],
      edges: [
        { from: "pallet", to: "pallet", fromColumn: "row", toColumn: "id", fromCardinality: "zero-or-one", toCardinality: "one", label: "rests on" },
        { from: "crate", to: "crate", fromColumn: "base", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "one", label: "sits under" },
        { from: "pallet", to: "crate", fromColumn: "crate", toColumn: "id", fromCardinality: "zero-or-one", toCardinality: "one", label: "carries" },
        { from: "pallet", to: "pallet", fromColumn: "load", toColumn: "id", fromCardinality: "one-or-many", toCardinality: "many", label: "is" },
        { from: "pallet", to: "pallet", fromColumn: "id", toColumn: "crate", fromCardinality: "zero-or-one", toCardinality: "many" },
        { from: "crate", to: "pallet", fromColumn: "base", toColumn: "load", fromCardinality: "zero-or-many", toCardinality: "one" },
        { from: "crate", to: "crate", fromColumn: "lid", toColumn: "id", fromCardinality: "many", toCardinality: "zero-or-one", label: "is packed inside the very same" },
        { from: "crate", to: "pallet", fromColumn: "base", toColumn: "id", fromCardinality: "one-or-many", toCardinality: "one", label: "rests on" },
      ],
    });
  });
});

describe("a class's link to itself", () => {
  it("keeps the counts of five such links apart", async () => {
    await drawsKeepingAll({
      type: "class",
      direction: "down",
      nodes: [{ id: "loom", label: "Loom", properties: [], methods: [] }],
      edges: [
        { from: "loom", to: "loom", kind: "composition", fromLabel: "1", toLabel: "1" },
        { from: "loom", to: "loom", kind: "association", label: "shares a heddle with", fromLabel: "1..*", toLabel: "1" },
        { from: "loom", to: "loom", kind: "dependency", label: "winds" },
        { from: "loom", to: "loom", kind: "aggregation", fromLabel: "many", toLabel: "0..1" },
        { from: "loom", to: "loom", kind: "composition", label: "copies", fromLabel: "1", toLabel: "1" },
      ],
    });
  });

  it("keeps its counts off the class beside it", async () => {
    await drawsKeepingAll({
      type: "class",
      direction: "right",
      nodes: [
        {
          id: "hedge",
          label: "Hedgerow",
          stereotype: "abstract",
          properties: [row("height: string", "package"), row("plants: List<Plant>", "private"), row("nests: List<Plant>", "private"), row("owner: string", "protected")],
          methods: [],
        },
        {
          id: "field",
          label: "Paddock",
          stereotype: "interface",
          properties: [row("sown: Date", "package"), row("acres: int", "package")],
          methods: [row("graze(a: int, b: string): void")],
          more: 8,
        },
      ],
      edges: [{ from: "field", to: "field", kind: "composition", fromLabel: "1", toLabel: "0..*", status: "new" }],
    });
  });

  it("leaves no class on top of another", async () => {
    await drawsKeepingAll({
      type: "class",
      direction: "down",
      nodes: [
        {
          id: "kiln",
          label: "Furnace",
          properties: [row("heat: int", "private"), row("loads: List<Batch>", "private"), row("lit: Date", "private"), row("cooled: Date")],
          methods: [row("fire(): void", "private"), row("vent(a: int, b: string): void", "private")],
        },
        { id: "glaze", label: "Coating", stereotype: "abstract", properties: [], methods: [] },
        {
          id: "potter",
          label: "Thrower",
          properties: [row("clay: int", "protected"), row("wheel: string", "protected"), row("pots: List<Batch>", "private")],
          methods: [row("spin(): void"), row("trim(): void", "private"), row("dry(): void", "private")],
        },
        { id: "colour", label: "Pigment", stereotype: "enum", values: [{ text: "COPPER" }, { text: "COBALT" }] },
        { id: "finish", label: "Sheen", stereotype: "enum", values: [{ text: "MATTE" }, { text: "GLOSS" }, { text: "SATIN" }] },
        {
          id: "studio",
          label: "Workshop",
          properties: [row("benches: List<Batch>"), row("lease: string", "package")],
          methods: [row("open(): void", "private"), row("book(a: int, b: string): void"), row("close(a: int, b: string): void")],
        },
      ],
      edges: [
        { from: "colour", to: "colour", kind: "association" },
        { from: "glaze", to: "glaze", kind: "association" },
        { from: "glaze", to: "studio", kind: "association", directed: true },
        { from: "kiln", to: "colour", kind: "implements" },
        { from: "finish", to: "kiln", kind: "association" },
      ],
    });
  });

  it("is drawn when ELK's compaction fails on its lines", async () => {
    await drawsKeepingAll({
      type: "class",
      direction: "down",
      nodes: [
        {
          id: "yard",
          label: "Boatyard",
          properties: [row("launch: Date"), row("crews: List<Sailor>", "package"), row("rigger: string", "protected"), row("berths: int", "package")],
          methods: [],
        },
        { id: "slip", label: "Slipway", properties: [row("length: int", "package")], methods: [row("haul(): void", "private"), row("lift(): void"), row("dock(): void", "private")] },
      ],
      edges: [
        { from: "yard", to: "slip", kind: "implements", label: "moors", fromLabel: "1", toLabel: "*" },
        { from: "slip", to: "yard", kind: "association", label: "moors" },
        { from: "yard", to: "slip", kind: "composition" },
      ],
    });
  });
});

describe("two cards placed next to each other", () => {
  it("may stand further apart than usual for the label and counts on a line between them", async () => {
    await drawsKeepingAll({
      type: "class",
      direction: "right",
      nodes: [
        { id: "shelf", label: "Shelf", properties: [], methods: [] },
        { id: "book", label: "Volume", properties: [row("title: string")], methods: [], place: { right: "shelf" } },
      ],
      edges: [{ from: "shelf", to: "book", kind: "aggregation", label: "stores", fromLabel: "1", toLabel: "0..*" }],
    });
  });

  it("are drawn, not refused, with a label and counts on the line between them", async () => {
    await drawsKeepingAll({
      type: "class",
      direction: "right",
      nodes: [
        { id: "kiln", label: "Kiln", properties: [row("heat: int")], methods: [] },
        { id: "pot", label: "Pot", properties: [row("glaze: string")], methods: [], place: { right: "kiln" } },
      ],
      edges: [{ from: "kiln", to: "pot", kind: "composition", label: "fires them all in", fromLabel: "1", toLabel: "0..*" }],
    });
  });

  it("stand far enough apart for wide counts on the line between them", async () => {
    await drawsKeepingAll({
      type: "class",
      direction: "right",
      nodes: [
        { id: "kiln", label: "Kiln", properties: [], methods: [] },
        { id: "pot", label: "Pot", properties: [], methods: [], place: { right: "kiln" } },
      ],
      edges: [{ from: "kiln", to: "pot", kind: "composition", fromLabel: "WWWWWWWWWWWWWWWWWWWW", toLabel: "MMMMMMMMMMMMMMMMMMMM" }],
    });
  });

  it("are drawn, not refused, with the labels of several lines between them one after another", async () => {
    const inherits = (more: object = {}) => ({ from: "order", to: "doc", kind: "inherits", fromLabel: "0..1", toLabel: "*", ...more });
    const doc = await drawsKeepingAll({
      type: "class",
      direction: "down",
      nodes: [
        { id: "order", label: "Order", properties: [row("total: int", "private")], methods: [] },
        {
          id: "doc",
          label: "Document",
          properties: [],
          methods: [row("print(): void"), row("sign(): void", "private"), row("send(a: int, b: string): void", "private")],
          place: { above: "order" },
        },
      ],
      edges: [inherits(), inherits({ label: "made by" }), inherits({ label: "keeps" })],
    });
    const [order, document] = ["order", "doc"].map((id) => outlineBox(cards(doc).find((card) => card.getAttribute("data-id") === id)!));
    expect(order!.y - (document!.y + document!.height)).toBeGreaterThan(NEAR);
  });

  it("may stand more than NEAR apart for a long label on the line between them", async () => {
    const doc = await drawsKeepingAll({
      type: "class",
      direction: "right",
      nodes: [
        { id: "kiln", label: "Kiln", properties: [], methods: [] },
        { id: "pot", label: "Pot", properties: [], methods: [], place: { right: "kiln" } },
      ],
      edges: [{ from: "kiln", to: "pot", kind: "association", label: "fires every pot on the shelf once it has dried out overnight" }],
    });
    const [kiln, pot] = ["kiln", "pot"].map((id) => outlineBox(cards(doc).find((card) => card.getAttribute("data-id") === id)!));
    expect(pot!.x - (kiln!.x + kiln!.width)).toBeGreaterThan(NEAR);
  });

  it("stay near each other when nothing between them may widen their gap", async () => {
    const tidy = "Keeps the yard in order.";
    await drawsKeepingAll({
      type: "er",
      direction: "down",
      nodes: [
        { id: "hive", label: "hive_a", columns: [column("id", "uuid", { pk: true }), column("swarm", "date", { fk: true }), column("queen", "text", { fk: true }), column("notes", "varchar(200)"), column("box", "varchar(200)")] },
        {
          id: "apiary",
          label: "apiary_b",
          description: tidy,
          columns: [column("id", "uuid", { pk: true }), column("since", "timestamptz"), column("owner", "int", { fk: true }), column("notes", "varchar(200)"), column("plot", "uuid"), column("lease", "int", { fk: true })],
        },
        { id: "frame", label: "frame_c", columns: [column("id", "uuid", { pk: true }), column("hive", "int", { fk: true }), column("wax", "text", { fk: true }), column("batch", "uuid"), column("depth", "int")] },
        { id: "comb", label: "comb_d", columns: [column("id", "uuid", { pk: true })] },
        { id: "smoke", label: "smoke_e", description: "One record for each visit to the hives, kept for a season.", columns: [column("id", "uuid", { pk: true })], place: { above: "frame" } },
        {
          id: "harvest",
          label: "harvest_f",
          columns: [
            column("id", "uuid", { pk: true }),
            column("jar", "uuid"),
            column("kilos", "int"),
            column("grade", "int"),
            column("label", "text"),
            column("taken", "date", { fk: true }),
            column("flora", "text"),
            column("notes", "text"),
          ],
        },
        { id: "keeper", label: "keeper_g", columns: [column("id", "uuid", { pk: true }), column("name", "text"), column("phone", "varchar(200)")], more: 4 },
        { id: "visit", label: "visit_h", description: tidy, columns: [column("id", "uuid", { pk: true }), column("day", "date"), column("hour", "timestamptz", { fk: true }), column("notes", "varchar(200)")] },
        {
          id: "market",
          label: "market_i",
          columns: [column("id", "uuid", { pk: true }), column("stall", "text"), column("pitch", "int", { fk: true, unique: true }), column("fee", "timestamptz", { fk: true, nullable: true }), column("town", "uuid")],
          more: 11,
        },
        { id: "queen", label: "queen_j", columns: [column("id", "uuid", { pk: true }), column("mother", "int"), column("born", "timestamptz"), column("breed", "text")], more: 6 },
      ],
      edges: [
        { from: "queen", to: "queen", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "one", label: "heads" },
        { from: "harvest", to: "queen", fromColumn: "id", fromCardinality: "one-or-many", toCardinality: "zero-or-one", label: "came from" },
        { from: "apiary", to: "comb", fromColumn: "owner", toColumn: "id", fromCardinality: "many", toCardinality: "one", label: "has" },
        { from: "smoke", to: "smoke", toColumn: "id", fromCardinality: "one", toCardinality: "zero-or-one", label: "calms" },
        { from: "comb", to: "frame", fromColumn: "id", toColumn: "id", fromCardinality: "one-or-many", toCardinality: "one" },
        { from: "comb", to: "harvest", fromColumn: "id", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "zero-or-one", enforced: false },
        { from: "queen", to: "queen", fromColumn: "mother", toColumn: "id", fromCardinality: "one-or-many", toCardinality: "one", label: "came from" },
        { from: "comb", to: "market", fromColumn: "id", fromCardinality: "one-or-many", toCardinality: "zero-or-one" },
        { from: "queen", to: "queen", fromColumn: "mother", toColumn: "id", fromCardinality: "one-or-many", toCardinality: "one", label: "came from" },
        { from: "comb", to: "comb", fromColumn: "id", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "zero-or-one", label: "heads", enforced: false },
      ],
    } as Diagram);
  });
});

describe("tables going down, with areas", () => {
  it("keeps every line off the tables it doesn't join, when ELK's own picture runs some through them", async () => {
    await drawsKeepingAll({
      type: "er",
      direction: "down",
      nodes: [
        { id: "zephyr_0", label: "zephyr_0", area: "zone0", description: "Lists the crates on the quay.", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "varchar(200)" }, { name: "col_1", type: "int" }, { name: "col_2", type: "text" }, { name: "col_3", type: "date" }] },
        { id: "kingdom_1", label: "kingdom_1", area: "zone1", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "timestamptz" }, { name: "col_1", type: "date" }, { name: "col_2", type: "uuid" }, { name: "col_3", type: "timestamptz", fk: true }] },
        { id: "ribbon_2", label: "ribbon_2", area: "zone1", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "timestamptz" }, { name: "col_1", type: "varchar(200)" }] },
        { id: "granite_3", label: "granite_3", area: "zone1", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "timestamptz" }] },
        { id: "kestrel_4", label: "kestrel_4", status: "unchanged", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "text" }, { name: "col_1", type: "text", fk: true }, { name: "col_2", type: "int" }, { name: "col_3", type: "uuid", fk: true }] },
        { id: "vessel_5", label: "vessel_5", area: "zone1", description: "Lists the crates on the quay.", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "int" }] },
        { id: "granite_6", label: "granite_6", area: "zone1", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "date" }] },
        { id: "ribbon_7", label: "ribbon_7", area: "zone1", status: "removed", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "text" }] },
        { id: "kingdom_8", label: "kingdom_8", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "text", fk: true }, { name: "col_1", type: "int", fk: true }, { name: "col_2", type: "int" }, { name: "col_3", type: "date" }] },
        { id: "vessel_9", label: "vessel_9", area: "zone0", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "varchar(200)" }] },
        { id: "kingdom_10", label: "kingdom_10", area: "zone1", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "varchar(200)" }] },
        { id: "ribbon_11", label: "ribbon_11", area: "zone1", status: "changed", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "varchar(200)" }] },
        { id: "otter_12", label: "otter_12", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "varchar(200)", fk: true }, { name: "col_1", type: "text", fk: true }] },
        { id: "garnet_13", label: "garnet_13", area: "zone1", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "int" }, { name: "col_1", type: "varchar(200)" }] },
        { id: "vessel_14", label: "vessel_14", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "varchar(200)" }, { name: "col_1", type: "text", nullable: true }, { name: "col_2", type: "uuid", unique: true }] },
        { id: "lattice_15", label: "lattice_15", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "varchar(200)", fk: true }, { name: "col_1", type: "timestamptz", fk: true }, { name: "col_2", type: "date", fk: true }], more: 7 },
        { id: "granite_16", label: "granite_16", area: "zone0", columns: [{ name: "id", type: "uuid", pk: true }, { name: "col_0", type: "timestamptz" }, { name: "col_1", type: "timestamptz" }, { name: "col_2", type: "varchar(200)" }, { name: "col_3", type: "uuid", nullable: true }] },
        { id: "dahlia_17", label: "dahlia_17", area: "zone1", status: "new", columns: [{ name: "id", type: "uuid", pk: true }] },
      ],
      edges: [
        { from: "ribbon_7", to: "lattice_15", fromColumn: "col_0", fromCardinality: "many", toCardinality: "one" },
        { from: "kingdom_8", to: "kingdom_8", fromColumn: "col_2", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "one" },
        { from: "granite_16", to: "lattice_15", fromColumn: "col_2", toColumn: "id", fromCardinality: "one", toCardinality: "zero-or-one" },
        { from: "garnet_13", to: "zephyr_0", fromColumn: "col_0", toColumn: "id", fromCardinality: "many", toCardinality: "zero-or-one", label: "rows", status: "changed" },
        { from: "zephyr_0", to: "granite_6", fromColumn: "id", fromCardinality: "zero-or-many", toCardinality: "zero-or-one", label: "rows" },
        { from: "lattice_15", to: "ribbon_7", toColumn: "id", fromCardinality: "one-or-many", toCardinality: "zero-or-one" },
        { from: "granite_6", to: "granite_6", fromColumn: "id", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "one", label: "loads" },
        { from: "ribbon_11", to: "ribbon_11", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "zero-or-one" },
        { from: "ribbon_2", to: "zephyr_0", fromColumn: "col_1", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "zero-or-one", label: "rows" },
        { from: "lattice_15", to: "vessel_5", fromColumn: "col_2", toColumn: "id", fromCardinality: "one-or-many", toCardinality: "zero-or-one", label: "sent by" },
        { from: "vessel_14", to: "kingdom_1", fromColumn: "id", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "zero-or-one", label: "has", enforced: false },
        { from: "ribbon_11", to: "kingdom_10", fromColumn: "col_0", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "zero-or-one" },
        { from: "kestrel_4", to: "kestrel_4", fromColumn: "col_0", toColumn: "id", fromCardinality: "zero-or-many", toCardinality: "zero-or-one", label: "is sent to" },
        { from: "granite_3", to: "granite_6", toColumn: "id", fromCardinality: "many", toCardinality: "one", label: "rows" },
        { from: "vessel_5", to: "garnet_13", fromColumn: "id", toColumn: "id", fromCardinality: "many", toCardinality: "one" },
        { from: "vessel_5", to: "garnet_13", toColumn: "id", fromCardinality: "many", toCardinality: "one", label: "rows" },
      ],
      areas: [{ id: "zone0", label: "Quayside end" }, { id: "zone1", label: "Market stall" }],
    } as Diagram);
  });
});
