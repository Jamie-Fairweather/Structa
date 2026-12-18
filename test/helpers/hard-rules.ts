import type { Document, Element } from "@xmldom/xmldom";
import { render } from "../../src/index";
import {
  alongRuns,
  areaBoxes,
  badgeBox,
  byClassIn,
  cardExtent,
  cards,
  connectors,
  depthInShape,
  distanceOutside,
  drawnPoints,
  drawnTextBoxes,
  endLabels,
  lines,
  outlineBox,
  overlaps,
  parsePath,
  parseSvg,
  pills,
  rectBox,
  svgDoc,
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

/**
 * No line label overlaps a card (its badge and tag included) or another
 * label. A line's labels are the pill in its middle and the counts beside
 * its ends. Counts are measured in the fonts the SVG embeds, so a picture
 * with any must be drawn with its fonts: see {@link hardRulesDoc}.
 */
export const labelsClear: HardRule = {
  name: "no line label overlaps a card or another label",
  breaches(doc) {
    const extents = cards(doc).map((card) => ({ id: idOf(card), box: cardExtent(card) }));
    const labels = [
      ...pills(doc).map((pill) => ({ name: `${pill.line}'s label`, box: pill.box })),
      ...countsOf(doc).map((count) => ({ name: `${count.line}'s ${count.end} count`, box: count.box })),
    ];
    return [
      ...labels.flatMap((label) => extents.filter((card) => overlaps(label.box, card.box)).map((card) => `${label.name} overlaps ${card.id}`)),
      ...pairs(labels)
        .filter(([a, b]) => overlaps(a.box, b.box))
        .map(([a, b]) => `${a.name} overlaps ${b.name}`),
    ];
  },
};

/** Every count drawn beside a line's end: which line, which end, and the box its text is drawn in. */
function countsOf(doc: Document): { line: string; end: string; box: Box }[] {
  if (!hasCounts(doc)) return [];
  const boxes = drawnTextBoxes(doc);
  return lines(doc).flatMap((line) => [...endLabels(doc, line, boxes)].map(([end, { box }]) => ({ line: nameOf(line), end, box })));
}

function hasCounts(doc: Document): boolean {
  return lines(doc).some((line) => byClassIn(line, "end-label").length > 0);
}

/**
 * Draws a diagram for the hard rules to check: without fonts, as structural
 * tests do, unless it has counts at its lines' ends, which are measured in
 * the fonts the SVG embeds. Fonts change only what's embedded, not the layout.
 */
export async function hardRulesDoc(input: object): Promise<Document> {
  const doc = await svgDoc(input);
  return hasCounts(doc) ? parseSvg((await render(input)).svg) : doc;
}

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
