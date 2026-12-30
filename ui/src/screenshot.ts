import {
  ACESFilmicToneMapping,
  Box3,
  Color,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { FIT_PADDING, SceneContext } from './scene/scene-context';
import { orientCameraForView, resolveView, type ScreenshotView } from './screenshot-view';
import { findGeometryRoot, geometryBoundsOf } from './scene/scene-geometry-bounds';
import { runFrameHooks } from './meshes/frame-hooks';
import { disposeEnvironmentOf, environmentFor, sceneUsesEnvironment } from './meshes/appearance/environment';
import { withSketchConstraintVisibility } from './meshes/containers/sketch-constraint-visibility';
import {
  MultiViewLayout,
  ScreenshotAnnotationPlan,
  ScreenshotHighlightOverlay,
  ScreenshotPainter,
  ScreenshotVisibility,
  type ScreenshotAnnotation,
  type ScreenshotHighlightRef,
} from './screenshot-overlays';
import { SectionController, SectionPlaneMath, SectionStyles, type SectionSpec } from './scene/section-controller';
import { FaceDepthPrepass } from './scene/face-depth-prepass';
import { ScreenshotShapeFraming, type ScreenshotShapeFit } from './screenshot-shape-framing';

export type { ScreenshotAnnotation, ScreenshotHighlightRef } from './screenshot-overlays';
export type { SectionSpec } from './scene/section-controller';
export type { ScreenshotShapeFit } from './screenshot-shape-framing';

/**
 * Padding on a highlight-fitted frame: looser than a whole-model fit so a
 * single face or edge keeps enough of its surroundings to be located.
 */
const HIGHLIGHT_FIT_PADDING = 1.6;

export interface ScreenshotOptions {
  width: number;
  height: number;
  showGrid: boolean;
  showAxes: boolean;
  /**
   * Leave the grid and the axes as the viewport shows them (`showGrid` and
   * `showAxes` are then not applied): a picture of what the user is looking
   * at, whatever their settings and the mode.
   */
  keepHelpers: boolean;
  transparent: boolean;
  /**
   * The capture's background, a CSS colour (`'#ffffff'`), in place of the
   * scene's own (the theme's base colour). Ignored when `transparent`.
   */
  background: string | null;
  autoCrop: boolean;
  /** Fit camera to the model without cropping the canvas. */
  fitToModel: boolean;
  margin: number;
  view: ScreenshotView;
  /**
   * Render the model's bodies — its solids and surfaces — and nothing else:
   * sketches, construction planes/axes, connectors, standalone wires,
   * selection and hover overlays are hidden for the duration, and
   * sketch-mode ghost tinting is lifted so the bodies keep their real
   * colours. Fitting and auto-crop then frame the bodies alone. This is what
   * thumbnails want — a picture of the part, not of whatever the user was
   * editing.
   */
  solidsOnly: boolean;
  /**
   * Sketch constraint annotations, mirroring the sketch dialog's "Show
   * constraints" toggles: `showDimensions` covers distance/angle/radius/
   * diameter readouts, `showPositional` the relation badges and
   * coincidence dots. Both default to on; a capture that turns one off
   * rebuilds the sketch glyphs for the shot and restores them afterwards.
   */
  showDimensions: boolean;
  showPositional: boolean;
  /**
   * Include construction planes (the translucent `plane(…)` quads) in the
   * bounds that fitting and auto-crop frame. Off by default — a plane quad is
   * 200 mm square whatever the model's size, so it would swamp the framing of
   * a picture that is about the solids. A picture that is about the planes
   * turns it on and gets the quads, outline and arrow in frame.
   */
  framePlanes: boolean;
  /**
   * Device-pixel ratio of the export: the drawing buffer stays `width` ×
   * `height`, but screen-space overlays (constraint badges, dimension
   * readouts, vertex dots) are sized as if the canvas were `width /
   * pixelRatio` CSS pixels wide. A 2× export of a docs image that is shown
   * at half size then carries annotations at their on-screen size, like a
   * high-DPI screen would.
   */
  pixelRatio: number;
  /**
   * Faces/edges drawn highlighted through everything that occludes them
   * (translucent fill, thick edge line) — a bore or a far-side face is the
   * case that matters. Already resolved to index refs by the server.
   */
  highlight: ScreenshotHighlightRef[];
  /** Shape or instance ids left out of the render entirely. */
  hide: string[];
  /** Shape or instance ids kept as they are while everything else is ghosted in place. */
  focus: string[];
  /** Labelled point-to-point lines in document units, painted in screen space over the capture. */
  annotations: ScreenshotAnnotation[];
  /**
   * What to frame instead of the model. `'highlight'` frames the highlighted
   * entities (and annotation points). `{ shapes, margin? }` frames those shape
   * or instance ids as drawn, instance poses included, with the page's tight
   * fit from the view's direction (see {@link ScreenshotShapeFraming}) and
   * draws everything as it is; an id the page draws nothing for fails the
   * capture.
   */
  fitTo: 'highlight' | ScreenshotShapeFit | null;
  /** Multi captures: the cells' views, 2-6, laid out two per row. */
  views: ScreenshotView[];
  /**
   * Cut the model away on one side of a plane and cap the cut faces (see
   * {@link SectionController}). Applies to every cell of a multi capture.
   * Helpers outside the geometry root (grid, axes) stay whole; highlights
   * are clipped with the model.
   */
  section: SectionSpec | null;
}

const DEFAULTS: ScreenshotOptions = {
  width: 800,
  height: 800,
  showGrid: false,
  showAxes: false,
  keepHelpers: false,
  transparent: false,
  background: null,
  autoCrop: false,
  fitToModel: false,
  margin: 0,
  view: { kind: 'current' },
  solidsOnly: false,
  showDimensions: true,
  showPositional: true,
  framePlanes: false,
  pixelRatio: 1,
  highlight: [],
  hide: [],
  focus: [],
  annotations: [],
  fitTo: null,
  views: MultiViewLayout.DEFAULT_VIEWS,
  section: null,
};

/**
 * A capture's PNG in the form a picture leaves the page in for a workspace's
 * frame (WP 5.11a): a `data:image/png;base64,` URL, a string the frame
 * bridge carries as plain JSON and an `<img>` shows as it is.
 */
export class ScreenshotPng {
  static readonly DATA_URL_PREFIX = 'data:image/png;base64,';
  /** Bytes turned into characters at a time: few enough to pass as arguments, many enough to be quick. */
  private static readonly CHUNK = 0x8000;

  /** `png`, a PNG's bytes, as a data URL. */
  static async dataUrlOf(png: Blob): Promise<string> {
    const bytes = new Uint8Array(await png.arrayBuffer());
    let binary = '';
    for (let at = 0; at < bytes.length; at += ScreenshotPng.CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(at, at + ScreenshotPng.CHUNK));
    }
    return ScreenshotPng.DATA_URL_PREFIX + btoa(binary);
  }
}

