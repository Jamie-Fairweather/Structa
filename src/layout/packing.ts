/**
 * The packing stage: moves the cards ELK placed closer together, each to a
 * free spot near the cards it's joined to, keeping the reading order.
 *
 * Not yet: for now it passes ELK's arrangement through unchanged, so every
 * picture stays as ELK draws it.
 */
import type { Scene } from "./model";

/** The scene with its cards packed tighter: for now, the scene as given. */
export function pack<C, L, A>(scene: Scene<C, L, A>): Scene<C, L, A> {
  return scene;
}
