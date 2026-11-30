// loft request validation: profiles, guides, conditions and connections (create and edit).

import { LoftSurface } from '../../../../../lib/dist/features/loft-surface.js';
import { SurfaceMode } from '../../../../../lib/dist/features/surface-mode.js';
import { UnfillableProfile } from '../../../../../lib/dist/features/unfillable-profile.js';
import type { FluidCadServer, SelectionBoundary } from '../../../fluidcad-server/index.ts';
import {
  extractNumericParams,
  makeProducerBindable,
  makeProducerNamer,
  resolveParamValues,
  validValueExpr,
  ValueSlots,
  type LoftConditionSpec,
  type LoftConnectionSpec,
  type LoftPointSpec,
  type ValueExpr,
  type FeatureCallees,
} from '../../../apply-feature-edit/index.ts';
import { normalizePath } from '../../../normalize-path.ts';
import { CurveProfile, type ProfileInput } from '../curve-profile.ts';
import { validateScopeLocs, validateSketchLoc, type SketchLoc } from '../locations.ts';
import { validateChains, validatePick, validatePicks, type Pick, type PickChain, type VertexPick } from '../picks.ts';
import { makeProducerMerger } from '../synthesis.ts';
import { validateThinOffsets } from './common.ts';
import { SurfaceRequests } from './surface.ts';

/**
 * One profile of a surface given as curves: a curve operand's picks that
 * are one argument — a sketch or a curve by its statement, one entity of a
 * sketch, or edges of bodies the engine names by one selector, with the
 * tangent-chain groups they were picked in.
 */
export type LoftCurvesInput = { kind: 'curves'; picks: ProfileInput[]; chains: PickChain[] };

/**
 * Ordered loft profile inputs, one argument each: a solid's sketches and
 * picked faces, mixed freely; a surface's curves ({@link LoftCurvesInput}),
 * its sketches among them.
 */
export type LoftProfileInput = ({ kind: 'sketch' } & SketchLoc) | { kind: 'face'; pick: Pick } | LoftCurvesInput;

/** One edited loft profile as the request carries it: a profile of the statement kept as written, or a new one. */
export type EditLoftProfileInput = { kind: 'verbatim'; sourceIndex: number } | LoftProfileInput;

/** One takeoff condition as the dialog sends it: the type a literal or an expression, the magnitude a value. */
type LoftCondition = LoftConditionSpec;

/** The dialog-editable loft options, shared by the create and edit paths. */
type LoftOptionSet = {
  /** The operation; `new` with `surface`, a surface being always a body of its own. */
  op: 'add' | 'remove' | 'new';
  /** `.surface()`: a surface skinned through the profiles' curves. Present only when asked for. */
  surface?: true;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  startCondition: LoftCondition | null;
  endCondition: LoftCondition | null;
};

type LoftRequest = LoftOptionSet & {
  profiles: LoftProfileInput[];
  connections?: LoftConnectionInput[];
  guides: SketchLoc[];
  /** Solid statements the boolean is scoped to; empty writes no `.scope(…)`. */
  scope: SketchLoc[];
};

const MAX_LOFT_PROFILES = 16;

/** Each picked vertex costs a full point synthesis; far above any real loft. */
const MAX_LOFT_CONNECTIONS = 64;

/** The refusal of a surface profile's edges that the engine names by more than one selector: a profile is one argument. */
export const LOFT_PROFILE_SELECTION = 'the edges of one loft profile must form a single selection — pick edges of one feature, or join them into a curve first';

/**
 * Validate the option fields both loft requests carry: the boolean op, the
 * `surface` flag, the thin offsets and the takeoff conditions. What the flag
 * cannot be sent with is {@link loftKindRefusal}'s to say, once the profiles
 * are read.
 */
