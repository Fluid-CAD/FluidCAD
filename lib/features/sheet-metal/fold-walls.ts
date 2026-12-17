import type { BucketDef } from "../../common/bucket-defs.js";
import { BuildError } from "../../common/build-error.js";
import type { Face } from "../../common/face.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import { SubShapeLineage } from "../../helpers/sub-shape-lineage.js";
import { FaceOps } from "../../oc/face-ops.js";
import { mmTol } from "../../units/tolerance.js";
import { LazySelectionSceneObject } from "../lazy-scene-object.js";

/** The walls a fold leaves of the wall its line is on: the side that stays, a jog's wall between its bends, the side that moves. */
export type FoldWallName = 'fixed' | 'middle' | 'far';

/** A wall's two skins as its fold recorded them: on the side of the sheet the line was drawn on, and on the other. */
export type FoldWallSkins = { onLine: Face[]; onOther: Face[] };

/** One wall of a fold: which it is, and — for a bend of several lines — which line's. */
export type FoldWallRecord = { wall: FoldWallName; line?: number; skins: FoldWallSkins };

/** A wall accessor a refusal can name: the fold that answers it and the call, `farWall("back")`. */
export type FoldWallCall = { fold: SceneObject; call: string };

/**
 * The walls of a fold (`bend()`, `jog()`), as its statement names them:
 * `fixedWall()`, `middleWall()`, `farWall()`. A fold reshapes one wall into
 * several on different planes, so the face its line was drawn on has
 * several heirs and names no one plane any more; each accessor names one
 * of them.
 *
 * Each wall has two skins. No argument is the skin on the side of the
 * sheet the line was drawn on, `"back"` the other. A bend of several lines
 * takes the line first, counted from 0 in the order written:
 * `farWall(1)`, `farWall(1, "back")`.
 *
 * The faces are the fold's own record of what it built, kept in its state
 * one bucket per skin, never recognised from the result; read later, they
 * are followed through what the features since made of them, as every
 * bucket is.
 */
export class FoldWalls {
  private static readonly ACCESSORS: Record<FoldWallName, string> = {
    fixed: 'fixedWall',
    middle: 'middleWall',
    far: 'farWall',
  };

  private static readonly LABELS: Record<FoldWallName, string> = {
    fixed: 'Fixed Wall',
    middle: 'Middle Wall',
    far: 'Far Wall',
  };

  /** State key of the fold's list of the walls it recorded. */
  private static readonly LIST_KEY = 'fold-walls';

  /** The state key of one skin of one wall. */
  static key(wall: FoldWallName, back: boolean, line?: number): string {
    return `${wall}-wall${line === undefined ? '' : `-${line}`}${back ? '-back' : ''}-faces`;
  }

  /** Keep `walls` as `fold`'s: one bucket per skin. */
  static write(fold: SceneObject, walls: FoldWallRecord[]): void {
    for (const { wall, line, skins } of walls) {
      fold.setState(FoldWalls.key(wall, false, line), skins.onLine);
      fold.setState(FoldWalls.key(wall, true, line), skins.onOther);
    }
    fold.setState(FoldWalls.LIST_KEY, walls.map(({ wall, line }) => ({ wall, line })));
  }

  /**
   * The bucket of each skin `fold` recorded, in the order a pick prefers
   * them. `indexed` is whether the fold's accessors take a line (a bend);
   * the first line is then written without its index. Before the fold has
   * built, the buckets of `unbuilt`, so its accessors are known by name.
   */
  static defs(fold: SceneObject, indexed: boolean, unbuilt: FoldWallName[]): BucketDef[] {
    const listed = (fold.getState(FoldWalls.LIST_KEY) as { wall: FoldWallName; line?: number }[] | undefined)
      ?? unbuilt.map(wall => ({ wall, line: indexed ? 0 : undefined }));
    return listed.flatMap(({ wall, line }) => [false, true].map((back): BucketDef => ({
      key: FoldWalls.key(wall, back, line),
      accessor: FoldWalls.ACCESSORS[wall],
      kind: 'face',
      label: `${FoldWalls.LABELS[wall]}${back ? ' (back)' : ''}`,
      deriveFromFaceKey: null,
      args: [...(line ? [String(line)] : []), ...(back ? ['"back"'] : [])].join(', '),
    })));
  }