/** Render the current scene to a PNG blob with the given options. */
export function captureScreenshot(sceneCtx: SceneContext, opts: Partial<ScreenshotOptions> = {}): Promise<Blob> {
  const options = { ...DEFAULTS, ...opts };
  const canvas = renderToCanvas(sceneCtx, options);
  return canvasToPng(canvas);
}

/**
 * Render one cell per requested view (default: iso-ftr, its opposite
 * iso-bbl, top and front — two opposed isometrics show every face in at
 * least one cell) into a single composite PNG, two cells per row, each with
 * its view label burned into the corner. `width`/`height` is the *total*
 * output size; the overlay options apply to every cell.
 */
export function captureScreenshotMulti(
  sceneCtx: SceneContext,
  opts: Partial<ScreenshotOptions> = {},
): Promise<Blob> {
  const merged: ScreenshotOptions = { ...DEFAULTS, ...opts };
  const views = merged.views.length > 0 ? merged.views : MultiViewLayout.DEFAULT_VIEWS;
  const layout = MultiViewLayout.cells(views.length, merged.width, merged.height);

  const composite = document.createElement('canvas');
  composite.width = layout.width;
  composite.height = layout.height;
  const ctx2d = composite.getContext('2d');
  if (!ctx2d) {
    return Promise.reject(new Error('Failed to get composite 2d context.'));
  }
  if (!merged.transparent) {
    ctx2d.fillStyle = '#ffffff';
    ctx2d.fillRect(0, 0, composite.width, composite.height);
  }

  views.forEach((view, i) => {
    const cell = layout.cells[i];
    const cellCanvas = renderToCanvas(sceneCtx, {
      ...merged,
      width: cell.width,
      height: cell.height,
      view,
      // Disable autoCrop per-cell so cells align on the grid.
      autoCrop: false,
      fitToModel: true,
    });
    ScreenshotPainter.paintViewLabel(cellCanvas, MultiViewLayout.labelFor(view), merged.pixelRatio);
    ctx2d.drawImage(cellCanvas, cell.x, cell.y);
  });

  return canvasToPng(composite);
}

