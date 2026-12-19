/**
 * ELK watched at its loader, the one place a test may fake it: the real
 * engine, wrapped so that it remembers where it put the cards of the last
 * diagram it laid out. A test file that needs it mocks the loader with it:
 *
 *     vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));
 *
 * It imports nothing from Structa itself, so the mock can load it first.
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

/** What ELK last laid out: none until it's laid one out. */
const last: { layout?: ElkLayout } = {};

/** The loader's module, with ELK wrapped to remember where each layout puts its cards and areas. */
export function watchedElk(real: { createElk: () => ELK }): { createElk: () => ELK } {
  return {
    createElk: (): ELK => {
      const elk = real.createElk();
      return {
        ...elk,
        layout: async (graph, args) => {
          const result = await elk.layout(graph, args);
          last.layout = layoutOf(result);
          return result;
        },
      } as ELK;
    },
  };
}

/** Where ELK placed every card and area's box in its last layout, the cards in the order they're drawn. */
export function elkLayout(): ElkLayout {
  if (!last.layout) throw new Error("ELK hasn't laid anything out: mock src/layout/elk with watchedElk in this test file");
  return last.layout;
}

/**
 * Every card's and area's box in ELK's result. Cards are the nodes named
 * n0, n1, …, by their place in the list, and areas a0, a1, …, at any depth
 * inside the areas' boxes, every position relative to the root, as Structa
 * asks ELK for them.
 */
function layoutOf(root: ElkNode): ElkLayout {
  const cards: ElkBox[] = [];
  const areas: ElkBox[] = [];
  const visit = (node: ElkNode) => {
    for (const child of node.children ?? []) {
      const [, kind, place] = /^([na])(\d+)$/.exec(child.id) ?? [];
      if (kind) (kind === "n" ? cards : areas)[Number(place)] = { x: child.x!, y: child.y!, width: child.width!, height: child.height! };
      visit(child);
    }
  };
  visit(root);
  return { cards, areas };
}
