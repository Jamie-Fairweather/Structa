import type { Document } from "@xmldom/xmldom";
import { expect } from "vitest";
import { cardById, cards, outlineBox, svgDoc, type Box, type Point } from "./svg";

/**
 * Helpers for tests of the compact layout, which some diagrams without area
 * boxes get: cards packed closer than ELK lays them out, keeping the reading
 * order, and every line drawn again round them.
 */

export type Direction = "down" | "right";

/** The box round every card in a picture. */
export function cardBounds(doc: Document): Box {
  const boxes = cards(doc).map(outlineBox);
  const [left, top] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
  return { x: left, y: top, width: Math.max(...boxes.map((b) => b.x + b.width)) - left, height: Math.max(...boxes.map((b) => b.y + b.height)) - top };
}

/**
 * The picture of `input`, drawn by `draw`, once it's checked to be packed:
 * its cards fill a box at most `most` the size of ELK's cards' box, a tenth
 * smaller unless said, laid out with every card in one area box, as ELK lays
 * out every diagram with area boxes. So a test of the compact layout fails,
 * rather than passing on ELK's own picture, when it quietly falls back.
 */
export async function packed(input: { nodes: readonly object[] }, draw: (input: object) => Promise<Document> = svgDoc, most = 0.9): Promise<Document> {
  const doc = await draw(input);
  const elk = await svgDoc({ ...input, groupAreas: true, areas: [{ id: "all", label: "All" }], nodes: input.nodes.map((node) => ({ ...node, area: "all" })) });
  const [ours, theirs] = [cardBounds(doc), cardBounds(elk)];
  expect(ours.width * ours.height, "packed tighter than ELK lays it out").toBeLessThanOrEqual(most * theirs.width * theirs.height);
  return doc;
}

/** Whether card `a` ends before card `b` starts along the flow: above it going down, left of it going right. */
export function before(doc: Document, a: string, b: string, direction: Direction): boolean {
  const [first, then] = [outlineBox(cardById(doc, a)), outlineBox(cardById(doc, b))];
  return direction === "down" ? first.y + first.height <= then.y : first.x + first.width <= then.x;
}

/** A run of a route between two of its points, level or upright: where it is across, and the stretch it covers along. */
export interface Run {
  readonly level: boolean;
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

/** A route's level and upright runs, its bends squared off at their control points. */
export function runsOf(route: readonly Point[]): Run[] {
  return route.slice(1).flatMap((b, k): Run[] => {
    const a = route[k]!;
    if (Math.abs(a.y - b.y) < 0.01 && Math.abs(a.x - b.x) > 0.01) return [{ level: true, at: a.y, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) }];
    if (Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) > 0.01) return [{ level: false, at: a.x, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) }];
    return [];
  });
}

/** How long a stretch two routes run along together. */
export function sharedStretch(a: readonly Point[], b: readonly Point[]): number {
  let shared = 0;
  for (const r of runsOf(a)) {
    for (const s of runsOf(b)) {
      if (r.level !== s.level || Math.abs(r.at - s.at) > 0.5) continue;
      shared += Math.max(0, Math.min(r.to, s.to) - Math.max(r.from, s.from));
    }
  }
  return shared;
}
