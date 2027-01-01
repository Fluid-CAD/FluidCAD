import type { SceneObject, SourceLocation } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import { Face } from "../../common/face.js";
import { Edge } from "../../common/edge.js";
import type { BodyShape } from "../../common/body-shape.js";
import type { BodyKind } from "../../filters/body-kind.js";
import { ShapeFilter } from "../../filters/filter.js";
import type { FilterBuilderBase } from "../../filters/filter-builder-base.js";
import { injectFilterScope } from "../../filters/scope-injection.js";
import { applyBucketFilters } from "../../filters/bucket-scope.js";
import { EdgeQuery } from "../../oc/edge-query.js";
import { FaceOps } from "../../oc/face-ops.js";
import { FaceQuery } from "../../oc/face-query.js";
import type { Curve2D, Vec2 } from "../../io/drawing/index.js";
import type { DrawingScene } from "../../rendering/drawing-scene.js";
import { SelectionIndex } from "../../selection/selection-index.js";
import type { BucketDef } from "../../selection/selection-index.js";
import type { PickAttribution } from "../../selection/attribution.js";
import { instantiateEdgeAtoms, instantiateFaceAtoms } from "../../selection/atoms.js";
import type { Atom } from "../../selection/atoms.js";
import { induceFilterCandidates, newBuilder } from "../../selection/filter-search.js";
import type { InducedFilter, InductionContext } from "../../selection/filter-search.js";
import { bodyKindOf, probeEdge, probeFace } from "../../selection/probe.js";
import { DimensionInference } from "../../drafting/dimension-inference.js";
import type { InferenceAnchor, InferredDimension, InferredOrientation, WantedDimension } from "../../drafting/dimension-inference.js";
import { mmTol } from "../../units/tolerance.js";
import { withUnit } from "../../units/registry.js";
import type { LengthUnit } from "../../units/units.js";
import type { Part } from "../part.js";
import { SelectSceneObject } from "../select.js";
import { anchorFromShape } from "../shape-anchor.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import { DanglingReference, ViewReference, ViewReferences } from "./view-reference.js";
import type { ReferenceSnap, ReferenceSource } from "./view-reference.js";
import type { DrawingViewObject, PlacedView } from "./view.js";

/** A sub-shape of a view's model as a curve of the view names it: `DrawingEntity.sources`. */
export type DrawingPickSource = { body: number; sub: { type: 'edge' | 'face'; index: number }; ambiguous?: boolean };

/**
 * One pick in a view: the sources of the curve under the cursor, all of
 * them, as the display list gives them.
 *
 * - `entity`: the curve's place in the view's entity list (`data-entity`).
 *   With it the reference is checked against what was clicked — the same
 *   line, the same circle — and not only against the model.
 * - `snap`: one point of the pick instead of the whole of it. A page sees a
 *   line's two ends and not which the model calls its start, so with
 *   `point` (where it snapped, in the view's coordinates) `'start'` and
 *   `'end'` mean "the end at `point`", and the one written is the one that
 *   lands there.
 */
export type DrawingPick = {
  sources: DrawingPickSource[];
  entity?: number;
  snap?: ReferenceSnap;
  point?: [number, number];
};

/** What the picks are for: a dimension the rule chooses (`'auto'`), one of a stated kind, or another annotation. */
export type DrawingPickPurpose = 'auto' | WantedDimension | 'centerline' | 'center-mark' | 'leader';

/**
 * How durable a written reference is, best first: a feature's bucket alone
 * (`feature('Bore').internalFaces()`), the bucket with a filter, the bucket
 * with an index, a filter over the whole model (`faces(face()…)`).
 */
export type ReferenceTier = 'bucket' | 'bucket-filter' | 'bucket-index' | 'model-filter';

/** The feature a written reference names. */
export type PickedFeature = {
  /** The name written: the feature's `.name()`, else its numbered label (`Extrude 2`). */
  name: string;
  /** Whether the statement has a `.name()` of its own. Without one the numbered label shifts when a feature is added above. */
  named: boolean;
  sourceLocation: SourceLocation | null;
  /** Its part is made by a generated definition: no statement of the user's to write a name on. */
  generated: boolean;
};

/** One pick as a reference to write. */
export type PickedReference = {
  /** What follows the view's variable and its dot: `feature('Bore').internalFaces().center()`. */
  text: string;
  tier: ReferenceTier;
  /** The source of the pick the reference names, or the face standing in for it (a hole's wall for its rim). */
  source: DrawingPickSource;
  snap: ReferenceSnap | null;
  /** The filter makers the text calls: `edge`, `face`. */
  imports: string[];
  /** The feature named; null for a filter over the whole model. */
  feature: PickedFeature | null;
  /** What the reference is in its view, in the view's coordinates and the model's unit. */
  anchor: InferenceAnchor;
};

export type DrawingPicksRequest = {
  /** The view's row id (`DrawingRow.id`). */
  view: string;
  picks: DrawingPick[];
  /** `'auto'` when left out. */
  purpose?: DrawingPickPurpose;
  /** Where the cursor is, in the view's coordinates: chooses between across, up and along for two points. */
  cursor?: [number, number];
  /** A linear dimension's orientation, fixed whatever the cursor says. */
  orientation?: InferredOrientation;
  /** An angle of the sector beside the one that holds both lines: `.supplement()`. */
  supplement?: boolean;
  /**
   * How many references the annotation the picks are for has, when the
   * picks are not all of them: one pick to replace one end of a dimension
   * between two is read as an end, and no dimension is inferred.
   */
  ends?: number;
};

