/**
 * Placement hints at the edges. A card placed at an edge, with the notes
 * about it, which go with it, lies at least as far that way as anything
 * else in its frame: the whole picture, or with area boxes, its own area's
 * box, where the other cards in it and the boxes of the areas inside it
 * count. Others may line up with it, as two cards placed at one edge do.
 *
 * Every stage keeps the hints. ELK is asked to put a card placed at the
 * edge the flow starts or ends at in its first or last layer (see
 * `layerConstraints`); packing keeps every hint as it keeps the reading
 * order, as a rule no move may break, and moves placed cards out to their
 * edges where where it starts from doesn't keep them (see
 * `packing/edges.ts`); making room keeps them (see `packing/room.ts`); and
 * the compact layout keeps ELK's own picture only when it keeps them too
 * (see `compact.ts`).
 *
 * Lines along the flow keep their order, so validation refuses a hint that
 * would break it: a card at the start can't come after a card in its frame,
 * nor one at the end before one. Only a line that closes a loop of lines
 * along the flow can be turned round by a hint, as one line of every loop
 * runs back against the flow anyway (see `turnedRound`). With area boxes,
 * the hints may also turn round a line round a loop of blocks, such as two
 * boxes joined both ways, and ELK is laid out again when the lines it kept
 * in order break a hint; and steps are added inside the boxes, so each
 * reaches where the hints need it (see `hintsInBoxes`).
 */
import { StructaError, type Problem } from "../errors";
import type { Box } from "../geometry";
import { areaChains, HintLevels, lineKinds, riseOf, sideWords, type BoxStep, type Direction, type Place, type Weigh } from "../input";
import { STEP } from "./line-drawing/grid";
import type { LayoutArea, LayoutCard, LayoutLine, PlacedArea, PlacedCard, Scene } from "./model";
import { rootsOf } from "./next-to";
import { labelGaps, plainGap } from "./packing/gaps";

/** An edge, as layout works with it: the axis it's across, and whether it's at that axis's far end, right or bottom. */
export interface Edge {
  readonly axis: "x" | "y";
  readonly far: boolean;
}

export const EDGES: Readonly<Record<Place, Edge>> = {
  top: { axis: "y", far: false },
  bottom: { axis: "y", far: true },
  left: { axis: "x", far: false },
  right: { axis: "x", far: true },
};

/** How much further one reach must be than another to count as further, so rounding never breaks a hint. */
export const LEEWAY = 1e-6;

/** How far a box reaches toward an edge: the further, the more. */
export function reach(box: Box, { axis, far }: Edge): number {
  return far ? box[axis] + (axis === "x" ? box.width : box.height) : -box[axis];
}

/** The axis along the flow: down the picture going down, across it going right. */
export function flowAxis(direction: Direction): "x" | "y" {
  return direction === "down" ? "y" : "x";
}

/** Whether `edge` is one the flow starts or ends at, rather than one beside it. */
export function onFlowEnds(edge: Edge, direction: Direction): boolean {
  return edge.axis === flowAxis(direction);
}

/** Each card's hint, as an edge: none for a card that isn't placed. */
export function edgesOf(cards: readonly Pick<LayoutCard, "place">[]): (Edge | undefined)[] {
  return cards.map(({ place }) => (place === undefined ? undefined : EDGES[place]));
}

/**
 * The card each note is about, by the note's place in the list: none for a
 * card that isn't a note, or a note about nothing. A note's connector runs
 * from the note to the card it's about (see `notes.ts`).
 */
export function noteOwners(cards: readonly Pick<LayoutCard, "note">[], lines: readonly Pick<LayoutLine, "from" | "to">[]): (number | undefined)[] {
  const owners = cards.map((): number | undefined => undefined);
  for (const { from, to } of lines) if (from !== to && cards[from]!.note === true && cards[to]!.note !== true) owners[from] = to;
  return owners;
}

/**
 * The lines along the flow, by their index, each as the card that comes
 * first and the one after it: none for a line that may go any way, as
 * `readingOrder` takes them.
 */
export function orderedLines(cards: readonly LayoutCard[], lines: readonly LayoutLine[]): ({ first: number; then: number } | undefined)[] {
  return lines.map((line) => {
    if (line.free || line.from === line.to || cards[line.from]!.note || cards[line.to]!.note) return undefined;
    return line.toFirst ? { first: line.to, then: line.from } : { first: line.from, then: line.to };
  });
}

/**
 * Which lines along the flow, by their index, a hint turns round to run
 * back against it: the lines into a card placed at the edge the flow
 * starts at, and out of one at the edge it ends at, that close a loop of
 * lines along the flow. Validation refuses any other line there that the
 * card's frame needs kept in order; one from outside its area's box keeps
 * its order, the box going after it, or before.
 */
