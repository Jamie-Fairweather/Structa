/**
 * ELK watched at its loader, the one place a test may fake it: the real
 * engine, wrapped so that it remembers where it put the cards of the last
 * diagram it laid out, and the layer each card was asked to go in. A test
 * file that needs it mocks the loader with it:
 *
 *     vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));
 *
 * A picture's own ELK layout can be noted as it's drawn, for checks made
 * later, such as which lines ELK ran with the flow (see `rememberElkLayout`
 * and the reading-order hard rule). It imports nothing from Structa itself,
 * so the mock can load it first.
 *
 * The last layout isn't always the picture's own: when the layout's second
 * go lays the diagram out again with ELK and its picture still breaks a
 * hard rule, `layout()` gives the first go's picture, drawn from ELK's
 * first layout. Then the reading-order rule reads that picture against
 * ELK's second layout, but only for a picture that already breaks another
 * hard rule (see `elkRuns`).
 */
import type { ELK, ElkNode } from "elkjs/lib/elk-api";

/** A box, as ELK places a card. */
export interface ElkBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What ELK placed in a layout: every card, by its place in the list, and every area's box. */
export interface ElkLayout {
  readonly cards: readonly ElkBox[];
  readonly areas: readonly ElkBox[];
}

/** What ELK last laid out, and the layers its cards were asked for: none until it's laid one out. */
const last: { layout?: ElkLayout; layers?: readonly (string | undefined)[] } = {};

/** How many layouts ELK has done (see `elkRuns`). */
let runs = 0;

/** ELK's option for the layer a card must go in: FIRST or LAST, at either end of the flow. */
const LAYER = "elk.layered.layering.layerConstraint";

/** The loader's module, with ELK wrapped to remember where each layout puts its cards and areas. */
export function watchedElk(real: { createElk: () => ELK }): { createElk: () => ELK } {
  return {
    createElk: (): ELK => {
      const elk = real.createElk();
      return {
        ...elk,
        layout: async (graph, args) => {
          const layers: (string | undefined)[] = [];
          visitCards(graph, (node, c) => (layers[c] = node.layoutOptions?.[LAYER]));
          last.layers = layers;
          runs++;
          const result = await elk.layout(graph, args);
          last.layout = layoutOf(result);
          return result;
        },
      } as ELK;
    },
  };
}

/** How many layouts ELK has done so far: a picture takes one, or more when it's laid out again. */
export function elkRuns(): number {
  return runs;
}

/** Where ELK placed every card and area's box in its last layout, the cards in the order they're drawn. */
export function elkLayout(): ElkLayout {
  if (!last.layout) throw new Error("ELK hasn't laid anything out: mock src/layout/elk with watchedElk in this test file");
  return last.layout;
}

/** ELK's layout for each picture drawn from it, as `rememberElkLayout` notes it. */
const layoutOfPicture = new WeakMap<object, ElkLayout>();

/**
 * Notes ELK's last layout as `picture`'s: call it as soon as the picture is
 * drawn, before anything else is, so a check made later, after other
 * pictures were drawn, still reads this one's (see `elkLayoutOf`). Does
 * nothing when ELK isn't watched.
 */
export function rememberElkLayout(picture: object): void {
  if (last.layout) layoutOfPicture.set(picture, last.layout);
}

/** ELK's layout for a picture noted with `rememberElkLayout`. */
export function elkLayoutOf(picture: object): ElkLayout {
  const layout = layoutOfPicture.get(picture);
  if (!layout) throw new Error("no ELK layout noted for this picture: mock src/layout/elk with watchedElk in this test file, and draw it with hardRulesDoc or packed");
  return layout;
}

/**
 * The layer each card was asked to go in, in ELK's last layout, the cards
 * in the order they're drawn: "FIRST", "LAST", or none when ELK was free to
 * choose.
 */
export function elkLayers(): readonly (string | undefined)[] {
  if (!last.layers) throw new Error("ELK hasn't laid anything out: mock src/layout/elk with watchedElk in this test file");
  return last.layers;
}

/**
 * Every card's and area's box in ELK's result, every position relative to
 * the root, as Structa asks ELK for them.
 */
function layoutOf(root: ElkNode): ElkLayout {
  const cards: ElkBox[] = [];
  const areas: ElkBox[] = [];
  const box = (node: ElkNode): ElkBox => ({ x: node.x!, y: node.y!, width: node.width!, height: node.height! });
  visitCards(root, (node, c) => (cards[c] = box(node)), (node, a) => (areas[a] = box(node)));
  return { cards, areas };
}

/**
 * Visits every card in an ELK graph, and every area, with its place in the
 * list. Cards are the nodes named n0, n1, …, and areas a0, a1, …, at any
 * depth inside the areas' boxes.
 */
function visitCards(node: ElkNode, card: (node: ElkNode, c: number) => void, area?: (node: ElkNode, a: number) => void): void {
  for (const child of node.children ?? []) {
    const [, kind, place] = /^([na])(\d+)$/.exec(child.id) ?? [];
    if (kind === "n") card(child, Number(place));
    if (kind === "a") area?.(child, Number(place));
    visitCards(child, card, area);
  }
}
