import { Scene } from "../rendering/scene.js";
import { LazySelectionSceneObject } from "../features/lazy-scene-object.js";
import { AssemblyScene } from "../rendering/assembly-scene.js";
import { SceneObject } from "../common/scene-object.js";
import { Shape } from "../common/shape.js";
import { Face } from "../common/face.js";
import { Edge } from "../common/edge.js";
import { Part } from "../features/part.js";
import { SelectSceneObject } from "../features/select.js";
import { FilterBuilderBase } from "../filters/filter-builder-base.js";
import { face, edge } from "../filters/index.js";
import { classifyEdge, classifyFace } from "../oc/measure/classify.js";
import { EntitySummaryBuilder } from "../oc/measure/entity-summary.js";
import type { EntitySummary } from "../oc/measure/entity-summary.js";
import type { MeasureEntityKind, MeasurePose } from "../oc/measure/measure-types.js";
import { Convert } from "../oc/convert.js";
import { getOC } from "../oc/init.js";
import { Point } from "../math/point.js";
import { LazyVertex } from '../features/lazy-vertex.js';
import { SketchPointVertex } from '../features/sketch-point-ref.js';
import { AnchoredLazyVertex } from '../features/anchored-vertex.js';
import { PointResolver } from '../features/point-resolver.js';
import { mmTol } from '../units/tolerance.js';
import { operandKindOf, type OperandKind } from "../common/operand-check.js";
import { pickedVertexPoint, topologyVertices } from "./vertex-pick.js";
import type { LengthUnit } from "../units/units.js";
import type { PickRef, SelectionScene, SynthesizeOptions } from "./types.js";
import { scopedSceneBefore } from "./types.js";
import { SelectionSynthesizer } from "./synthesize-selection.js";
import type { SynthesizedSelection } from "./synthesize-selection.js";

/** Where a filter expression is evaluated — see {@link SelectionResolver}. */
export type SelectionScopeInput =
  | { sceneObjectId: string }
  | { part: string }
  | { instanceId: string };

export type ResolvedSelectionScope =
  | { kind: 'root' }
  | { kind: 'part'; partId: string; part: string }
  | { kind: 'sceneObject'; sceneObjectId: string; partId: string | null; part: string | null }
  | { kind: 'instance'; instanceId: string; partId: string; part: string };

/** One matched face, edge or vertex, addressed by its rendered shape and topology index. */
export type ResolvedSelectionMatch = {
  shapeId: string;
  index: number;
  /** Assembly instance scope only — the entity feeds `measure` unchanged. */
  instanceId?: string;
  /** Where the mates put the instance, for the same reason. */
  pose?: MeasurePose;
  sceneObjectId: string;
  sceneObjectName: string;
  /** The owning part's name (null at root outside any part); the scope carries the part id. */
  part: string | null;
  /**
   * What the entity is part of when that is a surface or a curve. Absent on
   * a solid's entity — the common case, kept out of every match's payload —
   * and on a vertex whose owner is neither (a lone sketch point).
   */
  bodyKind?: Exclude<OperandKind, 'solid'>;
  summary: EntitySummary;
} & ({ kind: MeasureEntityKind } | { kind: 'vertex' });

/**
 * What to resolve — a filter expression or explicit picks (one of the two) —
 * and where: the part scope a `select()` runs in, and optionally the
 * statement boundary `before`, the index of the statement the selection is
 * written before (an edited statement, or the one a new statement is
 * inserted in front of). With a boundary only the objects strictly before
 * that index exist — the world that statement's arguments see at build time.
 */
export type ResolveSelectionRequest = {
  expression?: string;
  picks?: PickRef[];
  scope?: SelectionScopeInput;
  before?: number;
};

export type ResolveSelectionErrorCode =
  | 'invalid-request'
  | 'unknown-scope'
  | 'ambiguous-scope'
  | 'invalid-boundary'
  | 'unresolved-pick'
  | 'out-of-scope'
  | 'evaluation-error'
  | 'not-a-selection';

export type ResolveSelectionResult =
  | {
    ok: true;
    matches: ResolvedSelectionMatch[];
    count: number;
    scope: ResolvedSelectionScope;
    /** Echo of the request's statement boundary, when one was given. */
    before?: number;
    unit: LengthUnit;
    warning?: string;
    /** The selector the language would write for exactly these matches — see {@link SelectionSynthesizer}. */
    synthesized?: SynthesizedSelection;
  }
  | { ok: false; code: ResolveSelectionErrorCode; reason: string; candidates?: string[]; pick?: PickRef };

