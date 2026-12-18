/**
 * The compact layout, on top of ELK's: packing, then line drawing, for the
 * diagrams it handles so far, kept only when it beats ELK's picture.
 */
import type { Direction } from "../input";
import { routeLength } from "./geometry";
import { drawLines } from "./line-drawing";
import type { Graph, LayoutArea, LayoutCard, LayoutLine, PlacedCard, Scene } from "./model";
import { makeRoom, pack } from "./packing";
import type { LayoutProfile } from "./profiles";
import { readingOrder, type ReadingOrder } from "./reading-order";

/** The most times line drawing may ask for room before the arrangement is given up on. */
const MOST_ROUNDS = 6;

/**
 * Whether a diagram gets the compact layout: one of the types whose profile
 * says so, with no area boxes, no lines that attach at fixed points and no
 * notes. Everything else keeps ELK's picture for now.
 */
export function isCompact(graph: Graph<LayoutCard, LayoutLine, LayoutArea>, profile: LayoutProfile): boolean {
  return profile.compact === true && graph.areas.length === 0 && graph.lines.every((line) => !line.ports) && graph.cards.every((card) => !card.note);
}

/**
 * The compact picture of what ELK `arranged`: its cards packed, then every
 * line drawn round them. When that's no smaller than ELK's picture, or its
 * lines are longer in all, the lines are drawn again round ELK's own
 * arrangement instead; and when that's no better either, ELK's picture
 * stays as it is. Packing never makes a picture worse than ELK's start.
 */
export function compact<C extends LayoutCard, L extends LayoutLine, A>(arranged: Scene<C, L, A>, direction: Direction): Scene<C, L, A> {
  const order = readingOrder(arranged, direction);
  const lines = arranged.lines.map(({ line }) => line);
  for (const cards of [pack(arranged.cards, lines, order), arranged.cards]) {
    const drawn = drawWithRoom(cards, lines, order);
    if (drawn && notWorse(drawn, arranged)) return drawn;
  }
  return arranged;
}

/**
 * Lines drawn round `cards`, with room made across the picture wherever a
 * loop or a label has nowhere to go, as often as it takes up to MOST_ROUNDS: none when
 * they can't all be drawn.
 */
function drawWithRoom<C extends LayoutCard, L extends LayoutLine>(
  cards: readonly PlacedCard<C>[],
  lines: readonly L[],
  order: ReadingOrder,
): Scene<C, L, never> | undefined {
  let placed = cards;
  for (let round = 0; round <= MOST_ROUNDS; round++) {
    const drawn = drawLines(placed, lines, order);
    if (drawn.kind === "drawn") return drawn.scene;
    if (drawn.kind === "failed") return undefined;
    placed = makeRoom(placed, drawn.rooms);
  }
  return undefined;
}

/** Whether a picture is no bigger than ELK's, and its lines no longer in all. */
function notWorse(scene: Scene<unknown, unknown, unknown>, elk: Scene<unknown, unknown, unknown>): boolean {
  const length = (s: Scene<unknown, unknown, unknown>) => s.lines.reduce((sum, { points }) => sum + routeLength(points), 0);
  return scene.width * scene.height <= elk.width * elk.height && length(scene) <= length(elk);
}
