import type { Document } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { before, packed, runsOf, sharedStretch, type Direction } from "./helpers/compact";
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
  polygonOf,
  type Box,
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

/** Whether two boxes overlap along an axis: side by side going across x, one above the other going across y. */
function overlapAlong(a: Box, b: Box, axis: "x" | "y"): boolean {
  return axis === "y" ? a.y < b.y + b.height && b.y < a.y + a.height : a.x < b.x + b.width && b.x < a.x + a.width;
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
      expect(overlapAlong(noteBox, aboutBox, level ? "y" : "x"), `${note} beside ${about}`).toBe(true);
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
