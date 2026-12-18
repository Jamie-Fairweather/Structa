/**
 * How good a drawn picture is, for choosing between pictures of one
 * diagram: lower is better. It weighs what a reader sees: the whole
 * picture's size and shape, its title and padding included, how long its
 * lines are, how often they cross and bend, and how short of room its busy
 * gaps are.
 */
import type { Point } from "../geometry";
import { offShape, pictureSize, routeLength } from "./geometry";
import type { Frame, Room, Scene } from "./model";

/** How much each px of the picture's width plus height costs, per line: as in packing, a picture with more lines may spread a little to keep them short. */
export const SIZE = 0.15;

/**
 * How much each px the picture is taller than square, or wider than 16:9,
 * costs, per line: three times what a px of size does, so a picture in
 * that range wins over one a little smaller outside it. A picture is only
 * taller than square in the end when every picture drawn was, as when the
 * reading order forces it.
 */
const SHAPE = 0.45;

/**
 * How much each px a busy gap is short of the room its lines need costs:
 * lines bunched in a gap are hard to tell apart, so a picture with room for
 * them may be a little bigger.
 */
const CRAMPED = 20;

/** How much a crossing costs, and a bend, as px of line. */
const CROSSING = 200;
const BEND = 30;

/** The cost of a drawn picture, the whole picture drawn round it in `frame`. */
export function sceneCost(scene: Scene<unknown, unknown, unknown>, frame: Frame): number {
  const routes = scene.lines.map(({ points }) => points);
  const weight = Math.max(1, routes.length);
  const picture = pictureSize(scene.width, scene.height, frame);
  const length = routes.reduce((sum, route) => sum + routeLength(route), 0);
  const bends = routes.reduce((sum, route) => sum + Math.max(0, route.length - 2), 0);
  return weight * (SIZE * (picture.width + picture.height) + SHAPE * offShape(picture.width, picture.height)) + length + CROSSING * crossings(routes) + BEND * bends;
}

/** What a drawing's busy gaps cost: how much room they're short of, in all. */
export function crampedCost(busy: readonly Room[]): number {
  return CRAMPED * busy.reduce((sum, room) => sum + room.size, 0);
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
