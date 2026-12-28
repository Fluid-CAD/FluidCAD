// Assembly previews (generated parts and assemblies, G4).

import type { ContactEntity } from '../../../lib/assembly-solver/types.js';
import { engineFetch } from '../engine-transport/engine-transport';
import type { NewVariable } from './wire';
import { JSON_HEADERS, postJson } from './internal/http';
import type { ApplyFeatureEntity } from './apply-feature';
import type { CatalogParamExpr, CatalogParamValue } from './part-catalog';

/** A value an insert of a generated definition takes, by id: a literal, or source text written as it is. */
export type InsertValue = CatalogParamValue | CatalogParamExpr;

/** The tier a preview's generated parts build at: `'preview'` while a control moves, `'full'` once it settles. */
export type PreviewDetail = 'preview' | 'full';

/**
 * `POST /api/assembly-preview`: render the assembly on screen with a
 * dialog's insert (`create`) or values edit (`edit`) applied in memory —
 * nothing is written. `token` is the dialog's; `values` by id (for an edit,
 * the changed ones), `unset` the ids an edit resets.
 */
export type AssemblyPreviewBody = {
  token: string;
  filePath: string;
  detail: PreviewDetail;
  values: Record<string, InsertValue>;
  newVariables?: NewVariable[];
} & (
  | { mode: 'create'; definition: { file: string; exportName: string } }
  | { mode: 'edit'; line: number; unset?: string[]; row?: string }
);

/** The phases of one preview answer, in ms (a tenth): what S8 measures. */
export type AssemblyPreviewTimings = {
  totalMs: number;
  queueMs?: number;
  editMs?: number;
  waitMs?: number;
  evaluateMs?: number;
  compareMs?: number;
  renderMs?: number;
  collectMs?: number;
  sendMs?: number;
  payloadBytes?: number;
};

/** The generated-part report a preview answers with (lib `GeneratedRenderReport`), as far as the page reads it. */
export type AssemblyPreviewReport = {
  detail?: PreviewDetail;
  hits?: { kept: number; cached: number };
  misses?: number;
  layoutMs?: number;
  buildMs?: number;
};

/**
 * What a preview request answers. `rendered` / `build-error`: its scene went
 * out (`scene-rendered` with `preview: { token }`); `compile-error`: the
 * previewed code doesn't compile and no scene went out; `superseded`: a
 * newer request or render will speak instead (`ended`: the preview is
 * over); `refused`: the writer would refuse the edit (`status`, `reason`,
 * `code`), or the server could not be reached (`status` 0).
 */
export type AssemblyPreviewAnswer =
  | {
    state: 'rendered' | 'build-error';
    token: string;
    version?: number;
    objectErrors?: { name?: string; message: string }[];
    timings?: AssemblyPreviewTimings;
    generated?: AssemblyPreviewReport | null;
  }
  | { state: 'compile-error'; token: string; compileError?: { message?: string }; timings?: AssemblyPreviewTimings }
  | { state: 'superseded'; token: string; reason: 'newer-request' | 'newer-render' | 'ended' }
  | { state: 'refused'; token: string; status: number; reason: string; code?: string };

/** Ask for a preview render; every failure is an answer (`refused`), never a throw — unless `signal` aborts it. */
export async function postAssemblyPreview(body: AssemblyPreviewBody, signal?: AbortSignal): Promise<AssemblyPreviewAnswer> {
  let res: Response;
  try {
    res = await engineFetch('api/assembly-preview', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), signal });
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    return { state: 'refused', token: body.token, status: 0, reason: 'Could not reach the FluidCAD server' };
  }
  const answer = await res.json().catch(() => null);
  if (res.ok && answer && typeof answer.state === 'string') {
    return answer as AssemblyPreviewAnswer;
  }
  return {
    state: 'refused',
    token: body.token,
    status: res.status,
    reason: answer?.reason ?? answer?.error ?? `Request failed (${res.status})`,
    ...(typeof answer?.code === 'string' ? { code: answer.code } : {}),
  };
}

/**
 * End the preview `token` shows: the file's own code renders again. Answers
 * the server's state (`inactive` when its scene was no longer showing), or
 * null when the server can't be reached.
 */
