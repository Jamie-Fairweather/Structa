/**
 * Scores how well Structa lays diagrams out, so a layout change can be judged
 * by numbers as well as by eye. It draws every file in scripts/layout-fixtures/
 * (large diagrams, each with areas drawn both as tags and as boxes) and every
 * example, with the built structa.mjs run with node, then measures each SVG:
 * its size, how much of it cards fill, how long and bent its lines are, how
 * far out of their way they go, how often they cross or run through cards,
 * and how often labels overlap. It also times how long each one takes to
 * draw, which is almost all layout.
 *
 * The SVGs are left in dist/layout-score/ for looking at. `--save <file>`
 * writes the scores as JSON; `--compare <file>` shows each score beside the
 * saved one. Times are only shown: they vary from run to run, so they're
 * neither saved nor compared.
 *
 * Run with: bun run layout-score [--save before.json] [--compare before.json]
 * (it builds the skill folder first)
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { DOMParser, type Document, type Element } from "@xmldom/xmldom";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const structa = join(root, "dist", "structa", "structa.mjs");
const fixturesDir = join(root, "scripts", "layout-fixtures");
const examplesDir = join(root, "examples");
const outDir = join(root, "dist", "layout-score");

/** The least a line's shortest route is taken to be when measuring its detour, in px: about two gaps between cards. */
const SHORTEST_FLOOR = 100;

/**
 * Run by node with a diagram's JSON file, the SVG file to write and the
 * built structa.mjs: draws the diagram as the command line does with
 * `--no-embed-fonts`, and prints how long `render()` took, in ms. Each
 * diagram gets a fresh node, as each run of the tool does, so the time
 * includes loading ELK but not starting node or loading structa.mjs.
 * structa.mjs comes last: as node's first argument it would also run its
 * command line.
 */
const DRAW = `
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const [json, svg, structa] = process.argv.slice(-3);
const { render } = await import(pathToFileURL(structa).href);
const input = readFileSync(json, "utf8");
const start = performance.now();
let result;
try {
  result = await render(input, { embedFonts: false });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const ms = performance.now() - start;
writeFileSync(svg, result.svg);
process.stdout.write(String(ms));
`;

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One straight run of a line's route. */
interface Segment {
  readonly a: Point;
  readonly b: Point;
}

/** What's measured of one drawn diagram. Lower is better, except `fill` and `areaFill`. */
interface Score {
  readonly width: number;
  readonly height: number;
  /** How much of the picture the cards cover, in %. */
  readonly fill: number;
  /** How much of the area boxes their cards cover, in %; absent without boxes. */
  readonly areaFill?: number;
  /** All lines' lengths together, in px. */
  readonly lineLength: number;
  readonly longestLine: number;
  /**
   * The worst detour: of every line between two cards, the most times
   * longer it is than the shortest right-angle route between its two ends,
   * leaving cards out of the way (see `detours`). 1 when every line takes a
   * shortest route.
   */
  readonly detour: number;
  /** The most any one line between two cards is longer than that shortest route, in px. */
  readonly worstExtra: number;
  /** How much longer all lines between two cards are in all than their shortest routes, in px. */
  readonly extraLength: number;
  /** Corners in the lines' routes, each drawn rounded. */
  readonly bends: number;
  /** Places where two lines cross. */
  readonly crossings: number;
  /** Lines that run through a card they don't join, counted once per line and card. */
  readonly throughCards: number;
  /** Line-label pills that overlap another pill or a card. */
  readonly labelOverlaps: number;
  /** How far a line's label is from the nearer card the line joins, on average, in px: how easily a reader matches it to its line. */
  readonly labelDistance: number;
}

