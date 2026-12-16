// Inspection tools — read-only views of a running FluidCAD workspace.
//
// Each tool maps to a single HTTP call against the FluidCAD server. The
// workspace resolution rule is consistent across all of them: an explicit
// `workspace` wins; with one running instance the singleton is used; with
// multiple, the agent must disambiguate.

import { findByWorkspace, listLiveInstances } from '../discovery.ts';
import { FluidCadClient, HttpError } from '../client.ts';
import { err, ok, type ToolResult } from '../types.ts';
import type { RegistryEntry } from '../types.ts';
import { MeasureImage, type MeasureImageInput } from './measure-image.ts';
import { ScreenshotRequest, type ImageBlock } from './screenshot-request.ts';
import { ScreenshotViews } from './screenshot-views.ts';

export type WorkspaceArg = {
  workspace?: string;
  /**
   * The engine a pinned server serves (`BuildServerOptions.pinnedWorkspace`).
   * Wins over `workspace`, and the registry is never read.
   */
  pinnedWorkspace?: RegistryEntry;
};

export type ResolvedClient = {
  client: FluidCadClient;
  entry: RegistryEntry;
};

/**
 * Resolve a workspace argument to a `FluidCadClient`. Returns an error
 * variant when the argument is ambiguous or cannot be matched. Callers own
 * `client.close()` (typically inside a finally).
 */
export function resolveClient(
  input: WorkspaceArg,
): ToolResult<ResolvedClient> {
  if (input?.pinnedWorkspace) {
    return ok({ client: new FluidCadClient(input.pinnedWorkspace), entry: input.pinnedWorkspace });
  }
  if (input?.workspace) {
    const entry = findByWorkspace(input.workspace);
    if (!entry) {
      return err(
        'workspace-not-found',
        `No running FluidCAD workspace at "${input.workspace}". Call list_workspaces to see what's available.`,
      );
    }
    return ok({ client: new FluidCadClient(entry), entry });
  }

  const instances = listLiveInstances();
  if (instances.length === 0) {
    return err('no-server', 'No running FluidCAD workspaces. Start one with `fluidcad serve`.');
  }
  if (instances.length > 1) {
    return err(
      'no-workspace',
      `Multiple FluidCAD workspaces are running (${instances.length}). Pass \`workspace\` to disambiguate.`,
      { workspaces: instances.map((e) => e.workspacePath) },
    );
  }
  return ok({ client: new FluidCadClient(instances[0]), entry: instances[0] });
}

