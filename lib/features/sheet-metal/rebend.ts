import { BuildError } from "../../common/build-error.js";
import type { Face } from "../../common/face.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import { ShapeHistoryTracker } from "../../common/shape-history-tracker.js";
import type { Solid } from "../../common/solid.js";
import type { IRebend } from "../../core/interfaces.js";
import { liveSolidsOf, type LiveSolidOptions } from "../../helpers/live-solids.js";
import { recordModifierHistory } from "../../helpers/scene-helpers.js";
import { ColorTransfer } from "../../oc/color-transfer.js";
import { UnbendOps, type FlatStrip, type SheetRole, type StripRun } from "../../oc/sheet-metal/unbend-ops.js";
import { RecordedMaker } from "../../oc/traced-sewing.js";
import { DefaultNames } from "../../rendering/default-names.js";
import { Flange } from "./flange.js";
import type { RulesLookup } from "./rules-lookup.js";
import type { ResolvedRules, SheetMetalRules } from "./rules.js";
import { SheetModel } from "./sheet-model.js";
import { SheetRecords, type KeptSheetRecord, type RecordOrigin } from "./sheet-record.js";
import { MakerNames, Unbend, type SheetOrigins } from "./unbend.js";

/**
 * `rebend()`: folds the bends of an `unbend()` back (step 21).
 *
 * It reads the unbend's record — per bend the axis, radius, angle,
 * direction, K-factor, where its strip lies and how the side beyond moved
 * — never the flat part's shape: each strip is cut out where the record
 * puts it, last laid flat first, wrapped back onto its bend's cylinder
 * ({@link UnbendOps.rebend}), and the side beyond moved back. What was cut
 * through a strip while it lay flat folds with it.
 *
 * The statement records each bend again and the walls it parts again, in
 * the order the unbend found them (step 03, "later records win"): the
 * part's sheet model comes back as it was before the unbend, wall for wall
 * and bend for bend.
 */
export class Rebend extends SceneObject implements IRebend {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'rebend';

  /**
   * @param again The unbend was already folded back by an earlier rebend
   * when this statement was read: it is refused.
   */
  constructor(private readonly lookup: RulesLookup, private readonly _unbend: Unbend | null, private readonly again = false) {
    super();
  }

  /** The unbend it folds back, as written or found; null when there was none to fold back. */
  get unbendOperand(): Unbend | null {
    return this._unbend;
  }

  /** Follow `rules` in place of the nearest `sheetMetal()` before the statement. */
  rules(rules: SheetMetalRules): this {
    this.lookup.use(rules);
    return this;
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const rules = this.lookup.require(Rebend.TOOL);
    const unit = this.getAuthoredUnit();
    const sceneObjects = context.getSceneObjects();
    const unbend = this.unbendToFold();
    const { holder, solid } = Rebend.partOf(unbend);
    const model = Flange.requireModel(solid, rules, sceneObjects, unit);
    const { run, strips } = p.record('Fold the bends back', () => Rebend.run(unbend, solid, model, sceneObjects));
    this.keep(run, holder, solid, rules, Rebend.recordOf(run, strips, unbend.builtOrigins()));
  }

  /** The unbend to fold back; refused when there is none, or it is folded back already. */
  unbendToFold(): Unbend {
    if (!this._unbend) {
      throw Rebend.nothingToFold();
    }
    if (this.again) {
      throw new BuildError("That unbend is already folded back.", "Fold an unbend back once: remove this rebend, or unbend again first.");
    }
    return this._unbend;
  }

  /**
   * The part `unbend` laid its bends flat on, where it is now: followed from
   * the unbend through every feature that took it since — a cut-out holds
   * the cut part — as `options` say. One solid, or refused.
   */
  static partOf(unbend: Unbend, options: LiveSolidOptions = {}): { holder: SceneObject; solid: Solid } {
    if (unbend.builtStrips().length === 0) {
      throw new BuildError("rebend: its unbend did not build.", "Fix the error on the unbend first.");
    }
    const found = liveSolidsOf(unbend, options);
    if (found.length !== 1) {
      throw new BuildError("The flattened bends are no longer in the part.", "Fold them back before a feature that replaces their walls.");
    }
    return { holder: found[0].holder, solid: found[0].solid as Solid };
  }

