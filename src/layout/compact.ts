/**
 * The compact layout, on top of ELK's: packing, then line drawing, kept
 * only when it beats ELK's picture, or when its decision loops read
 * cleanly where ELK's don't. With area boxes, the cards are packed inside
 * them, inside out (see `packing/areas.ts`), and each box is drawn round
 * its cards wherever they end up (see `areas.ts`).
 */
import type { StructaError } from "../errors";
import type { Direction } from "../input";
import { AreaBoxes } from "./areas";
import { badLoops, decisionLoops, type DecisionLoop } from "./decision-loops";
import { routeLength } from "./geometry";
import { layoutFailed } from "./elk-stage/read";
import { edgesOf, hintsHold, hintsNotKept, keptAtEdges, noteOwners, placeWords, shortOfEdges, type BoxPlan } from "./hints";
import { drawLines } from "./line-drawing";
import { middlesOnGrid } from "./line-drawing/outlines";
import { STEP_COSTS } from "./line-drawing/search";
import type { Frame, LayoutArea, LayoutCard, LayoutLine, PlacedCard, Room, Scene } from "./model";
import { ELK_SLACK, farApart, nextToBroken, nextToHolds, rootsOf } from "./next-to";
import { noteBlocks, type Keeping } from "./notes";
import { makeRoom, pack } from "./packing";
import { packInAreas } from "./packing/areas";
import { backAsPlaced, inOrder, loopsFree, readingOrder, roundLoops, steadyLines, type Ordered, type ReadingOrder } from "./reading-order";
import { keepsRules } from "./rules";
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
 * room to go round instead. A short line goes only a little out of its
 * way, though: a short line that crosses one or two reads better than a
 * long loop round them (see `drawLines`). Where going round makes the lines
 * longer in all than ELK's, they're drawn again crossing as freely as
 * without boxes.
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
  /** Whether any card is placed at an edge or next to another, so every drawing must keep the hints (see `hints.ts` and `next-to.ts`). */
  readonly hinted: boolean;
  /**
   * By each card's place in the list, the axis on whose far end it's
   * placed, with the notes about it and the cards next to it, for making
   * room (see `makeRoom`).
   */
  readonly far: readonly ("x" | "y" | undefined)[];
  /** By each card's place in the list, the block of cards next to each other it moves with, by its root: none for a card next to no other. */
  readonly together: readonly (number | undefined)[];
  /**
   * The lines ELK ran with the flow that close no loop (see `steadyLines`):
   * every drawing keeps them in order, or isn't kept, so no picture given
   * turns one round, whatever packing, making room or the hints did. ELK's
   * own picture keeps them, as they're read from it.
   */
  readonly steady: readonly Ordered[];
  /** Whether the lines round a loop may go either way (see `loopsFree`): then which of them run back is read from each arrangement (see `backAsPlaced`). */
  readonly free: boolean;
  /**
   * Whether this is the layout's second go, at a picture the first drew
   * breaking a hard rule, or couldn't draw (see `layout()`): then room made
   * for a loop's label may open between cards next to each other (see
   * `makeRoom`), links from a card to itself and lines' labels are fitted
   * round each other more carefully (see `drawLines`), and any drawing may
   * be kept should ELK's own picture break a hard rule too, or leave cards
   * next to each other too far apart (see `wideApart`). Each of those is
   * noted where the first go meets it (see `Watch`), and so must any new
   * difference repairing makes, or the second go is skipped where it
   * would draw differently.
   */
  readonly repair: boolean;
  /** What the layout's first go notes, when this is it: whether repairing could have drawn anything differently (see `Watch`). */
  readonly watch?: Watch;
}