export type DrawingPicksResult =
  | {
    ok: true;
    references: PickedReference[];
    /** The dimension the picks make, for a dimension's purpose; null for a centerline, a center mark or a leader, and for one point alone left to the rule, which waits for a second pick. */
    dimension: Exclude<InferredDimension, { kind: null }> | null;
    /** The unit a length is in: the model's. */
    unit: LengthUnit;
  }
  | { ok: false; reason: string; pick?: number };

/** What a candidate reference has to be in the view to stand for the pick. */
type Reading =
  /** Something round: a circle or an arc seen along its axis (`'circle'`), a cylinder seen from the side (`'silhouettes'`), or either. `center`: its centre, as a point. */
  | { mode: 'round'; accept: 'circle' | 'silhouettes' | 'either'; center: boolean }
  /** A straight line, or a cylinder's outline; `exact`: of the clicked line's own extent. */
  | { mode: 'straight'; exact: boolean; edgesOnly: boolean }
  | { mode: 'point'; snaps: ReferenceSnap[] }
  /** Anything the view shows: what a leader points at. */
  | { mode: 'any' };

/** A shape a reference may be written for, with the source that stands for it in the answer. */
type Candidate = { shape: Face | Edge; source: DrawingPickSource; solid: Shape };

/** One way of writing a shape. */
type Form = { source: ReferenceSource; text: string; tier: ReferenceTier; imports: string[]; feature: PickedFeature | null };

/** A bucket of a feature that holds a shape as it stands in the finished part. */
type BucketHit = { feature: SceneObject; named: PickedFeature; def: BucketDef; standing: (Face | Edge)[] };

/**
 * The stages a shape's forms are tried in: see {@link ReferenceTier}; a
 * filter that bakes a measured number comes after an index. `'bucket-round'`
 * is first and only for something round read as round: the bucket kept to
 * the shape's own class (`internalFaces(face().cylinder())`), because the
 * bucket alone stops naming a through bore's wall the day the bore gets a
 * floor.
 */
const STAGES = ['bucket-round', 'bucket', 'bucket-filter', 'bucket-index', 'bucket-filter-baked', 'model-filter'] as const;
type Stage = typeof STAGES[number];

/** How far a reference may be from what was clicked and still be it; unit: mm. */
const SAME_CURVE_MM = 1e-3;
/** The filters that say what a round shape is and bake no number, in the order they are tried. */
const ROUND_CLASSES: { kind: 'face' | 'edge'; text: string; add: (builder: any) => unknown }[] = [
  { kind: 'face', text: 'face().cylinder()', add: (builder) => builder.cylinder() },
  { kind: 'face', text: 'face().cylinderCurve()', add: (builder) => builder.cylinderCurve() },
  { kind: 'face', text: 'face().cone()', add: (builder) => builder.cone() },
  { kind: 'face', text: 'face().torus()', add: (builder) => builder.torus() },
  { kind: 'face', text: 'face().sphere()', add: (builder) => builder.sphere() },
  { kind: 'edge', text: 'edge().circle()', add: (builder) => builder.circle() },
  { kind: 'edge', text: 'edge().arc()', add: (builder) => builder.arc() },
];
/** How many places of a bucket an index is tried at. */
const MOST_INDICES = 256;

/**
 * Picks in a view as references to write, and the dimension they make.
 *
 * A pick is the sources of a curve of the view. For each, the shapes it may
 * stand for are tried in the order its purpose prefers — a straight edge
 * before a flat face for the end of a length, a hole's wall before its rim
 * for a diameter — and each shape in the forms a reference can take, most
 * durable first ({@link ReferenceTier}). Durability decides: a bucket
 * alone of a less preferred source is written before a filter of the
 * preferred one. One exception: something round read as round is written
 * with its class first (`internalFaces(face().cylinder())`), which outlasts
 * the bucket alone when the feature comes to make other faces.
 *
 * Nothing is written that was not resolved: every form is built as a
 * {@link ViewReference}, resolved the way the annotation's build resolves
 * it (`ViewReferences.resolve` — read-only, nothing joins the scene), kept
 * only when it names exactly the shape, and then read as an anchor of the
 * view (`DimensionAnchors`), which has to be what was clicked.
 */