/**
 * The core render-with-save/restore routine. Returns the final canvas (either
 * the raw renderer canvas, or an auto-cropped copy).
 */
function renderToCanvas(sceneCtx: SceneContext, options: ScreenshotOptions): HTMLCanvasElement {
  const {
    width, height, showGrid, showAxes, keepHelpers, transparent, background, autoCrop, fitToModel, margin, view, solidsOnly,
    showDimensions, showPositional, framePlanes, pixelRatio, highlight, hide, focus, annotations, fitTo, section,
  } = options;

  const scene = sceneCtx.scene;
  const camera = sceneCtx.camera;
  const cc = sceneCtx.cameraControls;

  // Measured before anything below changes the scene: an id the page draws
  // nothing for throws here, with nothing yet to undo.
  const shapeFraming = fitTo !== null && typeof fitTo === 'object' ? ScreenshotShapeFraming.measure(scene, fitTo) : null;

  // Every change made to the live scene for the shot registers its undo
  // here as it is made, and the undos run last to first however the capture
  // ends: one that fails half-way (a WebGL context the browser refuses, a
  // hook that throws) still leaves the user's view as it found it.
  const undo: (() => void)[] = [];
  try {
    // --- Save state, and apply the export settings ---
    // Solids-only goes first so the grid/axes toggles below still win over it,
    // and its restore runs last so everything lands back where it started.
    if (solidsOnly) {
      undo.push(isolateBodies(scene));
    }
    undo.push(withSketchConstraintVisibility(scene, {
      dimensions: showDimensions,
      positional: showPositional,
    }));
    // Hide/focus before the highlight overlay is built: the overlay's own
    // materials are never ghosted, and a highlight on a hidden shape simply
    // has nothing to show.
    undo.push(ScreenshotVisibility.apply(scene, hide, focus));
    const overlay = ScreenshotHighlightOverlay.build(scene, highlight);
    undo.push(() => overlay.dispose());
    const fitBox = fitTo === 'highlight' ? ScreenshotFraming.highlightBox(overlay, annotations) : null;

    const gridObj = scene.getObjectByName('grid');
    const defaultAxes = scene.getObjectByName('defaultAxesHelper');
    const sketchAxes = scene.getObjectByName('sketchAxesHelper');
    const savedGrid = gridObj?.visible;
    const savedDefaultAxes = defaultAxes?.visible;
    const savedSketchAxes = sketchAxes?.visible;
    const savedBackground = scene.background;
    undo.push(() => {
      if (gridObj) { gridObj.visible = savedGrid!; }
      if (defaultAxes) { defaultAxes.visible = savedDefaultAxes!; }
      if (sketchAxes) { sketchAxes.visible = savedSketchAxes!; }
      scene.background = savedBackground;
    });

    // Where camera-controls is taking the user's eye and target (the end of
    // a transition in flight): what a view relative to the user's camera
    // starts from. Read only; the controls are never moved.
    const savedCamPos = new Vector3();
    const savedCamTarget = new Vector3();
    cc.getPosition(savedCamPos);
    cc.getTarget(savedCamTarget);
    // The camera as the viewport left it this instant, its projection with
    // it, put back exactly once the shot is taken.
    const livePose = ScreenshotCameraPose.save(camera);
    undo.push(() => livePose.restore());

    if (!keepHelpers) {
      if (gridObj) { gridObj.visible = showGrid; }
      if (defaultAxes) { defaultAxes.visible = showAxes; }
      if (sketchAxes) { sketchAxes.visible = showAxes; }
    }
    if (transparent) {
      scene.background = null;
    } else if (background) {
      scene.background = new Color(background);
    }

    // Adjust camera projection for export aspect ratio BEFORE applying a view,
    // so view fitting computes zoom against the correct frustum dimensions.
    const exportAspect = width / height;
    const cam = camera as any;
    if (cam.isOrthographicCamera) {
      const currentHeight = cam.top - cam.bottom;
      cam.left = -exportAspect * currentHeight / 2;
      cam.right = exportAspect * currentHeight / 2;
      cam.updateProjectionMatrix();
    } else {
      // A shape-framed close-up widens the clip range for the shot too; the pose puts near and far back.
      cam.aspect = exportAspect;
      cam.updateProjectionMatrix();
    }

    // --- Apply requested view (if any) ---
    // Stateless: we mutate the camera directly and restore it below. The user's
    // CameraControls are never moved, so the interactive view is preserved.
    // The `section` view kind looks at the capture's section; resolved once for
    // both framings (null without a section sends that kind to iso-ftr).
    const resolvedSection = section ? SectionPlaneMath.resolve(section) : null;
    if (shapeFraming) {
      // Every view kind, `current` included: the view lends the direction and
      // the tight fit places the camera on the shapes.
      shapeFraming.pose(camera, view, { eye: savedCamPos, target: savedCamTarget }, { width, height }, resolvedSection);
    } else if (view.kind !== 'current') {
      const resolved = ScreenshotFraming.frameFor(sceneCtx, framePlanes, fitBox);
      const target = resolveView(view, resolved.center, resolved.diameter, savedCamPos, savedCamTarget, resolvedSection);
      if (target) {
        orientCameraForView(camera, target.eye, target.target);
        ScreenshotSphereFit.apply(camera, target.target, resolved.diameter);
      }
    } else if (autoCrop || fitToModel || fitBox) {
      // Original behavior: keep the user's viewing direction, just refit — to
      // the highlight when the capture asked for that, else to the model.
      const frame = fitBox ? ScreenshotFraming.frameOf(fitBox, HIGHLIGHT_FIT_PADDING) : ScreenshotFraming.modelFrame(sceneCtx, framePlanes);
      if (frame && frame.diameter > 0) {
        const { center, diameter } = frame;
        const dir = new Vector3();
        camera.getWorldDirection(dir);
        camera.position.copy(center).sub(dir.clone().multiplyScalar(1000));
        camera.lookAt(center);
        ScreenshotSphereFit.apply(camera, center, diameter);
      }
    }

    // --- Render to off-screen canvas ---
    // The section goes on last, after every visibility change above, and is
    // cleared right after the render: its caps are built from what is visible
    // and its overlays hang off the model meshes (see SectionController).
    const sectionController = section ? ScreenshotSection.apply(sceneCtx, section) : null;
    if (sectionController) {
      undo.push(() => sectionController.clear());
    }
    const tmpRenderer = new WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      // The caps of a section are stencil-masked; three defaults the buffer off.
      stencil: sectionController !== null,
    });
    // dispose() alone leaves the WebGL context alive until GC; a page that
    // captures repeatedly (docs generation, an agent's MCP screenshots) then
    // hits the browser's per-page context cap and loses the live viewport's.
    undo.push(() => {
      tmpRenderer.dispose();
      tmpRenderer.forceContextLoss();
    });
    // Material clipping only for the section: a capture taken in sketch mode
    // keeps drawing the whole model, as it always has.
    tmpRenderer.localClippingEnabled = sectionController !== null;
    // Pixel ratio first: setSize multiplies the drawing buffer by it, so the
    // buffer lands on width × height while getSize() — what the overlay
    // layout sizes glyphs against — reports the CSS-pixel canvas.
    const ratio = pixelRatio > 0 && Number.isFinite(pixelRatio) ? pixelRatio : 1;
    tmpRenderer.setPixelRatio(ratio);
    tmpRenderer.setSize(width / ratio, height / ratio, false);
    tmpRenderer.toneMapping = ACESFilmicToneMapping;
    tmpRenderer.outputColorSpace = SRGBColorSpace;

    // The light follows the shot's camera; the next live frame puts it back on the user's.
    const dir = new Vector3();
    camera.getWorldDirection(dir);
    scene.traverse((obj) => {
      if ((obj as any).isDirectionalLight) {
        obj.position.copy(dir.clone().multiplyScalar(-10));
      }
    });

    // Screen-space layout passes (sketch annotation declutter, glyph sizing)
    // size and place their sprites against a renderer + camera, and a freshly
    // rebuilt glyph set is invisible until one has run. Lay out against the
    // export renderer so annotations come out at their intended pixel size in
    // the capture (scaled by pixelRatio) rather than at whatever the live
    // viewport's zoom made them; the next live frame lays them out again for
    // the screen.
    runFrameHooks(tmpRenderer, camera);
    // The live environment texture belongs to the viewport's GL context: an
    // appearance part is shaded against one generated for this renderer, and
    // the scene gets its own back before the viewport draws again.
    const liveEnvironment = scene.environment;
    const ownsEnvironment = sceneUsesEnvironment(scene);
    if (ownsEnvironment) {
      scene.environment = environmentFor(tmpRenderer);
    }
    // A curve's line tests its centerline against the faces' depth, drawn
    // first in this renderer's own context when the capture has one.
    const faceDepth = new FaceDepthPrepass();
    try {
      faceDepth.render(tmpRenderer, scene, camera);
    } finally {
      faceDepth.dispose();
      if (ownsEnvironment) {
        scene.environment = liveEnvironment;
        disposeEnvironmentOf(tmpRenderer);
      }
    }
    // Project while the camera is still posed for the capture; painted below.
    const plannedAnnotations = ScreenshotAnnotationPlan.project(annotations, camera, width, height);
    // Before the crop measures bounds, and before the overlays it clipped go.
    sectionController?.clear();

    // --- Optional auto-crop ---
    let exportCanvas: HTMLCanvasElement = tmpRenderer.domElement;
    const cropOffset = { x: 0, y: 0 };

    if (autoCrop) {
      const cropRect = computeCropRect(sceneCtx, width, height, margin, framePlanes);
      if (cropRect) {
        cropOffset.x = cropRect.x;
        cropOffset.y = cropRect.y;
        const cropped = document.createElement('canvas');
        cropped.width = cropRect.w;
        cropped.height = cropRect.h;
        const ctx2d = cropped.getContext('2d')!;
        ctx2d.drawImage(tmpRenderer.domElement, cropRect.x, cropRect.y, cropRect.w, cropRect.h, 0, 0, cropRect.w, cropRect.h);
        exportCanvas = cropped;
      }
    }

    // Detach exportCanvas before disposing the renderer, so callers can still
    // read its pixels (drawImage is synchronous, so this is fine for the
    // composite path too).
    const finalCanvas = detachCanvas(exportCanvas, width, height);
    ScreenshotPainter.paintAnnotations(finalCanvas, plannedAnnotations, ratio, cropOffset);
    return finalCanvas;
  } finally {
    // --- Restore state ---
    ScreenshotUndo.run(undo);
    sceneCtx.requestRender();
  }
}

