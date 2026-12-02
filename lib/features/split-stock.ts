import type { TopoDS_Face } from "ocjs-fluidcad";
import { SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import type { Shape } from "../common/shape.js";
import type { Face } from "../common/face.js";
import type { BodyShape } from "../common/body-shape.js";
import { FaceOperand } from "../helpers/face-operand.js";
import { liveOperandShapes, type HeldBody, type HeldSolid, type LiveSolidOptions } from "../helpers/live-solids.js";

/**
 * What a split divides: solids, each cut into the pieces either side of the
 * cut (`solid`), or faces — of solids or of surfaces — divided along the cut
 * (`face`). The targets decide which.
 */
export type SplitMode = 'solid' | 'face';

/**
 * A body a split works on, with its holder and the name its refusals give
 * it. In face mode, `faces` are the faces of it the split divides and
 * `whole` says they are every face of it; in solid mode the body is cut
 * whole (`faces` null).
 */
export type StockBody = {
  holder: SceneObject;
  shape: Shape;
  name: string;
  faces: Face[] | null;
  whole: boolean;
};

/** A target of a split as its reader takes it: an object, or a face picked on its own (the preview's picks). */
export type SplitTarget = SceneObject | Face;

/**
 * How a split reads its targets, at build time and in its preview alike:
 *
 * | The targets hold | Mode | The bodies |
 * |---|---|---|
 * | nothing (no target) | `solid` | every solid in scope |
 * | solids (the features that built them) | `solid` | those solids, wherever the features since left them |
 * | faces — a face selection, a surface (all of its faces), picked faces | `face` | the bodies in scope owning those faces, each with the faces of it named |
 *
 * Solids with faces or surfaces in one split are refused, and so is a
 * target holding neither (a curve).
 */
export class SplitStock {
  /** The name a refusal gives a body of target `index` (0-based), or of the solids in scope when the statement names no target. */
  static nameOf(index: number | null): string {
    return index === null ? 'a solid in scope' : `target ${index + 1}`;
  }

  /** The bodies of a split naming no target: every solid in scope, as its holders hold them. */
  static inScope(solids: readonly HeldSolid[]): StockBody[] {
    return solids.map(({ holder, solid }) => ({ holder, shape: solid, name: SplitStock.nameOf(null), faces: null, whole: true }));
  }

  /**
   * The mode and the bodies `targets` stand for (see the class table), each
   * body once, in target order. `scope` holds the bodies a face is matched
   * against, as `FaceOperand` reads them; `options` read the targets and the
   * scope as of an earlier point.
   */
  static read(
    targets: readonly SplitTarget[],
    scope: SceneObject[],
    options?: LiveSolidOptions,
  ): { mode: SplitMode; bodies: StockBody[] } {
    const kinds = targets.map((target, i) => SplitStock.kindOf(target, i, options));
    const mode: SplitMode = kinds.includes('face') ? 'face' : 'solid';
    if (mode === 'face' && kinds.includes('solid')) {
      throw SplitStock.mixRefusal();
    }
    return { mode, bodies: mode === 'solid' ? SplitStock.solids(targets as SceneObject[], options) : SplitStock.faces(targets, scope, options) };
  }

  /** The refusal of solids and faces or surfaces among one split's targets. */
  static mixRefusal(): BuildError {
    return new BuildError(
      "split: the targets mix solids with faces or surfaces.",
      "A split cuts solids, or divides faces: split the solids and the faces in two split() statements.",
    );
  }

  /** Whether a target stands for solids or for faces; a target holding neither is refused. */
  private static kindOf(target: SplitTarget, index: number, options?: LiveSolidOptions): SplitMode {
    if (SplitStock.isFace(target)) {
      return 'face';
    }
    const shapes = liveOperandShapes(target, undefined, undefined, options).map(entry => entry.shape);
    if (shapes.some(shape => shape.isSheet() || shape.isFace())) {
      return shapes.some(shape => shape.isSolid()) ? SplitStock.mixedTarget(index) : 'face';
    }
    if (shapes.some(shape => shape.isSolid())) {
      return 'solid';
    }
    throw new BuildError(
      `split: ${SplitStock.nameOf(index)} holds no solid, surface or face.`,
      "Name the solids to cut, or the faces or surfaces to divide.",
    );
  }

  /** A target holding solids and surfaces at once (a container of both) is the mix refusal, for that target alone. */
  private static mixedTarget(index: number): never {
    throw new BuildError(
      `split: ${SplitStock.nameOf(index)} holds solids and surfaces together.`,
      "Name the solids and the surfaces in two split() statements.",
    );
  }

  /** The solids the targets hold, each once, wherever the features since left them. */
  private static solids(targets: readonly SceneObject[], options?: LiveSolidOptions): StockBody[] {
    const out: StockBody[] = [];
    const seen = new Set<Shape>();
    targets.forEach((target, i) => {
      for (const { holder, shape } of liveOperandShapes(target, { excludeMeta: false }, undefined, options)) {
        if (shape.isSolid() && !seen.has(shape)) {
          seen.add(shape);
          out.push({ holder, shape, name: SplitStock.nameOf(i), faces: null, whole: true });
        }
      }
    });
    return out;
  }

  /**
   * The faces the targets name, grouped by the body in scope owning each:
   * a selection's faces, a surface's every face, a picked face. A face no
   * body in scope owns is refused, as a surface tool refuses it.
   */
  private static faces(targets: readonly SplitTarget[], scope: SceneObject[], options?: LiveSolidOptions): StockBody[] {
    let inScope: HeldBody[] | null = null;
    const ownerOf = (face: Face): HeldBody | null => {
      inScope ??= FaceOperand.bodiesIn(scope, options);
      return inScope.find(({ body }) => (body as BodyShape).hasFace(face.getShape() as TopoDS_Face)) ?? null;
    };
    const groups = new Map<Shape, StockBody>();
    targets.forEach((target, i) => {
      const name = SplitStock.nameOf(i);
      const held = SplitStock.isFace(target)
        ? [{ face: target, ...SplitStock.owned(ownerOf(target)) }]
        : FaceOperand.faces(target, scope, `split: ${name}`, options);
      for (const { face, body, holder } of held) {
        if (!body || !holder) {
          throw new BuildError(
            `split: no solid or surface in scope holds a face of ${name}.`,
            "Name faces of a body that exists at this point — a body a later feature builds, or one in another part, is not in scope here.",
          );
        }
        let group = groups.get(body);
        if (!group) {
          group = { holder, shape: body, name, faces: [], whole: false };
          groups.set(body, group);
        }
        if (!group.faces!.some(named => named.getShape().IsSame(face.getShape()))) {
          group.faces!.push(face);
        }
      }
    });
    return [...groups.values()].map(group => ({ ...group, whole: group.faces!.length === (group.shape as BodyShape).getFaces().length }));
  }

  private static owned(owner: HeldBody | null): { body: BodyShape | null; holder: SceneObject | null } {
    return owner ? { body: owner.body as BodyShape, holder: owner.holder } : { body: null, holder: null };
  }

  private static isFace(target: SplitTarget): target is Face {
    return !(target instanceof SceneObject);
  }
}
