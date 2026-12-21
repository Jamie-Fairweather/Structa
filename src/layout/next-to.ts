/**
 * Placement hints next to another card. A card placed `below` another has
 * its drawn top edge at or below the other's drawn bottom edge; the two
 * overlap side to side by at least SHARED of the narrower one's width; and
 * nothing lies in the band between them, where they overlap: no other
 * card, but the notes about the two, which go with them, and no area box.
 * `above`, `left` and `right` are the same, turned round. Cards are
 * measured by their outlines, as they're drawn, as edge hints measure them.
 *
 * Packing keeps the hints by packing each card next to others as one block
 * with them, as it packs a card with its notes (see `notes.ts`): the cards
 * are first moved next to each other here (see `besideEachOther`), a gap
 * apart, the usual one or as wide as the labels on a line between them need,
 * and then never move apart. Making room moves each block as one too (see
 * `packing/room.ts`), and the compact layout keeps no picture that breaks a
 * hint (see `compact.ts`).
 *
 * Validation keeps the hints from asking the impossible: each side of a
 * card holds one card, the hints don't go round in a loop, and none goes
 * further toward an edge than the card at the end of its hints, when that
 * card is placed at that edge. So each block is a tree, grown out from the
 * card at the end of its hints, its root. Cards next to the root and next
 * to those could still crowd into the same spot, so each is placed where
 * it fits, pushed further out if it must be; when none fits, the hint is
 * refused.
 */
import type { Box, Size } from "../geometry";
import { sideWords, type Side } from "../input";
import type { StructaError } from "../errors";
import { FlowRoom, type Kept } from "./flow-room";
import { across } from "./geometry";
import { edgesOf, hintsNotKept, noteOwners, reach, LEEWAY, NOT_KEPT_HINT, type Edge } from "./hints";
import { STEP } from "./line-drawing/grid";
import type { LayoutArea, LayoutCard, LayoutLine, NextTo, PlacedCard, Scene } from "./model";
import { labelGaps, plainGap, type Gap } from "./packing/gaps";
import { LABEL_MARGIN } from "./spacing";

/** Each side, as the edge it faces toward: the axis it's across, and whether it's at that axis's far end. */
export const SIDE_EDGES: Readonly<Record<Side, Edge>> = {
  above: { axis: "y", far: false },
  below: { axis: "y", far: true },
  left: { axis: "x", far: false },
  right: { axis: "x", far: true },
};

/** How much of the narrower card's span across the side two cards next to each other share, at least. */
const SHARED = 0.5;

/**
 * How much more than SHARED cards are placed sharing, where they can: lines
 * meeting a diamond or a pill move it less than a grid step to put its
 * middle on the routing grid (see `middlesOnGrid`), and a card placed at an
 * edge may be moved out to it by less than two (see `keptAtEdges`).
 */
const SPARE = 2 * STEP;

/**
 * How many grid steps further out from the card it's next to one place
 * tries a card, to find room beside the others; and how many times a block
 * is placed again with a card in the way pushed a step further out (see
 * `pushedOut`). So a card may end up as much as twice this many steps out.
 */
const MOST_PUSHES = 60;

/** A card that moves with another, and where it sits from that card. */
type Moving = { readonly c: number; readonly dx: number; readonly dy: number };

/** What's needed of a card, or of a block packed in place of cards, to place it next to another. */
export type Sized = { readonly width: number; readonly height: number; readonly outline?: Box };

/** The span of a box along `axis`: where it starts and ends. */
function span(box: Box, axis: "x" | "y"): { start: number; end: number } {
  return axis === "x" ? { start: box.x, end: box.x + box.width } : { start: box.y, end: box.y + box.height };
}

/** What's drawn of a card at (`x`, `y`): its outline, or its whole box. */
function drawn(card: Sized, x: number, y: number): Box {
  const { outline } = card;
  return outline ? { x: x + outline.x, y: y + outline.y, width: outline.width, height: outline.height } : { x, y, width: card.width, height: card.height };
}

/** Whether two boxes overlap by more than rounding, both ways. */
function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.width - LEEWAY && b.x < a.x + a.width - LEEWAY && a.y < b.y + b.height - LEEWAY && b.y < a.y + a.height - LEEWAY;
}

