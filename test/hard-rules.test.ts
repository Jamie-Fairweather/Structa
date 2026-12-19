import { readdirSync, readFileSync } from "node:fs";
import type { Document } from "@xmldom/xmldom";
import { describe, expect, it, vi } from "vitest";
import { detours } from "./helpers/compact";
import { HARD_RULES, hardRulesDoc } from "./helpers/hard-rules";

// ELK is watched at its loader, so the reading order can be checked against the lines ELK ran with the flow.
vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));

/**
 * The layout's hard rules hold on every example and every large layout test
 * diagram, with areas as tags and as boxes. Each diagram is drawn once each
 * way, and every rule is checked on that one picture; and on it too, that
 * no line takes a long way round.
 */

/** Every .json file in a folder, by name, read. */
function diagramsIn(folder: string): { name: string; input: Record<string, unknown> }[] {
  const dir = new URL(folder, import.meta.url);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => ({ name: `${folder.replace(/^\.\.\//, "")}${file}`, input: JSON.parse(readFileSync(new URL(file, dir), "utf8")) as Record<string, unknown> }));
}

const diagrams = [...diagramsIn("../examples/"), ...diagramsIn("../scripts/layout-fixtures/")];

/**
 * Rules today's layout breaks on a diagram, as "<diagram> (tags|boxes): <rule>".
 * Each is still checked, and expected to fail, so it shows up the day it's fixed.
 */
const KNOWN_BREACHES: ReadonlySet<string> = new Set([]);

/**
 * How much longer than the shortest right-angle route between its ends a
 * line may run, and a little more: room to run out of its cards and round
 * a card in the way. Not a hard rule, as a line may go round a bundle of
 * lines rather than cross them all, but no line goes much further.
 */
const DETOUR_FACTOR = 1.6;
const DETOUR_MARGIN = 160;

/**
 * Diagrams, as "<diagram> (tags|boxes)", where a line still takes a long way
 * round, each still checked and expected to fail. In the music school's
 * flowchart with area tags, the "no" line into Tune the strings goes round
 * the card into its top rather than cross the line back from it, as a
 * decision loop's lines never cross when they can help it.
 */
const KNOWN_DETOURS: ReadonlySet<string> = new Set(["examples/flow-areas.json (tags)"]);

describe.each(diagrams.flatMap(({ name, input }) => [false, true].map((groupAreas) => ({ name, input, groupAreas, way: groupAreas ? "boxes" : "tags" }))))(
  "the hard rules on $name ($way)",
  ({ name, input, groupAreas, way }) => {
    const drawnInput = { ...input, groupAreas };
    let drawn: Promise<Document> | undefined;
    const doc = () => (drawn ??= hardRulesDoc(drawnInput));

    for (const rule of HARD_RULES) {
      const known = KNOWN_BREACHES.has(`${name} (${way}): ${rule.name}`);
      (known ? it.fails : it)(rule.name, async () => {
        expect(rule.breaches(await doc(), drawnInput)).toEqual([]);
      });
    }

    (KNOWN_DETOURS.has(`${name} (${way})`) ? it.fails : it)("takes no line a long way round", async () => {
      expect(detours(await doc(), DETOUR_FACTOR, DETOUR_MARGIN)).toEqual([]);
    });
  },
);

it("knows no breach that names a diagram or rule it doesn't check", () => {
  const checked = diagrams.flatMap(({ name }) => ["tags", "boxes"].flatMap((way) => HARD_RULES.map((rule) => `${name} (${way}): ${rule.name}`)));
  expect([...KNOWN_BREACHES].filter((breach) => !checked.includes(breach))).toEqual([]);
});

it("knows no detour that names a diagram it doesn't check", () => {
  const checked = diagrams.flatMap(({ name }) => [`${name} (tags)`, `${name} (boxes)`]);
  expect([...KNOWN_DETOURS].filter((known) => !checked.includes(known))).toEqual([]);
});