  /**
   * `unbend`'s strips folded back on `solid`, the last laid flat first:
   * the run and the strips as folded (the thickness the model's, D2). The
   * build's and the preview's one way, with the build's refusals.
   */
  static run(unbend: Unbend, solid: Solid, model: SheetModel, sceneObjects: SceneObject[]): { run: StripRun; strips: FlatStrip[] } {
    const strips = unbend.builtStrips().map((strip): FlatStrip => ({ ...strip, thickness: model.thickness }));
    const labels = DefaultNames.labelsFor(sceneObjects);
    const label = (object: SceneObject) => DefaultNames.labelFor(object, labels);
    const othersFlat = Rebend.othersFlat(unbend, solid, sceneObjects);
    const run = UnbendOps.rebend(solid, strips, Rebend.rolesOf(model), {
      joined: () => new BuildError(
        "The flattened bend can no longer be folded: material joins it to the part beyond its strip.",
        "Remove what was added across the strip's edges.",
      ),
      collides: () => new BuildError("The folded side runs into the part.", "Remove what was added in its way."),
      notFoldable: (_at, faces) => new BuildError(
        `The flattened bend can no longer be folded: ${MakerNames.of(faces, solid, sceneObjects, label)} left it more than a flat strip one sheet thick.`,
        "Between unbend and rebend, only cut straight through the sheet.",
      ),
    }, othersFlat);
    return { run, strips };
  }