async function callWithClient<T>(
  input: WorkspaceArg,
  fn: (client: FluidCadClient) => Promise<T>,
): Promise<ToolResult<T>> {
  const resolved = resolveClient(input);
  if (resolved.ok === false) {
    return resolved as ToolResult<T>;
  }
  const { client } = resolved.data;
  try {
    const data = await fn(client);
    return ok(data);
  } catch (e: any) {
    if (e instanceof HttpError) {
      return err('http-error', `HTTP ${e.statusCode}: ${e.body.slice(0, 200)}`, {
        statusCode: e.statusCode,
      });
    }
    return err('internal', e?.message ?? String(e));
  } finally {
    await client.close().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export type GetSceneSummaryInput = WorkspaceArg;
export async function getSceneSummary(input: GetSceneSummaryInput) {
  return callWithClient(input, (client) => client.getJson<unknown>('/api/scene/summary'));
}

/**
 * The flat pattern of each sheet metal part in the scene (step 15), without
 * its drawing: the fixed wall, the size and area, the walls with their
 * faces, the bend table and any reason the part cannot be unfolded with the
 * faces in the way. `shapeId` keeps the one part (its solid's id, or its
 * part name). `face` puts a face of that part on the bench for this call —
 * its index among the folded solid's faces, as `walls[].faces` lists them —
 * and needs one part addressed: `shapeId`, or a scene with one sheet metal
 * part. Nothing of it is kept: the next call without it is the default.
 * `slabs: true` reads the plain slabs too — flat plates of one thickness
 * that no sheet metal tool built — each marked `slab`, and every other
 * solid with why it is no slab as its error.
 */
export type GetFlatPatternInput = WorkspaceArg & { shapeId?: string; face?: number; slabs?: boolean };
export async function getFlatPattern(input: GetFlatPatternInput) {
  if (input?.shapeId !== undefined && (typeof input.shapeId !== 'string' || input.shapeId.trim() === '')) {
    return err('invalid-input', '`shapeId` must be a sheet metal part\'s shape id or part name when provided.');
  }
  if (input?.face !== undefined && (!Number.isInteger(input.face) || input.face < 0)) {
    return err('invalid-input', '`face` must be the index of a face of the folded part: a whole number, 0 or more.');
  }
  if (input?.slabs !== undefined && typeof input.slabs !== 'boolean') {
    return err('invalid-input', '`slabs` must be true or false: true reads the plain flat plates too, those no sheet metal tool built.');
  }
  const slabs = input?.slabs === true;
  const wanted = input?.shapeId?.trim();
  const face = input?.face;
  const isWanted = (part: { shapeId: string; label: string }) =>
    wanted === undefined || part.shapeId === wanted || part.label.toLowerCase() === wanted.toLowerCase();
  const read = await callWithClient(input ?? {}, async (client): Promise<FlatPatternRead> => {
    const listed = await FlatPatternReads.ask(client, null, slabs);
    const mine = listed.parts?.filter(isWanted) ?? [];
    // A face is one part's: the part `shapeId` names, or the scene's only sheet metal part.
    return face === undefined || mine.length !== 1 ? listed : FlatPatternReads.ask(client, { part: mine[0].shapeId, face }, slabs);
  });
  if (read.ok === false) {
    return read;
  }
  const { parts, refusal } = read.data;
  if (!parts) {
    return refusal!;
  }
  const named = { parts: parts.map((part) => ({ shapeId: part.shapeId, label: part.label })) };
  const mine = parts.filter(isWanted);
  if (wanted !== undefined && mine.length === 0) {
    return err('not-found', `No sheet metal part "${wanted}" in the scene.`, named);
  }
  if (face !== undefined && mine.length !== 1) {
    return err(
      'invalid-input',
      parts.length === 0
        ? 'The scene has no sheet metal part to lay a face of on the bench.'
        : `\`face\` is a face of one part: pass \`shapeId\`. The scene holds ${parts.length} sheet metal parts.`,
      named,
    );
  }
  return ok({ parts: mine });
}

/** What the engine answered a flat pattern read: the parts, or why it refused. */
type FlatPatternRead = { parts: ReturnType<typeof FlatPatternSummary.of>[] | null; refusal: ReturnType<typeof err> | null };

/** `GET /api/flat-pattern`, read whatever its status. */
class FlatPatternReads {
  /** Every sheet metal part's flat pattern, `fixed` — a face picked on one of them — on the bench for this call; with `slabs`, the plain slabs' too. */
  static async ask(client: FluidCadClient, fixed: { part: string; face: number } | null, slabs = false): Promise<FlatPatternRead> {
    const asked = [
      ...(fixed ? [`fixed=${encodeURIComponent(JSON.stringify([fixed]))}`] : []),
      ...(slabs ? ['slabs=true'] : []),
    ];
    const raw = await client.getRaw(`/api/flat-pattern${asked.length > 0 ? `?${asked.join('&')}` : ''}`);
    const text = raw.data.toString('utf8');
    let body: { parts?: unknown[]; error?: unknown } = {};
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: the status says the rest.
    }
    if (raw.statusCode < 400) {
      const parts = (Array.isArray(body.parts) ? body.parts : []).map((part) => FlatPatternSummary.of(part as FlatPartAnswer));
      return { parts, refusal: null };
    }
    if (raw.statusCode === 400 && typeof body.error === 'string') {
      // The part or the face is not in the scene: the engine's words, with the parts it has.
      const code = /^No sheet metal part/.test(body.error) ? 'not-found' : 'invalid-input';
      return { parts: null, refusal: err(code, body.error, Array.isArray(body.parts) ? { parts: body.parts } : undefined) };
    }
    return { parts: null, refusal: err('http-error', `HTTP ${raw.statusCode}: ${text.slice(0, 200)}`, { statusCode: raw.statusCode }) };
  }
}

/** The engine's answer for one part, as `GET /api/flat-pattern` sends it. */
type FlatPartAnswer = {
  shapeId: string;
  label: string;
  /** On an assembly: how many of the part it holds, the configuration it was inserted with, and its instances. */
  quantity?: number;
  configuration?: string;
  instances?: { id: string; name: string }[];
  /** Asked for with `slabs`: a plain slab, or a body that is not one (its `error` then says why). */
  slab?: true;
  unit: string;
  thickness: number;
  fixed: { wall: number | null; label: string | null; explicit: boolean };
  error: { reason: string; message: string; hint: string | null; faces: number[] } | null;
  size: { width: number; height: number } | null;
  area: number | null;
  walls: { id: number; label: string; faces: number[] }[];
  bends: { number: number; angle: number; direction: 'up' | 'down'; radius: number; kFactor: number; allowance: number; length: number; conical?: true }[];
};

/**
 * A part's flat pattern for an agent: the numbers, not the drawing's loops.
 * On an assembly, with how many of the part it holds, the configuration it
 * was inserted with and its instances, as the engine answers them. A
 * plain slab, and a body asked for as one, keeps its `slab` mark.
 */
class FlatPatternSummary {
  static of(part: FlatPartAnswer) {
    return {
      shapeId: part.shapeId,
      label: part.label,
      ...(typeof part.quantity === 'number' ? { quantity: part.quantity } : {}),
      ...(typeof part.configuration === 'string' ? { configuration: part.configuration } : {}),
      ...(Array.isArray(part.instances) ? { instances: part.instances.map((instance) => ({ id: instance.id, name: instance.name })) } : {}),
      ...(part.slab === true ? { slab: true } : {}),
      unit: part.unit,
      thickness: part.thickness,
      fixed: { wall: part.fixed?.label ?? null, explicit: part.fixed?.explicit === true },
      size: part.size,
      area: part.area,
      walls: (part.walls ?? []).map((wall) => ({ label: wall.label, faces: wall.faces ?? [] })),
      bends: (part.bends ?? []).map((bend) => ({
        number: bend.number,
        angle: bend.angle,
        direction: bend.direction,
        radius: bend.radius,
        kFactor: bend.kFactor,
        allowance: bend.allowance,
        length: bend.length,
        ...(bend.conical ? { conical: true } : {}),
      })),
      error: part.error ? { reason: part.error.reason, message: part.error.message, hint: part.error.hint, faces: part.error.faces } : null,
    };
  }
}

/**
 * Ask a provider — a named question the engine answers about the rendered
 * scene — through `GET /api/query/<provider>?args=<json>`. Answers
 * `{ value }`, the provider's JSON as it is. Arguments the provider refuses
 * are `invalid-input` in its words; a provider nobody registered is
 * `not-found` with the ids there are in `details.providers`; no rendered
 * scene, or an engine that predates providers, is `not-found` alone.
 */
export type QueryProviderInput = WorkspaceArg & { provider: string; args?: Record<string, unknown> };
export async function queryProvider(input: QueryProviderInput) {
  if (typeof input?.provider !== 'string' || input.provider.trim() === '') {
    return err('invalid-input', '`provider` must be a provider\'s id, such as "flat-patterns".');
  }
  if (input.args !== undefined && (typeof input.args !== 'object' || input.args === null || Array.isArray(input.args))) {
    return err('invalid-input', '`args` must be an object: the arguments the provider takes.');
  }
  const query = input.args === undefined ? '' : `?args=${encodeURIComponent(JSON.stringify(input.args))}`;
  const read = await callWithClient(input, (client) => client.getRaw(`/api/query/${encodeURIComponent(input.provider.trim())}${query}`));
  if (read.ok === false) {
    return read;
  }
  const text = read.data.data.toString('utf8');
  const status = read.data.statusCode;
  let body: { value?: unknown; error?: unknown; providers?: unknown } = {};
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: the status says the rest.
  }
  if (status < 400) {
    return ok({ value: body.value ?? null });
  }
  if (status === 400 && typeof body.error === 'string') {
    return err('invalid-input', body.error);
  }
  if (status === 404 && typeof body.error === 'string') {
    return err('not-found', body.error, Array.isArray(body.providers) ? { providers: body.providers } : undefined);
  }
  return err('http-error', `HTTP ${status}: ${text.slice(0, 200)}`, { statusCode: status });
}