type ScopeResolution =
  | {
    ok: true;
    scope: ResolvedSelectionScope;
    /** The part a `select()` at this scope runs in; null at root. */
    part: Part | null;
    candidates: SceneObject[];
    instance?: { instanceId: string; pose: MeasurePose };
  }
  | { ok: false; code: 'unknown-scope' | 'ambiguous-scope' | 'invalid-boundary'; reason: string; candidates?: string[] };

/** One evaluated selection: a filter builder or a selection/lazy-accessor object. */
type EvaluatedItem =
  | { kind: 'filter'; filter: FilterBuilderBase<Shape> }
  | { kind: 'point'; point: LazyVertex }
  | { kind: 'selection'; object: SceneObject };

/** The expression's value: one selection or a list of them (`[e.endEdges(), edge().circle(5)]`). */
type EvaluatedExpression = { items: EvaluatedItem[] };

/** The shape a matched entity is addressed on — a body, a curve, or for a vertex whatever draws it — with its holder. */
type OwnerEntry = { object: SceneObject; owner: Shape };
type EntityOwner = OwnerEntry & { index: number };

/**
 * Evaluates a FluidCAD filter expression (`face().onPlane("xy", 10)`,
 * `edge().circle(5)`, `face().from($obj["extrude-3"])`) against a finished
 * scene, in a closed scope: only `face`, `edge` and `$obj` (scene objects by
 * id) are bound. The expression may also yield a selection object — a lazy
 * accessor such as `$obj["extrude-3"].endFaces()` or an existing `select()`
 * statement — whose resolved shapes are the matches.
 *
 * A `new Function` with an explicit parameter list is the repo's pattern for
 * running model source outside a module (see the lib tests). The parameter
 * list also shadows the host globals a stray expression could reach, so the
 * closed scope is a scope rule rather than a sandbox — the agent already
 * writes arbitrary source through write_file.
 */
export class SelectionExpression {

  private static readonly SHADOWED_GLOBALS = [
    'globalThis', 'global', 'window', 'self', 'process', 'require', 'module', 'exports', 'Function', 'fetch', 'Buffer',
  ];

  static evaluate(expression: string, objectsById: Record<string, SceneObject>, boundary?: number,
    candidates = Object.values(objectsById), removalScope?: Set<SceneObject>): EvaluatedExpression {
    const body = `"use strict";\nreturn (\n${expression}\n);`;
    const fn = new Function('face', 'edge', '$obj', 'select', ...SelectionExpression.SHADOWED_GLOBALS, body);
    const $obj = SelectionExpression.objectLookup(objectsById, boundary);
    const select = (...filters: FilterBuilderBase<Shape>[]) => {
      const selection = new SelectSceneObject(filters);
      selection.addShapes(SelectSceneObject.evaluateFilters(filters, candidates, [], removalScope));
      return selection;
    };
    const value = fn(face, edge, $obj, select, ...SelectionExpression.SHADOWED_GLOBALS.map(() => undefined));
    return SelectionExpression.classify(value);
  }

  /**
   * `$obj` names an unknown id with the reason instead of yielding
   * `undefined` — the TypeError that follows (`Cannot read properties of
   * undefined`) would not say whether the id is wrong or the object simply
   * does not exist yet before the boundary.
   */
  private static objectLookup(objectsById: Record<string, SceneObject>, boundary: number | undefined): Record<string, SceneObject> {
    return new Proxy(objectsById, {
      get(target, id) {
        if (typeof id !== 'string') {
          return undefined;
        }
        const found = target[id];
        if (found) {
          return found;
        }
        const where = boundary === undefined
          ? 'in the scene (ids come from get_scene_summary)'
          : `before statement index ${boundary} — it is either unknown or built at or after the boundary`;
        throw new Error(`$obj["${id}"]: no scene object "${id}" ${where}.`);
      },
    });
  }

  private static classify(value: unknown): EvaluatedExpression {
    if (Array.isArray(value)) {
      if (value.length === 0) {
        throw new Error('The expression yields an empty array; list at least one face()/edge() filter or selection.');
      }
      return { items: value.map(item => SelectionExpression.classifyItem(item)) };
    }
    return { items: [SelectionExpression.classifyItem(value)] };
  }

