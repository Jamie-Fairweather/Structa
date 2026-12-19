import type { Document, Element } from "@xmldom/xmldom";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { before, packed, runsOf, sharedStretch, type Direction, type Run } from "./helpers/compact";
import { HARD_RULES } from "./helpers/hard-rules";
import {
  cardById,
  connectorEnds,
  connectors,
  distanceToShape,
  lineEnds,
  lineParts,
  lines,
  outlineBox,
  outlineOf,
  overlapsAlong,
  pills,
  polygonOf,
  svgDoc,
  type Box,
  type Point,
} from "./helpers/svg";

// ELK is watched at its loader, so `packed` can check each picture against ELK's own arrangement.
vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));

/**
 * Flowcharts in the compact layout: steps packed closer than ELK lays them
 * out, kept in order along the flow, loops back running round the side,
 * notes beside the steps they're about, and every line meeting each shape
 * on its outline, and decision loops that read cleanly. Every big test
 * diagram is first checked to be packed, so that none passes on ELK's own
 * picture; a small one's loop must read cleanly however it's laid out.
 */

const JOBS = [
  "Turn the compost",
  "Weed the onion bed",
  "Mend the fence",
  "Sow the broad beans",
  "Net the brassicas",
  "Fill the water butts",
  "Prune the apple tree",
  "Clear the shed",
  "Edge the paths",
  "Pick the rhubarb",
];

/** The last word of a job, as its id: "compost", "bed", "fence" and so on. */
const idOf = (job: string) => job.split(" ").at(-1)!.toLowerCase();

/**
 * A work day at an allotment: the jobs handed out, done side by side, then
 * checked, looping back to hand out what's left, with two notes. ELK lays
 * the jobs out in one long row going down, six of them, and one long
 * column going right, ten.
 */
function allotment(direction: Direction) {
  const jobs = JOBS.slice(0, direction === "down" ? 6 : 10);
  return {
    type: "flow",
    direction,
    nodes: [
      { id: "gates", label: "Open the allotment gates", shape: "start" },
      { id: "rota", label: "Hand out the jobs", shape: "step" },
      ...jobs.map((label) => ({ id: idOf(label), label, shape: "step" })),
      { id: "done", label: "Every job done?", shape: "decision" },
      { id: "tea", label: "Share a pot of tea", shape: "io" },
      { id: "lock", label: "Lock the gates", shape: "end" },
      { id: "posts", label: "Spare posts are behind the shed", shape: "note", about: "fence" },
      { id: "dusk", label: "Stop at dusk whatever is left", shape: "note", about: "done" },
    ],
    edges: [
      { from: "gates", to: "rota" },
      ...jobs.map((job) => ({ from: "rota", to: idOf(job) })),
      ...jobs.map((job) => ({ from: idOf(job), to: "done" })),
      { from: "done", to: "rota", label: "not yet" },
      { from: "done", to: "tea", label: "yes" },
      { from: "tea", to: "lock" },
    ],
  };
}

/** The line drawn for an edge of the allotment, by its two ends. */
function lineBetween(doc: Document, from: string, to: string) {
  const line = lines(doc).find((l) => l.getAttribute("data-from") === from && l.getAttribute("data-to") === to);
  if (!line) throw new Error(`no line from ${from} to ${to}`);
  return line;
}

