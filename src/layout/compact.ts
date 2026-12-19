/**
 * The compact layout, on top of ELK's: packing, then line drawing, for the
 * diagrams it handles so far, kept only when it beats ELK's picture.
 */
import type { Direction } from "../input";
import { routeLength } from "./geometry";
import { drawLines } from "./line-drawing";
import { middlesOnGrid } from "./line-drawing/outlines";
import type { Frame, Graph, LayoutArea, LayoutCard, LayoutLine, PlacedCard, Room, Scene } from "./model";
import { noteBlocks } from "./notes";
import { makeRoom, pack } from "./packing";
import type { LayoutProfile } from "./profiles";
import { readingOrder, type ReadingOrder } from "./reading-order";
import { crampedCost, crossings, sceneCost, SIZE } from "./scene-cost";

/** The most times line drawing may ask for room for loops and labels before the arrangement is given up on. */
const MOST_ROUNDS = 6;

/**
 * Whether a diagram gets the compact layout: one of the types whose profile
 * says so, with no area boxes and no lines that attach at fixed points.
 * Everything else keeps ELK's picture for now.
 */
export function isCompact(graph: Graph<LayoutCard, LayoutLine, LayoutArea>, profile: LayoutProfile): boolean {
  return profile.compact === true && graph.areas.length === 0 && graph.lines.every((line) => !line.ports);
}

/**
 * Drawing every line round an arrangement takes about as long as packing
 * it, so arrangements are drawn cheapest first, and a diagram with more
 * cards than FEW_CARDS stops at the first whose drawing is kept, and routes
 * its lines quickly (see `search.ts`). One with up to that many goes on to
 * every arrangement whose packing cost is within DRAW_MARGIN of the
 * cheapest.
 */
const FEW_CARDS = 40;
const DRAW_MARGIN = 0.1;

/**
 * With more cards than this, busy gaps are left as they are: drawing every
 * line again with room made in them takes too long.
 */
const MANY_CARDS = 150;

/** What every drawing of one diagram shares: its lines, its reading order, the frame its picture is drawn in and how its lines are routed. */
interface Drawer<L> {
  readonly lines: readonly L[];
  readonly order: ReadingOrder;
  readonly frame: Frame;
  /** Whether each line is routed quickly, nearly the cheapest way rather than the cheapest. */
  readonly quick: boolean;
}

/** A picture drawn round some cards: the scene, where the cards were placed for it, and the busy gaps it has. */
interface Drawing<C, L> {
  readonly scene: Scene<C, L, never>;
  readonly placed: readonly PlacedCard<C>[];
  readonly busy: readonly Room[];
  /** What the picture costs, its busy gaps included (see `scene-cost.ts`). */
  readonly cost: number;
}

/**
 * The compact picture of what ELK `arranged`, to be drawn in `frame`.
 * Packing gives a few arrangements of the cards, cheapest first, and every
 * line is drawn round the best of them (see FEW_CARDS); of the drawings no
 * bigger than ELK's picture and with lines no longer in all, the one that
 * costs least, busy gaps and all (see `scene-cost.ts`), is kept. When none
 * is, the lines are drawn again round ELK's own arrangement instead; and
 * when that's no better either, ELK's picture stays as it is. Last, the
 * picture kept gets room in its busy gaps when that could pay (see
 * `relieved`).
 */