  private static classifyItem(value: unknown): EvaluatedItem {
    if (value instanceof LazyVertex) {
      return { kind: 'point', point: value };
    }
    if (value instanceof FilterBuilderBase) {
      return { kind: 'filter', filter: value };
    }
    if (value instanceof SceneObject) {
      if (value.isSelection() || value.isLazy()) {
        return { kind: 'selection', object: value };
      }
      throw new Error(
        `The expression yields a ${value.getType()} object, not a selection. `
        + `Select its geometry with face().from($obj["${value.id}"]) / edge().from($obj["${value.id}"]), `
        + `or an accessor such as $obj["${value.id}"].endFaces() where the object has one.`,
      );
    }
    const described = value === null ? 'null' : Array.isArray(value) ? 'a nested array' : typeof value;
    throw new Error(
      `The expression must yield a face()/edge() filter or a selection, or an array of those; it yielded ${described}.`,
    );
  }
}

/**
 * Resolves filter expressions (or explicit picks) against the scene with
 * exactly the candidate set a `select(...)` statement sees at the requested
 * scope:
 *
 * - scope = scene object or part → the objects of that object's enclosing
 *   part (`Scene.getPartScopedAllObjects`), so a filter scoped to
 *   `part("base")` never matches faces of `part("pillar")`;
 * - no scope → the whole scene, as a root-level `select()` sees it, each
 *   match naming the part that owns it;
 * - scope = assembly instance → that instance's part template, matches
 *   carrying the instance id and its mate-solved pose; their summaries are
 *   posed the way `measure` poses instance entities.
 *
 * A statement boundary (`before`) truncates the world to the objects
 * strictly before that index — what the statement's arguments see at build
 * time, the same view `scopedSceneBefore` gives the edit dialogs — for the
 * candidates, `$obj`, and the bodies and curves the matches are addressed on.
 *
 * `.from(obj)` inside the expression bypasses the scope, as in source, because
 * the candidate assembly is `SelectSceneObject.evaluateFilters` itself.
 *
 * With synthesis options the matches are handed to the selector synthesizer,
 * which answers with the expression the language would write for them.
 */
export class SelectionResolver {

  static resolve(scene: Scene, request: ResolveSelectionRequest, synthesis?: SynthesizeOptions): ResolveSelectionResult {
    const hasExpression = typeof request.expression === 'string';
    const hasPicks = Array.isArray(request.picks);
    if (hasExpression === hasPicks) {
      return { ok: false, code: 'invalid-request', reason: 'Pass exactly one of `expression` (filter syntax) or `picks` (face/edge refs).' };
    }

    const view = SelectionResolver.viewBefore(scene, request.before);
    if (view.ok === false) {
      return { ok: false, code: view.code, reason: view.reason };
    }

    const scope = SelectionResolver.resolveScope(scene, view.objects, request.scope, request.before);
    if (scope.ok === false) {
      return { ok: false, code: scope.code, reason: scope.reason, ...(scope.candidates ? { candidates: scope.candidates } : {}) };
    }
    // A container (a part, a sketch) answers its children's shapes, every
    // child of it whatever the boundary: read beside them it names each body
    // twice, and in a world before a boundary it names bodies built after
    // it. The children are candidates themselves, and hold all of it.
    scope.candidates = scope.candidates.filter(object => !object.isContainer());

    const owners = SelectionResolver.ownersIn(view.objects, view.removalScope);
    let matches: ResolvedSelectionMatch[];
    let warning: string | undefined;
    if (hasPicks) {
      const vertexShapes = request.picks!.some(pick => pick.sub.type === 'vertex')
        ? SelectionResolver.vertexShapesOf(view.objects, view.removalScope) : [];
      const picked = SelectionResolver.resolvePicks(scene, request.picks!, owners, vertexShapes, scope, request.before);
      if (picked.ok === false) {
        return picked;
      }
      matches = picked.matches;
    } else {
      const resolved = SelectionResolver.resolveExpression(scene, request.expression!, view, scope, owners);
      if (resolved.ok === false) {
        return resolved;
      }
      matches = resolved.matches;
      warning = resolved.warning;
    }

    const result: ResolveSelectionResult = {
      ok: true, matches, count: matches.length, scope: scope.scope,
      ...(request.before !== undefined ? { before: request.before } : {}),
      unit: scene.unit,
    };
    if (warning) {
      result.warning = warning;
    }
    if (synthesis && matches.length > 0) {
      result.synthesized = SelectionSynthesizer.synthesize(view.scene, matches, scope.part, request, synthesis);
    }
    return result;
  }

