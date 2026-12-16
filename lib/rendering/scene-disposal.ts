import { Shape } from "../common/shape.js";
import { SceneObject } from "../common/scene-object.js";
import { Scene } from "./scene.js";

/**
 * A holder of shapes no scene owns — the generated-template cache. What it
 * holds outlives every disposal pass: a pass spares its wrappers and every
 * raw handle they point at, whatever scene still names them.
 */
export type ShapeKeeper = {
  /** The wrappers it holds now. */
  heldShapes(): ReadonlySet<Shape>;
  /** The raw kernel handles those wrappers point at. */
  heldRawHandles(): ReadonlySet<object>;
};

/**
 * Reclaims the OC (WASM) memory of scene objects the rendering pipeline
 * discards.
 *
 * Every compare frees the scene it replaces — SceneCompare a part scene's,
 * AssemblyCompare an assembly scene's — so a host only drops the old scene
 * after a compare; a scene dropped without one (a forced rebuild, a session
 * closed, a scratch render) goes through {@link disposeScene}. Each wrapper
 * is released once: `release` is idempotent per wrapper.
 *
 * SceneCompare moves the matched prefix's state maps into the new scene by
 * reference (AssemblyCompare clones them, sharing the wrappers), so the old
 * and new scene share those Shape wrappers. Anything
 * reachable only from the old scene is garbage: the walker collects the
 * wrappers reachable from each side and releases the difference. Raw-handle
 * sets guard wrappers that share one underlying TopoDS handle (`Solid.copy`
 * aliases the original's raw handle).
 *
 * Wrappers held in feature instance fields (outside the state map) are not
 * walked — features that keep native resources there free them in their
 * `onDestroy` override.
 *
 * Whoever keeps something of its own per scene — the answers providers
 * gave (`Providers`) — hears each scene's disposal through
 * {@link onDispose}, before the scene's objects and shapes go.
 */
export class SceneDisposal {

  private static readonly keepers = new Set<ShapeKeeper>();

  private static readonly disposeListeners = new Set<(scene: Scene) => void>();

  /**
   * Register a {@link ShapeKeeper}: from now on no pass releases a wrapper
   * it holds or a raw handle one of them points at — a retired scene can
   * still name a shape whose ownership moved to the keeper (an older
   * scene a compare shared it with). Answers the unregister.
   */
  static keep(keeper: ShapeKeeper): () => void {
    SceneDisposal.keepers.add(keeper);
    return () => {
      SceneDisposal.keepers.delete(keeper);
    };
  }

  /**
   * Hear every scene that is disposed: the scene a compare replaced
   * ({@link disposeReplaced}) and each one dropped without a compare
   * ({@link disposeScenes}). The listener runs before the scene's objects
   * are destroyed and its shapes released, so what it frees may still read
   * them; a scene may be heard twice (a compare's, then a teardown's). A
   * listener that throws is logged and the disposal goes on. Answers the
   * unsubscribe.
   */
  static onDispose(listener: (scene: Scene) => void): () => void {
    SceneDisposal.disposeListeners.add(listener);
    return () => {
      SceneDisposal.disposeListeners.delete(listener);
    };
  }

  /**
   * Dispose everything the compare pass replaced. `matched` maps old objects
   * that survived (their state moved into the new scene) to their new
   * instances; every other old object is destroyed. `oldSceneShapes` must be
   * collected before compare rewrites the transferred state maps — the
   * records pruned by that rewrite are exactly the resources that need
   * freeing here.
   *
   * `handedOver` names old objects another owner took from the old scene —
   * the generated-template cache, which an assembly compare retires its
   * unpaired templates to. They are not destroyed here (their owner destroys
   * them when it lets go of them, once), and their shapes must be left out of
   * `oldSceneShapes`: the owner releases those.
   */
  static disposeReplaced(
    oldScene: Scene,
    newScene: Scene,
    matched: Map<SceneObject, SceneObject>,
    oldSceneShapes: Set<Shape>,
    handedOver?: ReadonlySet<SceneObject>,
  ): void {
    SceneDisposal.notifyDisposed(oldScene);
    for (const obj of oldScene.getAllSceneObjects()) {
      if (!matched.has(obj) && !handedOver?.has(obj)) {
        obj.destroy();
      }
    }

    const survivors = SceneDisposal.collectShapes(newScene.getAllSceneObjects());
    SceneDisposal.releaseShapes(oldSceneShapes, survivors);
  }

  /**
   * Tear down a whole scene that is being dropped without a successor
   * (forced full rebuild, session teardown). Every object is destroyed and
   * every reachable shape released.
   */
  static disposeScene(scene: Scene): void {
    SceneDisposal.disposeScenes([scene]);
  }

