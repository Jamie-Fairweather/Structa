import { parseDiagram, type DiagramType } from "./diagrams";
import { StructaError, type Problem } from "./errors";
import { fieldPath, parseTheme, SIDES, type DiagramEdge, type DiagramModel, type DiagramNode, type Place } from "./input";
import { layout, type NextTo } from "./layout";
import { paint, type Drawing } from "./painter";
import { DEFAULT_SCALE, rasterise, SCALES, type Scale } from "./raster";
import { buildAreaBoxes, buildCards, buildConnector, buildHeader, buildLegend, linePorts } from "./shapes";
import { customTheme, getTheme, THEME_NAMES, type Theme, type ThemeName } from "./theme";

interface Outputs {
  svg: string;
  png: Uint8Array;
}

export type Format = keyof Outputs;

export interface RenderOptions<F extends Format = Format> {
  /** Which outputs to make, from one layout pass. Default: svg only. */
  readonly formats?: readonly F[];
  /**
   * The colour theme: a built-in theme's name, or a theme of your own, written
   * as a theme file is. Wins over the diagram's own `theme`. Default: light.
   */
  readonly theme?: ThemeName | object;
  /** Embed the font faces the SVG's text is drawn in. Default: true. SVG only. */
  readonly embedFonts?: boolean;
  /** How many PNG pixels to draw per SVG pixel: a whole number from 1 to 4. Default: 2. PNG only. */
  readonly scale?: number;
}

export type RenderResult<F extends Format = "svg"> = Pick<Outputs, F>;

/** Turns one diagram (a JSON string or an already-parsed object) into the requested outputs. */
export async function render<F extends Format = "svg">(
  input: string | object,
  options: RenderOptions<F> = {},
): Promise<RenderResult<F>> {
  const { formats, theme: chosen, embedFonts, scale } = readOptions(options);
  const parsed = parseDiagram(input);
  if (!parsed.ok) throw new StructaError("INVALID_INPUT", parsed.problems);
  const { drawing, theme } = await parsed.use((diagram, type) => draw(diagram, type, chosen)).catch((error: unknown) => {
    // Hints the stricter rules refuse may not fit: should the layout fail on them, or refuse a hint it found no room for (its only INVALID_INPUT), that refusal is the answer.
    const refused = error instanceof StructaError && (error.code === "LAYOUT_FAILED" || error.code === "INVALID_INPUT") ? parsed.strictProblems() : [];
    throw refused.length > 0 ? new StructaError("INVALID_INPUT", refused) : error;
  });

  const result: Partial<Outputs> = {};
  if (formats.includes("svg")) result.svg = paint(drawing, theme, { embedFonts });
  if (formats.includes("png")) {
    // The PNG is always drawn from the font-free SVG: the rasteriser gets the font files themselves.
    const plain = result.svg !== undefined && !embedFonts ? result.svg : paint(drawing, theme, { embedFonts: false });
    result.png = await rasterise(plain, scale);
  }
  return result as RenderResult<F>;
}

/**
 * Lays a diagram out and gets everything around it ready to paint, in the
 * theme chosen, or the diagram's own: its cards and lines are built the way
 * its type builds them, and laid out with its type's profile.
 */
