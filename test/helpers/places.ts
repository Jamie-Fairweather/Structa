/**
 * Checks on cards placed with "place", read from what's drawn: that each
 * card placed at an edge lies at least as far that way as everything else
 * in its frame, and each card placed next to another sits on that side of
 * it, overlapping it, with nothing between them.
 */
import type { Document, Element } from "@xmldom/xmldom";
import { expect } from "vitest";
import { HARD_RULES, hardRulesDoc } from "./hard-rules";
import { areaBoxes, byClassIn, cards, connectors, drawnTextBoxes, fontFaceRules, lines, outlineBox, pills, type Box } from "./svg";

export type Place = "top" | "bottom" | "left" | "right";
export const PLACES: readonly Place[] = ["top", "bottom", "left", "right"];

/** How far a box reaches toward an edge: the further, the more. */
function reach(box: Box, place: Place): number {
  switch (place) {
    case "top":
      return -box.y;
    case "bottom":
      return box.y + box.height;
    case "left":
      return -box.x;
    case "right":
      return box.x + box.width;
  }
}

/** How much further than a placed card anything may reach, for rounding in the SVG's numbers. */
const ROUNDING = 0.01;

/**
 * Every way the card `id`, placed at `place`, isn't at that edge: each card
 * drawn further that way, and each area box, naming it. The card goes with
 * the notes about it, which may reach further than the card itself. Without
 * area boxes every other card counts; with them, the cards in the placed
 * card's own area and the boxes of the areas inside it, or every card and
 * box for a card in no area. Cards are measured by their drawn outlines,
 * without the badges and tags on their borders.
 */
export function placeBreaches(doc: Document, id: string, place: Place): string[] {
  const all = cards(doc);
  const idOf = (card: Element) => card.getAttribute("data-id")!;
  const notes = new Set(connectors(doc).flatMap((c) => (c.getAttribute("data-to") === id ? [c.getAttribute("data-from")!] : [])));
  const group = all.filter((card) => idOf(card) === id || notes.has(idOf(card)));
  if (!group.some((card) => idOf(card) === id)) return [`no card ${id}`];
  const own = Math.max(...group.map((card) => reach(outlineBox(card), place)));
  const boxes = areaBoxes(doc);
  const parentOf = new Map(boxes.map(({ id: area, parent }) => [area, parent]));
  const frame = boxes.length > 0 ? (group.find((card) => idOf(card) === id)!.getAttribute("data-area") ?? undefined) : undefined;
  /** Whether `area` is inside the frame, at any depth, or is it: everything is, without a frame. */
  const inFrame = (area: string | undefined) => {
    if (frame === undefined) return true;
    for (let at = area; at !== undefined; at = parentOf.get(at)) if (at === frame) return true;
    return false;
  };
  const breaches: string[] = [];
  for (const card of all) {
    if (group.includes(card) || !inFrame(card.getAttribute("data-area") ?? undefined)) continue;
    const further = reach(outlineBox(card), place) - own;
    if (further > ROUNDING) breaches.push(`${idOf(card)} is ${further.toFixed(2)} px further ${place} than ${id}`);
  }
  for (const { id: area, box } of boxes) {
    if (area === frame || !inFrame(area)) continue;
    const further = reach(box, place) - own;
    if (further > ROUNDING) breaches.push(`the area box ${area} is ${further.toFixed(2)} px further ${place} than ${id}`);
  }
  return breaches;
}

export type Side = "above" | "below" | "left" | "right";
export const SIDES: readonly Side[] = ["above", "below", "left", "right"];

/**
 * How far apart two cards next to each other may be, at most: the usual
 * gap between cards is 56 px, and a label on a line between them, or other
 * cards next to them, can need more. They may be further apart only for
 * cards that sit beside the gap, level with it along the axis the two are
 * next to each other on, for the notes about the two in it (see
 * `widening`), or as far as the labels and counts on the lines between
 * them need (see `labelRoom` and `stackedRoom`), as SKILL.md allows.
 */
export const NEAR = 200;

/** A box's span along `axis`. */
function spanOf(box: Box, axis: "x" | "y"): { start: number; end: number } {
  return axis === "x" ? { start: box.x, end: box.x + box.width } : { start: box.y, end: box.y + box.height };
}

/** Whether two boxes overlap by more than rounding. */
function overlapping(a: Box, b: Box): boolean {
  return a.x < b.x + b.width - ROUNDING && b.x < a.x + a.width - ROUNDING && a.y < b.y + b.height - ROUNDING && b.y < a.y + a.height - ROUNDING;
}

