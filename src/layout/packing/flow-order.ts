/**
 * Keeping the reading order across area boxes. Areas are packed inside
 * out, each knowing only what's inside it (see `areas.ts`), but lines
 * along the flow can leave a box and come back into it, or run from one
 * box to another and back: a gate's box whose opening step leads into a
 * pond's box, whose last step leads back out to the gate's closing step,
 * must start before the pond's box and end after it. ELK, which lays out
 * each box's cards before the boxes round them, turns one of those lines
 * round. Packing keeps them all running with the flow, three ways:
 *
 * - where lines through cards outside an area put two of its cards in
 *   order, they're kept in order inside it too, as a line between them
 *   would be (see `throughOutside`);
 * - things packed at one level that lead to each other both ways, such as
 *   the gate's box and the pond's, go side by side across the flow, as one
 *   row (see `inRows`), keeping the placement hints of the cards in it,
 *   and an area that goes in a row is packed narrow across the flow, as
 *   it comes out long along it anyway (see `inARow`);
 * - and once every level is packed, cards are moved on along the flow,
 *   never back, until every line along the flow runs with it, each box
 *   growing round its cards and moving on what it then comes too near, in
 *   an order that lines leading through cards anywhere can't contradict
 *   (see `inFlowOrder`). Without the first two, that could go on for ever.
 *
 * A diagram with no such lines has nothing to keep this way, and packs
 * just as it would without them.
 */
import type { Box, Point } from "../../geometry";
import type { Direction } from "../../input";
import type { AreaBoxes, AreaContent } from "../areas";
import { EDGES, LEEWAY, noteOwners, onFlowEnds, type Edge } from "../hints";
import type { LayoutArea, LayoutCard, LayoutLine, PlacedCard } from "../model";
import { rootsOf } from "../next-to";
import { alongFlow, type Ordered, type ReadingOrder } from "../reading-order";
import type { Spot } from "./cost";
import { labelGaps, plainGap } from "./gaps";

/**
 * The cards each card leads to along the lines the reading order keeps,
 * at any distance, by the card's place in the list. Those lines never go
 * round in a loop.
 */
export function reachAlong(cardCount: number, order: ReadingOrder): ReadonlySet<number>[] {
  const next = Array.from({ length: cardCount }, () => [] as number[]);
  for (const o of order.kept) if (o) next[o.first]!.push(o.then);
  return next.map((_, from) => {
    const seen = new Set<number>();
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const n of next[at]!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return seen;
  });
}

/** One thing packed at a level, as rows see it: its size, its outline if it has one, and the cards it holds, with where in it each sits. */
export interface Holder {
  readonly width: number;
  readonly height: number;
  readonly outline?: Box;
  readonly holds: ReadonlyMap<number, Point>;
}

/** One thing packed at a level, where ELK put it. */
type Held = PlacedCard<Holder>;

/** What `inRows` puts the things packed at one level in rows by, besides the things themselves. */
export interface RowsOf {
  /** Each thing's placement hint at an edge, by its place in the list, if it's a card that has one. */
  readonly edges: readonly (Edge | undefined)[];
  /** The thing at the end of each thing's hints to sit next to others, by its place in the list: itself for one next to no other (see `rootsOf`). */
  readonly roots: readonly number[];
  /** The things, with those placed next to others moved there (see `besideEachOther`): asked for only when a row holds such things. */
  readonly besideEachOther: () => readonly Held[];
  /** The cards each card leads to along the lines kept in order, by its place in the list (see `reachAlong`). */
  readonly reach: readonly ReadonlySet<number>[];
  readonly direction: Direction;
  /** The gap between two things side by side in a row, across the flow. */
  readonly gap: number;
}

/**
 * The things packed at one level, with each set that lead to each other
 * both ways, through the cards they hold, put side by side across the
 * flow as one row (see `rowGroups`): at the start of the earliest of them
 * along the flow, in the order ELK put them across it, each `gap` from the
 * next, but with a card placed at an edge beside the flow on that side of
 * the row. Lines along the flow between them can't all hold with one
 * before another, so they hold once the row's cards are moved on along
 * the flow (see `inFlowOrder`). Things placed next to each other go in a
 * row as one, next to each other already. `row` makes a row from its size,
 * its outline round its things' outlines, the cards it holds and the edge
 * beside the flow its placed card is at, if it holds one, which the row
 * keeps for it; each row takes the place in the list of the first thing
 * in it.
 */
