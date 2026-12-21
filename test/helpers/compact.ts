/**
 * Checks on pictures drawn by the compact layout: that a picture really was
 * packed, where its cards sit along the flow, how its lines run beside one
 * another, and how far out of their way they go.
 */
import type { Document } from "@xmldom/xmldom";
import { expect } from "vitest";
import { elkLayout, rememberElkLayout } from "./elk";
import { areaBoxes, cardById, cards, lineParts, lines, outlineBox, svgDoc, type Box, type Point } from "./svg";

export type Direction = "down" | "right";

/** The box round every card in a picture. */
export function cardBounds(doc: Document): Box {
  return boundsOf(cards(doc).map(outlineBox));
}

/** The box round some boxes. */
function boundsOf(boxes: readonly Box[]): Box {
  const [left, top] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
  return { x: left, y: top, width: Math.max(...boxes.map((b) => b.x + b.width)) - left, height: Math.max(...boxes.map((b) => b.y + b.height)) - top };
}

/**
 * How much nearer each other two cards' middles must be than ELK put them
 * to count as moved nearer: the compact layout puts a diamond's or a
 * pill's middle on its routing grid, whose step this is.
 */
const NUDGE = 8;

/**
 * The picture of `input`, drawn by `draw`, once it's checked to be packed
 * by the compact layout, so a test that draws through it fails on a quiet
 * fallback to ELK's own arrangement, whether with ELK's lines or with lines
 * drawn again round it. Some two cards sit nearer each other, across or
 * along, than ELK put them: drawing lines again round ELK's arrangement
 * only ever moves cards apart, to make room. And its cards, and its area
 * boxes when they're drawn, fill a box at most `most` the size of the box
 * round them in ELK's own arrangement, a tenth smaller unless said. ELK's
 * arrangement is read at its loader, so a test file that draws through it
 * mocks the loader with `watchedElk` (see `elk.ts`).
 */
export async function packed(input: object, draw: (input: object) => Promise<Document> = svgDoc, most = 0.9): Promise<Document> {
  const doc = await draw(input);
  rememberElkLayout(doc);
  const elk = elkLayout();
  const ours = cards(doc).map(outlineBox);
  expect(ours.length, "a card drawn for each card ELK placed").toBe(elk.cards.length);
  const middle = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const [at, was] = [ours.map(middle), elk.cards.map(middle)];
  const nearer = (a: number, b: number, axis: "x" | "y") => Math.abs(at[a]![axis] - at[b]![axis]) < Math.abs(was[a]![axis] - was[b]![axis]) - NUDGE;
  const moved = at.some((_, a) => at.some((_, b) => b > a && (nearer(a, b, "x") || nearer(a, b, "y"))));
  expect(moved, "some two cards nearer each other than ELK put them").toBe(true);
  const [packedBox, elkBox] = [boundsOf([...ours, ...areaBoxes(doc).map(({ box }) => box)]), boundsOf([...elk.cards, ...elk.areas])];
  expect(packedBox.width * packedBox.height, "packed tighter than ELK lays it out").toBeLessThanOrEqual(most * elkBox.width * elkBox.height);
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

/** How many times two routes cross: a level run of one through an upright run of the other, not just touching it. */
export function crossingsBetween(a: readonly Point[], b: readonly Point[]): number {
  const inside = (v: number, from: number, to: number) => v > from + 0.5 && v < to - 0.5;
  let count = 0;
  for (const r of runsOf(a)) {
    for (const s of runsOf(b)) {
      if (r.level === s.level) continue;
      const [level, upright] = r.level ? [r, s] : [s, r];
      if (inside(upright.at, level.from, level.to) && inside(level.at, upright.from, upright.to)) count++;
    }
  }
  return count;
}

/** Every two lines of different statuses in a picture, a line with none counted as unchanged, and how long a stretch they share. */
export function blends(doc: Document): string[] {
  const drawn = lines(doc).map((line) => ({ id: line.getAttribute("data-id")!, status: line.getAttribute("data-status") ?? "unchanged", route: lineParts(line).route }));
  return drawn.flatMap((a, k) =>
    drawn
      .slice(k + 1)
      .filter((b) => a.status !== b.status && sharedStretch(a.route, b.route) > 1)
      .map((b) => `${a.id} (${a.status}) along ${b.id} (${b.status})`),
  );
}

/**
 * Every line in a picture between two cards that runs more than `factor`
 * times as far as the shortest right-angle route between its two ends, as
 * if no card stood in its way, plus `margin` px: room to run out of its
 * cards and round one in the way.
 */
export function detours(doc: Document, factor: number, margin: number): string[] {
  return lines(doc).flatMap((line) => {
    if (line.getAttribute("data-from") === line.getAttribute("data-to")) return [];
    const { route } = lineParts(line);
    // The route's corners' control points square it off, so its length is how far it runs across and down.
    const length = route.slice(1).reduce((sum, p, k) => sum + Math.abs(p.x - route[k]!.x) + Math.abs(p.y - route[k]!.y), 0);
    const [a, b] = [route[0]!, route.at(-1)!];
    const shortest = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    return length > factor * shortest + margin ? [`${line.getAttribute("data-id")} runs ${Math.round(length)} px where ${Math.round(shortest)} would do`] : [];
  });
}
