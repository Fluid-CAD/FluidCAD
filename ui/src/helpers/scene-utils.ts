import { SceneObjectPart, SceneObjectRender, SourceLocation } from '../types';
import { SceneIndex } from './scene-index';

/**
 * Objects the timeline never lists: a lazy select's reference holder, a lazy
 * vertex's anchor holder (`sel.center()` inside `connector(…)`), and the
 * internal inputs a statement builds for itself (the plane behind
 * `sketch('xy', …)`) — they have no statement of their own, so a row would
 * offer navigation and edits that belong to the statement they serve.
 *
 * Shared with hosts that walk the build the way the panel does (the browser
 * viewer's replay), so "what counts as a step" has one definition.
 */
/** A source location's identity across renders (scene ids change every render). */
export function sourceLocKey(loc: SourceLocation): string {
  return `${loc.filePath}:${loc.line}:${loc.column}`;
}

/**
 * Whether a row can be drawn again after its consumer hid it: a sketch, plane
 * or axis a feature used (`consumedBy`), and a statement of its own — an
 * internal object (the plane a sketch builds for itself, a plane written
 * inline in another call) has no row to show it from and shares its call's
 * source location.
 */
export function isShowableConsumedRow(obj: SceneObjectRender): boolean {
  return obj.consumedBy !== undefined && obj.internal !== true && obj.sourceLocation !== undefined;
}

/**
 * Whether a row that still draws can be hidden from the timeline eye: a
 * sketch, plane or axis no feature has used yet (a plane read by a filter,
 * a profile kept for later), with a statement of its own. The counterpart of
 * {@link isShowableConsumedRow}: between them every sketch, plane and axis
 * row with a statement carries an eye.
 */
export function isHideableRow(obj: SceneObjectRender): boolean {
  return (obj.type === 'sketch' || obj.type === 'plane' || obj.type === 'axis')
    && obj.consumedBy === undefined && obj.visible !== false
    && obj.internal !== true && obj.sourceLocation !== undefined;
}

/**
 * The shown rows (the timeline eye's source-location keys) carried over a
 * rebuild. An apply can move a shown row's statement along its line — a hole
 * placed on a shown sketch binds it, `sketch(…)` becoming `const s =
 * sketch(…)` — and the row keeps its eye under the new key: the row of the
 * same type on the same line. Every other key is kept as it is.
 */
export function carryShownKeys(
  keys: ReadonlySet<string>,
  prev: SceneObjectRender[],
  next: SceneObjectRender[],
): Set<string> {
  const carried = new Set<string>();
  const nextKeys = new Set(next.flatMap(obj => obj.sourceLocation ? [sourceLocKey(obj.sourceLocation)] : []));
  for (const key of keys) {
    if (nextKeys.has(key)) {
      carried.add(key);
      continue;
    }
    const moved = prev
      .filter(obj => obj.sourceLocation && sourceLocKey(obj.sourceLocation) === key && obj.internal !== true)
      .flatMap(obj => next.filter(other => other.type === obj.type && other.internal !== true
        && other.sourceLocation?.filePath === obj.sourceLocation!.filePath
        && other.sourceLocation.line === obj.sourceLocation!.line));
    if (moved.length === 0) {
      carried.add(key);
    }
    for (const row of moved) {
      carried.add(sourceLocKey(row.sourceLocation!));
    }
  }
  return carried;
}

/**
 * The rows of a file that stand for a statement the code wrote, one a
 * statement, in the order they are written. A statement's own selections
 * (`flange(20, base.endEdges())` lists the edges it picked as a `select` row
 * at the flange's place), the objects that only serve another's build, and
 * what is drawn inside a sketch are left out; a repeat's copies share its
 * call site, and the repeat stands for them.
 */