export function inRows<H extends Holder>(
  items: readonly PlacedCard<H>[],
  { edges, roots, besideEachOther, reach, direction, gap }: RowsOf,
  row: (holder: Holder & { readonly outline: Box }, edge: Edge | undefined) => H,
): PlacedCard<H>[] {
  // The things next to each other, by their root, which holds any hint at an edge of theirs.
  const blocks = new Map<number, number[]>();
  items.forEach((_, i) => blocks.set(roots[i]!, [...(blocks.get(roots[i]!) ?? []), i]));
  const members = [...blocks.values()];
  const groups = rowGroups(
    members.map((block) => ({ holds: block.flatMap((i) => [...items[i]!.card.holds.keys()]), edge: edges[roots[block[0]!]!] })),
    reach,
    direction,
  );
  if (groups.every((group) => group.length === 1)) return [...items];
  const down = direction === "down";
  let together: readonly Held[] | undefined;
  /** Block `b` of things next to each other, as one thing, where they are next to each other. */
  const blockAt = (b: number): Held => {
    const block = members[b]!;
    if (block.length === 1) return items[block[0]!]!;
    together ??= besideEachOther();
    const parts = block.map((i) => together![i]!);
    const [left, top] = [Math.min(...parts.map(({ x }) => x)), Math.min(...parts.map(({ y }) => y))];
    const holds = new Map<number, Point>();
    for (const { card, x, y } of parts) for (const [c, p] of card.holds) holds.set(c, { x: x - left + p.x, y: y - top + p.y });
    const outline = round(parts.map(({ card, x, y }) => drawnAt(card, x - left, y - top)));
    const width = Math.max(...parts.map(({ card, x }) => x + card.width)) - left;
    const height = Math.max(...parts.map(({ card, y }) => y + card.height)) - top;
    return { card: { width, height, outline, holds }, x: left, y: top };
  };
  const beside = (b: number) => {
    const edge = edges[roots[members[b]![0]!]!];
    return edge && !onFlowEnds(edge, direction) ? edge : undefined;
  };
  const groupOf = new Map(groups.flatMap((group) => group.flatMap((b) => members[b]!.map((i) => [i, group] as const))));
  return items.flatMap((item, i): PlacedCard<H>[] => {
    const group = groupOf.get(i)!;
    if (group.length === 1) return [item];
    if (Math.min(...group.flatMap((b) => members[b]!)) !== i) return [];
    const across = (t: Held) => (down ? t.x : t.y);
    const along = (t: Held) => (down ? t.y : t.x);
    const held = new Map(group.map((b) => [b, blockAt(b)]));
    // A card placed at the edge where the axis across the flow starts goes first, and one where it ends last.
    const side = (b: number) => (beside(b) ? (beside(b)!.far ? 1 : -1) : 0);
    const order = [...group].sort((a, b) => side(a) - side(b) || across(held.get(a)!) - across(held.get(b)!) || a - b);
    const holds = new Map<number, Point>();
    const outlines: Box[] = [];
    let at = 0;
    let deep = 0;
    for (const { card: member } of order.map((b) => held.get(b)!)) {
      const [acrossSize, alongSize] = down ? [member.width, member.height] : [member.height, member.width];
      const shift = (p: Point): Point => (down ? { x: at + p.x, y: p.y } : { x: p.x, y: at + p.y });
      for (const [c, p] of member.holds) holds.set(c, shift(p));
      outlines.push(drawnAt(member, down ? at : 0, down ? 0 : at));
      at += acrossSize + gap;
      deep = Math.max(deep, alongSize);
    }
    const size = down ? { width: at - gap, height: deep } : { width: deep, height: at - gap };
    const start = { across: Math.min(...[...held.values()].map(across)), along: Math.min(...[...held.values()].map(along)) };
    const edge = order.map(beside).find((e) => e !== undefined);
    return [{ card: row({ ...size, outline: round(outlines), holds }, edge), ...(down ? { x: start.across, y: start.along } : { x: start.along, y: start.across }) }];
  });
}

