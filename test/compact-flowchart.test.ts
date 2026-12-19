import type { Document } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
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
  type Box,
  type Point,
} from "./helpers/svg";

/**
 * Flowcharts in the compact layout: steps packed closer than ELK lays them
 * out, kept in order along the flow, loops back running round the side,
 * notes beside the steps they're about, and every line meeting each shape
 * on its outline. Every test diagram is first checked to be packed, so that
 * none passes on ELK's own picture.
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
  const drawn = packed(allotment(direction));

  it("keeps the hard rules", async () => {
    const doc = await drawn;
    for (const rule of HARD_RULES) expect(rule.breaches(doc), rule.name).toEqual([]);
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
 * what's missing and back to the check, with a note about the check and
 * one about a job. ELK lays the jobs out in one long row going down, six
 * of them, and one long column going right, ten.
 */
function picnic(direction: Direction) {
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
      { from: "fetch", to: "packed", label: "check again" },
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

describe.each<Direction>(["down", "right"])("a decision's loop in the compact layout, going %s", (direction) => {
  const drawn = packed(picnic(direction));

  it("keeps the hard rules", async () => {
    const doc = await drawn;
    for (const rule of HARD_RULES) expect(rule.breaches(doc), rule.name).toEqual([]);
  });

  it("runs the line out to the step and the line back from it without crossing", async () => {
    const doc = await drawn;
    const [out, back] = [lineBetween(doc, "packed", "fetch"), lineBetween(doc, "fetch", "packed")];
    expect(crossingsBetween(lineParts(out).route, lineParts(back).route)).toBe(0);
  });

  it("brings the line back into the decision at a corner across the flow, not where the flow comes in or goes on", async () => {
    const doc = await drawn;
    const corners = polygonOf(outlineOf(cardById(doc, "packed")));
    expect(corners).toHaveLength(4);
    // Going down, the corners across the flow are the left and right ones; going right, the top and bottom ones.
    const axis = direction === "down" ? "x" : "y";
    const across = [corners.reduce((a, b) => (b[axis] < a[axis] ? b : a)), corners.reduce((a, b) => (b[axis] > a[axis] ? b : a))];
    const [, end] = lineEnds(lineBetween(doc, "fetch", "packed"));
    expect(Math.min(...across.map((c) => Math.hypot(c.x - end.x, c.y - end.y))), `ends at (${end.x}, ${end.y})`).toBeLessThanOrEqual(1);
  });

  it("keeps the two lines' labels well apart", async () => {
    const doc = await drawn;
    const labelOf = (from: string, to: string) => pills(doc).find((pill) => pill.line === lineBetween(doc, from, to).getAttribute("data-id"))!.box;
    expect(gapBetween(labelOf("packed", "fetch"), labelOf("fetch", "packed"))).toBeGreaterThanOrEqual(16);
  });
});