export class DrawingPicks {
  static resolve(scene: DrawingScene, request: DrawingPicksRequest): DrawingPicksResult {
    const view = scene.getViewObjects().find((candidate) => candidate.id === request.view);
    const placed = view?.getPlaced();
    const part = view?.getRootView().getPart();
    if (!view || !placed || !part) {
      return { ok: false, reason: 'The view did not build: there is nothing in it to pick.' };
    }
    const purpose = request.purpose ?? 'auto';
    const picks = request.picks;
    // A diameter takes two picks too: the two outline lines of one cylinder, which are read as the cylinder.
    const most = purpose === 'radius' || purpose === 'center-mark' || purpose === 'leader' ? 1 : 2;
    const ends = request.ends ?? picks.length;
    if (picks.length === 0 || ends > most || picks.length > ends || (purpose === 'angle' && ends !== 2)) {
      return { ok: false, reason: DrawingPicks.countReason(purpose) };
    }
    return withUnit(part.getTargetUnit(), () => withUnit(placed.drawing.unit, () => {
      const session = new DrawingPicks(scene, view, placed, part);
      try {
        const references: PickedReference[] = [];
        for (let i = 0; i < picks.length; i++) {
          const found = session.reference(picks[i], purpose, ends);
          if (typeof found === 'string') {
            return { ok: false, reason: found, pick: i };
          }
          references.push(found);
        }
        if (purpose === 'centerline' && references.length === 2) {
          // What the statement draws between: two points, or two parallel lines — a distance the rule reads the same way.
          const [first, second] = references.map((reference) => reference.anchor);
          const between = DimensionInference.of([first, second], null, 'linear');
          if ((first.kind === 'point') !== (second.kind === 'point')) {
            return { ok: false, reason: 'A centerline runs through two points, or midway between two parallel lines: take a point of the line, or pick a second line.' };
          }
          if ('reason' in between && first.kind !== 'point') {
            return { ok: false, reason: 'The two lines are not parallel in this view: a centerline runs midway between two parallel lines.' };
          }
        }
        if (references.length === 2 && ends === 2 && (purpose === 'auto' || purpose === 'linear' || purpose === 'diameter')) {
          // The two outline lines of one cylinder — what it shows from the side, what a cut along its axis leaves of it —
          // are the cylinder: one reference, and its diameter. Two references to it would measure from its axis to its axis.
          const cylinder = DimensionInference.outlinePair(references[0].anchor, references[1].anchor);
          if (cylinder) {
            const whole = references.find((reference) => reference.anchor === cylinder)!;
            return { ok: true, references: [whole], dimension: { kind: 'diameter', orientation: null, value: cylinder.diameter }, unit: placed.drawing.unit };
          }
        }
        let dimension: Exclude<InferredDimension, { kind: null }> | null = null;
        if (ends === picks.length && (purpose === 'auto' || purpose === 'linear' || purpose === 'diameter' || purpose === 'radius' || purpose === 'angle')) {
          const cursor = request.cursor ? { x: request.cursor[0], y: request.cursor[1] } : null;
          const inferred = DimensionInference.of(references.map((reference) => reference.anchor), cursor, purpose === 'auto' ? null : purpose, request.orientation ?? null, request.supplement === true);
          // One point left to the rule is the first of two picks: it makes no dimension yet, and is no refusal.
          const waiting = purpose === 'auto' && references.length === 1 && references[0].anchor.kind === 'point';
          if ('reason' in inferred && !waiting) {
            return { ok: false, reason: inferred.reason };
          }
          dimension = 'reason' in inferred ? null : inferred;
        }
        return { ok: true, references, dimension, unit: placed.drawing.unit };
      } finally {
        session.dispose();
      }
    }));
  }

  private static countReason(purpose: DrawingPickPurpose): string {
    switch (purpose) {
      case 'diameter':
        return 'A diameter takes one pick — a circle, an arc or a cylinder — or the two outline lines of one cylinder.';
      case 'radius':
        return 'A radius takes one pick: a circle or an arc.';
      case 'center-mark':
        return 'A center mark takes one pick: a circle or an arc.';
      case 'leader':
        return 'A leader points at one pick.';
      case 'angle':
        return 'An angle takes two picks: two straight lines.';
      default:
        return 'Pick one or two things of a view.';
    }
  }

  /** The part's features as built: hashes shapes for the filter search, and knows which feature made a face or an edge. */
  private readonly index: SelectionIndex;
  private readonly tolerance = mmTol(SAME_CURVE_MM);
  private readonly hits = new Map<Face | Edge, BucketHit[]>();
  private readonly induced = new Map<string, InducedFilter[]>();

  private constructor(
    private readonly scene: DrawingScene,
    private readonly view: DrawingViewObject,
    private readonly placed: PlacedView,
    private readonly part: Part,
  ) {
    const members = ViewReferences.membersOf(part);
    this.index = new SelectionIndex({ getAllSceneObjects: () => members, findEnclosingPart: () => part });
  }

  private dispose(): void {
    this.index.dispose();
  }

  /** The reference `pick` is written as, or the reason there is none. */
  private reference(pick: DrawingPick, purpose: DrawingPickPurpose, count: number): PickedReference | string {
    const candidates = this.candidatesOf(pick);
    if (candidates.length === 0) {
      return 'The pick names nothing in the model the view draws now: the model changed since the view was drawn.';
    }
    const truth = pick.entity !== undefined ? this.placed.drawing.entities[pick.entity]?.curve ?? null : null;
    // A line no edge of the model is behind: where the cut of a section crosses a face.
    const cutMade = this.placed.drawing.regions !== undefined && !candidates.some((candidate) => candidate.shape instanceof Edge);
    let unsuitable: string | null = null;
    for (const reading of this.readingsFor(pick, purpose, count, truth)) {
      const found = this.read(pick, candidates, reading, truth);
      if (found) {
        return found;
      }
      unsuitable ??= DrawingPicks.unsuitable(reading, purpose, cutMade, this.placed.drawing.regions !== undefined);
    }
    if (purpose === 'auto' && !pick.snap) {
      return 'That is neither straight nor a circle in this view: dimension it in a view that sees it square on, or take a point of it.';
    }
    return unsuitable ?? 'No reference names what was picked.';
  }