/** Whether two boxes are at least `gap` apart, side by side or one above the other. */
function apart(a: Box, b: Box, gap: Gap): boolean {
  return a.x + a.width + gap.x <= b.x + LEEWAY || b.x + b.width + gap.x <= a.x + LEEWAY || a.y + a.height + gap.y <= b.y + LEEWAY || b.y + b.height + gap.y <= a.y + LEEWAY;
}

/**
 * The band between card `a`'s drawn box, placed on `side` of card `b`'s,
 * where they overlap across that side: none when they don't, or `a` isn't
 * on that side of `b`.
 */
export function band(a: Box, b: Box, side: Side): Box | undefined {
  const { axis, far } = SIDE_EDGES[side];
  const other = across(axis);
  const [sa, sb] = [span(a, other), span(b, other)];
  const [from, to] = [Math.max(sa.start, sb.start), Math.min(sa.end, sb.end)];
  const [near, beyond] = far ? [span(b, axis).end, span(a, axis).start] : [span(a, axis).end, span(b, axis).start];
  if (to - from <= LEEWAY || beyond - near < -LEEWAY) return undefined;
  const length = Math.max(0, beyond - near);
  return axis === "y" ? { x: from, y: near, width: to - from, height: length } : { x: near, y: from, width: length, height: to - from };
}

/**
 * Whether card `a`'s drawn box, placed on `side` of card `b`'s, keeps the
 * hint, but for what lies between them: it's on that side, and the two
 * overlap across it by at least SHARED of the narrower one, less `spare`.
 */
function besideBy(a: Box, b: Box, side: Side, spare = 0): boolean {
  const { axis, far } = SIDE_EDGES[side];
  const other = across(axis);
  const onSide = far ? span(a, axis).start >= span(b, axis).end - LEEWAY : span(a, axis).end <= span(b, axis).start + LEEWAY;
  const [sa, sb] = [span(a, other), span(b, other)];
  const shared = Math.min(sa.end, sb.end) - Math.max(sa.start, sb.start);
  return onSide && shared >= needed(sa.end - sa.start, sb.end - sb.start) + spare - LEEWAY;
}

/** How much two spans `a` and `b` long must share for their cards to be next to each other. */
function needed(a: number, b: number): number {
  return SHARED * Math.min(a, b);
}

/**
 * The card at the end of each card's hints, its block's root, by its place
 * in the list: itself for a card next to no other. Validation keeps the
 * hints from going round in a loop; should they, the loop ends where it
 * comes back round.
 */
export function rootsOf(hints: readonly (NextTo | undefined)[]): number[] {
  return hints.map((_, c) => {
    const seen = new Set<number>();
    let at = c;
    for (let hint = hints[at]; hint !== undefined && !seen.has(at); hint = hints[at]) {
      seen.add(at);
      at = hint.of;
    }
    return at;
  });
}

/** What `besideEachOther` places cards by. */
export interface Neighbours {
  /** Each card's hint, by its place in the list: none for a card next to no other. */
  readonly hints: readonly (NextTo | undefined)[];
  /** The card each note is about, by the note's place in the list: none for a card that isn't a note, or a note about nothing. */
  readonly about: readonly (number | undefined)[];
  /** The gap each two cards keep, as packing keeps them (see `packing/gaps.ts`). */
  readonly gapOf: (a: number, b: number) => Gap;
  /** Each card's edge hint, by its place in the list: only a block's root can have one. */
  readonly edges: readonly (Edge | undefined)[];
  /** Each card's input path, for a card that can't be placed: none for a block packed in place of cards. */
  readonly paths: readonly (string | undefined)[];
  /**
   * The axis along the flow, and the lines kept in order along it and the
   * reading order's steps, each with the gap its cards keep, as packing
   * keeps them (see `flow-room.ts`).
   */
  readonly flow?: { readonly axis: "x" | "y"; readonly kept: readonly Kept[] };
}

