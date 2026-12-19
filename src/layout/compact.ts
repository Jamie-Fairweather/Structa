/**
 * The compact layout, on top of ELK's: packing, then line drawing, for the
 * diagrams it handles so far, kept only when it beats ELK's picture, or
 * when its decision loops read cleanly where ELK's don't. With area boxes,
 * the cards are packed inside them, inside out (see `packing/areas.ts`),
 * and each box is drawn round its cards wherever they end up (see
 * `areas.ts`).
 */
import type { Direction } from "../input";
import { AreaBoxes } from "./areas";
import { badLoops, decisionLoops, type DecisionLoop } from "./decision-loops";
import { routeLength } from "./geometry";
import { drawLines } from "./line-drawing";
import { middlesOnGrid } from "./line-drawing/outlines";
import { STEP_COSTS } from "./line-drawing/search";
import type { Frame, Graph, LayoutArea, LayoutCard, LayoutLine, PlacedCard, Room, Scene } from "./model";
import { noteBlocks } from "./notes";
import { makeRoom, pack } from "./packing";
import { packInAreas } from "./packing/areas";
import type { LayoutProfile } from "./profiles";
import { readingOrder, type ReadingOrder } from "./reading-order";
import { crampedCost, crossings, sceneCost, SIZE } from "./scene-cost";

/** The most times line drawing may ask for room for loops and labels before the arrangement is given up on. */
const MOST_ROUNDS = 6;

/**
 * How much bigger than ELK's picture a drawing may be, by its area and by
 * its width plus height, when fewer of its decision loops read badly than
 * ELK's (see `decision-loops.ts`): a line coming back round the side of
 * its decision needs room there, which ELK's picture, bringing it back
 * along the flow, doesn't keep.
 */
const LOOP_AREA = 1.5;
const LOOP_SPAN = 1.1;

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

/**
 * What a step across another line costs a route in a picture with area
 * boxes, beyond the step itself (see `search.ts`): many times what it costs
 * without them, so a route goes this many grid steps out of its way, bends
 * included, before it crosses a line. Lines between boxes run a long way
 * through the gaps between them, side by side, so they cross in bundles,
 * every line of one across every line of another, and those gaps leave
 * room to go round instead. Where going round makes the lines longer in
 * all than ELK's, they're drawn again crossing as freely as without boxes.
 */
const BOXES_CROSS = 150;

/**
 * What every drawing of one diagram shares: its lines, its reading order,
 * the frame its picture is drawn in and how its lines are routed; its area
 * boxes, if any; and its decision loops, with ELK's picture and how many of
 * them read badly in it.
 */
interface Drawer<L, A extends LayoutArea> {
  readonly lines: readonly L[];
  readonly boxes?: AreaBoxes<A>;
  readonly order: ReadingOrder;
  readonly frame: Frame;
  /** Whether each line is routed quickly, nearly the cheapest way rather than the cheapest. */
  readonly quick: boolean;
  readonly loops: readonly DecisionLoop[];
  readonly elk: Scene<unknown, unknown, unknown>;
  readonly elkBad: number;
}

/** A picture drawn round some cards: the scene, where the cards were placed for it, and the busy gaps it has. */
interface Drawing<C, L, A> {
  readonly scene: Scene<C, L, A>;
  readonly placed: readonly PlacedCard<C>[];
  readonly busy: readonly Room[];
  /** What the picture costs, its busy gaps included (see `scene-cost.ts`). */
  readonly cost: number;
  /** How many of the diagram's decision loops read badly in it. */
  readonly bad: number;
  /** Whether it's no bigger than ELK's picture, and its lines no longer in all (see `notWorse`). */
  readonly small: boolean;
  /** What a step across another line cost its routes. */
  readonly cross: number;
}

/**
 * Whether one drawing beats another: fewer of its decision loops read
 * badly; or as few, and it's no bigger than ELK's picture where the other
 * is bigger; or else it costs less.
 */
function better(a: Drawing<unknown, unknown, unknown>, b: Drawing<unknown, unknown, unknown>): boolean {
  if (a.bad !== b.bad) return a.bad < b.bad;
  if (a.small !== b.small) return a.small;
  return a.cost < b.cost;
}

/**
 * The compact picture of what ELK `arranged`, to be drawn in `frame`.
 * Packing gives a few arrangements of the cards, cheapest first, and every
 * line is drawn round the best of them (see FEW_CARDS): with area boxes,
 * going well out of its way not to cross another (see BOXES_CROSS), and
 * when that drawing isn't kept, again crossing as freely as without them.
 * A drawing may be kept when it's no bigger than ELK's picture and its
 * lines no longer in all, or when fewer of its decision loops read badly
 * than ELK's and it's at most a little bigger (see LOOP_AREA); of those,
 * the one whose loops read best, and then that costs least, busy gaps and
 * all (see `scene-cost.ts`), is kept. When none is, or the one kept has a
 * loop that reads badly, the lines are drawn again round ELK's own
 * arrangement too; and when nothing can be kept, ELK's picture stays as it
 * is. Last, the picture kept gets room in its busy gaps when that could pay
 * (see `relieved`).
 */
