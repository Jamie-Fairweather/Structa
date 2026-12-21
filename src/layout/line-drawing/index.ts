/**
 * The line-drawing stage: routes every line at right angles round the cards
 * where packing left them, and places the lines' labels.
 *
 * Lines run on a grid of points (`grid.ts`) round the cards, found by an A*
 * search (`search.ts`) that keeps them short, with few bends, off each
 * other and a little way from cards. Each end meets its card at a slot on
 * one of its sides (`ends.ts`), spread from the other ends there, and runs
 * straight out of it past the mark at its end, preferring the place where
 * the card's outline comes out furthest, such as a diamond's corner
 * (`outlines.ts`). Lines that share a mark end at one slot and run into it
 * as one tree (`trees.ts`). Lines of different statuses never run along
 * one stretch, so their colours never blend; they may cross. A shared
 * end's straight run out of its card is kept for its lines' status before
 * any line is drawn. A line from a card to itself loops out of one side
 * (`loops.ts`). A note's connector runs straight across to the card it's
 * about, beside it, and so does a line along the flow across a gap too
 * short for a search to go straight (`straight.ts`). Connectors are drawn
 * first, so a note has the side of its card it's beside, then loops, then
 * the lines that come back against the flow into a decision, so they have
 * its corners across the flow (see `decision-loops.ts`), then those that
 * run back out of one, so they have its sides across the flow before the
 * lines coming into it fill them, then the other lines, shortest first,
 * each round the ones before it. The lines round a
 * decision loop and its line back never cross when they can help it,
 * however many steps the loop goes through. Once every line is routed,
 * lanes bunched in a gap between two cards are spread apart (`nudge.ts`).
 * Last, counts go beside their ends and labels on their lines
 * (`labels.ts`), a flowchart's labels well apart, and the gaps too narrow
 * for the lines and labels in them are found (`busy.ts`), so that room can
 * be made there.
 */
import type { Point } from "../../geometry";
import { nameRooms } from "../areas";
import { boxOf, normalise } from "../geometry";
import type { LayoutArea, LayoutCard, LayoutLine, PlacedArea, PlacedCard, Room, RoutedLine, Scene } from "../model";
import type { ReadingOrder } from "../reading-order";
import { LineEnds, IN, OUT, type End, type Group, type Option, type Port } from "./ends";
import { busyGaps } from "./busy";
import { onTheirRows } from "./columns";
import { Grid, laneOf } from "./grid";
import { pointed } from "./outlines";
import { nudge, type EndRuns } from "./nudge";
import { placeLabels } from "./labels";
import { loopRoom, loopsMargin, routeLoop, routeTableLoop, type TableLoop } from "./loops";
import { decisionLoops } from "../decision-loops";
import { isConnector } from "../notes";
import { routeConnector, routeShortGap } from "./straight";
import { Searcher, STEP_COSTS, type Found, type Keeps, type Terminal, type Window } from "./search";
import { Trees } from "./trees";

/**
 * The most a line goes out of its way to keep from crossing another, as a
 * share of how far apart its ends are: a short line that crosses a line
 * reads better than a long loop round it.
 */
const DETOUR_SHARE = 0.3;

/** How far past its two cards, in grid steps, a line's search looks first, before it looks everywhere. */
const SEARCH_MARGIN = 40;

/**
 * The lines drawn, with the room their busy gaps are short of (none when
 * every gap holds its lines); or room to make first, for loops or labels
 * with nowhere to go; or, when room can't help, nothing. Either of those
 * last two notes whether, drawn without `fit`, a line's label found no
 * spot, which with `fit` it might have (see `placeLabels`): `finer`.
 */
export type Drawn<C, L, A = never> =
  | { readonly kind: "drawn"; readonly scene: Scene<C, L, A>; readonly busy: readonly Room[] }
  | { readonly kind: "room"; readonly rooms: readonly Room[]; readonly finer?: boolean }
  | { readonly kind: "failed"; readonly why: string; readonly finer?: boolean };

/**
 * Where one end of a line may go: onto the tree of the group it shares the
 * end with, once a line of the group is drawn; or else to one of its ports.
 */
type EndChoice =
  | { readonly kind: "tree"; readonly group: Group; readonly terminals: readonly Terminal[] }
  | { readonly kind: "ports"; readonly group?: Group; readonly options: readonly Option[]; readonly terminals: readonly Terminal[] };