/** What's drawn of `thing`, its outline or its whole box, with its box's top-left corner at (`x`, `y`). */
function drawnAt(thing: Holder, x: number, y: number): Box {
  const { outline } = thing;
  return outline ? { ...outline, x: x + outline.x, y: y + outline.y } : { x, y, width: thing.width, height: thing.height };
}

/** The box round `boxes`. */
function round(boxes: readonly Box[]): Box {
  const [left, top] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
  return { x: left, y: top, width: Math.max(...boxes.map((b) => b.x + b.width)) - left, height: Math.max(...boxes.map((b) => b.y + b.height)) - top };
}

/**
 * The areas that go in a row at their own level (see `inRows`), by their
 * places in the list: once every level is packed, their cards are moved
 * on along the flow to keep the lines between them in order, so their
 * boxes come out longer along the flow than they're packed. `edges` gives
 * each card's placement hint at an edge, and `roots` the card at the end
 * of its hints to sit next to others, by its place in the list.
 */
export function inARow<A extends LayoutArea>(
  boxes: AreaBoxes<A>,
  edges: readonly (Edge | undefined)[],
  roots: readonly number[],
  reach: readonly ReadonlySet<number>[],
  direction: Direction,
): Set<number> {
  const rowed = new Set<number>();
  for (const { cards, areas } of [boxes.top, ...boxes.inside]) {
    const blocks = new Map<number, number[]>();
    for (const c of cards) blocks.set(roots[c]!, [...(blocks.get(roots[c]!) ?? []), c]);
    const things = [...[...blocks].map(([root, holds]) => ({ holds, edge: edges[root] })), ...areas.map((a) => ({ holds: boxes.cardsWithin(a), edge: undefined }))];
    for (const group of rowGroups(things, reach, direction)) if (group.length > 1) for (const i of group) if (i >= blocks.size) rowed.add(areas[i - blocks.size]!);
  }
  return rowed;
}

/**
 * The rows of things packed at one level, each thing given as the cards it
 * holds and its placement hint at an edge, if it has one, by their places
 * in the list: those that lead to each other both ways go in one row (see
 * `mutualGroups`). A row keeps one card at an edge beside the flow, at its
 * start or its end across the flow, but no more: where more of a row's
 * cards are placed at such edges, its things are left on their own, as ELK
 * put them.
 */
function rowGroups(
  things: readonly { readonly holds: readonly number[]; readonly edge: Edge | undefined }[],
  reach: readonly ReadonlySet<number>[],
  direction: Direction,
): number[][] {
  return mutualGroups(
    things.map(({ holds }) => holds),
    reach,
  ).flatMap((group) => {
    const beside = group.filter((i) => {
      const { edge } = things[i]!;
      return edge !== undefined && !onFlowEnds(edge, direction);
    });
    return beside.length > 1 ? group.map((i) => [i]) : [group];
  });
}

/**
 * Things packed at one level, each as the cards it holds, by their places
 * in the list, grouped so that each group holds those that lead to each
 * other both ways, through those cards: one group for each, each in order,
 * the groups in the order of their first.
 */
function mutualGroups(items: readonly (readonly number[])[], reach: readonly ReadonlySet<number>[]): number[][] {
  const itemOf = new Map<number, number>();
  items.forEach((held, i) => {
    for (const c of held) itemOf.set(c, i);
  });
  const next = items.map((held, i) => {
    const to = new Set<number>();
    for (const c of held) for (const r of reach[c]!) if (itemOf.has(r) && itemOf.get(r) !== i) to.add(itemOf.get(r)!);
    return [...to].sort((a, b) => a - b);
  });
  const reaches = items.map((_, from) => {
    const seen = new Set<number>([from]);
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const n of next[at]!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return seen;
  });
  const grouped = new Set<number>();
  return items.flatMap((_, i) => {
    if (grouped.has(i)) return [];
    const group = items.flatMap((_, j) => (j === i || (reaches[i]!.has(j) && reaches[j]!.has(i)) ? [j] : []));
    for (const j of group) grouped.add(j);
    return [group];
  });
}