/** Whether box `outer` holds box `inner`. */
function holds(outer: Box, inner: Box): boolean {
  return outer.x <= inner.x + ROUNDING && outer.y <= inner.y + ROUNDING && outer.x + outer.width >= inner.x + inner.width - ROUNDING && outer.y + outer.height >= inner.y + inner.height - ROUNDING;
}

/**
 * Every way the card `id`, placed on `side` of the card `of`, isn't next to
 * it, naming what's wrong: it isn't on that side, edge past edge; the two
 * share less than half of the narrower one across that side; they're more
 * than `near` apart; or another card, or an area box that isn't round both
 * of them, lies in the band between them, where they overlap. The notes
 * about either card go with it, so they may. Cards are measured by their
 * drawn outlines.
 */
export function nextToBreaches(doc: Document, id: string, side: Side, of: string, near = NEAR, widening: ReadonlySet<string> = new Set()): string[] {
  const all = cards(doc);
  const idOf = (card: Element) => card.getAttribute("data-id")!;
  const [card, other] = [all.find((c) => idOf(c) === id), all.find((c) => idOf(c) === of)];
  if (!card || !other) return [`no card ${card ? of : id}`];
  const [a, b] = [outlineBox(card), outlineBox(other)];
  const axis = side === "above" || side === "below" ? "y" : "x";
  const acrossAxis = axis === "y" ? "x" : "y";
  const far = side === "below" || side === "right";
  const [sa, sb] = [spanOf(a, axis), spanOf(b, axis)];
  const gap = far ? sa.start - sb.end : sb.start - sa.end;
  const [ca, cb] = [spanOf(a, acrossAxis), spanOf(b, acrossAxis)];
  const [from, to] = [Math.max(ca.start, cb.start), Math.min(ca.end, cb.end)];
  const shared = Math.min(ca.end - ca.start, cb.end - cb.start) / 2;
  const breaches: string[] = [];
  if (gap < -ROUNDING) breaches.push(`${id} isn't ${side} ${of}: they're ${(-gap).toFixed(2)} px the wrong way`);
  // The cards of `widening` level with the gap, and the notes about the two in it, may stand them further apart.
  const notes = new Set(connectors(doc).flatMap((c) => (c.getAttribute("data-to") === id || c.getAttribute("data-to") === of ? [c.getAttribute("data-from")!] : [])));
  const [gapFrom, gapTo] = far ? [sb.end, sa.start] : [sa.end, sb.start];
  const levelWithGap = all.some((c) => {
    if (!widening.has(idOf(c)) && !notes.has(idOf(c))) return false;
    const along = spanOf(outlineBox(c), axis);
    return along.start < gapTo - ROUNDING && along.end > gapFrom + ROUNDING;
  });
  if (gap > near && !levelWithGap) breaches.push(`${id} is ${gap.toFixed(2)} px from ${of}, more than ${near}`);
  if (to - from < shared - ROUNDING) breaches.push(`${id} shares ${(to - from).toFixed(2)} px with ${of} across, less than half the narrower, ${shared.toFixed(2)}`);
  if (breaches.length > 0) return breaches;
  const [near0, near1] = far ? [sb.end, sa.start] : [sa.end, sb.start];
  const band: Box = axis === "y" ? { x: from, y: near0, width: to - from, height: near1 - near0 } : { x: near0, y: from, width: near1 - near0, height: to - from };
  for (const c of all) {
    if (c === card || c === other || notes.has(idOf(c))) continue;
    if (overlapping(outlineBox(c), band)) breaches.push(`${idOf(c)} lies between ${id} and ${of}`);
  }
  for (const { id: area, box } of areaBoxes(doc)) {
    if (holds(box, a) && holds(box, b)) continue;
    if (overlapping(box, band)) breaches.push(`the area box ${area} lies between ${id} and ${of}`);
  }
  return breaches;
}

/**
 * Every way the placed nodes of `input` aren't at their edges, or next to
 * the cards they name, in its picture `doc`. Two cards next to each other
 * may stand more than `near` apart for the cards `widening` gives them.
 */
export function allPlaceBreaches(doc: Document, input: Input, near = NEAR): string[] {
  return input.nodes.flatMap((node) => {
    const { place } = node;
    if (typeof place === "string") return placeBreaches(doc, node.id, place as Place);
    if (typeof place !== "object" || place === null) return [];
    return Object.entries(place).flatMap(([side, of]) => {
      const axis = side === "above" || side === "below" ? "y" : "x";
      const room = Math.max(near, labelRoom(doc, input, node.id, of as string, axis)) + stackedRoom(doc, node.id, of as string, axis);
      return nextToBreaches(doc, node.id, side as Side, of as string, room, widening(input, node.id, of as string));
    });
  });
}

