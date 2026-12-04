import type { TopAbs_ShapeEnum, TopoDS_Face } from "ocjs-fluidcad";
import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Shape } from "../common/shape.js";
import { requireShapes } from "../common/operand-check.js";
import { ShapeHistoryTracker, type ShapeHistory } from "../common/shape-history-tracker.js";
import { Plane } from "../math/plane.js";
import { getOC } from "../oc/init.js";
import { Explorer } from "../oc/explorer.js";
import { SplitOps, type SidedFace, type SplitFacesResult, type SplitKeep, type SplitResult, type SplitSide } from "../oc/split-ops.js";
import { ColorTransfer, type CarriedColor } from "../oc/color-transfer.js";
import { heldSolidsOf } from "../helpers/live-solids.js";
import { recordModifierHistory, trackReplaced } from "../helpers/scene-helpers.js";
import { ShapeOps, type CleanShapeLineage } from "../oc/shape-ops.js";
import { ISelection, ISplit } from "../core/interfaces.js";
import { BucketDefs, type BucketDef, type SubShapeKind } from "../common/bucket-defs.js";
import type { BodyShape } from "../common/body-shape.js";
import type { Face } from "../common/face.js";
import { BucketSelection, type FaceBucketArgs } from "./bucket-selection.js";
import { PlaneObjectBase } from "./plane-renderable-base.js";
import { CutterFromSketchEdge } from "./cutter-from-sketch-edge.js";
import { SplitCutSource, type ResolvedCut, type SplitCut, type SplitCutKind } from "./split-cutter.js";
import { SplitStock, type SplitMode, type StockBody } from "./split-stock.js";

export type { SplitCut, SplitCutKind } from "./split-cutter.js";
export type { SplitMode } from "./split-stock.js";
export type { SplitKeep, SplitSide } from "../oc/split-ops.js";

/**
 * The options object of a `split()` statement — deprecated: `.keep()` is the
 * written form. It still builds, for the files that use it.
 */
export type SplitOptions = {
  /**
   * The pieces to keep: `'both'` (the default), `'front'` or `'back'`.
   * @deprecated Chain `.keep()`: `split(cut, ...targets).keep('front')`.
   */
  keep?: SplitKeep;
};

export const SPLIT_KEEP_VALUES: readonly SplitKeep[] = ['both', 'front', 'back'];

/**
 * Splits solids, or divides faces. The targets decide which
 * (`SplitStock`):
 *
 * - **Solid mode** — solid targets, or none (every solid in scope): each
 *   solid the cut divides is replaced by the pieces either side, each a
 *   solid of its own, capped where the cut went. The cut is a plane or a
 *   sketched edge's sheet (a surface or a curve parts no solid).
 * - **Face mode** — face targets: a face selection (faces of solids or of
 *   surfaces), a surface (every face of it). The cut divides those faces
 *   alone: a solid stays one solid, its faces divided in place; a surface
 *   falls apart into the surfaces either side where the cut parts it, and
 *   stays one surface, its faces divided, where it does not. The cut may
 *   also be a surface, or a curve lying on the faces.
 *
 * Solids with faces in one split are refused. The targets are read wherever
 * the features since left their bodies. A body the cut does not divide — a
 * solid it misses or only grazes, faces it misses or stops short in — is
 * left exactly as it is, with its holder: of solids alone that is an error
 * naming what the cut missed, in face mode a warning ({@link NOT_DIVIDED}).
 *
 * A plane is consumed for display only, like a mirror's: its quad leaves
 * the screen from here on, and a later feature may take the plane again. A
 * seed edge's sketch is consumed for display the same way, and so is a
 * curve; a cutting surface stays, as the body it is. A face selection
 * named as a target loses its highlight, its faces still readable.
 *
 * `.keep()` drops one side: in solid mode the pieces on it, in face mode
 * the pieces of a surface's target faces on it, the rest regrouping (a
 * trim). A solid's faces keep both sides — removing faces would open the
 * solid. A dropped piece is never added, so the removal record of the
 * source body lists only what was kept as successors, and a reference to
 * the source follows that alone. The `{ keep }` options object still builds
 * (deprecated); naming two different sides through both is refused.
 *
 * What the split made is named through it: `front()` and `back()` read the
 * faces on each side, `faces()` all of them — every face of each piece in
 * solid mode, the pieces of the target faces in face mode (for a surface
 * split whole, every face of each piece). The selection synthesis names a
 * picked piece of a surface by these buckets.
 */
