/**
 * Checks on cards placed at an edge with "place": that each lies at least
 * as far that way as everything else in its frame, read from what's drawn.
 */
import type { Document, Element } from "@xmldom/xmldom";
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

/** Every way the placed nodes of `input` aren't at their edges in its picture `doc`. */
export function allPlaceBreaches(doc: Document, input: { readonly nodes: readonly { readonly id: string; readonly place?: unknown }[] }): string[] {
  return input.nodes.flatMap((node) => (typeof node.place === "string" ? placeBreaches(doc, node.id, node.place as Place) : []));
}
