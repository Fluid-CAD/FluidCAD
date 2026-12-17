import type { TopTools_IndexedMapOfShape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import type { Face } from "../common/face.js";
import type { Shape } from "../common/shape.js";

/**
 * A list of faces to look a face up in by identity — the same face of the
 * same body, whatever its orientation and whichever wrapper stands for it —
 * without comparing it against each member. For a reader that asks about
 * many faces of one body: which of the body's own faces is this one.
 *
 * Wraps an OCCT indexed map, so it owns native memory: `delete()` when done.
 */
export class FaceIndex {
  private readonly map: TopTools_IndexedMapOfShape;
  /** The position in `faces` of the face at each map slot (slots count from 1). */
  private readonly positions: number[] = [0];

  constructor(readonly faces: readonly Face[]) {
    this.map = new (getOC().TopTools_IndexedMapOfShape)();
    faces.forEach((face, position) => {
      const slot = this.map.Add(face.getShape());
      if (slot === this.positions.length) {
        this.positions.push(position);
      }
    });
  }

  /** The position in the list of the face `face` is, or -1 when the list does not hold it. */
  positionOf(face: Shape): number {
    const slot = this.map.FindIndex(face.getShape());
    return slot === 0 ? -1 : this.positions[slot];
  }

  /** The list's own member that `face` is, or null. */
  find(face: Shape): Face | null {
    const position = this.positionOf(face);
    return position < 0 ? null : this.faces[position];
  }

  delete(): void {
    this.map.delete();
  }
}