/** What `allPlaceBreaches` reads of a diagram: its type, its nodes, with their hints, and its edges, if any. */
type Input = { readonly type?: string; readonly nodes: readonly { readonly id: string; readonly place?: unknown }[]; readonly edges?: readonly unknown[] };

/**
 * How far apart two cards next to each other, `a` and `b`, may stand for
 * the labels on a line between them, as SKILL.md allows, along `axis`, as
 * the layout keeps it (see `labelGaps` in the layout's `packing/gaps.ts`).
 * For the line's label: its length that way, a little room either side,
 * and what each end of the line takes up before the label may start: its
 * straight run out of its card, or as far as its count reaches past the
 * mark there; or between tables, both ends' runs past their crow's feet
 * and a lane. For a count, with a label or without: how far it reaches past
 * the mark at its end, and as far again at the line's other end, the few
 * px further it may slide to find a clear spot, and a little room either
 * side. A count's size is its drawn text's, with the fonts the picture
 * embeds (see `hardRulesDoc`), and without them reckoned from its text, a
 * little wide. None without a line between them with a label or a count.
 */
function labelRoom(doc: Document, input: Input, a: string, b: string, axis: "x" | "y"): number {
  const labels = new Map(pills(doc).map((pill) => [pill.line, pill.box]));
  const drawn = countTexts(doc);
  return Math.max(
    0,
    ...lines(doc).flatMap((line) => {
      const ends = [line.getAttribute("data-from"), line.getAttribute("data-to")];
      if (!ends.includes(a) || !ends.includes(b)) return [];
      const pill = labels.get(line.getAttribute("data-id"));
      if (input.type === "er") return pill ? [(axis === "x" ? pill.width : pill.height) + TABLE_ENDS + 2 * LABEL_MARGIN] : [];
      // Each count's length along the axis, its padding and all.
      const counts = new Map(
        byClassIn(line, "end-label").map((count): [string | null, number] => {
          if (axis === "y") return [count.getAttribute("data-end"), COUNT_LINE + 2 * COUNT_PADDING.y];
          const texts = Array.from(count.getElementsByTagName("text"));
          const width = Math.max(...texts.map((text) => drawn?.get(text)?.width ?? (text.textContent ?? "").length * COUNT_CHAR));
          // The layout sizes a count's text in whole px.
          return [count.getAttribute("data-end"), Math.ceil(width) + 2 * COUNT_PADDING.x];
        }),
      );
      const end = (which: string) => {
        const count = counts.get(which);
        return count === undefined ? END_RUN : Math.max(END_RUN, PAST_MARK + count);
      };
      const room = [...counts.values()].map((count) => 2 * PAST_MARK + COUNT_SLIDE + count + 2 * LABEL_MARGIN);
      if (pill) room.push((axis === "x" ? pill.width : pill.height) + end("from") + end("to") + 2 * LABEL_MARGIN);
      return room;
    }),
  );
}

/**
 * How much further apart than `labelRoom` allows two cards next to each
 * other, `a` and `b`, may stand along `axis` for the labels of the other
 * lines between them, as the layout allows it (see `stackedLabels` in the
 * layout's `next-to.ts`): lines between the same two cards often run
 * together, so their labels stand one after another along the trunk. Each
 * label but the longest that way adds its length and a little room either
 * side.
 */
function stackedRoom(doc: Document, a: string, b: string, axis: "x" | "y"): number {
  const labels = new Map(pills(doc).map((pill) => [pill.line, pill.box]));
  const lengths = lines(doc).flatMap((line) => {
    const [from, to] = [line.getAttribute("data-from"), line.getAttribute("data-to")];
    const pill = labels.get(line.getAttribute("data-id"));
    if (!pill || from === to || !((from === a && to === b) || (from === b && to === a))) return [];
    return [(axis === "x" ? pill.width : pill.height) + 2 * LABEL_MARGIN];
  });
  return lengths.reduce((sum, length) => sum + length, 0) - Math.max(0, ...lengths);
}

/** The box each text of `doc` is drawn in, with the fonts it embeds: none for a picture drawn without them. */
function countTexts(doc: Document): Map<Element, Box> | undefined {
  if (!drawnBoxes.has(doc)) drawnBoxes.set(doc, fontFaceRules(doc).length > 0 ? drawnTextBoxes(doc) : undefined);
  return drawnBoxes.get(doc);
}

