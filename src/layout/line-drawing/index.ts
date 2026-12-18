/**
 * The line-drawing stage: routes every line at right angles round the cards
 * where packing left them, and places the lines' labels.
 *
 * Lines run on a grid of points (`grid.ts`) round the cards, found by an A*
 * search (`search.ts`) that keeps them short, with few bends, off each
 * other and a little way from cards. Each end meets its card at a slot on
 * one of its sides (`ends.ts`), spread from the other ends there, and runs
 * straight out of it past the mark at its end; lines that share a mark end
 * at one slot. A line from a card to itself loops out of one side
 * (`loops.ts`). Loops are drawn first, then the other lines, shortest
 * first, each round the ones before it. Last, counts go beside their ends
 * and labels on their lines (`labels.ts`).
 */
import type { Point } from "../../geometry";
import { boxOf, normalise } from "../geometry";
import type { LayoutCard, LayoutLine, PlacedCard, Room, RoutedLine, Scene } from "../model";
import type { ReadingOrder } from "../reading-order";
import { LineEnds, IN, OUT, type End, type Option } from "./ends";
import { Grid } from "./grid";
import { placeLabels } from "./labels";
import { routeLoop } from "./loops";
import { Searcher, type Window } from "./search";

/** How far past its two cards, in grid steps, a line's search looks first, before it looks everywhere. */
const SEARCH_MARGIN = 40;

/** The lines drawn; or room to make first, for labels with nowhere to go; or, when room can't help, nothing. */
export type Drawn<C, L> =
  | { readonly kind: "drawn"; readonly scene: Scene<C, L, never> }
  | { readonly kind: "room"; readonly rooms: readonly Room[] }
  | { readonly kind: "failed"; readonly why: string };

/**
 * Routes every line round `cards`, and places its labels, keeping the
 * reading order's sides for the lines that hold it. The scene comes back
 * with its content's top-left corner at (0, 0).
 */
export function drawLines<C extends LayoutCard, L extends LayoutLine>(cards: readonly PlacedCard<C>[], lines: readonly L[], order: ReadingOrder): Drawn<C, L> {
  const boxes = cards.map(boxOf);
  const grid = new Grid(boxes);
  const ends = new LineEnds(grid, cards, lines, order);
  const searcher = new Searcher(grid);
  const routes: Point[][] = lines.map(() => []);
  /** For each line end that shares a port: the grid points its group's lines run through, level and upright. */
  const groupRuns = new Map<string, Map<number, number>>();

  for (const [i, line] of lines.entries()) {
    if (line.from !== line.to) continue;
    const route = routeLoop(grid, ends, line, i, order.direction);
    if (!route) return { kind: "failed", why: `no room for the loop ${line.path}` };
    routes[i] = route;
  }
  const middle = (card: number) => ({ x: cards[card]!.x + cards[card]!.card.width / 2, y: cards[card]!.y + cards[card]!.card.height / 2 });
  const reach = (line: L) => Math.abs(middle(line.from).x - middle(line.to).x) + Math.abs(middle(line.from).y - middle(line.to).y);
  const shortestFirst = lines
    .map((line, i) => ({ line, i }))
    .filter(({ line }) => line.from !== line.to)
    .sort((a, b) => reach(a.line) - reach(b.line) || a.i - b.i);
  for (const { line, i } of shortestFirst) {
    const starts = ends.options(i, "from");
    const goals = ends.options(i, "to");
    if (starts.length === 0 || goals.length === 0) return { kind: "failed", why: `no free end for ${line.path}` };
    const groups = (["from", "to"] as const).flatMap((end) => {
      const owner = ends.groupOf(i, end)?.owner;
      return owner ? [groupRuns.get(owner) ?? groupRuns.set(owner, new Map()).get(owner)!] : [];
    });
    const shared = (cell: number, level: boolean) => groups.reduce((sum, runs) => sum + (runs.get(cell * 2 + (level ? 1 : 0)) ?? 0), 0);
    const search = (window: Window) =>
      searcher.route(
        starts.map(({ port, seed, cost }) => ({ cell: seed, dir: OUT[port.side], cost })),
        goals.map(({ port, seed, cost }) => ({ cell: seed, dir: IN[port.side], cost })),
        window,
        shared,
      );
    const found = search(windowRound(grid, [...starts, ...goals])) ?? search({ i0: 0, j0: 0, i1: grid.columns - 1, j1: grid.rows - 1 });
    if (!found) return { kind: "failed", why: `no route for ${line.path}` };
    const [start, goal] = [starts[found.start]!.port, goals[found.goal]!.port];
    ends.take(start, i, "from");
    ends.take(goal, i, "to");
    const onGrid = [grid.pointOf(start.ray[0]!), ...found.cells.map((cell) => grid.pointOf(cell)), grid.pointOf(goal.ray[0]!)];
    grid.markRoute(straightened(onGrid), (cell, level) => {
      for (const runs of groups) runs.set(cell * 2 + (level ? 1 : 0), (runs.get(cell * 2 + (level ? 1 : 0)) ?? 0) + 1);
    });
    routes[i] = straightened([start.edge, ...onGrid, goal.edge]);
  }

  const labels = placeLabels(boxes, lines, routes, (i, end: End) => ends.showsCount(i, end));
  if (labels.kind !== "placed") return labels;
  const routed: RoutedLine<L>[] = lines.map((line, i) => ({ line, points: routes[i]!, ...labels.at[i] }));
  return { kind: "drawn", scene: normalise<C, L, never>([], [...cards], routed) };
}

/**
 * The columns and rows a line's search looks in first: round all the ports
 * it may use, SEARCH_MARGIN steps further each way.
 */
function windowRound(grid: Grid, options: readonly Option[]): Window {
  const cells = options.map(({ seed }) => seed);
  const is = cells.map((cell) => grid.column(cell));
  const js = cells.map((cell) => grid.row(cell));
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
