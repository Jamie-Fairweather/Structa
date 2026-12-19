import type { Document } from "@xmldom/xmldom";
import { describe, expect, it, vi } from "vitest";
import { detours, packed, type Direction } from "./helpers/compact";
import { HARD_RULES, hardRulesDoc } from "./helpers/hard-rules";

// ELK is watched at its loader, so `packed` can check each picture against ELK's own arrangement.
vi.mock("../src/layout/elk", async (importOriginal) => (await import("./helpers/elk")).watchedElk(await importOriginal()));

/**
 * No line in a packed picture takes a long way round to keep from crossing
 * another: a short line that crosses a line or two reads better than a long
 * loop round them. With area boxes, crossings weigh heavily, so lines
 * between the boxes don't cross in bundles; a short line still goes only a
 * little out of its way, whatever lines are in it.
 */

/**
 * How much longer than the shortest right-angle route between its ends a
 * line may run: half as long again, and room to run out of its cards and
 * round a card in the way.
 */
const FACTOR = 1.5;
const MARGIN = 160;

/**
 * A harbour's ferry bookings, in rows of boxes: apps, an edge, core
 * services in two inner boxes, then stores and outside services, with
 * lines that cross one another's way between the rows. A booking line
 * comes into a service fenced in by a queue's lines, a quote runs past the
 * booking lines, and the warnings fan out to every outside service.
 */
function ferries(direction: Direction, groupAreas: boolean) {
  return {
    type: "architecture",
    direction,
    groupAreas,
    title: "Harbour ferries: booking a crossing",
    areas: [
      { id: "apps", label: "Apps" },
      { id: "edge", label: "Edge" },
      { id: "core", label: "Core services" },
      { id: "trips", label: "Crossings", parent: "core" },
      { id: "berths", label: "Berths", parent: "core" },
      { id: "data", label: "Data" },
      { id: "outside", label: "Outside" },
    ],
    nodes: [
      { id: "app", label: "Passenger app", kind: "ui", area: "apps", status: "changed" },
      { id: "kiosk", label: "Quay kiosk", kind: "ui", area: "apps", status: "new" },
      { id: "desk", label: "Harbour desk", kind: "ui", area: "apps" },
      { id: "api", label: "Ferry API", kind: "api", area: "edge", status: "changed" },
      { id: "deskapi", label: "Harbour API", kind: "api", area: "edge" },
      { id: "booking", label: "Booking service", kind: "service", area: "trips", status: "new" },
      { id: "fares", label: "Fare tables", kind: "service", area: "trips", status: "changed" },
      { id: "seats", label: "Seat planner", kind: "job", area: "trips", status: "new" },
      { id: "loyalty", label: "Sailor miles", kind: "service", area: "trips", status: "new" },
      { id: "events", label: "Booking events", kind: "queue", area: "core", status: "new" },
      { id: "moorings", label: "Moorings", kind: "service", area: "berths" },
      { id: "pilots", label: "Pilot rota", kind: "service", area: "berths" },
      { id: "tides", label: "Tide warnings", kind: "job", area: "berths", status: "changed" },
      { id: "bookingsdb", label: "Bookings store", kind: "database", area: "data", status: "new" },
      { id: "faresdb", label: "Fare store", kind: "database", area: "data" },
      { id: "berthsdb", label: "Berth store", kind: "database", area: "data" },
      { id: "mail", label: "Mail relay", kind: "external", area: "outside" },
      { id: "texts", label: "Text gateway", kind: "external", area: "outside" },
      { id: "weather", label: "Sea forecast", kind: "external", area: "outside" },
    ],
    edges: [
      { from: "app", to: "api", kind: "call", label: "book a seat", status: "changed" },
      { from: "kiosk", to: "api", kind: "call", label: "print a ticket", status: "new" },
      { from: "desk", to: "deskapi", kind: "call" },
      { from: "app", to: "weather", kind: "call", label: "storm alerts" },
      { from: "api", to: "booking", kind: "call", label: "POST /bookings", status: "new" },
      { from: "api", to: "fares", kind: "call", label: "quote", status: "changed" },
      { from: "api", to: "moorings", kind: "call", label: "find a berth" },
      { from: "deskapi", to: "moorings", kind: "call" },
      { from: "deskapi", to: "pilots", kind: "call", label: "book a pilot" },
      { from: "booking", to: "seats", kind: "call", label: "plan seats", status: "new" },
      { from: "booking", to: "events", kind: "async", label: "booked", status: "new" },
      { from: "events", to: "loyalty", kind: "async", label: "add miles", status: "new" },
      { from: "seats", to: "bookingsdb", kind: "call", status: "new" },
      { from: "loyalty", to: "bookingsdb", kind: "call", status: "new" },
      { from: "fares", to: "faresdb", kind: "call", label: "prices" },
      { from: "moorings", to: "tides", kind: "async", label: "high water", status: "changed" },
      { from: "moorings", to: "berthsdb", kind: "call" },
      { from: "pilots", to: "berthsdb", kind: "call" },
      { from: "tides", to: "mail", kind: "call", label: "email" },
      { from: "tides", to: "texts", kind: "call", label: "text", status: "changed" },
    ],
  };
}

/** Every hard rule a drawn picture breaks: none, when it keeps them all. */
function breaches(doc: Document, input: object): Record<string, string[]> {
  return Object.fromEntries(HARD_RULES.map((rule) => [rule.name, rule.breaches(doc, input)] as const).filter(([, found]) => found.length > 0));
}

describe.each<[Direction, string]>([
  ["down", "area boxes"],
  ["right", "area boxes"],
  ["down", "area tags"],
])("an architecture diagram going %s, with %s", (direction, areas) => {
  const input = ferries(direction, areas === "area boxes");
  const drawn = packed(input, hardRulesDoc);

  it("keeps every hard rule", async () => {
    expect(breaches(await drawn, input)).toEqual({});
  });

  it("takes no line a long way round: each is at most half as long again as the shortest route between its ends, and a little", async () => {
    expect(detours(await drawn, FACTOR, MARGIN)).toEqual([]);
  });
});