export type ListShapesInput = WorkspaceArg;
export async function listShapes(input: ListShapesInput) {
  return callWithClient(input, (client) => client.getJson<unknown>('/api/scene/shapes'));
}

export type GetCompileErrorInput = WorkspaceArg;
export async function getCompileError(input: GetCompileErrorInput) {
  return callWithClient(input, (client) => client.getJson<unknown>('/api/scene/compile-error'));
}

/** The project parameters of every `*.params.js` file — the catalog's snapshot, no model needed. */
export type ListGlobalParamsInput = WorkspaceArg;
export async function listGlobalParams(input: ListGlobalParamsInput) {
  return callWithClient(input, (client) => client.getJson<unknown>('/api/global-params'));
}

/**
 * The materials a part's `.material(id)` can name: the built-ins, the
 * project's `fluidcad.json` map and the user's own list from Settings →
 * Materials (`source: 'global'`, not in the project yet). No model needed.
 */
export type ListMaterialsInput = WorkspaceArg;
export async function listMaterials(input: ListMaterialsInput) {
  return callWithClient(input, async (client) => ({ materials: await client.getJson<unknown>('/api/materials') }));
}

/**
 * One of `shapeId` (a single shape) or `partId` (a part row's aggregate over
 * its final solids, with `material` / `massG` when its `.material(id)`
 * resolves and `warning` when it does not).
 */