  private static unsuitable(reading: Reading, purpose: DrawingPickPurpose, cutMade = false, section = false): string {
    if (reading.mode === 'round') {
      if (purpose === 'centerline') {
        return 'A centerline runs along a cylinder seen from the side, or between two picks: pick a cylinder\'s outline, or a second edge or point.';
      }
      return purpose === 'radius' || purpose === 'center-mark'
        ? `A ${purpose === 'radius' ? 'radius' : 'center mark'} takes a circle or an arc the view sees along its axis: pick one.`
        : 'Pick a circle, an arc, or a cylinder seen from the side.';
    }
    if (reading.mode === 'point') {
      return cutMade
        ? 'The cut made that point: no edge of the model ends or has its middle there, so no reference can name it. Pick the line itself, or a point of an edge the model has.'
        : section
          ? 'No edge of the model ends or has its middle at that point — the cut may have made it. Pick the line itself, or a point of an edge the model has.'
          : 'That point is no end or centre of an edge the model has: pick another.';
    }
    return 'Pick a straight edge, or take a point of what was picked.';
  }

  /**
   * The readings a pick is tried as, in order: what it has to be in the
   * view for its purpose. A pick with a snap is a point. Of two picks a
   * circle stands for its centre.
   */
  private readingsFor(pick: DrawingPick, purpose: DrawingPickPurpose, count: number, truth: Curve2D | null): Reading[] {
    if (pick.snap) {
      const other: ReferenceSnap | null = pick.snap === 'start' ? 'end' : pick.snap === 'end' ? 'start' : null;
      return [{ mode: 'point', snaps: other && pick.point ? [pick.snap, other] : [pick.snap] }];
    }
    const round = (accept: 'circle' | 'silhouettes' | 'either', center = false): Reading => ({ mode: 'round', accept, center });
    const centre = round('circle', true);
    const straight: Reading[] = [{ mode: 'straight', exact: false, edgesOnly: false }];
    // One line alone is measured along its length: the reference has to be as long as what was clicked.
    const length: Reading[] = [
      { mode: 'straight', exact: true, edgesOnly: false },
      { mode: 'straight', exact: false, edgesOnly: true },
      { mode: 'straight', exact: false, edgesOnly: false },
    ];
    const curved = truth?.kind === 'circle' || truth?.kind === 'arc';
    const line = truth?.kind === 'line';
    const end = curved ? [centre] : [...straight, ...(line ? [] : [centre])];
    switch (purpose) {
      case 'diameter':
        // Of two picks each is a line of the outline, as the end of a length is read.
        return count === 2 ? end : [round('either')];
      case 'radius':
      case 'center-mark':
        return [round('circle')];
      case 'angle':
        return straight;
      case 'leader':
        return [...(line ? [] : [round('either')]), ...straight, { mode: 'any' }];
      case 'centerline':
        return count === 1 ? [round('silhouettes')] : end;
      case 'linear':
        return count === 1 ? length : end;
      case 'auto':
        if (count === 1) {
          return curved ? [round('either')] : line ? length : [round('either'), ...length];
        }
        return end;
    }
  }

  /** The shapes the pick's sources name in the view's solids, as given: the curve's own layer first. */
  private candidatesOf(pick: DrawingPick): Candidate[] {
    const candidates: Candidate[] = [];
    for (const source of pick.sources ?? []) {
      const solid = this.placed.solids[source?.body];
      const type = source?.sub?.type;
      if (!solid || (type !== 'edge' && type !== 'face')) {
        continue;
      }
      const shape = solid.getIndexedShapes(type)[source.sub.index];
      if (shape instanceof Face || shape instanceof Edge) {
        candidates.push({ shape, source, solid });
      }
    }
    return candidates;
  }

  /**
   * The candidates a reading takes, in groups: every form of a group is
   * tried before any of the next, and within a group the most preferred
   * candidate first. A line of the view is a straight edge or a flat face
   * seen edge-on before it is anything that merely lies on it — a hole's
   * rim seen from the side.
   */
  private ordered(candidates: Candidate[], reading: Reading): Candidate[][] {
    const isLine = (c: Candidate) => c.shape instanceof Edge && EdgeQuery.isLineEdge(c.shape);
    const isCircle = (c: Candidate) => c.shape instanceof Edge && EdgeQuery.getEdgeCurveType(c.shape) === 'circle';
    const isCylinder = (c: Candidate) => c.shape instanceof Face && FaceQuery.cylinderRadiusRaw(c.shape.getShape()) !== null;
    const isPlane = (c: Candidate) => c.shape instanceof Face && FaceOps.tryGetPlane(c.shape) !== null;
    const rest = (taken: Candidate[]) => candidates.filter((c) => !taken.includes(c));
    switch (reading.mode) {
      case 'round': {
        // A hole's wall before its rim: the wall is a bucket of its feature, the rim seldom one alone.
        const walls = [...candidates.filter(isCylinder), ...candidates.filter(isCircle).flatMap((c) => this.wallsOf(c))];
        return [DrawingPicks.distinct([...walls, ...candidates.filter(isCircle)])];
      }
      case 'straight': {
        const edges = candidates.filter((c) => c.shape instanceof Edge);
        const lines = edges.filter(isLine);
        if (reading.edgesOnly) {
          return [lines, rest(lines).filter((c) => c.shape instanceof Edge)];
        }
        const natural = [...lines, ...candidates.filter(isPlane), ...candidates.filter(isCylinder)];
        return [natural, rest(natural)];
      }
      case 'point': {
        if (reading.snaps.includes('center')) {
          const round = [...candidates.filter(isCircle), ...candidates.filter(isCylinder)];
          return [[...round, ...rest(round)]];
        }
        return [[...edgesFirst(candidates.filter((c) => c.shape instanceof Edge), isLine)]];
      }
      case 'any':
        return [candidates];
    }
  }

