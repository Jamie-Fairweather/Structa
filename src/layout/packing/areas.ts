/**
 * Packing inside area boxes, inside out. Each area's cards and the areas
 * inside it are packed first, as packing packs any cards, each inner area
 * as one block, the box round what it holds; then its box is as tight
 * round them as its padding allows (see `areas.ts`), and it's packed as one
 * block in turn with what's beside it, out to the cards and areas in no
 * area, which make the picture. So every card stays in its own area's box,
 * every box in its parent's, and boxes never overlap, as packing keeps
 * every card, and every block, a gap from every other.
 *
 * A line between two blocks is weighed from the cards it joins inside
 * them, not the boxes round them (see `PackedLine`), so joined cards end
 * up near each other across the boxes; and a line along the flow keeps
 * its two cards in order, which may let their blocks sit side by side
 * (see `Ordered`). A line is weighed where it first joins two blocks or
 * cards: inside the innermost area that holds both its cards. Crossings
 * weigh more than between cards in no box (see BOXES_CROSSING). A note
 * packs with its card, in that card's area (see `notes.ts`).
 *
 * Each area keeps the arrangement of what it holds that costs least, its
 * box weighed by its size, with its padding round it, but not by its
 * shape: which shape suits a box is only known once the whole picture is
 * drawn. So the areas are packed a few times over, leaning each time
 * toward another shape (see LEANS), and the cards and areas in no area,
 * which make the picture, get every arrangement packing finds each time,
 * for line drawing to choose from. An area packed knowing only the lines
 * inside it may face its cards away from those outside it they're joined
 * to, so last, each area is turned over across the flow where that suits
 * the lines of the whole picture better (see `turnedOver`).
 *
 * Lines along the flow can leave an area's box and come back into it, or
 * run from one box to another and back, which packing one area at a time
 * can't see: the orders those lines put cards in are kept at each level
 * too, what leads both ways at a level is packed side by side, and once
 * every level is packed the cards are moved on along the flow until every
 * line runs with it (see `flow-order.ts`).
 */
import type { Box, Point } from "../../geometry";
import { boxSize, type AreaBoxes, type AreaContent } from "../areas";
import type { Frame, LayoutArea, LayoutCard, LayoutLine, NextTo, PlacedArea, PlacedCard } from "../model";
import { besideEachOther, rootsOf, SIDE_EDGES } from "../next-to";
import { noteBlocks, type Noted } from "../notes";
import { onFlowEnds, edgesOf, type Edge } from "../hints";
import type { Ordered, ReadingOrder } from "../reading-order";
import { PackingCost, PICTURE, type Sizing, type Spot } from "./cost";
import { inARow, inFlowOrder, inRows, reachAlong, throughOutside, type RowsOf } from "./flow-order";
import { labelGaps, plainGap } from "./gaps";
import { pack, type PackedLine, type Packing } from "./index";

/**
 * How the areas' boxes are weighed, each time they're packed: by their
 * width and height alike; leaning wide, each px of height costing three
 * times a px of width; and leaning tall, the other way round.
 */
const LEANS: readonly Sizing[] = [
  { across: 1, down: 1, shape: false },
  { across: 0.5, down: 1.5, shape: false },
  { across: 1.5, down: 0.5, shape: false },
];

/**
 * How an area's box is weighed when it goes in a row beside others at its
 * own level (see `flow-order.ts`), going down, whatever the lean: its cards
 * are moved on along the flow once every level is packed, to keep the
 * lines between the row's boxes in order, so it comes out longer along
 * the flow anyway, and only its width across the flow is its own. Going
 * right, the other way round.
 */
const NARROW: Sizing = { across: 1.5, down: 0.25, shape: false };