/**
 * Hide every renderable that is not part of a body, and lift the sketch-mode
 * ghost tint off the materials that carry one. Returns the undo. The
 * thumbnail renderer draws a workspace's picture of some shapes of a built
 * model with it too (`PartThumbnailRenderer`).
 *
 * A body is a {@link BodyMesh} subtree (`userData.isSolid` or
 * `userData.isSurface`); a select overlay's copy of one (render order 999) and
 * meta shapes are overlays, not model, so they go too. Lights, cameras and
 * bare groups are left alone — only objects that draw something are
 * toggled, which is all the bounds fitting and the renderer look at.
 */
export function isolateBodies(scene: Object3D): () => void {
  const hidden: Object3D[] = [];
  const tinted: Array<{ material: any; color: Color }> = [];

  const prune = (node: Object3D, insideBody: boolean): void => {
    if (!node.visible) {
      return;
    }
    const o = node as any;
    let inside = insideBody;
    if (!inside && (node.userData.isSolid || node.userData.isSurface)) {
      inside = !node.userData.isMetaShape && node.renderOrder < 999;
    }
    const drawsSomething = !!(o.isMesh || o.isLine || o.isPoints || o.isSprite);
    if (drawsSomething && (!inside || node.userData.isMetaShape || node.renderOrder >= 999)) {
      node.visible = false;
      hidden.push(node);
      return;
    }
    if (inside && o.material) {
      const materials = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of materials) {
        if (m.userData?.ghostOriginalColor && m.color instanceof Color) {
          tinted.push({ material: m, color: m.color.clone() });
          m.color.copy(m.userData.ghostOriginalColor);
        }
      }
    }
    for (const child of node.children) {
      prune(child, inside);
    }
  };
  prune(scene, false);

  return () => {
    for (const node of hidden) {
      node.visible = true;
    }
    for (const { material, color } of tinted) {
      material.color.copy(color);
    }
  };
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to create PNG blob.'));
      }
    }, 'image/png');
  });
}

