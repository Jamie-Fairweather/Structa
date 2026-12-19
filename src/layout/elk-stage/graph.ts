/**
 * The graph ELK is given: generated ids for every area, card, line, port and
 * label, the options that belong to the graph rather than to the profile,
 * and which way round ELK gets each line.
 */
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import type { Point, Size } from "../../geometry";
import type { Direction } from "../../input";
import { nameRoom } from "../geometry";
import { LABELS, type Graph, type LabelName, type LayoutArea, type LayoutCard, type LayoutLine, type Scene } from "../model";
import { elkPorts, type Port } from "./ports";

/** The direction is the one layout setting agents choose. */
export const ELK_DIRECTION = new Map<Direction, string>([
  ["down", "DOWN"],
  ["right", "RIGHT"],
]);

/**
 * A card's own options that keep the lines ELK ends on each of its sides on
 * the stretch of that side its landing gives them: room ELK leaves free at
 * either end of each side. ELK reads that room as if the diagram ran left to
 * right, so going down the top and bottom sides take theirs from its "top"
 * and "bottom", and the left and right sides from its "left" and "right".
 * The bottom gets the top's room too, so only a card with lines over its
 * top gets it at all. ELK only reads it per card, as an individual
 * spacing; none when lines may meet every side anywhere.
 */
function landingOptions(card: LayoutCard, direction: Direction): Record<string, string> {
  const { width, height, landing } = card;
  // To the hundredth of a pixel, never below 0, so ELK reads plain numbers.
  const room = (value: number) => Math.max(0, Math.round(value * 100) / 100);
  const across = landing.onTop ? [landing.left, width - landing.right].map(room) : [0, 0];
  const down = [landing.top, height - landing.bottom].map(room);
  if ([...across, ...down].every((room) => room <= 0)) return {};
  const [before, after, left, right] = direction === "down" ? [...across, ...down] : [...down, ...across];
  return { "elk.spacing.individual": `elk.spacing.portsSurrounding:[top=${before},left=${left},bottom=${after},right=${right}]` };
}

/**
 * How ELK is given one line: the ids its ends attach to, as ELK's sources
 * and targets, whether it's reversed, and, when its ports are fixed, where in
 * each card its own `from` and `to` ends must end up.
 */
export interface Ends {
  readonly sources: string[];
  readonly targets: string[];
  readonly reversed: boolean;
  readonly fixed?: { readonly from: Point; readonly to: Point };
  /** Its counts that ELK isn't given, at ends it shares with an earlier line showing the same count. */
  readonly repeatedLabels?: ReadonlySet<LabelName>;
}

/**
 * The graph handed to ELK. Each area is a node holding the areas inside it,
 * in the order given, then its cards, in theirs; each line sits in the
 * innermost area holding both its ends, attached as `ends` says. Without
 * areas, the root holds every card and every line. Each card has the `ports`
 * its lines use, and the ports its lines share, `shared`, which ELK puts
 * where it likes. In a pass that keeps the arrangement of the pass
 * `earlier`, each card starts where that one put it. Everything in the areas
 * `beside` goes right of their names. Each card in `layers` goes in its
 * part of the graph's first or last layer, as its placement hint asks (see
 * `hints.ts`).
 */
