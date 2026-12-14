import type { TopoDS_Face, TopoDS_Shape } from "ocjs-fluidcad";
import { BuildError } from "../../common/build-error.js";
import { BucketDefs } from "../../common/bucket-defs.js";
import type { Face } from "../../common/face.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import { ShapeHistoryTracker } from "../../common/shape-history-tracker.js";
import type { Solid } from "../../common/solid.js";
import type { IUnbend } from "../../core/interfaces.js";
import { heldBodiesOf } from "../../helpers/live-solids.js";
import { recordModifierHistory } from "../../helpers/scene-helpers.js";
import { SubShapeLineage } from "../../helpers/sub-shape-lineage.js";
import { Matrix4 } from "../../math/matrix4.js";
import type { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { ColorTransfer } from "../../oc/color-transfer.js";
import { FaceIndex } from "../../oc/face-index.js";
import { FaceOps } from "../../oc/face-ops.js";
import { FlatPattern } from "../../oc/sheet-metal/flat-pattern.js";
import { UnbendOps, type FlatStrip, type SheetNode, type SheetRole, type StripRun } from "../../oc/sheet-metal/unbend-ops.js";
import { RecordedMaker } from "../../oc/traced-sewing.js";
import { DefaultNames } from "../../rendering/default-names.js";
import { mmTol } from "../../units/tolerance.js";
import { LazySelectionSceneObject } from "../lazy-scene-object.js";
import { Flange } from "./flange.js";
import type { RulesLookup } from "./rules-lookup.js";
import type { ResolvedRules, SheetMetalRules } from "./rules.js";
import { SheetModel } from "./sheet-model.js";
import { SheetRecords, type KeptSheetRecord, type RecordOrigin, type SheetSide } from "./sheet-record.js";

/** A picked bend as a statement keeps it for its copies: its axis, radius and angle, and a point on its face, where it was. */
type StoredBend = { origin: Point; direction: Vector3d; radius: number; angle: number; point: Point };

/** The fixed face as a statement keeps it for its copies: a point inside it and which way it looks. */
type StoredFace = { point: Point; normal: Vector3d };

/** The bends of one part an unbend lays flat, with the part and the face that stays. */
type Located = { holder: SceneObject; solid: Solid; model: SheetModel; bends: number[]; fixed: Face | undefined };

/**
 * `unbend()`: lays bends of a sheet metal part flat, so what is easy on a
 * flat sheet — a cut across a bend line — can be done there, and
 * `rebend()` folds them back after (step 21).
 *
 * The bends are picked through the sheet model (D1): a bend's face, a
 * feature's bends as they stand, or every bend of the part. Each is laid
 * flat as the flat pattern lays it ({@link FlatPattern.treeOf}): from the
 * fixed side outward, its strip is the bend's development, as wide as its
 * allowance, and the side beyond moves to lie flat beside it. What the
 * statement keeps per bend — the axis, radius, angle, direction, K-factor,
 * where its strip lies and the move of the side beyond ({@link FlatStrip})
 * — is all a rebend reads; it reads nothing off the flat part.
 *
 * The statement records the walls it joins with their strips as one wall
 * each (step 03, "later records win"): while unbent, the part is still a
 * sheet metal part whose flat pattern is the same. Bends it leaves bent
 * keep their own records. An unbend no rebend folds back is legal and
 * builds with a warning.
 */
/** Where each wall and each bend of a sheet model came from, by id: the tool that made it and the record entry it is. */
export type SheetOrigins = { walls: Required<RecordOrigin>[]; bends: Required<RecordOrigin>[] };

export class Unbend extends SceneObject implements IUnbend {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'unbend';

  /** State key of the strips laid flat: what a rebend folds back. */
  static readonly STRIPS_KEY = 'unbend-strips';

  /** State key of the bends as the statement read them, for the copies a repeat makes of it. */
  private static readonly PICKS_KEY = 'unbend-picks';

  /** State key of one face per bend laid flat, on the part before: the dialog's picks on edit. */
  private static readonly FACES_KEY = 'unbend-faces';

  /**
   * State key of where each wall and bend of the part came from, by its id
   * in the sheet model the unbend laid flat: the tool that made it and the
   * record entry it was — what the rebend records again, read from the
   * records, never from the geometry.
   */
  private static readonly ORIGINS_KEY = 'unbend-origins';

  /** The warning of an unbend no rebend folds back. */
  static readonly OPEN_WARNING = "The bends stay flat: no rebend() folds them back.";

  private _fixed: SceneObject | null = null;
  /** The rebend that folds this unbend back, set when the rebend's statement is read. */
  private closer: SceneObject | null = null;

  constructor(private readonly lookup: RulesLookup, private readonly _targets: SceneObject[]) {
    super();
  }

  /** The bends as written: bend faces, or features whose bends to take; none for every bend of the part. */
  get targetOperands(): readonly SceneObject[] {
    return this._targets;
  }

  /** The face that stays where it is, as written; null for the part's first wall. */
  get fixedOperand(): SceneObject | null {
    return this._fixed;
  }

  fixed(face: SceneObject): this {
    this._fixed = face;
    return this;
  }

  /** Follow `rules` in place of the nearest `sheetMetal()` before the statement. */
  rules(rules: SheetMetalRules): this {
    this.lookup.use(rules);
    return this;
  }

  /** Marks the unbend as folded back by `rebend`: it builds without the open-unbend warning. */
  closeWith(rebend: SceneObject): void {
    this.closer = rebend;
  }

  /** Whether a rebend after it folds it back. */
  isClosed(): boolean {
    return this.closer !== null;
  }

  /** The strips the statement laid flat when it last built; empty before. */
  builtStrips(): FlatStrip[] {
    return this.getState(Unbend.STRIPS_KEY) ?? [];
  }

  /** Where each wall and bend of the part it laid flat came from, by id then; empty before it built. */
  builtOrigins(): SheetOrigins {
    return this.getState(Unbend.ORIGINS_KEY) ?? { walls: [], bends: [] };
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const rules = this.lookup.require(Unbend.TOOL);
    const unit = this.getAuthoredUnit();
    const sceneObjects = context.getSceneObjects();
    const located = p.record('Read the bends', () => this.locate(context, rules, unit));
    const { holder, solid, model } = located;
    const { run, strips } = p.record('Lay the bends flat', () => Unbend.run(solid, model, located.bends, located.fixed, sceneObjects));
    const centre = (face: Face) => FaceOps.pointAtRaw(face.getShape() as TopoDS_Face, FaceOps.uvCentreRaw(face.getShape() as TopoDS_Face));
    this.setState(Unbend.PICKS_KEY, {
      bends: located.bends.map((id): StoredBend => {
        const bend = model.bends[id];
        return {
          origin: bend.axis!.origin,
          direction: bend.axis!.direction,
          radius: bend.radius,
          angle: bend.angle,
          point: centre(bend.facesA[0] ?? bend.facesB[0]),
        };
      }),
      fixed: located.fixed ? { point: centre(located.fixed), normal: located.fixed.calculateNormal() } : null,
    });
    // One face per bend laid flat, on the part as it stood: what the dialog shows in its Bends row.
    this.setState(Unbend.FACES_KEY, located.bends.map(id => model.bends[id].facesA[0] ?? model.bends[id].facesB[0]));
    this.keep(run, holder, solid, rules, Unbend.recordOf(run, strips, located.bends));
    this.setState(Unbend.STRIPS_KEY, strips);
    this.setState(Unbend.ORIGINS_KEY, {
      walls: model.walls.map(wall => ({ maker: wall.feature, restores: wall.entry })),
      bends: model.bends.map(bend => ({ maker: bend.feature, restores: bend.entry })),
    } satisfies SheetOrigins);
    this.setWarnings(this.closer ? [] : [Unbend.OPEN_WARNING]);
  }

  /**
   * `bends` of `model` laid flat on `solid`, the side holding `fixed` (or
   * the part's first wall) staying in place: the run and its strips. The
   * build's and the preview's one way, with the build's refusals.
   */
  static run(solid: Solid, model: SheetModel, bends: number[], fixed: Face | undefined, sceneObjects: SceneObject[]): { run: StripRun; strips: FlatStrip[] } {
    if (bends.some(id => model.bends[id]?.cone)) {
      throw new BuildError(
        "A rolled cone cannot be laid flat with unbend().",
        "Pick the other bends: unbend(faces). The flat pattern shows the cone developed.",
      );
    }
    const tree = FlatPattern.treeOf(model, { fixed, scene: sceneObjects });
    const strips = Unbend.stripsOf(model, tree, bends);
    const labels = DefaultNames.labelsFor(sceneObjects);
    const label = (object: SceneObject) => DefaultNames.labelFor(object, labels);
    const run = UnbendOps.unbend(solid, strips, Unbend.rolesOf(model), {
      joined: () => new BuildError(
        "This bend cannot be laid flat: material other than the bend joins its two sides.",
        "Unbend the bends of that material too, or remove it.",
      ),
      overlap: at => new BuildError(
        `Laid flat, ${Unbend.wallsBeyond(model, strips[at], label)} would run into the part.`,
        "Unbend fewer bends, or keep another wall in place: .fixed(face).",
      ),
      notFlat: (_at, faces) => new BuildError(
        `This bend cannot be laid flat: ${MakerNames.of(faces, solid, sceneObjects, label)} changed it.`,
        "Unbend before that feature, or remove it.",
      ),
    });
    return { run, strips };
  }

  /** One face of each bend the statement laid flat when it last built, on the part as it stood before. */
  pickedFaces(): Face[] {
    return this.getState(Unbend.FACES_KEY) ?? [];
  }

  /** The run's solid placed in the scene in place of `solid`, with its history, colours and record. */
  private keep(run: StripRun, holder: SceneObject, solid: Solid, rules: ResolvedRules, record: Omit<KeptSheetRecord, 'rules'>): void {
    let kept = false;
    const colors = holder.getFaceColors(solid);
    try {
      const maker = new RecordedMaker(run.solid.getShape(), run.history);
      const history = ShapeHistoryTracker.collect(maker, [solid]);
      const carried = ColorTransfer.applyThroughMaker([{ shape: solid, colors }], [run.solid], maker);
      recordModifierHistory(history, holder, this);
      this.recordCarriedColors(carried);
      holder.removeShape(solid, this, [run.solid]);
      SheetRecords.keep(this, { rules, ...record });
      this.addShape(run.solid);
      kept = true;
    } finally {
      colors.delete();
      run.dispose();
      if (!kept) {
        run.solid.dispose();
      }
    }
  }

  /**
   * The strips, bend by bend in the order the flat reaches them from the
   * fixed wall: each bend's frame and the move of the side beyond it, in
   * the coordinates the part is in when its turn comes — every bend before
   * it on the way from the fixed wall already laid flat.
   */
  static stripsOf(model: SheetModel, tree: ReturnType<typeof FlatPattern.treeOf>, bends: number[]): FlatStrip[] {
    const picked = new Set(bends);
    const nodes = tree.nodes;
    const placed: Matrix4[] = [];
    nodes.forEach((node, at) => {
      if (node.parent === null) {
        placed[at] = Matrix4.identity();
        return;
      }
      const parent = nodes[node.parent];
      placed[at] = parent.kind === 'bend' && picked.has(parent.id)
        ? placed[node.parent].multiply(parent.beyond!)
        : placed[node.parent];
    });
    const strips: FlatStrip[] = [];
    nodes.forEach((node, at) => {
      if (node.kind !== 'bend' || !picked.has(node.id)) {
        return;
      }
      if (node.parent === null) {
        throw new BuildError("This bend cannot be laid flat: the part has no wall for it to lie beside.", "Unbend a part with a flat wall.");
      }
      const bend = model.bends[node.id];
      const here = placed[at];
      const parent = nodes[node.parent];
      const beyond: SheetNode[] = nodes.filter(other => other.parent === at).map(other => ({ kind: other.kind, id: other.id }));
      strips.push({
        frame: UnbendOps.moveFrame(node.frame!, here),
        radius: bend.radius,
        kFactor: bend.kFactor,
        thickness: model.thickness,
        insideOn: bend.up ? 'a' : 'b',
        reach: UnbendOps.reachOf([...bend.facesA, ...bend.facesB], node.frame!),
        move: beyond.length > 0 ? here.multiply(node.beyond!).multiply(here.inverse()) : null,
        bend: node.id,
        near: { kind: parent.kind, id: parent.id },
        far: beyond,
      });
    });
    return strips;
  }

  /** What each face of the model's solid is: walls by id, bends by id, the rest narrow faces. */
  static rolesOf(model: SheetModel): Map<Face, SheetRole> {
    const roles = new Map<Face, SheetRole>();
    for (const wall of model.walls) {
      wall.facesA.forEach(face => roles.set(face, { kind: 'wall', key: `wall-${wall.id}`, side: 'a' }));
      wall.facesB.forEach(face => roles.set(face, { kind: 'wall', key: `wall-${wall.id}`, side: 'b' }));
    }
    for (const bend of model.bends) {
      bend.facesA.forEach(face => roles.set(face, { kind: 'bend', id: bend.id, side: 'a' }));
      bend.facesB.forEach(face => roles.set(face, { kind: 'bend', id: bend.id, side: 'b' }));
    }
    model.rim.forEach(face => roles.set(face, { kind: 'rim' }));
    return roles;
  }

  /**
   * The record: each run of walls the strips join, with the strips, as one
   * wall — side for side — ordered by its first wall. The walls and bends
   * the statement left alone keep their own records.
   */
  private static recordOf(run: StripRun, strips: FlatStrip[], bends: number[]): Omit<KeptSheetRecord, 'rules'> {
    const picked = new Set(bends);
    const parent = new Map<string, string>();
    const find = (key: string): string => {
      let at = key;
      while (parent.has(at) && parent.get(at) !== at) {
        at = parent.get(at)!;
      }
      return at;
    };
    const join = (a: string, b: string) => {
      const x = find(a);
      const y = find(b);
      if (x !== y) {
        parent.set(y, x);
      }
    };
    const keyOf = (node: SheetNode): string | null =>
      node.kind === 'wall' ? `wall-${node.id}` : picked.has(node.id) ? `bend-${node.id}` : null;
    for (const strip of strips) {
      const own = `bend-${strip.bend}`;
      for (const node of [...(strip.near ? [strip.near] : []), ...strip.far]) {
        const key = keyOf(node);
        if (key) {
          join(own, key);
        }
      }
    }
    // The runs that hold a strip: a wall no strip joins keeps its own record.
    const withStrip = new Set(strips.map(strip => find(`bend-${strip.bend}`)));
    const groups = new Map<string, { a: Face[]; b: Face[]; first: number }>();
    for (const [face, role] of run.roles) {
      if (role.kind !== 'wall') {
        continue;
      }
      const root = find(role.key);
      if (!withStrip.has(root)) {
        continue;
      }
      const group = groups.get(root) ?? { a: [], b: [], first: Number.POSITIVE_INFINITY };
      group[role.side].push(face);
      const id = role.key.startsWith('wall-') ? Number(role.key.slice(5)) : Number.POSITIVE_INFINITY;
      group.first = Math.min(group.first, id);
      groups.set(root, group);
    }
    const order = run.solid.getFaces();
    const sorted = (faces: Face[]) => [...faces].sort((x, y) => order.indexOf(x) - order.indexOf(y));
    return {
      walls: [...groups.values()].sort((x, y) => x.first - y.first).map(group => ({ a: sorted(group.a), b: sorted(group.b) })),
      bends: [],
      rim: run.steps.flatMap(step => step.rim),
    };
  }

  /** "the wall of Flange 2", "the walls of Flange 2 and Hem 1": what lies beyond a strip, for the overlap refusal. */
  private static wallsBeyond(model: SheetModel, strip: FlatStrip, label: (object: SceneObject) => string): string {
    const walls = strip.far.filter(node => node.kind === 'wall').map(node => model.walls[node.id]);
    if (walls.length === 0) {
      return "the side beyond the bend";
    }
    const names = [...new Set(walls.map(wall => label(wall.feature)))];
    return names.length === 1 ? `the wall of ${names[0]}` : `the walls of ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }

  // --- reading the statement --------------------------------------------

  /**
   * The bends to lay flat and the part they are on. A copy made by a repeat
   * reads its original's bends where they were, moved by the copy's
   * transform, and finds the bends of a part that now lie there.
   */
  private locate(context: BuildSceneObjectContext, rules: ResolvedRules, unit: string): Located {
    const sceneObjects = context.getSceneObjects();
    const bodies = heldBodiesOf(sceneObjects).filter(({ body }) => body.isSolid());
    const original = this.getCloneSource();
    if (original) {
      return Unbend.locateMoved(original, context.getTransform(), bodies, sceneObjects, rules, unit);
    }
    const sheets = bodies.flatMap(({ holder, body }) => {
      const model = SheetModel.of(body as Solid, sceneObjects);
      return SheetModel.isFailure(model) ? [] : [{ holder, solid: body as Solid, model }];
    });
    let found: { holder: SceneObject; solid: Solid; model: SheetModel; bends: number[] };
    if (this._targets.length === 0) {
      found = Unbend.allBendsOf(sheets);
    } else {
      found = Unbend.bendsOf(this._targets, sheets);
    }
    Flange.requireModel(found.solid, rules, sceneObjects, unit);
    return { ...found, fixed: this.fixedFace(found.solid, found.model) };
  }

  /** The bends `targets` name: a feature's bends as they stand, or picked bend faces. All on one part. */
  private static bendsOf(
    targets: SceneObject[],
    sheets: { holder: SceneObject; solid: Solid; model: SheetModel }[],
  ): { holder: SceneObject; solid: Solid; model: SheetModel; bends: number[] } {
    const picks: { sheet: (typeof sheets)[number]; bend: number }[] = [];
    const notBend = () => new BuildError(
      "Pick the curved face of a bend.",
      "Pick the round face where the sheet turns, or give the feature that made it: unbend(f).",
    );
    for (const target of targets) {
      if (SheetRecords.has(target) && !target.isSelection()) {
        const record = SheetRecords.read(target)!;
        const recorded = record.bends.flatMap(bend => [...bend.a, ...bend.b]);
        let any = false;
        for (const sheet of sheets) {
          const index = new FaceIndex(sheet.solid.getFaces());
          try {
            const standing = SubShapeLineage.asTheyStand(recorded, target, { settled: shape => index.positionOf(shape) >= 0 });
            for (const bend of sheet.model.bends) {
              if ([...bend.facesA, ...bend.facesB].some(face => standing.some(own => own.isSame(face)))) {
                picks.push({ sheet, bend: bend.id });
                any = true;
              }
            }
          } finally {
            index.delete();
          }
        }
        if (!any) {
          throw new BuildError(`${target.getDisplayType()} made no bend that is still in the part.`, "Pick the bends to unbend.");
        }
        continue;
      }
      const shapes = target.getShapes();
      if (shapes.length === 0 || !shapes.every(shape => shape.isFace())) {
        throw notBend();
      }
      picks.push(...Unbend.bendsAt(shapes, sheets));
    }
    return Unbend.onePart(picks);
  }

  /** The bends whose faces `faces` are, each with its part; refused for a face that is no bend's. */
  static bendsAt<S extends { solid: Solid; model: SheetModel }>(faces: Shape[], sheets: S[]): { sheet: S; bend: number }[] {
    return faces.map(shape => {
      const sheet = sheets.find(candidate => candidate.solid.getFaces().some(face => face.isSame(shape)));
      const own = sheet?.solid.getFace(shape.getShape() as TopoDS_Face);
      const bend = own ? sheet!.model.bends.find(candidate => candidate.facesA.includes(own) || candidate.facesB.includes(own)) : undefined;
      if (!sheet || !bend) {
        throw new BuildError(
          "Pick the curved face of a bend.",
          "Pick the round face where the sheet turns, or give the feature that made it: unbend(f).",
        );
      }
      return { sheet, bend: bend.id };
    });
  }

  /** The picks' part and its bends, in id order; refused for picks on two parts. */
  static onePart<S>(picks: { sheet: S; bend: number }[]): S & { bends: number[] } {
    const first = picks[0];
    if (picks.some(pick => pick.sheet !== first.sheet)) {
      throw new BuildError("All bends of one unbend must be on the same part.", "Give the bends of each part an unbend of their own.");
    }
    const bends = [...new Set(picks.map(pick => pick.bend))].sort((x, y) => x - y);
    return { ...first.sheet, bends };
  }

  /** Every bend of the one sheet metal part among `sheets`; refused for none, several parts, or a part with no bend. */
  static allBendsOf<S extends { model: SheetModel }>(sheets: S[]): S & { bends: number[] } {
    if (sheets.length === 0) {
      throw new BuildError("There is no sheet metal part to unbend.", "Build one first, starting with tab() or contourFlange().");
    }
    if (sheets.length > 1) {
      throw new BuildError(
        `unbend() with no bends lays every bend of the part flat, and there are ${sheets.length} sheet metal parts.`,
        "Pick the bends to unbend: unbend(f.bendFaces()).",
      );
    }
    const only = sheets[0];
    if (only.model.bends.length === 0) {
      throw new BuildError("This part has no bend to unbend.", "Unbend a part with a flange, a bend or a hem.");
    }
    return { ...only, bends: only.model.bends.map(bend => bend.id) };
  }

  /** The face written in `.fixed()`, as a face of `solid`; undefined when none is written. */
  private fixedFace(solid: Solid, model: SheetModel): Face | undefined {
    if (!this._fixed) {
      return undefined;
    }
    // A face handed over in the chained call (`.fixed(base.startFaces())`) is made after this
    // statement and has no build slot before it: resolve it now.
    if (this._fixed.isLazy()) {
      LazySelectionSceneObject.resolveReachable(this._fixed);
    }
    return Unbend.fixedOn(this._fixed.getShapes().find(candidate => candidate.isFace()), solid, model);
  }

  /** `shape` as a face of a wall of `solid`, to keep in place; refused for any other face. */
  static fixedOn(shape: Shape | undefined, solid: Solid, model: SheetModel): Face {
    const own = shape ? solid.getFace(shape.getShape() as TopoDS_Face) : null;
    if (!own) {
      throw new BuildError("The fixed face must be a face of a wall of the part.", "Pick a flat face of the part that stays where it is.");
    }
    const wall = SheetModel.wallAtFace(model, own);
    if (SheetModel.isFailure(wall)) {
      throw new BuildError(wall.message, wall.hint);
    }
    return own;
  }

  /** A copy's bends: the original's moved by `transform`, found among the bends of the parts held now. */
  private static locateMoved(
    original: SceneObject,
    transform: Matrix4 | null,
    bodies: { holder: SceneObject; body: Shape }[],
    sceneObjects: SceneObject[],
    rules: ResolvedRules,
    unit: string,
  ): Located {
    const stored = original.getState(Unbend.PICKS_KEY) as { bends: StoredBend[]; fixed: StoredFace | null } | undefined;
    if (!stored || !transform) {
      throw new BuildError("unbend: the original of this copy did not build.", "Fix the error on the unbend that was repeated.");
    }
    const moved = stored.bends.map(bend => ({
      origin: bend.origin.transform(transform),
      direction: transform.transformDirection(bend.direction).normalize(),
      radius: bend.radius,
      angle: bend.angle,
      point: bend.point.transform(transform),
    }));
    for (const { holder, body } of bodies) {
      const model = SheetModel.of(body as Solid, sceneObjects);
      if (SheetModel.isFailure(model)) {
        continue;
      }
      const bends = moved.map(want => model.bends.find(bend => bend.axis
        && Math.abs(Math.abs(bend.axis.direction.normalize().dot(want.direction)) - 1) < 1e-7
        && Unbend.offLine(want.origin, bend.axis.origin, want.direction) <= mmTol(1e-5)
        && Math.abs(bend.radius - want.radius) <= mmTol(1e-6)
        && Math.abs(bend.angle - want.angle) <= 1e-6
        && [...bend.facesA, ...bend.facesB].some(face => FaceOps.isPointInsideFace(want.point, face))));
      if (bends.some(bend => !bend)) {
        continue;
      }
      const solid = body as Solid;
      Flange.requireModel(solid, rules, sceneObjects, unit);
      let fixed: Face | undefined;
      if (stored.fixed) {
        const point = stored.fixed.point.transform(transform);
        const normal = transform.transformDirection(stored.fixed.normal).normalize();
        fixed = model.walls.flatMap(wall => [...wall.facesA, ...wall.facesB]).find(face => {
          const plane = FaceOps.tryGetPlane(face);
          return plane !== null && face.calculateNormal().dot(normal) > 1 - 1e-6
            && Math.abs(plane.signedDistanceToPoint(point)) <= mmTol(1e-5) && FaceOps.isPointInsideFace(point, face);
        });
      }
      return { holder, solid, model, bends: bends.map(bend => bend!.id).sort((x, y) => x - y), fixed };
    }
    throw new BuildError(
      "unbend: the bends of this copy are not on a part.",
      "Repeat the unbend together with the part it unbends.",
    );
  }

  /** How far `point` is from the line through `origin` along `direction` (unit). */
  private static offLine(point: Point, origin: Point, direction: Vector3d): number {
    const offset = origin.vectorTo(point);
    return offset.subtract(direction.multiply(offset.dot(direction))).length();
  }

  // --- the object --------------------------------------------------------

  override getDependencies(): SceneObject[] {
    return [...new Set([...this._targets, ...(this._fixed ? [this._fixed] : []), ...this.lookup.dependencies()])];
  }

  /** A copy reads its original's bends where they were, moved by its transform: nothing is copied with it. */
  override getCloneDependencies(): SceneObject[] {
    return [];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new Unbend(this.lookup.remapped(remap), this._targets.map(target => remap.get(target) ?? target));
    copy._fixed = this._fixed ? (remap.get(this._fixed) ?? this._fixed) : null;
    return copy;
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof Unbend
      && super.compareTo(other)
      && this._targets.length === other._targets.length
      && this._targets.every((target, at) => target.compareTo(other._targets[at]))
      && (this._fixed === null) === (other._fixed === null)
      && (this._fixed === null || this._fixed.compareTo(other._fixed!))
      && this.isClosed() === other.isClosed()
      && this.lookup.matches(other.lookup);
  }

  override getType(): string {
    return 'unbend';
  }

  serialize() {
    const rules = this.lookup.rules;
    return {
      targets: this._targets.map(target => target.serialize()),
      fixed: this._fixed ? this._fixed.serialize() : undefined,
      bendCount: this.builtStrips().length || undefined,
      open: this.isClosed() ? undefined : true,
      thickness: rules?.getResolved()?.thickness,
      rules: rules ? rules.serialize() : undefined,
    };
  }
}

/**
 * The features that made some faces of a solid, named as the timeline
 * names them — for a refusal that says whose material is in the way. A
 * face is the last feature's whose face buckets, as they stand, hold it.
 */
export class MakerNames {
  static of(faces: TopoDS_Shape[], solid: Solid, sceneObjects: SceneObject[], label: (object: SceneObject) => string): string {
    const own = faces.map(face => solid.getFace(face as TopoDS_Face)).filter((face): face is Face => face !== null);
    const index = new FaceIndex(solid.getFaces());
    const makers: SceneObject[] = [];
    try {
      const inSolid = (shape: Shape) => index.positionOf(shape) >= 0;
      for (const face of own) {
        let maker: SceneObject | null = null;
        for (const object of sceneObjects) {
          if (object.isContainer() || object.isSelection()) {
            continue;
          }
          const members = BucketDefs.FACES.flatMap(def => (object.getState(def.key) as Face[] | undefined) ?? []);
          if (members.length === 0) {
            continue;
          }
          if (SubShapeLineage.asTheyStand(members, object, { settled: inSolid }).some(member => member.isSame(face))) {
            maker = object;
          }
        }
        if (maker && !makers.includes(maker)) {
          makers.push(maker);
        }
      }
    } finally {
      index.delete();
    }
    if (makers.length === 0) {
      return "a feature";
    }
    const names = makers.map(label);
    return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }
}

export type { SheetSide };