  /**
   * The objects the request sees: all of them, or those built before the
   * boundary. `before` counts statements the way `rollback_to` does; a value
   * of `n` shows what `rollback_to(n - 1)` renders, less any part the
   * timeline lists above the statement that builds after it.
   */
  private static viewBefore(
    scene: Scene,
    before: number | undefined,
  ): { ok: true; scene: SelectionScene; objects: SceneObject[]; removalScope: Set<SceneObject>; bounded: boolean } | { ok: false; code: 'invalid-boundary'; reason: string } {
    const all = scene.getAllSceneObjects();
    if (before === undefined) {
      // The full render's world: every removal counts, display-only ones
      // included, so the wires of a sketch its extrude hid are no more
      // selectable here than they are on screen. Its points are the
      // exception (see `vertexShapesOf`).
      return { ok: true, scene, objects: all, removalScope: new Set(all), bounded: false };
    }
    if (!Number.isInteger(before) || before < 1 || before > all.length) {
      return {
        ok: false,
        code: 'invalid-boundary',
        reason: `\`before\` must be a statement index from 1 to ${all.length} (the scene has ${all.length} objects); `
          + 'it names the statement the selection is written before, so every object strictly before it is visible.',
      };
    }
    // Removals by statements at or after the boundary have not happened in
    // this world: a body the boundary statement itself consumes is still
    // there, exactly as the rollback render shows it.
    const scoped = scopedSceneBefore(scene, before);
    const objects = scoped.getAllSceneObjects();
    return { ok: true, scene: scoped, objects, removalScope: new Set(objects), bounded: true };
  }

  private static resolveExpression(
    scene: Scene,
    expression: string,
    view: { objects: SceneObject[]; removalScope: Set<SceneObject>; bounded: boolean },
    scope: Extract<ScopeResolution, { ok: true }>,
    entries: OwnerEntry[],
  ): { ok: true; matches: ResolvedSelectionMatch[]; warning?: string } | Extract<ResolveSelectionResult, { ok: false }> {
    const before = view.bounded ? view.objects.length : undefined;
    let evaluated: EvaluatedExpression;
    try {
      evaluated = SelectionExpression.evaluate(expression, SelectionResolver.objectsById(view.objects), before,
        scope.candidates, view.removalScope);
    } catch (e: any) {
      return { ok: false, code: 'evaluation-error', reason: e?.message ?? String(e) };
    }

    let shapes: Shape[];
    try {
      shapes = SelectionResolver.shapesOf(evaluated, scope.candidates, view.removalScope);
    } catch (e: any) {
      return { ok: false, code: 'not-a-selection', reason: e?.message ?? String(e) };
    }

    const owners = SelectionResolver.ownersOf(entries, shapes);
    const matches: ResolvedSelectionMatch[] = [];
    for (const item of evaluated.items) {
      if (item.kind !== 'point') {
        continue;
      }
      try {
        const position = PointResolver.toWorld(item.point);
        const sketch = item.point instanceof SketchPointVertex ? item.point.getSketch() : null;
        const anchor = item.point instanceof AnchoredLazyVertex
          ? SelectionResolver.ownersOf(entries, [item.point.getAnchorShape()])[0] : null;
        const vertexOwners = SelectionResolver.vertexShapesOf(scope.candidates, view.removalScope).filter(entry => {
          if (sketch) {
            return entry.object.getParent() === sketch;
          }
          return anchor ? entry.owner.id === anchor.owner.id : false;
        });
        const found = vertexOwners.flatMap(entry => {
          const points = topologyVertices(entry.owner);
          const result: ResolvedSelectionMatch[] = [];
          for (let i = 0; i < points.length; i += 3) {
            const point = new Point(points[i], points[i + 1], points[i + 2]);
            if (point.distanceTo(position) <= mmTol(1e-6)) {
              result.push(SelectionResolver.toVertexMatch(scene, point,
                { ...entry, index: i / 3 }, scope.instance));
            }
          }
          return result;
        });
        // Shared sketch corners have several topology identities; keep one
        // deterministic representative per point expression.
        if (found.length === 0) {
          return { ok: false, code: 'unresolved-pick', reason: 'the point expression does not name a visible profile vertex in this scope' };
        }
        matches.push(found[0]);
      } catch (error) {
        return { ok: false, code: 'evaluation-error', reason: error instanceof Error ? error.message : String(error) };
      }
    }
    let orphaned = 0;
    for (let i = 0; i < shapes.length; i++) {
      const owner = owners[i];
      if (!owner) {
        orphaned++;
        continue;
      }
      matches.push(SelectionResolver.toMatch(scene, shapes[i], owner, scope.instance));
    }
    return {
      ok: true,
      matches,
      ...(orphaned > 0 ? { warning: SelectionResolver.orphanWarning(orphaned, shapes.length, before) } : {}),
    };
  }

