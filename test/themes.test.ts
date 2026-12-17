import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { render } from "../src/index";
import { rejection } from "./helpers/errors";

/** A small change map: a changed card with a new and a removed row, and a new line. */
const shed = {
  type: "class",
  nodes: [
    {
      id: "shed",
      label: "Shed",
      status: "changed",
      methods: [
        { text: "lock(): void", status: "new" },
        { text: "oil(): void", status: "removed" },
      ],
    },
    { id: "tool", label: "Tool", status: "new" },
  ],
  edges: [{ from: "shed", to: "tool", kind: "association", label: "holds", status: "new" }],
};

async function svgOf(theme?: object | string, diagram: object = shed): Promise<string> {
  return (await render(diagram, { embedFonts: false, ...(theme === undefined ? {} : { theme: theme as never }) })).svg;
}

/** The SVG with its ids, which name the theme, made alike. */
function withoutIds(svg: string): string {
  return svg.replace(/structa-(grid|shadow)-[\w-]+/g, "$1");
}

describe("themes of your own", () => {
  it("draws the colours a theme gives in place of the built-in theme's, and keeps the rest", async () => {
    const svg = await svgOf({ extends: "dark", background: { color: "#102030" }, status: { new: { color: "#00ccaa", badgeFill: "#00ccaa" } } });
    const dark = await svgOf("dark");

    expect(svg).toContain('fill="#102030"');
    expect(svg).not.toContain("#0d1117");
    expect(svg).toContain('stroke="#00ccaa"');
    expect(svg).not.toContain("#3fb950");
    // Everything else is the dark theme's.
    expect(withoutIds(svg).replaceAll("#102030", "#0d1117").replaceAll("#00ccaa", "#3fb950")).toBe(withoutIds(dark));
  });

  it("extends the light theme when it doesn't say", async () => {
    expect(withoutIds(await svgOf({}))).toBe(withoutIds(await svgOf("light")));
    expect(withoutIds(await svgOf({ extends: "dark" }))).toBe(withoutIds(await svgOf("dark")));
  });

  it("reads a colour written #rgb, or in capitals, as #rrggbb in lower case", async () => {
    const svg = await svgOf({ background: { color: "#ABC" }, card: { fill: "#FfEeDd" } });

    expect(svg).toContain('fill="#aabbcc"');
    expect(svg).toContain('fill="#ffeedd"');
    expect(svg).not.toMatch(/#ABC|#FfEeDd/);
  });

  it("wins over the diagram's own theme", async () => {
    const svg = await svgOf({ extends: "light", background: { color: "#123456" } }, { ...shed, theme: "dark" });

    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain("#ffffff");
  });

  it("names its ids after its colours, so two themes' drawings can share a page", async () => {
    const ids = (svg: string) => [...new Set(svg.match(/structa-(?:grid|shadow)-[\w-]+/g))];
    const one = ids(await svgOf({ background: { color: "#111111" } }));
    const again = ids(await svgOf({ background: { color: "#111111" } }));
    const other = ids(await svgOf({ background: { color: "#222222" } }));

    expect(one).toHaveLength(2);
    expect(one[0]).toMatch(/^structa-grid-custom-[0-9a-f]{8}$/);
    expect(again).toEqual(one);
    expect(other.some((id) => one.includes(id))).toBe(false);
  });

  it("reports every problem with a theme under options.theme, as INVALID_OPTIONS", async () => {
    const theme = { extends: "sepia", card: { fill: "red", glow: "#fff" }, row: { tintOpacity: -0.1 }, status: { removed: { fadeOpacity: "0.5" } } };
    const error = await rejection(render(shed, { theme: theme as never }));

    expect(error.code).toBe("INVALID_OPTIONS");
    expect(error.problems).toEqual([
      { path: "options.theme.extends", message: '"sepia" is not a valid extends', hint: 'use "light" or "dark"' },
      { path: "options.theme.card.glow", message: 'unknown field "glow"', hint: "allowed fields: fill, border, divider, shadow, shadowOpacity, icon" },
      { path: "options.theme.card.fill", message: '"red" is not a colour', hint: 'write it as "#rrggbb", such as "#1f883d"' },
      { path: "options.theme.row.tintOpacity", message: "-0.1 is not a number from 0 to 1", hint: "write a number such as 0.5, without quotes" },
      { path: "options.theme.status.removed.fadeOpacity", message: '"0.5" is not a number from 0 to 1', hint: "write a number such as 0.5, without quotes" },
    ]);
  });

  it.each([
    ["a group that isn't an object", { card: "#ffffff" }, "options.theme.card", "must be an object describing one card"],
    ["fadeOpacity on a status other than removed", { status: { new: { fadeOpacity: 0.5 } } }, "options.theme.status.new.fadeOpacity", 'unknown field "fadeOpacity"'],
    ["a colour without its #", { text: { normal: "1f2328" } }, "options.theme.text.normal", '"1f2328" is not a colour'],
    ["a colour with four digits", { text: { normal: "#1f23" } }, "options.theme.text.normal", '"#1f23" is not a colour'],
  ])("rejects %s", async (_name, theme, path, message) => {
    const error = await rejection(render(shed, { theme: theme as never }));

    expect(error.problems.map((problem) => [problem.path, problem.message])).toEqual([[path, message]]);
  });
});

describe("the example theme", () => {
  const harbour = JSON.parse(readFileSync(new URL("../examples/themes/harbour.json", import.meta.url), "utf8")) as object;

  it.each(["class-status", "architecture-change-map", "flow-status", "er-status"])("draws examples/%s.json in harbour", async (name) => {
    const diagram = JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), "utf8")) as object;

    await expect(await svgOf(harbour, diagram)).toMatchFileSnapshot(`__snapshots__/themes/harbour/${name}.svg`);
  });
});