export class Split extends SceneObject implements ISplit {
  /** What a split reports when, dividing faces, its cut divides none of them. */
  static readonly NOT_DIVIDED = "split: the cut does not divide any of the targets.";

  /** State key of the faces on the front side, the bucket `front()` reads. */
  static readonly FRONT_KEY = 'front-faces';

  /** State key of the faces on the back side, the bucket `back()` reads. */
  static readonly BACK_KEY = 'back-faces';

  /** State key of every face the split names, the bucket `faces()` reads. */
  static readonly FACES_KEY = 'faces';

  /**
   * The split's face buckets, in the editor's preference order: a side
   * before every piece. Whether each lists whole bodies (`BucketDef.bodies`)
   * is the build's to say ({@link bucketDefs}).
   */
  private static readonly FACE_BUCKETS: readonly BucketDef[] = [
    { key: Split.FRONT_KEY, accessor: 'front', kind: 'face', label: 'Front', deriveFromFaceKey: null },
    { key: Split.BACK_KEY, accessor: 'back', kind: 'face', label: 'Back', deriveFromFaceKey: null },
    { key: Split.FACES_KEY, accessor: 'faces', kind: 'face', label: 'Faces', deriveFromFaceKey: null },
  ];

  /** State key of whether the bucket at `key` lists whole bodies, as the build found it. */
  private static wholeKey(key: string): string {
    return `${key}-whole`;
  }

  /** The side `.keep()` named; null when it was not chained. */
  private chainedKeep: SplitKeep | null = null;

  /**
   * @param options - The deprecated `{ keep }` object, as written.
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

  /**
   * Which side stays: `'both'` (the default), `'front'` or `'back'`. A
   * value outside the set, or a side other than the one the `{ keep }`
   * object names, is refused where the statement is written.
   */
  keep(value: SplitKeep): this {
    if (!SPLIT_KEEP_VALUES.includes(value)) {
      throw new Error(`split: .keep() takes 'both', 'front' or 'back' (got ${JSON.stringify(value)}).`);
    }
    const written = this.options.keep;
    if (written !== undefined && written !== value) {
      throw new Error(
        `split: keep is given twice, { keep: '${written}' } and .keep('${value}') — give it once, as .keep('${value}').`,
      );
    }
    this.chainedKeep = value;
    return this;
  }

  /** The side the statement keeps, from `.keep()` or the `{ keep }` object; `'both'` when neither names one. */
  getKeep(): SplitKeep {
    return this.chainedKeep ?? this.options.keep ?? 'both';
  }