export function validateLoftOptions(body: any): LoftOptionSet | { error: string } {
  const op = body?.op;
  if (op !== 'add' && op !== 'remove' && op !== 'new') {
    return { error: 'op must be "add", "remove" or "new"' };
  }
  const kind = SurfaceRequests.flag(body?.surface);
  if ('error' in kind) {
    return kind;
  }
  const thin = validateThinOffsets(body?.thin);
  if ('error' in thin) {
    return thin;
  }
  const start = validateLoftCondition('startCondition', body?.startCondition);
  if ('error' in start) {
    return start;
  }
  const end = validateLoftCondition('endCondition', body?.endCondition);
  if ('error' in end) {
    return end;
  }
  return {
    op, ...(kind.surface ? { surface: true as const } : {}), thin: thin.offsets,
    startCondition: start.condition, endCondition: end.condition,
  };
}

/**
 * The loft's profile list as a request sends it, 2 to 16 in argument
 * order, each one argument: `{kind: "sketch", filePath, line}` — a sketch,
 * or for a surface any statement holding curves, read as its curves —
 * `{kind: "face", entity}`, and for a surface `{kind: "sketch-entity",
 * sketch, entity}` or `{kind: "edges", entities, chains?}`; an edit's also
 * `{kind: "verbatim", sourceIndex}`, a profile of the statement kept as
 * written. Read whatever the result kind: what it does not take is
 * {@link loftKindRefusal}'s to refuse, in the engine's words. The same
 * profile twice is never a valid loft.
 */
export function validateLoftProfiles(
  raw: unknown,
  surface: boolean,
  edit: boolean,
): { profiles: EditLoftProfileInput[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_LOFT_PROFILES) {
    return { error: `profiles must be 2-${MAX_LOFT_PROFILES} ordered loft profiles` };
  }
  const profiles: EditLoftProfileInput[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const profile = readLoftProfile(entry, surface, edit);
    if ('error' in profile) {
      return profile;
    }
    const { key, twice } = profileIdentity(profile);
    if (seen.has(key)) {
      return { error: twice };
    }
    seen.add(key);
    profiles.push(profile);
  }
  return { profiles };
}

/** One profile of the list {@link validateLoftProfiles} reads. */
function readLoftProfile(raw: any, surface: boolean, edit: boolean): EditLoftProfileInput | { error: string } {
  if (edit && raw?.kind === 'verbatim') {
    if (!Number.isInteger(raw.sourceIndex) || raw.sourceIndex < 0) {
      return { error: 'a kept profile must carry its statement argument index' };
    }
    return { kind: 'verbatim', sourceIndex: raw.sourceIndex };
  }
  if (raw?.kind === 'sketch') {
    const loc = validateSketchLoc(raw);
    if (!loc) {
      return { error: 'a sketch profile must carry the sketch {filePath, line}' };
    }
    // A surface reads any statement's curves, a sketch's among them.
    return surface ? { kind: 'curves', picks: [{ kind: 'statement', ...loc }], chains: [] } : { kind: 'sketch', ...loc };
  }
  if (raw?.kind === 'face') {
    const pick = validatePick(raw.entity);
    if (!pick || pick.sub.type !== 'face') {
      return { error: 'a face profile must carry a {shapeId, sub:{type:"face", index}} pick' };
    }
    return { kind: 'face', pick };
  }
  if (raw?.kind === 'sketch-entity') {
    const picks = CurveProfile.validate([raw], 'profiles');
    return 'error' in picks ? picks : { kind: 'curves', picks, chains: [] };
  }
  if (raw?.kind === 'edges') {
    const picks = validatePicks(raw.entities);
    if (!picks || picks.some(pick => pick.sub.type !== 'edge')) {
      return { error: 'an edges profile must carry a non-empty list of {shapeId, sub:{type:"edge", index}} picks' };
    }
    const chains = validateChains(raw.chains);
    if (!chains) {
      return { error: 'an edges profile\'s chains must be {seed, members} pick groups' };
    }
    return { kind: 'curves', picks: picks.map(pick => ({ kind: 'edge', shapeId: pick.shapeId, index: pick.sub.index })), chains };
  }
  return {
    error: edit
      ? 'each profile must be {kind: "verbatim"|"sketch"|"face"|"sketch-entity"|"edges", …}'
      : 'each profile must be {kind: "sketch", filePath, line}, {kind: "face", entity}, {kind: "sketch-entity", sketch, entity} or {kind: "edges", entities}',
  };
}