  /**
   * Explicit picks address a face/edge by body or curve id and index, the way
   * `hit_test` and `measure` do. Each must exist in the visible world and,
   * under a part scope, belong to that part — a `select()` there could never
   * name a face of another part.
   */
  private static resolvePicks(
    scene: Scene,
    picks: PickRef[],
    owners: OwnerEntry[],
    vertexShapes: OwnerEntry[],
    scope: Extract<ScopeResolution, { ok: true }>,
    before: number | undefined,
  ): { ok: true; matches: ResolvedSelectionMatch[] } | Extract<ResolveSelectionResult, { ok: false }> {
    if (picks.length === 0) {
      return { ok: false, code: 'invalid-request', reason: '`picks` must list at least one face/edge ref.' };
    }
    const matches: ResolvedSelectionMatch[] = [];
    for (const pick of picks) {
      const isVertex = pick.sub.type === 'vertex';
      const entry = (isVertex ? vertexShapes : owners).find(s => s.owner.id === pick.shapeId);
      if (!entry) {
        const where = before === undefined
          ? 'the scene (ids come from list_shapes / get_scene_summary)'
          : `the world before statement index ${before} (ids come from the rolled-back scene, rollback_to(${before - 1}))`;
        return {
          ok: false,
          code: 'unresolved-pick',
          reason: `No ${isVertex ? 'shape' : 'solid, surface or curve'} "${pick.shapeId}" in ${where}.`,
          pick,
        };
      }

      const target = SelectionResolver.pickTarget(entry.owner, pick);
      if (target.found === false) {
        return {
          ok: false,
          code: 'unresolved-pick',
          reason: `Shape "${pick.shapeId}" has ${target.count} ${target.plural}; index ${pick.sub.index} does not exist.`,
          pick,
        };
      }
      if (scope.part && scene.findEnclosingPart(entry.object) !== scope.part) {
        const owner = scene.findEnclosingPart(entry.object);
        return {
          ok: false,
          code: 'out-of-scope',
          reason: `${pick.sub.type} ${pick.sub.index} of "${pick.shapeId}" belongs to ${owner ? `part "${owner.partName}"` : 'no part'}, `
            + `outside scope part "${scope.part.partName}" — a select() there cannot name it.`,
          pick,
        };
      }

      const owner = { object: entry.object, owner: entry.owner, index: pick.sub.index };
      if (target.vertex) {
        matches.push(SelectionResolver.toVertexMatch(scene, target.vertex, owner, scope.instance));
      } else {
        matches.push(SelectionResolver.toMatch(scene, target.shape, owner, scope.instance));
      }
    }
    return { ok: true, matches };
  }

  /**
   * A selection can name sub-shapes no body or curve in the final model carries — a
   * feature accessor whose members a later operation consumed, or a stale
   * select(). Dropping them silently reads as "matches nothing"; say what
   * happened instead.
   */
  private static orphanWarning(orphaned: number, total: number, before: number | undefined): string {
    const world = before === undefined ? 'the final model' : `the world before statement index ${before}`;
    return `${orphaned} of ${total} selected shape(s) belong to no solid, surface or curve in ${world} and were dropped — `
      + 'a later feature consumed or reshaped them. Re-select on the visible geometry (a face()/edge() filter), '
      + 'or consume the accessor in source right after the feature that owns it.';
  }

  private static objectsById(objects: SceneObject[]): Record<string, SceneObject> {
    const map: Record<string, SceneObject> = Object.create(null);
    for (const obj of objects) {
      map[obj.id] = obj;
    }
    return map;
  }

