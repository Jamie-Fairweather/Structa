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
 *
 * Cards placed next to each other move as one block, `together` naming
 * each card's block, by the card it's built round: none for a card in no
 * such block. The block moves as one card would whose box is the box round
 * them, so they stay next to each other, and the block, like any card,
 * comes nearer no other. With `within`, a room inside a block's box opens
 * there too, moving on the cards of the block that start at or past it,
 * as for a loop's label in the gap between two cards next to each other:
 * that may leave them too far apart, or no longer side by side, so a
 * picture drawn round them must be checked again.
 */
export function makeRoom<C extends { readonly width: number; readonly height: number }>(
  cards: readonly PlacedCard<C>[],
  rooms: readonly Room[],
  far: readonly ("x" | "y" | undefined)[] = [],
  together: readonly (number | undefined)[] = [],
  within = false,
): PlacedCard<C>[] {
  const shift = (axis: Room["axis"], start: number, end: number) =>
    rooms.reduce((sum, room) => (room.axis === axis && (room.at <= start || room.at < end) ? sum + room.size : sum), 0);
  // The box round each block of cards next to each other.
  const blocks = new Map<number, { x: number; y: number; right: number; bottom: number }>();
  cards.forEach(({ card, x, y }, i) => {
    const key = together[i];
    if (key === undefined) return;
    const box = blocks.get(key) ?? { x, y, right: x + card.width, bottom: y + card.height };
    blocks.set(key, { x: Math.min(box.x, x), y: Math.min(box.y, y), right: Math.max(box.right, x + card.width), bottom: Math.max(box.bottom, y + card.height) });
  });
  return cards.map(({ card, x, y }, i) => {
    const key = together[i];
    const box = key === undefined ? { x, y, right: x + card.width, bottom: y + card.height } : blocks.get(key)!;
    return {
      card,
      x: x + shift("x", box.x, far[i] === "x" ? box.right : within ? x : box.x),
      y: y + shift("y", box.y, far[i] === "y" ? box.bottom : within ? y : box.y),
    };
  });
}
