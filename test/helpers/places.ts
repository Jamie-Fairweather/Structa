/**
 * Checks on cards placed with "place", read from what's drawn: that each
 * card placed at an edge lies at least as far that way as everything else
 * in its frame, and each card placed next to another sits on that side of
 * it, overlapping it, with nothing between them.
 */
import type { Document, Element } from "@xmldom/xmldom";
import { expect } from "vitest";
import { HARD_RULES, hardRulesDoc } from "./hard-rules";
import { areaBoxes, cards, connectors, outlineBox, type Box } from "./svg";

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
 * cards next to them, can need more.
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
export function nextToBreaches(doc: Document, id: string, side: Side, of: string, near = NEAR): string[] {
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
  if (gap > near) breaches.push(`${id} is ${gap.toFixed(2)} px from ${of}, more than ${near}`);
  if (to - from < shared - ROUNDING) breaches.push(`${id} shares ${(to - from).toFixed(2)} px with ${of} across, less than half the narrower, ${shared.toFixed(2)}`);
  if (breaches.length > 0) return breaches;
  const [near0, near1] = far ? [sb.end, sa.start] : [sa.end, sb.start];
  const band: Box = axis === "y" ? { x: from, y: near0, width: to - from, height: near1 - near0 } : { x: near0, y: from, width: near1 - near0, height: to - from };
  const notes = new Set(connectors(doc).flatMap((c) => (c.getAttribute("data-to") === id || c.getAttribute("data-to") === of ? [c.getAttribute("data-from")!] : [])));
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

/** Every way the placed nodes of `input` aren't at their edges, or next to the cards they name, in its picture `doc`. */
export function allPlaceBreaches(doc: Document, input: { readonly nodes: readonly { readonly id: string; readonly place?: unknown }[] }, near = NEAR): string[] {
  return input.nodes.flatMap((node) => {
    const { place } = node;
    if (typeof place === "string") return placeBreaches(doc, node.id, place as Place);
    if (typeof place !== "object" || place === null) return [];
    return Object.entries(place).flatMap(([side, of]) => nextToBreaches(doc, node.id, side as Side, of as string, near));
  });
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