/**
 * Routes every line round `cards`, and places its labels, keeping the
 * reading order's sides for the lines that hold it. With `quick`, each
 * route is nearly the cheapest rather than the cheapest, found much faster
 * (see `search.ts`). Lines and labels keep out of the room round the
 * names of `areas`, boxes round the cards, as cards' clearance keeps them
 * off cards (see `areas.ts`); they may cross the boxes' edges anywhere
 * else. A step across another line costs `cross` (see `search.ts`), or
 * less for a short line, so no line goes far out of its way not to cross
 * one (see `crossCost`). With `fit`, as when the layout repairs a picture
 * (see `layout()`), links from a card to itself and lines' labels are
 * fitted round each other more carefully (see `routeTableLoop` and
 * `placeLabels`), and when a card's links to itself find no room on its
 * sides, every line is drawn again with them `packed` from one end of each
 * side (see `routeLoop`). The scene comes back with its content's top-left
 * corner at (0, 0).
 */
export function drawLines<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea = never>(
  cards: readonly PlacedCard<C>[],
  lines: readonly L[],
  order: ReadingOrder,
  quick = false,
  areas: readonly PlacedArea<A>[] = [],
  cross: number = STEP_COSTS.cross,
  fit = false,
  packed = false,
): Drawn<C, L, A> {
  const boxes = cards.map(boxOf);
  const names = nameRooms(areas);
  // What lines and labels keep clear of: the cards, and the room round the areas' names.
  const obstacles = [...boxes, ...names];
  const grid = new Grid(boxes, loopsMargin(lines), names, areas);
  const ends = new LineEnds(grid, cards, lines, order, fit);
  const searcher = new Searcher(grid, quick);
  const trees = new Trees(grid);
  const routes: Point[][] = lines.map(() => []);
  /** How far each line's ends must run straight out of their cards, for nudging: none known for a loop. */
  const endRuns: (EndRuns | undefined)[] = lines.map(() => undefined);

  // Each shared end's straight run out of its card is kept for its group's lane from the start, so no
  // line of another status, drawn first, runs along it and leaves the group nowhere to end.
  for (const { members } of ends.everyGroup()) {
    const { line, end } = members[0]!;
    const { cells, level } = straightRun(ends.options(line, end)[0]!);
    grid.holdLane(cells, level, laneOf(lines[line]!.status));
  }

  // A note's connector runs straight across to the card it's about, beside it, when it can; else it's routed as lines are.
  for (const [i, line] of lines.entries()) {
    if (isConnector(cards, line)) routes[i] = routeConnector(grid, ends, cards, line, i) ?? [];
  }
  // A table's links to itself go shortest first, so each runs round the ones already there.
  const tableLoops: TableLoop[] = [];
  const spanOf = (i: number) => Math.abs((ends.groupOf(i, "from")?.port.at ?? 0) - (ends.groupOf(i, "to")?.port.at ?? 0));
  const selfLoops = lines
    .map((line, i) => ({ line, i }))
    .filter(({ line }) => line.from === line.to)
    .sort((a, b) => (a.line.ports ? spanOf(a.i) : 0) - (b.line.ports ? spanOf(b.i) : 0) || a.i - b.i);
  for (const { line, i } of selfLoops) {
    if (line.ports) {
      const loop = routeTableLoop(grid, ends, line, i, cards, tableLoops, lines, fit);
      if (loop.kind === "failed") return loop;
      if (loop.kind === "room") return { kind: "room", rooms: [loop.room] };
      routes[i] = loop.route;
      continue;
    }
    const route = routeLoop(grid, ends, line, i, order.direction, packed);
    if (!route) {
      // Loops placed in the middle of their sides may leave too little room either side for the rest: then every line is drawn again with them packed from one end.
      if (fit && !packed) return drawLines(cards, lines, order, quick, areas, cross, fit, true);
      return { kind: "room", rooms: [loopRoom(cards[line.from]!, line, order.direction)] };
    }
    routes[i] = route;
  }
  const middle = (card: number) => ({ x: cards[card]!.x + cards[card]!.card.width / 2, y: cards[card]!.y + cards[card]!.card.height / 2 });
  const reach = (line: L) => Math.abs(middle(line.from).x - middle(line.to).x) + Math.abs(middle(line.from).y - middle(line.to).y);
  // Each decision loop's line back, and the lines along the loop, each kept from crossing the other.
  const loops = decisionLoops(cards, lines, order);
  const crossesNot = lines.map((): number[] => []);
  for (const { back, along } of loops) {
    crossesNot[back]!.push(...along);
    for (const k of along) crossesNot[k]!.push(back);
  }
  const comesBack = new Set(loops.map(({ back }) => back));
  // Lines back into a decision first, then lines back out of one, then the rest.
  const rank = (i: number) => (comesBack.has(i) ? 0 : order.back?.[i] && pointed(cards[lines[i]!.from]!.card) ? 1 : 2);
  const shortestFirst = lines
    .map((line, i) => ({ line, i }))
    .filter(({ line, i }) => line.from !== line.to && routes[i]!.length === 0)
    .sort((a, b) => rank(a.i) - rank(b.i) || reach(a.line) - reach(b.line) || a.i - b.i);
  for (const { line, i } of shortestFirst) {
    const short = routeShortGap(grid, ends, cards, line, i, order);
    if (short) {
      routes[i] = short;
      continue;
    }
    const lane = laneOf(line.status);
    const choose = (end: End): EndChoice => {
      const group = ends.groupOf(i, end);
      if (group && trees.has(group.owner)) return { kind: "tree", group, terminals: trees.terminals(group.owner, end) };
      const options = ends.options(i, end).filter((option) => rayInLane(grid, option, lane));
      const way = end === "from" ? OUT : IN;
      const terminals = options.map(({ port, seed, cost }) => ({ cell: seed, dir: way[port.side], cost }));
      return { kind: "ports", ...(group ? { group } : {}), options, terminals };
    };
    const [from, to] = [choose("from"), choose("to")];
    if (from.terminals.length === 0 || to.terminals.length === 0) return { kind: "failed", why: `no free end for ${line.path}` };
    // The line may end on its own trees, but never runs through them.
    const own = [from, to].flatMap((choice) => (choice.kind === "tree" ? [choice.group.owner] : []));
    const closed = own.length === 0 ? undefined : (cell: number) => own.some((owner) => trees.holds(owner, cell));
    // A decision loop's line back and the lines along the loop never cross when they can help it.
    const wall = new Set(crossesNot[i]!.flatMap((j) => grid.cellsAlong(routes[j]!)));
    const walled = wall.size === 0 ? [] : [{ lane, closed, walls: (cell: number) => wall.has(cell) }];
    const crossing = crossCost(cross, from.terminals, to.terminals, grid);
    const search = (window: Window, keeps: Keeps) => searcher.route(from.terminals, to.terminals, window, keeps, crossing);
    const near = windowRound(grid, [...from.terminals, ...to.terminals]);
    const everywhere = { i0: 0, j0: 0, i1: grid.columns - 1, j1: grid.rows - 1 };
    let found: Found | undefined;
    for (const keeps of [...walled, { lane, closed }]) {
      found = search(near, keeps) ?? search(everywhere, keeps);
      if (found) break;
    }
    if (!found) return { kind: "failed", why: `no route for ${line.path}` };

    const { cells } = found;
    const portOf = (choice: EndChoice, k: number): Port => (choice.kind === "tree" ? choice.group.port : choice.options[k]!.port);
    const [start, goal] = [portOf(from, found.start), portOf(to, found.goal)];
    if (from.kind === "ports") ends.take(start, i, "from");
    if (to.kind === "ports") ends.take(goal, i, "to");
    // Where the line meets a tree, it runs on along it to the tree's port.
    const lead = from.kind === "tree" ? trees.toSeed(from.group.owner, cells[0]!).reverse() : [];
    const tail = to.kind === "tree" ? trees.toSeed(to.group.owner, cells.at(-1)!) : [];
    const onGrid = [start.ray[0]!, ...lead, ...cells, ...tail, goal.ray[0]!].map((cell) => grid.pointOf(cell));
    routes[i] = straightened([start.edge, ...onGrid, goal.edge]);
    const runOut = (choice: EndChoice, k: number, end: End, port: Port) => {
      const seed = grid.pointOf(choice.kind === "tree" ? ends.options(i, end)[0]!.seed : choice.options[k]!.seed);
      return Math.abs(seed.x - port.edge.x) + Math.abs(seed.y - port.edge.y);
    };
    endRuns[i] = { from: runOut(from, found.start, "from", start), to: runOut(to, found.goal, "to", goal) };
    // Only what the line adds is marked: along its trees, it's drawn over lines already there.
    const added = [...(from.kind === "ports" ? [start.ray[0]!] : []), ...cells, ...(to.kind === "ports" ? [goal.ray[0]!] : [])];
    grid.markRoute(straightened(added.map((cell) => grid.pointOf(cell))), lane);
    if (from.group) trees.grow(from.group.owner, cells, IN[start.side]);
    if (to.group) trees.grow(to.group.owner, [...cells].reverse(), IN[goal.side]);
  }

  const shorts = nudge(obstacles, routes, endRuns, grid.step);
  onTheirRows(routes, ends.tablePoints);
  // A picture whose loops run round the side, a flowchart, keeps its lines' labels apart.
  const apart = order.back !== undefined;
  const labels = placeLabels(obstacles, lines, routes, (i, end: End) => ends.showsCount(i, end), apart, fit);
  if (labels.kind !== "placed") return labels;
  const routed: RoutedLine<L>[] = lines.map((line, i) => ({ line, points: routes[i]!, ...labels.at[i] }));
  const pills = lines.map((line, i) => {
    const at = labels.at[i]!.label;
    return at && line.label ? { ...at, ...line.label } : undefined;
  });
  return { kind: "drawn", scene: normalise<C, L, A>([...areas], [...cards], routed), busy: busyGaps(boxes, routes, pills, shorts) };
}

