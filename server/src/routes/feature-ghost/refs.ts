// Parsing the geometry references a ghost request carries: axes, paths, sections, entities, planes.

import type {
  GhostAxisRef,
  GhostDirectionRef,
  GhostEndRef,
  GhostEntityRef,
  GhostExtrudeProfileRef,
  GhostExtrudeTargetRef,
  GhostFaceRef,
  GhostGuideRef,
  GhostHelixSourceRef,
  GhostOperandRef,
  GhostPathRef,
  GhostPlaneBaseRef,
  GhostPlaneRef,
  GhostSectionRef,
  GhostSketchAxisRef,
} from '../../fluidcad-server/index.ts';
import type { OperandRowKind } from '../../apply-feature-edit/index.ts';
import { STANDARD_AXES, STANDARD_PLANES, type GhostBody } from './vocabulary.ts';

/**
 * An axis slot (revolve, helix, repeat, rotate, copy), narrowed to the forms
 * the kernel resolves: a world axis, an `axis()` statement, a picked edge,
 * or a connector — its Z axis through its origin. Anything else — a keep
 * chip the client failed to resolve, a malformed pick — is a bad request,
 * not a silent fall back to a world axis.
 */
export function parseAxis(value: GhostBody['axis']): GhostAxisRef | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const connector = parseConnectorAxis(value);
  if (connector !== undefined) {
    return connector;
  }
  if (value.kind === 'standard') {
    return typeof value.axis === 'string' && STANDARD_AXES.includes(value.axis)
      ? { kind: 'standard', axis: value.axis as 'x' | 'y' | 'z' }
      : null;
  }
  if (value.kind === 'axis') {
    return typeof value.filePath === 'string' && typeof value.line === 'number'
      ? { kind: 'axis', filePath: value.filePath, line: value.line }
      : null;
  }
  if (value.kind === 'edge') {
    return typeof value.shapeId === 'string' && typeof value.index === 'number'
      ? { kind: 'edge', shapeId: value.shapeId, index: value.index }
      : null;
  }
  return null;
}

/**
 * A connector standing for an axis: its `connector()` statement by call
 * site, plus the slot of one of its copies (a whole number from 0). Null for
 * a malformed one; undefined when the value is no connector ref at all.
 */
function parseConnectorAxis(value: unknown): { kind: 'connector'; filePath: string; line: number; slot?: number } | null | undefined {
  const ref = value as { kind?: unknown; filePath?: unknown; line?: unknown; slot?: unknown };
  if (ref?.kind !== 'connector') {
    return undefined;
  }
  if (typeof ref.filePath !== 'string' || typeof ref.line !== 'number') {
    return null;
  }
  if (ref.slot !== undefined && !(Number.isSafeInteger(ref.slot) && (ref.slot as number) >= 0)) {
    return null;
  }
  return ref.slot === undefined
    ? { kind: 'connector', filePath: ref.filePath, line: ref.line }
    : { kind: 'connector', filePath: ref.filePath, line: ref.line, slot: ref.slot as number };
}

/**
 * A direction slot (a tool's `.direction(…)`): every form of {@link parseAxis}
 * — a world axis, an `axis()` statement, a picked edge, a connector — plus
 * the planes that stand for their normal: an origin plane, a `plane()`
 * statement, a picked face. As with the axis slot, anything else is a bad
 * request, not a silent fall back to a world axis.
 */
export function parseDirection(value: unknown): GhostDirectionRef | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const direction = value as { kind?: unknown; plane?: unknown; filePath?: unknown; line?: unknown; shapeId?: unknown; index?: unknown };
  if (direction.kind === 'standard-plane') {
    return typeof direction.plane === 'string' && STANDARD_PLANES.includes(direction.plane)
      ? { kind: 'standard-plane', plane: direction.plane as 'xy' | 'xz' | 'yz' }
      : null;
  }
  if (direction.kind === 'plane') {
    return typeof direction.filePath === 'string' && typeof direction.line === 'number'
      ? { kind: 'plane', filePath: direction.filePath, line: direction.line }
      : null;
  }
  if (direction.kind === 'face') {
    return typeof direction.shapeId === 'string' && typeof direction.index === 'number'
      ? { kind: 'face', shapeId: direction.shapeId, index: direction.index }
      : null;
  }
  return parseAxis(value as GhostBody['axis']);
}