/**
 * What each two lines that would cross cost, as px of gap, as every level
 * is packed: several times what they cost between cards in no box (see
 * `cost.ts`). Lines between boxes run a long way through the gaps between
 * them, side by side, so blocks packed where two of them cross likely have
 * every line between those blocks cross every line between the other two,
 * which line drawing can't go round. Turning areas over weighs crossings
 * as packing any cards does: weighed more there too, the large test
 * diagrams came out with longer lines that crossed no less, or more.
 */
const BOXES_CROSSING = 700;

/** With more cards than this, crossings aren't counted when areas are turned over (see `turnedOver`). */
const COUNTED_CARDS = 150;

/** The most times every area is tried turned over: turning one can make turning another pay. */
const TURNS = 3;

/** How much lower a cost must be to count as lower, so rounding never turns an area over. */
const LOWER = 1e-6;

/** An area packed as one block: the size of its box, and where in it each card it holds sits, from the box's top-left corner. */
interface Packed {
  readonly width: number;
  readonly height: number;
  readonly cards: ReadonlyMap<number, Point>;
}

/** One thing packed at a level, a card or an area's block: its size, whether it's a note, and the cards it holds, with where in it each sits. */
interface Item extends Noted {
  readonly holds: ReadonlyMap<number, Point>;
  /** Whether it's an area's block, or a row of things (see `inRows`), rather than a card. */
  readonly block: boolean;
  /** For a row, the edge beside the flow that a card in it is placed at, which the row keeps for it. */
  readonly edge?: Edge;
}

/** What every level of one diagram is packed from: its cards and areas as ELK placed them, its lines and their reading order. */
interface Diagram<C extends LayoutCard, A extends LayoutArea> {
  readonly cards: readonly PlacedCard<C>[];
  readonly elkAreas: readonly PlacedArea<A>[];
  readonly lines: readonly LayoutLine[];
  readonly order: ReadingOrder;
  readonly boxes: AreaBoxes<A>;
  /** Each card's placement hint, by its place in the list: at that edge of its own area's box, or of the picture for a card in no area. */
  readonly edges: readonly (Edge | undefined)[];
  /** Each card's hint to sit next to another, by its place in the list: the two are in the same area, so packed at the same level. */
  readonly nextTo: readonly (NextTo | undefined)[];
  /** Whether each level settles, or stays as ELK put it, spread apart and with its placed cards at their edges (see `pack`). */
  readonly settle: boolean;
  /** The cards each card leads to along the lines kept in order, by its place in the list (see `reachAlong`). */
  readonly reach: readonly ReadonlySet<number>[];
}

/**
 * The arrangements of `cards`, as ELK placed them in the areas' boxes
 * `elkAreas`, packed inside out in `boxes`, once for each of LEANS, each
 * with where every card goes and what the whole picture costs, every line
 * weighed (see `cost.ts`), the one that costs least first. The picture's
 * shape is weighed with `frame` round it. Without `settle`, no level
 * settles (see `pack`).
 */
export function packInAreas<C extends LayoutCard, A extends LayoutArea>(
  cards: readonly PlacedCard<C>[],
  elkAreas: readonly PlacedArea<A>[],
  lines: readonly LayoutLine[],
  order: ReadingOrder,
  frame: Frame,
  boxes: AreaBoxes<A>,
  settle = true,
): Packing<C>[] {
  const nextTo = cards.map(({ card }) => card.nextTo);
  const reach = reachAlong(cards.length, order);
  const diagram: Diagram<C, A> = { cards, elkAreas, lines, order, boxes, edges: edgesOf(cards.map(({ card }) => card)), nextTo, settle, reach };
  const seen = new Set<string>();
  const packings: Packing<C>[] = [];
  // The areas in rows are packed narrow, whichever way the others lean.
  const rowed = inARow(boxes, diagram.edges, rootsOf(nextTo), reach, order.direction);
  for (const lean of LEANS) {
    const blocks = packAreas(diagram, lean, rowed);
    for (const { cards: placed, cost } of packLevel(diagram, boxes.top, blocks, frame, PICTURE)) {
      const at = new Map<number, Point>();
      for (const { card, x, y } of placed) for (const [c, inside] of card.holds) at.set(c, { x: x + inside.x, y: y + inside.y });
      const spots = cards.map(({ card }, c): Spot => ({ ...at.get(c)!, width: card.width, height: card.height }));
      inFlowOrder(spots, { cards: cards.map(({ card }) => card), lines, order, boxes });
      // Leaning another way often packs every area just the same.
      const key = spots.map(({ x, y }) => `${x},${y}`).join(" ");
      if (seen.has(key)) continue;
      seen.add(key);
      const whole = turnedOver(spots, diagram, frame);
      packings.push({ cards: cards.map(({ card }, c) => ({ card, x: spots[c]!.x, y: spots[c]!.y })), cost: whole });
    }
  }
  return packings.sort((a, b) => a.cost - b.cost);
}