function statementRowsIn(filePath: string, rows: SceneObjectRender[]): SceneObjectRender[] {
  const byId = new Map(rows.map(row => [row.id, row]));
  const seen = new Set<string>();
  return rows.filter(row => {
    if (row.internal === true || row.type === 'select' || row.sourceLocation?.filePath !== filePath) {
      return false;
    }
    if (row.parentId && byId.get(row.parentId)?.type === 'sketch') {
      return false;
    }
    const key = `${row.sourceLocation.line}:${row.sourceLocation.column}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/**
 * The row of the statement written at `loc`: for a repeat the repeat
 * itself, its copies coming after it. Undefined when no statement is there.
 */
export function statementRowAt(loc: SourceLocation, rows: SceneObjectRender[]): SceneObjectRender | undefined {
  return statementRowsIn(loc.filePath, rows)
    .find(row => row.sourceLocation!.line === loc.line && row.sourceLocation!.column === loc.column);
}

/**
 * How much two rows of one type read as the same statement: one for being
 * of that type, four for the name the user gave both, up to two for their
 * values — the share of them that are equal, since a row also lists what
 * the build derived (a flange's edge is shorter once a neighbour mitres
 * it) — and a little for standing on the same line.
 */
function statementLikeness(a: SceneObjectRender, b: SceneObjectRender): number {
  const named = a.hasCustomName === true && b.hasCustomName === true && a.name === b.name;
  const [mine, theirs] = [a.object ?? {}, b.object ?? {}] as Record<string, unknown>[];
  const keys = [...new Set([...Object.keys(mine), ...Object.keys(theirs)])];
  const equal = keys.filter(key => JSON.stringify(mine[key]) === JSON.stringify(theirs[key])).length;
  const values = keys.length === 0 ? 1 : equal / keys.length;
  return 1 + (named ? 4 : 0) + 2 * values + (a.sourceLocation!.line === b.sourceLocation!.line ? 0.1 : 0);
}

/**
 * Where the statement at `loc` is after a rebuild: the location of its row
 * among `next`, or null when the statement is gone. What view state that
 * belongs to one statement (the face a flat pattern lies on) is carried by.
 *
 * It goes further than {@link carryShownKeys}, which follows a row along
 * its own line only: statements added or removed above it move a statement
 * to another line, and it is followed there. The statements of the file,
 * before and after, are matched in the order they are written, a statement
 * only ever with one of its type; the matching that keeps the most alike
 * ({@link statementLikeness}) is taken, so a statement is told from its
 * neighbours by what stands around it, by the name the user gave it and by
 * its values. A statement that cannot be found is null. Two statements
 * with no name and the same values, written one after the other, cannot be
 * told apart when one of them goes.
 */
export function followStatement(
  loc: SourceLocation,
  prev: SceneObjectRender[],
  next: SceneObjectRender[],
): SourceLocation | null {
  const was = statementRowAt(loc, prev);
  if (!was) {
    return null;
  }
  const [before, after] = [statementRowsIn(loc.filePath, prev), statementRowsIn(loc.filePath, next)];
  const alike = (i: number, j: number) => (before[i].type === after[j].type ? statementLikeness(before[i], after[j]) : -Infinity);
  // The pairing, in order, that keeps the most alike: best[i][j] over the rows from i and j on.
  const best = before.map(() => after.map(() => 0));
  const score = (i: number, j: number) => (i < before.length && j < after.length ? best[i][j] : 0);
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      best[i][j] = Math.max(alike(i, j) + score(i + 1, j + 1), score(i + 1, j), score(i, j + 1));
    }
  }
  for (let i = 0, j = 0; i < before.length && j < after.length;) {
    if (best[i][j] === alike(i, j) + score(i + 1, j + 1)) {
      if (before[i] === was) {
        const found = after[j].sourceLocation!;
        return { filePath: found.filePath, line: found.line, column: found.column };
      }
      i++;
      j++;
    } else if (best[i][j] === score(i + 1, j)) {
      i++;
    } else {
      j++;
    }
  }
  return null;
}

/**
 * A consumed row as its shown form: it reads visible and draws the shapes its
 * consumer hid (a plane's quad, an axis's line) along with any it still
 * draws. The same object when nothing changes.
 */
export function rowWithHiddenShapes(obj: SceneObjectRender): SceneObjectRender {
  if (obj.hiddenShapes?.length) {
    return { ...obj, visible: true, sceneShapes: [...obj.sceneShapes, ...obj.hiddenShapes] };
  }
  return obj.visible === false ? { ...obj, visible: true } : obj;
}

/**
 * A consumed row and its children as their shown form: the row reads
 * visible, and every row under it draws its hidden shapes too (a sketch's
 * removal lands on its entity rows). The other rows are the same objects.
 * For the mesh of an object the user showed again (the timeline eye) or a
 * dialog revealed.
 */
export function withHiddenShapes(row: SceneObjectRender, sceneObjects: SceneObjectRender[]): SceneObjectRender[] {
  const children = new Set(SceneIndex.of(sceneObjects).children(row.id));
  return sceneObjects.map(obj => obj === row || children.has(obj) ? rowWithHiddenShapes(obj) : obj);
}


export function isHiddenTimelineRow(obj: SceneObjectRender): boolean {
  return obj.uniqueType === 'lazy-select' || obj.uniqueType === 'lazy-vertex' || obj.internal === true;
}

/**
 * Scene indexes a build replay stops at, in order: the rows the timeline
 * lists at the top level — one per statement in the file, not the geometry
 * each statement builds for itself. Indexes are positions in `sceneObjects`,
 * which is exactly what {@link EngineClient.rollback} takes.
 */
export function timelineStepIndexes(sceneObjects: SceneObjectRender[]): number[] {
  const steps: number[] = [];
  sceneObjects.forEach((obj, index) => {
    if (obj.parentId == null && !isHiddenTimelineRow(obj)) {
      steps.push(index);
    }
  });
  return steps;
}

export function isTopLevel(obj: SceneObjectRender, sceneObjects: SceneObjectRender[]): boolean {
  return SceneIndex.of(sceneObjects).isTopLevel(obj);
}

/**
 * The timeline's active part, injected by main.ts from the ActivePartTracker
 * — null while the user works at the file's top level. The tracker re-syncs
 * against every render before the scope helpers below run (see the
 * scene-rendered handler), so matching its location by exact file + line is
 * safe — a shifted or renamed part row has already been re-adopted.
 */
let activePartLocationProvider: () => SourceLocation | null = () => null;

export function setActivePartLocationProvider(provider: () => SourceLocation | null): void {
  activePartLocationProvider = provider;
}

/** The part row the timeline's active part resolves to in this scene, if any. */
export function findActivePart(sceneObjects: SceneObjectRender[]): SceneObjectRender | undefined {
  const loc = activePartLocationProvider();
  if (!loc) {
    return undefined;
  }
  return sceneObjects.find(o => o.type === 'part' && !o.parentId
    && o.sourceLocation?.filePath === loc.filePath && o.sourceLocation?.line === loc.line);
}

/**
 * The row in `next` that stands for `prev` after a rebuild. Scene object
 * ids are minted per build and survive only when the scene compare matches
 * the object unchanged, so any UI state keyed by id (the active part, a
 * collapsed timeline group) has to be re-adopted from the row's identity in
 * the source: same file + line + type first — an edit inside a container
 * keeps its own line — then same file + name + type, which survives a
 * shifted line (an insert above the statement). Rows without a source
 * location have no identity to carry over.
 */
export function findMatchingRow(
  prev: SceneObjectRender,
  next: SceneObjectRender[],
): SceneObjectRender | undefined {
  const loc = prev.sourceLocation;
  if (!loc) {
    return undefined;
  }
  const sameKind = (o: SceneObjectRender) => o.type === prev.type
    && o.sourceLocation?.filePath === loc.filePath;
  return next.find(o => sameKind(o) && o.sourceLocation!.line === loc.line)
    ?? (prev.name ? next.find(o => sameKind(o) && o.name === prev.name) : undefined);
}

/**
 * The part() row an object belongs to — the nearest `type === 'part'`
 * ancestor of its parentId chain — or undefined for a top-level object (or
 * one nested only in non-part containers).
 */
export function findEnclosingPartRow(
  obj: SceneObjectRender,
  sceneObjects: SceneObjectRender[],
): SceneObjectRender | undefined {
  return SceneIndex.of(sceneObjects).enclosing(obj, 'part');
}

/**
 * The rows of the active scope, in scene order: the active part's direct
 * children while a part is active, else the file's top-level rows — its
 * statements and its parts, listed where the file wrote them (the engine
 * renders in timeline order, a part at its `part()` call). New statements
 * land at the end of this scope, so its tail is "where the user is working".
 */
export function activeScopeObjects(sceneObjects: SceneObjectRender[]): SceneObjectRender[] {
  const part = findActivePart(sceneObjects);
  if (part) {
    return [...SceneIndex.of(sceneObjects).children(part.id)];
  }
  return sceneObjects.filter(o => !o.parentId);
}

/**
 * The "active" feature — the last object of the active scope. With a part
 * active this is that part's last feature (an empty part has none), NOT the
 * scene's last object: another part further down may keep building, but the
 * user is editing here. At the top level it is the file's last row, which is
 * a part row when the file ends in a part. Returned regardless of visibility
 * so a non-sketch tip with no shapes doesn't fall through to an earlier
 * sketch and wrongly enter sketch mode.
 */
export function findActiveObject(sceneObjects: SceneObjectRender[]): SceneObjectRender | undefined {
  const scope = activeScopeObjects(sceneObjects);
  return scope.length > 0 ? scope[scope.length - 1] : undefined;
}

/**
 * The sketch the active scope ends in while it is still open for editing —
 * the one thing every sketch-mode derivation keys off (camera lock, sketch
 * toolbar, dialog adoption, timeline gating). A trailing sketch that carries
 * `.close()` is finished: the scope ends in it, but nothing enters sketch
 * mode for it, so it reads as no active sketch here. So does one a feature
 * already took (`consumedBy`): the top level can end in a sketch a part body
 * above it extruded — a part body builds after the top level, so it may read
 * a sketch written below it — and that sketch is used, not drawn.
 */
export function findActiveSketch(sceneObjects: SceneObjectRender[]): SceneObjectRender | undefined {
  const active = findActiveObject(sceneObjects);
  return active?.type === 'sketch' && active.closed !== true && active.consumedBy === undefined ? active : undefined;
}

/**
 * Which sketch `sketch` is, in a form that survives the edits made inside it:
 * its file and its place among that file's sketch rows. Row ids (parent ids
 * included) are minted fresh by every build, and the statement's source
 * location moves when an emission adds an import above it, so neither can
 * tell "the same sketch, edited" from "another sketch, opened".
 */
export function sketchIdentityKey(sceneObjects: SceneObjectRender[], sketch: SceneObjectRender): string {
  const filePath = sketch.sourceLocation?.filePath ?? '';
  let ordinal = 0;
  for (const obj of sceneObjects) {
    if (obj === sketch) {
      break;
    }
    if (obj.type === 'sketch' && obj.sourceLocation?.filePath === filePath) {
      ordinal++;
    }
  }
  return `${filePath}#${ordinal}`;
}

/**
 * The rows a part-scoped rollback truncates: the scoped part's row and every
 * descendant. Null without a scope part (global rollback / full render). A
 * single forward pass suffices — parents always precede their descendants in
 * the flat list, even when lazily materialized parts interleave.
 */
export function rollbackScopeIds(sceneObjects: SceneObjectRender[], scopePartId: string | null): Set<string> | null {
  if (scopePartId === null) {
    return null;
  }
  const ids = new Set<string>([scopePartId]);
  for (const obj of sceneObjects) {
    if (obj.parentId != null && obj.id != null && ids.has(obj.parentId)) {
      ids.add(obj.id);
    }
  }
  return ids;
}

/**
 * Whether a render at this stop actually hides anything. A global rollback
 * hides the flat tail past the stop; a part-scoped one hides only the scoped
 * part's rows past it — so a scoped stop on the part's LAST feature hides
 * nothing and the view IS the full render. That distinction, not
 * `stop === length - 1`, decides rollback state: sketch-mode entry, service
 * interactivity, and the timeline's navigation guard all key off it.
 */
export function isRollbackViewTruncated(
  sceneObjects: SceneObjectRender[],
  rollbackStop: number,
  scopePartId: string | null,
): boolean {
  const scopedIds = rollbackScopeIds(sceneObjects, scopePartId);
  if (scopedIds === null) {
    return rollbackStop < sceneObjects.length - 1;
  }
  for (let i = rollbackStop + 1; i < sceneObjects.length; i++) {
    const id = sceneObjects[i].id;
    if (id != null && scopedIds.has(id)) {
      return true;
    }
  }
  return false;
}

/** What a rendered shape stands for in the model: a solid, a surface or a curve. */
export type ModelShapeKind = 'solid' | 'surface' | 'curve';

/** The kinds a body can be: what colour paints. */
export const BODY_KINDS: readonly ModelShapeKind[] = ['solid', 'surface'];

/** Every kind: what a move or a copy takes when it is named — a curve moves with the bodies. */
export const MODEL_KINDS: readonly ModelShapeKind[] = ['solid', 'surface', 'curve'];

/**
 * The kind a rendered shape stands for, or null for what is not material of
 * the model: a meta or guide shape (a plane's quad, a guide sketch), a loose
 * face or vertex.
 */
export function modelShapeKind(shape: SceneObjectPart): ModelShapeKind | null {
  if (shape.isMetaShape || shape.isGuide) {
    return null;
  }
  switch (shape.shapeType) {
    case 'solid':
    case 'surface':
      return shape.shapeType;
    case 'wire':
    case 'edge':
      return 'curve';
    default:
      return null;
  }
}

/** The kind of the body or curve drawn as `shapeId` in the scene ({@link modelShapeKind}), or null when none draws it. */
export function modelShapeKindOf(shapeId: string, sceneObjects: SceneObjectRender[]): ModelShapeKind | null {
  for (const obj of sceneObjects) {
    const shape = obj.sceneShapes?.find(own => own.shapeId === shapeId);
    if (shape) {
      return modelShapeKind(shape);
    }
  }
  return null;
}

/**
 * The shapes of `obj` that are material of one of `kinds`. Lines count as a
 * curve only on a row that is one of its own (a helix, a loaded curve): a
 * sketch's lines are a profile to build from, and a selection's edges belong
 * to the body they were picked on.
 */
export function modelShapesOf(
  obj: SceneObjectRender,
  sceneObjects: SceneObjectRender[],
  kinds: readonly ModelShapeKind[],
): SceneObjectPart[] {
  return (obj.sceneShapes ?? []).filter(shape => {
    const kind = modelShapeKind(shape);
    return kind !== null && kinds.includes(kind) && (kind !== 'curve' || isCurveRow(obj, sceneObjects));
  });
}

/**
 * How many faces a drawn body has: its topology's faces, or — where the
 * payload carries none — the faces its meshes map triangles to.
 */
export function faceCountOf(shape: SceneObjectPart): number {
  if (shape.faceVertices) {
    return shape.faceVertices.length;
  }
  let highest = -1;
  for (const mesh of shape.meshes) {
    for (const face of mesh.faceMapping ?? []) {
      highest = Math.max(highest, face);
    }
  }
  return highest + 1;
}

/**
 * The shape ids of everything of `kinds` the row holds — every body and
 * curve by default: what lights up while a dialog holds the row as a whole
 * object.
 */
export function modelShapeIdsOf(
  obj: SceneObjectRender,
  sceneObjects: SceneObjectRender[],
  kinds: readonly ModelShapeKind[] = MODEL_KINDS,
): string[] {
  return modelShapesOf(obj, sceneObjects, kinds).flatMap(shape => shape.shapeId ? [shape.shapeId] : []);
}

function isCurveRow(obj: SceneObjectRender, sceneObjects: SceneObjectRender[]): boolean {
  return obj.type !== 'sketch' && ownsGeometry(obj)
    && SceneIndex.of(sceneObjects).enclosing(obj, 'sketch') === undefined;
}

/** A selection and a lazy accessor name what other rows hold; an internal row has no statement to name. */
function ownsGeometry(obj: SceneObjectRender): boolean {
  return obj.type !== 'select' && !isHiddenTimelineRow(obj);
}

/**
 * The shapes a row holds for a later feature to read: the ones it draws, or
 * — on a row its consumer hid (`consumedBy`) — the ones that consumer took
 * off the screen, which stay readable. Meta and guide shapes are not held.
 */
function heldShapes(obj: SceneObjectRender): SceneObjectPart[] {
  const material = (shapes: SceneObjectPart[] | undefined): SceneObjectPart[] =>
    (shapes ?? []).filter(shape => !shape.isMetaShape && !shape.isGuide);
  const drawn = material(obj.sceneShapes);
  return drawn.length > 0 || obj.consumedBy === undefined ? drawn : material(obj.hiddenShapes);
}

/**
 * Whether the row stands in the scene as a curve of its own: a helix, a
 * curve tool's result, a loaded curve, a copy of one. Everything it holds is
 * an edge or a wire, and it holds at least one. A click on one of its edges
 * means the whole object — or, where it holds several curves, the one the
 * edge lies on — where an edge of a solid or a surface is taken by itself.
 *
 * It is asked of what the row holds, never of its type, so a tool that
 * leaves a curve is known for it without being listed anywhere (the engine
 * asks the same of the scene: `Producers.isCurveProducer`). A sketch is not
 * one here — its lines are on its entity rows, and it is offered through
 * its own collectors — nor is the geometry inside one, a selection or a
 * lazy accessor.
 */
export function isCurveObject(obj: SceneObjectRender, sceneObjects: SceneObjectRender[]): boolean {
  if (!isCurveRow(obj, sceneObjects)) {
    return false;
  }
  const held = heldShapes(obj);
  return held.length > 0 && held.every(shape => modelShapeKind(shape) === 'curve');
}

/**
 * Whether the row holds at least one surface: a surface tool's result, a
 * loaded surface, a copy of one. It may hold solids and curves beside it. A
 * click on a face of one of its surfaces means the whole object, where a
 * face of a solid is taken by itself (the engine's `Producers.holdsSurface`).
 */
export function holdsSurface(obj: SceneObjectRender): boolean {
  return ownsGeometry(obj) && heldShapes(obj).some(shape => modelShapeKind(shape) === 'surface');
}

function sceneHolds(sceneObjects: SceneObjectRender[], kind: ModelShapeKind): boolean {
  return sceneObjects.some(obj => modelShapesOf(obj, sceneObjects, [kind]).length > 0);
}

/** The scene holds a solid: what the tools that reshape or cut solids need. */
export function hasSolid(sceneObjects: SceneObjectRender[]): boolean {
  return sceneHolds(sceneObjects, 'solid');
}

/** The scene holds a surface. */
export function hasSurface(sceneObjects: SceneObjectRender[]): boolean {
  return sceneHolds(sceneObjects, 'surface');
}

/** The scene holds a curve of its own: a helix, a loaded curve — a sketch's lines are not one. */
export function hasCurve(sceneObjects: SceneObjectRender[]): boolean {
  return sceneHolds(sceneObjects, 'curve');
}

/** The scene holds a sketch with an edge drawn: a curve to build from, where {@link hasCurve} counts only curves of their own. */
export function hasSketchEdge(sceneObjects: SceneObjectRender[]): boolean {
  const index = SceneIndex.of(sceneObjects);
  return sceneObjects.some(row => index.enclosing(row, 'sketch') !== undefined
    && (row.sceneShapes ?? []).some(shape => !shape.isMetaShape && !shape.isGuide
      && (shape.shapeType === 'edge' || shape.shapeType === 'wire')));
}

/** The object carries real material: a body (a solid or a surface), not a meta or guide shape. */
function hasBodyShape(obj: SceneObjectRender): boolean {
  return obj.sceneShapes?.some(s => {
    const kind = modelShapeKind(s);
    return kind === 'solid' || kind === 'surface';
  }) === true;
}

/**
 * Nothing in the render is material a feature could work *on* — no solids
 * and no surfaces. Everything else a document can hold at this point is an
 * input: planes, axes, a `select()` overlay, a helix (a wire — you sweep a
 * profile along it), or a sketch (a profile — you extrude it). Those leave
 * the scene as empty as a blank file. See {@link Viewer.sceneIsEmpty}.
 */
export function isSceneEmpty(sceneObjects: SceneObjectRender[]): boolean {
  return !sceneObjects.some(hasBodyShape);
}
