import {
  ACESFilmicToneMapping,
  Box3,
  DirectionalLight,
  AmbientLight,
  Group,
  Object3D,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { SceneIndex } from '../../helpers/scene-index';
import { buildObjectMesh, buildSceneMesh } from '../../meshes/mesh-factory';
import { disposeEnvironmentOf, environmentFor } from '../../meshes/appearance/environment';
import { NAMED_VIEW_DIRECTIONS, computeSceneBounds, eyeTargetForNamedView, type NamedView } from '../../screenshot-view';
import { isolateBodies } from '../../screenshot';
import { ScreenshotVisibility } from '../../screenshot-overlays';
import { ScreenshotShapeFraming, type ScreenshotShapeFit } from '../../screenshot-shape-framing';
import { FIT_PADDING } from '../../scene/scene-context';
import { geometryBoundsOf } from '../../scene/scene-geometry-bounds';
import { FaceDepthPrepass } from '../../scene/face-depth-prepass';
import { AssemblySolverModel, Solver } from '../../../../lib/assembly-solver/index.js';
import { PartMateGeometryReader } from '../../scene/part-mate-geometry';
import type {
  SceneObjectRender,
  SerializedAssemblyInstance,
  SerializedAssemblyConnector,
  SerializedAssemblyMate,
} from '../../types';

/** A thumbnail's side in pixels, unless its renderer was made for another. */
const THUMB_SIZE = 160;
const CAMERA_FOV = 35;
/** The camera's up for every view but those that look straight down or up it: Z, the model's up. */
const Z_UP = new Vector3(0, 0, 1);
/** The up of a view along Z (`top`, `bottom`): Y up the picture, as a drawing's plan view reads. */
const PLAN_UP = new Vector3(0, 1, 0);

/**
 * How one picture is drawn, beside what it shows: its width and height in
 * pixels, and the named view it looks from (the names
 * {@link eyeTargetForNamedView} knows). Each is optional: left out, the
 * renderer's own square side and the `iso-ftr` view, the pictures the
 * Insert dialog has always drawn. The shared renderer is resized to the
 * size asked, and back for the next call that asks for none.
 *
 * `hide`, `focus` and `fitTo` make the picture about some shapes, by the
 * shape ids and instance ids of the rows drawn, as the agent's screenshot
 * does on screen: `hide` leaves them out, `focus` draws everything else
 * faint, `fitTo` frames them (its `margin` as the screenshot's, 1.2 left
 * out). With any of them only the bodies are drawn. An id the rows do not
 * hold is passed over; a `fitTo` none of whose shapes is drawn draws
 * nothing (null).
 */
export type ThumbnailOptions = {
  width?: number;
  height?: number;
  view?: NamedView;
  hide?: readonly string[];
  focus?: readonly string[];
  fitTo?: { shapes: readonly string[]; margin?: number } | null;
};

/**
 * What one picture shows: a model's rendered rows — and, for an assembly,
 * the instances its rows are the part templates of.
 */
export type ThumbnailSubject = {
  objects: SceneObjectRender[];
  assembly?: {
    instances: SerializedAssemblyInstance[];
    mates: SerializedAssemblyMate[];
    connectors?: SerializedAssemblyConnector[];
  };
};

/**
 * Renders catalog entries to small PNG data-URLs for the Insert dialog.
 *
 * One shared offscreen `WebGLRenderer` serves every thumbnail — browsers cap
 * live WebGL contexts at around a dozen, so a renderer per tile would evict
 * the viewer's own context. Each entry is built into a private `Scene` with
 * the ordinary mesh factory (the same call the assembly view uses for
 * instance groups), framed from the standard iso direction, rendered, and
 * read back synchronously. Call `dispose()` when the dialog closes to free
 * the GL context; the next render lazily recreates it.
 *
 * `size` is the side of the square picture in pixels: the Insert dialog's
 * tiles take the default, a tile shown larger (a chat card's variant) asks
 * for more. A call may ask for another width and height, and another named
 * view ({@link ThumbnailOptions}): a workspace's picture of an off-screen
 * build (`ModelBuilds.picture`). A call that asks for neither draws exactly
 * what it drew before those options existed.
 */
export class PartThumbnailRenderer {
  private renderer: WebGLRenderer | null = null;
  /** The faces' depth a curve's line tests against, in the shared renderer's context. */
  private readonly faceDepth = new FaceDepthPrepass();
  private solver = new Solver();
  private readonly size: number;
  /** The size the shared renderer draws at now: another call's size resizes it. */
  private drawnSize = { width: 0, height: 0 };
  private measured: Box3 | null = null;

  constructor(options: { size?: number } = {}) {
    this.size = options.size ?? THUMB_SIZE;
  }

  /**
   * The space the last picture's model takes around its own origin, in its
   * own unit — its solids only, no sketches, planes or connectors. Null when
   * that render drew nothing. The Insert dialog places a new instance by it.
   */
  get lastBounds(): Box3 | null {
    return this.measured ? this.measured.clone() : null;
  }

  /** A single part: its rendered subtree, camera-framed. */
  render(objects: SceneObjectRender[], rootId: string, options: ThumbnailOptions = {}): string | null {
    const root = SceneIndex.of(objects).byId(rootId);
    if (!root) {
      this.measured = null;
      return null;
    }
    const picture = this.pictureOf(options);
    const camera = this.makeCamera(picture);
    const group = buildObjectMesh(root, objects, null, camera);
    return this.renderGroup(group, camera, picture);
  }

  /**
   * A whole model: every root row of a rendered scene with what is under
   * it — a file's parts, or the bare statements of a model without one (a
   * scratch build's rows).
   */
  renderScene(objects: SceneObjectRender[], options: ThumbnailOptions = {}): string | null {
    const picture = this.pictureOf(options);
    const camera = this.makeCamera(picture);
    return this.renderGroup(buildSceneMesh(objects, null, camera), camera, picture);
  }

  /**
   * Several models, each its own picture, all from one camera: the same
   * direction and one frame, the union of what they draw. Two versions of a
   * model then sit at the same place and scale in their pictures, so a
   * change of size or shape between them reads at a glance instead of each
   * being zoomed to fit. Null for a subject that shows nothing.
   */
  renderTogether(subjects: ThumbnailSubject[], options: ThumbnailOptions = {}): (string | null)[] {
    const picture = this.pictureOf(options);
    const camera = this.makeCamera(picture);
    const groups = subjects.map(subject => (subject.assembly
      ? this.assemblyGroup(subject.objects, subject.assembly.instances, subject.assembly.mates, subject.assembly.connectors ?? [], camera)
      : buildSceneMesh(subject.objects, null, camera)));
    const frame = new Box3();
    for (const group of groups) {
      if (group) {
        hideConnectors(group);
        group.updateMatrixWorld(true);
        frame.union(computeSceneBounds(group));
      }
    }
    return groups.map(group => (group ? this.renderGroup(group, camera, picture, frame) : null));
  }

  /**
   * A sub-assembly: one group per instance (same part-template building the
   * assembly view uses), posed at its warm-start transform, then refined by
   * the mate solver so the thumbnail shows the assembled arrangement rather
   * than every instance piled at its authored offset.
   */
  renderAssembly(
    objects: SceneObjectRender[],
    instances: SerializedAssemblyInstance[],
    mates: SerializedAssemblyMate[],
    connectors: SerializedAssemblyConnector[] = [],
    options: ThumbnailOptions = {},
  ): string | null {
    const picture = this.pictureOf(options);
    const camera = this.makeCamera(picture);
    const container = this.assemblyGroup(objects, instances, mates, connectors, camera);
    if (!container) {
      this.measured = null;
      return null;
    }
    return this.renderGroup(container, camera, picture);
  }

  dispose(): void {
    this.faceDepth.dispose();
    if (this.renderer) {
      disposeEnvironmentOf(this.renderer);
      this.renderer.dispose();
    }
    this.renderer = null;
  }

  /** An assembly's instances, each a group of its part template, posed and solved; null when none could be drawn. */
  private assemblyGroup(
    objects: SceneObjectRender[],
    instances: SerializedAssemblyInstance[],
    mates: SerializedAssemblyMate[],
    connectors: SerializedAssemblyConnector[],
    camera: PerspectiveCamera,
  ): Group | null {
    const templates = new Map<string, SceneObjectRender>();
    for (const obj of objects) {
      if (obj.type === 'part' && obj.id) {
        templates.set(obj.id, obj);
      }
    }

    const container = new Group();
    const groups = new Map<string, Group>();
    for (const inst of instances) {
      const template = templates.get(inst.partId);
      if (!template) {
        continue;
      }
      const group = new Group();
      // As the assembly view tags its instance groups: what a picture's ids name.
      group.userData.instanceId = inst.instanceId;
      group.position.set(inst.position.x, inst.position.y, inst.position.z);
      group.quaternion.set(inst.quaternion.x, inst.quaternion.y, inst.quaternion.z, inst.quaternion.w);
      group.add(buildObjectMesh(template, objects, null, camera));
      container.add(group);
      groups.set(inst.instanceId, group);
    }
    if (groups.size === 0) {
      return null;
    }

    // Best-effort: a solve that fails (or an over-free assembly) keeps the
    // warm-start poses, which the source authored to be roughly right.
    try {
      const model = new AssemblySolverModel({
        instances,
        mates,
        connectors,
        partGeometry: partId => PartMateGeometryReader.of(objects, partId),
      });
      // Only the instances that drew a group are solved — the same set the
      // assembly view solves.
      const out = this.solver.solve(model.input({
        poseOf: instanceId => groups.get(instanceId) ?? null,
      }));
      if (out.result === 'okay') {
        for (const solved of out.bodies) {
          const group = groups.get(solved.instanceId);
          if (group) {
            group.position.copy(solved.position);
            group.quaternion.copy(solved.quaternion);
          }
        }
      }
    } catch {
      // Keep warm-start poses.
    }

    return container;
  }

  /**
   * Shared tail: frame the group, light it, render, read back, clean up.
   * `frame` is what the camera is fitted to in place of the group's own
   * bounds (see {@link renderTogether}).
   *
   * The model's bounding sphere is fitted to the narrower of the picture's
   * two angles of view: the vertical one in a square or wide picture (as it
   * always was), the horizontal one in a tall picture, so the model is
   * never cut at its sides. A picture with `fitTo` is framed on those
   * shapes instead ({@link ScreenshotShapeFraming}), `frame` or not.
   */
  private renderGroup(group: Object3D, camera: PerspectiveCamera, picture: Picture, frame?: Box3): string | null {
    const renderer = this.ensureRenderer(picture);
    const scene = new Scene();
    scene.add(new AmbientLight(0xddeeff, 2.5));
    // An appearance part's thumbnail reflects the same studio the viewport does.
    scene.environment = environmentFor(renderer);

    hideConnectors(group);
    scene.add(group);
    scene.updateMatrixWorld(true);

    // A picture about some shapes is of the bodies: no sketch, plane or axis in it.
    const targeted = picture.hide.length > 0 || picture.focus.length > 0 || picture.fitTo !== null;
    const undo: (() => void)[] = targeted ? [isolateBodies(group)] : [];
    const done = (): void => {
      for (const step of undo.reverse()) {
        step();
      }
      scene.remove(group);
      // Materials are fresh per buildObjectMesh call (the assembly controller
      // disposes them the same way); geometry GPU buffers are reclaimed when
      // dispose() drops the shared context on dialog close.
      disposeMaterials(group);
    };

    const own = computeSceneBounds(group);
    const solids = geometryBoundsOf(group);
    this.measured = solids.isEmpty() ? null : solids;
    // The shapes to frame that this model draws: none of them, nothing to frame.
    const framed = picture.fitTo ? ScreenshotShapeFraming.drawn(group, picture.fitTo.shapes) : null;
    if (own.isEmpty() || (framed !== null && framed.length === 0)) {
      done();
      return null;
    }
    // Hide and focus after the bounds: they do not move the frame.
    undo.push(ScreenshotVisibility.apply(group, picture.hide, picture.focus));
    const box = frame && !frame.isEmpty() ? frame : own;

    const center = box.getCenter(new Vector3());
    const diameter = box.getSize(new Vector3()).length() * FIT_PADDING;
    const verticalHalfFov = (CAMERA_FOV * Math.PI) / 360;
    const halfFov = camera.aspect >= 1 ? verticalHalfFov : Math.atan(Math.tan(verticalHalfFov) * camera.aspect);
    const distance = Math.max(diameter / 2 / Math.sin(halfFov), 1);
    const { eye, target } = eyeTargetForNamedView(picture.view, center, distance);

    camera.up.copy(PartThumbnailRenderer.upFor(picture.view));
    camera.position.copy(eye);
    camera.near = Math.max(distance / 1000, 0.01);
    camera.far = distance + diameter * 4;
    camera.lookAt(target);
    camera.updateProjectionMatrix();

    let lookedAt = center;
    if (framed && picture.fitTo) {
      const fit: ScreenshotShapeFit = { shapes: framed, ...(picture.fitTo.margin !== undefined ? { margin: picture.fitTo.margin } : {}) };
      // Posed from the whole model's camera: a fit that finds nothing with extent keeps it.
      if (ScreenshotShapeFraming.measure(group, fit).pose(camera, { kind: 'named', name: picture.view }, { eye, target }, picture)) {
        lookedAt = camera.position.clone().add(camera.getWorldDirection(new Vector3()));
      }
    }

    const light = new DirectionalLight(0xffffff, 1);
    light.position.copy(camera.position);
    light.target.position.copy(lookedAt);
    scene.add(light);
    scene.add(light.target);

    this.faceDepth.render(renderer, scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');

    done();
    return dataUrl;
  }

  /**
   * The camera's up for a named view: Z, except for the two views that
   * look along Z (`top`, `bottom`), where `lookAt` would have no roll to
   * work from and Y is up the picture instead (as `exportUpFor` frames the
   * viewport's captures).
   */
  static upFor(view: NamedView): Vector3 {
    const direction = NAMED_VIEW_DIRECTIONS[view];
    return (direction.clone().cross(Z_UP).lengthSq() < 1e-9 ? PLAN_UP : Z_UP).clone();
  }

  /**
   * What a call asked for, with the renderer's own values for what it left
   * out. A size is a whole number of pixels, at least 1; a view must be one
   * of the named views. Anything else throws, before anything is drawn.
   */
  private pictureOf(options: ThumbnailOptions): Picture {
    const width = options.width ?? this.size;
    const height = options.height ?? this.size;
    for (const [name, side] of [['width', width], ['height', height]] as const) {
      if (!Number.isInteger(side) || side < 1) {
        throw new RangeError(`A thumbnail's ${name} is a whole number of pixels, at least 1: ${side}.`);
      }
    }
    const view = options.view ?? 'iso-ftr';
    if (!Object.prototype.hasOwnProperty.call(NAMED_VIEW_DIRECTIONS, view)) {
      throw new RangeError(`"${String(view)}" is not a named view. The views are: ${Object.keys(NAMED_VIEW_DIRECTIONS).join(', ')}.`);
    }
    const fitTo = options.fitTo
      ? { shapes: [...options.fitTo.shapes], ...(options.fitTo.margin !== undefined ? { margin: options.fitTo.margin } : {}) }
      : null;
    return { width, height, view, hide: [...(options.hide ?? [])], focus: [...(options.focus ?? [])], fitTo };
  }

  private makeCamera(picture: Picture): PerspectiveCamera {
    const camera = new PerspectiveCamera(CAMERA_FOV, picture.width / picture.height, 0.1, 1e7);
    camera.up.copy(Z_UP);
    return camera;
  }

  /**
   * The shared GL renderer, made on first use. A subclass gives a stand-in
   * where there is no WebGL to draw with (the UI tests: jsdom has none).
   */
  protected createRenderer(): WebGLRenderer {
    return new WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
  }

  /** The shared renderer, made on first use, at the size `picture` is drawn at. */
  private ensureRenderer(picture: Picture): WebGLRenderer {
    if (!this.renderer) {
      this.renderer = this.createRenderer();
      this.renderer.setSize(picture.width, picture.height);
      this.renderer.setPixelRatio(1);
      this.renderer.toneMapping = ACESFilmicToneMapping;
      this.renderer.outputColorSpace = SRGBColorSpace;
      this.drawnSize = { width: picture.width, height: picture.height };
    } else if (this.drawnSize.width !== picture.width || this.drawnSize.height !== picture.height) {
      this.renderer.setSize(picture.width, picture.height);
      this.drawnSize = { width: picture.width, height: picture.height };
    }
    return this.renderer;
  }
}

/** One call's picture: its size in pixels, its view and what it is about, every option filled in. */
type Picture = { width: number; height: number; view: NamedView; hide: string[]; focus: string[]; fitTo: ScreenshotShapeFit | null };

function hideConnectors(root: Object3D): void {
  root.traverse(child => {
    if (child.userData?.isConnector) {
      child.visible = false;
    }
  });
}

function disposeMaterials(root: Object3D): void {
  root.traverse(child => {
    const mat = (child as any).material;
    if (!mat) {
      return;
    }
    if (Array.isArray(mat)) {
      for (const m of mat) {
        m.dispose?.();
      }
    } else {
      mat.dispose?.();
    }
  });
}