const COLUMNS: readonly { readonly key: keyof Score; readonly title: string; readonly higherIsBetter?: true }[] = [
  { key: "width", title: "width" },
  { key: "height", title: "height" },
  { key: "fill", title: "fill %", higherIsBetter: true },
  { key: "areaFill", title: "area fill %", higherIsBetter: true },
  { key: "lineLength", title: "line length" },
  { key: "longestLine", title: "longest line" },
  { key: "detour", title: "detour" },
  { key: "worstExtra", title: "worst extra" },
  { key: "extraLength", title: "extra length" },
  { key: "bends", title: "bends" },
  { key: "crossings", title: "crossings" },
  { key: "throughCards", title: "through cards" },
  { key: "labelOverlaps", title: "label overlaps" },
  { key: "labelDistance", title: "label distance" },
];

const args = process.argv.slice(2);
const save = flag("--save");
const compare = flag("--compare");
const before = compare === undefined ? undefined : (JSON.parse(readFileSync(compare, "utf8")) as Record<string, Score>);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const scores: Record<string, Score> = {};
/** How long each diagram took to draw, in ms. */
const times: Record<string, number> = {};
const failures: string[] = [];
for (const { name, input } of diagrams()) {
  const drawn = draw(name, input);
  if ("failed" in drawn) {
    failures.push(`${name}: ${drawn.failed}`);
    continue;
  }
  scores[name] = score(parse(drawn.svg));
  times[name] = drawn.ms;
}

console.log(table(scores, times, before));
if (failures.length > 0) console.log(`\ncan't draw:\n${failures.map((failure) => `- ${failure}`).join("\n")}`);
if (save !== undefined) {
  writeFileSync(save, `${JSON.stringify(scores, null, 2)}\n`);
  console.log(`\nsaved the scores to ${save}`);
}
console.log(`\nthe pictures are in ${relative(root, outDir)}`);

function flag(name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

/** Every diagram to score: each fixture, both ways when it has areas, then each example as it is. */
function diagrams(): { name: string; input: Record<string, unknown> }[] {
  const read = (dir: string) =>
    readdirSync(dir)
      .filter((file) => file.endsWith(".json"))
      .sort()
      .map((file) => ({ name: file.slice(0, -".json".length), input: JSON.parse(readFileSync(join(dir, file), "utf8")) as Record<string, unknown> }));
  const fixtures = read(fixturesDir).flatMap(({ name, input }) =>
    Array.isArray(input.areas) && input.areas.length > 0
      ? [
          { name: `${name} (tags)`, input: { ...input, groupAreas: false } },
          { name: `${name} (boxes)`, input: { ...input, groupAreas: true } },
        ]
      : [{ name, input }],
  );
  return [...fixtures, ...read(examplesDir).map(({ name, input }) => ({ name: `examples/${name}`, input }))];
}

/** Draws one diagram as an SVG with the built tool, and returns the SVG and how long it took, or why it couldn't. */
function draw(name: string, input: Record<string, unknown>): { svg: string; ms: number } | { failed: string } {
  const base = name.replace(/[^a-z0-9-]+/gi, "-").replace(/-+$/, "");
  const json = join(outDir, `${base}.json`);
  const svg = join(outDir, `${base}.svg`);
  writeFileSync(json, JSON.stringify(input));
  const result = spawnSync("node", ["--input-type=module", "-e", DRAW, json, svg, structa], { encoding: "utf8" });
  if (result.error || result.status !== 0) return { failed: result.error?.message ?? result.stderr.trim() };
  return { svg: readFileSync(svg, "utf8"), ms: Math.round(Number(result.stdout)) };
}

function parse(svg: string): Document {
  return new DOMParser().parseFromString(svg, "image/svg+xml");
}

function score(doc: Document): Score {
  const svg = doc.documentElement!;
  const width = Number(svg.getAttribute("width"));
  const height = Number(svg.getAttribute("height"));
  const cards = byClass(doc, "card").map((card) => ({ id: card.getAttribute("data-id")!, box: outlineBox(card) }));
  const lines = byClass(doc, "line").map((line) => ({
    id: line.getAttribute("data-id"),
    from: line.getAttribute("data-from"),
    to: line.getAttribute("data-to"),
    route: routeOf(line),
    corners: (firstPath(line).match(/Q/g) ?? []).length,
  }));
  const labels = byClass(doc, "line-label").map((label) => ({ line: label.getAttribute("data-line"), box: rectBox(label.getElementsByTagName("rect")[0]!) }));
  const pills = labels.map((label) => label.box);
  const boxOf = new Map(cards.map((card) => [card.id, card.box]));
  const labelDistances = labels.map(({ line: id, box }) => {
    const line = lines.find((l) => l.id === id)!;
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    return Math.min(...[line.from, line.to].map((card) => distanceToBox(centre, boxOf.get(card ?? "")!)));
  });
  const areaBoxes = allElements(doc)
    .filter((el) => el.getAttribute("class") === "area-box")
    .map(rectBox);

  const cardArea = cards.reduce((sum, card) => sum + card.box.width * card.box.height, 0);
  const lengths = lines.map((line) => segmentsOf(line.route).reduce((sum, s) => sum + Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y), 0));
  const detoured = detours(lines, lengths);
  const areaFill =
    areaBoxes.length === 0
      ? undefined
      : percent(
          areaBoxes.reduce((sum, area) => sum + cards.filter((card) => inside(card.box, area)).reduce((s, card) => s + card.box.width * card.box.height, 0), 0),
          areaBoxes.reduce((sum, area) => sum + area.width * area.height, 0),
        );

  let crossings = 0;
  lines.forEach((a, i) => {
    for (const b of lines.slice(i + 1)) {
      for (const s of segmentsOf(a.route)) for (const t of segmentsOf(b.route)) if (cross(s, t)) crossings++;
    }
  });
  const throughCards = lines.reduce(
    (sum, line) =>
      sum + cards.filter((card) => card.id !== line.from && card.id !== line.to && segmentsOf(line.route).some((s) => through(s, card.box))).length,
    0,
  );
  const labelOverlaps = pills.filter(
    (pill, i) => pills.some((other, j) => j !== i && overlaps(pill, other)) || cards.some((card) => overlaps(pill, card.box)),
  ).length;

  return {
    width,
    height,
    fill: percent(cardArea, width * height),
    ...(areaFill === undefined ? {} : { areaFill }),
    lineLength: Math.round(lengths.reduce((sum, n) => sum + n, 0)),
    longestLine: Math.round(Math.max(0, ...lengths)),
    ...detoured,
    bends: lines.reduce((sum, line) => sum + line.corners, 0),
    crossings,
    throughCards,
    labelOverlaps,
    labelDistance: Math.round(labelDistances.reduce((sum, n) => sum + n, 0) / Math.max(1, labelDistances.length)),
  };
}

