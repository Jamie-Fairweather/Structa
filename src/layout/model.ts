/**
 * What layout works on, shared by every stage: the cards, lines and areas it
 * is given, and the scene it gives back, with every area, card and label
 * placed and every line routed.
 */
import type { Box, Point, Size } from "../geometry";
import type { Place, Side, Status } from "../input";
import type { Outline } from "../shapes";

/**
 * What layout needs from a card: its fixed size, where on that box lines may
 * meet it, and its input path for error messages.
 */
export interface LayoutCard {
  readonly width: number;
  readonly height: number;
  /**
   * Where on its box lines may meet the card, measured from the box's
   * top-left corner: across its top from `left` to `right`, and down its
   * left and right sides from `top` to `bottom`. ELK spreads the lines it
   * ends on each side over that stretch, and those on the bottom over the
   * top's: it can't give them apart, so the top's stretch is only given
   * when lines meet it there, `onTop`. A line between fixed ports goes
   * where its ports are.
   */
  readonly landing: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
    readonly onTop: boolean;
  };
  readonly path: string;
  /**
   * What's drawn of the card inside its box, which lines are run on to meet:
   * line drawing ends lines where it comes out furthest, as at a diamond's
   * corners. None: the card fills its box.
   */
  readonly outline?: Outline;
  /**
   * A note: an aside, not a step in the flow. ELK places a note joined to one
   * card by a line beside that card, and the line straight between them.
   */
  readonly note?: boolean;
  /**
   * The id of the area it's laid out in, when areas are given. A note joined
   * to a card must be in that card's area: ELK fails on one joined across areas.
   */
  readonly area?: string;
  /**
   * The edge it's placed at: of the whole picture, or with area boxes, of
   * its own area's box. Nothing else there lies further that way, but the
   * notes about it, which go with it (see `hints.ts`).
   */
  readonly place?: Place;
  /**
   * The card it's placed next to, by that card's place in the list, and
   * on which side of it: it overlaps that card across that side, with
   * nothing between them (see `next-to.ts`).
   */
  readonly nextTo?: NextTo;
  /** The status badge and the area's tag on its top border, if it has them, from the box's top-left corner: no line may touch them (see `rules.ts`). */
  readonly badge?: Box;
  readonly tag?: Box;
}

/** Where a card is placed next to another: on `side` of card `of`, by its place in the list. */
export interface NextTo {
  readonly side: Side;
  readonly of: number;
}

/**
 * An area to lay out as a box round its cards and the areas inside it, at
 * least `minWidth` wide, with `padding` inside its edges.
 */
export interface LayoutArea {
  readonly id: string;
  /** The id of the area it's inside. */
  readonly parent?: string;
  readonly minWidth: number;
  /** The room inside its edges: at the top, room for its name. */
  readonly padding: { readonly top: number; readonly side: number; readonly bottom: number };
  /** The box round its name, from the box's top-left corner. */
  readonly nameBox: Box;
  /**
   * How far lines keep from `nameBox`, so that neither they nor the marks at
   * their ends touch it. When a line would come closer, everything in the
   * box is moved that far right of the name, beside it.
   */
  readonly nameClearance: number;
  readonly path: string;
}

/**
 * A label at one end of a line: its size, and how far along the line from
 * the card it must start, such as to be past a mark there. ELK gets a box
 * that much longer along the line, and the label goes at its far end.
 */
export interface EndLabelSize extends Size {
  readonly clear: number;
  /** How far in from its box's sides, `x`, and its top and bottom, `y`, its text is drawn: none when not known. */
  readonly inset?: { readonly x: number; readonly y: number };
}

/**
 * A line from one card to another, `from` and `to` being their indexes in
 * the card list, with its labels' fixed sizes. Each of its ends is known by
 * the card it's at, its `from` end or its `to` end, everywhere but in what
 * ELK is given: ELK's own sources and targets, and its head and tail labels.
 */