export function compact<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  arranged: Scene<C, L, A>,
  direction: Direction,
  frame: Frame,
  backBeside = false,
): Scene<C, L, A> {
  const order = readingOrder(arranged, direction, backBeside);
  const few = arranged.cards.length <= FEW_CARDS;
  const lines = arranged.lines.map(({ line }) => line);
  const loops = decisionLoops(arranged.cards, lines, order);
  const boxes = arranged.areas.length > 0 ? new AreaBoxes(arranged.areas.map(({ area }) => area), arranged.cards.map(({ card }) => card)) : undefined;
  // With area boxes, routes go well out of their way not to cross, unless that makes the lines too long (see BOXES_CROSS).
  const crosses = boxes ? [BOXES_CROSS, STEP_COSTS.cross] : [STEP_COSTS.cross];
  const drawer: Drawer<L, A> = { lines, ...(boxes ? { boxes } : {}), order, frame, quick: !few, loops, elk: arranged, elkBad: badLoops(arranged, loops, order) };
  const kept = (cards: readonly PlacedCard<C>[]) => {
    for (const cross of crosses) {
      const drawing = drawWithRoom(cards, drawer, cross);
      if (drawing && (notWorse(drawing.scene, arranged) || loopsPayFor(drawing, drawer))) return drawing;
    }
    return undefined;
  };
  // A note packs with the card it's about, as one block, in each way the blocks may be given (see `notes.ts`).
  const ways = boxes ? [] : noteBlocks(arranged.cards, drawer.lines, order);
  const packings = boxes
    ? packInAreas(arranged.cards, arranged.areas, lines, order, frame, boxes)
    : ways.length > 0
      ? ways
          .flatMap((blocks) => pack(blocks.blocks, blocks.lines, blocks.order, frame).map(({ cards, cost }) => ({ cards: blocks.place(cards), cost })))
          .sort((a, b) => a.cost - b.cost)
      : pack(arranged.cards, drawer.lines, order, frame);
  const least = packings[0]!.cost;
  let best: Drawing<C, L, A> | undefined;
  for (const { cards, cost } of packings) {
    if (best && best.bad === 0 && (!few || cost > least + DRAW_MARGIN * Math.abs(least))) break;
    const drawing = kept(cards);
    if (drawing && (!best || better(drawing, best))) best = drawing;
  }
  // Drawn round ELK's own arrangement when no packing is kept, or none keeps every decision loop reading cleanly.
  const own = !best || best.bad > 0 ? kept(arranged.cards) : undefined;
  const chosen = own && (!best || better(own, best)) ? own : best;
  if (!chosen) return arranged;
  return (arranged.cards.length > MANY_CARDS ? chosen : relieved(chosen, drawer)).scene;
}

/**
 * The drawing to keep of `drawing` and the same with room made in its busy
 * gaps and its lines drawn again. Room makes the picture bigger and the
 * lines across it longer, so it's tried only when the busy gaps cost more
 * than that adds (see `growthCost`); and the drawing with room is kept
 * only when it costs less than the one it came from, crosses no more, has
 * no more decision loops that read badly, and is still no bigger than
 * ELK's picture, or than its loops pay for (see `loopsPayFor`). Once is
 * enough: widening the gaps a second time rarely helps, and costs as much
 * again.
 */
function relieved<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(drawing: Drawing<C, L, A>, drawer: Drawer<L, A>): Drawing<C, L, A> {
  if (drawing.busy.length === 0 || growthCost(drawing) >= crampedCost(drawing.busy)) return drawing;
  const next = drawWithRoom(makeRoom(drawing.placed, drawing.busy), drawer, drawing.cross);
  const { elk } = drawer;
  if (!next || next.bad > drawing.bad || next.cost >= drawing.cost) return drawing;
  if (next.scene.width * next.scene.height > elk.width * elk.height && !loopsPayFor(next, drawer)) return drawing;
  const routes = (d: Drawing<C, L, A>) => d.scene.lines.map(({ points }) => points);
  return crossings(routes(next)) <= crossings(routes(drawing)) ? next : drawing;
}

/**
 * The least that making room in a drawing's busy gaps adds to its cost:
 * the picture grows by each room's size, and so does every line that runs
 * across the place the room opens.
 */
function growthCost(drawing: Drawing<unknown, unknown, unknown>): number {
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
 * Lines drawn round `cards`, a step across another line costing each route
 * `cross`, with room made across the picture wherever a loop or a label
 * has nowhere to go, as often as it takes up to MOST_ROUNDS: none when they
 * can't all be drawn, or when the area boxes round the cards would overlap.
 */
function drawWithRoom<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  cards: readonly PlacedCard<C>[],
  { lines, boxes, order, frame, quick, loops, elk }: Drawer<L, A>,
  cross: number,
): Drawing<C, L, A> | undefined {
  let placed = cards;
  for (let round = 0; round <= MOST_ROUNDS; round++) {
    // A diamond's or a pill's middle on the grid, so lines can meet it where it comes out furthest.
    placed = middlesOnGrid(placed);
    const areas = boxes?.round(placed) ?? [];
    if (boxes && !boxes.apart(areas, placed)) return undefined;
    const drawn = drawLines(placed, lines, order, quick, areas, cross);
    if (drawn.kind === "drawn") {
      const { scene, busy } = drawn;
      return { scene, placed, busy, cost: sceneCost(scene, frame) + crampedCost(busy), bad: badLoops(scene, loops, order), small: notWorse(scene, elk), cross };
    }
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

/**
 * Whether fewer of a drawing's decision loops read badly than ELK's
 * picture's, and it's no more than LOOP_AREA and LOOP_SPAN bigger than it.
 */
function loopsPayFor({ scene, bad }: Drawing<unknown, unknown, unknown>, { elk, elkBad }: Drawer<unknown, LayoutArea>): boolean {
  return bad < elkBad && scene.width * scene.height <= LOOP_AREA * elk.width * elk.height && scene.width + scene.height <= LOOP_SPAN * (elk.width + elk.height);
}
