import type { TopAbs_ShapeEnum } from "ocjs-fluidcad";
import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Shape } from "../common/shape.js";
import { requireShapes } from "../common/operand-check.js";
import { ShapeHistoryTracker, type ShapeHistory } from "../common/shape-history-tracker.js";
import { Plane } from "../math/plane.js";
import { getOC } from "../oc/init.js";
import { Explorer } from "../oc/explorer.js";
import { SplitOps, type SplitResult } from "../oc/split-ops.js";
import { ColorTransfer, type CarriedColor } from "../oc/color-transfer.js";
import { heldSolidsOf, liveOperandShapes, type HeldShape } from "../helpers/live-solids.js";
import { recordModifierHistory, trackReplaced } from "../helpers/scene-helpers.js";
import { ShapeOps, type CleanShapeLineage } from "../oc/shape-ops.js";
import { ISelection, ISplit } from "../core/interfaces.js";
import { BucketDefs, type BucketDef, type SubShapeKind } from "../common/bucket-defs.js";
import type { BodyShape } from "../common/body-shape.js";
import { BucketSelection, type FaceBucketArgs } from "./bucket-selection.js";
import { PlaneObjectBase } from "./plane-renderable-base.js";
import { CutterFromSketchEdge } from "./cutter-from-sketch-edge.js";
import { SplitCutSource, type ResolvedCut, type SplitCut, type SplitCutKind } from "./split-cutter.js";

export type { SplitCut, SplitCutKind } from "./split-cutter.js";

/** A side of the cut: `front` is where the cutter's front points (see `SplitCutter`). */
export type SplitSide = 'front' | 'back';

/** Which pieces a split keeps — both sides, or one of them. */
export type SplitKeep = 'both' | SplitSide;

/** The dialog-editable options of a `split()` statement. */
export type SplitOptions = {
  /** The pieces to keep: `'both'` (the default) leaves every piece in the scene; `'front'` / `'back'` keep one side only. */
  keep?: SplitKeep;
};

export const SPLIT_KEEP_VALUES: readonly SplitKeep[] = ['both', 'front', 'back'];

/** A body the split may cut, with its holder and the name its refusals give it. */
type StockBody = HeldShape & { name: string };

/** A piece the split kept, as it holds it, with the side of the cut it lies on. */
type KeptPiece = { body: Shape; side: SplitSide };

/**
 * Splits solids and surfaces. A plane or a sketched curve's sheet cuts
 * both; a surface, or a curve lying on the surface it cuts, cuts surfaces
 * only (see `SplitCutSource` for how the cut argument is read). Each body
 * the cut divides is replaced by the pieces on either side, every piece a
 * body of its own — a solid's capped where the cut went. Explicit targets
 * name the bodies to cut, read wherever the features since left them;
 * without targets every solid in scope is a candidate (a surface is cut
 * only when named). A body the cut does not divide — a solid it misses or
 * only grazes along a face or an edge, a body a curve enters without coming
 * out, a surface a cut stops short in — is left exactly as it is, with its
 * holder.
 *
 * A plane is consumed for display only, like a mirror's: its quad leaves
 * the screen from here on, and a later feature may take the plane again. A
 * seed edge's sketch is consumed for display the same way, and so is a
 * curve; a cutting surface stays, as the body it is.
 *
 * `keep` drops the pieces on one side. A dropped piece is never added, so
 * the split's removal record for the source body lists only the kept
 * pieces as successors and a reference to the source follows them alone.
 *
 * The kept pieces are named through the split: `front()` and `back()` read
 * every face of the pieces on each side, `faces()` those of every piece —
 * buckets of whole bodies, as the split made them, which the selection
 * synthesis names a picked piece by.
 */
export class Split extends SceneObject implements ISplit {
  /** What a split reports when the targets hold a surface and its cut divides none of them. */
  static readonly NOT_DIVIDED = "split: the cut does not divide any of the targets.";

  /** State key of the faces of the pieces kept on the front side, the bucket `front()` reads. */
  static readonly FRONT_KEY = 'front-faces';

  /** State key of the faces of the pieces kept on the back side, the bucket `back()` reads. */
  static readonly BACK_KEY = 'back-faces';

  /** State key of the faces of every kept piece, the bucket `faces()` reads. */
  static readonly FACES_KEY = 'faces';

