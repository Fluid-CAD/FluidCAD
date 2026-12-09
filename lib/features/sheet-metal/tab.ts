import { BuildError } from "../../common/build-error.js";
import type { Face } from "../../common/face.js";
import type { Solid } from "../../common/solid.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { ITab } from "../../core/interfaces.js";
import { heldBodiesOf } from "../../helpers/live-solids.js";
import { Matrix4 } from "../../math/matrix4.js";
import type { Plane } from "../../math/plane.js";
import { FaceMaker2 } from "../../oc/face-maker2.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { GeometrySceneObject } from "../2d/geometry.js";
import { Sketch } from "../2d/sketch.js";
import type { ProfileSource } from "../extrude-base.js";
import { PlaneFromObject } from "../plane-from-object.js";
import { Extruder } from "../simple-extruder.js";
import type { RulesLookup } from "./rules-lookup.js";
import type { ResolvedRules } from "./rules.js";
import { SheetMetalFeature } from "./sheet-metal-feature.js";
import { SheetModel } from "./sheet-model.js";
import type { SheetRecord, SheetSide } from "./sheet-record.js";

/**
 * The wall a tab's sketch was drawn on: the side of the sheet that face is
 * on, and whether the sketch plane looks out of the wall, as the face does,
 * or into it.
 */
export type WallUnder = { side: SheetSide; planeLooksOut: boolean };

/**
 * `tab(profile)`: a flat wall of the rules' thickness, filled from a closed
 * sketch profile. The first tab of a part is its base. A tab whose sketch
 * was drawn on a wall of a sheet metal part (`sketch(wallFace, …)`) is
 * added inside that wall's thickness, so the two merge into one wall.
 *
 * Which wall the sketch was drawn on is read from the sketch's own plane —
 * the face it names — and the sheet model of the body holding that face;
 * the tab never looks for a wall near its profile.
 */
export class Tab extends SheetMetalFeature implements ITab {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'tab';

  /** State key of the wall the sketch was drawn on, for the copies a repeat makes of the tab. */
  private static readonly WALL_KEY = 'tab-wall-under';

  private _flip = false;

  constructor(lookup: RulesLookup, profile?: ProfileSource) {
    super(lookup, profile);
  }

  protected callee(): string {
    return Tab.TOOL;
  }

  /** Puts the thickness on the other side of the sketch plane. */
  flip(): this {
    this._flip = true;
    return this;
  }

  isFlipped(): boolean {
    return this._flip;
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const rules = this.resolvedRules();
    this.requireOneProfile();
    const sketch = this.sketchOfProfile();
    const plane = this.getSourcePlane();

    const pickedFaces = p.record('Resolve picked faces', () => this.resolveRegionFaces(plane));
    if (pickedFaces !== null && pickedFaces.length === 0) {
      return;
    }
    const wall = p.record('Read the wall under the sketch', () => this.wallUnder(sketch, plane, rules, context));
    this.setState(Tab.WALL_KEY, wall);
    this.setWarnings(wall && (this._flip || this._symmetric)
      ? [`.${this._flip ? 'flip' : 'symmetric'}() has no effect: the sketch lies on a wall, and the tab is added inside that wall's thickness.`]
      : []);

    const profile = pickedFaces ?? p.record('Resolve faces', () => this.closedRegions(plane));
    const { faces, moved } = this.placedProfile(profile, plane, rules.thickness, wall);
    const extruder = new Extruder(faces, plane, this.reach(rules.thickness, wall), undefined, undefined, p);
    try {
      const solids = p.record('Extrude faces', () => extruder.extrude());
      const starts = extruder.getStartFaces();
      const ends = extruder.getEndFaces();
      // Round the thickness: the outline's faces and those of every hole.
      const rim = [...extruder.getSideFaces(), ...extruder.getInternalFaces()];
      // A tab that starts a part says which side is A: the one its sketch
      // plane is on. One drawn on a wall continues that wall's sides.
      const startSide: SheetSide = wall?.side ?? 'a';
      const record: SheetRecord = {
        walls: starts.map((start, at) => startSide === 'a' ? { a: start, b: ends[at] } : { a: ends[at], b: start }),
        bends: [],
        rim,
      };
      this.getSource()?.removeShapes(this);
      this.recordAndFuse(solids, { startFaces: starts, endFaces: ends, sideFaces: rim, internalFaces: [], capFaces: [] }, record, rules, context);
    } finally {
      // The regions made here, and their copies moved for a symmetric tab,
      // were this build's profiles only; picked regions are their sketch's.
      for (const face of moved) face.dispose();
      if (pickedFaces === null) {
        for (const face of profile) face.dispose();
      }
    }
  }

  /** The sketch the profile is, or is a statement of; anything else is refused. */
  private sketchOfProfile(): Sketch {
    const sketch = Tab.sketchOf(this._extrudable as SceneObject | null);
    if (!sketch) {
      throw new BuildError(
        "tab() takes a sketch.",
        "Draw the tab's closed outline in a sketch and pass it: tab(s).",
      );
    }
    return sketch;
  }

  /** The regions the profile encloses; a profile that has curves and encloses none is open. */
  private closedRegions(plane: Plane): Face[] {
    const edges = this.extrudable.getGeometries();
    const regions = FaceMaker2.getRegions(edges, plane, true);
    if (regions.length === 0 && edges.length > 0) {
      throw new BuildError(
        "tab() needs a closed profile.",
        "Close the sketch, or use contourFlange() for an open profile.",
      );
    }
    return regions;
  }

