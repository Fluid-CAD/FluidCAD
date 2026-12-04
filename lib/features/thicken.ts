import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Operands } from "../common/operands.js";
import { requireShapes } from "../common/operand-check.js";
import { Sheet } from "../common/sheet.js";
import type { Shape } from "../common/shape.js";
import { FaceOperand, type BodyFaces } from "../helpers/face-operand.js";
import { cutWithSceneObjects, type FuseRefusal } from "../helpers/scene-helpers.js";
import { BooleanOps } from "../oc/boolean-ops.js";
import { FuseAttribution, type FuseHistory } from "../oc/fuse-attribution.js";
import { SheetOps } from "../oc/sheet-ops.js";
import { ThickenOps, type ThickenResult } from "../oc/thicken-ops.js";
import { IThicken } from "../core/interfaces.js";
import { ClassifiedFaces, ExtrudeBase, type SolidOnlyCall } from "./extrude-base.js";
import { disposeBuildTemporaries } from "./build-temporaries.js";
import { WrittenCalls } from "./written-calls.js";

/**
 * A sheet a thicken builds on: a whole surface its argument names, with the
 * object holding it, which the thicken consumes; or a copy of some faces —
 * of a solid, or of part of a surface — whose object is null, which the
 * build makes and frees.
 */
export type ThickenSheet = { sheet: Sheet; holder: SceneObject | null };

/**
 * `thicken(thickness, surfaces)`: gives surfaces, or faces of a solid, a
 * thickness, making a solid that is added to the model (`.add()`, the
 * default), cut out of it (`.remove()`) or kept apart (`.new()`), as an
 * extrude's is. Positive goes the way the faces' normals point — for a
 * face of a solid, out of the material — negative the other way, and
 * `.symmetric()` half to each side.
 *
 * A whole surface is consumed: the solid stands in for it, and a variable
 * naming the surface reaches the solid. Faces of a solid, or some faces of
 * a surface, are left as they are; the solid is built on a copy of them.
 */
export class Thicken extends ExtrudeBase implements IThicken {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'thicken';

  /** The chained calls of a profile's solid that a thickened surface has no use for. */
  private static readonly REFUSED_CALLS: readonly SolidOnlyCall[] = [...WrittenCalls.SHAPING, 'endOffset'];

  private readonly surfaces: SceneObject[];

  constructor(public thickness: number, surfaces: SceneObject[]) {
    super();
    this.surfaces = [...surfaces];
  }

  /** The surfaces argument, in the order written. */
  get surfaceOperands(): readonly SceneObject[] {
    return this.surfaces;
  }

  override validate(): void {
    WrittenCalls.refuse(this.solidCalls(), Thicken.REFUSED_CALLS, call => new BuildError(
      `${Thicken.TOOL}: .${call}() does not apply.`,
      `Take .${call}() out.`,
    ));
    for (const operand of this.surfaces) {
      requireShapes(operand, "surfaces", Thicken.TOOL);
    }
  }

  build(context: BuildSceneObjectContext) {
    const p = context.getProfiler();
    const groups = p.record('Read the surfaces', () => FaceOperand.byBody(this.surfaces, context.getSceneObjects(), Thicken.TOOL));
    if (groups.length === 0) {
      throw new BuildError(
        `${Thicken.TOOL}: the surfaces argument holds no faces.`,
        `Give a surface, or a selection of faces that matches some.`,
      );
    }
    const sheets = Thicken.sheetsOf(groups);
    const copies = sheets.filter(({ holder }) => holder === null).map(({ sheet }) => sheet);
    let results: ThickenResult[];
    try {
      results = p.record('Thicken', () => Thicken.thickenAll(sheets.map(({ sheet }) => sheet), this.thickness, this._symmetric));
    } catch (error) {
      for (const copy of copies) copy.dispose();
      throw error;
    }

    const solids = results.map(result => result.solid);
    const classified: ClassifiedFaces = {
      startFaces: results.flatMap(result => result.startFaces),
      endFaces: results.flatMap(result => result.endFaces),
      sideFaces: results.flatMap(result => result.sideFaces),
      internalFaces: [],
      capFaces: [],
    };
    try {
      if (this._operationMode === 'remove') {
        const stock = this.resolveFusionStock(context.getSceneObjects());
        cutWithSceneObjects(stock, solids, null, 0, this, { recordHistoryFor: this });
        this.consumeSurfaces(sheets, results);
      } else {
        // The surfaces are taken once the fuse is through: a fuse it refuses
        // leaves them on screen as they were.
        this.finalizeAndFuse(solids, classified, context, { refuse: this.touchingRefusal(solids) });
        this.consumeSurfaces(sheets, results);
        this.carryColors(sheets, results);
      }
      this.setFinalShapes(this.getShapes());
    } finally {
      disposeBuildTemporaries(this, [
        ...solids, ...classified.startFaces, ...classified.endFaces, ...classified.sideFaces, ...copies,
      ]);
    }
  }

  /**
   * The sheets the argument's faces make, read by body
   * (`FaceOperand.byBody`): a whole surface is thickened itself, with the
   * object holding it; the faces of a solid, or some faces of a surface,
   * give a copy of them, one sheet per connected set. A whole solid is
   * refused: its faces close on themselves, with no rim to thicken from.
   */
  static sheetsOf(groups: BodyFaces[]): ThickenSheet[] {
    const sheets: ThickenSheet[] = [];
    try {
      for (const { body, holder, faces, whole } of groups) {
        if (whole && body instanceof Sheet) {
          sheets.push({ sheet: body, holder });
          continue;
        }
        if (whole) {
          throw new BuildError(
            `${Thicken.TOOL}: a whole solid has no open rim to thicken from.`,
            `Give some of its faces, for example b.sideFaces(), or a surface.`,
          );
        }
        for (const connected of SheetOps.fromFaces(faces)) {
          sheets.push({ sheet: SheetOps.copy(connected), holder: null });
          connected.dispose();
        }
      }
      return sheets;
    } catch (error) {
      for (const { sheet, holder } of sheets) {
        if (holder === null) sheet.dispose();
      }
      throw error;
    }
  }