  /**
   * The split's face buckets, in the editor's preference order: a side
   * before every piece. Each lists whole pieces, so a pick of every face of
   * one piece is named through the split (`BucketDef.bodies`).
   */
  private static readonly FACE_BUCKETS: readonly BucketDef[] = [
    { key: Split.FRONT_KEY, accessor: 'front', kind: 'face', label: 'Front', deriveFromFaceKey: null, bodies: true },
    { key: Split.BACK_KEY, accessor: 'back', kind: 'face', label: 'Back', deriveFromFaceKey: null, bodies: true },
    { key: Split.FACES_KEY, accessor: 'faces', kind: 'face', label: 'Faces', deriveFromFaceKey: null, bodies: true },
  ];

  /**
   * @param movesCut - Whether the split is a repeat's copy that reads its
   *   cut where it stands (a surface, a curve, a selection: no plane datum
   *   or seed edge it could clone) and moves what that cut stands for by its
   *   own clone transform (see {@link createCopy}).
   */
  constructor(
    public readonly cut: SplitCut,
    public readonly targetObjects: SceneObject[] | null = null,
    public readonly options: SplitOptions = {},
    private readonly movesCut = false,
  ) {
    super();
  }

  get keep(): SplitKeep {
    return this.options.keep ?? 'both';
  }

  override validate() {
    if (SplitCutSource.isHeld(this.cut)) {
      requireShapes(this.cut, "the cut", "split", { filter: { excludeGuide: false } });
    }
    if (!this.targetObjects) {
      return;
    }
    for (let i = 0; i < this.targetObjects.length; i++) {
      requireShapes(this.targetObjects[i], `target ${i + 1}`, "split");
    }
  }

  build(context: BuildSceneObjectContext) {
    // The cut a repeat's copy moved is its own, freed once the bodies are cut.
    const scratch: Shape[] = [];
    try {
      const cut = this.resolveCut(context, scratch);
      const stock = this.resolveStock(context);
      SplitCutSource.refuse(cut, stock, this.hasTargets());
      if (stock.length === 0) {
        throw new BuildError(
          "split has nothing to split — no solid is in scope.",
          "Add material first (e.g. extrude a profile), or move this feature into the part() that owns the solid it should split.",
        );
      }
      this.consumeCut(cut.kind);

      let divided = 0;
      const kept: KeptPiece[] = [];
      for (const body of stock) {
        const pieces = this.splitBody(body, cut);
        if (pieces) {
          divided++;
          kept.push(...pieces);
        }
      }
      this.recordPieces(kept);
      if (divided === 0) {
        this.reportUndivided(cut.kind, stock);
      }
    } finally {
      scratch.forEach(shape => shape.dispose());
    }
  }

  /**
   * What the statement's cut argument stands for (`SplitCutSource`), moved
   * by the clone transform when this is a repeat's copy reading the cut
   * where it stands. An inline datum (a picked face, a seed edge) has no row
   * of its own: its failure is reported here, on the statement that named
   * it.
   */
  private resolveCut(context: BuildSceneObjectContext, scratch: Shape[]): ResolvedCut {
    const cut = SplitCutSource.resolve(this.cut, context);
    const matrix = this.movesCut ? this.getTransform() : null;
    const resolved = matrix && cut.kind !== 'sheet' ? SplitCutSource.move(cut, matrix, scratch) : cut;
    this.setState('cut-kind', resolved.kind);
    this.setState('plane', resolved.kind === 'plane' ? resolved.plane : null);
    return resolved;
  }

  /**
   * Takes the cut for display, as each kind of cut is taken. A seed edge's
   * sketch is consumed for display, the way an extrude consumes its
   * profile: its wires leave the screen from the split on (the timeline eye
   * brings them back), while every later feature may still read the edge.
   * A plane datum leaves the screen the same way; a face selection read as
   * its plane is consumed, as the plane built from it always took it. A
   * curve — a curve object, a sketch, an edge selection — leaves the screen
   * and stays readable; a face selection a surface cut is read from loses
   * its highlight, its faces still readable; a surface stays. A repeat's
   * copy that reads the cut where it stands leaves it as the original split
   * left it.
   */
  private consumeCut(kind: SplitCutKind): void {
    if (this.cut instanceof CutterFromSketchEdge) {
      this.cut.geometry.sketch?.removeShapes(this);
      return;
    }
    if (this.movesCut) {
      return;
    }
    if (this.cut instanceof PlaneObjectBase || kind === 'plane') {
      this.cut.removeShapes(this);
    } else if (kind === 'curve' || this.cut.isSelection() || this.cut.isLazy()) {
      this.cut.removeShapesFromDisplay(this);
    }
  }