/**
 * How far out of their way lines go. A line's shortest route is the
 * shortest right-angle route between its two ends, as if no card stood in
 * the way: how far apart they are across plus how far down, but never less
 * than SHORTEST_FLOOR, so a line between two cards close together isn't
 * counted as a big detour for the few steps it takes to turn. A line from a
 * card to itself must loop out and back, so it isn't counted.
 */
function detours(lines: readonly { from: string | null; to: string | null; route: readonly Point[] }[], lengths: readonly number[]): Pick<Score, "detour" | "worstExtra" | "extraLength"> {
  const measured = lines.flatMap((line, i) => {
    if (line.from === line.to || line.route.length < 2) return [];
    const [a, b] = [line.route[0]!, line.route.at(-1)!];
    const shortest = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    return [{ ratio: lengths[i]! / Math.max(shortest, SHORTEST_FLOOR), extra: Math.max(0, lengths[i]! - shortest) }];
  });
  return {
    detour: Math.round(10 * Math.max(1, ...measured.map((m) => m.ratio))) / 10,
    worstExtra: Math.round(Math.max(0, ...measured.map((m) => m.extra))),
    extraLength: Math.round(measured.reduce((sum, m) => sum + m.extra, 0)),
  };
}

/** How far a point is from a box: 0 inside it. */
function distanceToBox(p: Point, box: Box): number {
  const dx = Math.max(box.x - p.x, 0, p.x - (box.x + box.width));
  const dy = Math.max(box.y - p.y, 0, p.y - (box.y + box.height));
  return Math.hypot(dx, dy);
}

