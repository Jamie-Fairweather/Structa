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
 */
export function makeRoom<C>(cards: readonly PlacedCard<C>[], rooms: readonly Room[]): PlacedCard<C>[] {
  const shift = (axis: Room["axis"], start: number) =>
    rooms.reduce((sum, room) => (room.axis === axis && room.at <= start ? sum + room.size : sum), 0);
  return cards.map(({ card, x, y }) => ({ card, x: x + shift("x", x), y: y + shift("y", y) }));
}
