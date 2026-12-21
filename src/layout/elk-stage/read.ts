/**
 * Reading ELK's result back: where it put each area, card and label and how
 * it routed each line, failing loudly when anything is missing or mangled.
 */
import type { ElkExtendedEdge, ElkNode, ElkPoint } from "elkjs/lib/elk-api";
import { StructaError, type Problem } from "../../errors";
import type { Box, Point } from "../../geometry";
import type { Direction } from "../../input";
import { inside, normalise, overlaps, segmentBox } from "../geometry";
import {
  LABELS,
  type EndLabelSize,
  type Graph,
  type LabelName,
  type LayoutArea,
  type LayoutCard,
  type LayoutLine,
  type PlacedArea,
  type PlacedCard,
  type RoutedLine,
  type Scene,
} from "../model";
import { clearOf, elkSize, givenToElk, type Ends } from "./graph";

const BUG_HINT = "this is a bug in Structa: please report it with the input JSON";

export function layoutFailed(problems: readonly Omit<Problem, "hint">[]): StructaError {
  return new StructaError(
    "LAYOUT_FAILED",
    problems.map((p) => ({ ...p, hint: BUG_HINT })),
  );
}

/**
 * Maps ELK's result back to our areas, cards and lines, failing loudly if
 * anything was dropped or mangled. A line ELK was given reversed has its
 * route turned back round, so it runs from its own `from` card.
 */
export function readScene<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  result: ElkNode,
  graph: Graph<C, L, A>,
  ends: readonly Ends[],
  direction: Direction,
): Scene<C, L, A> {
  const problems: Omit<Problem, "hint">[] = [];
  const returned = new Map<string, ElkNode | ElkExtendedEdge>();
  // Every element at every depth: positions are all relative to the root.
  const collect = (node: ElkNode) => {
    for (const element of [...(node.children ?? []), ...(node.edges ?? [])]) {
      if (returned.has(element.id)) problems.push({ path: "$", message: `the layout engine repeated "${element.id}"` });
      returned.set(element.id, element);
    }
    for (const child of node.children ?? []) collect(child);
  };
  collect(result);
  const take = (id: string) => {
    const element = returned.get(id);
    returned.delete(id);
    return element;
  };

  const areas: PlacedArea<A>[] = [];
  graph.areas.forEach((area, i) => {
    const node = take(`a${i}`) as ElkNode | undefined;
    if (!node) return problems.push({ path: area.path, message: "the layout engine dropped this area" });
    const { x, y, width, height } = node;
    if (![x, y, width, height].every(isFiniteNumber)) {
      return problems.push({ path: area.path, message: "the layout engine gave this area no position or size" });
    }
    if (width! < area.minWidth) return problems.push({ path: area.path, message: "the layout engine made this area too narrow for its name" });
    areas.push({ area, x: x!, y: y!, width: width!, height: height! });
  });

  const cards: PlacedCard<C>[] = [];
  /** Where each card that was placed is, by its index. */
  const placed = new Map<number, Point>();
  graph.cards.forEach((card, i) => {
    const node = take(`n${i}`) as ElkNode | undefined;
    if (!node) return problems.push({ path: card.path, message: "the layout engine dropped this card" });
    if (node.width !== card.width || node.height !== card.height) {
      return problems.push({ path: card.path, message: "the layout engine changed this card's size" });
    }
    if (!isFiniteNumber(node.x) || !isFiniteNumber(node.y)) {
      return problems.push({ path: card.path, message: "the layout engine gave this card no position" });
    }
    cards.push({ card, x: node.x, y: node.y });
    placed.set(i, { x: node.x, y: node.y });
  });
  /** Whether a route ends where it must: on a fixed port of each of its cards, or anywhere without one. */
  const onPorts = (line: L, route: readonly Point[], fixed: Ends["fixed"]): boolean => {
    if (!fixed) return true;
    const near = (p: Point, card: number, at: Point) => {
      const c = placed.get(card);
      return c === undefined || Math.hypot(p.x - (c.x + at.x), p.y - (c.y + at.y)) < 0.01;
    };
    return near(route[0]!, line.from, fixed.from) && near(route.at(-1)!, line.to, fixed.to);
  };

  const lines: RoutedLine<L>[] = [];
  graph.lines.forEach((line, i) => {
    const edge = take(`e${i}`) as ElkExtendedEdge | undefined;
    if (!edge) return problems.push({ path: line.path, message: "the layout engine dropped this line" });
    const sections = edge.sections ?? [];
    const section = sections[0];
    const points: ElkPoint[] = section ? [section.startPoint, ...(section.bendPoints ?? []), section.endPoint] : [];
    if (sections.length !== 1 || !points.every((p) => isFiniteNumber(p?.x) && isFiniteNumber(p?.y))) {
      return problems.push({ path: line.path, message: "the layout engine gave this line no usable route" });
    }
    const route = points.map(({ x, y }) => ({ x, y }));
    if (ends[i]!.reversed) route.reverse();
    if (!onPorts(line, route, ends[i]!.fixed)) return problems.push({ path: line.path, message: "the layout engine moved this line's ends off its ports" });
    const labels = readLabels(edge, i, line, ends[i]!, route, direction);
    if (Array.isArray(labels)) return problems.push(...labels);
    // A loop's end labels go beside its own ends: ELK doesn't place them.
    const loop =
      line.from === line.to
        ? {
            ...(line.fromLabel ? { fromLabel: besideLoopEnd(route, line.fromLabel) } : {}),
            ...(line.toLabel ? { toLabel: besideLoopEnd([...route].reverse(), line.toLabel) } : {}),
          }
        : {};
    lines.push({ line, points: route, ...labels, ...loop });
  });

  for (const id of returned.keys()) {
    problems.push({ path: "$", message: `the layout engine returned an unexpected element "${id}"` });
  }
  if (problems.length > 0) throw layoutFailed(problems);
  return normalise(areas, cards, labelLoops(areas, cards, lines));
}

