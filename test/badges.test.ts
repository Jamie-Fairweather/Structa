import { readFileSync } from "node:fs";
import type { Document, Element } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { problems } from "./helpers/errors";
import { byClassIn, cardById, cards, outlineBox, svgDoc } from "./helpers/svg";

/** A changed class with a new row and a removed one, its new row long enough to need the room a badge takes. */
function packet(badges?: string) {
  return {
    type: "class",
    ...(badges === undefined ? {} : { badges }),
    nodes: [
      {
        id: "packet",
        label: "SeedPacket",
        status: "changed",
        methods: [
          { text: "transplant(seedlings: Seedling[]): RaisedBed", status: "new" },
          { text: "stamp(): void", status: "removed" },
          { text: "sow(): void" },
        ],
      },
    ],
  };
}

function rows(card: Element): Element[] {
  return byClassIn(card, "row");
}

/** The badges on a card's border, not its rows'. */
function cardBadges(card: Element): Element[] {
  const inRows = new Set(rows(card).flatMap((row) => byClassIn(row, "badge")));
  return byClassIn(card, "badge").filter((badge) => !inRows.has(badge));
}

/** Whether a row is tinted in its status's colour: a rect of its own, or in its faded group. */
function tinted(row: Element): boolean {
  return Array.from(row.getElementsByTagName("rect")).some(
    (rect) => !byClassIn(row, "badge").some((badge) => badge.contains(rect)) && (rect.parentNode === row || (rect.parentNode as Element).getAttribute("class") === "faded"),
  );
}

describe("badges", () => {
  it("puts badges on cards and on rows by default", async () => {
    const card = cardById(await svgDoc(packet()), "packet");

    expect(cardBadges(card)).toHaveLength(1);
    expect(rows(card).map((row) => byClassIn(row, "badge").length)).toEqual([1, 1, 0]);
  });

  it('keeps the card\'s badge but leaves its rows\' out with "cards", their colours still showing each status', async () => {
    const card = cardById(await svgDoc(packet("cards")), "packet");

    expect(cardBadges(card)).toHaveLength(1);
    const [fresh, removed, plain] = rows(card);
    expect(rows(card).flatMap((row) => byClassIn(row, "badge"))).toEqual([]);
    expect([fresh, removed, plain].map((row) => row!.getAttribute("data-status"))).toEqual(["new", "removed", null]);
    expect([fresh, removed].map((row) => tinted(row!))).toEqual([true, true]);
    expect(byClassIn(removed!, "strike")).toHaveLength(1);
  });

  it("gives a row's text the room its badge would take, so the card needs no widening", async () => {
    const all = cardById(await svgDoc(packet("all")), "packet");
    const cardsOnly = cardById(await svgDoc(packet("cards")), "packet");

    expect(outlineBox(all).width).toBeGreaterThan(360);
    expect(outlineBox(cardsOnly).width).toBe(360);
  });

  it("gives a table column's type the room its badge would take too", async () => {
    // 33 characters: room for them beside the name, but not beside a badge as well.
    const plots = (badges: string) => ({
      type: "er",
      badges,
      nodes: [{ id: "plots", label: "plots", status: "changed", columns: [{ name: "size", type: "numeric(12,4) check (size > 0.25)", status: "changed" }] }],
    });

    expect(outlineBox(cardById(await svgDoc(plots("all")), "plots")).width).toBeGreaterThan(360);
    expect(outlineBox(cardById(await svgDoc(plots("cards")), "plots")).width).toBe(360);
  });

  it.each(["class-status", "er-status", "flow-status", "architecture-change-map"])(
    'draws no badge on any card or row of examples/%s.json with "none", but keeps every status and the legend',
    async (name) => {
      const example = JSON.parse(readFileSync(`examples/${name}.json`, "utf8")) as object;
      const doc = await svgDoc({ ...example, badges: "none" });
      const shown = await svgDoc(example);

      expect(cards(doc).flatMap((card) => byClassIn(card, "badge"))).toEqual([]);
      expect(cards(doc).map((card) => card.getAttribute("data-status"))).toEqual(cards(shown).map((card) => card.getAttribute("data-status")));
      const legend = (d: Document) => byClassIn(d.documentElement as unknown as Element, "legend")[0]!;
      expect(byClassIn(legend(doc), "badge").length).toBe(byClassIn(legend(shown), "badge").length);
      expect(byClassIn(legend(doc), "badge").length).toBeGreaterThan(0);
    },
  );

  it("rejects a value that isn't all, cards or none", async () => {
    expect(await problems({ ...packet(), badges: "rows" })).toEqual([
      { path: "badges", message: '"rows" is not a valid badges', hint: 'use "all", "cards" or "none"' },
    ]);
  });
});