  /**
   * How far the profile is swept along the sketch plane's normal. On a wall
   * it runs into the wall, whichever way the plane looks; elsewhere along
   * the normal, or against it when flipped. A symmetric tab is swept the
   * whole thickness from a profile set half of it back.
   */
  private reach(thickness: number, wall: WallUnder | null): number {
    const { distance } = Tab.sweep(thickness, wall, this._flip, this._symmetric);
    return distance;
  }

  /**
   * Where a tab's material goes, as the sweep of its profile along the
   * sketch plane's normal: the signed distance, and whether it is centred
   * on the plane. The one rule the build and the preview share.
   */
  static sweep(thickness: number, wall: WallUnder | null, flip: boolean, symmetric: boolean): { distance: number; symmetric: boolean } {
    if (wall) {
      return { distance: wall.planeLooksOut ? -thickness : thickness, symmetric: false };
    }
    return { distance: flip && !symmetric ? -thickness : thickness, symmetric };
  }

  /** The profile where the sweep starts: as drawn, or half the thickness behind the plane for a symmetric tab. */
  private placedProfile(profile: Face[], plane: Plane, thickness: number, wall: WallUnder | null): { faces: Face[]; moved: Face[] } {
    if (wall || !this._symmetric) {
      return { faces: profile, moved: [] };
    }
    const back = Matrix4.fromTranslationVector(plane.normal.multiply(-thickness / 2));
    const moved = profile.map(face => ShapeOps.transform(face, back) as Face);
    return { faces: moved, moved };
  }

  /**
   * The wall the sketch was drawn on, or null for a sketch on a plane. A
   * copy made by a repeat reads its original's answer: its own sketch lies
   * on the moved plane, and the face that plane was taken from has since
   * merged with the original tab.
   */
  private wallUnder(sketch: Sketch, plane: Plane, rules: ResolvedRules, context: BuildSceneObjectContext): WallUnder | null {
    const original = this.getCloneSource();
    if (original) {
      return (original.getState(Tab.WALL_KEY) as WallUnder | null | undefined) ?? null;
    }
    return Tab.wallUnderSketch(sketch, plane, rules.thickness, context.getSceneObjects());
  }

  /** The wall this tab found under its sketch when it last built; undefined for a tab that has not built. */
  builtWallUnder(): WallUnder | null | undefined {
    return this.getState(Tab.WALL_KEY);
  }

  /** The sketch a tab's profile is, or is a statement of; null for anything else. */
  static sketchOf(profile: SceneObject | null): Sketch | null {
    return profile instanceof Sketch ? profile : profile instanceof GeometrySceneObject ? profile.sketch : null;
  }

  /**
   * The wall `sketch` was drawn on, read from the face its plane names and
   * the sheet model of the body holding that face among `sceneObjects`;
   * null for a sketch on a plane, or on a face of a surface. A face of a
   * body no sheet metal tool built, a face that is no wall, and a wall of
   * another thickness than `thickness` are refused.
   */
  static wallUnderSketch(sketch: Sketch, plane: Plane, thickness: number, sceneObjects: SceneObject[]): WallUnder | null {
    const face = sketch.planeObj instanceof PlaneFromObject ? sketch.planeObj.getFaceUnder() : null;
    if (!face) {
      return null;
    }
    const bodies = heldBodiesOf(sceneObjects).map(held => held.body);
    const body = bodies.find(candidate => candidate.getSubShapes('face').some(own => own.isSame(face)));
    if (!body) {
      throw new BuildError(
        "tab: the face its sketch was drawn on is no longer in the part.",
        "Draw the sketch after the features that change that face.",
      );
    }
    if (!body.isSolid()) {
      return null;
    }
    const model = SheetModel.of(body as Solid, sceneObjects);
    if (SheetModel.isFailure(model)) {
      throw new BuildError(model.message, model.hint);
    }
    const own = (body as Solid).getFace(face.getShape())!;
    const found = SheetModel.wallAtFace(model, own);
    if (SheetModel.isFailure(found)) {
      throw new BuildError("A tab must be drawn on a flat wall.", found.message);
    }
    if (model.thickness !== thickness) {
      const unit = sketch.getAuthoredUnit();
      throw new BuildError(
        `This wall was built ${model.thickness} ${unit} thick; these rules say ${thickness} ${unit}.`,
        "Pass the wall's rules with .rules().",
      );
    }
    return {
      side: found.facesA.includes(own) ? 'a' : 'b',
      planeLooksOut: plane.normal.dot(own.calculateNormal()) > 0,
    };
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new Tab(this.remappedLookup(remap), this.remappedProfile(remap)).syncWith(this);
    copy._flip = this._flip;
    return copy;
  }

  override compareTo(other: Tab): boolean {
    return other instanceof Tab && super.compareTo(other) && this._flip === other._flip;
  }

  override getType(): string {
    return 'tab';
  }

  serialize() {
    return {
      extrudable: this.getSource()?.serialize(),
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      symmetric: this._symmetric || undefined,
      flip: this._flip || undefined,
      onWall: this.getState(Tab.WALL_KEY) ? true : undefined,
      ...this.serializeRules(),
      ...this.serializePickFields(),
    };
  }
}