/**
 * Turns each area's content over across the flow, inside its box, where
 * that costs the whole picture less, outer areas first: each area is
 * packed knowing only the lines inside it, so it may face its cards away
 * from the cards outside it that they're joined to. Turning over keeps the
 * reading order and the box's size, so the picture costs only its lines
 * more or less, every line weighed between the cards it joins as packing
 * weighs any (see `cost.ts`). Moves `spots`, and gives what they cost
 * where they end up.
 */
function turnedOver<C extends LayoutCard, A extends LayoutArea>(spots: Spot[], { lines, order, boxes, edges, nextTo }: Diagram<C, A>, frame: Frame): number {
  const joining = lines.filter((line) => line.from !== line.to);
  const links = joining.map(({ from, to }) => [from, to] as const);
  const middle = (span: { top: number; bottom: number }) => (span.top + span.bottom) / 2;
  const rows = joining.map(({ ports }) => (ports ? ([middle(ports.from), middle(ports.to)] as const) : undefined));
  // Counting crossings takes long, so big diagrams go without, as packing does.
  const counted = spots.length <= COUNTED_CARDS;
  const costOf = () => new PackingCost(spots, links, frame, counted, rows).total;
  let cost = costOf();
  const across = order.direction === "down" ? "x" : "y";
  const size = across === "x" ? "width" : "height";
  for (let pass = 0, turnedAny = true; pass < TURNS && turnedAny; pass++) {
    turnedAny = false;
    for (const a of boxes.insideOut().reverse()) {
      const within = boxes.cardsWithin(a);
      // Turned over, a card placed at an edge beside the flow would sit at the other one, and one placed beside another card on its other side.
      const besideFlow = (c: number) => (edges[c] && !onFlowEnds(edges[c], order.direction)) || (nextTo[c] && !onFlowEnds(SIDE_EDGES[nextTo[c].side], order.direction));
      if (within.length < 2 || within.some(besideFlow)) continue;
      const low = Math.min(...within.map((c) => spots[c]![across]));
      const high = Math.max(...within.map((c) => spots[c]![across] + spots[c]![size]));
      const turn = () => {
        for (const c of within) spots[c]![across] = low + high - spots[c]![across] - spots[c]![size];
      };
      turn();
      const turned = costOf();
      if (turned < cost - LOWER) [cost, turnedAny] = [turned, true];
      else turn();
    }
  }
  return cost;
}

/**
 * Every area packed as one block, inside out, by its place in the list,
 * each box weighed as `lean` says, but those `narrowed` as NARROW says.
 */
