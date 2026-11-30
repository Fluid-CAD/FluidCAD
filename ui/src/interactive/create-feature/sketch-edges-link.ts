/** What the link under a profile row reads while a click takes a whole sketch, and while it takes one of its edges. */
export const PICK_SKETCH_EDGES = 'Pick sketch edges';
export const PICK_SKETCH_EDGES_DONE = 'Done';
/** What the row says beside the link while a click takes one edge of a sketch. */
export const PICK_SKETCH_EDGES_HINT = 'Click edges of a sketch';

/**
 * The **Pick sketch edges** / **Done** link under a row of surface
 * profiles — the surface's counterpart of a solid's Pick regions: on, a
 * click on a sketch's wire takes that one line, arc or spline, written
 * through the sketch (`s.geometries.l1`); off, the whole sketch. It shows
 * while the scene has a sketch with edges to pick, and while picking is on,
 * to end it. The row that owns it keeps the state and repaints it
 * ({@link paint}); a click on the link asks it to flip ({@link onToggle}).
 */
export class SketchEdgesLink {
  /** The link was clicked: the owner flips its edge picking and arms its row. */
  onToggle?: () => void;

  private readonly row: HTMLElement;
  private readonly hint: HTMLSpanElement;
  private readonly link: HTMLButtonElement;

  /** Appends the link's row to `host`, under the chips, as the region row stands under a solid's sketch. */
  constructor(host: HTMLElement) {
    this.row = document.createElement('div');
    this.row.dataset.role = 'sketch-edges-row';
    this.row.className = 'flex items-center justify-end gap-2 text-[11px] leading-none mt-1 hidden';
    this.hint = document.createElement('span');
    this.hint.className = 'text-base-content/50';
    this.hint.textContent = PICK_SKETCH_EDGES_HINT;
    this.link = document.createElement('button');
    this.link.type = 'button';
    this.link.dataset.role = 'sketch-edges-link';
    this.link.className = 'text-primary hover:underline';
    this.link.addEventListener('click', () => this.onToggle?.());
    this.row.append(this.hint, this.link);
    host.appendChild(this.row);
  }

  /** Show the link while `offered` (a sketch has edges to pick) or `picking`, reading Done while picking. */
  paint(state: { picking: boolean; offered: boolean }): void {
    const { picking, offered } = state;
    this.row.classList.toggle('hidden', !picking && !offered);
    this.hint.classList.toggle('hidden', !picking);
    this.link.textContent = picking ? PICK_SKETCH_EDGES_DONE : PICK_SKETCH_EDGES;
    this.link.title = picking
      ? 'Stop picking edges: a click takes the whole sketch again'
      : 'Take single lines, arcs and splines of a sketch instead of the whole sketch';
  }
}