export interface LayoutLine {
  readonly from: number;
  readonly to: number;
  /** A label ELK centres on the line. */
  readonly label?: Size;
  /** Labels ELK puts beside the line, just off the card, where it leaves `from` and where it reaches `to`. */
  readonly fromLabel?: EndLabelSize;
  readonly toLabel?: EndLabelSize;
  /**
   * Its `to` card is laid out before its `from` card along the flow, as a
   * parent class is before its child. ELK gets the line the other way round,
   * with a high direction priority, and the rest of its part of the graph
   * with no loops for ELK's cycle breaking to turn it back in; the route
   * still comes back from `from` to `to`.
   */
  readonly toFirst?: boolean;
  /**
   * Its direction says nothing about where its cards go, as an association's
   * doesn't: layout chooses which way ELK gets it, so that each card sits
   * about as many layers from the first card as there are lines between
   * them, and a run of such lines folds back and forth rather than
   * stepping on one layer each. The route still goes from `from` to `to`.
   */
  readonly free?: boolean;
  /**
   * The key each of its ends shares by, for ends that may be shared. Two or
   * more lines whose ends meet one card with the same key meet it at one
   * point and run into it as one tree, as UML draws lines into one parent
   * under one triangle; ELK and line drawing both route them so. A count at
   * a shared end is shown once, by the first of those lines. The key holds
   * the line's status, so lines of different statuses never share one.
   */
  readonly shareKeys?: { readonly from?: string; readonly to?: string };
  /**
   * The size of the mark at each end that has one, such as a triangle, a
   * diamond or a crow's foot: `length` along the line from the card and
   * `width` across it.
   * Line drawing keeps labels clear of them, and runs each end straight out
   * of its card at least that far.
   */
  readonly endMarks?: { readonly from?: MarkSize; readonly to?: MarkSize };
  /**
   * For a line whose ends attach at fixed points: where on each card's side
   * its ends may go. Layout puts each on its card's left or right side, as the
   * side rule picks: the compact layout's, which packs and routes round
   * them (see `tables.ts`), or ELK's, in a picture the compact layout can't
   * beat. Without it, the line may attach anywhere.
   */
  readonly ports?: { readonly from: PortSpan; readonly to: PortSpan };
  /**
   * The change the line shows, which picks its colour. Lines of different
   * statuses never share a stretch, so their colours never blend into one
   * line. One with none is drawn as unchanged.
   */
  readonly status?: Status;
  readonly path: string;
}

/** How big a mark at a line's end is: `length` along the line, `width` across it. */
export interface MarkSize {
  readonly length: number;
  readonly width: number;
}

/**
 * Where on its card's left or right side a line's end attaches: somewhere
 * from `top` to `bottom`, measured down from the top of the card's box. A lone
 * end sits halfway. Ends that share a span and a side each get a port of
 * their own, spread evenly either side of its middle, `gap` apart, or closer
 * when that many wouldn't fit: all on one point when the span has no height.
 * They're ordered by where their lines go, so they don't cross as they leave,
 * and a line to the same card has its two ends side by side.
 */
export interface PortSpan {
  readonly top: number;
  readonly bottom: number;
  readonly gap: number;
}

/** A card, with the top-left corner of its box. */
export interface PlacedCard<C> extends Point {
  readonly card: C;
}

export interface RoutedLine<L> {
  readonly line: L;
  /** Start point, bend points and end point, at right angles. */
  readonly points: readonly Point[];
  /** The top-left corner of the line's label, and of the labels at its ends, when it has them. */
  readonly label?: Point;
  readonly fromLabel?: Point;
  readonly toLabel?: Point;
}

/**
 * The labels a line can have, named as the fields of the input line they
 * show, each with the letter its generated id starts with: s and t for the
 * ends, as ELK calls them source and target.
 */
export const LABELS = [
  ["label", "l"],
  ["fromLabel", "s"],
  ["toLabel", "t"],
] as const;

export type LabelName = (typeof LABELS)[number][0];

/** An area, with the box ELK sized round its cards and the areas inside it. */
export interface PlacedArea<A> extends Box {
  readonly area: A;
}

/** Positioned areas and cards and routed lines, with the content's top-left corner at (0, 0). */
export interface Scene<C, L, A> {
  readonly width: number;
  readonly height: number;
  /** In the order given: each parent before the areas inside it. */
  readonly areas: readonly PlacedArea<A>[];
  readonly cards: readonly PlacedCard<C>[];
  readonly lines: readonly RoutedLine<L>[];
}

/**
 * Room to make across the picture: everything that starts at or past `at`
 * along `axis` moves on by `size`, opening a band that wide there. Line
 * drawing asks for one where a loop or a line's label has nowhere to go,
 * and packing makes it.
 */
export interface Room {
  readonly axis: "x" | "y";
  readonly at: number;
  readonly size: number;
}

/**
 * What the picture draws round the layout: the padding all round and the
 * title above it. The picture is `width` and `height` bigger than the
 * layout, and the layout's part of it at least `least` wide, as wide as the
 * title. Shape is judged on the whole picture, as a reader sees it.
 */
export interface Frame {
  readonly width: number;
  readonly height: number;
  readonly least: number;
}

/** No frame: the picture is just the layout. */
export const NO_FRAME: Frame = { width: 0, height: 0, least: 0 };

/** What layout is given: the cards, the lines between them and the areas round them. */
export interface Graph<C, L, A> {
  readonly cards: readonly C[];
  readonly lines: readonly L[];
  /** Each parent before the areas inside it. None: the areas, if any, don't affect the layout. */
  readonly areas: readonly A[];
}
