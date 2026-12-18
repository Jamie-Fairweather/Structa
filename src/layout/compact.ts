/**
 * The compact layout, on top of ELK's: packing, then line drawing, for the
 * diagrams it handles so far, kept only when it beats ELK's picture.
 */
import type { Direction } from "../input";
import { routeLength } from "./geometry";
import { drawLines } from "./line-drawing";
import type { Graph, LayoutArea, LayoutCard, LayoutLine, PlacedCard, Room, Scene } from "./model";
import { makeRoom, pack } from "./packing";
import type { LayoutProfile } from "./profiles";
import { readingOrder, type ReadingOrder } from "./reading-order";
import { sceneCost } from "./scene-cost";

/** The most times line drawing may ask for room for loops and labels before the arrangement is given up on. */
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
 * With more cards than this, drawing every line takes long, so only the
 * arrangement that packing rates best is drawn, and its busy gaps are left
 * as they are.
 */
const MANY_CARDS = 150;

/** A picture drawn round some cards: the scene, where the cards were placed for it, and the busy gaps it has. */
interface Drawing<C, L> {
  readonly scene: Scene<C, L, never>;
  readonly placed: readonly PlacedCard<C>[];
  readonly busy: readonly Room[];
}

/**
 * The compact picture of what ELK `arranged`. Packing gives a few
 * arrangements of the cards, and every line is drawn round each; of those
 * no bigger than ELK's picture and with lines no longer in all, the one
 * that costs least (see `scene-cost.ts`) is kept. When none is, the lines
 * are drawn again round ELK's own arrangement instead; and when that's no
 * better either, ELK's picture stays as it is. Last, the picture kept gets
 * room in its busy gaps, as long as it stays no worse than ELK's. A diagram
 * with more than MANY_CARDS cards has only one arrangement drawn, and no
 * room made after.
 */
export function compact<C extends LayoutCard, L extends LayoutLine, A>(arranged: Scene<C, L, A>, direction: Direction): Scene<C, L, A> {
  const order = readingOrder(arranged, direction);
  const lines = arranged.lines.map(({ line }) => line);
  const packings = pack(arranged.cards, lines, order);
  const kept = (cards: readonly PlacedCard<C>[]) => {
    const drawing = drawWithRoom(cards, lines, order);
    return drawing && notWorse(drawing.scene, arranged) ? drawing : undefined;
  };
  let best: { drawing: Drawing<C, L>; cost: number } | undefined;
  const many = arranged.cards.length > MANY_CARDS;
  for (const cards of many ? packings.slice(0, 1) : packings) {
    const drawing = kept(cards);
    if (!drawing) continue;
    const cost = sceneCost(drawing.scene);
    if (!best || cost < best.cost) best = { drawing, cost };
  }
  const chosen = best?.drawing ?? kept(arranged.cards);
  if (!chosen) return arranged;
  return many ? chosen.scene : relieved(chosen, lines, order, arranged);
}

/**
 * A drawing's picture with room made in its busy gaps and the lines drawn
 * again, when it has any and that picture stays no worse than ELK's, `elk`.
 * Once is enough: widening the gaps a second time rarely helps, and costs
 * as much again.
 */
function relieved<C extends LayoutCard, L extends LayoutLine>(
  drawing: Drawing<C, L>,
  lines: readonly L[],
  order: ReadingOrder,
  elk: Scene<unknown, unknown, unknown>,
): Scene<C, L, never> {
  if (drawing.busy.length === 0) return drawing.scene;
  const next = drawWithRoom(makeRoom(drawing.placed, drawing.busy), lines, order);
  return next && notWorse(next.scene, elk) ? next.scene : drawing.scene;
}

/**
 * Lines drawn round `cards`, with room made across the picture wherever a
 * loop or a label has nowhere to go, as often as it takes up to
 * MOST_ROUNDS: none when they can't all be drawn.
 */
function drawWithRoom<C extends LayoutCard, L extends LayoutLine>(cards: readonly PlacedCard<C>[], lines: readonly L[], order: ReadingOrder): Drawing<C, L> | undefined {
  let placed = cards;
  for (let round = 0; round <= MOST_ROUNDS; round++) {
    const drawn = drawLines(placed, lines, order);
    if (drawn.kind === "drawn") return { scene: drawn.scene, placed, busy: drawn.busy };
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
