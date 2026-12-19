/**
 * Making room across the picture, where line drawing asks for it: a band
 * opened at one place moves on everything that starts at or past it.
 */
import type { PlacedCard, Room } from "../model";

/**
 * The cards with room made for each of `rooms`: every card whose box starts
 * at or past a room's place, along its axis, moves on by the room's size,
 * measured from where the cards were. A card that moves never comes nearer
 * one that doesn't, so no cards come to overlap, and a card after another
 * along the flow is still after it.
 *
 * A card placed at the right or bottom edge, or a note about one, moves on
 * along that axis too when its box only ends past a room's place, `far`
 * giving that axis by the card's place in the list: so nothing moves past
 * it. Nothing can be past its end without starting past the room's place
 * and moving with it, so it still comes nearer no card.
 */
export function makeRoom<C extends { readonly width: number; readonly height: number }>(
  cards: readonly PlacedCard<C>[],
  rooms: readonly Room[],
  far: readonly ("x" | "y" | undefined)[] = [],
): PlacedCard<C>[] {
  const shift = (axis: Room["axis"], start: number, end: number) =>
    rooms.reduce((sum, room) => (room.axis === axis && (room.at <= start || room.at < end) ? sum + room.size : sum), 0);
  return cards.map(({ card, x, y }, i) => ({
    card,
    x: x + shift("x", x, far[i] === "x" ? x + card.width : x),
    y: y + shift("y", y, far[i] === "y" ? y + card.height : y),
  }));
}