/** What makes two profiles the same, and the refusal of a list that gives one twice. */
function profileIdentity(profile: EditLoftProfileInput): { key: string; twice: string } {
  if (profile.kind === 'verbatim') {
    return { key: `verbatim:${profile.sourceIndex}`, twice: 'the same kept profile appears twice' };
  }
  if (profile.kind === 'face') {
    return { key: `face:${profile.pick.shapeId}:${profile.pick.sub.index}`, twice: 'the same face was picked twice — each profile must be different' };
  }
  if (profile.kind === 'sketch') {
    return { key: statementKey(profile), twice: 'each profile must be a different sketch' };
  }
  const picked = profile.picks.map(pick => {
    if (pick.kind === 'statement') {
      return statementKey(pick);
    }
    return pick.kind === 'sketch-entity' ? `entity:${pick.entity.filePath}:${pick.entity.line}` : `${pick.kind}:${pick.shapeId}:${pick.index}`;
  });
  return {
    key: picked.sort().join('|'),
    twice: profile.picks[0].kind === 'statement'
      ? 'each profile must be a different sketch or curve'
      : 'the same curves were picked for two profiles — each profile must be different',
  };
}

/** A statement by its file and line, as the profiles and guides of one loft are told apart. */
function statementKey(loc: { filePath: string; line: number }): string {
  return `sketch:${loc.filePath}:${loc.line}`;
}

/**
 * The statements the profiles name, in order: the sketches, the statements
 * picked whole and the sketches of picked entities — what must share the
 * loft's file and none of which may double as a guide.
 */
export function loftProfileStatements(profiles: readonly EditLoftProfileInput[]): SketchLoc[] {
  return profiles.flatMap((profile): SketchLoc[] => {
    if (profile.kind === 'sketch') {
      return [{ filePath: profile.filePath, line: profile.line, column: profile.column }];
    }
    return profile.kind === 'curves' ? CurveProfile.statements(profile.picks) : [];
  });
}

/** Whether any profile picks geometry: what needs synthesis (and, in an edit, a boundary). */
export function loftProfilesPickGeometry(profiles: readonly EditLoftProfileInput[]): boolean {
  return profiles.some(profile => profile.kind === 'face' || (profile.kind === 'curves' && CurveProfile.picksGeometry(profile.picks)));
}

/**
 * Why the request's result kind and its profiles and options do not go
 * together, in the engine's words, or null: for a surface, the first call
 * its options would chain that no surface carries — thin walls, an
 * operation that fuses or cuts, a scope — then a face among the profiles,
 * as the build refuses them in that order; for a solid, curves among the
 * profiles, which hold no face to fill. `scope` counts what the request
 * scopes its boolean to.
 */
export function loftKindRefusal(
  options: LoftOptionSet,
  request: { scope: number; profiles: readonly EditLoftProfileInput[] },
): string | null {
  const surface = options.surface === true;
  const face = request.profiles.findIndex(profile => profile.kind === 'face');
  return SurfaceRequests.kindRefusal(
    LoftSurface.NAME,
    {
      surface, curvesProfile: request.profiles.some(profile => profile.kind === 'curves'),
      op: options.op, thin: options.thin, scope: request.scope,
    },
    () => UnfillableProfile.noFace(LoftSurface.NAME),
  ) ?? (surface && face >= 0 ? SurfaceMode.faceProfileRefusal(LoftSurface.NAME, face).diagnostic : null);
}

/**
 * What a connection point must sit on to belong to profile k, as far as the
 * request can tell: a sketch by its statement line, a face pick by its shape.
 * Null when the profile rides as kept source text or as a surface's curves —
 * the build still checks it.
 */
type LoftProfileOwner = { kind: 'sketch'; line: number } | { kind: 'shape'; shapeId: string } | null;