export type GetShapePropertiesInput = WorkspaceArg & { shapeId?: string; partId?: string };
export async function getShapeProperties(input: GetShapePropertiesInput) {
  const shapeId = typeof input?.shapeId === 'string' && input.shapeId !== '' ? input.shapeId : null;
  const partId = typeof input?.partId === 'string' && input.partId !== '' ? input.partId : null;
  if (shapeId !== null && partId !== null) {
    return err('invalid-input', 'Pass either `shapeId` or `partId`, not both.');
  }
  if (partId !== null) {
    return callWithClient(input, (client) =>
      client.getJson<unknown>(`/api/part-properties?partId=${encodeURIComponent(partId)}`),
    );
  }
  if (shapeId === null) {
    return err('invalid-input', 'One of `shapeId` or `partId` is required and must be a non-empty string.');
  }
  return callWithClient(input, (client) =>
    client.getJson<unknown>(`/api/shape-properties?shapeId=${encodeURIComponent(shapeId)}`),
  );
}

export type GetFacePropertiesInput = WorkspaceArg & {
  shapeId: string;
  faceIndex: number;
};
export async function getFaceProperties(input: GetFacePropertiesInput) {
  if (!input?.shapeId || typeof input.shapeId !== 'string') {
    return err('invalid-input', '`shapeId` is required and must be a non-empty string.');
  }
  if (
    typeof input.faceIndex !== 'number' ||
    !Number.isInteger(input.faceIndex) ||
    input.faceIndex < 0
  ) {
    return err('invalid-input', '`faceIndex` is required and must be a non-negative integer.');
  }
  const { shapeId, faceIndex } = input;
  return callWithClient(input, (client) =>
    client.getJson<unknown>(
      `/api/face-properties?shapeId=${encodeURIComponent(shapeId)}&faceIndex=${faceIndex}`,
    ),
  );
}