/**
 * `cards` with each card placed next to another moved there, with the
 * notes about it, which keep where they sit beside it: its root's cards
 * stay where they are, and the others are placed in turn, each after the
 * card it's next to, nearest the root first and then in the order listed.
 * Each goes its gap from that card on its side, lined up with the card's
 * middle across that side; else, where that would bring it near a card of
 * the block placed already, the nearest place across that side that
 * shares enough of it and doesn't; else a grid step further out, and so
 * on, up to MOST_PUSHES. A place is taken only when nothing of the block
 * lies between the two cards, it lies between no two cards placed already,
 * and, with the root placed at an edge, it goes no further toward that
 * edge. Each place also leaves the room along the flow the lines kept in
 * order need, between the card and the block's cards placed already, and
 * with the root placed at the edge the flow starts or ends at, before the
 * root's reach there (see `flow-room.ts`): so a card may be pushed further
 * out from the card it's next to. Where no place leaves that room, the
 * block is placed again with a card in the way pushed a grid step further
 * out (see `pushedOut`), as often as MOST_PUSHES; and failing that, each
 * card that can't leave the room is placed as though the lines needed
 * none. With the root placed at an edge, the notes about a card that reach
 * too far toward it are moved to the card's other side, or drawn in along
 * it (see `drawnIn`). When a card fits nowhere, its hint is refused,
 * naming it, and what takes its room (see `unplaced`).
 */
