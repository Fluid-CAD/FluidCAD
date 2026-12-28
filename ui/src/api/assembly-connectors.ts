// Assembly connectors — `connector('name', [x, y, z])` at assembly level.

import { engineFetch } from '../engine-transport/engine-transport';
import type { NewVariable, ValueExpr } from './wire';
import { JSON_HEADERS, postJson } from './internal/http';
import type { ApplyFeatureResponse } from './apply-feature';
import type {
  AssemblyMateConnectorRef,
  AssemblyMateFrameRef,
  AssemblyMateGeometryRef,
  InstanceAxisExprs,
} from './assembly-previews';

/**
 * One `replicate()` target column or row cell: any mate side kind — a part
 * connector (optionally through `.parts` levels / on a replica), an
 * assembly connector, or an exposure addressed by name (no raw picks: the
 * replicate dialog's tangent columns take existing exposures only).
 */
export type AssemblyReplicateSideRef =
  | AssemblyMateConnectorRef
  | AssemblyMateFrameRef
  | (AssemblyMateGeometryRef & { exposeName: string });

/**
 * The replicate dialog's statement: the seed's anchor `insert()` line, the
 * outer mate sides that vary per replica (columns), and one row of
 * replacements per replica (same length as `targets`).
 */
export type AssemblyReplicatePayload = {
  seed: { instanceLine: number };
  targets: AssemblyReplicateSideRef[];
  rows: AssemblyReplicateSideRef[][];
};

/**
 * Replicate-dialog commit: write a fresh `replicate()` statement after the
 * seed's last mate (`create`), re-render one in place (`edit`, addressed by
 * its serialized sourceLocation line), or drop one replica (`removeRow`,
 * 0-based; the last row removes the statement). Failure bodies surface
 * their reason like the mate route.
 */
export async function applyAssemblyReplicate(
  filePath: string,
  spec:
    | { create: AssemblyReplicatePayload }
    | { edit: AssemblyReplicatePayload & { sourceLine: number } }
    | { removeRow: { sourceLine: number; row: number } },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/assembly-replicate', {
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

/**
 * The assembly-connector dialog's commit: `create` appends a bound
 * `const <name> = connector('<name>', [x, y, z])<rotates>;` statement,
 * `edit` rewrites the one at `sourceLine`. `rotateXYZ` is intrinsic XYZ
 * degrees (chain order x→y→z); `null` commits position only, leaving the
 * statement's rotate chain untouched. `positionExprs`/`rotateExprs` carry
 * per-axis source text (typed expressions, or echoed existing text), null
 * axes falling back to the numerics.
 */
export async function applyAssemblyConnector(
  filePath: string,
  spec: {
    create?: { name: string };
    edit?: { sourceLine: number; name: string };
    position: [number, number, number];
    rotateXYZ: [number, number, number] | null;
    positionExprs?: InstanceAxisExprs | null;
    rotateExprs?: InstanceAxisExprs | null;
    newVariables?: NewVariable[];
  },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/assembly-connector', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        filePath,
        create: spec.create,
        edit: spec.edit,
        position: spec.position,
        rotateXYZ: spec.rotateXYZ,
        positionExprs: spec.positionExprs ?? null,
        rotateExprs: spec.rotateExprs ?? null,
        newVariables: spec.newVariables ?? null,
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

/**
 * One axis of an assembly connector copy: a world axis, an assembly
 * connector's Z axis ({@link AssemblyMateFrameRef}, `slot` for one of its
 * copies), or — editing — the statement's own axis kept by position.
 */
export type AssemblyCopyAxisRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | ({ kind: 'connector' } & AssemblyMateFrameRef)
  | { kind: 'keep'; sourceIndex: number };

/**
 * One target of an assembly connector copy: an assembly connector by its
 * `connector()` statement, or — editing — a statement target kept verbatim.
 */
export type AssemblyCopyTargetRef =
  | { kind: 'connector'; connectorLine: number; connectorName: string }
  | { kind: 'verbatim'; sourceIndex: number };

/** The assembly Copy dialog's statement, in the part copy's option shapes. */
export type AssemblyConnectorCopyPayload = {
  kind: 'linear' | 'circular';
  targets: AssemblyCopyTargetRef[];
  directions?: { axis: AssemblyCopyAxisRef; count: ValueExpr; value: ValueExpr }[];
  spacingMode?: 'offset' | 'length';
  centered?: boolean;
  axis?: AssemblyCopyAxisRef;
  count?: ValueExpr;
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  skip?: number[][];
};

/**
 * The assembly Copy dialog's commit: `create` appends a `copy()` of the
 * assembly's own connectors, `edit` re-renders the one at `sourceLine`,
 * `remove` deletes it (and every mate or replicate cell on its copies).
 * With `preview`, the server answers the statement it would write without
 * touching the file — the dialog's preview row.
 */
export async function applyAssemblyConnectorCopy(
  filePath: string,
  spec:
    | { create: AssemblyConnectorCopyPayload }
    | { edit: AssemblyConnectorCopyPayload & { sourceLine: number } }
    | { remove: { sourceLine: number } },
  opts: { newVariables?: NewVariable[]; preview?: boolean; signal?: AbortSignal } = {},
): Promise<ApplyFeatureResponse> {
  try {
    const res = await engineFetch('api/assembly-connector-copy', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal: opts.signal,
      body: JSON.stringify({
        filePath,
        ...spec,
        newVariables: opts.newVariables ?? null,
        ...(opts.preview ? { preview: true } : {}),
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

export type AssemblyConnectorExpressions = {
  /** The point tuple's element texts; null unless a three-element array literal. */
  position: { x: string | null; y: string | null; z: string | null } | null;
  /** `.rotate()` angle texts per axis; null unless the chain is only
   *  literal-axis rotates in x→y→z order. A null axis has no call (identity). */
  rotate: { x: string | null; y: string | null; z: string | null } | null;
};

/** The exact source texts of an assembly connector's tuple and rotate angles, for the dialog's fields. */
export async function getAssemblyConnectorExpressions(
  sourceLocation: { filePath: string; line: number },
): Promise<AssemblyConnectorExpressions | null> {
  const data = await postJson<{ expressions: AssemblyConnectorExpressions | null }>(
    'api/assembly-connector-expressions',
    { filePath: sourceLocation.filePath, sourceLine: sourceLocation.line },
  );
  return data?.expressions ?? null;
}

/** Every connector name the open assembly file declares — for the dialog's default name. */
export async function listAssemblyConnectorNames(filePath: string): Promise<string[]> {
  const data = await postJson<{ names: string[] }>('api/assembly-connector-names', { filePath });
  return data?.names ?? [];
}
