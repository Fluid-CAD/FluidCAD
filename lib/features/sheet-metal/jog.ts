import type { BRepTools_History, TopoDS_Face } from "ocjs-fluidcad";
import { BuildError } from "../../common/build-error.js";
import { BucketDefs, type BucketDef, type SubShapeKind } from "../../common/bucket-defs.js";
import type { Face } from "../../common/face.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import { ShapeHistoryTracker } from "../../common/shape-history-tracker.js";
import type { Solid } from "../../common/solid.js";
import type { IJog } from "../../core/interfaces.js";
import { heldBodiesOf } from "../../helpers/live-solids.js";
import { recordModifierHistory } from "../../helpers/scene-helpers.js";
import { ColorTransfer } from "../../oc/color-transfer.js";
import { getOC } from "../../oc/init.js";
import { FoldOps, type FoldFaceKind, type FoldKeep } from "../../oc/sheet-metal/fold-ops.js";
import { JogLayouts, type JogMeasure } from "../../oc/sheet-metal/jog-layout.js";
import { JogOps, type JogPlacement, type JogResult } from "../../oc/sheet-metal/jog-ops.js";
import { RecordedMaker } from "../../oc/traced-sewing.js";
import { BucketSelection, type FaceBucketArgs } from "../bucket-selection.js";
import type { LazySelectionSceneObject } from "../lazy-scene-object.js";
import { Bend, type BendLineRead, type LineWords, type StoredLine } from "./bend.js";
import { Flange } from "./flange.js";
import { FoldWalls, type FoldWallName, type FoldWallRecord } from "./fold-walls.js";
import type { RulesLookup } from "./rules-lookup.js";
import type { ResolvedRules, SheetMetalRules } from "./rules.js";
import type { SheetModel } from "./sheet-model.js";
import { SheetRecords, type KeptSheetRecord, type SheetSide } from "./sheet-record.js";

/** The numbers a jog is made with. */
export type JogOptions = {
  offset: number;
  measure: JogMeasure;
  angle: number;
  flip: boolean;
  keep: FoldKeep;
  fixedLength: boolean;
  radius: number;
  kFactor: number;
  thickness: number;
  unit: string;
};

/** A jog made on a solid. The caller disposes `dispose`. */
export type JogRun = {
  solid: Solid;
  /** From the input solid to `solid`. */
  history: BRepTools_History;
  placement: JogPlacement;
  /** What the statement records: the middle and far walls, its two bends, their narrow faces. */
  record: Omit<KeptSheetRecord, 'rules'>;
  /** The three walls the line's wall became, each by skin: what `fixedWall()`, `middleWall()` and `farWall()` name. */
  walls: FoldWallRecord[];
  /** Every face the statement made or moved: what a preview shows. */
  changed: Face[];
  dispose(): void;
};

/** The jog's placement as the dialog reads it, kept from the last build. */
export type JogBuilt = Pick<JogPlacement, 'middle' | 'towardsMoving' | 'normal' | 'length'> & { minimum: number; added: number };

/**
 * `jog(line, offset)`: a step in a flat wall of a sheet metal part along a
 * straight line drawn on it — two bends of the same radius and angle,
 * turning opposite ways, with a middle wall between them, so the far side
 * ends up parallel to where it was, shifted square to the wall by the
 * offset ({@link JogOps}).
 *
 * The wall, the side that stays (the larger unless `.keep("other")`) and
 * the faces round it are read as a bend reads them ({@link Bend}); the
 * first bend is centred on the line, as a bend's is by default. By default
 * material is preserved: the flat pattern is the part's flat before the
 * jog, and the far side comes closer seen square to the walls.
 * `.fixedLength()` keeps the far side where it is seen that way instead,
 * and the flat grows.
 *
 * The statement records what it reshaped (step 03, "later records win"),
 * as a bend does: the middle wall and the far part of the wall, as walls
 * of their own, and the two bends. The side that stayed keeps the record
 * of the tool that built the wall, so the part's first wall stays first.
 */
export class Jog extends SceneObject implements IJog {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'jog';

  /** The jog's words in the refusals of locating its line. */
  static readonly WORDS: LineWords = { tool: 'jog', line: 'jog line' };

  /** State key of the line as the statement read it, for the copies a repeat makes of it. */
  private static readonly LINE_KEY = 'jog-line';

  /** State key of where the jog went, for the dialog. */
  private static readonly BUILT_KEY = 'jog-built';