/** The entities a row of each kind takes by their viewport address. */
const ROW_ENTITIES = { curve: ['edge'], surface: ['face'], guide: ['edge', 'vertex'] } as const;

/**
 * The picks of a curve or surface operand row, in pick order: a whole object
 * by its statement's call site, an edge (a curve row) or a face (a surface
 * row) of a body by its viewport address — in a guide row, an edge or a
 * vertex. In a row that takes edges, one curve's edges picked as one
 * (`{kind: "edges", shapeId, indices}`, the apply's `EdgesInput`) are its
 * edges one by one: every reader of a row takes its edges as they come, and
 * a composite's walk takes a piece of several edges as those edges in turn.
 * An empty list is a row nothing was picked in, which the caller refuses or
 * takes as it needs; an entry of the other kind, or one the client could
 * not resolve, is a malformed request.
 */
export function parseOperandRefs(value: unknown, kind: 'curve' | 'surface'): GhostOperandRef[] | null;

export function parseOperandRefs(value: unknown, kind: OperandRowKind): GhostGuideRef[] | null;

export function parseOperandRefs(value: unknown, kind: OperandRowKind): GhostGuideRef[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const refs: GhostGuideRef[] = [];
  const isIndex = (index: unknown) => Number.isSafeInteger(index) && (index as number) >= 0;
  for (const raw of value) {
    const ref = raw as { kind?: unknown; filePath?: unknown; line?: unknown; shapeId?: unknown; index?: unknown; indices?: unknown };
    const entity = (ROW_ENTITIES[kind] as readonly string[]).find(name => name === ref?.kind) as GhostEntityKind | undefined;
    if (ref?.kind === 'statement' && typeof ref.filePath === 'string' && typeof ref.line === 'number') {
      refs.push({ kind: 'statement', filePath: ref.filePath, line: ref.line });
    } else if (entity !== undefined && typeof ref.shapeId === 'string' && isIndex(ref.index)) {
      refs.push({ kind: entity, shapeId: ref.shapeId, index: ref.index as number } as GhostGuideRef);
    } else if (ref?.kind === 'edges' && (ROW_ENTITIES[kind] as readonly string[]).includes('edge') && typeof ref.shapeId === 'string'
      && Array.isArray(ref.indices) && ref.indices.length > 0 && ref.indices.every(isIndex)) {
      const shapeId = ref.shapeId;
      refs.push(...(ref.indices as number[]).map(index => ({ kind: 'edge' as const, shapeId, index })));
    } else {
      return null;
    }
  }
  return refs;
}

/** An entity a row's pick names by its viewport address. */
type GhostEntityKind = 'edge' | 'face' | 'vertex';

/** The rows of an operand-row tool's preview, by row; `G` names the guide rows, whose picks may be vertices. */
export type GhostRows<R extends string, G extends R = never> = Record<Exclude<R, G>, GhostOperandRef[]> & Record<G, GhostGuideRef[]>;

/**
 * The rows of an operand-row tool's preview, each read off the body by its
 * name as {@link parseOperandRefs} reads a row of its kind. Null when any
 * row is missing, malformed or empty: there is no curve to show yet. A row
 * of `optional` (`OperandRows.optional`) may be absent or empty.
 */
export function parseOperandRows<R extends string, G extends R = never>(
  body: Partial<Record<R, unknown>>,
  kinds: Readonly<Record<R, OperandRowKind>>,
  optional: readonly R[] = [],
): GhostRows<R, NoInfer<G>> | null {
  const rows = {} as Record<R, GhostGuideRef[]>;
  for (const row of Object.keys(kinds) as R[]) {
    const mayBeEmpty = optional.includes(row);
    const refs = parseOperandRefs(mayBeEmpty ? body[row] ?? [] : body[row], kinds[row]);
    if (!refs || (refs.length === 0 && !mayBeEmpty)) {
      return null;
    }
    rows[row] = refs;
  }
  return rows as GhostRows<R, G>;
}

/**
 * One end of a bridge, as its end row holds it: the start or the end of an
 * edge by its viewport address, where a curve starts or ends by its
 * statement (the column aside), or a picked vertex. Null for anything else
 * — a keep chip the client could not address never travels.
 */
