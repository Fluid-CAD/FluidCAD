import {
  fetchSketchNames, gotoSource, isNameLookupCallee, type ExtrudeSketchProfileRef, type NameLookupCallee,
} from '../../api';
import { shapeEdgeIndices, shapeEdgeLines, type EdgeLine } from '../../helpers/edge-chains';
import { SceneIndex } from '../../helpers/scene-index';
import { findActiveSketch, isCurveObject } from '../../helpers/scene-utils';
import { SceneObjectPart, SceneObjectRender } from '../../types';
import { PickSlotChip } from '../pick-slot';
import { consumedLabel, consumerName } from './consumed-option';

/** A sketch or a curve a create-feature dialog can consume (profile or path). */
export type SketchProfileOption = {
  /** `active` is the sketch being edited (implicit consumption). */
  kind: 'active' | 'other';
  /**
   * What the producing statement is offered as: a sketch, or a curve. A
   * `curve` is a curve of its own (a helix, a curve tool's result, a loaded
   * curve — see {@link isCurveObject}), a bare wire: offered only where a
   * wire is valid (a sweep path, a loft guide), never as a planar profile.
   *
   * `curve` here is the kind of source, not a statement's kind: a composite
   * curve — whose row type and statement kind are also spelled `curve` — is
   * one such source among the others, told apart by {@link callee}.
   */
  feature: 'sketch' | 'curve';
  /**
   * A curve: its row's type, which is its statement's callee where the name
   * lookup knows one (`helix`); any other — a composite's `curve` among
   * them — is looked up by its line alone.
   */
  callee?: string;
  label: string;
  filePath: string;
  line: number;
  column: number;
  /** False while the sketch has nothing drawn — Apply is refused with a hint. */
  hasGeometry: boolean;
  /**
   * The display name of the feature that consumed the sketch or the curve
   * (hid it) in this world — the option is drawn no more, and the dialog
   * reveals it while it holds it. Absent for one still on screen.
   */
  consumer?: string;
};

/**
 * The sketches a feature could consume right now: the active sketch (the
 * active scope's last object, while sketch mode is on) first, then every
 * other sketch in scene order — those still rendering geometry and those a
 * feature already used (their consumer hid them, but a sketch is never used
 * up, so each is offered again, named after that consumer). The active
 * sketch is offered even while empty; Apply refuses it with a hint.
 */
export function collectSketchProfiles(sceneObjects: SceneObjectRender[]): SketchProfileOption[] {
  const tip = findActiveSketch(sceneObjects);
  const active = tip?.sourceLocation ? tip : undefined;

  const options: SketchProfileOption[] = [];
  if (active) {
    options.push(toOption(active, 'active', sceneObjects));
  }
  for (const obj of sceneObjects) {
    if (obj === active || obj.type !== 'sketch' || !obj.sourceLocation) {
      continue;
    }
    if (hasRenderedGeometry(obj, sceneObjects)) {
      options.push(toOption(obj, 'other', sceneObjects));
    } else if (obj.consumedBy !== undefined && hasHiddenGeometry(obj, sceneObjects)) {
      options.push(toConsumedOption(obj, sceneObjects));
    }
  }
  return options;
}

/**
 * The wire sources a path/guide slot can consume right now: every offered
 * sketch (see {@link collectSketchProfiles}) plus every curve object the
 * scene holds (see {@link isCurveObject}) — a curve is a bare wire, valid
 * exactly where a sketch is consumed as one (a sweep path, a loft guide).
 * Sketches keep their order (the active one first), curves follow, one
 * option per statement: the clones a copy or a repeat stamps carry its call
 * site, and the first row there names it. A curve a feature already used is
 * offered again like a sketch is, named after that consumer — its consumer
 * hid it, but a curve is never used up.
 */
export function collectWireSources(sceneObjects: SceneObjectRender[]): SketchProfileOption[] {
  const options = collectSketchProfiles(sceneObjects);
  const offered = new Set<string>();
  for (const obj of sceneObjects) {
    if (!obj.sourceLocation || !isCurveObject(obj, sceneObjects)) {
      continue;
    }
    const loc = obj.sourceLocation;
    const key = `${loc.filePath}:${loc.line}`;
    if (offered.has(key)) {
      continue;
    }
    offered.add(key);
    const consumer = consumerName(obj, sceneObjects);
    options.push({
      kind: 'other',
      feature: 'curve',
      callee: obj.type,
      label: consumedLabel(obj.name || 'Curve', consumer),
      filePath: loc.filePath,
      line: loc.line,
      column: loc.column,
      hasGeometry: true,
      consumer,
    });
  }
  return options;
}

