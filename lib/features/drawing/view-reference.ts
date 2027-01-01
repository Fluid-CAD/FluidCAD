import type { SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import { Face } from "../../common/face.js";
import { Edge } from "../../common/edge.js";
import { BuildError } from "../../common/build-error.js";
import { FilterBuilderBase } from "../../filters/filter-builder-base.js";
import type { EdgeFilterBuilder } from "../../filters/edge/edge-filter.js";
import type { FaceFilterBuilder } from "../../filters/face/face-filter.js";
import { DefaultNames } from "../../rendering/default-names.js";
import type { Scene } from "../../rendering/scene.js";
import { withUnit } from "../../units/registry.js";
import { Part } from "../part.js";
import { Exposed } from "../exposed.js";
import { SelectSceneObject } from "../select.js";
import type { DrawingViewObject } from "./view.js";

/** The point of an edge or a face a reference stands for instead of the whole of it: `.start()`, `.end()`, `.center()`. */
export type ReferenceSnap = 'start' | 'end' | 'center';

/** What a reference names in its view's model. */
export type ReferenceSource =
  /** A bucket of a feature: `front.feature('Boss').endEdges(0)`. */
  | { kind: 'feature'; feature: string; accessor: string; args: unknown[] }
  /** A filter over the whole model: `front.edges(edge().circle())`. */
  | { kind: 'model'; type: 'edge' | 'face'; filters: FilterBuilderBase<Shape>[] }
  /** What the part published: `front.exposed('bore')`. */
  | { kind: 'exposed'; name: string };

/**
 * Geometry of a view's model, named for an annotation:
 * `front.feature('Boss').endEdges()`, `front.edges(edge().line())`,
 * `front.exposed('bore')`. It is a name, not geometry: nothing is looked up
 * until the annotation that holds it builds, when it resolves against the
 * part variant its view draws ({@link ViewReferences.resolve}).
 *
 * `.start()`, `.end()` and `.center()` narrow it to one point, as they do
 * on a selection in a part file: the ends of an edge, the middle of an edge
 * or a face, the centre of a circle, a point on a cylinder's axis.
 */
export class ViewReference {
  constructor(
    readonly view: DrawingViewObject,
    readonly source: ReferenceSource,
    readonly snap: ReferenceSnap | null = null,
  ) {}

  /** The start of the edge the reference names — its first, when it names several. */
  start(): ViewReference {
    return new ViewReference(this.view, this.source, 'start');
  }

  /** The end of the edge the reference names — its first, when it names several. */
  end(): ViewReference {
    return new ViewReference(this.view, this.source, 'end');
  }

  /** The centre of the edge or the face the reference names: a circle's centre, a point on a cylinder's axis, the middle of anything else. */
  center(): ViewReference {
    return new ViewReference(this.view, this.source, 'center');
  }

  /** The reference as its statement writes it after the view: `feature('Boss').endEdges(0)`. */
  describe(): string {
    const snap = this.snap ? `.${this.snap}()` : '';
    switch (this.source.kind) {
      case 'feature':
        return `feature('${this.source.feature}').${this.source.accessor}(${this.source.args.map(ViewReference.argument).join(', ')})${snap}`;
      case 'model':
        return `${this.source.type}s(${this.source.filters.length > 0 ? '…' : ''})${snap}`;
      case 'exposed':
        return `exposed('${this.source.name}')${snap}`;
    }
  }

  private static argument(value: unknown): string {
    return typeof value === 'number' || typeof value === 'string' ? JSON.stringify(value) : '…';
  }
}

/**
 * A feature of a view's model, for naming its geometry:
 * `front.feature('Boss')`. It answers the feature's own bucket accessors —
 * `startEdges`, `endEdges`, `sideEdges`, `startFaces`, `endFaces`,
 * `sideFaces`, `capFaces`, `internalFaces` and the rest, the buckets a
 * custom feature declares included — with the indices and filters they take
 * in a part file, each returning a {@link ViewReference}. Read-only: there
 * is nothing else on it.
 */
export interface ViewFeature {
  startEdges(...args: (number | EdgeFilterBuilder)[]): ViewReference;
  endEdges(...args: (number | EdgeFilterBuilder)[]): ViewReference;
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ViewReference;
  capEdges(...args: (number | EdgeFilterBuilder)[]): ViewReference;
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ViewReference;
  boundaryEdges(...args: (number | EdgeFilterBuilder)[]): ViewReference;
  edges(...args: (number | EdgeFilterBuilder)[]): ViewReference;
  startFaces(...args: (number | FaceFilterBuilder)[]): ViewReference;
  endFaces(...args: (number | FaceFilterBuilder)[]): ViewReference;
  sideFaces(...args: (number | FaceFilterBuilder)[]): ViewReference;
  capFaces(...args: (number | FaceFilterBuilder)[]): ViewReference;
  internalFaces(...args: (number | FaceFilterBuilder)[]): ViewReference;
  bendFaces(...args: (number | FaceFilterBuilder)[]): ViewReference;
  faces(...args: (number | FaceFilterBuilder)[]): ViewReference;
  /** A bucket a custom feature declares, by its accessor's name. */
  [bucket: string]: (...args: any[]) => ViewReference;
}

/** Property reads a handle answers with nothing: what a promise check, a log or a test's matcher asks any object for. */
const NOT_BUCKETS: ReadonlySet<string> = new Set(['then', 'toJSON', 'constructor', 'inspect', 'nodeType', 'asymmetricMatch', 'valueOf', 'toString']);

/**
 * A reference that names nothing to draw a dimension to: the feature is
 * not there, the bucket is empty, the geometry is not in the view. The row
 * that holds it is dangling — an error of the reference, not of the
 * statement's own writing.
 */
export class DanglingReference extends BuildError {
  /**
   * @param unsuitable - The geometry is there and the view shows it, but it is not the kind of thing asked for: a face seen from the front where a line was wanted.
   */
  constructor(diagnostic: string, hint?: string, readonly unsuitable = false) {
    super(diagnostic, hint);
    this.name = 'DanglingReference';
  }
}

/**
 * What the references of a view resolve to: the faces and edges of the part
 * variant the view draws.
 *
 * Everything here only reads. A bucket's selection is made the way a part
 * file's statement makes it — the feature's own accessor, called with the
 * reference's arguments — but the object it returns never joins the scene:
 * it is built here, read, and dropped. So it is no row, it is nothing a
 * later bare `fillet()` or `color()` could take as the last selection, and
 * no feature removes its shapes: the part renders as it does in its own
 * file, whether a drawing names its geometry or not.
 */
export class ViewReferences {
  /** The handle `view.feature(name)` answers with: any bucket accessor, recorded with its arguments. */
  static feature(view: DrawingViewObject, name: string): ViewFeature {
    return new Proxy({} as ViewFeature, {
      get(_target, key) {
        if (typeof key !== 'string' || NOT_BUCKETS.has(key)) {
          return undefined;
        }
        return (...args: unknown[]) => new ViewReference(view, { kind: 'feature', feature: name, accessor: key, args });
      },
    });
  }

  /**
   * The faces and edges `reference` names, as they stand in the finished
   * part; throws a {@link DanglingReference} when it names none.
   */
  static resolve(scene: Scene, reference: ViewReference): (Face | Edge)[] {
    const part = reference.view.getRootView().getPart();
    if (!part) {
      throw new DanglingReference(`${reference.describe()}: the model of the view was not built.`);
    }
    const shapes = withUnit(part.getTargetUnit(), () => ViewReferences.shapesOf(scene, part, reference))
      .filter((shape): shape is Face | Edge => shape instanceof Face || shape instanceof Edge);
    if (shapes.length === 0) {
      throw new DanglingReference(
        `${reference.describe()} names no geometry in '${part.partName}'.`,
        "The feature no longer makes it, or the filter matches nothing: name other geometry.",
      );
    }
    return shapes;
  }

  private static shapesOf(scene: Scene, part: Part, reference: ViewReference): Shape[] {
    const { source } = reference;
    switch (source.kind) {
      case 'feature': {
        const feature = ViewReferences.featureNamed(scene, part, source.feature);
        const buckets = [...feature.bucketDefs('edge'), ...feature.bucketDefs('face')].map((def) => def.accessor);
        const accessor = (feature as unknown as Record<string, unknown>)[source.accessor];
        if (!buckets.includes(source.accessor) || typeof accessor !== 'function') {
          throw new DanglingReference(
            `feature('${source.feature}') has no ${source.accessor}().`,
            buckets.length > 0 ? `It answers ${[...new Set(buckets)].map((name) => `${name}()`).join(', ')}.` : "It has no faces or edges of its own to name: use the view's edges(filter) or faces(filter).",
          );
        }
        // The feature's own accessor, as a part file calls it. The selection it makes stays out of the scene.
        const selection = accessor.apply(feature, source.args) as SceneObject;
        if (selection.isLazy()) {
          selection.build();
        }
        return selection.getAddedShapes();
      }
      case 'model':
        return SelectSceneObject.evaluateFilters(source.filters, ViewReferences.membersOf(part));
      case 'exposed': {
        const exposures = part.getNamedExposures();
        if (!Object.hasOwn(exposures, source.name)) {
          const declared = Object.keys(exposures);
          throw new DanglingReference(
            `'${part.partName}' exposes no '${source.name}'.`,
            declared.length > 0 ? `It exposes ${declared.map((name) => `'${name}'`).join(', ')}.` : "It has no expose() statement.",
          );
        }
        // A scope-less read: the publication hid the selection from the screen only.
        return exposures[source.name].getShapes().flatMap((shape) =>
          (shape instanceof Face || shape instanceof Edge ? [shape] : [...shape.getSubShapes('face'), ...shape.getSubShapes('edge')]));
      }
    }
  }

  /**
   * The feature of `part` called `name`: the one a statement named so with
   * `.name()`, else the one whose numbered label in the timeline reads so
   * ("Extrude 2"). Several rows under one name — a clone carries its
   * original's label — are refused as ambiguous: none is picked.
   */
  static featureNamed(scene: Scene, part: Part, name: string): SceneObject {
    const members = ViewReferences.membersOf(part).filter((object) => object !== part && !(object instanceof Exposed));
    const named = members.filter((object) => object.hasCustomName() && object.getName() === name);
    const found = named.length > 0 ? named : ViewReferences.labelled(scene, part, name).filter((object) => members.includes(object));
    if (found.length === 1) {
      return found[0];
    }
    if (found.length > 1) {
      throw new DanglingReference(
        `feature('${name}') is ambiguous: ${found.length} rows of '${part.partName}' are called '${name}'.`,
        named.length > 0
          ? "Give each of them its own .name() in the part file."
          : "A copy carries its original's numbered label: give the feature a .name() in the part file and reference that.",
      );
    }
    throw new DanglingReference(
      `'${part.partName}' has no feature '${name}'.`,
      "It was renamed or removed: name the feature as the part file's timeline lists it.",
    );
  }

  /** The part and everything nested in it, in scene order. */
  static membersOf(part: Part): SceneObject[] {
    const members: SceneObject[] = [];
    const walk = (object: SceneObject) => {
      members.push(object);
      object.getChildren().forEach(walk);
    };
    walk(part);
    return members;
  }

  /**
   * The name a drawing references `feature` of `part` by: the one its
   * statement gives it with `.name()` (`named`), else its numbered label in
   * the part's timeline. Null for a row with neither, and for one that is
   * no feature of the part. The name is not checked to be the feature's
   * alone: {@link featureNamed} refuses one several rows share.
   */
  static nameOf(scene: Scene, part: Part, feature: SceneObject): { name: string; named: boolean } | null {
    if (feature === part || feature instanceof Exposed || !ViewReferences.membersOf(part).includes(feature)) {
      return null;
    }
    if (feature.hasCustomName()) {
      return { name: feature.getName(), named: true };
    }
    const label = ViewReferences.labels(scene, part).get(feature);
    return label === undefined ? null : { name: label, named: false };
  }

  /**
   * The rows whose numbered label is `name`, numbered as the part's own
   * file numbers them.
   */
  private static labelled(scene: Scene, part: Part, name: string): SceneObject[] {
    const labels = ViewReferences.labels(scene, part);
    return [...labels.keys()].filter((object) => labels.get(object) === name);
  }

  /**
   * The numbered label of each row of the part's file, as that file
   * numbers them: over the rows of that file, one variant of each of
   * its parts — the view's own for the part it draws, so that a view of
   * another configuration finds "Extrude 2" in the variant it shows.
   */
  private static labels(scene: Scene, part: Part): Map<SceneObject, string> {
    const partOf = (object: SceneObject): Part | null => {
      let top: Part | null = null;
      for (let current: SceneObject | null = object; current; current = current.getParent()) {
        if (current instanceof Part) {
          top = current;
        }
      }
      return top;
    };
    const definition = (candidate: Part): string => {
      const location = candidate.getSourceLocation();
      return `${location?.filePath ?? ''}:${location?.line ?? ''}:${location?.column ?? ''}:${candidate.partName}`;
    };
    const file = part.getSourceLocation()?.filePath;
    const chosen = new Map<string, Part>([[definition(part), part]]);
    const rows: SceneObject[] = [];
    for (const object of scene.getTimelineObjects()) {
      const owner = partOf(object);
      if (!owner || owner.getSourceLocation()?.filePath !== file) {
        continue;
      }
      const key = definition(owner);
      if (!chosen.has(key)) {
        chosen.set(key, owner);
      }
      if (chosen.get(key) === owner) {
        rows.push(object);
      }
    }
    const all = DefaultNames.labelsFor(rows);
    const labels = new Map<SceneObject, string>();
    for (const object of rows) {
      const label = all.get(object);
      if (label !== undefined) {
        labels.set(object, label);
      }
    }
    return labels;
  }
}