function packAreas<C extends LayoutCard, A extends LayoutArea>(diagram: Diagram<C, A>, lean: Sizing, narrowed: ReadonlySet<number>): Packed[] {
  const { boxes, order } = diagram;
  const blocks: Packed[] = [];
  const narrow = order.direction === "down" ? NARROW : { ...NARROW, across: NARROW.down, down: NARROW.across };
  for (const a of boxes.insideOut()) {
    const area = boxes.areas[a]!;
    const { top, side, bottom } = area.padding;
    const padding: Frame = { width: 2 * side, height: top + bottom, least: Math.max(0, area.minWidth - 2 * side) };
    const placed = packLevel(diagram, boxes.inside[a]!, blocks, padding, narrowed.has(a) ? narrow : lean)[0]!.cards;
    const left = Math.min(...placed.map(({ x }) => x));
    const upper = Math.min(...placed.map(({ y }) => y));
    const right = Math.max(...placed.map(({ x, card }) => x + card.width));
    const lower = Math.max(...placed.map(({ y, card }) => y + card.height));
    const held = new Map<number, Point>();
    for (const { card, x, y } of placed) {
      for (const [c, at] of card.holds) held.set(c, { x: x - left + side + at.x, y: y - upper + top + at.y });
    }
    blocks[a] = { ...boxSize(area, right - left, lower - upper), cards: held };
  }
  return blocks;
}

/**
 * The arrangements of one level's cards and inner areas' `blocks`,
 * cheapest first, weighed as `sizing` says, each starting where ELK put
 * it, and moved apart along the flow first where blocks now overlap. Its
 * notes pack with their cards, in every way they may be given (see
 * `notes.ts`).
 */
function packLevel<C extends LayoutCard, A extends LayoutArea>(
  { cards, elkAreas, lines, order, edges, nextTo, settle, reach, boxes }: Diagram<C, A>,
  content: AreaContent,
  blocks: readonly Packed[],
  frame: Frame,
  sizing: Sizing,
): Packing<Item>[] {
  const alone: PlacedCard<Item>[] = [
    ...content.cards.map((c) => {
      const { card, x, y } = cards[c]!;
      return { card: { width: card.width, height: card.height, note: card.note, ...(card.outline ? { outline: card.outline } : {}), holds: new Map([[c, { x: 0, y: 0 }]]), block: false }, x, y };
    }),
    ...content.areas.map((a) => ({ card: { width: blocks[a]!.width, height: blocks[a]!.height, holds: blocks[a]!.cards, block: true }, x: elkAreas[a]!.x, y: elkAreas[a]!.y })),
  ];
  /**
   * Each of `items`' hints, by its place in the list: a card's hint is at
   * an edge of this level's box, or next to another card in it; an inner
   * area's block has neither, and a row only its placed card's edge. With
   * which item holds each card, and each card's input path.
   */
  const hintsOf = (items: readonly PlacedCard<Item>[]) => {
    const itemOf = new Map<number, number>();
    items.forEach(({ card }, i) => {
      for (const c of card.holds.keys()) itemOf.set(c, i);
    });
    const cardOf = (item: Item) => (item.block ? undefined : item.holds.keys().next().value!);
    return {
      itemOf,
      edges: items.map(({ card }) => (card.block ? card.edge : edges[cardOf(card)!])),
      hints: items.map(({ card }): NextTo | undefined => {
        const hint = card.block ? undefined : nextTo[cardOf(card)!];
        return hint && { side: hint.side, of: itemOf.get(hint.of)! };
      }),
      paths: items.map(({ card }) => (card.block ? undefined : cards[cardOf(card)!]!.card.path)),
    };
  };
  // What leads both ways at this level, through lines outside it, packs side by side, as one row, with the cards next to each other in it already so.
  const own = hintsOf(alone);
  const rowsOf: RowsOf = {
    edges: own.edges,
    roots: rootsOf(own.hints),
    besideEachOther: () => {
      const { joining } = linesBetween(alone, own.itemOf, cards, lines, order);
      const plain = plainGap(joining);
      const gaps = labelGaps(joining, alone.length, plain);
      const neighbours = { hints: own.hints, about: alone.map(() => undefined), gapOf: (a: number, b: number) => gaps[a]!.get(b) ?? plain, edges: own.edges, paths: own.paths };
      return besideEachOther(alone, neighbours);
    },
    reach,
    direction: order.direction,
    gap: order.direction === "down" ? plainGap(lines).x : plainGap(lines).y,
  };
  const items = inRows(alone, rowsOf, (row, edge): Item => ({ ...row, block: true, ...(edge ? { edge } : {}) }));
  const { itemOf, edges: itemEdges, hints: itemHints, paths } = hintsOf(items);
  const { joining, kept, back } = linesBetween(items, itemOf, cards, lines, order);
  const also = throughOutside(
    items,
    cards.map(({ card }) => card),
    reach,
    order,
    content === boxes.top,
  );
  const levelOrder: ReadingOrder = { direction: order.direction, kept, ...(also.length > 0 ? { also } : {}), ...(back ? { back } : {}) };
  const ways = noteBlocks(items, joining, levelOrder, itemHints.some((hint) => hint !== undefined) ? { hints: itemHints, edges: itemEdges, paths } : undefined);
  const options = { spread: true, sizing, crossing: BOXES_CROSSING, settle };
  if (ways.length === 0) return pack(items, joining, levelOrder, frame, { ...options, edges: itemEdges });
  return ways
    .flatMap((way) =>
      pack(way.blocks, way.lines, way.order, frame, { ...options, edges: way.owners.map((owner) => itemEdges[owner]) }).map(({ cards: placed, cost }) => ({
        cards: way.place(placed),
        cost,
      })),
    )
    .sort((a, b) => a.cost - b.cost);
}

