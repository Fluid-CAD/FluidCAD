import type { BRepTools_History, TopoDS_Face, TopoDS_Shape } from "ocjs-fluidcad";
import { BuildError } from "../../common/build-error.js";
import { BucketDefs, type BucketDef, type SubShapeKind } from "../../common/bucket-defs.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import { ShapeHistoryTracker } from "../../common/shape-history-tracker.js";
import type { Solid } from "../../common/solid.js";
import type { IBend } from "../../core/interfaces.js";
import { heldBodiesOf } from "../../helpers/live-solids.js";
import { recordModifierHistory } from "../../helpers/scene-helpers.js";
import type { Matrix4 } from "../../math/matrix4.js";
import type { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { ColorTransfer } from "../../oc/color-transfer.js";
import { EdgeQuery } from "../../oc/edge-query.js";
import { FaceOps } from "../../oc/face-ops.js";
import { getOC } from "../../oc/init.js";
import { FoldOps, type FoldAlign, type FoldFaceKind, type FoldKeep, type FoldPlacement, type FoldResult } from "../../oc/sheet-metal/fold-ops.js";
import { RecordedMaker } from "../../oc/traced-sewing.js";
import { mmTol } from "../../units/tolerance.js";
import { BucketSelection, type FaceBucketArgs } from "../bucket-selection.js";
import type { LazySelectionSceneObject } from "../lazy-scene-object.js";
import { PlaneFromObject } from "../plane-from-object.js";
import { Flange } from "./flange.js";
import { FoldWalls, type FoldWallName, type FoldWallRecord } from "./fold-walls.js";
import type { RulesLookup } from "./rules-lookup.js";
import type { ResolvedRules, SheetMetalRules } from "./rules.js";
import { SheetModel } from "./sheet-model.js";
import { SheetRecords, type KeptSheetRecord, type SheetSide } from "./sheet-record.js";
import { Tab } from "./tab.js";

/** A bend line as the fold reads it: two points on the face of a wall, and that face, a face of the solid. */
export type BendLineRead = { from: Point; to: Point; face: Face };

/** A bend line as a statement keeps it for its copies: where it lay and which way the face it lay on looked. */
export type StoredLine = { from: Point; to: Point; middle: Point; normal: Vector3d };

/** How the refusals of a tool that folds along a drawn line name it and its line: `bend` and "bend line", `jog` and "jog line". */
export type LineWords = { tool: string; line: string };

/** The numbers every fold of one statement shares. */
export type BendOptions = {
  angle: number;
  flip: boolean;
  keep: FoldKeep;
  align: FoldAlign;
  radius: number;
  kFactor: number;
  thickness: number;
  unit: string;
};

/** What a face of the solid is while a statement folds it: a face of a wall (by a key) on one side, a bend, or a narrow face. */
export type FaceRole = { kind: 'wall'; key: string; side: SheetSide } | { kind: 'bend' } | { kind: 'rim' };

/** A statement's folds, done one after the other on the solid. The caller disposes `dispose`. */
export type BendRun = {
  solid: Solid;
  /** From the input solid to `solid`, every fold in turn. */
  history: BRepTools_History;
  /** Per line, where its fold went. */
  placements: FoldPlacement[];
  /** What the statement records: the walls it moved, its bends, their narrow faces. */
  record: Omit<KeptSheetRecord, 'rules'>;
  /** Per line, the two walls its wall became, each by skin: what `fixedWall()` and `farWall()` name. */
  walls: FoldWallRecord[];
  /** The faces of the sheet's two sides that moved. */
  moved: Face[];
  /** Every face the statement made or moved: what a preview shows. */
  changed: Face[];
  dispose(): void;
};

/**
 * `bend(line)`: folds a flat wall of a sheet metal part along a straight
 * line drawn on it. Material is folded, not added: the flat pattern of the
 * part is the same before and after.
 *
 * The wall is the one the line's sketch was drawn on (the face its plane
 * names), or the one a picked edge lies on; its faces, the narrow faces
 * round them and the bends beside it are the sheet model's answer. Each
 * line is one fold ({@link FoldOps}): the side of the line that stays is
 * the larger one unless `.keep("other")`, and the bend's strip is placed
 * on the line as `.align()` says.
 *
 * The statement records what it reshaped (step 03, "later records win"):
 * the part of the wall that moved, as a wall of its own, and each bend.
 * The part that stayed keeps the record of the tool that built the wall —
 * the part's first wall stays the first, so the flat pattern's fixed face
 * does not jump. Walls and bends beyond the moved side keep their own
 * records; their faces follow the move through the lineage.
 */
export class Bend extends SceneObject implements IBend {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'bend';

  /** State key of the faces of the sheet's sides that moved: `movedFaces()`. */
  static readonly MOVED_KEY = 'moved-faces';

  /** State key of the lines as the statement read them, for the copies a repeat makes of it. */
  private static readonly LINES_KEY = 'bend-lines';

  /** State key of where each fold went, for the dialog. */
  private static readonly PLACEMENTS_KEY = 'bend-placements';

  /** The bend's words in the refusals of locating its lines. */
  static readonly WORDS: LineWords = { tool: 'bend', line: 'bend line' };

  static readonly KEEPS: readonly FoldKeep[] = ['larger', 'other'];
  static readonly ALIGNS: readonly FoldAlign[] = ['center', 'start', 'end'];

  private _angle = 90;
  private _flip = false;
  private _keep: FoldKeep = 'larger';
  private _align: FoldAlign = 'center';
  private _radius?: number;
  private _kFactor?: number;

  constructor(private readonly lookup: RulesLookup, private readonly _lines: SceneObject[]) {
    super();
  }

  /** The line operands, as written. */
  get lineOperands(): readonly SceneObject[] {
    return this._lines;
  }

  angle(degrees: number): this {
    this._angle = degrees;
    return this;
  }

  flip(): this {
    this._flip = true;
    return this;
  }

  keep(side: FoldKeep): this {
    this._keep = side;
    return this;
  }

  align(alignment: FoldAlign): this {
    this._align = alignment;
    return this;
  }

  radius(radius: number): this {
    this._radius = radius;
    return this;
  }

  kFactor(kFactor: number): this {
    this._kFactor = kFactor;
    return this;
  }

  /** Follow `rules` in place of the nearest `sheetMetal()` before the statement. */
  rules(rules: SheetMetalRules): this {
    this.lookup.use(rules);
    return this;
  }

  /** The faces of the bends the statement made, both sides of the sheet. */
  bendFaces(...args: FaceBucketArgs): LazySelectionSceneObject {
    const name = this.generateUniqueName(BucketSelection.suffix(BucketDefs.SHEET.bends, args));
    return BucketSelection.faces(this, name, BucketDefs.SHEET.bends, args);
  }

  /** The faces of the sheet's two sides that moved: the walls and bends beyond each line. */
  movedFaces(...args: FaceBucketArgs): LazySelectionSceneObject {
    const name = this.generateUniqueName(BucketSelection.suffix(Bend.MOVED_KEY, args));
    return BucketSelection.faces(this, name, Bend.MOVED_KEY, args);
  }

  /**
   * The wall on the side of the line that stayed: its skin on the side the
   * line was drawn on, or with `"back"` the other. A bend of several lines
   * takes the line first, counted from 0: `fixedWall(1)`, `fixedWall(1, "back")`.
   */
  fixedWall(...args: unknown[]): LazySelectionSceneObject {
    return this.wall('fixed', args);
  }

  /**
   * The wall beyond the line, in its folded place: its skin on the side the
   * line was drawn on, or with `"back"` the other. A bend of several lines
   * takes the line first, counted from 0: `farWall(1)`, `farWall(1, "back")`.
   */
  farWall(...args: unknown[]): LazySelectionSceneObject {
    return this.wall('far', args);
  }

  private wall(wall: FoldWallName, args: unknown[]): LazySelectionSceneObject {
    return FoldWalls.selection(this, Bend.TOOL, wall, args, suffix => this.generateUniqueName(suffix), true);
  }

  /** The bends, then each line's two walls by skin. */
  override bucketDefs(kind: SubShapeKind): BucketDef[] {
    const defs = super.bucketDefs(kind);
    return kind === 'face' ? [...defs, ...FoldWalls.defs(this, true, ['fixed', 'far'])] : defs;
  }

  /** Where each fold went when the statement last built; empty before. */
  builtPlacements(): FoldPlacement[] {
    return this.getState(Bend.PLACEMENTS_KEY) ?? [];
  }

  override validate(): void {
    if (!Bend.KEEPS.includes(this._keep)) {
      throw new BuildError(`bend: "${this._keep}" is not a side to keep.`, `Use "larger" or "other": .keep("other").`);
    }
    if (!Bend.ALIGNS.includes(this._align)) {
      throw new BuildError(`bend: "${this._align}" is not an alignment.`, `Use one of "center", "start", "end": .align("start").`);
    }
    Bend.checkNumbers(this._angle, this._radius, this._kFactor);
  }

  /** The angle, radius and K-factor a bend accepts; refused in the statement's words. */
  static checkNumbers(angle: number, radius: number | undefined, kFactor: number | undefined): void {
    if (!(typeof angle === 'number' && angle > 0 && angle < 180)) {
      throw new BuildError(
        `bend: the angle must be more than 0° and less than 180°; got ${angle}.`,
        "90 folds the side square to the wall.",
      );
    }
    if (radius !== undefined && !(typeof radius === 'number' && radius > 0)) {
      throw new BuildError(`bend: the bend radius must be greater than 0; got ${radius}.`, "Give the inside radius, e.g. `.radius(1)`.");
    }
    if (kFactor !== undefined && !(typeof kFactor === 'number' && kFactor >= 0 && kFactor <= 1)) {
      throw new BuildError(
        `bend: the K-factor must be between 0 and 1; got ${kFactor}.`,
        "0 puts the layer that keeps its length on the inside face of the bend, 1 on the outside face.",
      );
    }
  }

  /** The options of the statement, with the rules' radius and K-factor where it states none. */
  options(rules: ResolvedRules, unit: string): BendOptions {
    return {
      angle: this._angle,
      flip: this._flip,
      keep: this._keep,
      align: this._align,
      radius: this._radius ?? rules.radius,
      kFactor: this._kFactor ?? rules.kFactor,
      thickness: rules.thickness,
      unit,
    };
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const rules = this.lookup.require(Bend.TOOL);
    const unit = this.getAuthoredUnit();
    const sceneObjects = context.getSceneObjects();
    const located = p.record('Read the bend lines', () => this.locate(context));
    const { holder, solid } = located;
    const model = Flange.requireModel(solid, rules, sceneObjects, unit);
    const options = this.options(rules, unit);
    this.setState(Bend.LINES_KEY, located.lines.map((line, at): StoredLine => ({
      from: line.from,
      to: line.to,
      middle: located.middles[at],
      normal: line.face.calculateNormal(),
    })));

    const run = p.record('Fold the wall', () => Bend.run(solid, model, located.lines, options));
    let kept = false;
    const colors = holder.getFaceColors(solid);
    try {
      const maker = new RecordedMaker(run.solid.getShape(), run.history);
      const history = ShapeHistoryTracker.collect(maker, [solid]);
      const carried = ColorTransfer.applyThroughMaker([{ shape: solid, colors }], [run.solid], maker);
      recordModifierHistory(history, holder, this);
      this.recordCarriedColors(carried);
      holder.removeShape(solid, this, [run.solid]);
      SheetRecords.keep(this, { rules, ...run.record });
      FoldWalls.write(this, run.walls);
      this.setState(Bend.MOVED_KEY, run.moved);
      this.setState(Bend.PLACEMENTS_KEY, run.placements);
      this.addShape(run.solid);
      kept = true;
    } finally {
      colors.delete();
      run.dispose();
      if (!kept) {
        run.solid.dispose();
      }
    }
    // The lines are spent: a sketch line folded along is no longer drawn.
    for (const operand of this._lines) {
      for (const shape of operand.getShapes()) {
        operand.removeShape(shape, this);
      }
    }
  }

  /**
   * The lines and the body they are on, with the object holding it. A copy
   * made by a repeat reads its original's lines, moved by the copy's
   * transform, and finds the wall face each now lies on.
   */
  private locate(context: BuildSceneObjectContext): { holder: SceneObject; solid: Solid; lines: BendLineRead[]; middles: Point[] } {
    const sceneObjects = context.getSceneObjects();
    const bodies = heldBodiesOf(sceneObjects).filter(({ body }) => body.isSolid());
    const original = this.getCloneSource();
    const found: { holder: SceneObject; solid: Solid; line: BendLineRead }[] = [];
    if (original) {
      const stored = original.getState(Bend.LINES_KEY) as StoredLine[] | undefined;
      const transform = context.getTransform();
      if (!stored || !transform) {
        throw new BuildError("bend: the original of this copy did not build.", "Fix the error on the bend that was repeated.");
      }
      for (const line of stored) {
        found.push(Bend.locateMoved(line, transform, bodies, sceneObjects));
      }
    } else {
      if (this._lines.length === 0) {
        throw new BuildError("bend() needs a line.", "Draw a line across a wall in a sketch on its face, then pass it: bend(l).");
      }
      for (const operand of this._lines) {
        const shapes = operand.getShapes();
        if (shapes.length === 0) {
          throw new BuildError("bend: the line is no longer in the part.", "Pick the line again: a feature before the bend changed it.");
        }
        for (const shape of Bend.edgesOf(shapes)) {
          found.push(Bend.locateDrawn(operand, shape, bodies));
        }
      }
    }
    const first = found[0];
    if (found.some(entry => entry.solid !== first.solid)) {
      throw new BuildError("All lines of one bend must be on the same part.", "Give the lines of each part a bend statement of their own.");
    }
    const lines = found.map(entry => entry.line);
    const middles = lines.map(line => FoldOps.middleOf(line.face, line.from, line.to));
    return { holder: first.holder, solid: first.solid, lines, middles };
  }

  /** The shapes of a line operand as lines: a wire (a curve's) stands for its edges. */
  static edgesOf(shapes: Shape[]): Shape[] {
    return shapes.flatMap(shape => shape.isWire() ? shape.getSubShapes('edge') : [shape]);
  }

  /**
   * A line as drawn: a straight sketch line on a sketch drawn on a wall's
   * face; a straight edge of the part (on its face's outline, so refused
   * as not crossing the wall); or a straight edge of a curve lying on a
   * wall's face — the cut of a plane through it, say.
   */
  static locateDrawn(
    operand: SceneObject,
    shape: Shape,
    bodies: { holder: SceneObject; body: Shape }[],
    words: LineWords = Bend.WORDS,
  ): { holder: SceneObject; solid: Solid; line: BendLineRead } {
    if (!shape.isEdge() || !EdgeQuery.isLineEdge(shape)) {
      throw new BuildError(`${words.tool}() takes straight lines.`, `Draw the ${words.line} with line() in a sketch on the wall's face, or pick a straight edge.`);
    }
    const edge = shape as Edge;
    const from = edge.getFirstPoint();
    const to = edge.getLastPoint();
    const sketch = Tab.sketchOf(operand);
    const offWall = () => new BuildError(`Draw the ${words.line} on a flat wall.`, "Sketch the line on the face of a wall of the part and pick it.");
    if (sketch) {
      const face = sketch.planeObj instanceof PlaneFromObject ? sketch.planeObj.getFaceUnder() : null;
      if (!face) {
        throw offWall();
      }
      const held = bodies.find(({ body }) => body.getSubShapes('face').some(own => own.isSame(face)));
      if (held) {
        const solid = held.body as Solid;
        return { holder: held.holder, solid, line: { from, to, face: solid.getFace(face.getShape() as TopoDS_Face)! } };
      }
      // A feature since the sketch reshaped its face — an earlier bend: the face the line still lies on, looking the same way.
      const lying = Bend.faceUnder(from, to, bodies, face.calculateNormal());
      if (!lying) {
        throw new BuildError(
          `${words.tool}: the face its line was drawn on is no longer in the part.`,
          "Draw the sketch after the features that change that face.",
        );
      }
      return lying;
    }
    const held = bodies.find(({ body }) => body.getSubShapes('edge').some(own => own.isSame(edge)));
    if (!held) {
      // An edge of something else — a curve — lying on a wall.
      const lying = Bend.faceUnder(from, to, bodies);
      if (!lying) {
        throw offWall();
      }
      return lying;
    }
    const solid = held.body as Solid;
    const own = solid.getEdges().find(candidate => candidate.isSame(edge)) ?? edge;
    const faces = solid.getFacesOfEdge(own);
    const face = faces.find(candidate => FaceOps.tryGetPlane(candidate) !== null);
    if (!face) {
      throw offWall();
    }
    return { holder: held.holder, solid, line: { from, to, face } };
  }

  /**
   * The flat face of a held solid a line lies on: its plane holds both
   * ends and the face holds the line's middle; facing `normal` when given.
   */
  private static faceUnder(
    from: Point,
    to: Point,
    bodies: { holder: SceneObject; body: Shape }[],
    normal?: Vector3d,
  ): { holder: SceneObject; solid: Solid; line: BendLineRead } | null {
    const middle = from.lerp(to, 0.5);
    for (const { holder, body } of bodies) {
      if (!body.isSolid()) {
        continue;
      }
      const solid = body as Solid;
      const face = solid.getFaces().find(candidate => {
        const plane = FaceOps.tryGetPlane(candidate);
        return plane !== null
          && (!normal || candidate.calculateNormal().dot(normal) > 1 - 1e-6)
          && [from, to].every(point => Math.abs(plane.signedDistanceToPoint(point)) <= mmTol(1e-5))
          && FaceOps.isPointInsideFace(middle, candidate);
      });
      if (face) {
        return { holder, solid, line: { from, to, face } };
      }
    }
    return null;
  }

  /**
   * A copy's line: the original's moved by `transform`, on the face of a
   * wall it now lies on — a face of a sheet metal part looking the way the
   * moved face looked, on whose plane the moved line lies and which holds
   * the moved middle of the line.
   */
  static locateMoved(
    line: StoredLine,
    transform: Matrix4,
    bodies: { holder: SceneObject; body: Shape }[],
    sceneObjects: SceneObject[],
    words: LineWords = Bend.WORDS,
  ): { holder: SceneObject; solid: Solid; line: BendLineRead } {
    const from = line.from.transform(transform);
    const to = line.to.transform(transform);
    const middle = line.middle.transform(transform);
    const normal = transform.transformDirection(line.normal).normalize();
    for (const { holder, body } of bodies) {
      const model = SheetModel.of(body as Solid, sceneObjects);
      if (SheetModel.isFailure(model)) {
        continue;
      }
      for (const wall of model.walls) {
        for (const face of [...wall.facesA, ...wall.facesB]) {
          const plane = FaceOps.tryGetPlane(face);
          if (!plane || face.calculateNormal().dot(normal) < 1 - 1e-6) {
            continue;
          }
          if (Math.abs(plane.signedDistanceToPoint(middle)) > mmTol(1e-5) || !FaceOps.isPointInsideFace(middle, face)) {
            continue;
          }
          return { holder, solid: body as Solid, line: { from, to, face } };
        }
      }
    }
    throw new BuildError(
      `${words.tool}: the line of this copy is not on a wall of the part.`,
      `Repeat the ${words.tool} where its line lands on a flat wall, or repeat it together with the wall it is on.`,
    );
  }

  /**
   * The statement's folds on `solid`, one line after another. Each line
   * after the first is followed through the folds before it: moved with
   * the side it was on, onto the face its own face became there. What each
   * face is — a face of which wall, on which side; a bend; a narrow face —
   * starts as the sheet model's answer and is carried through each fold.
   */
  static run(solid: Solid, model: SheetModel, lines: BendLineRead[], options: BendOptions): BendRun {
    const oc = getOC();
    const total = new oc.BRepTools_History();
    const made: Solid[] = [];
    let current = solid;
    let roles = Bend.rolesOf(model);
    // Per line: the face it lies on and the faces its face became; where it lies now.
    const pending = lines.map(line => ({
      from: line.from,
      to: line.to,
      middle: FoldOps.middleOf(line.face, line.from, line.to),
      faces: [line.face] as Face[],
    }));
    const bends: { side: SheetSide; onLine: Face[]; onOther: Face[] }[] = [];
    const placements: FoldPlacement[] = [];
    let rim: Face[] = [];
    let moved: Face[] = [];
    let changed: Face[] = [];
    const newKeys: string[] = [];
    // Per line: the wall it was on (the side that stayed keeps that key) and the side of the sheet it was drawn on.
    const lineWalls: { key: string; side: SheetSide }[] = [];
    let done = false;
    try {
      for (let at = 0; at < pending.length; at++) {
        const line = pending[at];
        const face = line.faces.find(candidate => FaceOps.isPointInsideFace(line.middle, candidate));
        const role = face ? roles.get(face) : undefined;
        if (!face || !role || role.kind !== 'wall') {
          throw at === 0
            ? new BuildError("Draw the bend line on a flat wall.", "Sketch the line on the face of a wall of the part and pick it.")
            : Bend.tooClose(options);
        }
        const key = role.key;
        const side = role.side;
        lineWalls.push({ key, side });
        const kindOf = (raw: TopoDS_Face): FoldFaceKind => {
          const own = current.getFace(raw);
          const found = own ? roles.get(own) : undefined;
          if (!found) {
            return 'other-wall';
          }
          if (found.kind === 'wall') {
            return found.key !== key ? 'other-wall' : found.side === side ? 'line-side' : 'other-side';
          }
          return found.kind;
        };
        const later = pending.slice(at + 1);
        const result: FoldResult = FoldOps.fold(current, {
          face,
          from: line.from,
          to: line.to,
          thickness: options.thickness,
          radius: options.radius,
          kFactor: options.kFactor,
          angle: options.angle,
          flip: options.flip,
          keep: options.keep,
          align: options.align,
          kindOf,
          probes: later.map(next => next.middle),
          unit: options.unit,
        });
        made.push(result.solid);
        total.Merge(result.history);
        placements.push({
          frame: result.frame, move: result.move, middle: result.middle, along: result.along,
          towardsMoving: result.towardsMoving, normal: result.normal, length: result.length, strip: result.strip,
        });

        // What each face became.
        const follow = (faces: Face[]): Face[] => Bend.follow(faces, result.history, result.solid);
        const movedNow = new Set(result.moved);
        const nextKey = `moved-${at}`;
        newKeys.push(nextKey);
        const nextRoles = new Map<Face, FaceRole>();
        for (const [own, ownRole] of roles) {
          for (const image of follow([own])) {
            if (nextRoles.has(image)) {
              continue;
            }
            const movedWall = ownRole.kind === 'wall' && ownRole.key === key && movedNow.has(image);
            nextRoles.set(image, movedWall ? { kind: 'wall', key: nextKey, side: ownRole.side } : ownRole);
          }
        }
        result.bendOnLineSide.forEach(own => nextRoles.set(own, { kind: 'bend' }));
        result.bendOnOtherSide.forEach(own => nextRoles.set(own, { kind: 'bend' }));
        result.bendRim.forEach(own => { if (!nextRoles.has(own)) nextRoles.set(own, { kind: 'rim' }); });
        for (const own of result.solid.getFaces()) {
          if (!nextRoles.has(own)) {
            nextRoles.set(own, { kind: 'rim' });
          }
        }
        for (const bend of bends) {
          bend.onLine = follow(bend.onLine);
          bend.onOther = follow(bend.onOther);
        }
        bends.push({ side, onLine: [...result.bendOnLineSide], onOther: [...result.bendOnOtherSide] });
        rim = [...follow(rim), ...result.bendRim];
        moved = [...follow(moved), ...result.moved];
        // This fold's own faces, less a face of the side that stayed the join merged across the bend;
        // an earlier fold's faces are followed even onto the side that stayed now.
        const stayed = new Set(result.stayed);
        const ownFaces = [...result.moved, ...result.bendOnLineSide, ...result.bendOnOtherSide, ...result.bendRim]
          .filter(own => !stayed.has(own));
        changed = [...follow(changed), ...ownFaces];

        // The lines still to fold: moved with their side, onto what their face became.
        later.forEach((next, offset) => {
          const where = result.probeSides[offset];
          if (where === 'strip') {
            throw Bend.tooClose(options);
          }
          if (where === 'moving') {
            next.from = next.from.transform(result.move);
            next.to = next.to.transform(result.move);
            next.middle = next.middle.transform(result.move);
          }
          next.faces = follow(next.faces);
        });
        result.history.delete();
        roles = nextRoles;
        current = result.solid;
      }

      const unique = (faces: Face[]) => faces.filter((face, at) => faces.indexOf(face) === at);
      const sideFaces = (key: string, side: SheetSide) =>
        current.getFaces().filter(face => { const role = roles.get(face); return role?.kind === 'wall' && role.key === key && role.side === side; });
      const record: Omit<KeptSheetRecord, 'rules'> = {
        walls: newKeys.map(key => ({ a: sideFaces(key, 'a'), b: sideFaces(key, 'b') })),
        bends: bends.map(bend => {
          const other: SheetSide = bend.side === 'a' ? 'b' : 'a';
          const onSide = (which: SheetSide) => unique(which === bend.side ? bend.onLine : bend.onOther);
          return {
            a: onSide('a'),
            b: onSide('b'),
            radius: options.radius,
            angle: options.angle,
            kFactor: options.kFactor,
            insideOn: options.flip ? other : bend.side,
          };
        }),
        rim: unique(rim),
      };
      // Each line's walls as the statement leaves them: a line after it on one of them has taken its part of that wall.
      const skins = (key: string, side: SheetSide) =>
        ({ onLine: sideFaces(key, side), onOther: sideFaces(key, side === 'a' ? 'b' : 'a') });
      const walls: FoldWallRecord[] = lineWalls.flatMap(({ key, side }, at): FoldWallRecord[] => [
        { wall: 'fixed', line: at, skins: skins(key, side) },
        { wall: 'far', line: at, skins: skins(newKeys[at], side) },
      ]);
      const skin = (face: Face) => { const role = roles.get(face); return role?.kind === 'wall' || role?.kind === 'bend'; };
      const finalSolid = current;
      const out: BendRun = {
        solid: finalSolid,
        history: total,
        placements,
        record,
        walls,
        moved: unique(moved).filter(skin),
        changed: unique(changed),
        dispose: () => {
          total.delete();
          made.filter(shape => shape !== finalSolid).forEach(shape => shape.dispose());
        },
      };
      done = true;
      return out;
    } finally {
      if (!done) {
        total.delete();
        made.forEach(shape => shape.dispose());
      }
    }
  }

  /** The faces of the sheet model's solid with what each is. */
  static rolesOf(model: SheetModel): Map<Face, FaceRole> {
    const roles = new Map<Face, FaceRole>();
    for (const wall of model.walls) {
      wall.facesA.forEach(face => roles.set(face, { kind: 'wall', key: `wall-${wall.id}`, side: 'a' }));
      wall.facesB.forEach(face => roles.set(face, { kind: 'wall', key: `wall-${wall.id}`, side: 'b' }));
    }
    for (const bend of model.bends) {
      [...bend.facesA, ...bend.facesB].forEach(face => roles.set(face, { kind: 'bend' }));
    }
    model.rim.forEach(face => roles.set(face, { kind: 'rim' }));
    return roles;
  }

  /** What `history` made of `faces`, as faces of `solid`. */
  static follow(faces: Face[], history: BRepTools_History, solid: Solid): Face[] {
    const out: Face[] = [];
    for (const face of faces) {
      const images: TopoDS_Shape[] = FoldOps.imagesThrough(history, face.getShape());
      for (const image of images) {
        const own = solid.getFace(image as TopoDS_Face);
        if (own && !out.includes(own)) {
          out.push(own);
        }
        image.delete();
      }
    }
    return out;
  }

  private static tooClose(options: BendOptions): BuildError {
    return new BuildError(
      "There is not enough flat material around the line for this bend: another line of the statement lies in its bend.",
      "Draw the lines further apart.",
    );
  }

  /** The faces a preview shows, as one open shell. The caller owns it. */
  static previewOf(run: BendRun): Shape {
    const oc = getOC();
    const builder = new oc.BRep_Builder();
    const shell = new oc.TopoDS_Shell();
    try {
      builder.MakeShell(shell);
      for (const face of run.changed) {
        builder.Add(shell, face.getShape());
      }
      return ShapeFactory.adopt(shell);
    } finally {
      builder.delete();
    }
  }

  override getDependencies(): SceneObject[] {
    return [...new Set([...this._lines, ...this.lookup.dependencies()])];
  }

  /** A copy reads its original's lines where they lay, moved by its transform: nothing is copied with it. */
  override getCloneDependencies(): SceneObject[] {
    return [];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new Bend(this.lookup.remapped(remap), this._lines.map(line => remap.get(line) ?? line));
    copy._angle = this._angle;
    copy._flip = this._flip;
    copy._keep = this._keep;
    copy._align = this._align;
    copy._radius = this._radius;
    copy._kFactor = this._kFactor;
    return copy;
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof Bend
      && super.compareTo(other)
      && this._lines.length === other._lines.length
      && this._lines.every((line, at) => line.compareTo(other._lines[at]))
      && this._angle === other._angle
      && this._flip === other._flip
      && this._keep === other._keep
      && this._align === other._align
      && this._radius === other._radius
      && this._kFactor === other._kFactor
      && this.lookup.matches(other.lookup);
  }

  override getType(): string {
    return 'bend';
  }

  serialize() {
    const rules = this.lookup.rules;
    const built = this.builtPlacements()[0];
    return {
      lines: this._lines.map(line => line.serialize()),
      angle: this._angle !== 90 ? this._angle : undefined,
      flip: this._flip || undefined,
      keep: this._keep !== 'larger' ? this._keep : undefined,
      align: this._align !== 'center' ? this._align : undefined,
      radius: this._radius,
      kFactor: this._kFactor,
      lineLength: built ? Math.round(built.length * 1e6) / 1e6 : undefined,
      thickness: rules?.getResolved()?.thickness,
      rules: rules ? rules.serialize() : undefined,
    };
  }
}