/**
 * Copy a canvas to a fresh one we own — the WebGLRenderer's canvas is disposed
 * with the renderer, so we need to detach the pixels before that happens.
 */
function detachCanvas(src: HTMLCanvasElement, w: number, h: number): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.width || w;
  out.height = src.height || h;
  const ctx = out.getContext('2d');
  if (!ctx) {
    return src;
  }
  ctx.drawImage(src, 0, 0);
  return out;
}

/**
 * The live camera as the viewport left it, put back exactly once a capture
 * has posed it for its shot: its position, its rotation, its up and its
 * zoom, and its projection (the frustum of an orthographic camera; the
 * aspect and the clip range of a perspective one), which a capture sets to
 * the picture's proportions.
 *
 * Camera-controls is told nothing. The capture only read it, so its own
 * state is still the user's, and a transition in flight (the fit after a
 * render, the damping after an orbit) carries on from where it was. Setting
 * the controls to their end values, as the capture once did, finished such
 * a transition at once: the view jumped under the user. A picture a workspace
 * takes on every render would make that jump on every render.
 *
 * The camera's world matrix is brought up to date as well: the capture's
 * render left the shot's in it, and anything that reads it before the next
 * frame (a raycast under the pointer, `getWorldDirection`) would read the
 * shot's direction instead of the user's.
 */