/**
 * The lines that join two of a level's items, each between those items,
 * with where in a block each end's card sits, and their reading order: a
 * line along the flow keeps its two cards in order, which lets their
 * blocks come as much nearer as the cards sit inside them.
 */
function linesBetween(
  items: readonly PlacedCard<Item>[],
  itemOf: ReadonlyMap<number, number>,
  cards: readonly PlacedCard<LayoutCard>[],
  lines: readonly LayoutLine[],
  order: ReadingOrder,
): { joining: PackedLine[]; kept: (Ordered | undefined)[]; back: boolean[] | undefined } {
  const down = order.direction === "down";
  /** Card `c`'s box inside its item, when that's a block. */
  const inside = (c: number): Box | undefined => {
    const item = items[itemOf.get(c)!]!.card;
    if (!item.block) return undefined;
    const at = item.holds.get(c)!;
    return { ...at, width: cards[c]!.card.width, height: cards[c]!.card.height };
  };
  /** Where card `c` starts and ends along the flow inside its block, and how long the block is: none for a card packed alone. */
  const alongOf = (c: number) => {
    const box = inside(c);
    const size = items[itemOf.get(c)!]!.card;
    if (!box) return undefined;
    return down ? { start: box.y, end: box.y + box.height, size: size.height } : { start: box.x, end: box.x + box.width, size: size.width };
  };
  const joining: PackedLine[] = [];
  const kept: (Ordered | undefined)[] = [];
  const back: boolean[] = [];
  lines.forEach((line, k) => {
    const [from, to] = [itemOf.get(line.from), itemOf.get(line.to)];
    if (from === undefined || to === undefined || from === to) return;
    const [fromBox, toBox] = [inside(line.from), inside(line.to)];
    joining.push({ ...line, from, to, ...(fromBox || toBox ? { inBlock: { ...(fromBox ? { from: fromBox } : {}), ...(toBox ? { to: toBox } : {}) } } : {}) });
    back.push(order.back?.[k] ?? false);
    const ordered = order.kept[k];
    if (!ordered) return kept.push(undefined);
    const [a, b] = [alongOf(ordered.first), alongOf(ordered.then)];
    const inset = (a ? a.size - a.end : 0) + (b ? b.start : 0);
    kept.push({ first: itemOf.get(ordered.first)!, then: itemOf.get(ordered.then)!, ...(inset > 0 ? { inset } : {}) });
  });
  return { joining, kept, back: order.back ? back : undefined };
}