export function besideEachOther<C extends Sized>(cards: readonly PlacedCard<C>[], { hints, about, gapOf, edges, paths, flow }: Neighbours): PlacedCard<C>[] {
  const at = cards.map(({ x, y }) => ({ x, y }));
  const roots = rootsOf(hints);
  const owner = (c: number) => about[c] ?? c;
  // Each card's notes, and itself: the cards that move with it.
  const group = cards.map((_, c) => cards.flatMap((__, n) => (owner(n) === c ? [n] : [])));
  const children = cards.map(() => [] as number[]);
  hints.forEach((hint, c) => {
    if (hint && hint.of !== c) children[hint.of]!.push(c);
  });
  const boxOf = (c: number): Box => ({ x: at[c]!.x, y: at[c]!.y, width: cards[c]!.card.width, height: cards[c]!.card.height });
  const drawnOf = (c: number): Box => drawn(cards[c]!.card, at[c]!.x, at[c]!.y);

  cards.forEach((_, root) => {
    if (roots[root] !== root || children[root]!.length === 0) return;
    const edge = edges[root];
    const rootReach = edge && Math.max(...group[root]!.map((c) => reach(drawnOf(c), edge)));
    const room = flow && { axis: flow.axis, of: new FlowRoom(cards.map(({ card }) => (flow.axis === "x" ? card.width : card.height)), flow.kept, (c) => roots[owner(c)] === root) };
    // First every card where it leaves the room along the flow, a card in the way of one that can't pushed out a step at a time (see `pushedOut`).
    if (room) {
      const start = at.map((p) => ({ ...p }));
      const further = new Map<number, number>();
      for (let tries = 0; tries <= MOST_PUSHES; tries++) {
        const stuck = placeBlock(root, rootReach, edge, further, room);
        if (stuck === undefined) return;
        const out = pushedOut(stuck.card, stuck.placed, root, room);
        cards.forEach((__, c) => {
          if (roots[owner(c)] === root) at[c] = { ...start[c]! };
        });
        if (out === undefined) break;
        further.set(out, (further.get(out) ?? 0) + 1);
      }
    }
    // Else each card where it leaves the room, where it can, and where it fits where it can't.
    const stuck = placeBlock(root, rootReach, edge, new Map(), room, true);
    if (stuck === undefined) return;
    // Its own notes take its room when it fits without them.
    const { card: a, placed, pairs } = stuck;
    const { side, of: b } = hints[a]!;
    const alone = group[a]!.length > 1 && ((room !== undefined && place(a, b, side, placed, pairs, rootReach, edge, 0, room, true)) || place(a, b, side, placed, pairs, rootReach, edge, 0, undefined, true));
    throw unplaced(a, alone);
  });
  return cards.map(({ card }, c) => ({ card, x: at[c]!.x, y: at[c]!.y }));

  /**
   * Places the cards of the block grown out from `root` next to each
   * other, each pushed out `further` grid steps more than it must be, and
   * where it leaves the room along the flow `room` needs; with `anyRoom`,
   * else where it doesn't. Gives the first card that fits nowhere, if any,
   * with the cards placed before it and the pairs of them next to each
   * other, by the card placed later.
   */
  function placeBlock(
    root: number,
    rootReach: number | undefined,
    edge: Edge | undefined,
    further: ReadonlyMap<number, number>,
    room: { readonly axis: "x" | "y"; readonly of: FlowRoom } | undefined,
    anyRoom = false,
  ): { card: number; placed: readonly number[]; pairs: readonly number[] } | undefined {
    // The cards of the block placed so far, and each two next to each other, by the card placed later.
    const placed = [...group[root]!];
    const pairs: number[] = [];
    const queue = [...children[root]!];
    for (let a = queue.shift(); a !== undefined; a = queue.shift()) {
      const { side, of: b } = hints[a]!;
      const pushes = further.get(a) ?? 0;
      const fits = (room !== undefined && place(a, b, side, placed, pairs, rootReach, edge, pushes, room)) || (anyRoom && place(a, b, side, placed, pairs, rootReach, edge, pushes));
      if (!fits) return { card: a, placed, pairs };
      placed.push(...group[a]!);
      pairs.push(a);
      queue.push(...children[a]!);
    }
    return undefined;
  }

  /**
   * The card to push a step further out from the card it's next to, so
   * that card `stuck` may find the room along the flow `room` needs from a
   * card of the block's `placed` before it: one on the way from `stuck` to
   * the block's root, `root`, placed along the flow the way `stuck` must
   * go, which takes `stuck` with it; else one on the way from that placed
   * card to the root, placed along the flow the other way; else, should
   * the cards placed crowd it, the nearest on the way from `stuck` to the
   * root placed along the flow either way. None when there's none.
   */
  function pushedOut(stuck: number, placed: readonly number[], root: number, room: { readonly axis: "x" | "y"; readonly of: FlowRoom }): number | undefined {
    // The first card on the way from card `from` to the root placed along the flow from the card it's next to, `far` or, with none, either way.
    const onTheWay = (from: number, far?: boolean) => {
      for (let c = from; c !== root; c = hints[c]!.of) {
        const { axis, far: out } = SIDE_EDGES[hints[c]!.side];
        if (axis === room.axis && (far === undefined || out === far)) return c;
      }
      return undefined;
    };
    for (const p of placed) {
      const [after, before] = [room.of.between(p, stuck) !== undefined, room.of.between(stuck, p) !== undefined];
      if (after === before) continue;
      const out = onTheWay(hints[stuck]!.of, after) ?? onTheWay(owner(p), !after);
      if (out !== undefined) return out;
    }
    return onTheWay(hints[stuck]!.of);
  }

  /**
   * The refusal of card `a`'s hint, as it fits nowhere next to the card it
   * names: by the notes about it, `notes`, when it fits without them, and
   * else by the other cards placed next to the same cards.
   */
  function unplaced(a: number, notes: boolean): StructaError {
    const path = paths[a];
    const where = `${sideWords(hints[a]!.side)} the card it names`;
    return hintsNotKept([
      path === undefined
        ? { path: "$", message: `the layout couldn't find room to keep a card ${where}`, hint: NOT_KEPT_HINT }
        : notes
          ? { path: `${path}.place`, message: `the layout couldn't find room to keep this card ${where}: the notes about it take the room`, hint: 'remove "place" here, or write fewer or shorter notes about this card' }
          : { path: `${path}.place`, message: `the layout couldn't find room to keep this card ${where}: the other cards placed next to the same cards take its room`, hint: NOT_KEPT_HINT },
    ]);
  }

  /**
   * Moves card `a`, with its notes, to the first place on `side` of card
   * `b` that keeps the hint and fits beside the block's cards `placed` and
   * the cards next to each other in it, `pairs`: whether it found one.
   * With `room`, the place leaves the room along the flow, `axis`, that
   * the lines kept in order need between `a` and the cards placed, and with
   * the root placed at an edge along the flow, before the root's reach.
   * With `alone`, the card is tried without its notes: only to tell what
   * takes its room, should it fit nowhere with them (see `unplaced`).
   */
  function place(
    a: number,
    b: number,
    side: Side,
    placed: readonly number[],
    pairs: readonly number[],
    rootReach: number | undefined,
    edge: Edge | undefined,
    pushes: number,
    room?: { readonly axis: "x" | "y"; readonly of: FlowRoom },
    alone = false,
  ): boolean {
    const { axis, far } = SIDE_EDGES[side];
    const other = across(axis);
    const size = axis === "x" ? "width" : "height";
    const gap = gapOf(a, b)[axis];
    const own = drawn(cards[a]!.card, 0, 0);
    const [ownStart, ownLength] = [span(own, other).start, span(own, other).end - span(own, other).start];
    const target = drawnOf(b);
    const { start, end } = span(target, other);
    const share = Math.min(ownLength, end - start, needed(ownLength, end - start) + SPARE);
    // Where the card's drawn box may start across the side: lined up with the middle first, then nearest it, a grid step at a time.
    const middle = (start + end) / 2 - ownLength / 2;
    const [low, high] = [start - ownLength + share, end - share];
    const steps = Math.floor((high - low) / STEP);
    const starts = [middle, ...Array.from({ length: 2 * steps + 2 }, (_, k) => middle + (k % 2 === 0 ? 1 : -1) * STEP * Math.ceil((k + 1) / 2)), low, high]
      .filter((s) => s >= low - LEEWAY && s <= high + LEEWAY)
      .filter((s, k, all) => all.findIndex((t) => Math.abs(t - s) < LEEWAY) === k);
    const outer = span(boxOf(b), axis);
    const moving: Moving[] = (alone ? [a] : group[a]!).map((c) => ({ c, dx: at[c]!.x - at[a]!.x, dy: at[c]!.y - at[a]!.y }));
    // With the root placed at an edge, the notes about the card may reach too far toward it: then they're tried on the card's other side too, and drawn in to it.
    const ways =
      edge && moving.length > 1
        ? [moving, mirrored(a, moving, edge), ...[drawnIn(a, moving, edge), drawnIn(a, mirrored(a, moving, edge), edge)].filter((way) => way !== undefined)]
        : [moving];
    for (const moving of ways) {
      for (let push = pushes; push <= MOST_PUSHES + pushes; push++) {
        const along = far ? outer.end + gap + push * STEP : outer.start - gap - cards[a]!.card[size] - push * STEP;
        for (const s of starts) {
          const x = axis === "x" ? along : s - ownStart;
          const y = axis === "y" ? along : s - ownStart;
          const boxes = moving.map(({ c, dx, dy }) => ({ c, box: { x: x + dx, y: y + dy, width: cards[c]!.card.width, height: cards[c]!.card.height } }));
          const mine = drawn(cards[a]!.card, x, y);
          const between = band(mine, target, side);
          const fits =
            between !== undefined &&
            boxes.every(({ c, box }) => placed.every((p) => apart(box, boxOf(p), gapOf(c, p)))) &&
            placed.every((p) => group[b]!.includes(p) || !overlap(boxOf(p), between)) &&
            pairs.every((q) => {
              const lying = band(drawnOf(q), drawnOf(hints[q]!.of), hints[q]!.side);
              return !lying || boxes.every(({ box }) => !overlap(box, lying));
            }) &&
            (edge === undefined || boxes.every(({ c, box }) => reach(drawn(cards[c]!.card, box.x, box.y), edge) <= rootReach! + LEEWAY)) &&
            (room === undefined || leavesRoom(a, { x, y, width: cards[a]!.card.width, height: cards[a]!.card.height }, placed, room, rootReach, edge));
          if (!fits) continue;
          for (const { c, box } of boxes) at[c] = { x: box.x, y: box.y };
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Card `a`'s group, `moving`, each card where it sits from `a`, with the
   * notes about `a` moved to its other side along the edge's axis,
   * mirrored there, as notes give way to a loop (see `notes.ts`).
   */
  function mirrored(a: number, moving: readonly Moving[], { axis }: Edge): Moving[] {
    const size = axis === "x" ? "width" : "height";
    const key = axis === "x" ? "dx" : "dy";
    const length = cards[a]!.card[size];
    return moving.map((m) => (m.c === a ? m : { ...m, [key]: length - m[key] - cards[m.c]!.card[size] }));
  }

  /**
   * Card `a`'s group, `moving`, each card where it sits from `a`, with the
   * notes about `a` that lie across `edge`'s axis from it, such as above
   * or below it for an edge at the left or right, moved along that axis
   * until they reach no further toward the edge than `a` does: a note
   * wider than its card would otherwise keep the card from going as near
   * the edge as it may. The notes on one side of `a` move together, as far
   * as the one that must move furthest, so they keep their places beside
   * each other. None when that brings a note nearer another of `a`'s notes
   * than their gap.
   */
  function drawnIn(a: number, moving: readonly Moving[], { axis, far }: Edge): Moving[] | undefined {
    const [size, otherSize] = axis === "x" ? (["width", "height"] as const) : (["height", "width"] as const);
    const [key, otherKey] = axis === "x" ? (["dx", "dy"] as const) : (["dy", "dx"] as const);
    const own = cards[a]!.card;
    // Which side of `a` across the axis each note lies on: none for `a` itself, and for a note beside it along the axis.
    const sides = moving.map(({ c, ...m }) => {
      if (c === a) return undefined;
      if (m[otherKey] + cards[c]!.card[otherSize] <= LEEWAY) return "before";
      return m[otherKey] >= own[otherSize] - LEEWAY ? "after" : undefined;
    });
    const shift = { before: 0, after: 0 };
    moving.forEach((m, i) => {
      const side = sides[i];
      if (side === undefined) return;
      const wanted = (far ? Math.min(m[key], own[size] - cards[m.c]!.card[size]) : Math.max(m[key], 0)) - m[key];
      shift[side] = far ? Math.min(shift[side], wanted) : Math.max(shift[side], wanted);
    });
    const shiftOf = (i: number) => (sides[i] === undefined ? 0 : shift[sides[i]]);
    const moved = moving.map((m, i) => ({ ...m, [key]: m[key] + shiftOf(i) }));
    const boxAt = ({ c, dx, dy }: Moving): Box => ({ x: dx, y: dy, width: cards[c]!.card.width, height: cards[c]!.card.height });
    // Two notes that moved apart from each other must still be their gap apart; the rest keep where they sat from each other.
    const crowded = moved.some((p, i) => moved.some((q, j) => j > i && p.c !== a && q.c !== a && shiftOf(i) !== shiftOf(j) && !apart(boxAt(p), boxAt(q), gapOf(p.c, q.c))));
    return crowded ? undefined : moved;
  }

  /**
   * Whether card `a`, its box at `box`, leaves the room along the flow the
   * lines kept in order need, `room`: between it and each of the cards
   * `placed`, either way, and with the root placed at `edge` along the
   * flow, before the root's reach there, `rootReach`.
   */
  function leavesRoom(a: number, box: Box, placed: readonly number[], room: { readonly axis: "x" | "y"; readonly of: FlowRoom }, rootReach: number | undefined, edge: Edge | undefined): boolean {
    const own = span(box, room.axis);
    const apartFrom = (p: number) => {
      const theirs = span(boxOf(p), room.axis);
      const [after, before] = [room.of.between(p, a), room.of.between(a, p)];
      return (after === undefined || own.start >= theirs.end + after - LEEWAY) && (before === undefined || own.end + before <= theirs.start + LEEWAY);
    };
    if (!placed.every(apartFrom)) return false;
    return edge === undefined || edge.axis !== room.axis || reach(box, edge) + room.of.beyond(a, edge.far) <= rootReach! + LEEWAY;
  }
}

/** What next-to hints are checked on: the cards where they're placed, the lines between them, and the boxes round the areas, if drawn. */
type Placed = Pick<Scene<LayoutCard, LayoutLine, LayoutArea>, "cards" | "areas"> & { readonly lines: readonly LayoutLine[] };

/**
 * How much further apart than their gap two cards next to each other may
 * be in ELK's own picture, with area boxes: the little that lines meeting
 * a diamond or a pill, and cards placed at edges, may move them (see
 * SPARE). ELK may leave such a pair far apart, beside a tall box, and then
 * the pair is packed next to each other instead: ELK's picture is given
 * only should packing find no picture that keeps every hint.
 * Packing places a card next to another their gap apart, pushed out only
 * to find room beside the others, or the room along the flow that the
 * lines kept in order need (see `besideEachOther` and `flow-room.ts`), so
 * the pictures it draws aren't weighed for this.
 */
export const ELK_SLACK = SPARE;

/**
 * Whether every next-to hint holds in a picture: each card placed next to
 * another is on its side, with `slack`, no further from it than their gap
 * (see `packing/gaps.ts`) and `slack` more, overlapping it across that side
 * by at least SHARED of the narrower one, and no other card, but the notes
 * about the two, and no area box but those round both of them, lies in the
 * band between them.
 */
export function nextToHolds(placed: Placed, slack?: number): boolean {
  if (!placed.cards.some(({ card }) => card.nextTo !== undefined)) return true;
  const holds = nextToCheck(placed, slack);
  return placed.cards.every((_, a) => holds(a));
}

/** The cards whose next-to hint a picture breaks, by their place in the list (see `nextToHolds`). */
export function nextToBroken(placed: Placed): number[] {
  const holds = nextToCheck(placed);
  return placed.cards.flatMap((_, a) => (holds(a) ? [] : [a]));
}

/** Whether card `a`'s next-to hint, if any, holds in a picture, as `nextToHolds` checks it. */
function nextToCheck({ cards, lines, areas }: Placed, slack?: number): (a: number) => boolean {
  const owners = cards.map((): number | undefined => undefined);
  for (const { from, to } of lines) if (from !== to && cards[from]!.card.note === true && cards[to]!.card.note !== true) owners[from] = to;
  const plain = plainGap(lines);
  const gaps = labelGaps(lines, cards.length, plain);
  const boxOf = (c: number) => drawn(cards[c]!.card, cards[c]!.x, cards[c]!.y);
  const wholeOf = (c: number): Box => ({ x: cards[c]!.x, y: cards[c]!.y, width: cards[c]!.card.width, height: cards[c]!.card.height });
  const holding = (area: { x: number; y: number; width: number; height: number }, box: Box) =>
    area.x <= box.x + LEEWAY && area.y <= box.y + LEEWAY && area.x + area.width >= box.x + box.width - LEEWAY && area.y + area.height >= box.y + box.height - LEEWAY;
  return (a) => {
    const { card } = cards[a]!;
    if (!card.nextTo) return true;
    const { side, of: b } = card.nextTo;
    const [mine, theirs] = [boxOf(a), boxOf(b)];
    const between = band(mine, theirs, side);
    if (!between || !besideBy(mine, theirs, side)) return false;
    // Packing places a card next to another its gap from the other's whole box (see `besideEachOther`).
    const { axis, far } = SIDE_EDGES[side];
    const [own, other] = [span(wholeOf(a), axis), span(wholeOf(b), axis)];
    if (slack !== undefined && (far ? own.start - other.end : other.start - own.end) > (gaps[a]!.get(b) ?? plain)[axis] + slack + LEEWAY) return false;
    const ours = (c: number) => c === a || c === b || owners[c] === a || owners[c] === b;
    if (cards.some((_, c) => !ours(c) && overlap(boxOf(c), between))) return false;
    return areas.every((area) => (holding(area, mine) && holding(area, theirs)) || !overlap(area, between));
  };
}

/**
 * The most two cards next to each other may stand apart, gap and all, with
 * none of the cards SKILL.md lets widen their gap level with it (see
 * `farApart`), unless the labels on the lines between them need more. It's what
 * the tests hold every picture to, a few times the usual gap between
 * cards: room for the marks and counts at a line's ends and a short label
 * between, but not for a row of other cards.
 */
export const NEAR = 200;

/**
 * The cards placed next to another that stand more than NEAR from it, or
 * than their gap (see `packing/gaps.ts`) when the label or counts on a
 * line between them make that more, and the room the labels of the other
 * lines between them take up (see `stackedLabels`), with none of the cards
 * SKILL.md lets widen the gap level with it (see `wideners`): the picture
 * breaks their hints. By their place in the list.
 */
export function farApart({ cards, lines }: Placed): number[] {
  if (!cards.some(({ card }) => card.nextTo !== undefined)) return [];
  const plain = plainGap(lines);
  const gaps = labelGaps(lines, cards.length, plain);
  const stacked = stackedLabels(lines, cards.length);
  const widens = wideners(
    cards.map(({ card }) => card),
    lines,
  );
  const wholeOf = (c: number): Box => ({ x: cards[c]!.x, y: cards[c]!.y, width: cards[c]!.card.width, height: cards[c]!.card.height });
  const outlineOf = (c: number): Box => {
    const { x, y, card } = cards[c]!;
    return card.outline ? { x: x + card.outline.x, y: y + card.outline.y, width: card.outline.width, height: card.outline.height } : wholeOf(c);
  };
  return cards.flatMap(({ card }, a) => {
    if (!card.nextTo) return [];
    const { side, of: b } = card.nextTo;
    const { axis, far } = SIDE_EDGES[side];
    // Measured between their outlines, as drawn: a status badge on a border sits inside the card's box, past its outline.
    const [own, other] = [span(outlineOf(a), axis), span(outlineOf(b), axis)];
    const [from, to] = far ? [other.end, own.start] : [own.end, other.start];
    const gap = (gaps[a]!.get(b) ?? plain)[axis];
    if (to - from <= Math.max(NEAR, gap) + (stacked[a]!.get(b)?.[axis] ?? 0) + LEEWAY) return [];
    const level = (box: Box) => span(box, axis).start < to - LEEWAY && span(box, axis).end > from + LEEWAY;
    return cards.some((_, c) => c !== a && c !== b && widens(a, b, c) && level(outlineOf(c))) ? [] : [a];
  });
}

/**
 * For each card, the cards it's joined to by more than one line with a
 * label, by index, with how much further apart, `x` and `y`, the labels
 * of all but the longest of those lines that way may stand them: each
 * label's length that way and a little room either side. Lines between
 * the same two cards often run together, as a tree, so their labels
 * stand one after another along the trunk, where the gap holds one
 * label (see `labelGaps`).
 */
function stackedLabels(lines: readonly LayoutLine[], cardCount: number): Map<number, Gap>[] {
  const between = Array.from({ length: cardCount }, () => new Map<number, Size[]>());
  for (const { from, to, label } of lines) {
    if (from === to || !label) continue;
    const [a, b] = from < to ? [from, to] : [to, from];
    between[a]!.set(b, [...(between[a]!.get(b) ?? []), label]);
  }
  const stacked = Array.from({ length: cardCount }, () => new Map<number, Gap>());
  between.forEach((others, a) =>
    others.forEach((labels, b) => {
      if (labels.length < 2) return;
      const beyond = (axis: "x" | "y") => {
        const lengths = labels.map((label) => (axis === "x" ? label.width : label.height) + 2 * LABEL_MARGIN);
        return lengths.reduce((sum, length) => sum + length, 0) - Math.max(...lengths);
      };
      const room = { x: beyond("x"), y: beyond("y") };
      stacked[a]!.set(b, room);
      stacked[b]!.set(a, room);
    }),
  );
  return stacked;
}

/**
 * Whether card `c` may widen the gap between card `a` and the card it's
 * next to, `b`, as SKILL.md says: a note about one of the two, another
 * card in their block of cards next to each other, or a card the lines put
 * after one of the two and before the other. With the block placed at an
 * edge, any card may, as one the lines put between a card of the block and
 * that edge does.
 */
function wideners(cards: readonly LayoutCard[], lines: readonly LayoutLine[]): (a: number, b: number, c: number) => boolean {
  const owners = noteOwners(cards, lines);
  const roots = rootsOf(cards.map(({ nextTo }) => nextTo));
  const edges = edgesOf(cards);
  const next = cards.map((): number[] => []);
  for (const { from, to } of lines) if (from !== to) next[from]!.push(to);
  // The cards the lines lead to from each card, through however many lines, worked out as asked.
  const after: Set<number>[] = [];
  const afterOf = (start: number): Set<number> => {
    if (after[start]) return after[start];
    const seen = new Set<number>();
    const stack = [start];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const n of next[at]!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return (after[start] = seen);
  };
  const between = (first: number, then: number, c: number) => afterOf(first).has(c) && afterOf(c).has(then);
  return (a, b, c) =>
    edges[roots[a]!] !== undefined || owners[c] === a || owners[c] === b || roots[c] === roots[a] || between(a, b, c) || between(b, a, c);
}