export class ScreenshotCameraPose {

  private constructor(
    private readonly camera: SceneContext['camera'],
    private readonly position: Vector3,
    private readonly quaternion: Quaternion,
    private readonly up: Vector3,
    private readonly zoom: number,
    private readonly projection: Record<string, number>,
  ) {}

  static save(camera: SceneContext['camera']): ScreenshotCameraPose {
    const projection = (camera as OrthographicCamera).isOrthographicCamera
      ? ScreenshotCameraPose.fields(camera, ['left', 'right', 'top', 'bottom', 'near', 'far'])
      : ScreenshotCameraPose.fields(camera, ['aspect', 'near', 'far']);
    return new ScreenshotCameraPose(camera, camera.position.clone(), camera.quaternion.clone(), camera.up.clone(), camera.zoom, projection);
  }

  private static fields(camera: object, names: readonly string[]): Record<string, number> {
    return Object.fromEntries(names.map(name => [name, (camera as Record<string, number>)[name]]));
  }

  restore(): void {
    const camera = this.camera;
    Object.assign(camera, this.projection);
    camera.position.copy(this.position);
    camera.quaternion.copy(this.quaternion);
    camera.up.copy(this.up);
    camera.zoom = this.zoom;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }
}

/**
 * Framing a sphere (the model's, or a highlight's: a centre and a diameter)
 * with a capture's camera, which already looks at `center` from the side the
 * picture is taken from.
 *
 * An orthographic camera stays where it stands and takes the zoom at which
 * the sphere fills the narrower side of its window. A perspective camera has
 * no such zoom: what it sees is decided by how far it stands, so it is moved
 * along its line of sight to the distance at which the sphere touches the
 * narrower side of its view. Left at the stand-off an orthographic shot is
 * taken from, it drew a model larger than that stand-off shows cut off by the
 * frame, and a smaller one as a speck the auto-crop then cut out at a few
 * pixels. Either camera's clip range is widened to hold the sphere from
 * where it stands; the pose the capture saved puts the range back.
 */