/**
 * Whether a line in `lane` may end at a port: no line of another lane runs
 * along the straight run out of the port to where the line may first turn.
 */
function rayInLane(grid: Grid, option: Option, lane: number): boolean {
  const { cells, level } = straightRun(option);
  return cells.every((cell) => grid.inLane(cell, level, lane));
}

/** The grid points a line ending at a port runs straight through, out to where it may first turn, and whether they run level. */
function straightRun({ port, seed }: Option): { cells: readonly number[]; level: boolean } {
  const run = [...port.ray, ...port.beyond];
  return { cells: run.slice(0, run.indexOf(seed) + 1), level: port.side === "left" || port.side === "right" };
}

/**
 * What a step across another line costs one line's route: `cross`, but
 * never more than DETOUR_SHARE of the fewest grid steps between where it
 * may start and where it may end, nor less than without area boxes. A
 * line then goes at most about that share of its length out of its way
 * not to cross a line, however heavily crossings weigh in its picture.
 */
function crossCost(cross: number, starts: readonly Terminal[], goals: readonly Terminal[], grid: Grid): number {
  let reach = Infinity;
  for (const a of starts) {
    for (const b of goals) reach = Math.min(reach, Math.abs(grid.column(a.cell) - grid.column(b.cell)) + Math.abs(grid.row(a.cell) - grid.row(b.cell)));
  }
  return Math.min(cross, Math.max(STEP_COSTS.cross, DETOUR_SHARE * reach));
}

/**
 * The columns and rows a line's search looks in first: round all the
 * places it may start and end, SEARCH_MARGIN steps further each way.
 */
function windowRound(grid: Grid, terminals: readonly Terminal[]): Window {
  const is = terminals.map(({ cell }) => grid.column(cell));
  const js = terminals.map(({ cell }) => grid.row(cell));
  return {
    i0: Math.max(0, Math.min(...is) - SEARCH_MARGIN),
    j0: Math.max(0, Math.min(...js) - SEARCH_MARGIN),
    i1: Math.min(grid.columns - 1, Math.max(...is) + SEARCH_MARGIN),
    j1: Math.min(grid.rows - 1, Math.max(...js) + SEARCH_MARGIN),
  };
}

/** A route with repeated points, and points in the middle of a straight run, left out: its ends and bends only. */
function straightened(points: readonly Point[]): Point[] {
  const distinct = points.filter((p, k) => k === 0 || p.x !== points[k - 1]!.x || p.y !== points[k - 1]!.y);
  return distinct.filter((p, k) => {
    if (k === 0 || k === distinct.length - 1) return true;
    const [a, b] = [distinct[k - 1]!, distinct[k + 1]!];
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}