export function loftProfileOwners(profiles: readonly EditLoftProfileInput[] | undefined): LoftProfileOwner[] | undefined {
  return profiles?.map(profile => {
    if (profile.kind === 'sketch') {
      return { kind: 'sketch', line: profile.line };
    }
    if (profile.kind === 'face') {
      return { kind: 'shape', shapeId: profile.pick.shapeId };
    }
    return null;
  });
}

/** Clean connection rows: retained source text or newly picked topology vertices. */
export type LoftConnectionInput =
  | { kind: 'verbatim'; sourceIndex: number }
  | { kind: 'points'; points: (
    { kind: 'vertex'; pick: VertexPick }
    | { kind: 'verbatim'; sourceIndex: number; pointIndex: number }
  )[] };

export function validateLoftConnections(raw: unknown, edit: boolean, profileCount?: number):
  { connections: LoftConnectionInput[] | undefined } | { error: string } {
  if (raw === undefined) {
    return { connections: undefined };
  }
  if (!Array.isArray(raw)) {
    return { error: 'connections must be a list of point rows' };
  }
  if (raw.length > MAX_LOFT_CONNECTIONS) {
    return { error: `a loft takes at most ${MAX_LOFT_CONNECTIONS} connections` };
  }
  const connections: LoftConnectionInput[] = [];
  const validIndex = (index: unknown): index is number => Number.isInteger(index) && (index as number) >= 0;
  for (const row of raw) {
    if (edit && row?.kind === 'verbatim' && validIndex(row.sourceIndex)) {
      connections.push({ kind: 'verbatim', sourceIndex: row.sourceIndex });
      continue;
    }
    if (row?.kind !== 'points' || !Array.isArray(row.points)
      || row.points.length < 2 || row.points.length > MAX_LOFT_PROFILES
      || (profileCount !== undefined && row.points.length !== profileCount)) {
      return { error: 'each connection needs one point per loft profile' };
    }
    const points: Extract<LoftConnectionInput, { kind: 'points' }>['points'] = [];
    for (const point of row.points) {
      if (edit && point?.kind === 'verbatim' && validIndex(point.sourceIndex) && validIndex(point.pointIndex)) {
        points.push({ kind: 'verbatim', sourceIndex: point.sourceIndex, pointIndex: point.pointIndex });
        continue;
      }
      const pick = point?.kind === 'vertex' ? validatePick(point.entity, 'vertex') : null;
      if (!pick) {
        return { error: 'a connection point must carry a {shapeId, sub:{type:"vertex", index}} pick' };
      }
      points.push({ kind: 'vertex', pick });
    }
    connections.push({ kind: 'points', points });
  }
  return { connections };
}

