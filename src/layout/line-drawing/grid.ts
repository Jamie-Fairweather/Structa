/**
 * The routing grid: points `step` px apart over the whole picture and a
 * margin round it, where lines may run, bend and cross. Points too near a
 * card are blocked; points near one cost a little more to run through; and
 * each point counts the lines already through it, level and upright, so
 * later lines keep off them, and notes their lanes, so that no line runs
 * along one of another status.
 */
import type { Box, Point } from "../../geometry";
import type { Status } from "../../input";
import { CARD_CLEARANCE } from "../spacing";

/** How far from the cards the grid reaches: room for lines round the outside, and for loops. */
const MARGIN = 96;

/** How near a card a line costs more to run. */
const HUG_DISTANCE = 24;

/** How near an area box's edge a line costs as much more to run as near a card. */
const EDGE_DISTANCE = 8;

/** The most points in a grid: a picture too big for that gets a coarser grid. */
const MOST_POINTS = 1_000_000;

/** The fine grid's spacing. */
export const STEP = 8;

/** The four ways a line can run, by number, as searches store them. */
export const DOWN = 0;
export const RIGHT = 1;
export const UP = 2;
export const LEFT = 3;
export type Dir = typeof DOWN | typeof RIGHT | typeof UP | typeof LEFT;

/** How far each way moves, a step at a time. */
export const DX = [0, 1, 0, -1] as const;
export const DY = [1, 0, -1, 0] as const;

/** The way back. */
export function reverse(dir: Dir): Dir {
  return ((dir + 2) % 4) as Dir;
}

/** Each status's lane, one bit. A line with no status is drawn as unchanged, so it's in that lane. */
const LANES: Readonly<Record<Status, number>> = { new: 1, changed: 2, removed: 4, unchanged: 8 };

/**
 * The lane of a line of `status`. Lines in different lanes are drawn in
 * different colours, so they never run along one stretch, where their
 * colours would blend into one line; they may cross.
 */
export function laneOf(status: Status | undefined): number {
  return LANES[status ?? "unchanged"];
}

export class Grid {
  /** How far apart the grid's points are: STEP, or more for a picture too big for that. Its lines are this far apart from 0. */
  readonly step: number;
  readonly x0: number;
  readonly y0: number;
  readonly columns: number;
  readonly rows: number;
  /** 1 where a point is too near a card for a line to pass. */
  readonly blocked: Uint8Array;
  /** 1 where a point is near a card. */
  readonly hug: Uint8Array;
  /** How many lines run through each point level, and upright. */
  readonly level: Uint16Array;
  readonly upright: Uint16Array;
  /** The lanes of the lines running through each point level, and upright, as bits. */
  readonly levelLanes: Uint8Array;
  readonly uprightLanes: Uint8Array;

  /**
   * A grid over `boxes`, reaching MARGIN past them, and `extra` further, a
   * multiple of 64 px so its points stay where they'd be without, with every
   * point in or on the edge of each of `keepOut` blocked too, such as the
   * room round an area's name; and the points on or by the edges of
   * `outlines`, such as areas' boxes, costing as much to run through as
   * points near a card, so lines cross those edges rather than run along
   * them.
   */
  constructor(boxes: readonly Box[], extra = 0, keepOut: readonly Box[] = [], outlines: readonly Box[] = []) {
    const margin = MARGIN + extra;
    const left = Math.min(...boxes.map((b) => b.x)) - margin;
    const top = Math.min(...boxes.map((b) => b.y)) - margin;
    const right = Math.max(...boxes.map((b) => b.x + b.width)) + margin;
    const bottom = Math.max(...boxes.map((b) => b.y + b.height)) + margin;
    let step = STEP;
    while (((right - left) / step + 1) * ((bottom - top) / step + 1) > MOST_POINTS) step *= 2;
    this.step = step;
    this.x0 = Math.floor(left / step) * step;
    this.y0 = Math.floor(top / step) * step;
    this.columns = Math.ceil((right - this.x0) / step) + 1;
    this.rows = Math.ceil((bottom - this.y0) / step) + 1;
    const size = this.columns * this.rows;
    this.blocked = new Uint8Array(size);
    this.hug = new Uint8Array(size);
    this.level = new Uint16Array(size);
    this.upright = new Uint16Array(size);
    this.levelLanes = new Uint8Array(size);
    this.uprightLanes = new Uint8Array(size);
    for (const box of boxes) {
      this.fill(this.hug, box, HUG_DISTANCE);
      this.fill(this.blocked, box, CARD_CLEARANCE);
    }
    for (const box of keepOut) this.fillClosed(this.blocked, box);
    for (const { x, y, width, height } of outlines) {
      const by = EDGE_DISTANCE;
      for (const edge of [
        { x: x - by, y: y - by, width: width + 2 * by, height: 2 * by },
        { x: x - by, y: y + height - by, width: width + 2 * by, height: 2 * by },
        { x: x - by, y: y - by, width: 2 * by, height: height + 2 * by },
        { x: x + width - by, y: y - by, width: 2 * by, height: height + 2 * by },
      ]) {
        this.fillClosed(this.hug, edge);
      }
    }
  }

