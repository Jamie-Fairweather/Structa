import type { Document, Element } from "@xmldom/xmldom";
import {
  alongRuns,
  areaBoxes,
  badgeBox,
  cardExtent,
  cards,
  connectors,
  depthInShape,
  distanceOutside,
  drawnPoints,
  lines,
  outlineBox,
  overlaps,
  parsePath,
  pills,
  rectBox,
  tagBox,
  type Box,
  type Point,
} from "./svg";

/**
 * The layout's hard rules, which no picture may ever break, each checked on
 * a drawn diagram by what's drawn. Each check lists every place the picture
 * breaks its rule, naming the cards, lines and areas involved, so a failing
 * test says where to look; an empty list means the rule holds.
 */
export interface HardRule {
  /** What the rule promises, as a test's name. */
  readonly name: string;
  readonly breaches: (doc: Document) => string[];
}

/** Everything drawn that joins cards: every line, and every note's dotted connector. */
function joiners(doc: Document): Element[] {
  return [...lines(doc), ...connectors(doc)];
}

/** A line or connector's name in a breach: its data-id, or for a note's connector, which note. */
function nameOf(el: Element): string {
  return el.getAttribute("data-id") ?? `the note ${el.getAttribute("data-from")}'s connector`;
}

function idOf(card: Element): string {
  return card.getAttribute("data-id")!;
}

/** Whether a point is inside a box (or on its edge). */
function within(p: Point, box: Box): boolean {
  return p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height;
}

/** Every pair of distinct items, each pair once. */
function pairs<T>(items: readonly T[]): [T, T][] {
  return items.flatMap((a, i) => items.slice(i + 1).map((b): [T, T] => [a, b]));
}

/** No two cards overlap: neither their outlines nor the badges and tags on their borders. */
export const cardsApart: HardRule = {
  name: "cards never overlap",
  breaches(doc) {
    const extents = cards(doc).map((card) => ({ id: idOf(card), box: cardExtent(card) }));
    return pairs(extents)
      .filter(([a, b]) => overlaps(a.box, b.box))
      .map(([a, b]) => `${a.id} overlaps ${b.id}`);
  },
};

/**
 * No line, and no note's connector, runs inside the outline of a card it
 * doesn't join. Its route is followed squared off, through the corner each
 * rounded bend cuts, a little wider than what's drawn.
 */
export const linesClearOfCards: HardRule = {
  name: "no line runs through a card it doesn't join",
  breaches(doc) {
    const all = cards(doc).map((card) => ({ card, id: idOf(card), box: outlineBox(card) }));
    return joiners(doc).flatMap((el) => {
      const joined = [el.getAttribute("data-from"), el.getAttribute("data-to")];
      const route = alongRuns(routeOf(el));
      return all
        .filter(({ id }) => !joined.includes(id))
        .filter(({ card, box }) => route.some((p) => within(p, box) && depthInShape(p, card) > 0))
        .map(({ id }) => `${nameOf(el)} runs through ${id}`);
    });
  },
};

/** The route of a line or connector: its first path's points, the bends' control points squaring off its rounded corners. */
function routeOf(el: Element): Point[] {
  return parsePath(el.getElementsByTagName("path")[0]!.getAttribute("d")!).flatMap((c) => c.points);
}

/** No line label's pill overlaps a card (its badge and tag included) or another line's pill. */
export const labelsClear: HardRule = {
  name: "no line label overlaps a card or another label",
  breaches(doc) {
    const extents = cards(doc).map((card) => ({ id: idOf(card), box: cardExtent(card) }));
    const all = pills(doc);
    return [
      ...all.flatMap((pill) => extents.filter((card) => overlaps(pill.box, card.box)).map((card) => `${pill.line}'s label overlaps ${card.id}`)),
      ...pairs(all)
        .filter(([a, b]) => overlaps(a.box, b.box))
        .map(([a, b]) => `${a.line}'s label overlaps ${b.line}'s label`),
    ];
  },
};

/** No line, and no note's connector, runs under an area's name, with the area boxes drawn. Without them there are no names, and nothing to break. */
export const areaNamesClear: HardRule = {
  name: "no line runs through an area's name",
  breaches(doc) {
    const names = areaBoxes(doc).map(({ id, backing }) => ({ id, box: rectBox(backing) }));
    if (names.length === 0) return [];
    return joiners(doc).flatMap((el) => {
      const drawn = drawnPoints(el);
      return names.filter(({ box }) => drawn.some((p) => distanceOutside(p, box) === 0)).map(({ id }) => `${nameOf(el)} runs through ${id}'s name`);
    });
  },
};

/**
 * No line, and no note's connector, lands on a card's tag or badge: what's
 * drawn at each of its ends (its end mark or crow's foot) stays clear of
 * every card's tag and badge, and so does the rest of it.
 */
export const tagsAndBadgesClear: HardRule = {
  name: "no line end lands on a card's tag or badge",
  breaches(doc) {
    const chips = cards(doc).flatMap((card) =>
      [
        ["badge", badgeBox(card)],
        ["tag", tagBox(card)],
      ].flatMap(([what, box]) => (box ? [{ name: `${idOf(card)}'s ${what as string}`, box: box as Box }] : [])),
    );
    if (chips.length === 0) return [];
    return joiners(doc).flatMap((el) => {
      const drawn = drawnPoints(el);
      return chips.filter(({ box }) => drawn.some((p) => distanceOutside(p, box) === 0)).map(({ name }) => `${nameOf(el)} lands on ${name}`);
    });
  },
};

/** Every hard rule, in the order the spec lists them. */
export const HARD_RULES: readonly HardRule[] = [cardsApart, linesClearOfCards, labelsClear, areaNamesClear, tagsAndBadgesClear];