export function parseEndRef(value: unknown): GhostEndRef | null {
  const ref = value as { kind?: unknown; shapeId?: unknown; index?: unknown; end?: unknown; filePath?: unknown; line?: unknown } | null;
  const end = ref?.end === 'start' || ref?.end === 'end' ? ref.end : null;
  const addressed = typeof ref?.shapeId === 'string' && ref.shapeId.length > 0
    && Number.isSafeInteger(ref.index) && (ref.index as number) >= 0;
  if (ref?.kind === 'edge-end' && addressed && end) {
    return { kind: 'edge-end', shapeId: ref.shapeId as string, index: ref.index as number, end };
  }
  if (ref?.kind === 'curve-end' && typeof ref.filePath === 'string' && ref.filePath.length > 0
    && Number.isSafeInteger(ref.line) && (ref.line as number) >= 1 && end) {
    return { kind: 'curve-end', filePath: ref.filePath, line: ref.line as number, end };
  }
  if (ref?.kind === 'vertex' && addressed) {
    return { kind: 'vertex', shapeId: ref.shapeId as string, index: ref.index as number };
  }
  return null;
}

/**
 * The helix's single source slot. The axis forms mirror {@link parseAxis}
 * — a picked edge arrives as `axis-edge`, since the helix dialog writes an edge
 * pick as `axis(<edge>)` — and the two the helix adds are a cylindrical/conical
 * face and a bare edge source. As with the axis slot, a keep chip the client
 * couldn't address never travels: it is a bad request, not a silent default.
 */
export function parseHelixSource(value: unknown): GhostHelixSourceRef | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const connector = parseConnectorAxis(value);
  if (connector !== undefined) {
    return connector;
  }
  const source = value as { kind?: unknown; axis?: unknown; filePath?: unknown; line?: unknown; shapeId?: unknown; index?: unknown };
  if (source.kind === 'standard') {
    return typeof source.axis === 'string' && STANDARD_AXES.includes(source.axis)
      ? { kind: 'standard', axis: source.axis as 'x' | 'y' | 'z' }
      : null;
  }
  if (source.kind === 'axis') {
    return typeof source.filePath === 'string' && typeof source.line === 'number'
      ? { kind: 'axis', filePath: source.filePath, line: source.line }
      : null;
  }
  if (source.kind === 'axis-edge' || source.kind === 'edge' || source.kind === 'face') {
    return typeof source.shapeId === 'string' && typeof source.index === 'number'
      ? { kind: source.kind, shapeId: source.shapeId, index: source.index }
      : null;
  }
  return null;
}

/**
 * The sweep's path slot: a wire statement by call site (a sketch or a helix),
 * or the picked edges the apply writes as a selector. The client resolves its
 * kept chip to one of the two before asking, so an unrecognized entry — or an
 * empty pick list, which names no spine at all — is a malformed request.
 */
export function parsePath(value: unknown): GhostPathRef | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const path = value as { kind?: unknown; filePath?: unknown; line?: unknown; entities?: unknown };
  if (path.kind === 'wire') {
    return typeof path.filePath === 'string' && typeof path.line === 'number'
      ? { kind: 'wire', filePath: path.filePath, line: path.line }
      : null;
  }
  if (path.kind !== 'edges' || !Array.isArray(path.entities) || path.entities.length === 0) {
    return null;
  }
  const entities: { shapeId: string; index: number }[] = [];
  for (const raw of path.entities) {
    const entity = raw as { shapeId?: unknown; index?: unknown };
    if (!entity || typeof entity.shapeId !== 'string' || typeof entity.index !== 'number') {
      return null;
    }
    entities.push({ shapeId: entity.shapeId, index: entity.index });
  }
  return { kind: 'edges', entities };
}

/**
 * The loft's ordered sections: sketches by call site — for a surface, any
 * statement holding curves — and face picks by `{shapeId, index}`, or for
 * a surface the edges picked as one profile. The client resolves its kept
 * chips to one of these before asking, so an unrecognized entry, or picks
 * that name nothing, is a malformed request. Whether the result kind takes
 * a section is the engine's to say.
 */