  /**
   * Whether another unbend's strips still lie flat on `solid`: an unbend
   * among `sceneObjects` other than `unbend` that laid bends of this part
   * flat and that no rebend among them has folded back.
   */
  private static othersFlat(unbend: Unbend, solid: Solid, sceneObjects: SceneObject[]): boolean {
    const folded = new Set(sceneObjects
      .filter((object): object is Rebend => object instanceof Rebend && object.getError() === null && SheetRecords.has(object))
      .map(rebend => rebend.unbendOperand));
    return sceneObjects.some(object => object instanceof Unbend && object !== unbend && !folded.has(object)
      && object.builtStrips().length > 0 && liveSolidsOf(object).some(held => held.solid === solid));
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

  /** What each face of the unbent part is: walls by id, every bend alike (a strip holds none), the rest narrow faces. */
  private static rolesOf(model: SheetModel): Map<Face, SheetRole> {
    const roles = new Map<Face, SheetRole>();
    for (const wall of model.walls) {
      wall.facesA.forEach(face => roles.set(face, { kind: 'wall', key: `wall-${wall.id}`, side: 'a' }));
      wall.facesB.forEach(face => roles.set(face, { kind: 'wall', key: `wall-${wall.id}`, side: 'b' }));
    }
    for (const bend of model.bends) {
      [...bend.facesA, ...bend.facesB].forEach(face => roles.set(face, { kind: 'bend', id: -1, side: 'a' }));
    }
    model.rim.forEach(face => roles.set(face, { kind: 'rim' }));
    return roles;
  }

  /**
   * The record: each bend folded back, and each wall a strip was cut from
   * parted again — a part of it for every wall the unbend joined there. A
   * part is told by the folds that moved it: the deepest of them is the
   * bend just before it, and its wall is the one beyond that bend; a part
   * none moved is the wall the run of strips started from. Walls in the
   * order the unbend found them, then bends. Each names where it came from
   * before the unbend (`origins`, as the unbend stored them): the tool that
   * made it, which tells it again, and the record entry it was — and the
   * order the unbend read the part's walls and bends in, which they are
   * put back in.
   */
  private static recordOf(run: StripRun, strips: FlatStrip[], origins: SheetOrigins): Omit<KeptSheetRecord, 'rules'> {
    const originOf = (all: RecordOrigin[], id: number): RecordOrigin => (Number.isFinite(id) && all[id] ? { ...all[id] } : {});
    // The run went last strip first: step `at` folded strips[strips.length - 1 - at].
    const stripOf = (at: number) => strips[strips.length - 1 - at];
    const touched = new Set<string>();
    run.steps.forEach(step => step.from.forEach(role => { if (role.kind === 'wall') touched.add(role.key); }));
    const order = run.solid.getFaces();
    const sorted = (faces: Face[]) => [...faces].sort((x, y) => order.indexOf(x) - order.indexOf(y));
    const parts = new Map<string, { id: number; a: Face[]; b: Face[] }>();
    for (const [face, role] of run.roles) {
      if (role.kind !== 'wall' || !touched.has(role.key)) {
        continue;
      }
      const movedBy = run.steps.findIndex(step => step.moved.includes(face));
      const id = movedBy >= 0
        ? Rebend.wallBeyond(stripOf(movedBy))
        : Rebend.firstWall(role.key, run, strips);
      const key = `${role.key}:${movedBy}`;
      const part = parts.get(key) ?? { id, a: [], b: [] };
      part[role.side].push(face);
      parts.set(key, part);
    }
    const walls = [...parts.values()].sort((x, y) => x.id - y.id)
      .map(part => ({ ...originOf(origins.walls, part.id), a: sorted(part.a), b: sorted(part.b) }));
    const bends = run.steps
      .map((step, at) => ({ step, strip: stripOf(at) }))
      .sort((x, y) => x.strip.bend - y.strip.bend)
      .map(({ step, strip }) => {
        const inside = sorted(step.inside);
        const outside = sorted(step.outside);
        return {
          ...originOf(origins.bends, strip.bend),
          a: strip.insideOn === 'a' ? inside : outside,
          b: strip.insideOn === 'b' ? inside : outside,
          radius: strip.radius,
          angle: strip.frame.angle,
          kFactor: strip.kFactor,
          insideOn: strip.insideOn,
        };
      });
    return {
      walls,
      bends,
      rim: run.steps.flatMap(step => step.rim),
      order: { walls: origins.walls.map(origin => origin.restores), bends: origins.bends.map(origin => origin.restores) },
    };
  }

  /** The id the unbend's model gave the wall just beyond a strip; past every id when a bend lay beyond it. */
  private static wallBeyond(strip: FlatStrip): number {
    const wall = strip.far.find(node => node.kind === 'wall');
    return wall ? wall.id : Number.POSITIVE_INFINITY;
  }

  /** The wall a run of strips started from: the side that stayed of a strip cut from `key` that lies beyond no other such strip. */
  private static firstWall(key: string, run: StripRun, strips: FlatStrip[]): number {
    const own = run.steps
      .map((step, at) => ({ step, strip: strips[strips.length - 1 - at] }))
      .filter(({ step }) => step.from.some(role => role.kind === 'wall' && role.key === key))
      .map(({ strip }) => strip);
    const beyond = new Set(own.flatMap(strip => strip.far.filter(node => node.kind === 'wall').map(node => node.id)));
    const start = own.find(strip => strip.near?.kind === 'wall' && !beyond.has(strip.near.id));
    return start?.near ? start.near.id : Number.POSITIVE_INFINITY;
  }

  static nothingToFold(): BuildError {
    return new BuildError("There is no unbend to fold back.", "Add unbend() before it, or pass the unbend: rebend(u).");
  }

  // --- the object --------------------------------------------------------

  override getDependencies(): SceneObject[] {
    return [...new Set([...(this._unbend ? [this._unbend] : []), ...this.lookup.dependencies()])];
  }

  /**
   * A copy folds back the copy of its unbend made with it. Copied without
   * its unbend (a repeat of the rebend alone), it names the unbend this
   * rebend folds back already, and is refused as folding it back again.
   */
  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copied = this._unbend ? remap.get(this._unbend) as Unbend | undefined : undefined;
    if (this._unbend && !copied) {
      return new Rebend(this.lookup.remapped(remap), this._unbend, true);
    }
    const copy = new Rebend(this.lookup.remapped(remap), copied ?? null, this.again);
    if (copied && !this.again) {
      copied.closeWith(copy);
    }
    return copy;
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof Rebend
      && super.compareTo(other)
      && (this._unbend === null) === (other._unbend === null)
      && (this._unbend === null || this._unbend.compareTo(other._unbend!))
      && this.again === other.again
      && this.lookup.matches(other.lookup);
  }

  override getType(): string {
    return 'rebend';
  }

  serialize() {
    const rules = this.lookup.rules;
    return {
      unbend: this._unbend ? this._unbend.id : undefined,
      bendCount: this._unbend?.builtStrips().length || undefined,
      thickness: rules?.getResolved()?.thickness,
      rules: rules ? rules.serialize() : undefined,
    };
  }
}