/**
 * A sketch option as a create request names its profile: the active sketch
 * is consumed implicitly, any other is bound to a variable.
 */
export function sketchProfileRef(option: SketchProfileOption): ExtrudeSketchProfileRef {
  return {
    mode: option.kind === 'active' ? 'active' : 'bound',
    filePath: option.filePath,
    line: option.line,
    column: option.column,
  };
}

/**
 * Relabel options with the variable names their statements are bound to
 * ("spine — line 3"); unbound statements keep the plain label. Resolves over
 * the live buffer server-side, so it's async — callers apply the result if
 * the dialog is still armed on the same options. Each option resolves
 * against its statement's callee, one fetch per callee present; a curve
 * whose callee the lookup does not name resolves as `'any'`. `lookup` is
 * the name query, the server's unless a caller brings its own.
 */
export async function labelWithSketchNames(
  options: SketchProfileOption[],
  lookup: typeof fetchSketchNames = fetchSketchNames,
): Promise<SketchProfileOption[]> {
  if (options.length === 0) {
    return options;
  }
  const names = new Array<string | null>(options.length).fill(null);
  const byCallee = new Map<NameLookupCallee, number[]>();
  options.forEach((option, index) => {
    const named = option.feature === 'curve' ? option.callee : option.feature;
    const callee: NameLookupCallee | null = isNameLookupCallee(named) ? named : option.feature === 'curve' ? 'any' : null;
    if (callee) {
      byCallee.set(callee, [...(byCallee.get(callee) ?? []), index]);
    }
  });
  await Promise.all([...byCallee].map(async ([callee, indexes]) => {
    const resolved = await lookup(indexes.map(i => options[i].line), callee);
    indexes.forEach((optionIndex, i) => {
      names[optionIndex] = resolved[i];
    });
  }));
  return options.map((option, i) => {
    const name = names[i];
    if (!name) {
      return option;
    }
    return {
      ...option,
      label: option.kind === 'active' ? `Last Sketch — ${name}` : consumedLabel(name, option.consumer),
    };
  });
}


/**
 * A pick chip for a source-backed option (a sketch, axis or plane): its label
 * plus a muted, right-aligned line badge that jumps to the option's source
 * line. Callers pass the badge/removable flags; the line and its jump target
 * come from the option.
 */
export function sourceChip(
  option: { label: string; filePath: string; line: number; column: number },
  opts: { badge?: string; badgeMuted?: boolean; removable?: boolean } = {},
): PickSlotChip {
  return {
    label: option.label,
    badge: opts.badge,
    badgeMuted: opts.badgeMuted,
    removable: opts.removable,
    line: option.line,
    onGoto: () => gotoSource({ filePath: option.filePath, line: option.line, column: option.column }),
  };
}

/**
 * The edit-mode keep chip for any source slot (an axis, plane, face, path):
 * the statement's own expression, kept verbatim and not removable — a re-pick
 * is undone by its ✕, never the statement's own source.
 */
export function keepChip(text: string): PickSlotChip {
  return { label: `Current: ${text}`, badge: '●', removable: false };
}

/**
 * The edit-mode keep chip for a sketch slot: the statement's own profile
 * expression, or a bare "(implicit)" when the statement names no sketch and
 * consumes the last one (`extrude(25)`) — there is no expression to show.
 */
export function keepSketchChip(text: string | null): PickSlotChip {
  return {
    label: text === null ? 'Last Sketch (implicit)' : `Last Sketch: ${text}`,
    badge: '●',
    removable: false,
  };
}

/** A stable signature for "same options" checks across async relabeling. */
export function optionsSignature(options: SketchProfileOption[]): string {
  return options.map(o => `${o.feature}:${o.kind}:${o.filePath}:${o.line}`).join('|');
}

/** Resolve a timeline row to the sketch it belongs to (itself or its parent). */
export function resolveSketchRow(
  obj: SceneObjectRender,
  sceneObjects: SceneObjectRender[],
): SceneObjectRender | undefined {
  if (obj.type === 'sketch') {
    return obj;
  }
  const parent = SceneIndex.of(sceneObjects).parent(obj);
  return parent?.type === 'sketch' ? parent : undefined;
}

/**
 * Resolve a picked sketch-wire shape to its sketch: the shape belongs to a
 * sketch entity object (rect/circle/line — the sketch's children), whose
 * parent is the sketch itself.
 */
export function resolveSketchByShapeId(
  shapeId: string,
  sceneObjects: SceneObjectRender[],
): SceneObjectRender | undefined {
  // A shown consumed sketch draws its hidden wires — a click lands on those.
  const owner = sceneObjects.find(o => o.sceneShapes?.some(s => s.shapeId === shapeId)
    || o.hiddenShapes?.some(s => s.shapeId === shapeId));
  return owner ? resolveSketchRow(owner, sceneObjects) : undefined;
}