export class ScreenshotSphereFit {

  static apply(camera: SceneContext['camera'], center: Vector3, diameter: number): void {
    if (!(diameter > 0)) {
      camera.updateProjectionMatrix();
      return;
    }
    const direction = camera.getWorldDirection(new Vector3());
    if ((camera as OrthographicCamera).isOrthographicCamera) {
      const ortho = camera as OrthographicCamera;
      ortho.zoom = Math.min(ortho.right - ortho.left, ortho.top - ortho.bottom) / diameter;
      const distance = center.clone().sub(ortho.position).dot(direction);
      ortho.near = Math.min(ortho.near, distance - diameter);
      ortho.far = Math.max(ortho.far, distance + diameter);
    } else {
      const persp = camera as PerspectiveCamera;
      const distance = ScreenshotSphereFit.distanceFor(persp, diameter);
      persp.position.copy(center).addScaledVector(direction, -distance);
      persp.near = Math.min(persp.near, distance / 1000);
      persp.far = Math.max(persp.far, distance + diameter);
    }
    camera.updateProjectionMatrix();
  }

  /** How far from a sphere's centre `camera` stands for the sphere to touch the narrower side of its view. */
  static distanceFor(camera: PerspectiveCamera, diameter: number): number {
    // The effective field of view: the camera's own, narrowed by its zoom.
    const halfVertical = (camera.getEffectiveFOV() * Math.PI) / 360;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * camera.aspect);
    return (diameter / 2) / Math.sin(Math.min(halfVertical, halfHorizontal));
  }
}

/**
 * The undos a capture registered as it changed the live scene, run last to
 * first. Each runs whatever the one before it did: a step that throws is
 * logged, and the rest still put the view back.
 */
class ScreenshotUndo {

  static run(steps: (() => void)[]): void {
    for (let at = steps.length - 1; at >= 0; at--) {
      try {
        steps[at]();
      } catch (err) {
        console.error('FluidCAD: a screenshot could not put the view back as it was.', err);
      }
    }
  }
}

/**
 * A capture's section view: one {@link SectionController} applied to the
 * geometry root for the duration of the render, in the look the viewport's
 * section view has (distinct cap colours, hatched for the model's size).
 * Nothing to cut (an empty scene) yields null so the renderer is not asked
 * for a stencil buffer.
 */
class ScreenshotSection {

  static apply(sceneCtx: SceneContext, section: SectionSpec): SectionController | null {
    const root = geometryRoot(sceneCtx);
    if (!root) {
      return null;
    }
    const controller = new SectionController();
    controller.apply(root, section, SectionStyles.viewer(geometryBoundsOf(root)));
    return controller;
  }
}

/**
 * What a capture frames: the whole model (a named view, `fitToModel`), or
 * the highlighted entities when the capture asks for `fitTo: "highlight"` —
 * one centre-plus-bounding-diameter, so every view kind fits the same way.
 * `fitTo: { shapes }` is framed by {@link ScreenshotShapeFraming} instead.
 */
class ScreenshotFraming {

  /** The frame a view is resolved against: the highlight box when one is given and non-empty, else the model. */
  static frameFor(sceneCtx: SceneContext, framePlanes: boolean, fitBox: Box3 | null): { center: Vector3; diameter: number } {
    if (fitBox && !fitBox.isEmpty()) {
      return ScreenshotFraming.frameOf(fitBox, HIGHLIGHT_FIT_PADDING);
    }
    return ScreenshotFraming.modelFrame(sceneCtx, framePlanes) ?? { center: new Vector3(), diameter: 100 };
  }

  /** The model's frame, or null when the scene has no geometry to frame. */
  static modelFrame(sceneCtx: SceneContext, framePlanes: boolean): { center: Vector3; diameter: number } | null {
    const box = new Box3();
    const root = geometryRoot(sceneCtx);
    if (root) {
      root.updateWorldMatrix(true, true);
      expandBounds(box, root, framePlanes);
    }
    if (box.isEmpty()) {
      return null;
    }
    return ScreenshotFraming.frameOf(box, FIT_PADDING);
  }