  private static resolveScope(
    scene: Scene,
    objects: SceneObject[],
    input: SelectionScopeInput | undefined,
    before: number | undefined,
  ): ScopeResolution {
    if (!input) {
      return { ok: true, scope: { kind: 'root' }, part: null, candidates: objects };
    }

    if ('instanceId' in input) {
      if (before !== undefined) {
        return {
          ok: false,
          code: 'invalid-boundary',
          reason: 'A statement boundary applies to this file\'s own statements; an instance scope evaluates the inserted part\'s build. '
            + 'Resolve with the boundary in the part file instead, or drop `before`.',
        };
      }
      return SelectionResolver.resolveInstanceScope(scene, input.instanceId);
    }

    const inView = (obj: SceneObject) => objects.includes(obj);
    if ('part' in input) {
      const parts = scene.getAllSceneObjects().filter(
        (o): o is Part => o instanceof Part && (o.id === input.part || o.partName === input.part),
      );
      if (parts.length === 0) {
        return { ok: false, code: 'unknown-scope', reason: `No part "${input.part}" in the scene (pass a part name or a part's scene object id).` };
      }
      if (parts.length > 1) {
        const ids = parts.map(p => p.id);
        return {
          ok: false,
          code: 'ambiguous-scope',
          reason: `Part "${input.part}" names ${parts.length} variants in the scene; scope by scene object id instead: ${ids.join(', ')}.`,
          candidates: ids,
        };
      }
      const part = parts[0];
      if (!inView(part)) {
        return {
          ok: false,
          code: 'invalid-boundary',
          reason: `Part "${part.partName}" (index ${scene.getAllSceneObjects().indexOf(part)}) begins at or after the boundary ${before}; nothing of it is visible there.`,
        };
      }
      return {
        ok: true,
        scope: { kind: 'part', partId: part.id, part: part.partName },
        part,
        candidates: objects.filter(o => scene.findEnclosingPart(o) === part),
      };
    }

    const obj = scene.getSceneObjectById(input.sceneObjectId);
    if (!obj) {
      return { ok: false, code: 'unknown-scope', reason: `No scene object "${input.sceneObjectId}" in the scene (ids come from get_scene_summary).` };
    }
    const part = scene.findEnclosingPart(obj);
    if (part && !inView(part)) {
      return {
        ok: false,
        code: 'invalid-boundary',
        reason: `Scene object "${obj.id}" lives in part "${part.partName}", which begins at or after the boundary ${before}; nothing of it is visible there.`,
      };
    }
    return {
      ok: true,
      scope: { kind: 'sceneObject', sceneObjectId: obj.id, partId: part?.id ?? null, part: part?.partName ?? null },
      part,
      candidates: part ? objects.filter(o => scene.findEnclosingPart(o) === part) : objects,
    };
  }

  private static resolveInstanceScope(scene: Scene, instanceId: string): ScopeResolution {
    if (!(scene instanceof AssemblyScene)) {
      return { ok: false, code: 'unknown-scope', reason: `Instance scope "${instanceId}" needs an assembly file; this scene is a part.` };
    }
    const instance = scene.getInstance(instanceId);
    const pose = scene.getPlacedPoses().get(instanceId);
    if (!instance || !pose) {
      return { ok: false, code: 'unknown-scope', reason: `No instance "${instanceId}" in the assembly (instance ids come from get_scene_summary).` };
    }
    const part = instance.part;
    return {
      ok: true,
      scope: { kind: 'instance', instanceId, partId: part.id, part: part.partName },
      part,
      candidates: scene.getPartScopedAllObjects(part),
      instance: { instanceId, pose },
    };
  }

  private static shapesOf(evaluated: EvaluatedExpression, candidates: SceneObject[], removalScope?: Set<SceneObject>): Shape[] {
    const shapes: Shape[] = [];
    const filters = evaluated.items.filter((i): i is Extract<EvaluatedItem, { kind: 'filter' }> => i.kind === 'filter');
    if (filters.length > 0) {
      shapes.push(...SelectSceneObject.evaluateFilters(filters.map(f => f.filter), candidates, [], removalScope));
    }
    for (const item of evaluated.items) {
      if (item.kind !== 'selection') {
        continue;
      }
      const object = item.object;
      if (object.isLazy()) {
        // A lazy accessor built outside the render (`$obj[id].endFaces()`)
        // has not resolved yet; one already in the scene latches and no-ops.
        if (object instanceof LazySelectionSceneObject) {
          object.buildWithin(removalScope);
        } else {
          object.build();
        }
      }
      shapes.push(...object.getAddedShapes().filter(s => s instanceof Face || s instanceof Edge));
    }
    return shapes;
  }