/**
 * Resolve a timeline row to the wire source it belongs to: a curve object's
 * row is its own source (it carries its wire on itself); anything else
 * resolves like a sketch row. For the wire-consuming slots (sweep path, loft
 * guides).
 */
export function resolveWireRow(
  obj: SceneObjectRender,
  sceneObjects: SceneObjectRender[],
): SceneObjectRender | undefined {
  if (isCurveObject(obj, sceneObjects)) {
    return obj;
  }
  return resolveSketchRow(obj, sceneObjects);
}

/** Whether the row carries this shape, drawn or — on a row shown again after its consumer hid it — hidden. */
function holdsShape(obj: SceneObjectRender, shapeId: string): boolean {
  return obj.sceneShapes?.some(s => s.shapeId === shapeId) === true
    || obj.hiddenShapes?.some(s => s.shapeId === shapeId) === true;
}

/**
 * Resolve a picked shape to its wire source: a curve object owns its wire
 * shape directly; sketch wires resolve through their entity object's parent.
 */
export function resolveWireByShapeId(
  shapeId: string,
  sceneObjects: SceneObjectRender[],
): SceneObjectRender | undefined {
  const curve = resolveCurveObjectByShapeId(shapeId, sceneObjects);
  if (curve) {
    return curve;
  }
  const owner = sceneObjects.find(o => holdsShape(o, shapeId));
  return owner ? resolveSketchRow(owner, sceneObjects) : undefined;
}

/**
 * The curve object a picked edge belongs to, or undefined for an edge of a
 * solid, a surface or a sketch: the whole object, named as its statement
 * (`sweep(profile, spring)`), not a raw edge pick. What a row that takes
 * statements only (a loft's guides, a custom feature's wire) reads a click
 * on a curve as; a row that takes edges reads it through
 * {@link resolveCurveClick}, which may stand for one curve of the object.
 */
export function resolveCurveObjectByShapeId(
  shapeId: string,
  sceneObjects: SceneObjectRender[],
): SceneObjectRender | undefined {
  return sceneObjects.find(o => holdsShape(o, shapeId) && isCurveObject(o, sceneObjects));
}

/**
 * One curve of a curve object as this render draws it: the wire or the
 * lone edge it is (`shapeId`), its edges by their index in it, and its
 * place among the object's curves (`index`) — what finds it again once a
 * render has re-minted the ids.
 */
export type ObjectCurve = { shapeId: string; index: number; edges: number[] };

/**
 * What a click on an edge of a curve object stands for, the one rule every
 * row that takes a curve shares: the whole object while it holds one curve
 * (a helix, a composite), else the curve the edge lies on (one loop of an
 * intersection), every edge of it. Undefined for an edge of anything else:
 * a solid, a surface, a sketch.
 */
export type CurveClick =
  | { kind: 'whole'; row: SceneObjectRender }
  | { kind: 'curve'; row: SceneObjectRender; curve: ObjectCurve };

/** {@link CurveClick}: what a click on the edge drawn by shape `shapeId` takes. */
export function resolveCurveClick(shapeId: string, sceneObjects: SceneObjectRender[]): CurveClick | undefined {
  const row = resolveCurveObjectByShapeId(shapeId, sceneObjects);
  if (!row) {
    return undefined;
  }
  const curve = row.sourceLocation ? curveOfObject(row.sourceLocation, sceneObjects, shapeId) : undefined;
  return curve ? { kind: 'curve', row, curve } : { kind: 'whole', row };
}

/**
 * The curves of the curve object made at `loc`, in the order it holds
 * them (`CurveObject`'s shapes: one per wire or loose edge), each with its
 * edges — as many as its `edges()` bucket lists, curve after curve.
 */
export function objectCurves(loc: { filePath: string; line: number }, sceneObjects: SceneObjectRender[]): ObjectCurve[] {
  return wireShapeParts(loc, sceneObjects)
    .map((part, index) => ({ shapeId: part.shapeId!, index, edges: shapeEdgeIndices(part) }));
}

/**
 * One curve of the object made at `loc` taken on its own, where the object
 * holds several: the one drawn as `shapeId`, or the one at `index` among
 * them. Undefined where it holds one curve — taken whole — or no such one.
 */
export function curveOfObject(
  loc: { filePath: string; line: number },
  sceneObjects: SceneObjectRender[],
  at: string | number,
): ObjectCurve | undefined {
  const curves = objectCurves(loc, sceneObjects);
  return curves.length > 1 ? curves.find(curve => typeof at === 'number' ? curve.index === at : curve.shapeId === at) : undefined;
}