export async function endAssemblyPreview(token: string): Promise<{ state: string } | null> {
  return postJson<{ state: string }>('api/assembly-preview/end', { token });
}

/** The writer request a preview's Apply posts — the route and body the preview rendered. */
export type PreviewWriterRequest = {
  route: 'part-catalog/insert' | 'update-insert-params';
  body: Record<string, unknown>;
};

/** Post a preview's writer request (its Apply); a refusal carries the server's sentence. */
export async function postPreviewWriter(writer: PreviewWriterRequest): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch(`api/${writer.route}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(writer.body) });
    const answer = await res.json().catch(() => null);
    if (!res.ok || answer?.success === false) {
      return { success: false, reason: answer?.reason ?? answer?.error ?? `Request failed (${res.status})` };
    }
    return { success: true };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * The exact source text of an insert()'s non-literal second-argument entries
 * (`{ Length: 'width - 160' }`) — the Edit-parameters dialog's expression
 * seeds. Null when the statement isn't addressable (cross-file target,
 * out-of-sync line, non-literal argument): the dialog falls back to plain
 * resolved values.
 */
export async function getInsertParamExpressions(
  filePath: string,
  sourceLine: number,
): Promise<Record<string, string> | null> {
  const data = await postJson<{ expressions: Record<string, string> | null }>(
    'api/insert-param-expressions',
    { filePath, sourceLine },
  );
  return data?.expressions ?? null;
}

/** The mate types the assembly solver supports (mirrors the kernel's mate()). */
export type AssemblyMateType =
  | 'fastened' | 'revolute' | 'slider' | 'cylindrical' | 'planar' | 'parallel' | 'pin-slot' | 'tangent';

/**
 * One occurrence level of a nested pick's export chain: `keys` when the
 * sub-assembly already exports the next handle (the key path within its
 * return object), `createFrom` when it doesn't — the handle's `insert()`
 * address in its own file, which the server turns into an export edit (and
 * thereby a key) before writing the mate.
 */
export type AssemblyMateViaEntry =
  | { keys: string[] }
  | { createFrom: { filePath: string; insertLine: number } };

/**
 * One side of a mate statement: the anchor whose `insert()` chain starts on
 * `instanceLine` (its serialized sourceLocation — the instance itself, or
 * with `viaParts` the top-level OCCURRENCE the pick lives under) and the
 * part-owned connector's name. A direct side dereferences as
 * `<binding>.connectors.<connectorName>`; a `viaParts` side reaches through
 * `.parts.<keys...>` export chains, one entry per occurrence level.
 */
export type AssemblyMateConnectorRef = {
  instanceLine: number;
  connectorName: string;
  viaParts?: AssemblyMateViaEntry[];
  /**
   * The anchor is a replica: `instanceLine` is its `replicate()` statement's
   * line and the side lives on its row-th (0-based) copy.
   */
  replicaRow?: number;
  /**
   * The side is a copy of the connector, made by the part's `copy()`
   * statement: the server writes `.connectors.<connectorName>.instance(slot)`.
   */
  slot?: number;
};

/**
 * A mate side picked on the model where no connector stands: the face or
 * edge, and the point of it the hover offered. Apply takes the connector
 * that stands there by then, or makes one — in the part's own file, or, for
 * a part the project cannot edit, declared in the assembly file.
 */
export type AssemblyMatePickedRef = {
  instanceLine: number;
  viaParts?: AssemblyMateViaEntry[];
  replicaRow?: number;
  pick: ApplyFeatureEntity;
  anchor: { kind: 'center' | 'start' | 'end' };
};

/** The mate dialog's option state; no-op values are omitted from the chain. */
export type AssemblyMateOptions = {
  flip?: boolean;
  rotate?: number;
  offset?: [number, number, number] | null;
  limits?: [number, number] | null;
  /** Tangent only: false writes `.noPropagate()`; true/absent writes nothing. */
  propagate?: boolean;
};

/**
 * One side of a tangent mate: the instance address plus EITHER the matched
 * exposure's name or the raw pick the server find-or-creates one from at
 * apply time.
 */
export type AssemblyMateGeometryRef = {
  instanceLine: number;
  exposeName?: string;
  pick?: { shapeId: string; sub: { type: 'face' | 'edge'; index: number } };
  /** The instance is a replica — see AssemblyMateConnectorRef.replicaRow. */
  replicaRow?: number;
};

/**
 * One assembly-connector side: the `connector('name', [x, y, z])` statement
 * starting on `connectorLine` — the server dereferences its binding. With
 * `slot`, one of its copies (`bay.instance(2)`): `connectorLine` stays the
 * seed's statement.
 */
export type AssemblyMateFrameRef = {
  connectorLine: number;
  connectorName: string;
  slot?: number;
};

export type AssemblyMatePayload = {
  type: AssemblyMateType;
  connectorA?: AssemblyMateConnectorRef | AssemblyMatePickedRef;
  connectorB?: AssemblyMateConnectorRef | AssemblyMatePickedRef;
  /** Tangent sides (the per-type side-kind rule is validated server-side). */
  geometryA?: AssemblyMateGeometryRef;
  geometryB?: AssemblyMateGeometryRef;
  /** Assembly-connector sides — lower-pair mates only, at most one of the two. */
  frameA?: AssemblyMateFrameRef;
  frameB?: AssemblyMateFrameRef;
  options?: AssemblyMateOptions;
};

/**
 * Mate-dialog commit: append a fresh `mate()` statement (`create`) or
 * re-render an existing one in place from the dialog's full state (`edit`,
 * addressed by the statement's serialized sourceLocation line). Failure
 * bodies surface their reason (preflight refusal, stale line, ack timeout).
 */
export async function applyAssemblyMate(
  filePath: string,
  spec:
    | { create: AssemblyMatePayload }
    | { edit: AssemblyMatePayload & { sourceLine: number } },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/assembly-mate', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath, ...spec }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/** The relation types the solver couples (mirrors the kernel's relation()). */
export type AssemblyRelationType = 'gear' | 'rack-and-pinion';

/**
 * One side of a relation statement: the `mate()` statement starting on
 * `mateLine` (its serialized sourceLocation). The server dereferences the
 * statement's `const` binding, hoisting one onto a bare `mate(...)`.
 */
export type AssemblyRelationMateRef = { mateLine: number };

export type AssemblyRelationPayload = {
  type: AssemblyRelationType;
  mateA: AssemblyRelationMateRef;
  mateB: AssemblyRelationMateRef;
  /** Gear: turns of B per turn of A. Rack-and-pinion: B's travel per revolution of A. Positive. */
  ratio: number;
  /** `.reverse()` — false/absent writes nothing. */
  reverse?: boolean;
};

/**
 * Relation-dialog commit: append a fresh `relation()` statement (`create`)
 * or re-render an existing one in place (`edit`, addressed by the
 * statement's serialized sourceLocation line). Failure bodies surface their
 * reason (preflight refusal, stale line, ack timeout).
 */
export async function applyAssemblyRelation(
  filePath: string,
  spec:
    | { create: AssemblyRelationPayload }
    | { edit: AssemblyRelationPayload & { sourceLine: number } },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/assembly-relation', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath, ...spec }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/** What one tangent-mate pick resolves to (17-mate-tangent §7.3). */
export type ContactPickResult = {
  /** The picked geometry's enclosing part and its exposure bookkeeping. */
  donor: {
    partName: string;
    filePath: string;
    line: number;
    column: number;
    /** Exposure already serving the picked shape, or null (Apply creates one). */
    matched: string | null;
    existingNames: string[];
  } | null;
  /** Canonical contact classification; null seed = unsupported surface form. */
  seed: ContactEntity | null;
  chain: ContactEntity[];
};

/**
 * Resolve a tangent-mate face/edge pick: donor part + find-or-create
 * exposure data + the contact classification the provisional solve and the
 * in-panel pair validation consume.
 */
export async function classifyContactPick(
  pick: { shapeId: string; sub: { type: 'face' | 'edge'; index: number } },
): Promise<ContactPickResult | { error: string }> {
  try {
    const res = await engineFetch('api/classify-contact', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ pick }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { error: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body as ContactPickResult;
  } catch {
    return { error: 'Could not reach the FluidCAD server' };
  }
}

/** A connector statement's dialog-editable properties (the pen-button editor). */
export type ConnectorProperties = {
  name: string;
  rotate: { axis: 'x' | 'y' | 'z'; angle: number } | null;
  offset: [number, number, number] | null;
};

/**
 * Read a connector statement's properties from its part file (the current
 * buffer when open, disk otherwise). Null when the statement can't be read
 * or isn't a dialog-editable connector.
 */
export async function fetchConnectorProperties(
  sourceLocation: { filePath: string; line: number },
): Promise<ConnectorProperties | { error: string }> {
  try {
    const res = await engineFetch('api/part-connector-properties', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath: sourceLocation.filePath, sourceLine: sourceLocation.line }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { error: body?.error ?? `Request failed (${res.status})` };
    }
    return body as ConnectorProperties;
  } catch {
    return { error: 'Could not reach the FluidCAD server' };
  }
}

/**
 * Rewrite a connector statement's name and adjustment chain in its part
 * file (a cross-file edit — the editor host's round-trip verifies it).
 */
export async function applyConnectorProperties(
  sourceLocation: { filePath: string; line: number },
  props: ConnectorProperties,
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/part-connector-props', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        filePath: sourceLocation.filePath,
        sourceLine: sourceLocation.line,
        name: props.name,
        rotate: props.rotate,
        offset: props.offset,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/** Per-axis argument source text for one transform call (see applyInstancePose). */
export type InstanceAxisExprs = [string | null, string | null, string | null];

/**
 * Assembly-gizmo pose commit: rewrite the instance's `insert()` chain so its
 * `.translate()`/`.rotate()` calls reproduce the given final world pose.
 * `rotateXYZ` is ZYX Tait-Bryan degrees (chain order x→y→z); `null` commits
 * translation only, leaving existing `.rotate()` calls untouched.
 * `options.translateExprs`/`options.rotateExprs` carry per-axis source text
 * for the written `.translate()` args and `.rotate()` angles — a typed
 * expression on the edited axis, echoed existing text on untouched ones —
 * with `null` axes falling back to the numerics; `options.newVariables`
 * declares the variables an expression commit introduced (`myVar = 120`).
 * Failure bodies surface their reason (preflight refusal, stale line, ack
 * timeout).
 */
export async function applyInstancePose(
  sourceLocation: { filePath: string; line: number },
  position: [number, number, number],
  rotateXYZ: [number, number, number] | null,
  options?: {
    translateExprs?: InstanceAxisExprs;
    rotateExprs?: InstanceAxisExprs;
    newVariables?: NewVariable[];
    /** The instance's id — see {@link renameInstance}'s `row`. */
    row?: string;
  },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/instance-pose', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        filePath: sourceLocation.filePath,
        sourceLine: sourceLocation.line,
        position,
        rotateXYZ,
        translateExprs: options?.translateExprs ?? null,
        rotateExprs: options?.rotateExprs ?? null,
        newVariables: options?.newVariables ?? null,
        ...(options?.row ? { row: options.row } : {}),
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

export type InstancePoseExpressions = {
  /** `.translate(x, y, z)` arg texts; null unless exactly one translate-last. */
  translate: { x: string | null; y: string | null; z: string | null } | null;
  /** `.rotate()` angle texts per axis; null unless canonical x→y→z literal
   *  axes. A null axis has no call (identity) or unsafe text. */
  rotate: { x: string | null; y: string | null; z: string | null } | null;
};

/**
 * The exact source text of the instance's `.translate()` arguments and
 * `.rotate()` angles, for the gizmo's absolute-value inputs — each block
 * null when the chain shape doesn't equate its args with the world pose, or
 * entirely null when the insert() lives in another file.
 */
export async function getInstancePoseExpressions(
  sourceLocation: { filePath: string; line: number },
): Promise<InstancePoseExpressions | null> {
  const data = await postJson<{ expressions: InstancePoseExpressions | null }>(
    'api/instance-pose-expressions',
    { filePath: sourceLocation.filePath, sourceLine: sourceLocation.line },
  );
  return data?.expressions ?? null;
}