  /**
   * The edges of the view's solids one of whose `snaps` points is seen at
   * the pick's point — a corner of the model where a line the cut made ends
   * — straight ones first; those of the pick itself left out. Found by
   * where their own ends and middles are, before any reference is tried.
   */
  private edgesAt(pick: DrawingPick, snaps: ReferenceSnap[], taken: Candidate[]): Candidate[] {
    if (!pick.point) {
      return [];
    }
    const at = { x: pick.point[0], y: pick.point[1] };
    const found: Candidate[] = [];
    this.placed.solids.forEach((solid, body) => {
      (solid.getIndexedShapes('edge') as Edge[]).forEach((edge, index) => {
        if (taken.some((candidate) => candidate.shape.isSame(edge))) {
          return;
        }
        const points = snaps.map((snap) => {
          try {
            return anchorFromShape(edge, { kind: snap }).origin;
          } catch {
            return null;
          }
        });
        if (points.some((point) => point !== null && DrawingPicks.apart(DimensionAnchors.seen(this.placed, point), at) <= this.tolerance)) {
          found.push({ shape: edge, source: { body, sub: { type: 'edge', index } }, solid });
        }
      });
    });
    return edgesFirst(found, (candidate) => EdgeQuery.isLineEdge(candidate.shape as Edge));
  }

  /** The cylindrical faces a circular edge is a rim of: same axis, same radius. */
  private wallsOf(rim: Candidate): Candidate[] {
    const circle = EdgeQuery.getCircleDataFromEdge(rim.shape as Edge);
    const faces = rim.solid.getIndexedShapes('face') as Face[];
    const walls: Candidate[] = [];
    faces.forEach((face, index) => {
      const radius = FaceQuery.cylinderRadiusRaw(face.getShape());
      const axis = radius === null ? null : FaceOps.axialSurfaceAxis(face);
      if (radius === null || !axis || Math.abs(radius - circle.radius) > this.tolerance || !face.getEdges().some((edge) => edge.isSame(rim.shape))) {
        return;
      }
      const direction = axis.direction.normalize();
      const off = { x: circle.center.x - axis.origin.x, y: circle.center.y - axis.origin.y, z: circle.center.z - axis.origin.z };
      const along = off.x * direction.x + off.y * direction.y + off.z * direction.z;
      if (Math.hypot(off.x - along * direction.x, off.y - along * direction.y, off.z - along * direction.z) <= this.tolerance) {
        walls.push({ shape: face, source: { body: rim.source.body, sub: { type: 'face', index } }, solid: rim.solid });
      }
    });
    return walls;
  }

  private static distinct(candidates: Candidate[]): Candidate[] {
    return candidates.filter((candidate, index) => candidates.findIndex((other) => other.shape.isSame(candidate.shape)) === index);
  }

  /**
   * The best reference the candidates give under `reading`: group by
   * group, stage by stage, and within a stage candidate by candidate, the
   * first form whose anchor is what the reading asks for.
   */
  private read(pick: DrawingPick, candidates: Candidate[], reading: Reading, truth: Curve2D | null): PickedReference | null {
    const groups = this.ordered(candidates, reading);
    if (reading.mode === 'point') {
      // No edge of the pick has the point — an end of a line the cut made: an edge the model has that ends there stands for it.
      groups.push(this.edgesAt(pick, reading.snaps, candidates));
    }
    for (const group of groups) {
      for (const stage of STAGES) {
        for (const candidate of group) {
          if (stage === 'bucket-round' && !DrawingPicks.readRound(candidate, reading)) {
            continue;
          }
          for (const form of this.forms(candidate, stage)) {
            const found = this.anchored(pick, candidate, form, reading, truth);
            if (found) {
              return found;
            }
          }
        }
      }
    }
    return null;
  }

  /** Whether `reading` takes the candidate for its roundness: a circle, a centre, or a curved face's outline — not a rim seen edge-on as a line. */
  private static readRound(candidate: Candidate, reading: Reading): boolean {
    return reading.mode === 'round'
      || (reading.mode === 'point' && reading.snaps.includes('center'))
      || (reading.mode === 'straight' && candidate.shape instanceof Face);
  }