/**
 * The wire parts a source renders — a curve object's own non-meta, non-guide
 * shapes (every row at its statement: a copy's clones carry its call site),
 * or a sketch's direct children's, mirroring what SketchMesh draws as wire
 * lines. Addressed by source location like the options, so it re-resolves
 * after every render.
 */
function wireShapeParts(
  option: { filePath: string; line: number },
  sceneObjects: SceneObjectRender[],
): SceneObjectPart[] {
  const rows = sceneObjects.filter(o => o.sourceLocation?.filePath === option.filePath
    && o.sourceLocation?.line === option.line);
  // A consumed source's wires are its hidden shapes — the dialog that holds
  // it reveals them, so they are the highlight targets too.
  const drawn = (obj: SceneObjectRender): SceneObjectPart[] =>
    [...(obj.sceneShapes ?? []), ...(obj.hiddenShapes ?? [])].filter(s => !s.isMetaShape && !s.isGuide && s.shapeId);
  const sketch = rows.find(o => o.type === 'sketch');
  if (sketch) {
    return SceneIndex.of(sceneObjects).children(sketch.id).flatMap(drawn);
  }
  // A curve object carries its wires on its own rows — there are no children.
  return rows.filter(o => isCurveObject(o, sceneObjects)).flatMap(drawn);
}

/**
 * Shape ids of the wires a sketch renders. These are the highlight targets
 * for a sketch selected in a create dialog.
 */
export function sketchWireShapeIds(
  option: { filePath: string; line: number },
  sceneObjects: SceneObjectRender[],
): string[] {
  return wireShapeParts(option, sceneObjects).map(s => s.shapeId!);
}

/**
 * Every edge the wires of a sketch or a curve render, as the scene draws
 * it — what tells whether the source is open or closed; null when one of
 * its wires carries no line to read.
 */
export function wireEdgeLines(
  option: { filePath: string; line: number },
  sceneObjects: SceneObjectRender[],
): EdgeLine[] | null {
  const lines = wireShapeParts(option, sceneObjects).map(shapeEdgeLines);
  return lines.every((wire): wire is EdgeLine[] => wire !== null) ? lines.flat() : null;
}

/**
 * The source's whole rendered geometry is one edge — what a slot taking a
 * bare edge (a from-edge plane's base) can consume. A helix always qualifies;
 * a sketch or another curve only while it draws a single curve, since the
 * expression addresses the source as a whole and a multi-segment one
 * resolves to a wire, not an edge.
 */
export function isSingleEdgeWire(
  option: { filePath: string; line: number },
  sceneObjects: SceneObjectRender[],
): boolean {
  const parts = wireShapeParts(option, sceneObjects);
  return parts.length === 1 && parts[0].shapeType === 'edge';
}

function toOption(
  obj: SceneObjectRender,
  kind: 'active' | 'other',
  sceneObjects: SceneObjectRender[],
): SketchProfileOption {
  const loc = obj.sourceLocation!;
  return {
    kind,
    feature: 'sketch',
    label: kind === 'active' ? 'Last Sketch' : 'Sketch',
    filePath: loc.filePath,
    line: loc.line,
    column: loc.column,
    hasGeometry: hasRenderedGeometry(obj, sceneObjects),
  };
}

/** A consumed sketch as an option: the consumer's display name rides along for the label. */
function toConsumedOption(obj: SceneObjectRender, sceneObjects: SceneObjectRender[]): SketchProfileOption {
  const name = consumerName(obj, sceneObjects) ?? 'a feature';
  return {

    ...toOption(obj, 'other', sceneObjects),
    label: consumedLabel('Sketch', name),
    hasGeometry: true,
    consumer: name,
  };
}

/**
 * A sketch's drawn geometry renders on its child objects (each entity — rect,
 * circle, line — is its own scene object under the sketch), so the whole
 * subtree counts, not just the sketch's own shapes.
 */
function hasRenderedGeometry(obj: SceneObjectRender, sceneObjects: SceneObjectRender[]): boolean {
  return SceneIndex.of(sceneObjects).hasRenderedGeometry(obj);
}

/** A consumed sketch whose entities carry the wires their consumer hid. */
function hasHiddenGeometry(obj: SceneObjectRender, sceneObjects: SceneObjectRender[]): boolean {
  return SceneIndex.of(sceneObjects).children(obj.id)
    .some(child => (child.hiddenShapes ?? []).some(s => !s.isMetaShape && !s.isGuide && (s.meshes?.length ?? 0) > 0));
}