/** How far a loop's label sits from the loop. */
const LOOP_LABEL_GAP = 4;

/**
 * ELK can leave the label of a line from a table to itself away from its
 * loop, nearer another line. Each such label goes just outside its loop
 * instead, level with the loop's middle, wherever that's clear of every
 * card, every other label and every other line, and inside just the area
 * boxes its table is in, clear of their names; otherwise it stays where ELK
 * put it.
 */
function labelLoops<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  areas: readonly PlacedArea<A>[],
  cards: readonly PlacedCard<C>[],
  lines: RoutedLine<L>[],
): RoutedLine<L>[] {
  const placed = [...lines];
  placed.forEach(({ line, points, label }, i) => {
    if (!label || !line.label || !line.ports || line.from !== line.to) return;
    const beside = {
      x: Math.max(...points.map((p) => p.x)) + LOOP_LABEL_GAP,
      y: (points[0]!.y + points.at(-1)!.y) / 2 - line.label.height / 2,
    };
    const box = { ...beside, ...line.label };
    const table = cards[line.from]!;
    const tableBox = { x: table.x, y: table.y, width: table.card.width, height: table.card.height };
    const clear =
      cards.every((c) => !overlaps(box, { x: c.x, y: c.y, width: c.card.width, height: c.card.height })) &&
      areas.every((a) => {
        if (!inside(tableBox, a)) return !overlaps(box, a);
        return inside(box, a) && !overlaps(box, { x: a.x, y: a.y, width: a.width, height: a.area.padding.top });
      }) &&
      placed.every((other, j) => {
        if (j === i) return true;
        const otherBox = other.label && other.line.label ? { ...other.label, ...other.line.label } : undefined;
        return !(otherBox && overlaps(box, otherBox)) && !other.points.some((p, k) => k > 0 && overlaps(box, segmentBox(other.points[k - 1]!, p)));
      });
    if (clear) placed[i] = { ...placed[i]!, label: beside };
  });
  return placed;
}