export type GetEdgePropertiesInput = WorkspaceArg & {
  shapeId: string;
  edgeIndex: number;
};
export async function getEdgeProperties(input: GetEdgePropertiesInput) {
  if (!input?.shapeId || typeof input.shapeId !== 'string') {
    return err('invalid-input', '`shapeId` is required and must be a non-empty string.');
  }
  if (
    typeof input.edgeIndex !== 'number' ||
    !Number.isInteger(input.edgeIndex) ||
    input.edgeIndex < 0
  ) {
    return err('invalid-input', '`edgeIndex` is required and must be a non-negative integer.');
  }
  const { shapeId, edgeIndex } = input;
  return callWithClient(input, (client) =>
    client.getJson<unknown>(
      `/api/edge-properties?shapeId=${encodeURIComponent(shapeId)}&edgeIndex=${edgeIndex}`,
    ),
  );
}

export type HitTestInput = WorkspaceArg & {
  shapeId: string;
  rayOrigin: [number, number, number];
  rayDir: [number, number, number];
  edgeThreshold?: number;
};
export async function hitTest(input: HitTestInput) {
  if (!input?.shapeId || typeof input.shapeId !== 'string') {
    return err('invalid-input', '`shapeId` is required and must be a non-empty string.');
  }
  if (!isVec3(input?.rayOrigin)) {
    return err('invalid-input', '`rayOrigin` must be a 3-element array of finite numbers.');
  }
  if (!isVec3(input?.rayDir)) {
    return err('invalid-input', '`rayDir` must be a 3-element array of finite numbers.');
  }
  const edgeThreshold = input.edgeThreshold;
  if (
    edgeThreshold !== undefined &&
    (typeof edgeThreshold !== 'number' || !Number.isFinite(edgeThreshold) || edgeThreshold < 0)
  ) {
    return err('invalid-input', '`edgeThreshold` must be a non-negative finite number when provided.');
  }
  const body = {
    shapeId: input.shapeId,
    rayOrigin: input.rayOrigin,
    rayDir: input.rayDir,
    edgeThreshold: edgeThreshold ?? 0,
  };
  return callWithClient(input, (client) => client.postJson<unknown>('/api/hit-test', body));
}

/** Where a filter expression is evaluated — a scene object, a part, or an assembly instance. */
export type SelectionScopeInput = { sceneObjectId: string } | { part: string } | { instanceId: string };

/**
 * Input checks shared by `resolve_selection` and the filter form of
 * `measure` entities: the server validates again, but a malformed scope is
 * cheaper to refuse here with the exact field named.
 */
export class SelectionInputs {
  static expressionError(expression: unknown, label = '`expression`'): string | null {
    if (typeof expression !== 'string' || expression.trim().length === 0) {
      return `${label} must be a non-empty string of FluidCAD filter syntax, e.g. face().onPlane("xy", 10).`;
    }
    return null;
  }

  static scopeError(scope: unknown, label = '`scope`'): string | null {
    if (scope === undefined) {
      return null;
    }
    if (typeof scope !== 'object' || scope === null || Array.isArray(scope)) {
      return `${label} must be one of { sceneObjectId }, { part } or { instanceId }.`;
    }
    const keys = Object.keys(scope);
    const given = keys.filter((k) => k === 'sceneObjectId' || k === 'part' || k === 'instanceId');
    if (given.length !== 1 || keys.length !== 1) {
      return `${label} needs exactly one of sceneObjectId, part or instanceId.`;
    }
    const value = (scope as Record<string, unknown>)[given[0]];
    if (typeof value !== 'string' || value.length === 0) {
      return `${label}.${given[0]} must be a non-empty string.`;
    }
    return null;
  }
}