  /**
   * Tear down several scenes dropped together. One pass over all of them:
   * a compare moved state maps between scenes by reference, so two scenes
   * can share wrappers and raw handles, and `release` is idempotent per
   * wrapper but not across wrappers aliasing one handle — the shared
   * deleted-handle set makes each handle go once.
   */
  static disposeScenes(scenes: Scene[]): void {
    for (const scene of scenes) {
      SceneDisposal.notifyDisposed(scene);
    }
    const objects = scenes.flatMap((scene) => scene.getAllSceneObjects());
    const shapes = SceneDisposal.collectShapes(objects);
    for (const obj of objects) {
      obj.destroy();
    }
    SceneDisposal.releaseShapes(shapes, new Set());
  }

  /**
   * Release wrappers a state rewrite dropped (the foreign-part rescale
   * swaps every shape of a part for a scaled copy). Anything still reachable
   * from the scene's state maps survives — a consumer that captured the old
   * wrapper keeps a live handle.
   */
  static releaseReplacedShapes(replaced: Set<Shape>, scene: Scene): void {
    const survivors = SceneDisposal.collectShapes(scene.getAllSceneObjects());
    SceneDisposal.releaseShapes(replaced, survivors);
  }

  /**
   * Release wrappers built outside the scene — a preview's shapes, with the
   * sub-shape wrappers they cached — sparing every wrapper the scene's
   * objects still reach and every raw handle one of those shares (a
   * `Solid.copy()` of a scene solid shares its handle).
   */
  static releaseDetached(shapes: Shape[], objects: SceneObject[]): void {
    const candidates = new Set<Shape>();
    const seen = new Set<object>();
    for (const shape of shapes) {
      SceneDisposal.walk(shape, candidates, seen);
    }
    SceneDisposal.releaseShapes(candidates, SceneDisposal.collectShapes(objects));
  }

  /** Every Shape wrapper reachable from the objects' state maps. */
  static collectShapes(objects: SceneObject[]): Set<Shape> {
    return SceneDisposal.collectStateShapes(objects.map(obj => obj.getFullState()));
  }

  /** Every Shape wrapper reachable from state maps no object holds any more (see `SceneObject.detachState`). */
  static collectStateShapes(states: Iterable<Map<string, any>>): Set<Shape> {
    const shapes = new Set<Shape>();
    const seen = new Set<object>();
    for (const state of states) {
      for (const value of state.values()) {
        SceneDisposal.walk(value, shapes, seen);
      }
    }
    return shapes;
  }

  /**
   * Release wrappers their one owner lets go of — a template the cache
   * evicts — sparing whatever a keeper still holds.
   */
  static releaseOwned(shapes: ReadonlySet<Shape>): void {
    SceneDisposal.releaseShapes(shapes, new Set());
  }

  private static notifyDisposed(scene: Scene): void {
    for (const listener of SceneDisposal.disposeListeners) {
      try {
        listener(scene);
      } catch (error) {
        console.error('A scene disposal listener failed:', error);
      }
    }
  }

  private static releaseShapes(candidates: ReadonlySet<Shape>, survivors: ReadonlySet<Shape>): void {
    const retainedRaw = new Set<object>();
    for (const shape of survivors) {
      shape.collectRawHandles(retainedRaw);
    }
    for (const keeper of SceneDisposal.keepers) {
      for (const raw of keeper.heldRawHandles()) {
        retainedRaw.add(raw);
      }
    }

    const deletedRaw = new Set<object>();
    for (const shape of candidates) {
      if (!survivors.has(shape) && !SceneDisposal.isKept(shape)) {
        shape.release(retainedRaw, deletedRaw);
      }
    }
  }

  private static isKept(shape: Shape): boolean {
    for (const keeper of SceneDisposal.keepers) {
      if (keeper.heldShapes().has(shape)) {
        return true;
      }
    }
    return false;
  }

  private static walk(value: unknown, shapes: Set<Shape>, seen: Set<object>): void {
    if (!value || typeof value !== "object") {
      return;
    }
    if (seen.has(value)) {
      return;
    }
    seen.add(value);

    if (value instanceof Shape) {
      shapes.add(value);
      for (const linked of value.getLinkedShapes()) {
        SceneDisposal.walk(linked, shapes, seen);
      }
      return;
    }

    // Never cross into other scene objects — each one's state is walked from
    // the scene list, and following actor references (removedBy/addedBy)
    // here would conflate ownership.
    if (value instanceof SceneObject) {
      return;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        SceneDisposal.walk(item, shapes, seen);
      }
      return;
    }

    if (value instanceof Map) {
      for (const entry of value.values()) {
        SceneDisposal.walk(entry, shapes, seen);
      }
      return;
    }

    if (value instanceof Set) {
      for (const entry of value) {
        SceneDisposal.walk(entry, shapes, seen);
      }
      return;
    }

    // Plain records only ({shape, removedBy}, {sources, results, ...}).
    // Class instances (matrices, planes, raw OC handles) never own Shape
    // wrappers, and recursing into them could wander out of the scene graph.
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      for (const entry of Object.values(value)) {
        SceneDisposal.walk(entry, shapes, seen);
      }
    }
  }
}