  /**
   * The bodies this split may cut, each with its holder: the named
   * targets' live solids and surfaces (each listed once), or — without
   * targets — every live solid the scope's objects hold before this
   * statement. The scope is the context's (the enclosing part's members, or
   * the scene, up to here): a repeated split sits under its repeat
   * container, whose earlier children are the instance's other clones, not
   * the bodies to cut.
   */
  private resolveStock(context: BuildSceneObjectContext): StockBody[] {
    if (this.hasTargets()) {
      const out: StockBody[] = [];
      const seen = new Set<Shape>();
      this.targetObjects!.forEach((obj, i) => {
        for (const entry of liveOperandShapes(obj, { excludeMeta: false })) {
          if (entry.shape.isBody() && !seen.has(entry.shape)) {
            seen.add(entry.shape);
            out.push({ ...entry, name: SplitCutSource.nameOf(i) });
          }
        }
      });
      return out;
    }

    return heldSolidsOf(context.getSceneObjects()).map(({ holder, solid }) => ({ holder, shape: solid, name: SplitCutSource.nameOf(null) }));
  }

  private hasTargets(): boolean {
    return !!this.targetObjects && this.targetObjects.length > 0;
  }

  /**
   * Cuts one body — the body's kind alone picks the kernel call — and, when
   * the cut divides it, replaces it in its holder with the kept pieces:
   * those pieces, each with its side; null when the cut does not divide it.
   */
  private splitBody({ holder, shape, name }: StockBody, cut: ResolvedCut): KeptPiece[] | null {
    const colors = holder.getFaceColors(shape);
    let result: SplitResult;
    try {
      result = shape.isSolid()
        ? SplitOps.splitSolid({ shape, colors }, cut)
        : SplitOps.splitSheet({ shape, colors }, cut, name);
    } finally {
      colors.delete();
    }
    if (result.pieces.length === 0) {
      return null;
    }
    return this.replace(holder, shape, result);
  }

  /**
   * Replaces `shape` in its holder with the pieces `keep` keeps: the
   * holder's removal record names them, the split holds them, and the
   * colours and the history the splitter carried are recorded on them.
   * The kept pieces as the split holds them, each with its side.
   */
  private replace(holder: SceneObject, shape: Shape, { pieces, history, colors: carried }: SplitResult): KeptPiece[] {
    const keeps = pieces.filter(piece => this.keep === 'both' || piece.side === this.keep);
    const kept = keeps.map(piece => piece.body);

    // A periodic face the cut crosses at its own seam comes out of the
    // splitter in two pieces (a revolved sphere's band and caps, cut at
    // the sketch plane). Merge them back, as the feature booleans
    // simplify their results: a fillet or chamfer on a later fuse of the
    // pieces fails on the seams such fragments leave. Colours and the
    // history are chained through each cleanup, as the chamfer does.
    const cleanups: CleanShapeLineage[] = [];
    const cleaned: Shape[] = [];
    const onCleaned: CarriedColor[] = [];
    for (const piece of kept) {
      const cleanup = ShapeOps.cleanShapeWithLineage(piece);
      cleanups.push(cleanup);
      const view = ColorTransfer.viewOf(carried, piece);
      try {
        onCleaned.push(...ColorTransfer.applyThroughCleanup({ shape: piece, colors: view }, cleanup));
      } finally {
        view.delete();
      }
      cleaned.push(cleanup.shape);
    }

    holder.removeShape(shape, this, cleaned);
    if (history) {
      const within = this.keep === 'both' ? history : historyWithin(history, kept);
      // The records keep the post-clean images; the pre-clean wrappers the
      // cleanups replaced are nobody's afterwards and are freed here.
      const replaced = new Set<Shape>();
      recordModifierHistory(within, holder, this, cleanups.map(cleanup => trackReplaced(cleanup, replaced)));
      for (const wrapper of replaced) {
        wrapper.dispose();
      }
      // The result wrappers on a thrown-away piece were recorded nowhere.
      if (within !== history) {
        const recorded = new Set(ShapeHistoryTracker.shapesOf(within));
        for (const wrapper of ShapeHistoryTracker.shapesOf(history)) {
          if (!recorded.has(wrapper) && !replaced.has(wrapper)) wrapper.dispose();
        }
      }
    }
    this.addShapes(cleaned);
    this.recordCarriedColors(onCleaned);
    for (const cleanup of cleanups) {
      cleanup.dispose();
    }
    // The scene holds the cleaned pieces only: the splitter's pieces and
    // the colours carried onto them were read through and are done with,
    // and a thrown-away piece goes with its colours.
    ColorTransfer.disposeCarried(carried);
    for (const piece of pieces) {
      piece.body.dispose();
    }
    return cleaned.map((body, i) => ({ body, side: keeps[i].side }));
  }