  /** `form` as the answer, when what it is in the view is what `reading` asks for and what was clicked. */
  private anchored(pick: DrawingPick, candidate: Candidate, form: Form, reading: Reading, truth: Curve2D | null): PickedReference | null {
    const answer = (snap: ReferenceSnap | null, anchor: InferenceAnchor): PickedReference => ({
      text: `${form.text}${snap ? `.${snap}()` : ''}`,
      tier: form.tier,
      source: candidate.source,
      snap,
      imports: form.imports,
      feature: form.feature,
      anchor,
    });
    const reference = (snap: ReferenceSnap | null = null) => new ViewReference(this.view, form.source, snap);
    const tried = <T>(read: () => T): T | null => {
      try {
        return read();
      } catch (error) {
        if (error instanceof DanglingReference) {
          return null;
        }
        throw error;
      }
    };
    switch (reading.mode) {
      case 'round': {
        const round = tried(() => DimensionAnchors.round(this.scene, reference(), this.placed));
        if (!round || (reading.accept !== 'either' && round.kind !== reading.accept) || !this.isClicked(round, truth)) {
          return null;
        }
        if (round.kind === 'silhouettes') {
          return answer(null, round);
        }
        const circle: InferenceAnchor = { kind: 'circle', center: round.center, radius: round.radius, ...(round.arc ? { sweep: round.arc.sweep } : {}) };
        if (!reading.center) {
          return answer(null, circle);
        }
        const centre = tried(() => DimensionAnchors.of(this.scene, reference('center'), this.placed));
        return centre?.kind === 'point' && DrawingPicks.apart(centre.at, round.center) <= this.tolerance ? answer('center', centre) : null;
      }
      case 'straight': {
        const anchor = tried(() => DimensionAnchors.of(this.scene, reference(), this.placed));
        if (!anchor || anchor.kind === 'point' || !this.isClicked(anchor, truth)) {
          return null;
        }
        if (reading.exact && !(anchor.kind === 'line' && truth?.kind === 'line' && this.sameStretch(anchor, truth))) {
          // A cylinder's outline is measured across, not along: its extent does not matter.
          return anchor.kind === 'silhouettes' ? answer(null, anchor) : null;
        }
        return answer(null, anchor);
      }
      case 'point': {
        for (const snap of reading.snaps) {
          const anchor = tried(() => DimensionAnchors.of(this.scene, reference(snap), this.placed));
          if (anchor?.kind === 'point' && (!pick.point || DrawingPicks.apart(anchor.at, { x: pick.point[0], y: pick.point[1] }) <= this.tolerance)) {
            return answer(snap, anchor);
          }
        }
        return null;
      }
      case 'any': {
        const [shape] = tried(() => ViewReferences.resolve(this.scene, reference())) ?? [];
        if (!shape || !DimensionAnchors.isShown(this.placed, shape)) {
          return null;
        }
        const probes = DimensionAnchors.probes(shape).map((point) => DimensionAnchors.seen(this.placed, point));
        const at = probes.reduce((sum, p) => ({ x: sum.x + p.x / probes.length, y: sum.y + p.y / probes.length }), { x: 0, y: 0 });
        return answer(null, { kind: 'point', at });
      }
    }
  }

  private static apart(a: Vec2, b: Vec2): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  /** How far `point` is from the line through `a` and `b`. */
  private static offLine(point: Vec2, a: Vec2, b: Vec2): number {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return length === 0 ? DrawingPicks.apart(point, a) : Math.abs((point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x)) / length;
  }

  /**
   * Whether an anchor is the curve that was clicked: a line on the clicked
   * line, a cylinder one of whose outlines is, a circle of the clicked
   * circle's centre and radius. Anything passes a curve that is neither a
   * line nor a circle, and a pick that did not say which curve it was.
   */
  private isClicked(anchor: InferenceAnchor | { kind: 'circle'; center: Vec2; radius: number }, truth: Curve2D | null): boolean {
    if (!truth) {
      return true;
    }
    const onLine = (a: Vec2, b: Vec2, line: Extract<Curve2D, { kind: 'line' }>) =>
      DrawingPicks.offLine(a, line.a, line.b) <= this.tolerance && DrawingPicks.offLine(b, line.a, line.b) <= this.tolerance;
    if (truth.kind === 'line') {
      if (anchor.kind === 'line') {
        return onLine(anchor.a, anchor.b, truth);
      }
      return anchor.kind === 'silhouettes' && anchor.lines.some(([a, b]) => onLine(a, b, truth));
    }
    if (truth.kind === 'circle' || truth.kind === 'arc') {
      return anchor.kind === 'circle' && DrawingPicks.apart(anchor.center, truth.center) <= this.tolerance && Math.abs(anchor.radius - truth.radius) <= this.tolerance;
    }
    return true;
  }

  /** Whether a line anchor runs from end to end of the clicked line. */
  private sameStretch(anchor: Extract<InferenceAnchor, { kind: 'line' }>, truth: Extract<Curve2D, { kind: 'line' }>): boolean {
    const same = (a: Vec2, b: Vec2) => DrawingPicks.apart(a, b) <= this.tolerance;
    return (same(anchor.a, truth.a) && same(anchor.b, truth.b)) || (same(anchor.a, truth.b) && same(anchor.b, truth.a));
  }

