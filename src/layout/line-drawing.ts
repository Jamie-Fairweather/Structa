/**
 * The line-drawing stage: routes every line again, at right angles, round
 * the cards where packing left them, and places the lines' labels.
 *
 * Not yet: for now it passes ELK's routes and labels through unchanged, so
 * every picture stays as ELK draws it.
 */
import type { Scene } from "./model";

/** The scene with every line routed round its cards: for now, the scene as given. */
export function drawLines<C, L, A>(scene: Scene<C, L, A>): Scene<C, L, A> {
  return scene;
}