  /**
   * Writes the buckets the piece accessors read: the faces of the kept
   * pieces on each side, and of every kept piece, piece after piece in the
   * order the split made them.
   */
  private recordPieces(kept: readonly KeptPiece[]): void {
    const facesOf = (pieces: readonly KeptPiece[]) => pieces.flatMap(piece => (piece.body as BodyShape).getFaces());
    this.setState(Split.FRONT_KEY, facesOf(kept.filter(piece => piece.side === 'front')));
    this.setState(Split.BACK_KEY, facesOf(kept.filter(piece => piece.side === 'back')));
    this.setState(Split.FACES_KEY, facesOf(kept));
  }

  /**
   * The faces of the pieces kept on the front side of the cut — every face
   * of each — as the split made them. With no argument, all of them.
   */
  front(...args: FaceBucketArgs): ISelection {
    return this.pieceSelection(Split.FRONT_KEY, args);
  }

  /** The faces of the pieces kept on the back side of the cut, as {@link front} reads the front. */
  back(...args: FaceBucketArgs): ISelection {
    return this.pieceSelection(Split.BACK_KEY, args);
  }

  /** The faces of every piece the split kept, front side first. */
  faces(...args: FaceBucketArgs): ISelection {
    return this.pieceSelection(Split.FACES_KEY, args);
  }

  private pieceSelection(key: string, args: FaceBucketArgs): ISelection {
    return BucketSelection.faces(this, this.generateUniqueName(BucketSelection.suffix(key, args)), key, args);
  }

  /** Its pieces through `front()`, `back()` and `faces()`; no edge buckets. */
  override bucketDefs(kind: SubShapeKind): BucketDef[] {
    return kind === 'face' ? BucketDefs.answeredBy(this, Split.FACE_BUCKETS) : super.bucketDefs(kind);
  }

  /**
   * A split that divided nothing: of solids alone, an error naming what
   * the cut missed, as it always was; with a surface among the targets, a
   * warning ({@link NOT_DIVIDED}) — the statement stands, the bodies as
   * they were.
   */
  private reportUndivided(kind: SplitCutKind, stock: readonly StockBody[]): void {
    if (stock.some(({ shape }) => !shape.isSolid())) {
      this.setWarnings([Split.NOT_DIVIDED]);
      return;
    }
    this.setError(
      kind === 'plane'
        ? "split: the plane crosses none of the solids — nothing was split.\n" +
          "Hint: move the plane (plane(base, offset), another face) so it passes through the body, " +
          "or pick the solid it should cut as a target."
        : "split: the sketched curve passes through none of the solids — nothing was split.\n" +
          "Hint: draw the curve all the way across the body (its sheet only cuts where the curve runs), " +
          "or pick the solid it should cut as a target.",
    );
  }

  /** The cut plane as built; null when the cut is no plane (a sketched curve's sheet, a surface, a curve). */
  getPlane(): Plane | null {
    return (this.getState('plane') as Plane | null | undefined) ?? null;
  }

  /** What the split cut with: a plane, a sketched curve's sheet, a surface, or a curve. */
  getCutKind(): SplitCutKind {
    return (this.getState('cut-kind') as SplitCutKind | undefined) ?? 'plane';
  }