  /**
   * The selection an accessor answers with. `args` is what the statement
   * wrote: nothing, `"back"`, and for a fold of `lines` lines (a bend) a
   * line's index first.
   */
  static selection(
    fold: SceneObject,
    tool: string,
    wall: FoldWallName,
    args: unknown[],
    name: (suffix: string) => string,
    indexed: boolean,
  ): LazySelectionSceneObject {
    const accessor = FoldWalls.ACCESSORS[wall];
    const rest = [...args];
    const line = indexed && typeof rest[0] === 'number' ? rest.shift() as number : undefined;
    const side = rest.shift();
    if (rest.length > 0 || (side !== undefined && side !== 'back') || (line !== undefined && !(Number.isInteger(line) && line >= 0))) {
      throw new BuildError(
        `${tool}: ${accessor}() takes ${indexed ? 'the line it names, counted from 0, then ' : ''}"back" or nothing.`,
        indexed
          ? `Write ${accessor}() for the skin on the side the line was drawn on, ${accessor}("back") for the other; ${accessor}(1) for the second line's wall.`
          : `Write ${accessor}() for the skin on the side the line was drawn on, ${accessor}("back") for the other.`,
      );
    }
    const back = side === 'back';
    const key = FoldWalls.key(wall, back, indexed ? line ?? 0 : undefined);
    return new LazySelectionSceneObject(name(key), parent => {
      const faces = parent.getState(key) as Face[] | undefined;
      if (faces === undefined) {
        const lines = FoldWalls.lineCount(parent);
        if (indexed && lines > 0 && (line ?? 0) >= lines) {
          throw new BuildError(
            `${tool}: ${accessor}(${line}) names the wall at line ${line}, and this ${tool} has ${lines === 1 ? 'one line' : `${lines} lines`}.`,
            lines === 1 ? `Write ${accessor}().` : `Count the lines from 0: ${accessor}(0) to ${accessor}(${lines - 1}).`,
          );
        }
        throw new BuildError(`${tool}: ${accessor}() has no wall to name: the ${tool} did not build.`, `Fix the error on the ${tool} first.`);
      }
      return faces;
    }, fold);
  }

  /** How many lines `fold` recorded walls for; 0 before it built. */
  private static lineCount(fold: SceneObject): number {
    const listed = (fold.getState(FoldWalls.LIST_KEY) as { wall: FoldWallName; line?: number }[] | undefined) ?? [];
    return new Set(listed.map(entry => entry.line ?? 0)).size;
  }

  /** Whether `faces` are flat and all lie on one plane. */
  private static onOnePlane(faces: Shape[]): boolean {
    const planes = faces.map(face => face.isFace() ? FaceOps.tryGetPlane(face as Face) : null);
    const first = planes[0];
    return !!first && planes.every(plane => plane !== null && first.isCoplanarWith(plane, mmTol(1e-6), 1e-6));
  }

  /** A name for `fold`'s variable in a message that shows what to write: `jg`, `bd`. */
  static variableHint(fold: SceneObject): string {
    return fold.getType() === 'jog' ? 'jg' : fold.getType() === 'bend' ? 'bd' : 'f';
  }

  /** Whether `object` is a fold that recorded its walls. */
  static has(object: SceneObject): boolean {
    return object.getState(FoldWalls.LIST_KEY) !== undefined;
  }

  /**
   * The wall accessors that name `faces` as they stand: for each face, the
   * latest fold among `sceneObjects` one of whose walls holds it now, with
   * the call that names that wall. Faces no fold's wall holds are left out.
   */
  static naming(faces: Shape[], sceneObjects: SceneObject[]): FoldWallCall[] {
    const folds = sceneObjects.filter(object => FoldWalls.has(object)).reverse();
    const walls = folds.flatMap(fold => fold.bucketDefs('face')
      .filter(def => def.args !== undefined)
      .map(def => ({
        fold,
        call: `${def.accessor}(${def.args})`,
        faces: SubShapeLineage.asTheyStand((fold.getState(def.key) as Face[] | undefined) ?? [], fold),
      })));
    // A wall a later fold reshaped names no one plane itself: it is not what to write.
    const named = new Set<(typeof walls)[number]>();
    for (const face of faces) {
      const found = walls.find(wall => FoldWalls.onOnePlane(wall.faces) && wall.faces.some(own => own.isSame(face)));
      if (found) {
        named.add(found);
      }
    }
    return walls.filter(wall => named.has(wall)).map(({ fold, call }) => ({ fold, call }));
  }
}