/**
 * The orders to keep between the things packed at one level that lines
 * through cards outside the level's area put in order, by their places in
 * `items`: two of its cards, in different things, where the first leads
 * to the second only through cards outside the area. The lines inside it
 * keep every other such order. Each is kept as a line between those two
 * cards would be: for things that hold several cards, the two things may
 * come as much nearer as the cards sit inside them (see `Ordered`). None
 * at the top level, which every card is in.
 */
export function throughOutside(
  items: readonly Held[],
  sizes: readonly { readonly width: number; readonly height: number }[],
  reach: readonly ReadonlySet<number>[],
  order: ReadingOrder,
  top: boolean,
): Ordered[] {
  if (top) return [];
  const down = order.direction === "down";
  const itemOf = new Map<number, number>();
  items.forEach(({ card }, i) => {
    for (const c of card.holds.keys()) itemOf.set(c, i);
  });
  // The lines kept between the area's own cards.
  const next = new Map<number, number[]>();
  for (const o of order.kept) if (o && itemOf.has(o.first) && itemOf.has(o.then)) next.set(o.first, [...(next.get(o.first) ?? []), o.then]);
  const reachInside = (from: number) => {
    const seen = new Set<number>();
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const n of next.get(at) ?? []) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return seen;
  };
  /** Where card `c` starts and ends along the flow inside its thing, and how long the thing is. */
  const alongOf = (c: number) => {
    const { card } = items[itemOf.get(c)!]!;
    const at = card.holds.get(c)!;
    const start = down ? at.y : at.x;
    return { start, end: start + (down ? sizes[c]!.height : sizes[c]!.width), size: down ? card.height : card.width };
  };
  const found: Ordered[] = [];
  for (const [first, i] of itemOf) {
    const outside = [...reach[first]!].filter((then) => itemOf.has(then) && itemOf.get(then) !== i);
    if (outside.length === 0) continue;
    const inside = reachInside(first);
    for (const then of outside) {
      if (inside.has(then)) continue;
      const [a, b] = [alongOf(first), alongOf(then)];
      const inset = a.size - a.end + b.start;
      found.push({ first: i, then: itemOf.get(then)!, ...(inset > 0 ? { inset } : {}) });
    }
  }
  return found;
}

/** What `inFlowOrder` works on. */
export interface FlowOrder<A extends LayoutArea> {
  readonly cards: readonly LayoutCard[];
  readonly lines: readonly LayoutLine[];
  readonly order: ReadingOrder;
  readonly boxes: AreaBoxes<A>;
}

/** A thing packed at some level, as `inFlowOrder` moves it: a block of cards that move as one, or an area's box. */
type Thing = { readonly unit: number } | { readonly area: number };

/** One order to keep along the flow: `after`'s `afterSide` at least `gap` past `before`'s `beforeSide`, by moving `move` on. */
interface Keep {
  readonly before: Thing | { readonly card: number };
  readonly beforeSide: "start" | "end";
  readonly after: Thing | { readonly card: number };
  readonly afterSide: "start" | "end";
  readonly gap: number;
  readonly move: Thing;
}

/**
 * What has to come before what along the flow, as `inFlowOrder` keeps it:
 * where cards, blocks and boxes start and end, each before what it leads
 * to. A card starts before it ends, a box starts before what's in it and
 * ends after it, and a line's first card ends before its other card
 * starts. Two things are put one before the other only where that closes
 * no loop, which no arrangement could keep.
 */
class Precedence {
  private readonly next = new Map<string, string[]>();

  add(from: string, to: string): void {
    this.next.set(from, [...(this.next.get(from) ?? []), to]);
  }

  /** Whether `from` has to come before `to`, at any distance. */
  leads(from: string, to: string): boolean {
    const seen = new Set([from]);
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      if (at === to) return true;
      for (const n of this.next.get(at) ?? []) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return false;
  }
}