/** A face/edge ref the way `measure` and `hit_test` address entities. */
export type SelectionPickInput = { shapeId: string; kind: 'face' | 'edge' | 'vertex'; index: number };

export type ResolveSelectionInput = WorkspaceArg & {
  expression?: string;
  picks?: SelectionPickInput[];
  scope?: SelectionScopeInput;
  before?: number;
};

/**
 * Input checks for the pick and boundary forms of `resolve_selection`: the
 * server validates again, but a malformed ref is cheaper to refuse here
 * with the exact field named.
 */
class ResolveSelectionInputs {
  static readonly MAX_PICKS = 500;

  static error(input: ResolveSelectionInput | undefined): string | null {
    const hasExpression = input?.expression !== undefined;
    const hasPicks = input?.picks !== undefined;
    if (hasExpression === hasPicks) {
      return 'Pass exactly one of `expression` (filter syntax) or `picks` ({ shapeId, kind, index } refs).';
    }
    if (hasExpression) {
      const expressionError = SelectionInputs.expressionError(input!.expression);
      if (expressionError) {
        return expressionError;
      }
    } else {
      const picks = input!.picks;
      if (!Array.isArray(picks) || picks.length === 0 || picks.length > ResolveSelectionInputs.MAX_PICKS) {
        return `\`picks\` must be an array of 1-${ResolveSelectionInputs.MAX_PICKS} { shapeId, kind, index } refs.`;
      }
      for (let i = 0; i < picks.length; i++) {
        const pick = picks[i];
        const validKind = pick?.kind === 'face' || pick?.kind === 'edge' || pick?.kind === 'vertex';
        const validIndex = Number.isInteger(pick?.index) && pick.index >= 0;
        if (!pick || typeof pick.shapeId !== 'string' || pick.shapeId.length === 0 || !validKind || !validIndex) {
          return `\`picks[${i}]\` needs a shapeId, a kind (face | edge | vertex) and a non-negative index.`;
        }
      }
    }
    const scopeError = SelectionInputs.scopeError(input?.scope);
    if (scopeError) {
      return scopeError;
    }
    if (input?.before !== undefined && (!Number.isInteger(input.before) || input.before < 1)) {
      return '`before` must be a positive integer: the scene-object index (from get_scene_summary) of the statement the selection is written before.';
    }
    return null;
  }
}

export async function resolveSelection(input: ResolveSelectionInput) {
  const problem = ResolveSelectionInputs.error(input);
  if (problem) {
    return err('invalid-input', problem);
  }
  const body = {
    ...(input.expression !== undefined ? { expression: input.expression } : { picks: input.picks }),
    ...(input.scope ? { scope: input.scope } : {}),
    ...(input.before !== undefined ? { before: input.before } : {}),
  };
  return callWithClient(input, (client) => client.postJson<unknown>('/api/resolve-selection', body));
}

export type ValidateInput = WorkspaceArg & { shapeIds?: string[]; instanceId?: string };

/**
 * Input checks for `validate`: the server validates again, but a malformed
 * list is cheaper to refuse here with the exact field named.
 */
class ValidateInputs {
  static readonly MAX_SHAPE_IDS = 500;

  static error(input: ValidateInput | undefined): string | null {
    const shapeIds = input?.shapeIds;
    if (shapeIds !== undefined) {
      if (!Array.isArray(shapeIds) || shapeIds.length === 0 || shapeIds.length > ValidateInputs.MAX_SHAPE_IDS) {
        return `\`shapeIds\` must be an array of 1-${ValidateInputs.MAX_SHAPE_IDS} shape ids when given; omit it to check every solid the scene renders.`;
      }
      if (!shapeIds.every((id) => typeof id === 'string' && id.length > 0)) {
        return '`shapeIds` entries must be non-empty strings (ids from list_shapes or get_scene_summary).';
      }
    }
    const instanceId = input?.instanceId;
    if (instanceId !== undefined && (typeof instanceId !== 'string' || instanceId.length === 0)) {
      return '`instanceId` must be a non-empty string when given (`instances[].instanceId` from get_scene_summary in an assembly file).';
    }
    return null;
  }
}