/**
 * Where ELK put each of line `i`'s labels, or what went wrong with them. An
 * end label goes at the far end of its box from the card, at `route`'s end.
 */
function readLabels(
  edge: ElkExtendedEdge,
  i: number,
  line: LayoutLine,
  ends: Ends,
  route: readonly Point[],
  direction: Direction,
): Partial<Record<LabelName, Point>> | Omit<Problem, "hint">[] {
  const returned = edge.labels ?? [];
  const found: Partial<Record<LabelName, Point>> = {};
  const problems: Omit<Problem, "hint">[] = [];
  for (const [name, letter] of LABELS) {
    const size = line[name];
    if (!size || !givenToElk(line, ends, name)) continue;
    const path = `${line.path}.${name}`;
    const matches = returned.filter((label) => label.id === `${letter}${i}`);
    const label = matches[0];
    const clear = clearOf(line, name);
    const given = elkSize(size, clear, direction);
    if (matches.length !== 1 || !label) problems.push({ path, message: "the layout engine dropped this label" });
    else if (label.width !== given.width || label.height !== given.height) problems.push({ path, message: "the layout engine changed this label's size" });
    else if (!isFiniteNumber(label.x) || !isFiniteNumber(label.y)) problems.push({ path, message: "the layout engine gave this label no position" });
    else if (name === "label") found[name] = { x: label.x, y: label.y };
    else found[name] = pastClearance({ x: label.x, y: label.y, ...given }, clear, name === "fromLabel" ? route[0]! : route.at(-1)!, direction);
  }
  for (const label of returned) {
    if (!LABELS.some(([name, letter]) => line[name] && givenToElk(line, ends, name) && label.id === `${letter}${i}`)) {
      problems.push({ path: line.path, message: `the layout engine returned an unexpected label "${label.id}"` });
    }
  }
  return problems.length > 0 ? problems : found;
}

/**
 * Where an end label goes in the box ELK put just off the card at `end`, the
 * line's end: `clear` along from the side of the box nearer the card.
 */
function pastClearance(box: Box, clear: number, end: Point, direction: Direction): Point {
  if (direction === "down") return { x: box.x, y: end.y <= box.y + box.height / 2 ? box.y + clear : box.y };
  return { x: end.x <= box.x + box.width / 2 ? box.x + clear : box.x, y: box.y };
}

/** How far ELK puts an end label from the card, and from its line. */
const END_LABEL_SPACING = { card: 2, line: 3 };

/**
 * Where a label of `size` goes beside the end of a loop at `route[0]`: just
 * off the card, or `clear` along from it, and beside the loop's first run,
 * on its side away from the loop's other end, so it's clear of the loop.
 */
function besideLoopEnd(route: readonly Point[], size: EndLabelSize): Point {
  const start = route[0]!;
  const next = route.find((p) => Math.hypot(p.x - start.x, p.y - start.y) > 1e-6) ?? { x: start.x, y: start.y - 1 };
  const length = Math.hypot(next.x - start.x, next.y - start.y);
  // Out of the card along the run, and across it, away from the other end.
  const out = { x: (next.x - start.x) / length, y: (next.y - start.y) / length };
  const other = route.at(-1)!;
  const side = (start.x - other.x) * -out.y + (start.y - other.y) * out.x < 0 ? -1 : 1;
  const across = { x: -out.y * side, y: out.x * side };
  const [alongSize, acrossSize] = Math.abs(out.x) > 0.5 ? [size.width, size.height] : [size.height, size.width];
  const at = (a: number, b: number) => ({ x: start.x + out.x * a + across.x * b, y: start.y + out.y * a + across.y * b });
  const near = at(END_LABEL_SPACING.card + size.clear, END_LABEL_SPACING.line);
  const far = at(END_LABEL_SPACING.card + size.clear + alongSize, END_LABEL_SPACING.line + acrossSize);
  return { x: Math.min(near.x, far.x), y: Math.min(near.y, far.y) };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
