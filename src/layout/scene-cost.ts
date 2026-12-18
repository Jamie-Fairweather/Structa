/**
 * How good a drawn picture is, for choosing between pictures of one
 * diagram: lower is better. It weighs what a reader sees: the picture's
 * size and shape, how long its lines are, and how often they cross and bend.
 */
import type { Point } from "../geometry";
import { routeLength } from "./geometry";
import type { Scene } from "./model";

/** How much each px of the picture's width plus height costs, per line: as in packing, a picture with more lines may spread a little to keep them short. */
const SIZE = 0.15;

/** How much each px the picture is taller than square, or wider than 16:9, costs, per line. */
const SHAPE = 0.15;

/** How much a crossing costs, and a bend, as px of line. */
const CROSSING = 200;
const BEND = 30;

const WIDEST = 16 / 9;

/** The cost of a drawn picture. */
export function sceneCost(scene: Scene<unknown, unknown, unknown>): number {
  const routes = scene.lines.map(({ points }) => points);
  const weight = Math.max(1, routes.length);
  const { width, height } = scene;
  const length = routes.reduce((sum, route) => sum + routeLength(route), 0);
  const bends = routes.reduce((sum, route) => sum + Math.max(0, route.length - 2), 0);
  return weight * (SIZE * (width + height) + SHAPE * offShape(scene)) + length + CROSSING * crossings(routes) + BEND * bends;
}

/** How far a picture is from a good shape: how much taller it is than square, or wider than 16:9, in px. */
function offShape({ width, height }: { readonly width: number; readonly height: number }): number {
  return Math.max(0, height - width) + Math.max(0, width - WIDEST * height);
}

/** How many times two routes cross: one's level run through another's upright run, inside both. */
export function crossings(routes: readonly (readonly Point[])[]): number {
  const level: { y: number; x0: number; x1: number; line: number }[] = [];
  const upright: { x: number; y0: number; y1: number; line: number }[] = [];
  routes.forEach((route, line) => {
    for (let k = 1; k < route.length; k++) {
      const [a, b] = [route[k - 1]!, route[k]!];
      if (a.y === b.y && a.x !== b.x) level.push({ y: a.y, x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), line });
      else if (a.x === b.x && a.y !== b.y) upright.push({ x: a.x, y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y), line });
    }
  });
  let found = 0;
  for (const h of level) {
    for (const v of upright) {
      if (h.line !== v.line && v.x > h.x0 && v.x < h.x1 && h.y > v.y0 && h.y < v.y1) found++;
    }
  }
  return found;
}