  /**
   * The cut alone. The targets name bodies the split reads wherever the
   * features since left them (`liveOperandShapes`), the way `mirror(p, f)`
   * and `fuse(a, b)` read theirs — never features to rebuild. Listing them
   * would make a repeat of the split clone each target's whole producer
   * chain into every instance (a mirrored copy of the body, then the fillet
   * and the split failing on it) instead of re-applying the cut to the
   * pieces the original split left.
   */
  override getDependencies(): SceneObject[] {
    return [this.cut];
  }

  /**
   * A plane datum or a seed edge is copied with the split, to cut where the
   * copy lands; a cut read where it stands (a surface, a curve, a
   * selection) is not: its producer chain would come along, a copy of the
   * cutting surface into every instance. The copy moves what it stands for
   * instead (see {@link createCopy}).
   */
  override getCloneDependencies(): SceneObject[] {
    return SplitCutSource.isHeld(this.cut) ? [] : [this.cut];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    // A target repeated alongside the split is its clone; any other stays
    // the original, read live — after the original split, its pieces.
    const targets = this.targetObjects
      ? this.targetObjects.map(obj => remap.get(obj) || obj)
      : null;
    const cloned = remap.get(this.cut) as SplitCut | undefined;
    if (cloned || !SplitCutSource.isHeld(this.cut)) {
      return new Split(cloned ?? this.cut, targets, { ...this.options });
    }
    // The root original's cut, moved by the copy's whole transform (a
    // repeat of a repeat composes it) — never a clone's moved again.
    return new Split(this.cut.getCloneSource() ?? this.cut, targets, { ...this.options }, true);
  }

  compareTo(other: Split): boolean {
    if (!(other instanceof Split)) {
      return false;
    }
    if (!super.compareTo(other)) {
      return false;
    }
    if (this.movesCut !== other.movesCut || !(this.cut as SceneObject).compareTo(other.cut)) {
      return false;
    }
    const thisTargets = this.targetObjects || [];
    const otherTargets = other.targetObjects || [];
    if (thisTargets.length !== otherTargets.length) {
      return false;
    }
    for (let i = 0; i < thisTargets.length; i++) {
      if (!thisTargets[i].compareTo(otherTargets[i])) {
        return false;
      }
    }
    return this.keep === other.keep;
  }

  getType(): string {
    return "split";
  }

  getUniqueType(): string {
    return 'split-solid';
  }

  serialize() {
    const plane = this.getPlane();
    return {
      keep: this.keep,
      cut: this.getCutKind(),
      origin: plane ? [plane.origin.x, plane.origin.y, plane.origin.z] : [0, 0, 0],
      normal: plane ? [plane.normal.x, plane.normal.y, plane.normal.z] : [0, 0, 1],
    };
  }
}

/**
 * The part of a maker history that lands in `bodies`: a dropped piece's
 * faces and edges are no scene geometry, so they are neither additions nor
 * the images of a stock face — a stock face whose every image was dropped
 * reads as removed.
 */
function historyWithin(history: ShapeHistory, bodies: Shape[]): ShapeHistory {
  const oc = getOC();
  const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
  const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
  const faces = new oc.TopTools_MapOfShape();
  const edges = new oc.TopTools_MapOfShape();
  try {
    for (const body of bodies) {
      // The maps keep their own references; the explorer copies go.
      Explorer.withShapes(body.getShape(), FACE, raws => {
        for (const raw of raws) faces.Add(raw);
      });
      Explorer.withShapes(body.getShape(), EDGE, raws => {
        for (const raw of raws) edges.Add(raw);
      });
    }
    const inFaces = (shape: Shape) => faces.Contains(shape.getShape());
    const inEdges = (shape: Shape) => edges.Contains(shape.getShape());
    return {
      addedFaces: history.addedFaces.filter(inFaces),
      modifiedFaces: history.modifiedFaces.map(r => ({ sources: r.sources, results: r.results.filter(inFaces) })),
      generatedFaces: history.generatedFaces.map(r => ({ sources: r.sources, results: r.results.filter(inFaces) })),
      removedFaces: history.removedFaces,
      addedEdges: history.addedEdges.filter(inEdges),
      modifiedEdges: history.modifiedEdges.map(r => ({ sources: r.sources, results: r.results.filter(inEdges) })),
      generatedEdges: history.generatedEdges.map(r => ({ sources: r.sources, results: r.results.filter(inEdges) })),
      removedEdges: history.removedEdges,
    };
  } finally {
    faces.delete();
    edges.delete();
  }
}