describe.each<Direction>(["down", "right"])("a flowchart in the compact layout, going %s", (direction) => {
  const input = allotment(direction);
  const drawn = packed(input);

  it("keeps the hard rules", async () => {
    const doc = await drawn;
    for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
  });

  it("keeps every step after the one before it along the flow", async () => {
    const doc = await drawn;
    const forward = allotment(direction).edges.filter((edge) => !(edge.from === "done" && edge.to === "rota"));
    for (const { from, to } of forward) expect(before(doc, from, to, direction), `${from} before ${to}`).toBe(true);
  });

  it("runs the loop back round the side: across the flow out of the check and into the step it goes back to, along no other line", async () => {
    const doc = await drawn;
    const back = lineBetween(doc, "done", "rota");
    const runs = runsOf(lineParts(back).route);
    // Going down, a run across the flow is level; going right, upright.
    const across = direction === "down";
    expect(runs[0]!.level, "out of the check").toBe(across);
    expect(runs.at(-1)!.level, "into the step").toBe(across);
    expect(before(doc, "rota", "done", direction), "back against the flow").toBe(true);
    const route = lineParts(back).route;
    for (const other of lines(doc).filter((l) => l !== back)) expect(sharedStretch(route, lineParts(other).route), other.getAttribute("data-id")!).toBe(0);
  });

  it("puts each note beside the step it's about, joined by a short straight connector", async () => {
    const doc = await drawn;
    expect(connectors(doc)).toHaveLength(2);
    for (const connector of connectors(doc)) {
      const [note, about] = [connector.getAttribute("data-from")!, connector.getAttribute("data-to")!];
      const [start, end] = connectorEnds(connector);
      const level = Math.abs(start.y - end.y) < 0.5;
      expect(level || Math.abs(start.x - end.x) < 0.5, `${note}'s connector is straight`).toBe(true);
      expect(Math.hypot(end.x - start.x, end.y - start.y), `${note}'s connector is short`).toBeLessThanOrEqual(40);
      // Beside: a level connector joins cards side by side, an upright one cards one above the other.
      const [noteBox, aboutBox] = [outlineBox(cardById(doc, note)), outlineBox(cardById(doc, about))];
      expect(overlapsAlong(noteBox, aboutBox, level ? "y" : "x"), `${note} beside ${about}`).toBe(true);
    }
  });

  it("ends every line and connector on the outline of each shape it joins", async () => {
    const doc = await drawn;
    const joined = [...lines(doc).map((line) => ({ el: line, ends: lineEnds(line) })), ...connectors(doc).map((c) => ({ el: c, ends: connectorEnds(c) }))];
    for (const { el, ends } of joined) {
      const [from, to] = [cardById(doc, el.getAttribute("data-from")!), cardById(doc, el.getAttribute("data-to")!)];
      expect(distanceToShape(ends[0], from), `${el.getAttribute("data-id")} leaves ${from.getAttribute("data-id")}`).toBeLessThanOrEqual(1);
      expect(distanceToShape(ends[1], to), `${el.getAttribute("data-id")} reaches ${to.getAttribute("data-id")}`).toBeLessThanOrEqual(1);
    }
  });

  it("starts the check's answer on to the next step at one of the diamond's corners", async () => {
    const doc = await drawn;
    const corners = polygonOf(outlineOf(cardById(doc, "done")));
    expect(corners).toHaveLength(4);
    const [start] = lineEnds(lineBetween(doc, "done", "tea"));
    expect(Math.min(...corners.map((c) => Math.hypot(c.x - start.x, c.y - start.y)))).toBeLessThanOrEqual(1);
  });
});

const PICNIC = [
  "Bake the rolls",
  "Toss the salad",
  "Squeeze the lemonade",
  "Shake out the rug",
  "Boil the eggs",
  "Slice the cake",
  "Fill the flask",
  "Find the ball",
  "Pick the strawberries",
  "Wrap the sandwiches",
];

/**
 * Getting ready for a picnic: the jobs on the list done side by side, then
 * a check that everything's in the basket, which loops through fetching
 * what's missing, and with `steps` 2 through packing it too, and back to
 * the check, with a note about the check and one about a job. ELK lays the
 * jobs out in one long row going down, six of them, and one long column
 * going right, ten.
 */
function picnic(direction: Direction, steps: 1 | 2 = 1) {
  const jobs = PICNIC.slice(0, direction === "down" ? 6 : 10);
  return {
    type: "flow",
    direction,
    nodes: [
      { id: "sunny", label: "Wake to a sunny day", shape: "start" },
      { id: "list", label: "Write the picnic list", shape: "step" },
      ...jobs.map((label) => ({ id: idOf(label), label, shape: "step" })),
      { id: "packed", label: "Everything in?", shape: "decision" },
      { id: "fetch", label: "Fetch what's missing", shape: "step" },
      ...(steps === 2 ? [{ id: "basket", label: "Pack it in the basket", shape: "step" }] : []),
      { id: "park", label: "Set off for the park", shape: "end" },
      { id: "ice", label: "Keep the lemonade on ice", shape: "note", about: "lemonade" },
      { id: "forks", label: "Count the forks twice", shape: "note", about: "packed" },
    ],
    edges: [
      { from: "sunny", to: "list" },
      ...jobs.map((job) => ({ from: "list", to: idOf(job) })),
      ...jobs.map((job) => ({ from: idOf(job), to: "packed" })),
      { from: "packed", to: "park", label: "yes" },
      { from: "packed", to: "fetch", label: "something's missing" },
      ...(steps === 2 ? [{ from: "fetch", to: "basket" }] : []),
      { from: steps === 2 ? "basket" : "fetch", to: "packed", label: "check again" },
    ],
  };
}

/** How many times two routes cross: a level run of one through an upright run of the other, inside both. */
function crossingsBetween(a: readonly Point[], b: readonly Point[]): number {
  const cross = (r: Run, s: Run) => r.level && !s.level && s.at > r.from && s.at < r.to && r.at > s.from && r.at < s.to;
  let found = 0;
  for (const r of runsOf(a)) for (const s of runsOf(b)) if (cross(r, s) || cross(s, r)) found++;
  return found;
}

/** How far apart two boxes are: the wider of the gaps between them across and down, negative when they overlap. */
function gapBetween(a: Box, b: Box): number {
  return Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height));
}