/** Reuse the stage-4 point synthesis and remap its producers into the loft's existing merger. */
export async function synthesizeLoftConnections(
  server: FluidCadServer,
  rows: LoftConnectionInput[] | undefined,
  filePath: string,
  merge: ReturnType<typeof makeProducerMerger>['merge'],
  scopeLocation: { filePath: string; line: number; column?: number },
  owners: LoftProfileOwner[] | undefined,
  callees: FeatureCallees,
  before?: SelectionBoundary,
): Promise<{ connections: LoftConnectionSpec[] | undefined; imports: string[] } | { error: string }> {
  if (rows === undefined) {
    return { connections: undefined, imports: [] };
  }
  // Every picked vertex with its place in the request: connection row, profile slot.
  const picked = rows.flatMap((row, connection) => row.kind === 'points'
    ? row.points.flatMap((point, profile) => point.kind === 'vertex' ? [{ pick: point.pick, connection, profile }] : [])
    : []);
  const picks = picked.map(entry => entry.pick);
  const points: LoftPointSpec[] = [];
  const imports: string[] = [];
  if (picks.length > 0) {
    const code = server.getCurrentCode();
    if (!code) {
      return { error: 'no current source buffer is available for connection points' };
    }
    const scope = server.resolveStatementPart(scopeLocation);
    const resolved = server.resolveSelection({ picks, ...(before ? { before: before.index } : {}),
      ...(scope ? { scope: { part: scope.partName } } : {}) }, {
      namer: await makeProducerNamer(code, callees), bindable: await makeProducerBindable(code, callees),
      params: resolveParamValues(await extractNumericParams(code), server.getParamDefinitions()),
    });
    if (resolved.ok === false) {
      return { error: resolved.reason };
    }
    if (resolved.matches.some(match => match.part !== (scope?.partName ?? null))) {
      return { error: 'connection points must live in the loft’s part() scope' };
    }
    const synthesis = resolved.synthesized;
    if (!synthesis?.ok) {
      return { error: synthesis && synthesis.ok === false ? synthesis.reason : 'the workspace kernel cannot synthesize connection points' };
    }
    const remap = new Map<string, number>();
    for (const producer of synthesis.producers) {
      if (!producer.filePath || normalizePath(producer.filePath) !== normalizePath(filePath) || producer.line === null) {
        return { error: 'connection points must be authored in the loft’s file' };
      }
      remap.set(producer.sceneObjectId, merge({ line: producer.line, column: producer.column ?? 0,
        featureType: producer.featureType, nameHint: producer.variable, bind: true }));
    }
    for (const [i, part] of synthesis.parts.entries()) {
      // A row is positional: point k must be a vertex of profile k. The build
      // would refuse it too ("off its profile") — refuse before writing code.
      const { connection, profile, pick } = picked[i] ?? {};
      const owner = profile === undefined ? null : owners?.[profile] ?? null;
      const onProfile = owner === null
        || (owner.kind === 'shape' && pick!.shapeId === owner.shapeId)
        || (owner.kind === 'sketch' && part.point?.kind === 'sketch'
          && synthesis.producers.find(producer => producer.sceneObjectId === part.producer)?.line === owner.line);
      if (!onProfile) {
        return { error: `connection ${connection! + 1}: point ${profile! + 1} is not a vertex of profile ${profile! + 1} — pick one vertex on each profile, in profile order` };
      }
      if (part.point?.kind === 'sketch' && part.producer !== null && remap.has(part.producer)) {
        points.push({ kind: 'sketch', producer: remap.get(part.producer)!, target: part.point.target });
      } else if (part.point?.kind === 'edge') {
        const refs = part.point.refs.map(id => remap.get(id)!);
        points.push({ kind: 'edge', role: part.point.role, selector: {
          producer: part.producer === null ? null : remap.get(part.producer)!, accessor: part.accessor,
          indices: part.point.indices, filterArgs: part.point.filterArgs, refs,
        } });
      } else {
        return { error: 'a connection point has no source expression' };
      }
    }
    if (points.length !== picks.length) {
      return { error: 'each picked connection vertex must resolve to one point expression' };
    }
    imports.push(...synthesis.imports);
  }
  let index = 0;
  return { connections: rows.map(row => row.kind === 'verbatim' ? row : {
    kind: 'points', points: row.points.map(point => point.kind === 'vertex' ? points[index++] : point),
  }), imports };
}

/**
 * One `.startCondition()`/`.endCondition()` request field: absent/null means
 * no chain ('none' never reaches the wire — it only clears the dialog field).
 */
export function validateLoftCondition(
  which: string,
  raw: unknown,
): { condition: LoftCondition | null } | { error: string } {
  if (raw === undefined || raw === null) {
    return { condition: null };
  }
  const { type, magnitude } = raw as { type?: unknown; magnitude?: unknown };
  // The type is a typed-in slot: a literal of the two, or an expression the
  // transform checks against the statement's own (never `validExpr` here).
  if (!ValueSlots.shaped(type, literal => literal === 'normal' || literal === 'tangent')) {
    return { error: `${which} type must be "normal", "tangent" or an expression` };
  }
  if (!validValueExpr(magnitude, { nonzero: true })) {
    return { error: `${which} magnitude must be a nonzero number or expression` };
  }
  return { condition: { type: type as LoftCondition['type'], magnitude } };
}

/**
 * The loft request's shape: two or more ordered profiles
 * ({@link validateLoftProfiles}). Order is the loft's argument order. Up
 * to two guide sketches and the start/end takeoff conditions ride along. A
 * profile can't double as a guide (a guide must cross every profile, so a
 * curve lying IN a profile can never be one). Guides exclude thin mode
 * (kernel rule).
 */
