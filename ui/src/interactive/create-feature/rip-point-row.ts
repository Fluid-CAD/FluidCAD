import { Raycaster, Vector2, Vector3, type Ray } from 'three';
import type { RipPoint } from '../../api';
import type { SceneObjectMesh, SceneObjectRender, SubSelection } from '../../types';
import type { Viewer } from '../../viewer';
import { PickSlot } from '../pick-slot';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { NO_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';
import { resolveSketchByShapeId } from './sketch-profiles';
import { PickChips } from './pick-chips';

/** A sketch by the call site of its statement. */
type SketchRef = { filePath: string; line: number };

/** The segments a shape's lines draw, each `[x0, y0, z0, x1, y1, z1]`, in the model's coordinates. */
export type LineSegment = readonly [number, number, number, number, number, number];

/** What the row asks for while it holds no point. */
export const RIP_PROMPT = 'Optional — click Profile 1 where the sheet is split';

/** What a click before Profile 1 is chosen is told. */
export const RIP_NEEDS_PROFILE = 'Pick Profile 1 first: the rip is a point of it.';

/** What a click on another sketch is told. */
export const RIP_OFF_PROFILE = 'The rip is a point of Profile 1 — click a line or an arc of its sketch.';

/** What a click whose place on the sketch cannot be read is told. */
const RIP_UNREAD = 'That click could not be placed on the sketch — click a line or an arc of Profile 1.';

/** A sketch's wires are the row's picks: the click lands on one of Profile 1's. */
const RIP_CHANNELS: PickChannels = { ...NO_CHANNELS, sketchWires: true };

/** A coordinate as the statement writes it: three decimals, no negative zero. */
function rounded(value: number): number {
  const at = Math.round(value * 1000) / 1000;
  return Object.is(at, -0) ? 0 : at;
}

/**
 * Where a click on a sketch lands on it: the pointer's last press on the
 * viewport — the viewer reports a pick without its position — cast into
 * the model and brought to the nearest point of the lines the picked shape
 * draws.
 */
export class RipPointLocator {
  private lastDown: { x: number; y: number } | null = null;

  constructor(private readonly viewer: Viewer, container: HTMLElement) {
    container.addEventListener('pointerdown', (event: PointerEvent) => {
      this.lastDown = { x: event.clientX, y: event.clientY };
    }, true);
  }

  /** The point of `segments` under the pointer's last press, rounded as a statement writes it; null when there is none to read. */
  locate(segments: readonly LineSegment[]): RipPoint | null {
    const down = this.lastDown;
    const ctx = this.viewer.sceneContext;
    const canvas = ctx?.renderer?.domElement;
    if (!down || !canvas) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) {
      return null;
    }
    const pointer = new Vector2((down.x - rect.left) / rect.width * 2 - 1, 1 - (down.y - rect.top) / rect.height * 2);
    const raycaster = new Raycaster();
    raycaster.setFromCamera(pointer, ctx.camera);
    return RipPointLocator.nearest(raycaster.ray, segments);
  }

  /** The point of `segments` nearest `ray`, rounded as a statement writes it; null for no segment. */
  static nearest(ray: Ray, segments: readonly LineSegment[]): RipPoint | null {
    let best: Vector3 | null = null;
    let bestDistance = Infinity;
    const from = new Vector3();
    const to = new Vector3();
    const onSegment = new Vector3();
    for (const segment of segments) {
      from.set(segment[0], segment[1], segment[2]);
      to.set(segment[3], segment[4], segment[5]);
      const distance = ray.distanceSqToSegment(from, to, undefined, onSegment);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = onSegment.clone();
      }
    }
    return best ? [rounded(best.x), rounded(best.y), rounded(best.z)] : null;
  }

  /** The segments the lines of the shape `shapeId` draw in `scene`; none when it draws no line. */
  static segmentsOf(shapeId: string, scene: readonly SceneObjectRender[]): LineSegment[] {
    for (const row of scene) {
      const shape = [...(row.sceneShapes ?? []), ...(row.hiddenShapes ?? [])].find(part => part.shapeId === shapeId);
      if (shape) {
        return (shape.meshes ?? []).flatMap(mesh => RipPointLocator.meshSegments(mesh));
      }
    }
    return [];
  }

  private static meshSegments(mesh: SceneObjectMesh): LineSegment[] {
    const { vertices, indices } = mesh;
    const segments: LineSegment[] = [];
    if (!Array.isArray(vertices) || !Array.isArray(indices)) {
      return segments;
    }
    for (let i = 0; i + 1 < indices.length; i += 2) {
      const a = indices[i] * 3;
      const b = indices[i + 1] * 3;
      const segment = [vertices[a], vertices[a + 1], vertices[a + 2], vertices[b], vertices[b + 1], vertices[b + 2]] as const;
      if (segment.every(Number.isFinite)) {
        segments.push(segment);
      }
    }
    return segments;
  }
}

/** What the row holds: nothing (the engine's default place), a picked point, or an edit's own `.rip(…)` as written. */
type RipState =
  | { kind: 'none' }
  | { kind: 'point'; point: RipPoint }
  | { kind: 'keep'; text: string; point: RipPoint | null };