  /**
   * Each sheet thickened (`ThickenOps.thicken`), in order. A refusal of one
   * frees the solids already made for the others and is thrown as it is.
   */
  static thickenAll(sheets: Sheet[], thickness: number, symmetric: boolean): ThickenResult[] {
    const results: ThickenResult[] = [];
    try {
      for (const sheet of sheets) {
        results.push(ThickenOps.thicken(sheet, thickness, symmetric));
      }
      return results;
    } catch (error) {
      for (const result of results) result.solid.dispose();
      throw error;
    }
  }

  /**
   * The refusal of an addition whose solids the fuse could not join: two
   * surfaces that meet at a sharp edge and, thickened to the side away from
   * it, only touch along that edge, which the fuse hands back as two solids
   * sharing it. Read from what the fuse made, so surfaces apart stay one
   * solid each and surfaces meeting smoothly, which the fuse joins across
   * their shared wall, are let through. One solid has nothing to meet.
   */
  private touchingRefusal(pieces: Shape[]): FuseRefusal | undefined {
    if (pieces.length < 2) {
      return undefined;
    }
    return (result, maker) => Thicken.touchingRefusalOf(result, maker, pieces, this.thickness);
  }

  /**
   * The refusal the build would give of adding `pieces`, thickened by
   * `thickness`, to `stock` (see {@link touchingRefusal}), read from their
   * fuse as the build reads it — for the preview, which draws the pieces
   * without fusing them. Null when they join, or stand apart.
   */
  static refusalOfAdding(stock: Shape[], pieces: Shape[], thickness: number): BuildError | null {
    if (pieces.length < 2) {
      return null;
    }
    const { result, maker, dispose } = BooleanOps.fuseStockAndTools(stock, pieces);
    try {
      return Thicken.touchingRefusalOf(result, maker, pieces, thickness);
    } finally {
      for (const shape of result) shape.dispose();
      dispose();
    }
  }

  /** The refusal of `result`, a fuse that took `pieces`, when two of them only touch in it: see {@link touchingRefusal}. */
  private static touchingRefusalOf(
    result: readonly Shape[],
    maker: FuseHistory,
    pieces: readonly Shape[],
    thickness: number,
  ): BuildError | null {
    const attribution = new FuseAttribution(result, maker);
    try {
      if (!attribution.touchingApart(pieces)) {
        return null;
      }
    } finally {
      attribution.delete();
    }
    const outward = thickness > 0;
    return new BuildError(
      `${Thicken.TOOL}: the surfaces meet at a sharp edge; thickened ${outward ? 'outward' : 'inward'} they only touch along it.`,
      `Thicken toward the ${outward ? 'inside (a negative thickness)' : 'outside (a positive thickness)'}, or thicken each surface in its own statement.`,
    );
  }

  /**
   * Takes what the statement read: a selection's highlight goes, and each
   * whole surface leaves its holder for what the thicken made of it — its
   * own solid when kept apart, the body it was fused into when added,
   * nothing when cut away. A solid whose faces were read is left as it is.
   */
  private consumeSurfaces(sheets: ThickenSheet[], results: ThickenResult[]): void {
    for (const operand of this.surfaces) {
      if (!operand.getShapes().some(shape => shape.isBody())) {
        operand.removeShapes(this);
      }
    }
    sheets.forEach(({ sheet, holder }, i) => {
      holder?.removeShape(sheet, this, this.successorsOf(results[i]));
    });
  }

  /**
   * What a consumed surface became, as its removal records it: none for a
   * cut, its own solid kept apart, and — left unsaid for an addition — every
   * body this statement holds, which is where a fused solid went.
   */
  private successorsOf(result: ThickenResult): Shape[] | undefined {
    if (this._operationMode === 'remove') {
      return [];
    }
    return this._operationMode === 'new' ? [result.solid] : undefined;
  }

  /**
   * The colours painted on a whole surface, carried onto its solid's start
   * faces — the surface's own faces — when the solid stands as it was
   * built. A fused solid is a new body, and a symmetric one starts off the
   * surface: neither keeps them.
   */
  private carryColors(sheets: ThickenSheet[], results: ThickenResult[]): void {
    if (this._symmetric) {
      return;
    }
    sheets.forEach(({ sheet, holder }, i) => {
      if (holder && this.getAddedShapes().includes(results[i].solid)) {
        this.carryFaceColors(holder, sheet, results[i].solid);
      }
    });
  }

  override getDependencies(): SceneObject[] {
    return [...this.surfaces];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    return new Thicken(this.thickness, Operands.remap(this.surfaces, remap)).syncWith(this);
  }

  compareTo(other: Thicken): boolean {
    if (!(other instanceof Thicken) || !super.compareTo(other)) {
      return false;
    }
    return this.thickness === other.thickness && Operands.same(this.surfaces, other.surfaces);
  }

  getType(): string {
    return 'thicken';
  }

  serialize() {
    const scope = this.scopeObjects();
    return {
      thickness: this.thickness,
      surfaces: Operands.serialize(this.surfaces),
      symmetric: this._symmetric || undefined,
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      scope: scope.length > 0 ? Operands.serialize(scope) : undefined,
    };
  }
}