/**
 * What the layout's first go notes as it draws (see `layout()`): whether
 * repairing (see `Drawer.repair`) could have drawn anything differently,
 * at any step of any attempt: a link from a card to itself, which is drawn
 * differently wherever it is; a line's label that found no spot, which a
 * finer search might find (see `placeLabels`); room made that would open
 * inside a block of cards next to each other (see `makeRoom`); or a drawing
 * not kept for its size alone when ELK's own picture breaks a hard rule or
 * leaves cards next to each other too far apart, as repairing keeps any.
 * Until one does, the second go, drawing from ELK's same arrangement, would
 * draw just what the first did, or refuse just as it did.
 */
export interface Watch {
  differs: boolean;
}

/**
 * Whether every placement hint holds in a picture: at the edges, and next
 * to other cards, with `slack`, as far apart as their gap and `slack` more
 * (see `nextToHolds`).
 */
function allHintsHold(scene: Scene<LayoutCard, LayoutLine, LayoutArea>, slack?: number): boolean {
  return hintsHold(scene) && nextToHolds({ ...scene, lines: scene.lines.map(({ line }) => line) }, slack);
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
 * How `compact` packs and draws a picture: how blocks of cards next to
 * each other keep the lines along the flow between them (see `Keeping`),
 * and with `free`, whether the lines round a loop of lines may go either
 * way (see `loopsFree`): a loop ELK ran one way round may leave no room
 * for cards next to each other that the other way round would. Every
 * attempt's picture keeps cards next to each other within NEAR of each
 * other, or the gap the labels on a line between them need, unless a card
 * that may widen their gap is level with it (see `farApart`).
 */
export interface Attempt {
  readonly keeping: Keeping;
  readonly free: boolean;
}

/** Every attempt, in the order `layout()` makes them: first as the compact layout always drew, last with the most asked. */
const ATTEMPTS: readonly Attempt[] = [false, true].flatMap((free) => (["blocks", "cards", "stretch"] as const).map((keeping) => ({ keeping, free })));

/**
 * The attempts worth making for `cards` and `lines`, in the order to make
 * them, each only should those before find no picture that keeps every
 * hint, so every picture the first attempt draws stays as it is. Those
 * that would pack and draw just as one before did are left out: `"cards"`
 * with no card placed at an edge or next to another, `"stretch"` with none
 * next to another, and the `free` ones with no line round a loop.
 */
export function attempts(cards: readonly LayoutCard[], lines: readonly LayoutLine[]): Attempt[] {
  const nextTo = cards.some((card) => card.nextTo !== undefined);
  const placed = nextTo || edgesOf(cards).some((edge) => edge !== undefined);
  const looping = roundLoops(cards, lines).some((round) => round);
  return ATTEMPTS.filter(({ keeping, free }) => (keeping !== "cards" || placed) && (keeping !== "stretch" || nextTo) && (!free || looping));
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
 *
 * With area boxes, ELK's picture counts as breaking a hint, too, when it
 * leaves two cards next to each other further apart than packing would
 * (see ELK_SLACK). Should packing then find no picture, ELK's arrangement
 * is drawn round as it is, kept as it would be without hints, before
 * ELK's own picture is given.
 *
 * No drawing kept turns round a line that ELK ran with the flow and that
 * closes no loop (see `steady`): one that does isn't kept, and ELK's own
 * picture, which keeps them all, is the last resort.
 *
 * With cards placed at edges, packing keeps every hint (see `hints.ts`),
 * and so does every drawing kept: one that breaks a hint isn't drawn at
 * all. ELK's own picture stays only when it keeps them too; when it
 * doesn't, any drawing may be kept, whether or not it beats ELK's picture,
 * and ELK's arrangement is drawn round with its placed cards moved out to
 * their edges. Cards placed next to others are packed in one block with
 * them (see `next-to.ts`), and ELK's arrangement is drawn round that way
 * too. With area boxes, packing keeps the lines and steps the hints need
 * it to, `plan` (see `hintsInBoxes`).
 *
 * It's drawn the way `attempt` says (see `Attempt`); `layout()` tries each
 * of `attempts` in turn, each only after those before it fail.
 */
export function compact<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  arranged: Scene<C, L, A>,
  direction: Direction,
  frame: Frame,
  plan: BoxPlan = { turned: arranged.lines.map(() => false), steps: [] },
  backBeside = false,
  { keeping, free }: Attempt = ATTEMPTS[0]!,
  repair = false,
  watch?: Watch,
): Scene<C, L, A> {
  const few = arranged.cards.length <= FEW_CARDS;
  const lines = arranged.lines.map(({ line }) => line);
  const ran = readingOrder(arranged, direction, plan, backBeside);
  const order = free ? loopsFree(arranged.cards.map(({ card }) => card), lines, ran) : ran;
  const loops = decisionLoops(arranged.cards, lines, order);
  const boxes = arranged.areas.length > 0 ? new AreaBoxes(arranged.areas.map(({ area }) => area), arranged.cards.map(({ card }) => card)) : undefined;
  // With area boxes, routes go well out of their way not to cross, unless that makes the lines too long (see BOXES_CROSS).
  const crosses = boxes ? [BOXES_CROSS, STEP_COSTS.cross] : [STEP_COSTS.cross];
  const edges = edgesOf(arranged.cards.map(({ card }) => card));
  const hints = arranged.cards.map(({ card }) => card.nextTo);
  const nextTo = hints.some((hint) => hint !== undefined);
  const hinted = nextTo || edges.some((edge) => edge !== undefined);
  const owners = noteOwners(
    arranged.cards.map(({ card }) => card),
    lines,
  );
  // Each card's block of cards next to each other, by its root, with the notes about them: none for a card next to no other.
  const roots = rootsOf(hints);
  const together = arranged.cards.map((_, c) => {
    const root = roots[owners[c] ?? c]!;
    return hints.some((hint, h) => hint !== undefined && roots[h] === root) ? root : undefined;
  });
  const far = arranged.cards.map((_, c) => {
    const edge = edges[together[c] ?? owners[c] ?? c];
    return edge?.far ? edge.axis : undefined;
  });
  const drawer: Drawer<L, A> = {
    lines,
    ...(boxes ? { boxes } : {}),
    order,
    frame,
    quick: !few,
    loops,
    elk: arranged,
    elkBad: badLoops(arranged, loops, order),
    hinted,
    far,
    together,
    steady: steadyLines(
      arranged.cards.map(({ card }) => card),
      lines,
      order,
    ),
    free,
    repair,
    ...(watch ? { watch } : {}),
  };
  if (watch && lines.some(({ from, to }) => from === to)) watch.differs = true;
  // ELK's picture can't be given when it breaks a hint, so then every drawing that keeps them may be kept, bigger than ELK's or not.
  // With area boxes, ELK may leave cards next to each other far apart, beside a tall box: then its picture is given only when packing finds none (see ELK_SLACK).
  const elkHolds = !hinted || allHintsHold(arranged);
  const elkBreaks = !elkHolds || (hinted && boxes !== undefined && !allHintsHold(arranged, ELK_SLACK));
  // When repairing, ELK's picture may break a hard rule itself, such as with labels stacked on one spot, or leave cards next to each other too far apart to be
  // given (see `wideApart`): then, too, any drawing may be kept. Worked out only when needed.
  let elkRules: boolean | undefined;
  const elkBroken = () => (elkRules ??= !keepsRules(arranged) || (nextTo && tooFar(arranged).length > 0));
  const kept = (cards: readonly PlacedCard<C>[], anySize?: boolean) => {
    const any = anySize ?? (elkBreaks || (repair && elkBroken()));
    for (const cross of crosses) {
      const drawing = drawWithRoom(cards, drawer, cross);
      if (!drawing) continue;
      if (any || notWorse(drawing.scene, arranged) || loopsPayFor(drawing, drawer)) return drawing;
      // Repairing, it would have been kept.
      if (watch && anySize === undefined && !watch.differs && elkBroken()) watch.differs = true;
    }
    return undefined;
  };
  // A note packs with the card it's about, as one block, in each way the blocks may be given, and so do cards next to each other (see `notes.ts`).
  const paths = arranged.cards.map(({ card }) => card.path);
  const ways = boxes ? [] : noteBlocks(arranged.cards, drawer.lines, order, nextTo ? { hints, edges, paths, keeping } : undefined);
  /**
   * The arrangements packing gives, cheapest first; without `settle`, only
   * ELK's, with its placed cards at their edges. Cards moved next to each
   * other may land on others, so then the cards are spread apart first.
   */
  const packed = (settle: boolean) =>
    boxes
      ? packInAreas(arranged.cards, arranged.areas, lines, order, frame, boxes, settle, keeping)
      : ways.length > 0
        ? ways
            .flatMap((blocks) =>
              pack(blocks.blocks, blocks.lines, blocks.order, frame, { edges: blocks.owners.map((owner) => edges[owner]), settle, spread: nextTo, reaching: keeping === "stretch", carry: keeping !== "blocks" }).map(
                ({ cards, cost }) => ({
                  cards: blocks.place(cards),
                  cost,
                }),
              ),
            )
            .sort((a, b) => a.cost - b.cost)
        : pack(arranged.cards, drawer.lines, order, frame, { edges, settle, carry: keeping !== "blocks" });
  const packings = packed(true);
  const least = packings[0]!.cost;
  let best: Drawing<C, L, A> | undefined;
  for (const { cards, cost } of packings) {
    if (best && best.bad === 0 && (!few || cost > least + DRAW_MARGIN * Math.abs(least))) break;
    const drawing = kept(cards);
    if (drawing && (!best || better(drawing, best))) best = drawing;
  }
  // Drawn round ELK's own arrangement when no packing is kept, or none keeps every decision loop reading cleanly: with its placed cards moved out to their edges, where it breaks a hint.
  const own = !best || best.bad > 0 ? kept(elkBreaks ? packed(false)[0]!.cards : arranged.cards) : undefined;
  // Last, when ELK's picture keeps every hint but for cards next to each other further apart than packing puts them: drawn round as ELK arranged it, kept as it would be were they nearer.
  const chosen = (own && (!best || better(own, best)) ? own : best) ?? (elkBreaks && elkHolds ? kept(arranged.cards, false) : undefined);
  if (!chosen) {
    // No picture that keeps every hint could be drawn: ELK's own is given only when it keeps them.
    if (!elkHolds) throw notKept(arranged, broken(arranged));
    return wideApart(arranged);
  }
  return (arranged.cards.length > MANY_CARDS ? chosen : relieved(chosen, drawer)).scene;
}

/** The hints a picture breaks, by their cards' places in the list: at the edges, and next to other cards. */
function broken(scene: Scene<LayoutCard, LayoutLine, LayoutArea>): number[] {
  const lines = scene.lines.map(({ line }) => line);
  return [...new Set([...shortOfEdges(scene), ...nextToBroken({ ...scene, lines })])].sort((a, b) => a - b);
}

/** The cards a picture leaves too far from the cards they're next to (see `farApart`), by their place in the list. */
function tooFar(scene: Scene<LayoutCard, LayoutLine, LayoutArea>): number[] {
  return farApart({ ...scene, lines: scene.lines.map(({ line }) => line) });
}

/**
 * ELK's picture, `scene`, unless it leaves two cards next to each other
 * too far apart (see `farApart`): then it's refused as breaking their
 * hints, so `layout()` makes its next attempt. No drawing is kept that
 * does (see `drawWithRoom`).
 */
function wideApart<S extends Scene<LayoutCard, LayoutLine, LayoutArea>>(scene: S): S {
  const far = tooFar(scene);
  if (far.length > 0) throw notKept(scene, far);
  return scene;
}

/**
 * The refusal of the hints of cards `unkept`, which no picture kept, each
 * at its card's `place`: such as those ELK's picture breaks, when nothing
 * drawn from it keeps every hint. Each hint says to move cards only when
 * other cards are placed next to the same card, or, for a card placed at
 * an edge, next to it; and with several listed, that they're ways out to
 * pick from, as removing one of them may be enough.
 */
function notKept(scene: Scene<LayoutCard, LayoutLine, LayoutArea>, unkept: readonly number[]): StructaError {
  // There's always one: ELK's picture is refused only for a hint it breaks, and a picture too wide apart for the cards `farApart` names.
  if (unkept.length === 0) return layoutFailed([{ path: "$", message: "the layout couldn't keep every placement hint, but found none broken" }]);
  const several = unkept.length > 1;
  const cards = scene.cards.map(({ card }) => card);
  return hintsNotKept(
    unkept.map((c) => {
      const card = cards[c]!;
      // The card the others would be placed next to: the one this card names, or this card itself, at an edge.
      const shared = card.nextTo?.of ?? c;
      const crowded = cards.some((other, o) => o !== c && other.nextTo?.of === shared);
      const remove = several ? 'remove "place" here or at one of the other cards listed' : 'remove "place" here';
      const move = crowded ? `, or move fewer cards next to ${card.nextTo ? "the same card" : "this card"}` : "";
      return {
        path: `${card.path}.place`,
        message: `the layout couldn't find room to keep this card ${placeWords(card)}, with the other placement hints and the lines along the flow in order`,
        hint: `${remove}${move}${several ? ": one change may be enough, so make one and run it again" : ""}`,
      };
    }),
  );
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
  const next = drawWithRoom(makeRoom(drawing.placed, drawing.busy, drawer.far, drawer.together), drawer, drawing.cross);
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
 * can't all be drawn, when the area boxes round the cards would overlap, or
 * when the picture would break a placement hint, leave cards next to each
 * other too far apart (see `farApart`), or turn round a line ELK ran with
 * the flow (see `steady`).
 */
function drawWithRoom<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  cards: readonly PlacedCard<C>[],
  { lines, boxes, order, frame, quick, loops, elk, hinted, far, together, steady, free, repair, watch }: Drawer<L, A>,
  cross: number,
): Drawing<C, L, A> | undefined {
  let placed = cards;
  for (let round = 0; round <= MOST_ROUNDS; round++) {
    // A diamond's or a pill's middle on the grid, so lines can meet it where it comes out furthest.
    placed = middlesOnGrid(placed);
    // That may have moved a placed card, or one past it, a little: placed cards go back out to their edges.
    if (hinted) placed = keptAtEdges(placed, lines, (at) => boxes?.round(at) ?? []);
    const areas = boxes?.round(placed) ?? [];
    if (boxes && !boxes.apart(areas, placed)) return undefined;
    const drawn = drawLines(placed, lines, free ? backAsPlaced(order, placed, lines) : order, quick, areas, cross, repair);
    if (drawn.kind === "drawn") {
      const { scene, busy } = drawn;
      if ((hinted && (!allHintsHold(scene) || tooFar(scene).length > 0)) || !inOrder(scene, steady, order.direction)) return undefined;
      return { scene, placed, busy, cost: sceneCost(scene, frame) + crampedCost(busy), bad: badLoops(scene, loops, order), small: notWorse(scene, elk), cross };
    }
    // Repairing, a label that found no spot is looked for more finely, and room may open inside a block of cards next to each other.
    if (watch && drawn.finer) watch.differs = true;
    if (drawn.kind === "failed") return undefined;
    const roomed = makeRoom(placed, drawn.rooms, far, together, repair);
    if (watch && !watch.differs && !samePlaces(roomed, makeRoom(placed, drawn.rooms, far, together, true))) watch.differs = true;
    placed = roomed;
  }
  return undefined;
}

/** Whether every card stands in the same place in two arrangements. */
function samePlaces(a: readonly PlacedCard<unknown>[], b: readonly PlacedCard<unknown>[]): boolean {
  return a.every(({ x, y }, c) => x === b[c]!.x && y === b[c]!.y);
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
