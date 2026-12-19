import { readdirSync, readFileSync } from "node:fs";
import type { Document } from "@xmldom/xmldom";
import { describe, expect, it, vi } from "vitest";
import { HARD_RULES, hardRulesDoc } from "./helpers/hard-rules";

// ELK is watched at its loader, so the reading order can be checked against the lines ELK ran with the flow.
vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));

/**
 * The layout's hard rules hold on every example and every large layout test
 * diagram, with areas as tags and as boxes. Each diagram is drawn once each
 * way, and every rule is checked on that one picture.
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
  },
);

it("knows no breach that names a diagram or rule it doesn't check", () => {
  const checked = diagrams.flatMap(({ name }) => ["tags", "boxes"].flatMap((way) => HARD_RULES.map((rule) => `${name} (${way}): ${rule.name}`)));
  expect([...KNOWN_BREACHES].filter((breach) => !checked.includes(breach))).toEqual([]);
});
