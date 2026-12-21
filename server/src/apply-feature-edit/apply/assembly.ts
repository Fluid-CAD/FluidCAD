// Assembly edits that ride the feature-edit transform: instance poses, connectors, insert params and mates with nested exposures.

import { diffArrays } from 'diff';
import { getJavaScriptParser, isExpressionText, walkTree } from '../../code-editor/index.ts';
import { applyInstancePoseEdit } from '../../insert-chain-edit.ts';
import { applyAssemblyConnectorEdit } from '../../assembly-connector-edit.ts';
import { AssemblyConnectorCopyEdit } from '../../assembly-connector-copy-edit.ts';
import { applyInsertParamsEdit } from '../../insert-params-edit.ts';
import { applyAssemblyMateEdit, type AssemblyMateEditSpec } from '../../assembly-mate-edit.ts';
import { landNewVariableDecls } from './create.ts';
import type { ApplyFeatureEditResult, ApplyFeatureEditSpec, FeatureEditApply } from '../spec.ts';

/**
 * The `instancePose` side-channel plus its expression extras: validate the
 * per-axis translate texts as safe single-argument expressions, apply the
 * chain rewrite, then land any declarations the gizmo's absolute-value input
 * committed — plain `const`s directly before the insert statement at its
 * indent, `param()` declarations in the enclosing part body or after the
 * imports (import ensured) — mirroring the dialog expression fields.
 * Declarations splice after the pose edit so the spec's source line stays
 * valid throughout.
 */
export async function applyInstancePoseWithDecls(
  code: string,
  spec: ApplyFeatureEditSpec,
): Promise<ApplyFeatureEditResult> {
  const pose = spec.instancePose!;
  for (const expr of [...(pose.translateExprs ?? []), ...(pose.rotateExprs ?? [])]) {
    if (expr !== null && !isExpressionText(expr)) {
      return { newCode: code, error: 'malformed pose expression' };
    }
  }
  const result = await applyInstancePoseEdit(code, pose);
  if (result.error !== undefined) {
    return result;
  }
  return landNewVariableDecls(code, result.newCode, pose.sourceLine, spec.newVariables);
}

/**
 * The `assemblyConnector` side-channel plus its expression extras, exactly
 * like the pose gizmo's: validate the per-axis texts, apply the statement
 * write, then land any declarations before the written statement.
 */
export async function applyAssemblyConnectorWithDecls(
  code: string,
  spec: ApplyFeatureEditSpec,
): Promise<ApplyFeatureEditResult> {
  const connector = spec.assemblyConnector!;
  for (const expr of [...(connector.positionExprs ?? []), ...(connector.rotateExprs ?? [])]) {
    if (expr !== null && !isExpressionText(expr)) {
      return { newCode: code, error: 'malformed connector expression' };
    }
  }
  const result = await applyAssemblyConnectorEdit(code, connector);
  if (result.error !== undefined) {
    return { newCode: code, error: result.error };
  }
  return landNewVariableDecls(code, result.newCode, result.statementLine!, spec.newVariables);
}

/**
 * The `assemblyConnectorCopy` side-channel plus its expression extras, like
 * the connector dialog's: apply the statement write, then land any
 * declarations the dialog's count and spacing fields committed before the
 * written statement. A removal lands none.
 */
export async function applyAssemblyConnectorCopyWithDecls(
  code: string,
  spec: ApplyFeatureEditSpec,
): Promise<ApplyFeatureEditResult> {
  const result = await AssemblyConnectorCopyEdit.apply(code, spec.assemblyConnectorCopy!);
  if (result.error !== undefined) {
    return { newCode: code, error: result.error };
  }
  if (result.statementLine === undefined) {
    return { newCode: result.newCode };
  }
  return landNewVariableDecls(code, result.newCode, result.statementLine, spec.newVariables);
}

/**
 * The Edit-parameters dialog's `insertParams` side-channel plus its
 * expression extras: merge the changed values (verbatim `{ expr }` texts
 * included — `applyInsertParamsEdit` validates them), then land any
 * declarations the dialog's expression fields committed, exactly like the
 * pose gizmo's.
 */
export async function applyInsertParamsWithDecls(
  code: string,
  spec: ApplyFeatureEditSpec,
): Promise<ApplyFeatureEditResult> {
  const result = await applyInsertParamsEdit(code, spec.insertParams!);
  if (result.error !== undefined) {
    return result;
  }
  return landNewVariableDecls(code, result.newCode, spec.insertParams!.line, spec.newVariables);
}