export function compact<C extends LayoutCard, L extends LayoutLine, A>(
  arranged: Scene<C, L, A>,
  direction: Direction,
  frame: Frame,
  backBeside = false,
): Scene<C, L, A> {
  const order = readingOrder(arranged, direction, backBeside);
  const few = arranged.cards.length <= FEW_CARDS;
  const drawer: Drawer<L> = { lines: arranged.lines.map(({ line }) => line), order, frame, quick: !few };
  const kept = (cards: readonly PlacedCard<C>[]) => {
    const drawing = drawWithRoom(cards, drawer);
    return drawing && notWorse(drawing.scene, arranged) ? drawing : undefined;
  };
  // A note packs with the card it's about, as one block (see `notes.ts`).
  const blocks = noteBlocks(arranged.cards, drawer.lines, order);
  const packings = blocks
    ? pack(blocks.blocks, blocks.lines, blocks.order, frame).map(({ cards, cost }) => ({ cards: blocks.place(cards), cost }))
    : pack(arranged.cards, drawer.lines, order, frame);
  const least = packings[0]!.cost;
  let best: Drawing<C, L> | undefined;
  for (const { cards, cost } of packings) {
    if (best && (!few || cost > least + DRAW_MARGIN * Math.abs(least))) break;
    const drawing = kept(cards);
    if (drawing && (!best || drawing.cost < best.cost)) best = drawing;
  }
  const chosen = best ?? kept(arranged.cards);
  if (!chosen) return arranged;
  return (arranged.cards.length > MANY_CARDS ? chosen : relieved(chosen, drawer, arranged)).scene;
}

/**
 * The drawing to keep of `drawing` and the same with room made in its busy
 * gaps and its lines drawn again. Room makes the picture bigger and the
 * lines across it longer, so it's tried only when the busy gaps cost more
 * than that adds (see `growthCost`); and the drawing with room is kept
 * only when it costs less than the one it came from, crosses no more, and
 * is still no bigger than ELK's picture, `elk`. Once is enough: widening
 * the gaps a second time rarely helps, and costs as much again.
 */
function relieved<C extends LayoutCard, L extends LayoutLine>(drawing: Drawing<C, L>, drawer: Drawer<L>, elk: Scene<unknown, unknown, unknown>): Drawing<C, L> {
  if (drawing.busy.length === 0 || growthCost(drawing) >= crampedCost(drawing.busy)) return drawing;
  const next = drawWithRoom(makeRoom(drawing.placed, drawing.busy), drawer);
  if (!next || next.cost >= drawing.cost || next.scene.width * next.scene.height > elk.width * elk.height) return drawing;
  const routes = (d: Drawing<C, L>) => d.scene.lines.map(({ points }) => points);
  return crossings(routes(next)) <= crossings(routes(drawing)) ? next : drawing;
}

/**
 * The least that making room in a drawing's busy gaps adds to its cost:
 * the picture grows by each room's size, and so does every line that runs
 * across the place the room opens.
 */
function growthCost(drawing: Drawing<unknown, unknown>): number {
  const { scene, placed, busy } = drawing;
  // The scene was moved so its top-left corner is at (0, 0); the rooms are where the cards were placed.
  const shift = { x: placed[0]!.x - scene.cards[0]!.x, y: placed[0]!.y - scene.cards[0]!.y };
  return busy.reduce((sum, { axis, at, size }) => {
    const where = at - shift[axis];
    const across = scene.lines.filter(({ points }) =>
      points.some((p, k) => k > 0 && Math.min(p[axis], points[k - 1]![axis]) < where && Math.max(p[axis], points[k - 1]![axis]) > where),
    );
    return sum + size * (SIZE * Math.max(1, scene.lines.length) + across.length);
  }, 0);
}

/**
 * Lines drawn round `cards`, with room made across the picture wherever a
 * loop or a label has nowhere to go, as often as it takes up to
 * MOST_ROUNDS: none when they can't all be drawn.
 */
function drawWithRoom<C extends LayoutCard, L extends LayoutLine>(
  cards: readonly PlacedCard<C>[],
  { lines, order, frame, quick }: Drawer<L>,
): Drawing<C, L> | undefined {
  let placed = cards;
  for (let round = 0; round <= MOST_ROUNDS; round++) {
    // A diamond's or a pill's middle on the grid, so lines can meet it where it comes out furthest.
    placed = middlesOnGrid(placed);
    const drawn = drawLines(placed, lines, order, quick);
    if (drawn.kind === "drawn") return { scene: drawn.scene, placed, busy: drawn.busy, cost: sceneCost(drawn.scene, frame) + crampedCost(drawn.busy) };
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