/** What `countTexts` found for each picture, as it's asked once for each hint. */
const drawnBoxes = new WeakMap<Document, Map<Element, Box> | undefined>();

/** How far a line's end runs straight out of its card before a label may start, and how far a label keeps from it (see the layout's `spacing.ts`). */
const END_RUN = 24;
const LABEL_MARGIN = 4;

/** The most both ends of a line between tables take up before its label: each runs past the biggest crow's foot, 25 px, and 8 px more, with a 16 px lane between (see the layout's `tables.ts`). */
const TABLE_ENDS = 2 * (25 + 8) + 16;

/** How far past its card a count reaches before its text, at the most: past the biggest mark at a class line's end, a diamond 18 px long, 3 px more, and 2 px off it. */
const PAST_MARK = 18 + 3 + 2;

/**
 * A count's text: a little wider than any character it may hold in its
 * 11 px font, such as a W, for a picture drawn without its fonts; its
 * line's height; and the padding round it (see the theme's `endLabel`).
 */
const COUNT_CHAR = 12;
const COUNT_LINE = 14;
const COUNT_PADDING = { x: 2, y: 1 };

/** How much further along its line than its first spot a count may go, to find a clear one (see the layout's `spacing.ts`). */
const COUNT_SLIDE = 8;

/**
 * The cards that may stand two cards next to each other, `a` and `b`,
 * further apart than usual, as SKILL.md promises: the cards the lines put
 * after one of the two and before the other, through however many lines,
 * and the other cards placed next to them, in the same block of cards
 * next to each other.
 */
function widening({ nodes, edges = [] }: Input, a: string, b: string): Set<string> {
  const next = new Map<string, string[]>();
  const joined = new Map<string, string[]>();
  const link = (links: Map<string, string[]>, from: string, to: string) => links.set(from, [...(links.get(from) ?? []), to]);
  for (const edge of edges) {
    const { from, to } = edge as { from?: unknown; to?: unknown };
    if (typeof from === "string" && typeof to === "string") link(next, from, to);
  }
  // Cards placed next to each other are joined both ways, so the block is every card `a` is joined to.
  for (const { id, place } of nodes) {
    if (typeof place !== "object" || place === null) continue;
    for (const of of Object.values(place)) {
      if (typeof of !== "string") continue;
      link(joined, id, of);
      link(joined, of, id);
    }
  }
  const after = (first: string) => reachable(first, next);
  const between = (first: string, then: string) => [...after(first)].filter((c) => after(c).has(then));
  const found = new Set([...between(a, b), ...between(b, a), ...reachable(a, joined)]);
  found.delete(a);
  found.delete(b);
  return found;
}

/** Every key `links` leads to from `start`, through however many links, and `start` itself. */
function reachable(start: string, links: ReadonlyMap<string, readonly string[]>): Set<string> {
  const seen = new Set([start]);
  const stack = [start];
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    for (const n of links.get(at) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(n);
    }
  }
  return seen;
}

/** Draws `input` as the hard rules are checked (see `hardRulesDoc`), failing the test unless every placement hint and every hard rule holds in it: the picture. */
export async function drawsKeepingAll(input: Diagram): Promise<Document> {
  const doc = await hardRulesDoc(input);
  expect(allPlaceBreaches(doc, input)).toEqual([]);
  for (const rule of HARD_RULES) expect(rule.breaches(doc, input), rule.name).toEqual([]);
  return doc;
}

/** A node of a diagram the placement tests draw, with its "place", if any, and anything else it has. */
export type Node = { readonly id: string; readonly place?: unknown; readonly area?: string } & Record<string, unknown>;
export type Diagram = { readonly type: string; readonly nodes: readonly Node[]; readonly edges: readonly object[] } & Record<string, unknown>;

/** An architecture diagram of `nodes` and `edges`, with anything else it has, such as its direction or areas. */
export function services(nodes: readonly Node[], edges: readonly object[] = [], more: object = {}): Diagram {
  return { type: "architecture", nodes, edges, ...more };
}

/** A service called `id`, with anything more it has. */
export function service(id: string, more: object = {}): Node {
  return { id, label: id, kind: "service", ...more };
}

/** `input` with no "place" on any node. */
export function unplaced(input: Diagram): Diagram {
  return { ...input, nodes: input.nodes.map(({ place: _, ...node }) => node as Node) };
}