  /** Sets every grid point in `box` or on its edge. */
  private fillClosed(cells: Uint8Array, box: Box): void {
    const { step } = this;
    const [i0, i1] = [Math.max(0, Math.ceil((box.x - this.x0) / step - 1e-9)), Math.min(this.columns - 1, Math.floor((box.x + box.width - this.x0) / step + 1e-9))];
    const [j0, j1] = [Math.max(0, Math.ceil((box.y - this.y0) / step - 1e-9)), Math.min(this.rows - 1, Math.floor((box.y + box.height - this.y0) / step + 1e-9))];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cells[this.cell(i, j)] = 1;
  }

  /** The grid point at column `i`, row `j`. */
  cell(i: number, j: number): number {
    return j * this.columns + i;
  }

  column(cell: number): number {
    return cell % this.columns;
  }

  row(cell: number): number {
    return Math.floor(cell / this.columns);
  }

  /** Where a grid point is. */
  pointOf(cell: number): Point {
    return { x: this.x0 + this.column(cell) * this.step, y: this.y0 + this.row(cell) * this.step };
  }

  /** The column at or just before `x`, and the row at or just before `y`. */
  columnAt(x: number): number {
    return Math.floor((x - this.x0) / this.step + 1e-9);
  }

  rowAt(y: number): number {
    return Math.floor((y - this.y0) / this.step + 1e-9);
  }

  /** The grid point nearest `p`, or none off the grid. */
  cellAt(p: Point): number | undefined {
    const i = Math.round((p.x - this.x0) / this.step);
    const j = Math.round((p.y - this.y0) / this.step);
    return this.inside(i, j) ? this.cell(i, j) : undefined;
  }

  inside(i: number, j: number): boolean {
    return i >= 0 && j >= 0 && i < this.columns && j < this.rows;
  }

  /** The way from a grid point to the one next to it. */
  wayTo(from: number, to: number): Dir {
    const d = to - from;
    return d === 1 ? RIGHT : d === -1 ? LEFT : d > 0 ? DOWN : UP;
  }

  /** Whether a line in `lane` may run through a grid point, level or upright: no line in another lane runs through it that way. */
  inLane(cell: number, level: boolean, lane: number): boolean {
    return ((level ? this.levelLanes : this.uprightLanes)[cell]! & ~lane) === 0;
  }

  /**
   * Keeps grid points for lines in `lane`, level or upright: lines in other
   * lanes may cross them but never run along them that way. No line is
   * counted through them, so what running through them costs is unchanged.
   */
  holdLane(cells: readonly number[], level: boolean, lane: number): void {
    for (const cell of cells) (level ? this.levelLanes : this.uprightLanes)[cell]! |= lane;
  }

  /**
   * Counts a line in `lane` through every grid point along `points`, a
   * route of level and upright runs along grid lines, each point the way the
   * line runs through it: both ways at a bend. Points off the grid lines,
   * such as a route's ends on its cards, are passed over.
   */
  markRoute(points: readonly Point[], lane: number): void {
    for (let k = 1; k < points.length; k++) {
      const [a, b] = [points[k - 1]!, points[k]!];
      const level = a.y === b.y;
      const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      const steps = Math.floor(length / this.step + 1e-9);
      for (let s = 0; s <= steps; s++) {
        const t = length === 0 ? 0 : (s * this.step) / length;
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const cell = this.exactCell(p);
        if (cell === undefined) continue;
        (level ? this.level : this.upright)[cell]!++;
        (level ? this.levelLanes : this.uprightLanes)[cell]! |= lane;
      }
    }
  }

  /**
   * Every grid point a route of level and upright runs, `points`, passes
   * through, even along a run that starts off a grid point, as one does at
   * its card.
   */
  cellsAlong(points: readonly Point[]): number[] {
    const cells: number[] = [];
    const { step, x0, y0 } = this;
    for (let k = 1; k < points.length; k++) {
      const [a, b] = [points[k - 1]!, points[k]!];
      const level = a.y === b.y;
      const [fixed, from, to, origin, other] = level ? [a.y, a.x, b.x, x0, y0] : [a.x, a.y, b.y, y0, x0];
      const line = (fixed - other) / step;
      if (Math.abs(line - Math.round(line)) > 1e-6) continue;
      const first = Math.ceil((Math.min(from, to) - origin) / step - 1e-9);
      const last = Math.floor((Math.max(from, to) - origin) / step + 1e-9);
      for (let n = first; n <= last; n++) {
        const [i, j] = level ? [n, Math.round(line)] : [Math.round(line), n];
        if (this.inside(i, j)) cells.push(this.cell(i, j));
      }
    }
    return cells;
  }

  /** The grid point exactly at `p`, or none when `p` isn't on one. */
  private exactCell(p: Point): number | undefined {
    const i = (p.x - this.x0) / this.step;
    const j = (p.y - this.y0) / this.step;
    if (Math.abs(i - Math.round(i)) > 1e-6 || Math.abs(j - Math.round(j)) > 1e-6) return undefined;
    return this.inside(Math.round(i), Math.round(j)) ? this.cell(Math.round(i), Math.round(j)) : undefined;
  }

  /** Sets every grid point strictly within `by` of `box`. */
  private fill(cells: Uint8Array, box: Box, by: number): void {
    const i0 = Math.max(0, Math.floor((box.x - by - this.x0) / this.step) + 1);
    const i1 = Math.min(this.columns - 1, Math.ceil((box.x + box.width + by - this.x0) / this.step) - 1);
    const j0 = Math.max(0, Math.floor((box.y - by - this.y0) / this.step) + 1);
    const j1 = Math.min(this.rows - 1, Math.ceil((box.y + box.height + by - this.y0) / this.step) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cells[this.cell(i, j)] = 1;
  }
}