  /**
   * Every shape the visible leaf objects carry that a face or edge is
   * addressed on, with its holder: the bodies (solids and surfaces) first,
   * then the curves, so an edge a body and a curve share is named on the
   * body. `removalScope` bounds which removals count (a boundary world).
   */
  private static ownersIn(objects: SceneObject[], removalScope?: Set<SceneObject>): OwnerEntry[] {
    const bodies: OwnerEntry[] = [];
    const curves: OwnerEntry[] = [];
    for (const object of objects) {
      if (object.isContainer()) {
        continue;
      }
      for (const shape of object.getShapes({}, undefined, removalScope)) {
        if (shape.isBody()) {
          bodies.push({ object, owner: shape });
        } else if (shape.isEdge() || shape.isWire()) {
          curves.push({ object, owner: shape });
        }
      }
    }
    return [...bodies, ...curves];
  }

  /** The sub-shape (face/edge) or the point (vertex) a pick names on its owning shape. */
  private static pickTarget(owner: Shape, pick: PickRef):
    | { found: true; shape: Shape; vertex?: undefined }
    | { found: true; vertex: Point; shape?: undefined }
    | { found: false; count: number; plural: string } {
    if (pick.sub.type === 'vertex') {
      const vertex = pickedVertexPoint(owner, pick.sub.index);
      if (!vertex) {
        return { found: false, count: topologyVertices(owner).length / 3, plural: 'vertices' };
      }
      return { found: true, vertex };
    }
    const subShapes = SelectionResolver.indexedShapes(owner, pick.sub.type);
    const shape = subShapes[pick.sub.index];
    if (!shape) {
      return { found: false, count: subShapes.length, plural: `${pick.sub.type}s` };
    }
    return { found: true, shape };
  }

  /**
   * Every rendered shape a vertex pick may name. Faces and edges are picked on
   * bodies and curves only; vertices also live on bare sketch edges and lone
   * points, so their universe is wider — the entry's `owner` is whichever
   * shape owns the vertex.
   */
  private static vertexShapesOf(objects: SceneObject[], removalScope?: Set<SceneObject>): OwnerEntry[] {
    // Meta shapes stay out, except a lone meta vertex: a circle's centre mark
    // is the one pickable stand-in for the centre point (see the render
    // payload's `vertices`), so a hole or a loft can name it. Guides are in:
    // construction geometry draws with its sketch and its points are pickable — after
    // the profile, so a corner both share is still found on the profile.
    // So are the shapes of a sketch its consumer hid: the timeline eye draws
    // it again, and a hole is then laid out on its points like any other.
    return objects.filter(object => !object.isContainer() && !object.isLazy()).flatMap(object =>
      object.getShapes({ excludeMeta: false, excludeGuide: false, includeDisplayHidden: true }, undefined, removalScope)
        .filter(shape => !shape.isMetaShape() || shape.getType() === 'vertex')
        .map(owner => ({ object, owner })),
    ).sort((a, b) => Number(a.owner.isGuideShape()) - Number(b.owner.isGuideShape()));
  }

  private static toVertexMatch(
    scene: Scene, point: Point, owner: EntityOwner,
    instance: { instanceId: string; pose: MeasurePose } | undefined,
  ): ResolvedSelectionMatch {
    if (instance) {
      const [transform, disposeTransform] = Convert.toGpTrsfPose(instance.pose.position, instance.pose.quaternion);
      const [native, disposePoint] = Convert.toGpPnt(point);
      try {
        native.Transform(transform);
        point = new Point(native.X(), native.Y(), native.Z());
      } finally {
        disposePoint();
        disposeTransform();
      }
    }
    const decimals = EntitySummaryBuilder.decimalsFor(scene.unit);
    const bodyKind = SelectionResolver.bodyKindOf(owner.owner);
    return {
      shapeId: owner.owner.id, kind: 'vertex', index: owner.index,
      sceneObjectId: owner.object.id, sceneObjectName: owner.object.getName(),
      part: scene.findEnclosingPart(owner.object)?.partName ?? null,
      ...(bodyKind ? { bodyKind } : {}),
      summary: { form: 'vertex', center: point.toArray().map(value => EntitySummaryBuilder.round(value, decimals)) as [number, number, number] },
      ...(instance ? { instanceId: instance.instanceId, pose: instance.pose } : {}),
    };
  }