export function parseSections(value: unknown): GhostSectionRef[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const sections: GhostSectionRef[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const section = raw as { kind?: unknown; filePath?: unknown; line?: unknown; entities?: unknown };
    if (section.kind === 'sketch') {
      if (typeof section.filePath !== 'string' || typeof section.line !== 'number') {
        return null;
      }
      sections.push({ kind: 'sketch', filePath: section.filePath, line: section.line });
      continue;
    }
    if ((section.kind !== 'faces' && section.kind !== 'edges') || !Array.isArray(section.entities) || section.entities.length === 0) {
      return null;
    }
    const entities: { shapeId: string; index: number }[] = [];
    for (const rawEntity of section.entities) {
      const entity = rawEntity as { shapeId?: unknown; index?: unknown };
      if (!entity || typeof entity.shapeId !== 'string' || typeof entity.index !== 'number') {
        return null;
      }
      entities.push({ shapeId: entity.shapeId, index: entity.index });
    }
    sections.push({ kind: section.kind, entities });
  }
  return sections;
}

/**
 * The fillet/chamfer dialog's picked edges. Every pick names the solid it was
 * made on, so a selection spanning two bodies stays addressable; an entry the
 * client couldn't resolve is a malformed request, not a partial ghost.
 */
export function parseEntityRefs(value: unknown): GhostEntityRef[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const refs: GhostEntityRef[] = [];
  for (const raw of value) {
    const entity = raw as { shapeId?: unknown; index?: unknown; kind?: unknown };
    if (!entity || typeof entity.shapeId !== 'string' || typeof entity.index !== 'number'
      || (entity.kind !== 'edge' && entity.kind !== 'face')) {
      return null;
    }
    refs.push({ shapeId: entity.shapeId, index: entity.index, kind: entity.kind });
  }
  return refs;
}

/**
 * The shell dialog's picked faces. Every pick names the solid it was made on;
 * an entry the client couldn't resolve is a malformed request, not a partial
 * ghost.
 */
export function parseFaceRefs(value: unknown): GhostFaceRef[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const refs: GhostFaceRef[] = [];
  for (const raw of value) {
    const face = raw as { shapeId?: unknown; index?: unknown };
    if (!face || typeof face.shapeId !== 'string' || typeof face.index !== 'number'
      || !Number.isInteger(face.index) || face.index < 0) {
      return null;
    }
    refs.push({ shapeId: face.shapeId, index: face.index });
  }
  return refs;
}

/**
 * A sketch-op dialog's picked sketch edges: one shapeId names one sketch
 * edge, no sub-shape indices (the 2D pick invariant). An EMPTY list is valid
 * — the target-less form (`offset(d)`, `fillet(r)`), which works the whole
 * active sketch — so only a missing or malformed entry refuses.
 */
export function parseSketchEntityRefs(value: unknown): { shapeId: string }[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const refs: { shapeId: string }[] = [];
  for (const raw of value) {
    const entity = raw as { shapeId?: unknown };
    if (!entity || typeof entity.shapeId !== 'string') {
      return null;
    }
    refs.push({ shapeId: entity.shapeId });
  }
  return refs;
}

/** Statement refs — the loft's guide rails, each a sketch or a helix. */
export function parseSourceRefs(value: unknown): { filePath: string; line: number }[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const refs: { filePath: string; line: number }[] = [];
  for (const raw of value) {
    const ref = raw as { filePath?: unknown; line?: unknown };
    if (!ref || typeof ref.filePath !== 'string' || typeof ref.line !== 'number') {
      return null;
    }
    refs.push({ filePath: ref.filePath, line: ref.line });
  }
  return refs;
}

/**
 * An edit preview's own statement, by call site: the kernel reads the
 * scene as of just before it, so what the applied statement already did to
 * its inputs does not show (a target it moved, a surface it consumed).
 * Undefined when absent — a create — and null when malformed.
 */
export function parseExclude(value: GhostBody['exclude'] | null): { filePath: string; line: number } | undefined | null {
  if (value === undefined || value === null) {
    return undefined;
  }
  return typeof value.filePath === 'string' && typeof value.line === 'number'
    ? { filePath: value.filePath, line: value.line }
    : null;
}

/**
 * The mirror dialog's plane slot, narrowed to the three forms the kernel
 * resolves — the plane sibling of {@link parseAxis}. Anything else, a keep
 * chip the client failed to resolve included, is a bad request rather than a
 * silent fall back to an origin plane.
 */
