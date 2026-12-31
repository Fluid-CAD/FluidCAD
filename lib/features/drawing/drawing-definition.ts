import type { SourceLocation } from "../../common/scene-object.js";
import { getCurrentScene } from "../../scene-manager.js";
import { DrawingScene } from "../../rendering/drawing-scene.js";

/**
 * A lazy drawing definition created by `drawing(name, callback)`.
 *
 * Nothing runs at definition time. The render of the `*.drawing.js` file
 * that exports it runs the body once ({@link run}): its `sheet()`,
 * `view()` and `projectedView()` statements land in the drawing scene, and
 * the parts its views draw are built there once the body has returned —
 * a view's `.configuration()` is chained after `view()`, so which variant it
 * draws is only known then.
 *
 * Detected by duck-typed `getType() === 'drawing'` plus a `run()` (like
 * `Assembly`'s `'assembly'`), so a host recognizes a definition across
 * fluidcad module copies.
 */
export class Drawing {
  private hasRun = false;

  constructor(
    public readonly drawingName: string,
    private readonly callback: () => unknown,
    private readonly sourceLocation: SourceLocation | null = null,
  ) {}

  getType(): string {
    return "drawing";
  }

  /** Where `drawing()` was called, or null when no script frame located it. */
  getSourceLocation(): SourceLocation | null {
    return this.sourceLocation;
  }

  wasRun(): boolean {
    return this.hasRun;
  }

  /**
   * Run the body into the current scene — the entry render's path: the host
   * calls it for the definition the file exports. A file holds one drawing:
   * a second one run into the same scene is refused.
   */
  run(): void {
    const scene = getCurrentScene();
    if (!(scene instanceof DrawingScene)) {
      throw new Error(`drawing('${this.drawingName}'): a drawing renders from its own *.drawing.js file.`);
    }
    this.hasRun = true;
    scene.beginDrawing(this.drawingName);
    try {
      this.callback();
    } finally {
      scene.endDrawing();
    }
    scene.resolveModels();
  }
}
