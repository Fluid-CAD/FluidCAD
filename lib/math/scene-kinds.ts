/**
 * The scene object classes the math layer has to recognise without knowing
 * them: a statement standing for a plane (`plane()`), for an axis (`axis()`)
 * or for a point (a lazy vertex) is accepted wherever a plane, an axis or a
 * point is. Each class names itself here when its module loads, so
 * `math/plane`, `math/axis` and `math/point` import nothing above them — a
 * feature imports the math it needs, never the other way round.
 *
 * Before a class has registered no instance of it can exist, so nothing is
 * recognised as one. This module imports nothing, on purpose: it is always
 * loaded whole before whoever registers with it.
 */
type SceneKind = 'plane' | 'axis' | 'point';

type SceneClass = abstract new (...args: any[]) => object;

const classes: Partial<Record<SceneKind, SceneClass>> = {};

export class SceneKinds {

  /** Name the class whose instances stand for `kind` in a statement's arguments. */
  static register(kind: SceneKind, sceneClass: SceneClass): void {
    classes[kind] = sceneClass;
  }

  /** Whether `value` is a scene object standing for `kind`. */
  static is(kind: SceneKind, value: unknown): boolean {
    const sceneClass = classes[kind];
    return sceneClass !== undefined && value instanceof sceneClass;
  }
}