export function parsePlane(value: unknown): GhostPlaneRef | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const plane = value as { kind?: unknown; plane?: unknown; filePath?: unknown; line?: unknown; shapeId?: unknown; index?: unknown };
  if (plane.kind === 'standard') {
    return typeof plane.plane === 'string' && STANDARD_PLANES.includes(plane.plane)
      ? { kind: 'standard', plane: plane.plane as 'xy' | 'xz' | 'yz' }
      : null;
  }
  if (plane.kind === 'plane') {
    return typeof plane.filePath === 'string' && typeof plane.line === 'number'
      ? { kind: 'plane', filePath: plane.filePath, line: plane.line }
      : null;
  }
  if (plane.kind === 'face') {
    return typeof plane.shapeId === 'string' && typeof plane.index === 'number'
      ? { kind: 'face', shapeId: plane.shapeId, index: plane.index }
      : null;
  }
  if (plane.kind === 'sketchEdge') {
    const column = (plane as { column?: unknown }).column;
    if (typeof plane.filePath !== 'string' || typeof plane.line !== 'number'
      || (column !== undefined && typeof column !== 'number')) {
      return null;
    }
    return { kind: 'sketchEdge', filePath: plane.filePath, line: plane.line, ...(typeof column === 'number' ? { column } : {}) };
  }
  return null;
}

/**
 * One base of the plane dialog: the mirror plane's three forms, plus the edge
 * form's own two — a picked edge, and a statement drawing a single curve. As
 * with every other slot on this wire, a keep chip the client couldn't address
 * is a bad request rather than a silent fall back to an origin plane.
 */
function parsePlaneBase(value: unknown): GhostPlaneBaseRef | null {
  const base = value as { kind?: unknown; filePath?: unknown; line?: unknown; shapeId?: unknown; index?: unknown };
  if (base?.kind === 'wire') {
    return typeof base.filePath === 'string' && typeof base.line === 'number'
      ? { kind: 'wire', filePath: base.filePath, line: base.line }
      : null;
  }
  if (base?.kind === 'edge') {
    return typeof base.shapeId === 'string' && typeof base.index === 'number'
      ? { kind: 'edge', shapeId: base.shapeId, index: base.index }
      : null;
  }
  return parsePlane(value);
}

/**
 * The dialog's base list, checked against the form it belongs to: one base for
 * an offset or edge plane, two for a mid plane — the same counts
 * `validatePlaneBaseList` enforces on the apply path. The edge form takes only
 * an edge source; the other two only a plane one, so a request can't ghost a
 * plane the apply would refuse to write.
 */
export function parsePlaneBases(value: unknown, type: 'offset' | 'mid' | 'edge'): GhostPlaneBaseRef[] | string {
  if (!Array.isArray(value) || value.length !== (type === 'mid' ? 2 : 1)) {
    return type === 'mid' ? 'A mid plane takes two bases' : `An ${type} plane takes one base`;
  }
  const bases: GhostPlaneBaseRef[] = [];
  for (const raw of value) {
    const base = parsePlaneBase(raw);
    if (!base) {
      return 'Invalid plane base';
    }
    const isEdgeSource = base.kind === 'wire' || base.kind === 'edge';
    if (isEdgeSource !== (type === 'edge')) {
      return type === 'edge'
        ? 'An edge plane takes an edge, a sketch curve or a curve'
        : 'That plane type takes a face or a plane';
    }
    bases.push(base);
  }
  return bases;
}

/** The repeat's and the copy's axis slots — one per linear direction, or one on its own. */
export function parseAxes(value: unknown): GhostAxisRef[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const axes: GhostAxisRef[] = [];
  for (const raw of value) {
    const axis = parseAxis(raw as GhostBody['axis']);
    if (!axis) {
      return null;
    }
    axes.push(axis);
  }
  return axes;
}

/**
 * The 2D copy's direction slots: sketch-plane axes (the Sketch X / Sketch Y
 * quick buttons) and picked sketch lines by shapeId. The 3D family's
 * axis-statement and standard-axis forms never appear here.
 */