  /**
   * The body or curve each matched face/edge belongs to, its index in that
   * shape's face/edge list (the index `measure` and `hit_test` use), and the
   * leaf scene object that holds it. Sub-shape wrappers are cached per
   * shape, so identity matches first and `isSame` covers re-wrapped shapes.
   */
  private static ownersOf(entries: OwnerEntry[], shapes: Shape[]): (EntityOwner | null)[] {
    return shapes.map(shape => {
      const kind = SelectionResolver.kindOf(shape);
      for (const { object, owner } of entries) {
        if (kind === 'face' && !owner.isBody()) {
          continue;
        }
        const subShapes = SelectionResolver.indexedShapes(owner, kind);
        let index = subShapes.indexOf(shape);
        if (index < 0) {
          index = subShapes.findIndex(s => s.isSame(shape));
        }
        if (index >= 0) {
          return { object, owner, index };
        }
      }
      return null;
    });
  }

  /**
   * The list a face/edge index counts along: explorer order with hidden
   * edges still in their slots (`Shape.getIndexedShapes`), so an index from
   * hit_test, measure, the renderer or a highlight names the same entity on
   * a solid, a surface or a curve.
   */
  static indexedShapes(shape: Shape, kind: MeasureEntityKind): Shape[] {
    return shape.getIndexedShapes(kind);
  }

  /** A match's `bodyKind`: the owner's kind when it is a surface or a curve. */
  private static bodyKindOf(owner: Shape): ResolvedSelectionMatch['bodyKind'] {
    const kind = operandKindOf(owner);
    return kind === 'surface' || kind === 'curve' ? kind : undefined;
  }

  private static kindOf(shape: Shape): MeasureEntityKind {
    return shape instanceof Face ? 'face' : 'edge';
  }

  private static toMatch(
    scene: Scene,
    shape: Shape,
    owner: EntityOwner,
    instance: { instanceId: string; pose: MeasurePose } | undefined,
  ): ResolvedSelectionMatch {
    const kind = SelectionResolver.kindOf(shape);
    const part = scene.findEnclosingPart(owner.object);
    // Summarize the entity as its body's explorer lists it rather than as
    // the filter or a feature bucket wrapped it: that face is the one sure
    // to carry the orientation an outward normal is read from.
    const indexed = SelectionResolver.indexedShapes(owner.owner, kind)[owner.index] ?? shape;
    const bodyKind = SelectionResolver.bodyKindOf(owner.owner);
    const match: ResolvedSelectionMatch = {
      shapeId: owner.owner.id,
      kind,
      index: owner.index,
      sceneObjectId: owner.object.id,
      sceneObjectName: owner.object.getName(),
      part: part?.partName ?? null,
      ...(bodyKind ? { bodyKind } : {}),
      summary: SelectionResolver.summarize(indexed, kind, scene.unit, instance?.pose),
    };
    if (instance) {
      match.instanceId = instance.instanceId;
      match.pose = instance.pose;
    }
    return match;
  }

  /** The entity's summary, posed like `measure` poses assembly entities when a pose is given. */
  static summarize(shape: Shape, kind: MeasureEntityKind, unit: LengthUnit, pose?: MeasurePose): EntitySummary {
    let topo = shape.getShape();
    const disposers: (() => void)[] = [];
    if (pose) {
      const [trsf, disposeTrsf] = Convert.toGpTrsfPose(pose.position, pose.quaternion);
      const location = new (getOC().TopLoc_Location)(trsf);
      topo = topo.Moved(location, false);
      disposers.push(() => {
        location.delete();
        disposeTrsf();
      });
    }
    try {
      const classified = kind === 'face' ? classifyFace(topo) : classifyEdge(topo);
      return EntitySummaryBuilder.fromClassified(classified, unit);
    } finally {
      for (const dispose of disposers) {
        dispose();
      }
    }
  }
}