  // ---------------------------------------------------------------------------
  // Forms
  // ---------------------------------------------------------------------------

  /** The forms of one stage that name exactly the candidate's shape, each resolved as the annotation's build resolves it. */
  private forms(candidate: Candidate, stage: Stage): Form[] {
    const { shape } = candidate;
    const kind = shape instanceof Face ? 'face' : 'edge';
    if (stage === 'model-filter') {
      const key = `model\n${this.index.keyOf(shape)}`;
      let induced = this.induced.get(key);
      if (!induced) {
        induced = this.filtersOver(candidate, this.modelContext(candidate));
        this.induced.set(key, induced);
      }
      return induced
        .map((induced): Form => ({
          source: { kind: 'model', type: kind, filters: induced.builders },
          text: `${kind}s(${induced.filterArgs})`,
          tier: 'model-filter',
          imports: DrawingPicks.importsOf(induced.filterArgs),
          feature: null,
        }))
        .filter((form) => this.names(form.source, shape));
    }
    const forms: Form[] = [];
    for (const hit of this.hitsOf(shape)) {
      const form = (args: unknown[], text: string, tier: ReferenceTier): Form => ({
        source: { kind: 'feature', feature: hit.named.name, accessor: hit.def.accessor, args },
        text: `feature(${DrawingPicks.quoted(hit.named.name)}).${hit.def.accessor}(${text})`,
        tier,
        imports: DrawingPicks.importsOf(text),
        feature: hit.named,
      });
      if (stage === 'bucket-round') {
        // The first class the shape is of, and only if the bucket kept to it names the shape alone.
        const round = ROUND_CLASSES.filter((known) => known.kind === kind).find((known) => this.classed(known, shape, hit));
        const filter = round ? this.classed(round, shape, hit) : null;
        const written = round && filter ? form([filter], round.text, 'bucket-filter') : null;
        if (written && this.names(written.source, shape)) {
          forms.push(written);
        }
        continue;
      }
      if (stage === 'bucket') {
        if (hit.standing.length === 1) {
          forms.push(form([], '', 'bucket'));
        }
        continue;
      }
      // A bucket read by fixed arguments is named whole or not at all; one of a single member needs nothing more.
      if (hit.standing.length === 1 || hit.def.args !== undefined) {
        continue;
      }
      if (stage === 'bucket-index') {
        const found = this.indexOf(hit, shape);
        if (found !== null) {
          forms.push(form([found], String(found), 'bucket-index'));
        }
        continue;
      }
      const key = `${hit.feature.id}\n${hit.def.key}\n${this.index.keyOf(shape)}`;
      let induced = this.induced.get(key);
      if (!induced) {
        induced = this.filtersOver(candidate, this.bucketContext(hit));
        this.induced.set(key, induced);
      }
      for (const filter of induced.filter((candidateFilter) => (candidateFilter.bakedConstants > 0) === (stage === 'bucket-filter-baked'))) {
        const written = form(filter.builders, filter.filterArgs, 'bucket-filter');
        if (this.names(written.source, shape)) {
          forms.push(written);
        }
      }
    }
    return forms;
  }

  /** The filter of a round class, or null when `shape` is not of it. */
  private classed(round: typeof ROUND_CLASSES[number], shape: Face | Edge, hit: BucketHit): FilterBuilderBase<Shape> | null {
    const builder = newBuilder(round.kind);
    round.add(builder);
    try {
      return applyBucketFilters<Shape>([shape], [builder], hit.feature).length === 1 ? builder : null;
    } catch {
      return null;
    }
  }