export function validateLoft(body: any): LoftRequest | { error: string } {
  const options = validateLoftOptions(body);
  if ('error' in options) {
    return options;
  }
  const read = validateLoftProfiles(body?.profiles, options.surface === true, false);
  if ('error' in read) {
    return read;
  }
  // A create keeps no profile of a statement.
  const profiles = read.profiles as LoftProfileInput[];
  // Said before the scope is read: a surface's refusal of it is the engine's.
  const kindRefusal = loftKindRefusal(options, { scope: SurfaceRequests.picked(body).scope, profiles });
  if (kindRefusal) {
    return { error: kindRefusal };
  }
  const statements = loftProfileStatements(profiles);
  let filePath: string | null = statements[0]?.filePath ?? null;
  if (statements.some(statement => statement.filePath !== filePath)) {
    return { error: 'the profile sketches live in different files' };
  }
  const seen = new Set(statements.map(statementKey));
  const { guides } = body ?? {};
  const guideLocs: SketchLoc[] = [];
  if (guides !== undefined && guides !== null) {
    if (!Array.isArray(guides) || guides.length > 2) {
      return { error: 'guides must be at most two guide sketches' };
    }
    for (const raw of guides) {
      const loc = validateSketchLoc(raw);
      if (!loc) {
        return { error: 'a guide must carry the sketch {filePath, line}' };
      }
      if (filePath !== null && loc.filePath !== filePath) {
        return { error: 'the guide sketches live in a different file than the profiles' };
      }
      filePath = loc.filePath;
      const key = statementKey(loc);
      if (seen.has(key)) {
        return { error: 'a guide must be a different sketch from every profile and other guide' };
      }
      seen.add(key);
      guideLocs.push(loc);
    }
  }
  if (guideLocs.length > 0 && options.thin) {
    return { error: 'loft guides cannot be combined with thin walls' };
  }
  const scopeResult = validateScopeLocs(body, options.op);
  if ('error' in scopeResult) {
    return scopeResult;
  }
  const connections = validateLoftConnections(body.connections, false, profiles.length);
  if ('error' in connections) {
    return connections;
  }
  return { ...options, profiles, guides: guideLocs, scope: scopeResult.scope, connections: connections.connections };
}

/** One edited loft guide as the request carries it. */
export type EditLoftGuideInput =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'sketch' } & SketchLoc);

/** The edited loft guide list; a guide can't double as a sketch or a curve the profiles name. */
export function validateEditLoftGuides(
  raw: unknown,
  profiles: EditLoftProfileInput[] | undefined,
): { guides: EditLoftGuideInput[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length > 2) {
    return { error: 'guides must be at most two guide sketches' };
  }
  const guides: EditLoftGuideInput[] = [];
  const seen = new Set(loftProfileStatements(profiles ?? []).map(statementKey));
  for (const entry of raw) {
    if (entry?.kind === 'verbatim') {
      if (!Number.isInteger(entry.sourceIndex) || entry.sourceIndex < 0) {
        return { error: 'a kept guide must carry its statement argument index' };
      }
      const key = `verbatim-guide:${entry.sourceIndex}`;
      if (seen.has(key)) {
        return { error: 'the same kept guide appears twice' };
      }
      seen.add(key);
      guides.push({ kind: 'verbatim', sourceIndex: entry.sourceIndex });
    } else if (entry?.kind === 'sketch') {
      const loc = validateSketchLoc(entry);
      if (!loc) {
        return { error: 'a guide must carry the sketch {filePath, line}' };
      }
      const key = statementKey(loc);
      if (seen.has(key)) {
        return { error: 'a sketch cannot be both a profile and a guide' };
      }
      seen.add(key);
      guides.push({ kind: 'sketch', ...loc });
    } else {
      return { error: 'each guide must be {kind: "verbatim"|"sketch", …}' };
    }
  }
  return { guides };
}