async function draw<N extends DiagramNode, E extends DiagramEdge>(
  diagram: DiagramModel<string, N, E>,
  type: DiagramType<N, E>,
  chosen: Theme | undefined,
): Promise<{ drawing: Drawing; theme: Theme }> {
  const theme = chosen ?? getTheme(diagram.theme);
  const { nodes } = diagram;
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const unplaced = diagram.edges.map((edge, i) => {
    const from = index.get(edge.from)!;
    const to = index.get(edge.to)!;
    return { ...type.line(edge, nodes[from]!, nodes[to]!, theme.sizes), from, to, path: `edges[${i}]` };
  });
  // Notes, which only flowcharts have, are each joined by a connector to the shape they're about.
  const connectors = nodes.flatMap((node, i) => {
    const about = type.about?.(node);
    if (about === undefined) return [];
    const to = index.get(about)!;
    return [{ ...buildConnector(node, nodes[to]!), from: i, to, path: `nodes[${i}].about` }];
  });
  // Each card leaves room for the ends of the lines and connectors ELK puts on it, clear of its badge and tag.
  const cards = buildCards(diagram, type.card, theme.sizes, [...connectors, ...unplaced]).map((card, i) => ({
    ...card,
    path: `nodes[${i}]`,
    note: card.kind === "note",
    ...placeOf(nodes[i]!.place, index),
  }));
  // Lines whose ends attach at fixed points, as a relationship's do at its tables' columns and headers, get their ports.
  const lines = unplaced.map((line) => {
    const ports = line.columns ? linePorts(cards[line.from]!, cards[line.to]!, line.columns, theme.sizes) : undefined;
    return { ...line, ...(ports ? { ports } : {}) };
  });
  // Area boxes only when asked for: otherwise the areas don't affect the layout at all.
  const areaIndex = new Map(diagram.areas.map((area, i) => [area.id, i]));
  const areas = diagram.groupAreas
    ? buildAreaBoxes(diagram.areas, theme.sizes).map((box) => ({ ...box, path: `areas[${areaIndex.get(box.id)}]` }))
    : [];
  const header = buildHeader(diagram.title, diagram.description, theme.sizes);
  // The picture's padding all round and its title above the scene, so the layout can judge the whole picture's shape.
  const { canvasPadding: pad, sectionGap } = theme.sizes;
  const frame = { width: 2 * pad, height: 2 * pad + (header ? header.height + sectionGap : 0), least: header?.width ?? 0 };
  const scene = await layout({ cards, lines: [...connectors, ...lines], areas }, type.profile, diagram.direction, frame);
  // Every card's status, its rows' (taken from the card included) and every line's.
  const statuses = [...cards.flatMap((card) => [card.status, ...card.rows.map((row) => row.status)]), ...lines.map((line) => line.status)];
  // The areas named in the drawing: each box names its area, and each tag only its card's own.
  const tagged = new Set(cards.map((card) => card.area));
  const named = diagram.groupAreas ? diagram.areas : diagram.areas.filter((area) => tagged.has(area.id));
  // The legend wraps to the diagram's width, or to the title's widest when that's wider, so it never widens the image.
  const legendWidth = Math.max(scene.width, theme.sizes.header.maxWidth);
  const legend = diagram.legend ? buildLegend(statuses, named, legendWidth, theme.sizes) : undefined;
  return { drawing: { scene, header, legend }, theme };
}

/**
 * A node's place, as layout takes it: the edge it's placed at, or the card
 * it's placed next to, by that card's place in the list of nodes, `index`
 * giving each id's. Validation made sure an object names exactly one side,
 * and a node that's there.
 */
function placeOf(place: DiagramNode["place"], index: ReadonlyMap<string, number>): { place?: Place; nextTo?: NextTo } {
  if (place === undefined) return {};
  if (typeof place === "string") return { place };
  const side = SIDES.find((s) => place[s] !== undefined)!;
  return { nextTo: { side, of: index.get(place[side]!)! } };
}

interface CheckedOptions {
  formats: readonly Format[];
  theme: Theme | undefined;
  embedFonts: boolean;
  scale: Scale;
}

/** Every option render() takes, in the order their problems are reported. */
const OPTION_NAMES: readonly (keyof RenderOptions)[] = ["formats", "theme", "embedFonts", "scale"];

/**
 * The options, checked. Every problem with them is reported at once, as
 * INVALID_OPTIONS: unknown options first, sorted by name as the input's
 * unknown fields are, so a typo never quietly falls back to a default.
 */