export function turnedRound(cards: readonly LayoutCard[], lines: readonly LayoutLine[], direction: Direction): boolean[] {
  const ordered = orderedLines(cards, lines);
  const turned = lines.map(() => false);
  if (!cards.some((card) => card.place !== undefined)) return turned;
  const next = cards.map(() => [] as number[]);
  for (const o of ordered) if (o) next[o.first]!.push(o.then);
  const reaches = (from: number, to: number) => {
    const seen = new Set([from]);
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      if (at === to) return true;
      for (const n of next[at]!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return false;
  };
  const axis = flowAxis(direction);
  ordered.forEach((o, i) => {
    if (!o) return;
    const [first, then] = [edgeOf(cards[o.first]!), edgeOf(cards[o.then]!)];
    const intoStart = then?.axis === axis && !then.far;
    const outOfEnd = first?.axis === axis && first.far;
    turned[i] = (intoStart || outOfEnd) && reaches(o.then, o.first);
  });
  return turned;
}

/**
 * What the hints ask of the layout in a picture with area boxes: which
 * lines along the flow, by their index, it turns round, and which steps
 * packing keeps inside the boxes (see `HintLevels.steps`).
 */
export interface BoxPlan {
  readonly turned: readonly boolean[];
  readonly steps: readonly BoxStep[];
  /**
   * The steps weighed with the boxes together (see `HintLevels.steps`),
   * worked out when asked for, which packing tries when it finds no
   * picture with `steps`: none when they're the same.
   */
  readonly together?: () => readonly BoxStep[] | undefined;
}

/** A plan turning round the lines `turned`, with the steps `levels` need, `weigh`ed in px (see `HintLevels.steps`). */
function planOf(turned: readonly boolean[], levels: HintLevels, weigh: Weigh): BoxPlan {
  const steps = levels.steps(weigh);
  const together = () => {
    const found = levels.steps(weigh, true);
    const same = found.length === steps.length && found.every((step, i) => JSON.stringify(step) === JSON.stringify(steps[i]));
    return same ? undefined : found;
  };
  return { turned, steps, together };
}

/**
 * What the hints ask of the layout in a picture with area boxes `areas`,
 * as validation weighed them (see `hint-levels.ts`), worked out once for
 * the ELK stage and packing. Lines round a loop, of cards or of blocks,
 * don't count when hints are weighed, as one line of each loop runs back.
 * ELK breaks the loops itself, and its choice stands whenever it keeps
 * every hint: then packing keeps the lines ELK ran with the flow, and the
 * steps those and the hints need (see `withElk`). But ELK may keep in
 * order the very lines the hints need to run back. So the hints break the
 * loops too, of cards or of blocks, such as two boxes joined both ways:
 * each line round one, in order, runs with the flow unless it would close
 * a loop of blocks in its frame with the lines run with the flow so far,
 * or break something beside the kept lines, the cards placed at edges,
 * every hint and those lines; then it's turned round (see
 * `HintLevels.settle`), and ELK is laid out again with those lines the
 * other way round, `planned`. Validation refuses a hint that leaves a line
 * stuck, so every loop is broken and every hint kept. And a box is packed
 * knowing only what's inside it, so packing keeps steps inside the boxes,
 * each card first before the other along the flow, so that each box
 * stretches as far as the hints need it to. Neither without boxes, or
 * without hints and cards placed at edges; and no line is turned when
 * none closes a loop.
 */
export function hintsInBoxes(
  cards: readonly LayoutCard[],
  lines: readonly LayoutLine[],
  areas: readonly Pick<LayoutArea, "id" | "parent">[],
  direction: Direction,
): BoxHints {
  const none: BoxPlan = { turned: lines.map(() => false), steps: [] };
  const plain = { planned: none, keeps: () => true, withElk: () => none };
  if (areas.length === 0 || !cards.some((card) => card.place !== undefined || card.nextTo !== undefined)) return plain;
  const chains = areaChains(
    areas,
    cards.map(({ area }) => area),
  );
  if (chains.every((chain) => chain.length === 0)) return plain;
  const ordered = orderedLines(cards, lines);
  const flow = { direction, chains, lines: ordered.flatMap((o, k) => (o ? [{ k, ...o }] : [])) };
  const axis = flowAxis(direction);
  const placed = cards.flatMap(({ place, note }, card) => {
    const edge = edgeOf({ place });
    return edge && !note && edge.axis === axis ? [{ card, atStart: !edge.far, area: chains[card]!.at(-1) }] : [];
  });
  const hints = cards.flatMap(({ nextTo }, card) => (nextTo ? [{ card, of: nextTo.of, rise: riseOf(nextTo.side, direction) }] : []));
  const kinds = lineKinds(flow);
  const levels = new HintLevels(flow, kinds, placed, hints);
  for (const hint of hints) if (levels.holds(hint)) levels.add(hint);
  const roots = rootsOf(cards.map(({ nextTo }) => nextTo));
  const px = pxWeigh(cards, lines, direction, chains, roots);
  if (!levels.breaksLoops) {
    const kept = planOf(none.turned, levels, px);
    return { planned: kept, keeps: () => true, withElk: () => kept };
  }
  const settled = levels.settle();
  const turned = lines.map(() => false);
  settled.turned.forEach((turn, i) => {
    if (turn) turned[flow.lines[i]!.k] = true;
  });
  // A line into a card placed at the edge the flow starts at, or out of one at the edge it ends at, runs back whichever way ELK ran it; and one round a loop of cards between cards next to each other moves with them (see `notes.ts`).
  const atEdges = turnedRound(cards, lines, direction);
  const loose = (i: number) => {
    const { k, first, then } = flow.lines[i]!;
    return atEdges[k] || (kinds[i] === "loop" && roots[first] === roots[then]);
  };
  /** The levels with the lines round loops that ELK ran with the flow, `ran`, run so: none when that breaks a hint. */
  const elkRuns = (ran: readonly boolean[]) => {
    const elk = levels.copy();
    return elk.runs(flow.lines.flatMap(({ k }, i) => (kinds[i] !== "kept" && ran[k] && !loose(i) ? [i] : []))) ? elk : undefined;
  };
  return {
    planned: planOf(turned, settled.settled, px),
    keeps: (ran) => elkRuns(ran) !== undefined,
    withElk: (ran) => {
      const elk = elkRuns(ran);
      return elk && planOf(none.turned, elk, px);
    },
  };
}

/**
 * How far apart a box's step puts its cards' starts for each level it
 * rises, where how far the cards beside the box put them is unknown (see
 * `BoxStep`): as far as the shortest card along the flow and the plain gap.
 */
export function stepLevel(cards: readonly Pick<LayoutCard, "width" | "height">[], lines: readonly LayoutLine[], direction: Direction): number {
  const axis = flowAxis(direction);
  return Math.min(...cards.map((card) => (axis === "y" ? card.height : card.width))) + plainGap(lines)[axis];
}

/**
 * The steps between cards weighed as how far apart they put the cards'
 * starts along the flow, in px, as packing places them: a line keeps its
 * first card's length and a gap (see `packing/gaps.ts`) before its other,
 * the gap packing keeps between the blocks the two are packed in, as wide
 * as any line between those blocks needs; a card next to another along
 * the flow sits just its own gap before or after it, and one beside it
 * across the flow is lined up with its middle; and a card placed at the
 * edge the flow starts at starts at or before every card in its frame,
 * one at the edge it ends at ends at or after each. The blocks are, in the
 * frame both cards are in, by each card's areas `chains`, the box of an
 * area inside the frame, or else the card with the cards next to it, by
 * their block's root, `roots` (see `rootsOf`).
 */
function pxWeigh(cards: readonly LayoutCard[], lines: readonly LayoutLine[], direction: Direction, chains: readonly (readonly string[])[], roots: readonly number[]): Weigh {
  const axis = flowAxis(direction);
  const size = (c: number) => (axis === "y" ? cards[c]!.height : cards[c]!.width);
  const plain = plainGap(lines);
  const gaps = labelGaps(lines, cards.length, plain);
  const gap = (a: number, b: number) => (gaps[a]!.get(b) ?? plain)[axis];
  const level = stepLevel(cards, lines, direction);
  /** The two blocks cards `a` and `b` are packed in, in the frame both are in, as a key. */
  const blocks = (a: number, b: number) => {
    const [ca, cb] = [chains[a]!, chains[b]!];
    let depth = 0;
    while (depth < ca.length && depth < cb.length && ca[depth] === cb[depth]) depth++;
    const block = (chain: readonly string[], c: number) => (depth < chain.length ? `a${chain[depth]}` : `c${roots[c]}`);
    return [block(ca, a), block(cb, b)].sort().join(" ");
  };
  const between = new Map<string, number>();
  for (const { from, to } of lines) {
    if (from === to) continue;
    const key = blocks(from, to);
    between.set(key, Math.max(between.get(key) ?? 0, gap(from, to)));
  }
  return (from, { to, rise, why }) => {
    switch (why.kind) {
      case "line":
        return size(from) + Math.max(gap(from, to), between.get(blocks(from, to)) ?? 0);
      case "next to": {
        // How far after the card it's next to the hinted card starts.
        const [card, of] = from === why.card ? [from, to] : [to, from];
        const after = from === of ? rise : -rise;
        const ahead = after > 0 ? size(of) + gap(of, card) : after < 0 ? -(size(card) + gap(of, card)) : (size(of) - size(card)) / 2;
        return from === of ? ahead : -ahead;
      }
      // A frame's first level is where its cards start, and its last where they end.
      case "edge":
        return from === why.card ? 0 : -size(why.card);
      case "frame":
        return from >= cards.length ? 0 : size(from);
      // A box stretched as the layout stretches it (see `HintLevels.steps`), or not at all.
      case "box":
        return why.length ?? rise * level;
    }
  };
}

/**
 * What the hints ask of the layout with area boxes (see `hintsInBoxes`):
 * the plan they make themselves, turning round the lines they need to run
 * back, and the plan for ELK's own choice of the lines that run with the
 * flow round each loop, by each line's index, `ran`, when that keeps every
 * hint.
 */
export interface BoxHints {
  readonly planned: BoxPlan;
  /** Whether ELK's own choice keeps every hint, as `withElk` weighs it, without working out its steps. */
  keeps(ran: readonly boolean[]): boolean;
  withElk(ran: readonly boolean[]): BoxPlan | undefined;
}

function edgeOf(card: Pick<LayoutCard, "place">): Edge | undefined {
  return card.place === undefined ? undefined : EDGES[card.place];
}

/**
 * The layer ELK is asked to put each card in, by the card's place in the
 * list: the first for a card placed at the edge the flow starts at, and the
 * last for one at the edge it ends at, so ELK's arrangement already keeps
 * those hints, or nearly. ELK turns round the lines into a card in its
 * first layer, and out of one in its last, so a card is only asked when
 * every such line is one its hint turns round (see `turnedRound`): with
 * area boxes, a line from outside its box keeps its order. Notes are left
 * where ELK puts them, beside the cards they're about.
 */
export function layerConstraints(cards: readonly LayoutCard[], lines: readonly LayoutLine[], direction: Direction): Map<number, "FIRST" | "LAST"> {
  const layers = new Map<number, "FIRST" | "LAST">();
  if (!cards.some((card) => card.place !== undefined)) return layers;
  const ordered = orderedLines(cards, lines);
  const turned = turnedRound(cards, lines, direction);
  cards.forEach((card, c) => {
    const edge = edgeOf(card);
    if (!edge || card.note || !onFlowEnds(edge, direction)) return;
    const kept = ordered.some((o, i) => o && !turned[i] && (edge.far ? o.first : o.then) === c);
    if (!kept) layers.set(c, edge.far ? "LAST" : "FIRST");
  });
  return layers;
}

/**
 * What's drawn of a placed card: its outline, without the badge and tag on
 * its border, or its whole box when it has none. Hints measure cards so.
 */
export function drawnBox({ card, x, y }: PlacedCard<LayoutCard>): Box {
  const { outline } = card;
  return outline ? { x: x + outline.x, y: y + outline.y, width: outline.width, height: outline.height } : { x, y, width: card.width, height: card.height };
}

/** What hints are checked on:the cards where they're placed, the lines between them, and the boxes round the areas, if drawn. */
type Placed = Pick<Scene<LayoutCard, LayoutLine, LayoutArea>, "cards" | "areas"> & { readonly lines: readonly LayoutLine[] };

/**
 * How far short of its edge each placed card is, by its place in the list:
 * how much further some other card in its frame, or area box inside it,
 * reaches toward that edge than the card does with the notes about it.
 * Nothing for a card that isn't placed, or is at its edge.
 */
function shortfalls({ cards, lines, areas }: Placed): Map<number, number> {
  const short = new Map<number, number>();
  if (!cards.some(({ card }) => card.place !== undefined)) return short;
  const owners = noteOwners(
    cards.map(({ card }) => card),
    lines,
  );
  const groupOf = (c: number) => owners[c] ?? c;
  const boxOf = (c: number): Box => drawnBox(cards[c]!);
  const index = new Map(areas.map(({ area }, a) => [area.id, a]));
  const parentOf = areas.map(({ area }) => (area.parent === undefined ? undefined : index.get(area.parent)));
  const areaOf = (card: LayoutCard) => (card.area === undefined ? undefined : index.get(card.area));
  /** Whether area `a`, or none for a card in no area, is inside `frame` at any depth, or is it. */
  const within = (a: number | undefined, frame: number | undefined) => {
    if (frame === undefined) return true;
    for (let at = a; at !== undefined; at = parentOf[at]) if (at === frame) return true;
    return false;
  };
  cards.forEach(({ card }, h) => {
    if (card.place === undefined || owners[h] !== undefined) return;
    const edge = EDGES[card.place];
    const frame = areaOf(card);
    const own = Math.max(...cards.flatMap((_, c) => (groupOf(c) === h ? [reach(boxOf(c), edge)] : [])));
    const others = [
      ...cards.flatMap(({ card: other }, c) => (groupOf(c) !== h && within(areaOf(other), frame) ? [reach(boxOf(c), edge)] : [])),
      ...areas.flatMap((area, a) => (a !== frame && within(a, frame) ? [reach(area, edge)] : [])),
    ];
    const most = Math.max(-Infinity, ...others);
    if (most > own + LEEWAY) short.set(h, most - own);
  });
  return short;
}

/**
 * Whether every hint holds in a picture: each placed card, with the notes
 * about it, reaches at least as far toward its edge as every other card in
 * its frame, and every area box inside it.
 */
export function hintsHold(scene: Scene<LayoutCard, LayoutLine, LayoutArea>): boolean {
  return shortfalls({ ...scene, lines: scene.lines.map(({ line }) => line) }).size === 0;
}

/** The placed cards that fall short of their edges in a picture, by their place in the list (see `hintsHold`). */
export function shortOfEdges(scene: Scene<LayoutCard, LayoutLine, LayoutArea>): number[] {
  return [...shortfalls({ ...scene, lines: scene.lines.map(({ line }) => line) }).keys()];
}

/** Where a card is placed, in words: "at the bottom", or "below the card it names". */
export function placeWords({ place, nextTo }: Pick<LayoutCard, "place" | "nextTo">): string {
  return nextTo ? `${sideWords(nextTo.side)} the card it names` : `at the ${place}`;
}

/** What to do about a card that the other cards placed next to the same cards leave no room (see `besideEachOther`). */
export const NOT_KEPT_HINT = 'remove "place" here, or move fewer cards next to the same card';

/**
 * The refusal of placement hints the layout found no room to keep, after
 * every attempt (see `layout()`), each problem at a card's `place`. It's
 * INVALID_INPUT, as the validator's refusals are, since the way out is to
 * change the hints; LAYOUT_FAILED stays for what's a bug in Structa.
 * Should the stricter rules refuse the input, `render()` gives that
 * refusal instead, as it does for LAYOUT_FAILED.
 */
export function hintsNotKept(problems: readonly Problem[]): StructaError {
  return new StructaError("INVALID_INPUT", problems);
}

/** The most rounds of moving placed cards out to their edges again (see `keptAtEdges`): one per level areas nest, and some over. */
const MOST_ROUNDS = 8;

/**
 * How far short of its edge a placed card may be moved back out to it:
 * putting middles on the routing grid moves the card itself less than a
 * grid step, and a card past it less than another.
 */
const NUDGE = 2 * STEP;

/**
 * The cards with each placed card that's fallen short of its edge moved
 * out to it, with the notes about it, where putting a diamond's or a pill's
 * middle on the routing grid moved it, or a card past it, by less than a
 * grid step (see `middlesOnGrid`). Nothing lies beyond a placed card's edge,
 * and every card keeps a gap many grid steps wide, so moving it that little
 * further out brings it near nothing. A card further short than NUDGE is
 * left where it is: it's short for some other reason, and the picture breaks
 * its hint. With area boxes, `round` draws them round the cards; a box that
 * grows can leave a card placed in its parent short in turn, so this goes
 * round again, as often as it must.
 */
export function keptAtEdges<C extends LayoutCard>(
  cards: readonly PlacedCard<C>[],
  lines: readonly LayoutLine[],
  round: (cards: readonly PlacedCard<C>[]) => readonly PlacedArea<LayoutArea>[],
): PlacedCard<C>[] {
  let placed = [...cards];
  const owners = noteOwners(
    cards.map(({ card }) => card),
    lines,
  );
  for (let k = 0; k < MOST_ROUNDS; k++) {
    const short = shortfalls({ cards: placed, lines, areas: round(placed) });
    if (short.size === 0) break;
    placed = placed.map((at, c) => {
      const h = owners[c] ?? c;
      const by = short.get(h);
      if (by === undefined || by >= NUDGE) return at;
      const { axis, far } = EDGES[placed[h]!.card.place!];
      return { ...at, [axis]: at[axis] + (far ? by : -by) };
    });
  }
  return placed;
}