export function parseSketchAxes(value: unknown): GhostSketchAxisRef[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const axes: GhostSketchAxisRef[] = [];
  for (const raw of value) {
    const axis = raw as { kind?: unknown; axis?: unknown; shapeId?: unknown };
    if (axis?.kind === 'local' && (axis.axis === 'x' || axis.axis === 'y')) {
      axes.push({ kind: 'local', axis: axis.axis });
    } else if (axis?.kind === 'edge' && typeof axis.shapeId === 'string') {
      axes.push({ kind: 'edge', shapeId: axis.shapeId });
    } else {
      return null;
    }
  }
  return axes;
}

/**
 * The extrude dialog's "Up to face" target, narrowed to the three forms the
 * kernel resolves: the `'first-face'` / `'last-face'` literals, and a picked
 * face by its viewport address. A keep chip the client couldn't resolve to
 * a pick never travels — it is a bad request, not a silent distance ghost.
 */
export function parseExtrudeTarget(value: unknown): GhostExtrudeTargetRef | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const target = value as { kind?: unknown; shapeId?: unknown; index?: unknown };
  if (target.kind === 'first-face' || target.kind === 'last-face') {
    return { kind: target.kind };
  }
  if (target.kind === 'face') {
    return typeof target.shapeId === 'string' && Number.isSafeInteger(target.index) && (target.index as number) >= 0
      ? { kind: 'face', shapeId: target.shapeId, index: target.index as number }
      : null;
  }
  return null;
}

/** A profile given as picks rather than one statement: an extrude's face, or — a surface's — edges, or several statements and edges together. */
export type GhostPickedProfileRef = Exclude<GhostExtrudeProfileRef, { filePath: string }>;

/** A viewport address as a pick carries it: the shape picked on and the subshape's index in its mesh order. */
function parseAddress(value: unknown): { shapeId: string; index: number } | null {
  const pick = value as { shapeId?: unknown; index?: unknown } | null | undefined;
  return pick && typeof pick === 'object' && typeof pick.shapeId === 'string' && pick.shapeId !== ''
    && Number.isSafeInteger(pick.index) && (pick.index as number) >= 0
    ? { shapeId: pick.shapeId, index: pick.index as number }
    : null;
}

/** A statement as a pick names it: its file and the line it starts on. */
function parseStatement(value: unknown): { filePath: string; line: number } | null {
  const ref = value as { filePath?: unknown; line?: unknown } | null | undefined;
  return ref && typeof ref === 'object' && typeof ref.filePath === 'string' && ref.filePath !== ''
    && Number.isSafeInteger(ref.line) && (ref.line as number) >= 1
    ? { filePath: ref.filePath, line: ref.line as number }
    : null;
}

/**
 * A profile dialog's profile when it is picked on the model: an extrude's
 * face — `extrude(d, <face>)` — by its viewport address, or, for a surface,
 * edges — `extrude(d, <edges>).surface()`, `revolve(a, n,
 * <edges>).surface()`, `sweep(p, <edges>).surface()` — each by its own, at
 * least one; or, for a surface,
 * `curves`: statements by their call sites — a sketch, a curve, one entity
 * of a sketch — and edges, at least one of either, read as one profile.
 * Null when the reference is none of these, or any pick of it is
 * malformed.
 */
export function parsePickedProfile(value: unknown): GhostPickedProfileRef | null {
  const profile = value as { kind?: unknown; edges?: unknown; statements?: unknown } | null | undefined;
  if (profile?.kind === 'face') {
    const face = parseAddress(profile);
    return face ? { kind: 'face', ...face } : null;
  }
  if (profile?.kind === 'curves') {
    if (!Array.isArray(profile.statements) || !Array.isArray(profile.edges)
      || profile.statements.length + profile.edges.length === 0) {
      return null;
    }
    const statements = profile.statements.map(parseStatement);
    const edges = profile.edges.map(parseAddress);
    return statements.every(statement => statement !== null) && edges.every(edge => edge !== null)
      ? { kind: 'curves', statements, edges }
      : null;
  }
  if (profile?.kind !== 'edges' || !Array.isArray(profile.edges) || profile.edges.length === 0) {
    return null;
  }
  const edges = profile.edges.map(parseAddress);
  return edges.every(edge => edge !== null) ? { kind: 'edges', edges } : null;
}