export async function validate(input: ValidateInput) {
  const error = ValidateInputs.error(input);
  if (error) {
    return err('invalid-input', error);
  }
  const body = {
    ...(input?.shapeIds ? { shapeIds: input.shapeIds } : {}),
    ...(input?.instanceId !== undefined ? { instanceId: input.instanceId } : {}),
  };
  return callWithClient(input ?? {}, (client) => client.postJson<unknown>('/api/validate', body));
}

export type InterferencePoseInput = {
  instanceId: string;
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
};
export type InterfereInput = WorkspaceArg & {
  instanceIds?: string[];
  shapeIds?: string[];
  tolerance?: number;
  poses?: InterferencePoseInput[];
};

/**
 * Input checks for `interfere`: the server validates again, but a malformed
 * list or threshold is cheaper to refuse here with the exact field named.
 */
class InterfereInputs {
  static readonly MAX_IDS = 500;

  static error(input: InterfereInput | undefined): string | null {
    const idsError = InterfereInputs.idListError('shapeIds', input?.shapeIds, 'ids from list_shapes or get_scene_summary; omit it to check every solid the scene renders')
      ?? InterfereInputs.idListError('instanceIds', input?.instanceIds, '`instances[].instanceId` from get_scene_summary in an assembly file; omit it to check every instance');
    if (idsError) {
      return idsError;
    }
    const tolerance = input?.tolerance;
    if (tolerance !== undefined && (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0)) {
      return '`tolerance` must be a finite number >= 0: the smallest shared volume, in the document unit cubed, that counts as a clash.';
    }
    const poses = input?.poses;
    if (poses !== undefined) {
      if (!Array.isArray(poses) || poses.length === 0) {
        return '`poses` must be a non-empty array of { instanceId, position, quaternion } when given.';
      }
      for (const pose of poses) {
        if (typeof pose?.instanceId !== 'string' || pose.instanceId.length === 0) {
          return '`poses` entries need a non-empty `instanceId` (get_scene_summary\'s `instances[].pose` entries have this shape).';
        }
        if (!InterfereInputs.isPose(pose)) {
          return `\`poses\` entry for "${pose.instanceId}" needs a finite position {x,y,z} and a non-zero quaternion {x,y,z,w}.`;
        }
      }
    }
    return null;
  }

  private static idListError(field: string, value: unknown, hint: string): string | null {
    if (value === undefined) {
      return null;
    }
    if (!Array.isArray(value) || value.length === 0 || value.length > InterfereInputs.MAX_IDS) {
      return `\`${field}\` must be an array of 1-${InterfereInputs.MAX_IDS} ids when given (${hint}).`;
    }
    if (!value.every((id) => typeof id === 'string' && id.length > 0)) {
      return `\`${field}\` entries must be non-empty strings (${hint}).`;
    }
    return null;
  }

  private static isPose(pose: InterferencePoseInput): boolean {
    const finite = (v: unknown, keys: string[]) =>
      typeof v === 'object' && v !== null && keys.every((k) => Number.isFinite((v as Record<string, unknown>)[k]));
    if (!finite(pose.position, ['x', 'y', 'z']) || !finite(pose.quaternion, ['x', 'y', 'z', 'w'])) {
      return false;
    }
    const q = pose.quaternion;
    return Math.hypot(q.x, q.y, q.z, q.w) > 0;
  }
}

export async function interfere(input: InterfereInput) {
  const error = InterfereInputs.error(input);
  if (error) {
    return err('invalid-input', error);
  }
  const body = {
    ...(input?.instanceIds ? { instanceIds: input.instanceIds } : {}),
    ...(input?.shapeIds ? { shapeIds: input.shapeIds } : {}),
    ...(input?.tolerance !== undefined ? { tolerance: input.tolerance } : {}),
    ...(input?.poses ? { poses: input.poses } : {}),
  };
  return callWithClient(input ?? {}, (client) => client.postJson<unknown>('/api/interfere', body));
}