  static readonly MEASURES: readonly JogMeasure[] = JogLayouts.MEASURES;
  static readonly KEEPS: readonly FoldKeep[] = Bend.KEEPS;

  private _angle = 90;
  private _flip = false;
  private _keep: FoldKeep = 'larger';
  private _measure: JogMeasure = 'inside';
  private _fixedLength = false;
  private _radius?: number;
  private _kFactor?: number;

  constructor(private readonly lookup: RulesLookup, private readonly _line: SceneObject, private readonly _offset: number) {
    super();
  }

  /** The line operand, as written. */
  get lineOperand(): SceneObject {
    return this._line;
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

  measure(measure: JogMeasure): this {
    this._measure = measure;
    return this;
  }

  fixedLength(): this {
    this._fixedLength = true;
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

  /** The faces of the jog's two bends, both sides of the sheet: four faces. */
  bendFaces(...args: FaceBucketArgs): LazySelectionSceneObject {
    const name = this.generateUniqueName(BucketSelection.suffix(BucketDefs.SHEET.bends, args));
    return BucketSelection.faces(this, name, BucketDefs.SHEET.bends, args);
  }

  /**
   * The wall on the side of the line that stayed: its skin on the side the
   * line was drawn on, or with `"back"` the other.
   */
  fixedWall(...args: unknown[]): LazySelectionSceneObject {
    return this.wall('fixed', args);
  }

  /** The wall between the jog's two bends: its skin on the side the line was drawn on, or with `"back"` the other. */
  middleWall(...args: unknown[]): LazySelectionSceneObject {
    return this.wall('middle', args);
  }

  /** The wall beyond the jog, where it stepped to: its skin on the side the line was drawn on, or with `"back"` the other. */
  farWall(...args: unknown[]): LazySelectionSceneObject {
    return this.wall('far', args);
  }

  private wall(wall: FoldWallName, args: unknown[]): LazySelectionSceneObject {
    return FoldWalls.selection(this, Jog.TOOL, wall, args, suffix => this.generateUniqueName(suffix), false);
  }

  /** The bends, then each wall's two skins. */
  override bucketDefs(kind: SubShapeKind): BucketDef[] {
    const defs = super.bucketDefs(kind);
    return kind === 'face' ? [...defs, ...FoldWalls.defs(this, false, ['fixed', 'middle', 'far'])] : defs;
  }

  /** Where the jog went when the statement last built; null before. */
  built(): JogBuilt | null {
    return this.getState(Jog.BUILT_KEY) ?? null;
  }

  override validate(): void {
    Jog.checkOptions(this._offset, this._angle, this._measure, this._keep, this._radius, this._kFactor);
  }

  /** The offset, the angle, the words and the numbers a jog accepts; refused in the statement's words. */
  static checkOptions(offset: number, angle: number, measure: JogMeasure, keep: FoldKeep, radius?: number, kFactor?: number): void {
    if (!(typeof offset === 'number' && offset > 0 && Number.isFinite(offset))) {
      throw new BuildError(`jog: the offset must be greater than 0; got ${offset}.`, "Give how far the far side steps, e.g. jog(l, 5).");
    }
    if (!(typeof angle === 'number' && angle > 0 && angle <= 90)) {
      throw new BuildError(
        `jog: the angle must be more than 0° and at most 90°; got ${angle}.`,
        "90 makes a square step; a smaller angle slopes it.",
      );
    }
    if (!Jog.MEASURES.includes(measure)) {
      throw new BuildError(`jog: "${measure}" is not a way to measure the offset.`, `Use one of "inside", "outside", "overall": .measure("outside").`);
    }
    if (!Jog.KEEPS.includes(keep)) {
      throw new BuildError(`jog: "${keep}" is not a side to keep.`, `Use "larger" or "other": .keep("other").`);
    }
    if (radius !== undefined && !(typeof radius === 'number' && radius > 0)) {
      throw new BuildError(`jog: the bend radius must be greater than 0; got ${radius}.`, "Give the inside radius, e.g. `.radius(1)`.");
    }
    if (kFactor !== undefined && !(typeof kFactor === 'number' && kFactor >= 0 && kFactor <= 1)) {
      throw new BuildError(
        `jog: the K-factor must be between 0 and 1; got ${kFactor}.`,
        "0 puts the layer that keeps its length on the inside face of the bend, 1 on the outside face.",
      );
    }
  }

  /** The options of the statement, with the rules' radius and K-factor where it states none. */
  options(rules: ResolvedRules, unit: string): JogOptions {
    return {
      offset: this._offset,
      measure: this._measure,
      angle: this._angle,
      flip: this._flip,
      keep: this._keep,
      fixedLength: this._fixedLength,
      radius: this._radius ?? rules.radius,
      kFactor: this._kFactor ?? rules.kFactor,
      thickness: rules.thickness,
      unit,
    };
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const rules = this.lookup.require(Jog.TOOL);
    const unit = this.getAuthoredUnit();
    const sceneObjects = context.getSceneObjects();
    const located = p.record('Read the jog line', () => this.locate(context));
    const { holder, solid, line } = located;
    const model = Flange.requireModel(solid, rules, sceneObjects, unit);
    const options = this.options(rules, unit);
    this.setState(Jog.LINE_KEY, {
      from: line.from,
      to: line.to,
      middle: FoldOps.middleOf(line.face, line.from, line.to, Jog.WORDS.line),
      normal: line.face.calculateNormal(),
    } satisfies StoredLine);

    const run = p.record('Make the jog', () => Jog.run(solid, model, line, options));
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
      this.setState(Jog.BUILT_KEY, {
        middle: run.placement.middle,
        towardsMoving: run.placement.towardsMoving,
        normal: run.placement.normal,
        length: run.placement.length,
        minimum: run.placement.layout.minimum,
        added: options.fixedLength ? run.placement.layout.added : 0,
      } satisfies JogBuilt);
      this.addShape(run.solid);
      kept = true;
    } finally {
      colors.delete();
      run.dispose();
      if (!kept) {
        run.solid.dispose();
      }
    }
    // The line is spent: a sketch line jogged along is no longer drawn.
    for (const shape of this._line.getShapes()) {
      this._line.removeShape(shape, this);
    }
  }

  /**
   * The line and the body it is on, with the object holding it. A copy
   * made by a repeat reads its original's line, moved by the copy's
   * transform, and finds the wall face it now lies on.
   */
  private locate(context: BuildSceneObjectContext): { holder: SceneObject; solid: Solid; line: BendLineRead } {
    const sceneObjects = context.getSceneObjects();
    const bodies = heldBodiesOf(sceneObjects).filter(({ body }) => body.isSolid());
    const original = this.getCloneSource();
    if (original) {
      const stored = original.getState(Jog.LINE_KEY) as StoredLine | undefined;
      const transform = context.getTransform();
      if (!stored || !transform) {
        throw new BuildError("jog: the original of this copy did not build.", "Fix the error on the jog that was repeated.");
      }
      return Bend.locateMoved(stored, transform, bodies, sceneObjects, Jog.WORDS);
    }
    return Jog.locateLine(this._line, this._line.getShapes(), bodies);
  }

  /** The one line of `operand` (its shapes as given), on the wall it is drawn on. */
  static locateLine(
    operand: SceneObject,
    shapes: Shape[],
    bodies: { holder: SceneObject; body: Shape }[],
  ): { holder: SceneObject; solid: Solid; line: BendLineRead } {
    if (shapes.length === 0) {
      throw new BuildError("jog: the line is no longer in the part.", "Pick the line again: a feature before the jog changed it.");
    }
    const edges = Bend.edgesOf(shapes);
    if (edges.length !== 1) {
      throw new BuildError(
        `jog() takes one line; got ${edges.length}.`,
        "Draw the jog line on its own (one line in its sketch), or pick one line of the sketch.",
      );
    }
    return Bend.locateDrawn(operand, edges[0], bodies, Jog.WORDS);
  }

  /**
   * The jog on `solid` along `line`. What each face is — a face of which
   * wall, on which side; a bend; a narrow face — is the sheet model's
   * answer, as for a bend.
   */
  static run(solid: Solid, model: SheetModel, line: BendLineRead, options: JogOptions): JogRun {
    const roles = Bend.rolesOf(model);
    const role = roles.get(line.face);
    if (!role || role.kind !== 'wall') {
      throw new BuildError("Draw the jog line on a flat wall.", "Sketch the line on the face of a wall of the part and pick it.");
    }
    const kindOf = (raw: TopoDS_Face): FoldFaceKind => {
      const own = solid.getFace(raw);
      const found = own ? roles.get(own) : undefined;
      if (!found) {
        return 'other-wall';
      }
      if (found.kind === 'wall') {
        return found.key !== role.key ? 'other-wall' : found.side === role.side ? 'line-side' : 'other-side';
      }
      return found.kind;
    };
    const result: JogResult = JogOps.jog(solid, {
      face: line.face,
      from: line.from,
      to: line.to,
      thickness: options.thickness,
      radius: options.radius,
      kFactor: options.kFactor,
      angle: options.angle,
      flip: options.flip,
      keep: options.keep,
      offset: options.offset,
      measure: options.measure,
      fixedLength: options.fixedLength,
      kindOf,
      unit: options.unit,
    });
    const side = role.side;
    const other: SheetSide = side === 'a' ? 'b' : 'a';
    const bySide = (faces: { onLine: Face[]; onOther: Face[] }) =>
      side === 'a' ? { a: faces.onLine, b: faces.onOther } : { a: faces.onOther, b: faces.onLine };
    // The first bend folds towards the step: its inside is on the line's side unless flipped; the second is the other way round.
    const firstInside: SheetSide = options.flip ? other : side;
    const record: Omit<KeptSheetRecord, 'rules'> = {
      walls: [bySide(result.middleWall), bySide(result.farWall)],
      bends: result.bends.map((bend, at) => ({
        ...bySide(bend),
        radius: options.radius,
        angle: options.angle,
        kFactor: options.kFactor,
        insideOn: at === 0 ? firstInside : (firstInside === 'a' ? 'b' : 'a'),
      })),
      rim: result.bendRim,
    };
    const stayed = new Set(result.stayed);
    // The side that stayed keeps its maker's record; which of its faces are the line's wall is read from the roles the fold was given.
    const fixedSkin = (skin: SheetSide) => Bend.follow(
      solid.getFaces().filter(face => { const own = roles.get(face); return own?.kind === 'wall' && own.key === role.key && own.side === skin; }),
      result.history,
      result.solid,
    ).filter(face => stayed.has(face));
    const walls: FoldWallRecord[] = [
      { wall: 'fixed', skins: { onLine: fixedSkin(side), onOther: fixedSkin(other) } },
      { wall: 'middle', skins: result.middleWall },
      { wall: 'far', skins: result.farWall },
    ];
    const changed = [...result.moved, ...result.bends.flatMap(bend => [...bend.onLine, ...bend.onOther]), ...result.bendRim]
      .filter((face, at, all) => all.indexOf(face) === at && !stayed.has(face));
    return {
      solid: result.solid,
      history: result.history,
      placement: result,
      record,
      walls,
      changed,
      dispose: () => result.history.delete(),
    };
  }

  /** The faces a preview shows, as one open shell. The caller owns it. */
  static previewOf(run: JogRun): Shape {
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
    return [...new Set([this._line, ...this.lookup.dependencies()])];
  }

  /** A copy reads its original's line where it lay, moved by its transform: nothing is copied with it. */
  override getCloneDependencies(): SceneObject[] {
    return [];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new Jog(this.lookup.remapped(remap), remap.get(this._line) ?? this._line, this._offset);
    copy._angle = this._angle;
    copy._flip = this._flip;
    copy._keep = this._keep;
    copy._measure = this._measure;
    copy._fixedLength = this._fixedLength;
    copy._radius = this._radius;
    copy._kFactor = this._kFactor;
    return copy;
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof Jog
      && super.compareTo(other)
      && this._line.compareTo(other._line)
      && this._offset === other._offset
      && this._angle === other._angle
      && this._flip === other._flip
      && this._keep === other._keep
      && this._measure === other._measure
      && this._fixedLength === other._fixedLength
      && this._radius === other._radius
      && this._kFactor === other._kFactor
      && this.lookup.matches(other.lookup);
  }

  override getType(): string {
    return 'jog';
  }

  serialize() {
    const rules = this.lookup.rules;
    const built = this.built();
    return {
      line: this._line.serialize(),
      offset: this._offset,
      angle: this._angle !== 90 ? this._angle : undefined,
      flip: this._flip || undefined,
      keep: this._keep !== 'larger' ? this._keep : undefined,
      measure: this._measure !== 'inside' ? this._measure : undefined,
      fixedLength: this._fixedLength || undefined,
      radius: this._radius,
      kFactor: this._kFactor,
      lineLength: built ? Math.round(built.length * 1e6) / 1e6 : undefined,
      thickness: rules?.getResolved()?.thickness,
      rules: rules ? rules.serialize() : undefined,
    };
  }
}
