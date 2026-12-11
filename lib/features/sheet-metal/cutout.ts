import { BuildError } from "../../common/build-error.js";
import type { BucketDef, SubShapeKind } from "../../common/bucket-defs.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { Solid } from "../../common/solid.js";
import type { Wire } from "../../common/wire.js";
import type { ICutout } from "../../core/interfaces.js";
import type { HeldSolid } from "../../helpers/live-solids.js";
import { cutWithSceneObjects } from "../../helpers/scene-helpers.js";
import type { Plane } from "../../math/plane.js";
import { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { FaceMaker2 } from "../../oc/face-maker2.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { CutoutOps, type CutoutExtent, type CutoutSlab } from "../../oc/sheet-metal/cutout-ops.js";
import type { Sketch } from "../2d/sketch.js";
import { ExtrudeBase, type ProfileSource, type SolidOnlyCall } from "../extrude-base.js";
import { WrittenCalls } from "../written-calls.js";
import { SheetModel, type Wall } from "./sheet-model.js";
import { Tab } from "./tab.js";

/** Which walls along the projection a cut-out goes through: every one, or only the one nearest the sketch. */
export type CutoutThrough = 'all' | 'first';

/** A solid in the cut-out's reach, with the sheet model read from it. */
export type CutoutSheet = { solid: Solid; model: SheetModel };

/** What a cut-out removes: per solid, the tools that cut it, and whether the sketch is tilted to any wall it cuts. */
export type CutoutTools = { cuts: { solid: Solid; tools: Shape[] }[]; tilted: boolean };

/** One wall a region's projection meets, with the tool that would cut it. */
type WallHit = { solid: Solid; model: SheetModel; wall: Wall; tool: Shape[]; distance: number; behind: boolean; tilted: boolean };

/**
 * `cutout(profile)`: a closed sketch profile cut through the walls of a
 * sheet metal part square to the sheet, wherever the sketch is drawn. The
 * profile is projected along its sketch's normal onto each wall it meets,
 * and the footprint is cut through that wall along the wall's own normal —
 * as a laser or a punch cuts it in the flat. A sketch drawn on a wall cuts
 * what `extrude(…).remove()` through that wall would.
 *
 * Which faces are walls, and which are bends, is read from the sheet model:
 * the profile meets a wall where its projection lands on one of the wall's
 * two faces, and crosses a bend where its cut would reach a bend's faces.
 * A cut-out adds no wall and no bend; the walls it cuts keep their record
 * through the cut's history, as for any cut.
 */
export class Cutout extends ExtrudeBase implements ICutout {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'cutout';

  static readonly EXTENTS: readonly CutoutExtent[] = ['union', 'near', 'far', 'middle'];
  static readonly THROUGHS: readonly CutoutThrough[] = ['all', 'first'];

  /**
   * The way round a bend the refusal points to. The one place to change
   * when unbend() and rebend() exist: "Cut it with unbend() … rebend(), or
   * draw it on the flat wall only."
   */
  static readonly ACROSS_BEND_HINT = "Draw it on the flat wall only, or cut across the bend with extrude(…).remove().";

  /** The chained calls of an extrude no cut-out has a use for: it goes through the sheet, square to it, and only removes. */
  private static readonly REFUSED_CALLS: readonly SolidOnlyCall[] = ['thin', 'draft', 'endOffset', 'drill', 'region', 'add', 'remove'];

  /** State key: whether the sketch was tilted to a wall the cut-out went through, for the dialog's Extent row. */
  private static readonly TILTED_KEY = 'cutout-tilted';

  private _extent: CutoutExtent = 'union';
  private _through: CutoutThrough = 'all';

  constructor(profile?: ProfileSource) {
    super(profile);
    // Set, not called: `.remove()` is a call the statement may not write.
    this._operationMode = 'remove';
  }

  extent(extent: CutoutExtent): this {
    this._extent = extent;
    return this;
  }

  through(through: CutoutThrough): this {
    this._through = through;
    return this;
  }

  getExtent(): CutoutExtent {
    return this._extent;
  }

  getThrough(): CutoutThrough {
    return this._through;
  }

  override validate(): void {
    const tool = Cutout.TOOL;
    WrittenCalls.refuse(this.solidCalls(), Cutout.REFUSED_CALLS, call => call === 'add' || call === 'remove'
      ? new BuildError(`${tool}: .${call}() does not apply.`, "Take it out: a cut-out always removes material.")
      : new BuildError(`${tool}: .${call}() does not apply.`, "Take it out: a cut-out goes through the sheet, square to it."));
    if (this._operationMode === 'new') {
      throw new BuildError(`${tool}: .new() does not apply.`, "Take it out: a cut-out removes material from the parts it meets.");
    }
    if (this._symmetric) {
      throw new BuildError(`${tool}: .symmetric() does not apply.`, "Take it out: a cut-out reaches the walls on both sides of its sketch.");
    }
    Cutout.oneOf(this._extent, Cutout.EXTENTS, 'an extent', '.extent');
    Cutout.oneOf(this._through, Cutout.THROUGHS, 'a choice of walls', '.through');
  }

  private static oneOf<T extends string>(value: T, allowed: readonly T[], what: string, call: string): void {
    if (!allowed.includes(value)) {
      throw new BuildError(
        `${Cutout.TOOL}: "${String(value)}" is not ${what}.`,
        `Use one of ${allowed.map(name => `"${name}"`).join(', ')}: ${call}("${allowed[0]}").`,
      );
    }
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    this.requireOneProfile();
    Cutout.sketchOfProfile(this._extrudable as SceneObject | null);
    const plane = this.getSourcePlane();
    const regions = p.record('Resolve faces', () => Cutout.closedRegions(this.extrudable.getGeometries(), plane));
    if (regions.length === 0) {
      return;
    }
    const sceneObjects = context.getSceneObjects();
    let made: CutoutTools | null = null;
    try {
      const held = this.resolveFusionStock(sceneObjects);
      const sheets = Cutout.sheetsOf(held.map(entry => entry.solid), sceneObjects);
      made = p.record('Project the profile', () => Cutout.tools(regions, plane.normal, sheets, this._extent, this._through));
      this.setState(Cutout.TILTED_KEY, made.tilted);
      const stock: HeldSolid[] = made.cuts.map(cut => held.find(entry => entry.solid === cut.solid)!);
      const tools = made.cuts.flatMap(cut => cut.tools);
      this.getSource()?.removeShapes(this);
      p.record('Cut', () => cutWithSceneObjects(stock, tools, null, 0, this, { recordHistoryFor: this }));
      // The faces the cut laid bare round each hole are the cut-out's new rim.
      this.setState('side-faces', this.getState('internal-faces') ?? []);
      this.setState('side-edges', this.getState('section-edges') ?? []);
    } finally {
      for (const tool of made?.cuts.flatMap(cut => cut.tools) ?? []) tool.dispose();
      for (const region of regions) region.dispose();
    }
  }

  /** The sketch the profile is, or is a statement of; anything else is refused. */
  static sketchOfProfile(profile: SceneObject | null): Sketch {
    const sketch = Tab.sketchOf(profile);
    if (!sketch) {
      throw new BuildError("cutout() takes a sketch.", "Draw the outline to cut in a sketch and pass it: cutout(s).");
    }
    return sketch;
  }

  /** The regions a profile's curves enclose; curves that enclose none are an open profile. The caller owns the faces. */
  static closedRegions(edges: (Edge | Wire)[], plane: Plane): Face[] {
    const regions = FaceMaker2.getRegions(edges, plane, true);
    if (regions.length === 0 && edges.length > 0) {
      throw new BuildError("cutout() needs a closed profile.", "Close the outline: a cut-out removes the area it encloses.");
    }
    return regions;
  }

  /** The solids of `solids` sheet metal tools built, each with its sheet model; the others are out of a cut-out's reach. */
  static sheetsOf(solids: Shape[], scene: SceneObject[] | { getAllSceneObjects(): SceneObject[] }): CutoutSheet[] {
    const sheets: CutoutSheet[] = [];
    for (const solid of solids) {
      if (!solid.isSolid()) {
        continue;
      }
      const model = SheetModel.of(solid as Solid, scene);
      if (!SheetModel.isFailure(model)) {
        sheets.push({ solid: solid as Solid, model });
      }
    }
    return sheets;
  }

  /**
   * What a cut-out of `regions` (faces on a sketch plane whose normal is
   * `direction`) removes from `sheets`: each region projected along the
   * direction, both ways, onto every wall it meets — or, `through` the
   * first, the wall nearest the sketch — and cut through it square to the
   * sheet by the footprint `extent` keeps. The build and the preview share
   * it, refusals and all: a profile that meets no wall, and a cut that
   * would reach a bend, are refused. The caller owns the tools.
   */
  static tools(regions: Face[], direction: Vector3d, sheets: CutoutSheet[], extent: CutoutExtent, through: CutoutThrough): CutoutTools {
    const d = direction.normalize();
    const kept: WallHit[] = [];
    try {
      for (const region of regions) {
        const hits = Cutout.hitsOf(region, d, sheets, extent);
        if (through === 'first' && hits.length > 1) {
          // The nearest along the projection; between two as near, the one
          // behind the sketch, where an extrude's cut would go.
          hits.sort((one, other) => one.distance - other.distance || Number(other.behind) - Number(one.behind));
          for (const hit of hits.splice(1)) hit.tool.forEach(tool => tool.dispose());
        }
        kept.push(...hits);
      }
      if (kept.length === 0) {
        if (Cutout.liesOnBend(regions, d, sheets)) {
          throw new BuildError("The cut-out crosses a bend.", Cutout.ACROSS_BEND_HINT);
        }
        throw new BuildError(
          "The profile does not meet a sheet metal part.",
          "Draw it over a wall of the part: the profile is projected along its sketch's normal.",
        );
      }
      for (const hit of kept) {
        const bendFaces = hit.model.bends.flatMap(bend => [...bend.facesA, ...bend.facesB]);
        if (CutoutOps.overlapArea(hit.tool, bendFaces) > CutoutOps.touchArea()) {
          throw new BuildError("The cut-out crosses a bend.", Cutout.ACROSS_BEND_HINT);
        }
      }
      const cuts: CutoutTools['cuts'] = [];
      for (const hit of kept) {
        const cut = cuts.find(entry => entry.solid === hit.solid);
        if (cut) {
          cut.tools.push(...hit.tool);
        } else {
          cuts.push({ solid: hit.solid, tools: [...hit.tool] });
        }
      }
      return { cuts, tilted: kept.some(hit => hit.tilted) };
    } catch (error) {
      for (const hit of kept) hit.tool.forEach(tool => tool.dispose());
      throw error;
    }
  }

  /**
   * Whether a profile that meets no wall lands on a bend: whether a
   * straight cut of a region along `d`, both ways past every sheet, would
   * reach a bend's faces.
   */
  private static liesOnBend(regions: Face[], d: Vector3d, sheets: CutoutSheet[]): boolean {
    const bendFaces = sheets.flatMap(({ model }) => model.bends.flatMap(bend => [...bend.facesA, ...bend.facesB]));
    if (bendFaces.length === 0) {
      return false;
    }
    const corners = sheets.flatMap(({ solid }) => {
      const box = ShapeOps.getBoundingBox(solid);
      return [box.minX, box.maxX].flatMap(x => [box.minY, box.maxY].flatMap(y => [box.minZ, box.maxZ].map(z => new Point(x, y, z))));
    });
    return regions.some(region => {
      // Past the farthest corner of every sheet, whatever the region's size.
      const box = region.getBoundingBox();
      const size = new Point(box.minX, box.minY, box.minZ).distanceTo(new Point(box.maxX, box.maxY, box.maxZ));
      const centre = region.center();
      const reach = Math.max(...corners.map(corner => centre.distanceTo(corner))) + size + 1;
      const straight = CutoutOps.straightTool(region, d, reach);
      try {
        return CutoutOps.overlapArea([straight], bendFaces) > CutoutOps.touchArea();
      } finally {
        straight.dispose();
      }
    });
  }

  /**
   * The walls `region`'s projection along `d` meets, each with the tool
   * that cuts the footprint `extent` keeps through it. A wall the
   * direction runs along has no footprint and is never met. The caller
   * owns the tools.
   */
  private static hitsOf(region: Face, d: Vector3d, sheets: CutoutSheet[], extent: CutoutExtent): WallHit[] {
    const centre = region.center();
    const hits: WallHit[] = [];
    try {
      for (const { solid, model } of sheets) {
        for (const wall of model.walls) {
          if (!wall.plane) {
            continue;
          }
          const along = d.dot(wall.plane.normal);
          if (Math.abs(along) < CutoutOps.EDGE_ON) {
            continue;
          }
          const slab: CutoutSlab = { mid: wall.plane.offset(-model.thickness / 2), thickness: model.thickness };
          const parallel = CutoutOps.landsAlike(d, slab);
          const hit = Cutout.hitOf(region, centre, d, slab, wall, extent, parallel);
          if (hit) {
            hits.push({ solid, model, wall, ...hit, tilted: !parallel });
          }
        }
      }
      return hits;
    } catch (error) {
      for (const hit of hits) hit.tool.forEach(tool => tool.dispose());
      throw error;
    }
  }

  /**
   * Whether `region` meets `wall`: whether a straight cut along `d` would
   * touch one of the wall's faces. If it does, the tool that cuts the
   * footprint `extent` keeps through the wall's slab, how far along `d` the
   * wall's mid layer is from the region's centre, and whether it lies
   * behind the sketch.
   */
  private static hitOf(region: Face, centre: Point, d: Vector3d, slab: CutoutSlab, wall: Wall, extent: CutoutExtent, parallel: boolean):
    { tool: Shape[]; distance: number; behind: boolean } | null {
    const n = slab.mid.normal;
    const mid = CutoutOps.footprint(region, d, slab.mid, parallel);
    const scratch: Shape[] = [mid];
    try {
      const shift = CutoutOps.halfShift(d, slab);
      const union = CutoutOps.extentFaces(mid, shift, 'union', 1);
      scratch.push(...union);
      const reach = CutoutOps.tool(union, slab);
      if (CutoutOps.overlapArea(reach, [...wall.facesA, ...wall.facesB]) <= CutoutOps.touchArea()) {
        scratch.push(...reach);
        return null;
      }
      // Along `d` from the centre to the layer `s` out of the mid-plane.
      const tau = (s: number) => centre.vectorTo(slab.mid.origin.add(n.multiply(s))).dot(n) / d.dot(n);
      const placed = { distance: Math.abs(tau(0)), behind: tau(0) < 0 };
      if (extent === 'union') {
        return { tool: reach, ...placed };
      }
      scratch.push(...reach);
      const half = slab.thickness / 2;
      const nearSign: 1 | -1 = Math.abs(tau(half)) <= Math.abs(tau(-half)) ? 1 : -1;
      const faces = CutoutOps.extentFaces(mid, shift, extent, nearSign);
      scratch.push(...faces);
      return { tool: CutoutOps.tool(faces, slab), ...placed };
    } finally {
      scratch.forEach(shape => shape.dispose());
    }
  }

  /** Whether the sketch was tilted to a wall the cut-out went through; undefined before it has built. */
  builtTilted(): boolean | undefined {
    return this.getState(Cutout.TILTED_KEY);
  }

  /** A cut-out's picks are named by its own accessors: the faces round its holes, and their edges. */
  override bucketDefs(kind: SubShapeKind): BucketDef[] {
    return super.bucketDefs(kind).filter(def => def.key === (kind === 'edge' ? 'side-edges' : 'side-faces'));
  }

  override getDependencies(): SceneObject[] {
    return this.getSourceDependencies();
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new Cutout(this.remappedProfile(remap)).syncWith(this);
    copy._extent = this._extent;
    copy._through = this._through;
    return copy;
  }

  override compareTo(other: Cutout): boolean {
    return other instanceof Cutout
      && super.compareTo(other)
      && this.sameProfile(other)
      && this._extent === other._extent
      && this._through === other._through;
  }

  override getType(): string {
    return 'cutout';
  }

  /** "Cut-out", as the menu names it and its timeline rows are named ("Cut-out 1"). */
  override getDisplayType(): string {
    return 'Cut-out';
  }

  serialize() {
    return {
      extrudable: this.getSource()?.serialize(),
      extent: this._extent !== 'union' ? this._extent : undefined,
      through: this._through !== 'all' ? this._through : undefined,
      tilted: this.getState(Cutout.TILTED_KEY) ? true : undefined,
    };
  }
}