export type MeasureIndexEntityInput = { shapeId: string; kind: 'face' | 'edge'; index: number; instanceId?: string };
export type MeasureFilterEntityInput = { expression: string; scope?: SelectionScopeInput };
export type MeasureEntityInput = MeasureIndexEntityInput | MeasureFilterEntityInput;

/**
 * Input checks for an entity list in the `measure` union — index refs or
 * filter expressions — shared by `measure` and the screenshot tools'
 * `highlight`.
 */
export class MeasureEntityInputs {

  static error(entities: unknown, bounds: { min: number; max: number; label: string }): string | null {
    const { min, max, label } = bounds;
    if (!Array.isArray(entities) || entities.length < min || entities.length > max) {
      return `\`${label}\` must be an array of ${min}-${max} face/edge references or filter expressions.`;
    }
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i] as Partial<MeasureIndexEntityInput & MeasureFilterEntityInput> | null;
      if (entity && typeof entity === 'object' && 'expression' in entity) {
        const problem = SelectionInputs.expressionError(entity.expression, `\`${label}[${i}].expression\``)
          ?? SelectionInputs.scopeError(entity.scope, `\`${label}[${i}].scope\``);
        if (problem) {
          return problem;
        }
        continue;
      }
      const validKind = entity?.kind === 'face' || entity?.kind === 'edge';
      const validIndex = typeof entity?.index === 'number' && Number.isInteger(entity.index) && entity.index >= 0;
      if (!entity || typeof entity.shapeId !== 'string' || !entity.shapeId || !validKind || !validIndex) {
        return `Each \`${label}\` entry needs a \`shapeId\`, a \`kind\` (face|edge) and a non-negative \`index\`, or an \`expression\` (with optional \`scope\`).`;
      }
      if (entity.instanceId !== undefined && (typeof entity.instanceId !== 'string' || !entity.instanceId)) {
        return `\`${label}[${i}].instanceId\` must be a non-empty string when given.`;
      }
    }
    return null;
  }
}

export type MeasureInput = WorkspaceArg & { entities: MeasureEntityInput[]; image?: MeasureImageInput };

/**
 * Measure, and — when `image` is given — also capture the measured entities
 * highlighted with the primary value drawn between its realizing points.
 * The result then carries `image` beside the measurement, which `toMcp`
 * renders as a text block followed by an image block.
 */
export async function measure(input: MeasureInput) {
  const entities = input?.entities;
  const problem = MeasureEntityInputs.error(entities, { min: 1, max: 8, label: 'entities' });
  if (problem) {
    return err('invalid-input', problem);
  }
  const image = MeasureImage.validate(input?.image, (view) => ScreenshotViews.validate(view));
  if (image.ok === false) {
    return image as ToolResult<unknown>;
  }
  const resolved = resolveClient(input);
  if (resolved.ok === false) {
    return resolved as ToolResult<unknown>;
  }
  const { client } = resolved.data;
  try {
    const measured = await client.postJson<Record<string, any>>('/api/measure', { entities });
    if (input.image === undefined) {
      return ok<unknown>(measured);
    }
    const shot = await ScreenshotRequest.post(client, MeasureImage.screenshotBody(measured, image.data));
    if (shot.ok === false) {
      return err(shot.code, `measured, but the image failed: ${shot.message}`, { ...(shot.details as object ?? {}), measured });
    }
    const withImage: Record<string, unknown> = { ...measured, image: shot.data.image satisfies ImageBlock };
    return ok<unknown>(withImage);
  } catch (e: any) {
    return ScreenshotRequest.wrapError<unknown>(e);
  } finally {
    await client.close().catch(() => {});
  }
}

function isVec3(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}