  static frameOf(box: Box3, padding: number): { center: Vector3; diameter: number } {
    const center = box.getCenter(new Vector3());
    const diameter = box.getSize(new Vector3()).length() * padding;
    return { center, diameter };
  }

  /**
   * The box a highlight fit frames: the overlay meshes plus every annotation
   * endpoint (a measurement's realizing points sit on the entities, but an
   * arbitrary annotation may reach outside them). Empty when nothing matched.
   */
  static highlightBox(overlay: ScreenshotHighlightOverlay, annotations: ScreenshotAnnotation[]): Box3 {
    const box = overlay.bounds.clone();
    for (const point of ScreenshotAnnotationPlan.points(annotations)) {
      box.expandByPoint(point);
    }
    return box;
  }
}

/**
 * The group holding the modelled geometry for the current mode: the assembly
 * container (instances posed by the solver) while an assembly is mounted,
 * otherwise the compiled part mesh. Measuring only `compiledMesh` here left
 * every assembly screenshot un-fitted and un-cropped — the container is what
 * the assembly render mounts in its place.
 */
function geometryRoot(sceneCtx: SceneContext): Object3D | null {
  const container = sceneCtx.scene.getObjectByName('assemblyContainer') ?? null;
  return findGeometryRoot(sceneCtx.scene, container);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function computeCropRect(
  sceneCtx: SceneContext,
  canvasW: number,
  canvasH: number,
  margin: number,
  framePlanes: boolean,
): { x: number; y: number; w: number; h: number } | null {
  const root = geometryRoot(sceneCtx);
  if (!root) { return null; }

  root.updateWorldMatrix(true, true);
  const box = new Box3();
  expandBounds(box, root, framePlanes);
  if (box.isEmpty()) { return null; }

  const camera = sceneCtx.camera;
  const corners = [
    new Vector3(box.min.x, box.min.y, box.min.z),
    new Vector3(box.max.x, box.min.y, box.min.z),
    new Vector3(box.min.x, box.max.y, box.min.z),
    new Vector3(box.max.x, box.max.y, box.min.z),
    new Vector3(box.min.x, box.min.y, box.max.z),
    new Vector3(box.max.x, box.min.y, box.max.z),
    new Vector3(box.min.x, box.max.y, box.max.z),
    new Vector3(box.max.x, box.max.y, box.max.z),
  ];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const c of corners) {
    c.project(camera);
    const px = (c.x + 1) / 2 * canvasW;
    const py = (1 - c.y) / 2 * canvasH;
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }

  const x = Math.max(0, Math.floor(minX - margin));
  const y = Math.max(0, Math.floor(minY - margin));
  const x2 = Math.min(canvasW, Math.ceil(maxX + margin));
  const y2 = Math.min(canvasH, Math.ceil(maxY + margin));
  const w = x2 - x;
  const h = y2 - y;

  if (w <= 0 || h <= 0) { return null; }
  return { x, y, w, h };
}

/** Recursively expand a Box3 to include all visible geometry.
 *  Unlike the viewer's expandBoxExcludingMeta, this includes guide/construction
 *  edges so that screenshots frame everything the user can see. Construction
 *  planes are skipped because their geometry extends far beyond the model,
 *  unless the capture asks for them (`framePlanes`). */
function expandBounds(box: Box3, object: Object3D, framePlanes = false): void {
  if (object.userData.isConstructionPlane && !framePlanes) { return; }
  if (!object.visible) { return; }
  // Section caps and coplanar overlays redraw model surfaces; they add no extent of their own.
  if (object.userData.isSectionOverlay) { return; }
  const o = object as any;
  if ((o.isMesh || o.isLine || o.isPoints) && o.geometry) {
    o.geometry.computeBoundingBox();
    if (o.geometry.boundingBox) {
      box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
    }
  }
  for (const child of object.children) {
    expandBounds(box, child, framePlanes);
  }
}