  /** What the split divides — solids or faces — as its targets decided when it built; `'solid'` before. */
  getMode(): SplitMode {
    return (this.getState('mode') as SplitMode | undefined) ?? 'solid';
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
      const { mode, bodies } = this.resolveStock(context);
      this.setState('mode', mode);
      const cut = this.resolveCut(context, scratch);
      SplitCutSource.refuse(cut, { mode, bodies, named: this.hasTargets(), keep: this.getKeep() });
      if (bodies.length === 0) {
        throw new BuildError(
          "split has nothing to split — no solid is in scope.",
          "Add material first (e.g. extrude a profile), or move this feature into the part() that owns the solid it should split.",
        );
      }
      this.consumeCut(cut.kind);
      this.consumeTargets();

      const named = mode === 'solid' ? this.splitSolids(bodies, cut) : this.splitFaces(bodies, cut);
      this.recordPieces(mode, named ?? []);
      if (!named) {
        this.reportUndivided(mode, cut.kind);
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
   * A face selection named as a target is claimed, never consumed, as a
   * colour claims one: its highlight leaves the display from here on, while
   * a later reader still gets its faces.
   */
  private consumeTargets(): void {
    for (const target of this.targetObjects ?? []) {
      if (target.isSelection() || target.isLazy()) {
        target.removeShapesFromDisplay(this);
      }
    }
  }

  /**
   * The mode and the bodies this split works on (`SplitStock`): the named
   * targets' solids, or the bodies owning the faces they name, read
   * wherever the features since left them; without targets every live
   * solid the scope's objects hold before this statement. The scope is the
   * context's (the enclosing part's members, or the scene, up to here): a
   * repeated split sits under its repeat container, whose earlier children
   * are the instance's other clones, not the bodies to cut.
   */
  private resolveStock(context: BuildSceneObjectContext): { mode: SplitMode; bodies: StockBody[] } {
    if (this.hasTargets()) {
      return SplitStock.read(this.targetObjects!, context.getSceneObjects());
    }
    return { mode: 'solid', bodies: SplitStock.inScope(heldSolidsOf(context.getSceneObjects())) };
  }

  private hasTargets(): boolean {
    return !!this.targetObjects && this.targetObjects.length > 0;
  }

  /**
   * Cuts each solid and, where the cut divides it, replaces it in its
   * holder with the pieces kept: every face of each, with its piece's
   * side, in the order the split made them. Null when the cut divides none.
   */
  private splitSolids(bodies: readonly StockBody[], cut: ResolvedCut): SidedFace[] | null {
    let divided = false;
    const named: SidedFace[] = [];
    for (const { holder, shape } of bodies) {
      const colors = holder.getFaceColors(shape);
      let result: SplitResult;
      try {
        result = SplitOps.splitSolid({ shape, colors }, cut);
      } finally {
        colors.delete();
      }
      if (result.pieces.length > 0) {
        divided = true;
        named.push(...this.replacePieces(holder, shape, result));
      }
    }
    return divided ? named : null;
  }

  /**
   * Divides each body's named faces and, where the cut divides one, puts
   * what the body became in its place: the solid with its faces divided, or
   * the surfaces a surface fell into, less the faces a dropped side took.
   * The pieces of the target faces, each with its side: the front's, then
   * the back's, then those the cut never reached. Null when the cut divides
   * none.
   */
  private splitFaces(bodies: readonly StockBody[], cut: ResolvedCut): SidedFace[] | null {
    let divided = false;
    const named: SidedFace[] = [];
    const keep = this.getKeep();
    for (const { holder, shape, faces, whole, name } of bodies) {
      const colors = holder.getFaceColors(shape);
      let result: SplitFacesResult;
      try {
        const targets = shape.isSheet() && whole ? null : faces!.map(face => face.getShape() as TopoDS_Face);
        result = SplitOps.splitFaces({ shape, colors }, targets, cut, { keep, name });
      } finally {
        colors.delete();
      }
      result.dropped.forEach(sheet => sheet.dispose());
      if (!result.history) {
        continue;
      }
      divided = true;
      named.push(...this.adoptDivided(holder, shape, result, keep));
    }
    const rank = { front: 0, back: 1, none: 2 };
    return divided ? named.sort((a, b) => rank[a.side] - rank[b.side]) : null;
  }

  /**
   * Puts what a face split made of `shape` in its place, each body merged
   * back where the splitter left a periodic target face in fragments
   * ({@link SplitOps.mergeFragments}); the history and the colours are
   * carried on through that cleanup. The pieces of the target faces, with
   * their sides, on the bodies the scene holds.
   */
  private adoptDivided(holder: SceneObject, shape: Shape, result: SplitFacesResult, keep: SplitKeep): SidedFace[] {
    const made = result.bodies.map(({ body }) => body);
    const merges = result.bodies.map(divided => SplitOps.mergeFragments(divided));
    const final = result.bodies.map((divided, i) => merges[i]?.divided ?? divided);
    const cleanups = merges.flatMap(merge => (merge ? [merge.cleanup] : []));
    const merged = new Set<Shape>(made.filter((_, i) => merges[i]));
    const colors: CarriedColor[] = result.colors.filter(record => !merged.has(record.shape));
    merges.forEach((merge, i) => {
      if (!merge) {
        return;
      }
      const view = ColorTransfer.viewOf(result.colors, made[i]);
      try {
        colors.push(...ColorTransfer.applyThroughCleanup({ shape: made[i], colors: view }, merge.cleanup));
      } finally {
        view.delete();
      }
    });

    this.adopt(holder, shape, final.map(({ body }) => body), result.history, keep === 'both' ? null : made, cleanups);
    this.recordCarriedColors(colors);
    for (const cleanup of cleanups) {
      cleanup.dispose();
    }
    // A merged body's pre-clean pass and its colours were read through and are done with.
    ColorTransfer.disposeCarried(result.colors.filter(record => merged.has(record.shape)));
    merged.forEach(body => body.dispose());
    return final.flatMap(({ pieces }) => pieces);
  }

  /**
   * Replaces a solid with the pieces `keep` keeps, merged back where the
   * splitter left a periodic face in fragments; the colours the splitter
   * carried are carried on through that cleanup. Every face of each piece
   * kept, with its side.
   */
  private replacePieces(holder: SceneObject, shape: Shape, { pieces, history, colors: carried }: SplitResult): SidedFace[] {
    const keep = this.getKeep();
    const keeps = pieces.filter(piece => keep === 'both' || piece.side === keep);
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

    this.adopt(holder, shape, cleaned, history, keep === 'both' ? null : kept, cleanups);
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
    return cleaned.flatMap((body, i) => (body as BodyShape).getFaces().map(face => ({ face, side: keeps[i].side })));
  }

  /**
   * Puts `added` in place of `shape`: the holder's removal record names
   * them, the split holds them, and the maker's history is recorded through
   * `cleanups`. When a side was dropped, only the part of the history
   * landing in `within` — the kept bodies as the maker made them — is.
   */
  private adopt(
    holder: SceneObject,
    shape: Shape,
    added: Shape[],
    history: ShapeHistory | null,
    within: Shape[] | null,
    cleanups: CleanShapeLineage[] = [],
  ): void {
    holder.removeShape(shape, this, added);
    if (history) {
      const recorded = within ? historyWithin(history, within) : history;
      // The records keep the post-clean images; the pre-clean wrappers the
      // cleanups replaced are nobody's afterwards and are freed here.
      const replaced = new Set<Shape>();
      recordModifierHistory(recorded, holder, this, cleanups.map(cleanup => trackReplaced(cleanup, replaced)));
      for (const wrapper of replaced) {
        wrapper.dispose();
      }
      // The result wrappers on a thrown-away piece were recorded nowhere.
      if (recorded !== history) {
        const kept = new Set(ShapeHistoryTracker.shapesOf(recorded));
        for (const wrapper of ShapeHistoryTracker.shapesOf(history)) {
          if (!kept.has(wrapper) && !replaced.has(wrapper)) wrapper.dispose();
        }
      }
    }
    this.addShapes(added);
  }

  /**
   * Writes the buckets the accessors read — the faces on each side, and
   * every face named, in the order given — and whether each lists whole
   * bodies: always when cutting solids (every face of each piece); when
   * dividing faces, only when its faces are every face of each surface they
   * lie on (a surface split whole), never faces of a solid.
   */
  private recordPieces(mode: SplitMode, named: readonly SidedFace[]): void {
    const on = (side: SplitSide) => named.filter(piece => piece.side === side).map(piece => piece.face);
    const buckets: [string, Face[]][] = [
      [Split.FRONT_KEY, on('front')],
      [Split.BACK_KEY, on('back')],
      [Split.FACES_KEY, named.map(piece => piece.face)],
    ];
    for (const [key, faces] of buckets) {
      this.setState(key, faces);
      this.setState(Split.wholeKey(key), mode === 'solid' || this.listsWholeSurfaces(faces));
    }
  }

  /** Whether `faces` are every face of each body of the split's they lie on, every such body a surface; false for none. */
  private listsWholeSurfaces(faces: readonly Face[]): boolean {
    const listed = (face: Face) => faces.some(named => named.getShape().IsSame(face.getShape()));
    let touched = 0;
    for (const body of this.getShapes()) {
      if (!body.isBody()) {
        continue;
      }
      const own = (body as BodyShape).getFaces();
      const count = own.filter(listed).length;
      if (count === 0) {
        continue;
      }
      if (!body.isSheet() || count !== own.length) {
        return false;
      }
      touched += count;
    }
    return touched > 0 && touched === faces.length;
  }

  /**
   * The faces on the front side of the cut, as the split made them: in
   * solid mode every face of each piece on the front; in face mode the
   * pieces of the target faces on the front. With no argument, all of them.
   */
  front(...args: FaceBucketArgs): ISelection {
    return this.pieceSelection(Split.FRONT_KEY, args);
  }

  /** The faces on the back side of the cut, as {@link front} reads the front. */
  back(...args: FaceBucketArgs): ISelection {
    return this.pieceSelection(Split.BACK_KEY, args);
  }

  /** Every face the split names, front side first: every face of every piece, or every piece of the target faces. */
  faces(...args: FaceBucketArgs): ISelection {
    return this.pieceSelection(Split.FACES_KEY, args);
  }

  private pieceSelection(key: string, args: FaceBucketArgs): ISelection {
    return BucketSelection.faces(this, this.generateUniqueName(BucketSelection.suffix(key, args)), key, args);
  }

  /**
   * Its pieces through `front()`, `back()` and `faces()`; no edge buckets.
   * A bucket lists whole bodies (`BucketDef.bodies`) as its build found —
   * a solid's pieces, the surfaces a surface split whole fell into — and
   * none before it builds.
   */
  override bucketDefs(kind: SubShapeKind): BucketDef[] {
    if (kind !== 'face') {
      return super.bucketDefs(kind);
    }
    const defs = Split.FACE_BUCKETS.map(def => ({ ...def, bodies: this.getState(Split.wholeKey(def.key)) === true }));
    return BucketDefs.answeredBy(this, defs);
  }

  /**
   * A split that divided nothing: of solids, an error naming what the cut
   * missed, as it always was; of faces, a warning ({@link NOT_DIVIDED}) —
   * the statement stands, the bodies as they were.
   */
  private reportUndivided(mode: SplitMode, kind: SplitCutKind): void {
    if (mode === 'face') {
      this.setWarnings([Split.NOT_DIVIDED]);
      return;
    }
    this.setError(
      kind === 'plane'
        ? "split: the plane crosses none of the solids — nothing was split.\n" +
          "Hint: move the plane (plane(base, offset), another face) so it passes through the body, " +
          "or pick the solid it should cut as a target."
        : "split: the sketched curve passes through none of the solids — nothing was split.\n" +
          "Hint: draw the curve all the way across the body (the surface it sweeps only cuts where the curve runs), " +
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
    // The root original's cut, moved by the copy's whole transform (a
    // repeat of a repeat composes it) — never a clone's moved again.
    const copy = cloned || !SplitCutSource.isHeld(this.cut)
      ? new Split(cloned ?? this.cut, targets, { ...this.options })
      : new Split(this.cut.getCloneSource() ?? this.cut, targets, { ...this.options }, true);
    copy.chainedKeep = this.chainedKeep;
    return copy;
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
    return this.getKeep() === other.getKeep();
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
      keep: this.getKeep(),
      mode: this.getMode(),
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