  private static importsOf(text: string): string[] {
    return [...(/\bedge\(/.test(text) ? ['edge'] : []), ...(/\bface\(/.test(text) ? ['face'] : [])];
  }

  private static quoted(text: string): string {
    return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
  }

  /** Whether a reference with `source` resolves, the read-only way, to exactly `shape`. */
  private names(source: ReferenceSource, shape: Face | Edge): boolean {
    try {
      const resolved = ViewReferences.resolve(this.scene, new ViewReference(this.view, source));
      return resolved.length === 1 && resolved[0].isSame(shape);
    } catch {
      return false;
    }
  }

  /**
   * The buckets that hold `shape` as it stands in the finished part, each
   * read whole through the reference path: the feature that made the shape
   * first, then the others from the earliest — the base's underside is the
   * base's, though a boss fused onto it holds the same face — and a
   * feature's buckets in its own order of preference. A feature whose name
   * is not its alone — a copy carries its original's numbered label — is
   * left out: a reference by that name would be refused as ambiguous.
   */
  private hitsOf(shape: Face | Edge): BucketHit[] {
    const known = this.hits.get(shape);
    if (known) {
      return known;
    }
    const kind = shape instanceof Face ? 'face' : 'edge';
    const hits: BucketHit[] = [];
    const generated = Boolean(this.part.generated || this.part.generatedBy || this.part.generatedVariant);
    const creator = this.index.creatorOf(this.index.keyOf(shape));
    const members = ViewReferences.membersOf(this.part);
    for (const feature of [...members.filter((member) => member === creator), ...members.filter((member) => member !== creator)]) {
      const defs = feature.bucketDefs(kind);
      const naming = defs.length > 0 ? ViewReferences.nameOf(this.scene, this.part, feature) : null;
      if (!naming) {
        continue;
      }
      try {
        if (ViewReferences.featureNamed(this.scene, this.part, naming.name) !== feature) {
          continue;
        }
      } catch {
        continue;
      }
      const named: PickedFeature = { ...naming, sourceLocation: feature.getSourceLocation(), generated };
      const seen = new Set<string>();
      for (const def of defs) {
        if (seen.has(def.accessor) || def.args !== undefined) {
          continue;
        }
        seen.add(def.accessor);
        let standing: (Face | Edge)[];
        try {
          standing = ViewReferences.resolve(this.scene, new ViewReference(this.view, { kind: 'feature', feature: naming.name, accessor: def.accessor, args: [] }));
        } catch {
          continue;
        }
        if (standing.some((member) => member.isSame(shape))) {
          hits.push({ feature, named, def, standing });
        }
      }
    }
    this.hits.set(shape, hits);
    return hits;
  }

  /** The index the bucket's accessor names exactly `shape` by, or null: its place among the members as they stand first, then every other. */
  private indexOf(hit: BucketHit, shape: Face | Edge): number | null {
    const place = hit.standing.findIndex((member) => member.isSame(shape));
    const source = (index: number): ReferenceSource => ({ kind: 'feature', feature: hit.named.name, accessor: hit.def.accessor, args: [index] });
    if (place >= 0 && this.names(source(place), shape)) {
      return place;
    }
    const members = (hit.feature.getState(hit.def.key) as unknown[] | undefined)?.length ?? hit.standing.length;
    for (let index = 0; index < Math.min(Math.max(members, hit.standing.length), MOST_INDICES); index++) {
      if (index !== place && this.names(source(index), shape)) {
        return index;
      }
    }
    return null;
  }

  /** The filters the modeling synthesizer's search finds for the candidate's shape in a universe, best first. */
  private filtersOver(candidate: Candidate, context: InductionContext): InducedFilter[] {
    const key = this.index.keyOf(candidate.shape);
    const attribution: PickAttribution = {
      ref: { shapeId: candidate.solid.id, sub: candidate.source.sub },
      picked: candidate.shape,
      pickedKey: key,
      solidOwner: null,
      solidShape: candidate.solid,
      producer: null,
      lineage: null,
      creator: null,
    };
    try {
      // A filter that names a feature's variable cannot be written in a drawing: none is offered, so none is found.
      return induceFilterCandidates(this.index, context, [attribution], new Set([key])).filter((induced) => induced.refs.length === 0);
    } catch {
      return [];
    }
  }

  /** The search's universe over one bucket as it stands: what the bucket's accessor filters. */
  private bucketContext(hit: BucketHit): InductionContext {
    const universe = hit.standing as Shape[];
    const kind = hit.def.kind;
    return {
      universeKeys: universe.map((member) => this.index.keyOf(member)),
      universe,
      kindFn: kind,
      evaluate: (builders, shapes = universe) => applyBucketFilters(shapes, builders, hit.feature),
      instantiate: (attrs) => (kind === 'edge'
        ? instantiateEdgeAtoms(attrs.map((a) => probeEdge(a.picked as Edge, a.solidShape)), universe as Edge[], true)
        : instantiateFaceAtoms(attrs.map((a) => probeFace(a.picked as Face, a.solidShape)), universe as Face[])) as Atom<FilterBuilderBase<Shape>>[],
      orSplit: false,
    };
  }

  /** The search's universe over the whole model of the view: what `view.edges(filter)` and `view.faces(filter)` filter. */
  private modelContext(candidate: Candidate): InductionContext {
    const kind = candidate.shape instanceof Face ? 'face' : 'edge';
    const members = ViewReferences.membersOf(this.part);
    const universe = SelectSceneObject.evaluateFilters([newBuilder(kind)], members);
    const bodies = this.placed.solids as unknown as BodyShape[];
    const bodyKinds = new Set<BodyKind>(bodies.map((body) => bodyKindOf(body)));
    return {
      universeKeys: universe.map((member) => this.index.keyOf(member)),
      universe,
      kindFn: kind,
      evaluate: (builders, shapes) => {
        if (!shapes) {
          return SelectSceneObject.evaluateFilters(builders, members);
        }
        injectFilterScope(builders, () => ({ bodies, extraFaces: [] }));
        return new ShapeFilter(shapes, ...builders).apply();
      },
      instantiate: (attrs) => (kind === 'edge'
        ? instantiateEdgeAtoms(attrs.map((a) => probeEdge(a.picked as Edge, a.solidShape)), universe as Edge[], true, [], [], [], bodyKinds)
        : instantiateFaceAtoms(attrs.map((a) => probeFace(a.picked as Face, a.solidShape)), universe as Face[], [], [], [], bodyKinds)) as Atom<FilterBuilderBase<Shape>>[],
      orSplit: false,
    };
  }
}

/** `candidates` with those `first` takes ahead of the others, each part in its own order. */
function edgesFirst<T>(candidates: T[], first: (candidate: T) => boolean): T[] {
  return [...candidates.filter(first), ...candidates.filter((candidate) => !first(candidate))];
}