/**
 * A mate's same-file find-or-create fold: apply every embedded create-spec
 * first — a tangent side's `'expose'`, a picked connector side's
 * `'connector'` or `declaredConnector` — relocating the mate payload's line
 * anchors across each intermediate edit by call ORDINALS, then run the
 * ordinary mate transform: one document replacement, atomic. None of those
 * edits adds or removes an insert() or mate() call, or an assembly
 * connector's statement, so the k-th before is the k-th after. Cross-file
 * creations ride their own dispatches to the donor files instead (the route
 * sequences them).
 */
export async function applyAssemblyMateWithCreates(
  code: string,
  mateSpec: AssemblyMateEditSpec,
  apply: FeatureEditApply,
): Promise<ApplyFeatureEditResult> {
  const exposes = (mateSpec.exposeCreates ?? []) as ApplyFeatureEditSpec[];
  const connectors = (mateSpec.connectorCreates ?? []) as ApplyFeatureEditSpec[];
  const creates = [...exposes, ...connectors];
  if (creates.length === 0) {
    return applyAssemblyMateEdit(code, mateSpec);
  }
  if (exposes.some(c => c.feature !== 'expose' || c.assemblyMate !== undefined)) {
    return { newCode: code, error: 'malformed tangent mate spec: exposeCreates must be expose specs' };
  }
  if (connectors.some(c => c.assemblyMate !== undefined || (c.declaredConnector === undefined && c.feature !== 'connector'))) {
    return { newCode: code, error: 'malformed mate spec: connectorCreates must be connector specs' };
  }
  const payload = mateSpec.create ?? mateSpec.edit;
  if (!payload) {
    return { newCode: code, error: 'malformed mate spec: missing sides' };
  }

  // Every line the payload anchors on, with the calls it is counted among.
  type Anchor = { line: number; calls: (code: string) => Promise<number[]> };
  const insertLines = (text: string) => callLines(text, 'insert');
  const replicateLines = (text: string) => callLines(text, 'replicate');
  const instanceAnchor = (side: { instanceLine: number; replicaRow?: number }): Anchor => ({
    line: side.instanceLine,
    // A replica's side names its `replicate()` statement, not an insert().
    calls: side.replicaRow === undefined ? insertLines : replicateLines,
  });
  const anchors: Partial<Record<'connectorA' | 'connectorB' | 'geometryA' | 'geometryB' | 'frameA' | 'frameB' | 'mate', Anchor>> = {};
  for (const key of ['connectorA', 'connectorB', 'geometryA', 'geometryB'] as const) {
    const side = payload[key];
    if (side) {
      anchors[key] = instanceAnchor(side);
    }
  }
  for (const key of ['frameA', 'frameB'] as const) {
    const side = payload[key];
    if (side) {
      anchors[key] = { line: side.connectorLine, calls: assemblyConnectorLines };
    }
  }
  if (mateSpec.edit) {
    anchors.mate = { line: mateSpec.edit.sourceLine, calls: text => callLines(text, 'mate') };
  }

  let working = code;
  const pending = [...creates];
  while (pending.length > 0) {
    const create = pending.shift()!;
    const applied = await apply(working, create);
    if (applied.error) {
      return { newCode: code, error: applied.error };
    }
    // The creates still to come address this file by line too, as the
    // render saw it: carry each of their lines across the edit just made.
    const moved = lineMover(working, applied.newCode);
    for (let i = 0; i < pending.length; i++) {
      pending[i] = relocatedCreate(pending[i], moved);
    }
    for (const anchor of Object.values(anchors)) {
      const before = await anchor.calls(working);
      const after = await anchor.calls(applied.newCode);
      const k = before.indexOf(anchor.line);
      if (k < 0 || before.length !== after.length) {
        return {
          newCode: code,
          error: 'could not relocate the mate\'s statements after the edit that precedes it — is the file in sync with the last render?',
        };
      }
      anchor.line = after[k];
    }
    working = applied.newCode;
  }

  const patchSides = <P extends NonNullable<AssemblyMateEditSpec['create']>>(p: P): P => ({
    ...p,
    ...(p.connectorA ? { connectorA: { ...p.connectorA, instanceLine: anchors.connectorA!.line } } : {}),
    ...(p.connectorB ? { connectorB: { ...p.connectorB, instanceLine: anchors.connectorB!.line } } : {}),
    ...(p.geometryA ? { geometryA: { ...p.geometryA, instanceLine: anchors.geometryA!.line } } : {}),
    ...(p.geometryB ? { geometryB: { ...p.geometryB, instanceLine: anchors.geometryB!.line } } : {}),
    ...(p.frameA ? { frameA: { ...p.frameA, connectorLine: anchors.frameA!.line } } : {}),
    ...(p.frameB ? { frameB: { ...p.frameB, connectorLine: anchors.frameB!.line } } : {}),
  });
  const patched: AssemblyMateEditSpec = mateSpec.create
    ? { create: patchSides(mateSpec.create) }
    : { edit: { ...patchSides(mateSpec.edit!), sourceLine: anchors.mate!.line } };
  return applyAssemblyMateEdit(working, patched);
}