/**
 * The Rip point row of the Lofted Flange dialog: where closed profiles are
 * split so the part unfolds — `.rip([x, y, z])`. Optional: empty, the
 * engine splits the sheet in the middle of the longest straight side. While
 * armed, a click on Profile 1's sketch in the viewport takes the point of
 * the clicked line or arc under the pointer; its chip shows the point, and
 * its ✕ goes back to the default place. An edit opens on the statement's
 * own point, kept as written until another is picked or it is taken out. A
 * point belongs to the sketch it was picked on: another Profile 1 clears
 * it ({@link followProfile}).
 */
export class RipPointRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal = 'gives no rip point — click Profile 1\'s sketch in the viewport where the sheet is split.';

  private readonly slot: PickSlot;
  private state: RipState = { kind: 'none' };
  /** The sketch the held point belongs to; null until Profile 1 is known. */
  private sketch: SketchRef | null = null;
  private scene: SceneObjectRender[] = [];

  constructor(
    host: HTMLElement,
    private readonly opts: {
      /** Profile 1's sketch; null while none is chosen. */
      profile: () => SketchRef | null;
      /** Where the pointer's last press lands on `segments`; null when it cannot be read. */
      locate: (segments: readonly LineSegment[]) => RipPoint | null;
    },
  ) {
    this.slot = new PickSlot(host, { label: 'Rip point', multiple: false });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = () => {
      this.state = { kind: 'none' };
      this.sketch = null;
      this.render();
      this.onChange?.();
    };
    this.render();
  }

  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Create mode: no point, the engine's default place. */
  reset(): void {
    this.state = { kind: 'none' };
    this.sketch = null;
    this.render();
  }

  /** Edit mode: the statement's own `.rip(…)` argument, with the point it names when it is three plain numbers; null for a statement without one. */
  seedKeep(text: string | null, point: RipPoint | null): void {
    this.state = text === null ? { kind: 'none' } : { kind: 'keep', text, point };
    this.sketch = null;
    this.render();
  }

  /**
   * Profile 1 is `profile` now: a point picked on, or written for, another
   * sketch is no point of it and is taken out. Answers whether it was.
   */
  followProfile(profile: SketchRef | null): boolean {
    if (this.state.kind === 'none' || profile === null) {
      return false;
    }
    if (this.sketch === null) {
      this.sketch = { filePath: profile.filePath, line: profile.line };
      return false;
    }
    if (this.sketch.filePath === profile.filePath && this.sketch.line === profile.line) {
      return false;
    }
    this.reset();
    return true;
  }

  channels(): PickChannels {
    return RIP_CHANNELS;
  }

  aim(): void {}

  async takeClick(shapeId: string, sub: NonNullable<SubSelection>): Promise<PickOutcome> {
    if (sub.type !== 'sketch') {
      return 'ignored';
    }
    const profile = this.opts.profile();
    if (!profile) {
      return { message: RIP_NEEDS_PROFILE };
    }
    const clicked = resolveSketchByShapeId(shapeId, this.scene)?.sourceLocation;
    if (!clicked || clicked.filePath !== profile.filePath || clicked.line !== profile.line) {
      return { message: RIP_OFF_PROFILE };
    }
    const point = this.opts.locate(RipPointLocator.segmentsOf(shapeId, this.scene));
    if (!point) {
      return { message: RIP_UNREAD };
    }
    this.state = { kind: 'point', point };
    this.sketch = { filePath: profile.filePath, line: profile.line };
    this.render();
    return 'taken';
  }

  /** No timeline row is a point of a profile. */
  takeRow(_row: SceneObjectRender): PickOutcome {
    return 'ignored';
  }

  /** A point is no entity of the scene: it stays through a render. */
  setScene(sceneObjects: SceneObjectRender[]): boolean {
    this.scene = sceneObjects;
    return false;
  }

  /** The point is the marker's to draw: the row lights nothing. */
  paint(): ExtraRowHighlight {
    return { entities: [], wireIds: [], planeQuadIds: [] };
  }

  close(): void {}

  release(): void {}

  /** The point a new statement writes; null for the default place. */
  createValue(): RipPoint | null {
    return this.state.kind === 'point' ? this.state.point : null;
  }

  /** An edit's rip: the picked point, none, or `'keep'` for the statement's own as written. */
  editValue(): RipPoint | null | 'keep' {
    return this.state.kind === 'keep' ? 'keep' : this.createValue();
  }

  /** The point as the preview and the marker read it: the picked one, or the statement's own when it names one; null otherwise. */
  point(): RipPoint | null {
    return this.state.kind === 'none' ? null : this.state.point;
  }

  private render(): void {
    const state = this.state;
    if (state.kind === 'none') {
      this.slot.setChips([]);
      this.slot.setPrompt(RIP_PROMPT);
      return;
    }
    this.slot.setPrompt(null);
    this.slot.setChips([
      state.point
        ? { label: state.point.join(', '), badge: '●', removable: true, title: `.rip([${state.point.join(', ')}])` }
        : PickChips.own(state.kind === 'keep' ? state.text : '', null, { badge: '●', removable: true }),
    ]);
  }
}
