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

/** What ELK last laid out: the box round all its cards and areas' boxes, as ELK placed them. None until it's laid one out. */
const last: { bounds?: ElkBox } = {};

/** The loader's module, with ELK wrapped to remember where each layout puts its cards and areas. */
export function watchedElk(real: { createElk: () => ELK }): { createElk: () => ELK } {
  return {
    createElk: (): ELK => {
      const elk = real.createElk();
      return {
        ...elk,
        layout: async (graph, args) => {
          const result = await elk.layout(graph, args);
          last.bounds = boundsOf(result);
          return result;
        },
      } as ELK;
    },
  };
}

/**
 * The box round every card and every area's box ELK placed in its last
 * layout: what ELK's own picture of the diagram holds, but for its lines.
 */
export function elkBounds(): ElkBox {
  if (!last.bounds) throw new Error("ELK hasn't laid anything out: mock src/layout/elk with watchedElk in this test file");
  return last.bounds;
}

/**
 * The box round every card and area in ELK's result. Cards are the nodes
 * named n0, n1, …, and areas a0, a1, …, at any depth inside the areas'
 * boxes, every position relative to the root, as Structa asks ELK for them.
 */
function boundsOf(root: ElkNode): ElkBox {
  const boxes: ElkBox[] = [];
  const visit = (node: ElkNode) => {
    for (const child of node.children ?? []) {
      if (/^[na]\d+$/.test(child.id)) boxes.push({ x: child.x!, y: child.y!, width: child.width!, height: child.height! });
      visit(child);
    }
  };
  visit(root);
  const [left, top] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
  return { x: left, y: top, width: Math.max(...boxes.map((b) => b.x + b.width)) - left, height: Math.max(...boxes.map((b) => b.y + b.height)) - top };
}