/**
 * Where each line of `before` stands in `after`, for an edit that only adds
 * lines or rewrites lines in place (what a create does: a statement, an
 * import, a `const` put before a call). A line the edit rewrote maps to the
 * row its rewrite begins on; a line it left alone moves down by the lines
 * added above it.
 */
function lineMover(before: string, after: string): (line: number) => number {
  const map: number[] = [];
  let oldLine = 1;
  let newLine = 1;
  const changes = diffArrays(before.split('\n'), after.split('\n'));
  for (let i = 0; i < changes.length; i++) {
    const change = changes[i];
    const count = change.value.length;
    if (change.added) {
      newLine += count;
    } else if (change.removed) {
      // Rewritten lines: paired with the added run that replaces them.
      const next = changes[i + 1];
      const span = next?.added ? next.value.length : 0;
      for (let k = 0; k < count; k++) {
        map[oldLine + k] = newLine + Math.min(k, Math.max(span - 1, 0));
      }
      oldLine += count;
    } else {
      for (let k = 0; k < count; k++) {
        map[oldLine + k] = newLine + k;
      }
      oldLine += count;
      newLine += count;
    }
  }
  return line => map[line] ?? line;
}

/** A create-spec with every line it addresses its file by carried through `moved`. */
function relocatedCreate(spec: ApplyFeatureEditSpec, moved: (line: number) => number): ApplyFeatureEditSpec {
  const site = <T extends { part?: { line: number; column: number } }>(payload: T | undefined): T | undefined =>
    payload?.part ? { ...payload, part: { ...payload.part, line: moved(payload.part.line) } } : payload;
  return {
    ...spec,
    producers: spec.producers.map(producer => ({ ...producer, line: moved(producer.line) })),
    ...(spec.connector ? { connector: site(spec.connector)! } : {}),
    ...(spec.expose ? { expose: site(spec.expose)! } : {}),
    ...(spec.declaredConnector
      ? { declaredConnector: { ...spec.declaredConnector, insertLine: moved(spec.declaredConnector.insertLine) } }
      : {}),
  };
}

/**
 * Start lines of every assembly connector's statement — `connector('name',
 * [x, y, z])`, a name and a point — in document order. A part's own
 * (`connector('name', <selection>)`) and one declared on a definition
 * (`connector(def, 'name', () => …)`) are other statements.
 */
async function assemblyConnectorLines(code: string): Promise<number[]> {
  const parser = await getJavaScriptParser();
  const tree = parser.parse(code);
  const out: number[] = [];
  for (const node of walkTree(tree.rootNode)) {
    if (node.type !== 'call_expression') {
      continue;
    }
    const fn = node.childForFieldName('function');
    const args = node.childForFieldName('arguments')?.namedChildren ?? [];
    if (fn?.type === 'identifier' && fn.text === 'connector'
      && args.length === 2 && args[0].type === 'string' && args[1].type === 'array') {
      out.push(node.startPosition.row + 1);
    }
  }
  return out;
}

/** Start lines (1-based) of every `<callee>(...)` call, in document order. */
async function callLines(code: string, callee: string): Promise<number[]> {
  const parser = await getJavaScriptParser();
  const tree = parser.parse(code);
  const out: number[] = [];
  for (const node of walkTree(tree.rootNode)) {
    if (node.type !== 'call_expression') {
      continue;
    }
    const fn = node.childForFieldName('function');
    if (fn?.type === 'identifier' && fn.text === callee) {
      out.push(node.startPosition.row + 1);
    }
  }
  return out;
}
