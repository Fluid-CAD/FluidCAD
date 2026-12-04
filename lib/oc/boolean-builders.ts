/** An OCCT boolean API algorithm: `BRepAlgoAPI_Cut`, `_Fuse`, `_Common`, `_Section`, `_Splitter`, `_BuilderAlgo`. */
export type BooleanBuilder = { Clear(): void; delete(): void };

/**
 * Releases the OCCT boolean algorithms (`BRepAlgoAPI_*`).
 *
 * A boolean holds its intersection data structure (the pave filler), the
 * builder and the history on the wasm heap: about 150 kB for the boolean of
 * two small cylinders, more for real bodies, on every fuse, cut, common,
 * section and split the engine runs. Left there over a session — or a test
 * run, which shares one heap — they fill the heap's 4 GB ceiling, and the
 * next large allocation traps ("memory access out of bounds"). `delete()`
 * runs the C++ destructor, which frees all of it; {@link release} clears
 * the algorithm first, as `OccScope` clears every object that has a
 * `Clear()`, which frees the same internals and is harmless. Every
 * `BRepAlgoAPI` algorithm goes through it, so the engine's booleans have
 * one release path that a test holds them to.
 */
export class BooleanBuilders {
  static release(builder: BooleanBuilder | null | undefined): void {
    if (!builder) {
      return;
    }
    try {
      builder.Clear();
    } finally {
      builder.delete();
    }
  }
}