/** A decision loop by its cards' ids: the decision, the card the line back leaves, and the cards round the loop in order between them. */
interface Loop {
  readonly decision: string;
  readonly round: readonly string[];
}

/**
 * Checks that a decision loop reads cleanly: no line round the loop crosses
 * the line back, the line back meets the decision at a corner across the
 * flow, not where the flow comes in or goes on, and the line out's label and
 * the line back's keep well apart.
 */
function expectCleanLoop(doc: Document, { decision, round }: Loop, direction: Direction) {
  const back = lineBetween(doc, round.at(-1)!, decision);
  const along = [decision, ...round].slice(1).map((to, k) => lineBetween(doc, [decision, ...round][k]!, to));
  for (const line of along) expect(crossingsBetween(lineParts(line).route, lineParts(back).route), `${line.getAttribute("data-id")} crosses the line back`).toBe(0);

  const corners = polygonOf(outlineOf(cardById(doc, decision)));
  expect(corners).toHaveLength(4);
  // Going down, the corners across the flow are the left and right ones; going right, the top and bottom ones.
  const axis = direction === "down" ? "x" : "y";
  const across = [corners.reduce((a, b) => (b[axis] < a[axis] ? b : a)), corners.reduce((a, b) => (b[axis] > a[axis] ? b : a))];
  const [, end] = lineEnds(back);
  expect(Math.min(...across.map((c) => Math.hypot(c.x - end.x, c.y - end.y))), `the line back ends at (${end.x}, ${end.y})`).toBeLessThanOrEqual(1);

  const labelOf = (line: Element) => pills(doc).find((pill) => pill.line === line.getAttribute("data-id"))!.box;
  expect(gapBetween(labelOf(along[0]!), labelOf(back)), "between the labels").toBeGreaterThanOrEqual(16);
}

describe.each<[Direction, 1 | 2]>([
  ["down", 1],
  ["right", 1],
  ["down", 2],
  ["right", 2],
])("a decision's loop in the compact layout, going %s, through %i step(s)", (direction, steps) => {
  // Going right, the loop through two steps needs room round the side, and leaves the picture a little less tight.
  const input = picnic(direction, steps);
  const drawn = packed(input, svgDoc, steps === 2 ? 0.95 : 0.9);

  it("keeps the hard rules", async () => {
    const doc = await drawn;
    for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
  });

  it("reads cleanly: the lines round it never cross the line back, which comes into the decision at a corner across the flow, and the labels keep apart", async () => {
    expectCleanLoop(await drawn, { decision: "packed", round: steps === 2 ? ["fetch", "basket"] : ["fetch"] }, direction);
  });
});

/**
 * Brewing a pot of tea: one check, and a loop back to it while the tea
 * brews. Too small to pack much closer than ELK lays it out, so it's not
 * checked to be packed.
 */
function teapot(direction: Direction) {
  return {
    type: "flow",
    direction,
    nodes: [
      { id: "boil", label: "Boil the kettle", shape: "start" },
      { id: "pour", label: "Pour onto the leaves", shape: "step" },
      { id: "strong", label: "Strong enough?", shape: "decision" },
      { id: "brew", label: "Let it brew a little longer", shape: "step" },
      { id: "drink", label: "Pour a cup", shape: "end" },
    ],
    edges: [
      { from: "boil", to: "pour" },
      { from: "pour", to: "strong" },
      { from: "strong", to: "brew", label: "no" },
      { from: "brew", to: "strong", label: "a minute later" },
      { from: "strong", to: "drink", label: "yes" },
    ],
  };
}

const FLOW_NOTES = JSON.parse(readFileSync(new URL("../examples/flow-notes.json", import.meta.url), "utf8")) as { nodes: object[] };

describe.each<Direction>(["down", "right"])("a decision's loop in a small flowchart, going %s", (direction) => {
  it("reads cleanly in a pot of tea", async () => {
    expectCleanLoop(await svgDoc(teapot(direction)), { decision: "strong", round: ["brew"] }, direction);
  });

  it("reads cleanly in the sourdough starter example, with a note beside the decision", async () => {
    expectCleanLoop(await svgDoc({ ...FLOW_NOTES, direction }), { decision: "doubled", round: ["warmer"] }, direction);
  });
});

describe("the sourdough starter example, going down", () => {
  it("keeps its steps in one straight column, though a note beside the check gives way to the loop", async () => {
    const doc = await svgDoc(FLOW_NOTES);
    for (const [from, to] of [
      ["morning", "discard"],
      ["discard", "weigh"],
      ["weigh", "stir"],
      ["stir", "doubled"],
    ] as const) {
      expect(runsOf(lineParts(lineBetween(doc, from, to)).route), `${from} to ${to}`).toHaveLength(1);
    }
  });
});