/**
 * Moves the cards at `spots` on along the flow, never back, until every
 * line the reading order keeps runs with it, its later card at least its
 * gap past its earlier one. Each card moves with the notes about it and
 * the cards next to it, as one block. Everything packed at one level
 * keeps clear of what it's beside along the flow: in the order lines
 * leading from one to the other give them, through cards anywhere and the
 * orders already chosen, or else in their order now; and a card placed at
 * the edge the flow starts or ends at stays there. A box grows round its
 * cards as they move. Nothing moves when every line already runs with the
 * flow, and nothing changes across the flow.
 *
 * Whether every line runs with the flow in the end: not when two things
 * at one level have to come both before and after each other, as those
 * that lead to each other both ways do, and are in each other's way along
 * the flow, which rows keep from happening (see `inRows`). Then the cards
 * are left where they were.
 */
export function inFlowOrder<A extends LayoutArea>(spots: Spot[], { cards, lines, order, boxes }: FlowOrder<A>): boolean {
  const kept = order.kept.filter((o): o is Ordered => o !== undefined);
  const down = order.direction === "down";
  const [along, alongSize, across, acrossSize] = down ? (["y", "height", "x", "width"] as const) : (["x", "width", "y", "height"] as const);
  const cardSpan = (c: number) => ({ start: spots[c]![along], end: spots[c]![along] + spots[c]![alongSize] });
  if (kept.every(({ first, then }) => cardSpan(first).end <= cardSpan(then).start + LEEWAY)) return true;

  // Each card's block: the card the notes about it, and the cards next to it, are packed round.
  const owners = noteOwners(cards, lines);
  const roots = rootsOf(cards.map((card) => card.nextTo));
  const unitOf = cards.map((_, c) => roots[owners[c] ?? c]!);
  const unitCards = new Map<number, number[]>();
  cards.forEach((_, c) => unitCards.set(unitOf[c]!, [...(unitCards.get(unitOf[c]!) ?? []), c]));
  const cardsOf = (thing: Thing) => ("unit" in thing ? unitCards.get(thing.unit)! : boxes.cardsWithin(thing.area));

  const placed = (): PlacedCard<{ width: number; height: number }>[] => spots.map(({ x, y, width, height }) => ({ card: { width, height }, x, y }));
  let areaBoxes = boxes.round(placed());
  const span = (ref: Keep["before"]): { start: number; end: number } => {
    if ("card" in ref) return cardSpan(ref.card);
    if ("area" in ref) return alongFlow(areaBoxes[ref.area]!, order.direction);
    const spans = unitCards.get(ref.unit)!.map(cardSpan);
    return { start: Math.min(...spans.map((s) => s.start)), end: Math.max(...spans.map((s) => s.end)) };
  };
  const acrossOf = (thing: Thing): { start: number; end: number } => {
    const boxesOf = "area" in thing ? [areaBoxes[thing.area]!] : cardsOf(thing).map((c) => spots[c]!);
    return { start: Math.min(...boxesOf.map((b) => b[across])), end: Math.max(...boxesOf.map((b) => b[across] + b[acrossSize])) };
  };

  /**
   * What `Precedence` orders each card, block or box as: a card in a block
   * of several as the whole block, as they move as one, which keeps on the
   * safe side whatever they lead to; any other card as itself.
   */
  const named = (ref: Keep["before"]) => {
    if ("area" in ref) return `a${ref.area}`;
    const unit = "unit" in ref ? ref.unit : unitOf[ref.card]!;
    return unitCards.get(unit)!.length > 1 ? `u${unit}` : `c${unit}`;
  };
  const start = (ref: Keep["before"]) => `${named(ref)}<`;
  const end = (ref: Keep["before"]) => `${named(ref)}>`;
  const precedence = new Precedence();
  cards.forEach((_, card) => precedence.add(start({ card }), end({ card })));
  const thingsIn = (content: AreaContent): Thing[] => [...[...new Set(content.cards.map((c) => unitOf[c]!))].map((unit) => ({ unit })), ...content.areas.map((area) => ({ area }))];
  boxes.inside.forEach((content, area) => {
    for (const thing of thingsIn(content)) {
      precedence.add(start({ area }), start(thing));
      precedence.add(end(thing), end({ area }));
    }
  });

  const plain = plainGap(lines);
  const [gapAlong, gapAcross] = down ? [plain.y, plain.x] : [plain.x, plain.y];
  const gaps = labelGaps(lines, cards.length, plain);
  /** The gap to keep between two things beside each other: `wanted`, or less where they're already in order nearer than that. */
  const keepGap = (wanted: number, now: number) => (now >= 0 ? Math.min(wanted, now) : wanted);
  const keeps: Keep[] = [];
  const keep = (k: Keep) => {
    // Two cards in one block that moves as one stay in the order they're in: moving can't change it.
    if (named(k.before) === named(k.after)) return;
    keeps.push(k);
    precedence.add(k.beforeSide === "start" ? start(k.before) : end(k.before), k.afterSide === "start" ? start(k.after) : end(k.after));
  };
  for (const { first, then } of kept) {
    const gap = (gaps[first]!.get(then) ?? plain)[along];
    keep({ before: { card: first }, beforeSide: "end", after: { card: then }, afterSide: "start", gap, move: { unit: unitOf[then]! } });
  }
  // The things at each level in each other's way along the flow, with whether the first of the two comes first now.
  const inTheWay: { a: Thing; b: Thing; aFirst: boolean }[] = [];
  for (const content of [boxes.top, ...boxes.inside]) {
    const things = thingsIn(content);
    things.forEach((a, i) => {
      for (const b of things.slice(i + 1)) {
        const [acrossA, acrossB] = [acrossOf(a), acrossOf(b)];
        if (acrossA.start + LEEWAY >= acrossB.end + gapAcross || acrossB.start + LEEWAY >= acrossA.end + gapAcross) continue;
        inTheWay.push({ a, b, aFirst: span(a).start <= span(b).start });
      }
    });
    // A card placed at the edge the flow starts or ends at stays at least as far that way as everything beside it in its frame.
    for (const c of content.cards) {
      const place = cards[c]!.place;
      if (place === undefined || unitOf[c] !== c || !onFlowEnds(EDGES[place], order.direction)) continue;
      const own: Thing = { unit: c };
      for (const other of things) {
        if ("unit" in other && other.unit === c) continue;
        keep(EDGES[place].far ? { before: other, beforeSide: "end", after: own, afterSide: "end", gap: 0, move: own } : { before: own, beforeSide: "start", after: other, afterSide: "start", gap: 0, move: other });
      }
    }
  }
  /** Whether `a` can still go before `b` along the flow: `b` needn't start before `a` ends. */
  const canGo = (a: Thing, b: Thing) => !precedence.leads(start(b), end(a));
  const ordered = (before: Thing, after: Thing) =>
    keep({ before, beforeSide: "end", after, afterSide: "start", gap: keepGap(gapAlong, span(after).start - span(before).end), move: after });
  // The things that can only go one way round first, so no order chosen for the others closes a loop with them; then the others as they are now.
  const either = inTheWay.filter(({ a, b }) => {
    const [ab, ba] = [canGo(a, b), canGo(b, a)];
    if (ab !== ba) ordered(ab ? a : b, ab ? b : a);
    return ab === ba;
  });
  for (const { a, b, aFirst } of either) {
    const [ab, ba] = [canGo(a, b), canGo(b, a)];
    if (!ab && !ba) return false;
    if (ab && (aFirst || !ba)) ordered(a, b);
    else ordered(b, a);
  }

  const was = spots.map(({ x, y }) => ({ x, y }));
  // Enough rounds for the longest chain of orders to settle, as each round moves everything on along it at least one step.
  const rounds = 2 * (2 * (cards.length + unitCards.size + boxes.areas.length) + 4);
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (const { before, beforeSide, after, afterSide, gap, move } of keeps) {
      const by = span(before)[beforeSide] + gap - span(after)[afterSide];
      if (by <= LEEWAY) continue;
      for (const c of cardsOf(move)) spots[c]![along] += by;
      moved = true;
    }
    if (!moved) return true;
    areaBoxes = boxes.round(placed());
  }
  was.forEach(({ x, y }, c) => Object.assign(spots[c]!, { x, y }));
  return false;
}