function readOptions(options: unknown): CheckedOptions {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    const hint = 'write them as {"theme": "dark"}, for example';
    throw new StructaError("INVALID_OPTIONS", [{ path: "options", message: "must be an object", hint }]);
  }
  const asked = options as { readonly [name: string]: unknown };
  const problems: Problem[] = [];
  // Sorted by code units: plain-object key order isn't something to rely on. An option given as undefined is left out.
  const unknown = Object.keys(asked)
    .filter((name) => !OPTION_NAMES.includes(name as keyof RenderOptions) && asked[name] !== undefined)
    .sort();
  for (const name of unknown) {
    const hint = `allowed options: ${OPTION_NAMES.join(", ")}`;
    problems.push({ path: fieldPath("options", name), message: `unknown option ${JSON.stringify(name)}`, hint });
  }
  const formats = readFormats(asked.formats, problems);
  const theme = readTheme(asked.theme, problems);
  const embedFonts = readEmbedFonts(asked.embedFonts, problems);
  const scale = readScale(asked.scale, problems);
  if (problems.length > 0) throw new StructaError("INVALID_OPTIONS", problems);
  return { formats, theme, embedFonts, scale };
}

const FORMATS: readonly Format[] = ["svg", "png"];

function readFormats(formats: unknown, problems: Problem[]): readonly Format[] {
  if (formats === undefined) return ["svg"];
  const hint = 'use "svg", "png" or both';
  if (!Array.isArray(formats)) problems.push({ path: "options.formats", message: "must be a list of formats", hint });
  else if (formats.length === 0) problems.push({ path: "options.formats", message: "must list at least one format", hint });
  else {
    formats.forEach((format: unknown, i) => {
      if (FORMATS.includes(format as Format)) return;
      problems.push({ path: `options.formats[${i}]`, message: `${JSON.stringify(format)} is not a valid format`, hint });
    });
  }
  return Array.isArray(formats) ? FORMATS.filter((format) => formats.includes(format)) : [];
}

/**
 * The theme asked for, or undefined to use the diagram's own. A theme of your
 * own is checked as a theme file is, its problems found under options.theme.
 */
function readTheme(theme: unknown, problems: Problem[]): Theme | undefined {
  if (theme === undefined) return undefined;
  if (THEME_NAMES.includes(theme as ThemeName)) return getTheme(theme as ThemeName);
  if (typeof theme === "object" && theme !== null && !Array.isArray(theme)) {
    const checked = parseTheme(theme);
    if (checked.ok) return customTheme(checked.value);
    for (const problem of checked.problems) problems.push({ ...problem, path: themePath(problem.path) });
    return undefined;
  }
  const message = typeof theme === "string" ? `${JSON.stringify(theme)} is not a valid theme` : "must be a theme's name or a theme of your own";
  const names = THEME_NAMES.map((name) => JSON.stringify(name)).join(" or ");
  problems.push({ path: "options.theme", message, hint: `use ${names}, or an object written as a theme file is` });
  return undefined;
}

/** Where a problem in a theme given to render() is: `card.fill` is `options.theme.card.fill`. */
function themePath(path: string): string {
  if (path === "$") return "options.theme";
  return path.startsWith("[") ? `options.theme${path}` : `options.theme.${path}`;
}

/** Whether to embed the fonts: true when left out. */
function readEmbedFonts(embedFonts: unknown, problems: Problem[]): boolean {
  if (embedFonts === undefined || typeof embedFonts === "boolean") return embedFonts ?? true;
  problems.push({ path: "options.embedFonts", message: "must be true or false", hint: "leave it out to embed the fonts" });
  return true;
}

/** The PNG scale: DEFAULT_SCALE when left out. */
function readScale(scale: unknown, problems: Problem[]): Scale {
  if (scale === undefined) return DEFAULT_SCALE;
  if (SCALES.includes(scale as Scale)) return scale as Scale;
  const message = `must be a whole number from ${SCALES[0]} to ${SCALES.at(-1)}`;
  problems.push({ path: "options.scale", message, hint: `leave it out for ${DEFAULT_SCALE}` });
  return DEFAULT_SCALE;
}