function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((1000 * part) / whole) / 10;
}

function allElements(doc: Document): Element[] {
  return Array.from(doc.getElementsByTagName("*"));
}

function byClass(doc: Document, className: string): Element[] {
  return allElements(doc).filter((el) => el.getAttribute("class") === className);
}

function rectBox(rect: Element): Box {
  const num = (name: string) => Number(rect.getAttribute(name));
  return { x: num("x"), y: num("y"), width: num("width"), height: num("height") };
}

/** The box round a card's outline: a rect, or a closed path of straight runs. */
function outlineBox(card: Element): Box {
  const outline = Array.from(card.getElementsByTagName("*")).find((el) => el.getAttribute("class") === "outline")!;
  if (outline.localName === "rect") return rectBox(outline);
  const points = numbersIn(outline.getAttribute("d") ?? "");
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/**
 * A line's route as the corners of straight runs: its first path's points.
 * Each rounded corner is a Q whose control point is the corner itself, so
 * taking every point gives the route squared off.
 */
function routeOf(line: Element): Point[] {
  return numbersIn(firstPath(line));
}

/** The path data of a line's route, its first path. */
function firstPath(line: Element): string {
  return line.getElementsByTagName("path")[0]!.getAttribute("d") ?? "";
}

function numbersIn(d: string): Point[] {
  const numbers = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const points: Point[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: numbers[i]!, y: numbers[i + 1]! });
  return points;
}

function segmentsOf(route: readonly Point[]): Segment[] {
  return route.slice(1).map((b, i) => ({ a: route[i]!, b }));
}

/** Whether two runs cross: one level, one upright, meeting inside both, not at an end of either. */
function cross(s: Segment, t: Segment): boolean {
  const level = (u: Segment) => Math.abs(u.a.y - u.b.y) < 0.5;
  const upright = (u: Segment) => Math.abs(u.a.x - u.b.x) < 0.5;
  const [h, v] = level(s) && upright(t) ? [s, t] : level(t) && upright(s) ? [t, s] : [undefined, undefined];
  if (!h || !v) return false;
  const within = (n: number, p: number, q: number) => n > Math.min(p, q) + 0.5 && n < Math.max(p, q) - 0.5;
  return within(v.a.x, h.a.x, h.b.x) && within(h.a.y, v.a.y, v.b.y);
}

/** Whether a run passes through the inside of a box, more than a pixel in. */
function through(s: Segment, box: Box): boolean {
  const inner = { x: box.x + 1, y: box.y + 1, width: box.width - 2, height: box.height - 2 };
  const run = { x: Math.min(s.a.x, s.b.x), y: Math.min(s.a.y, s.b.y), width: Math.abs(s.b.x - s.a.x), height: Math.abs(s.b.y - s.a.y) };
  return run.x < inner.x + inner.width && inner.x < run.x + run.width && run.y < inner.y + inner.height && inner.y < run.y + run.height;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function inside(inner: Box, outer: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/**
 * The scores as a Markdown table, with how long each diagram took to draw;
 * beside each saved score, when given, how it changed.
 */
function table(scores: Record<string, Score>, times: Record<string, number>, saved: Record<string, Score> | undefined): string {
  const cell = (name: string, column: (typeof COLUMNS)[number]) => {
    const now = scores[name]![column.key];
    if (now === undefined) return "";
    const was = saved?.[name]?.[column.key];
    if (was === undefined || was === now) return String(now);
    const better = column.higherIsBetter ? now > was : now < was;
    return `${now} (was ${was}, ${better ? "better" : "worse"})`;
  };
  const header = `| diagram | ${COLUMNS.map((c) => c.title).join(" | ")} | time ms |`;
  const rule = `| --- | ${COLUMNS.map(() => "---").join(" | ")} | --- |`;
  const rows = Object.keys(scores).map((name) => `| ${name} | ${COLUMNS.map((c) => cell(name, c)).join(" | ")} | ${times[name]} |`);
  return [header, rule, ...rows].join("\n");
}