export function buildGraph(
  graph: Graph<LayoutCard, LayoutLine, LayoutArea>,
  direction: Direction,
  ports: ReadonlyMap<number, readonly Port[]>,
  shared: ReadonlyMap<number, readonly string[]>,
  ends: readonly Ends[],
  earlier: Scene<unknown, unknown, unknown> | undefined,
  beside: ReadonlySet<number>,
  layers: ReadonlyMap<number, "FIRST" | "LAST"> = new Map(),
): ElkNode {
  const root = { id: "root", children: [] as ElkNode[], edges: [] as ElkExtendedEdge[] };
  const index = new Map(graph.areas.map((area, i) => [area.id, i]));
  const boxes = graph.areas.map((area, i) => ({
    id: `a${i}`,
    layoutOptions: areaOptions(area, direction, beside.has(i)),
    children: [] as ElkNode[],
    edges: [] as ElkExtendedEdge[],
  }));
  /** The nodes from the root down to the area's box: the root alone outside any area. */
  const chain = (id: string | undefined): (typeof root)[] => {
    const i = id === undefined ? undefined : index.get(id);
    return i === undefined ? [root] : [...chain(graph.areas[i]!.parent), boxes[i]!];
  };
  const chains = graph.cards.map((card) => chain(card.area));

  graph.areas.forEach((area, i) => chain(area.parent).at(-1)!.children.push(boxes[i]!));
  graph.cards.forEach((card, i) => {
    const own = elkPorts(ports.get(i) ?? []);
    const sharedPorts = (shared.get(i) ?? []).map((id) => ({ id, width: 0, height: 0 }));
    const all = [...(own.ports ?? []), ...sharedPorts];
    // Which nodes are notes, the ports a card has, where lines may meet it and its layer are part of the graph, not of the profile, so they go on each card.
    const layer = layers.get(i);
    const layoutOptions = {
      ...(card.note ? { "elk.commentBox": "true" } : {}),
      ...(layer ? { "elk.layered.layering.layerConstraint": layer } : {}),
      ...landingOptions(card, direction),
      ...own.layoutOptions,
    };
    chains[i]!.at(-1)!.children.push({
      id: `n${i}`,
      ...(earlier ? { x: earlier.cards[i]!.x, y: earlier.cards[i]!.y } : {}),
      width: card.width,
      height: card.height,
      ...(Object.keys(layoutOptions).length > 0 ? { layoutOptions } : {}),
      ...(all.length > 0 ? { ports: all } : {}),
    });
  });
  graph.lines.forEach((line, i) => {
    const [fromChain, toChain] = [chains[line.from]!, chains[line.to]!];
    let depth = 0;
    while (fromChain[depth + 1] !== undefined && fromChain[depth + 1] === toChain[depth + 1]) depth++;
    const { reversed } = ends[i]!;
    // ELK puts a tail label where its line starts and a head label where it ends: on a line it gets the other way round, they swap.
    const placements = new Map([
      ["label", undefined],
      ["fromLabel", reversed ? "HEAD" : "TAIL"],
      ["toLabel", reversed ? "TAIL" : "HEAD"],
    ]);
    const labels = LABELS.flatMap(([name, letter]) => {
      const size = line[name];
      if (!size || !givenToElk(line, ends[i]!, name)) return [];
      const placement = placements.get(name);
      // ELK skips a label with no text, so the label's generated id stands in for its text.
      const id = `${letter}${i}`;
      return [{ id, text: id, ...elkSize(size, clearOf(line, name), direction), ...(placement ? { layoutOptions: { "elk.edgeLabels.placement": placement } } : {}) }];
    });
    fromChain[depth]!.edges.push({
      id: `e${i}`,
      sources: ends[i]!.sources,
      targets: ends[i]!.targets,
      ...(line.toFirst ? { layoutOptions: TO_FIRST } : {}),
      ...(labels.length > 0 ? { labels } : {}),
    });
  });
  return root;
}

/**
 * On a parent-first line, given to ELK the other way round: ELK's greedy
 * cycle breaking weighs each line by its direction priority. That alone
 * doesn't keep such a line along the flow, so `againstFlow` also gives ELK
 * its part of the graph with no loops to break. Which lines are like this
 * is part of the graph, not of the profile.
 */
const TO_FIRST = { "elk.layered.priority.direction": "100" };

/**
 * Which lines without ports ELK gets the other way round: every parent-first
 * line, so it runs from parent to child, and the lines that would close a
 * loop through one.
 *
 * ELK's greedy cycle breaking ranks cards by how much more weight leaves them
 * than reaches them, and turns round whatever lines then run backwards. Where
 * a connected part of the graph has a loop, that can be any line in it, a
 * parent's whatever its priority: a class with two children of its own
 * outranks its parent once its children have lines back to that parent. So
 * in each part with a parent-first line, the other lines are taken in order,
 * and each one that would close a loop with the lines before it goes the
 * other way round too. ELK gets that part with no loops at all, so its cycle
 * breaking, left at its default, has nothing there to turn. Elsewhere ELK
 * breaks loops as it would.
 *
 * Inside area boxes, parents in one box and children in another can need one
 * box before the other and after it too: then ELK still turns one of their
 * lines round.
 */
export function againstFlow(lines: readonly LayoutLine[], cardCount: number, freeAllowed: boolean): boolean[] {
  const free = freeAllowed ? freeLines(lines, cardCount) : new Map<number, boolean>();
  const against = lines.map((line, i) => !line.ports && (free.get(i) ?? line.toFirst === true));
  // Each card's part of the graph, named by one card in it.
  const part = Array.from({ length: cardCount }, (_, i) => i);
  const root = (i: number): number => (part[i] === i ? i : (part[i] = root(part[i]!)));
  for (const line of lines) {
    const [a, b] = [root(line.from), root(line.to)];
    part[Math.max(a, b)] = Math.min(a, b);
  }
  const ordered = new Set(lines.flatMap((line, i) => (against[i] ? [root(line.from)] : [])));
  // The lines ELK gets, so far: the cards each card's lines run to.
  const next = Array.from({ length: cardCount }, () => [] as number[]);
  const reaches = (from: number, to: number): boolean => {
    const seen = new Set([from]);
    const stack = [from];
    for (let card = stack.pop(); card !== undefined; card = stack.pop()) {
      if (card === to) return true;
      for (const n of next[card]!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return false;
  };
  lines.forEach((line, i) => {
    if (against[i]) next[line.to]!.push(line.from);
    else if (free.has(i)) next[line.from]!.push(line.to);
  });
  lines.forEach((line, i) => {
    if (against[i] || free.has(i) || line.ports || line.from === line.to || !ordered.has(root(line.from))) return;
    against[i] = reaches(line.to, line.from);
    next[against[i] ? line.to : line.from]!.push(against[i] ? line.from : line.to);
  });
  return against;
}

/**
 * Which way ELK gets each free line, by its index: true for the other way
 * round. Each card gets a rank: how many lines it is from the first card
 * listed in its part of the graph, following lines either way, and then at
 * least one more than the card each of its other lines (such as a parent
 * class's) must come after. A free line runs from the card of lower rank to
 * the higher, or the one listed first when they're level. Every line ELK
 * gets then runs forward in that order, so it gets no loops. A free line to
 * a card with no other lines keeps the way it's given: either way it's one
 * layer long, and a line to a card with one line can't make a loop.
 */
function freeLines(lines: readonly LayoutLine[], cardCount: number): Map<number, boolean> {
  const chosen = new Map<number, boolean>();
  const isFree = (line: LayoutLine) => line.free === true && !line.ports && line.from !== line.to;
  if (!lines.some(isFree)) return chosen;
  const near = Array.from({ length: cardCount }, () => [] as number[]);
  for (const line of lines) {
    if (line.ports || line.from === line.to) continue;
    near[line.from]!.push(line.to);
    near[line.to]!.push(line.from);
  }
  const rank: number[] = Array.from({ length: cardCount }, () => -1);
  for (let start = 0; start < cardCount; start++) {
    if (rank[start] !== -1) continue;
    rank[start] = 0;
    const queue = [start];
    for (let card = queue.shift(); card !== undefined; card = queue.shift()) {
      for (const n of near[card]!) {
        if (rank[n] !== -1) continue;
        rank[n] = rank[card]! + 1;
        queue.push(n);
      }
    }
  }
  // Lines that aren't free keep their way: the card ELK gets first comes before the other.
  const fixed = lines.flatMap((line): [number, number][] =>
    isFree(line) || line.ports || line.from === line.to ? [] : [line.toFirst ? [line.to, line.from] : [line.from, line.to]],
  );
  // Each round moves at least one card on, and none needs moving more than once per card, unless the fixed lines loop.
  for (let round = 0; round <= cardCount; round++) {
    let moved = false;
    for (const [before, after] of fixed) {
      if (rank[after]! > rank[before]!) continue;
      rank[after] = rank[before]! + 1;
      moved = true;
    }
    if (!moved) break;
  }
  const first = (a: number, b: number) => rank[a]! < rank[b]! || (rank[a] === rank[b] && a < b);
  lines.forEach((line, i) => {
    if (!isFree(line)) return;
    // A card with only this line sits one layer from the other whichever way the line goes, so it keeps the way it's given.
    const leaf = near[line.from]!.length === 1 || near[line.to]!.length === 1;
    chosen.set(i, leaf ? false : !first(line.from, line.to));
  });
  return chosen;
}

/** How one line goes into the ports it shares with others: each shared end's port id, and the counts ELK isn't given. */
interface SharedEnds {
  readonly from?: string;
  readonly to?: string;
  readonly repeatedLabels?: ReadonlySet<LabelName>;
}

/**
 * The ports lines share. Ends of two or more lines without ports that meet
 * one card with the same share key, and that ELK gets going the same way,
 * share one port there: ELK routes them into it as one tree. Each port has a
 * generated id, j<card>_<n>, in the order the lines use them, and ELK puts it
 * where it likes. A count at a shared end is the same on each of its lines,
 * so only the first of them gives it to ELK.
 */
export function sharedPorts(lines: readonly LayoutLine[], against: readonly boolean[]) {
  const groups = new Map<string, { card: number; line: number; end: "from" | "to" }[]>();
  lines.forEach((line, i) => {
    if (line.ports || line.from === line.to) return;
    for (const end of ["from", "to"] as const) {
      const key = line.shareKeys?.[end];
      if (key === undefined) continue;
      // Whether ELK gets this end as where the line starts.
      const starts = (end === "from") !== against[i];
      const group = JSON.stringify([line[end], starts, key]);
      groups.set(group, [...(groups.get(group) ?? []), { card: line[end], line: i, end }]);
    }
  });
  const byCard = new Map<number, string[]>();
  const byLine = new Map<number, SharedEnds>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const { card } = group[0]!;
    const ports = byCard.get(card) ?? [];
    byCard.set(card, ports);
    const id = `j${card}_${ports.length}`;
    ports.push(id);
    group.forEach(({ line, end }, k) => {
      const sharing = byLine.get(line) ?? {};
      const label: LabelName = `${end}Label`;
      const repeated = k > 0 && lines[line]![label] ? new Set([...(sharing.repeatedLabels ?? []), label]) : sharing.repeatedLabels;
      byLine.set(line, { ...sharing, [end]: id, ...(repeated ? { repeatedLabels: repeated } : {}) });
    });
  }
  return { byCard, byLine };
}

/**
 * An area box's own options: room for its name, and its padding. When
 * everything in it goes `beside` the name, its left padding reaches past
 * the room lines keep out of round the name. ELK 0.12.1 reads a compound
 * node's minimum size the other way round when laying out downwards, so the
 * width goes second then. It also fails inside a compound node that asks for
 * the model-order hint, so each area box turns it off: the root's hint, from
 * the profile, still orders the cards in every area.
 */
function areaOptions(area: LayoutArea, direction: Direction, beside: boolean): Record<string, string> {
  const { top, side, bottom } = area.padding;
  const room = nameRoom(area);
  const left = beside ? Math.ceil(room.x + room.width) : side;
  return {
    "elk.padding": `[top=${top},left=${left},bottom=${bottom},right=${side}]`,
    "elk.nodeSize.constraints": "MINIMUM_SIZE",
    "elk.nodeSize.minimum": direction === "down" ? `(0,${area.minWidth})` : `(${area.minWidth},0)`,
    "elk.layered.considerModelOrder.strategy": "NONE",
  };
}

/**
 * Whether ELK is given a line's label to place. It places every label but
 * those at the ends of a line from a card to itself: it would stack them in
 * one block beside the loop, where neither shows which end it's at. They're
 * put beside their own ends instead, as ELK puts other lines' end labels.
 * Nor is it given a count at an end shared with an earlier line, which shows
 * the same count there.
 */
export function givenToElk(line: LayoutLine, ends: Ends, name: LabelName): boolean {
  return name === "label" || (line.from !== line.to && !ends.repeatedLabels?.has(name));
}

/** How far along the line from the card a label must start: an end label's clearance, and nothing for the label ELK centres on the line. */
export function clearOf(line: LayoutLine, name: LabelName): number {
  return name === "label" ? 0 : (line[name]?.clear ?? 0);
}

/**
 * The box ELK gets for a label: longer along the line by how far from the
 * card it must start, `clear`. ELK ends every line that isn't a loop, and
 * has no fixed ports, on a card's sides across the flow: its top or bottom
 * going down, its left or right going right, so that's the way along the
 * line. Only lines between tables have fixed ports, and they have no end
 * labels.
 */
export function elkSize(size: Size, clear: number, direction: Direction): Size {
  return direction === "down" ? { width: size.width, height: size.height + clear } : { width: size.width + clear, height: size.height };
}
