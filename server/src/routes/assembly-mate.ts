import { Router } from '../http/router.ts';
import { basename } from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import type { FluidCadServer } from '../fluidcad-server/index.ts';
import type { FeatureEditDispatcher } from '../edit-dispatch.ts';
import {
  FeatureCallees,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type FeatureCalleeSource,
} from '../apply-feature-edit/index.ts';
import {
  ASSEMBLY_MATE_TYPES,
  type AssemblyMateOptions,
  type AssemblyMatePayload,
  type AssemblyMateType,
  type MateFrameRef,
} from '../assembly-mate-edit.ts';
import { ASSEMBLY_RELATION_TYPES, type AssemblyRelationPayload } from '../assembly-relation-edit.ts';
import {
  isConnectorRef,
  isFrameRef,
  isPair,
  isVec3,
  makeSidePreparer,
  type MateConnectorSideBody,
  type MateViaEntryBody,
} from '../assembly-side-refs.ts';
import { allocateExposeName, makeSynthesisOptionsForFile } from './apply-feature/index.ts';
import { isPickedSide, makePickedSidePreparer, type MatePickedSideBody } from '../assembly-picked-sides.ts';
import { normalizePath } from '../normalize-path.ts';
import { detectKind } from '../file-kind.ts';

export type { MateConnectorSideBody, MateViaEntryBody };

type Pick = { shapeId: string; sub: { type: 'edge' | 'face'; index: number } };

function isSidePick(v: unknown): v is Pick {
  const p = v as Pick;
  return v !== null && typeof v === 'object'
    && typeof p.shapeId === 'string' && p.shapeId.length > 0
    && p.sub !== null && typeof p.sub === 'object'
    && (p.sub.type === 'face' || p.sub.type === 'edge')
    && Number.isInteger(p.sub.index) && p.sub.index >= 0;
}

/**
 * One tangent side as the dialog stages it: the instance address plus
 * EITHER the matched exposure's name (no donor edit needed) or the raw
 * pick the route find-or-creates an exposure from at apply time.
 */
export type MateGeometrySideBody = {
  instanceLine: number;
  exposeName?: string;
  pick?: Pick;
};

function isGeometrySide(v: unknown): v is MateGeometrySideBody {
  if (v === null || typeof v !== 'object') {
    return false;
  }
  const o = v as any;
  if (!Number.isInteger(o.instanceLine) || o.instanceLine < 1) {
    return false;
  }
  const named = typeof o.exposeName === 'string' && o.exposeName.length > 0;
  const picked = isSidePick(o.pick);
  return (named || picked)
    && (o.exposeName === undefined || (typeof o.exposeName === 'string' && o.exposeName.length > 0))
    && (o.pick === undefined || picked);
}

function isMateOptions(v: unknown): v is AssemblyMateOptions {
  if (v === undefined) {
    return true;
  }
  if (v === null || typeof v !== 'object') {
    return false;
  }
  const o = v as any;
  return (o.flip === undefined || typeof o.flip === 'boolean')
    && (o.rotate === undefined || (typeof o.rotate === 'number' && Number.isFinite(o.rotate)))
    && (o.offset === undefined || o.offset === null || isVec3(o.offset))
    && (o.limits === undefined || o.limits === null || isPair(o.limits))
    && (o.propagate === undefined || typeof o.propagate === 'boolean');
}

/** The relation dialog's wire payload: two mate statement lines, the ratio, the sense. */
function isRelationPayload(v: unknown): v is AssemblyRelationPayload {
  if (v === null || typeof v !== 'object') {
    return false;
  }
  const o = v as any;
  const isMateRef = (side: unknown) => side !== null && typeof side === 'object'
    && Number.isInteger((side as any).mateLine) && (side as any).mateLine >= 1;
  return ASSEMBLY_RELATION_TYPES.includes(o.type)
    && isMateRef(o.mateA) && isMateRef(o.mateB)
    && typeof o.ratio === 'number' && Number.isFinite(o.ratio)
    && (o.reverse === undefined || typeof o.reverse === 'boolean');
}

/**
 * The wire payload: connector sides for the lower pairs (either side may
 * instead be an assembly-connector ref, never both), geometry sides for tangent.
 */
export type MatePayloadBody = {
  type: AssemblyMateType;
  /**
   * A connector side names a connector, or — picked on the model where none
   * stands — the face or edge and its anchor ({@link MatePickedSideBody}),
   * which the route turns into a connector before writing the mate.
   */
  connectorA?: MateConnectorSideBody | MatePickedSideBody;
  connectorB?: MateConnectorSideBody | MatePickedSideBody;
  geometryA?: MateGeometrySideBody;
  geometryB?: MateGeometrySideBody;
  frameA?: MateFrameRef;
  frameB?: MateFrameRef;
  options?: AssemblyMateOptions;
};

function isMatePayload(v: unknown): v is MatePayloadBody {
  if (v === null || typeof v !== 'object') {
    return false;
  }
  const o = v as any;
  if (!ASSEMBLY_MATE_TYPES.includes(o.type) || !isMateOptions(o.options)) {
    return false;
  }
  if (o.type === 'tangent') {
    return isGeometrySide(o.geometryA) && isGeometrySide(o.geometryB)
      && o.connectorA === undefined && o.connectorB === undefined
      && o.frameA === undefined && o.frameB === undefined;
  }
  // Each side is exactly one of connector-ref or frame-ref; at least one
  // side must be a connector (validateMatePayload words the refusal).
  const isConnectorSide = (conn: unknown) => isConnectorRef(conn) || isPickedSide(conn);
  const sideOk = (conn: unknown, frame: unknown) =>
    (isConnectorSide(conn) && frame === undefined)
    || (conn === undefined && isFrameRef(frame));
  return sideOk(o.connectorA, o.frameA) && sideOk(o.connectorB, o.frameB)
    && (isConnectorSide(o.connectorA) || isConnectorSide(o.connectorB))
    && o.geometryA === undefined && o.geometryB === undefined;
}

/** A refusal's body, naming the connectors a cross-file write already made before it. */
function withWritten(body: unknown, written: string[]): unknown {
  if (written.length === 0 || body === null || typeof body !== 'object' || typeof (body as any).reason !== 'string') {
    return body;
  }
  return {
    ...(body as object),
    reason: `${(body as any).reason} Already written: ${written.join(', ')} (a retry takes it; without one, delete it from the part).`,
  };
}

/**
 * The mate dialog's commit endpoint: write a fresh `mate()` statement (create)
 * or re-render an existing one in place (edit), through the shared edit
 * dispatcher — preflight refusals (unresolvable insert bindings, option/type
 * conflicts) answer 422 before the editor is touched; the host ack settles
 * the response.
 */
export function createAssemblyMateRouter(
  fluidCadServer: FluidCadServer,
  dispatcher: FeatureEditDispatcher,
  callees: FeatureCalleeSource = FeatureCallees.BUILT_IN_SOURCE,
): Router {
  const router = new Router();
  const synthesisOptionsForFile = makeSynthesisOptionsForFile(fluidCadServer, callees);

  /**
   * Tangent side resolution (17-mate-tangent §7.2): a side that matched an
   * existing exposure at pick time just references it; a side carrying a
   * raw pick find-or-creates one — donor edits in the CURRENT file fold
   * into the mate transform atomically (`exposeCreates`), donor edits in
   * other files are dispatched sequentially before the mate lands. A
   * mid-sequence failure leaves orphan expose() statements — benign
   * (find-or-create is idempotent; an unused exposure is inert), but the
   * error names what was and wasn't written.
   */
  const prepareTangentSides = async (
    currentFile: string,
    sides: [MateGeometrySideBody, MateGeometrySideBody],
  ): Promise<
    | { resolved: { instanceLine: number; exposeName: string }[]; exposeCreates: ApplyFeatureEditSpec[]; crossFileCreates: { spec: ApplyFeatureEditSpec; donorFile: string; name: string }[] }
    | { status: number; body: unknown }
  > => {
    const resolved: { instanceLine: number; exposeName: string }[] = [];
    const exposeCreates: ApplyFeatureEditSpec[] = [];
    const crossFileCreates: { spec: ApplyFeatureEditSpec; donorFile: string; name: string }[] = [];
    // Names allocated in this request, per donor part — two fresh picks on
    // one donor must not both claim `g1`.
    const allocated = new Map<string, string[]>();
    for (const side of sides) {
      if (side.exposeName) {
        resolved.push({ instanceLine: side.instanceLine, exposeName: side.exposeName });
        continue;
      }
      const pick = side.pick!;
      const resolution = fluidCadServer.resolveContactPick?.(pick);
      if (!resolution) {
        return { status: 404, body: { success: false, reason: 'No rendered scene' } };
      }
      if (resolution.ok === false) {
        return { status: 422, body: { success: false, reason: resolution.reason } };
      }
      if (!resolution.donor) {
        return {
          status: 422,
          body: { success: false, reason: 'the picked geometry lies outside any part() — tangent mates reference part-owned geometry' },
        };
      }
      if (resolution.seed === null) {
        return {
          status: 422,
          body: {
            success: false,
            reason: "tangent between these surface types isn't supported yet — supported: plane, cylinder, sphere, cone faces; line/circle edges",
          },
        };
      }
      const donor = resolution.donor;
      let name: string | null = donor.matched;
      if (!name) {
        const donorKey = `${normalizePath(donor.filePath)}:${donor.line}`;
        const taken = [...(donor.existingNames ?? []), ...(allocated.get(donorKey) ?? [])];
        name = allocateExposeName(taken);
        allocated.set(donorKey, [...(allocated.get(donorKey) ?? []), name]);

        // Two-pass expose synthesis, exactly like the foreign-sketch rail.
        const probe = fluidCadServer.synthesizeApplyFeature([pick], 'expose', name, []);
        if (!probe) {
          return { status: 404, body: { success: false, reason: 'No rendered scene' } };
        }
        if (!probe.ok) {
          return { status: 422, body: { success: false, reason: probe.reason, pick: probe.pick } };
        }
        const fileOptions = await synthesisOptionsForFile(probe.spec.filePath);
        const synth = fileOptions
          ? fluidCadServer.synthesizeApplyFeature([pick], 'expose', name, [], fileOptions)
          : probe;
        if (!synth || !synth.ok) {
          return {
            status: 422,
            body: { success: false, reason: synth && !synth.ok ? synth.reason : 'No rendered scene' },
          };
        }
        if (normalizePath(donor.filePath) === normalizePath(currentFile)) {
          exposeCreates.push(synth.spec);
        } else {
          crossFileCreates.push({ spec: synth.spec, donorFile: donor.filePath, name });
        }
      }
      resolved.push({ instanceLine: side.instanceLine, exposeName: name });
    }
    return { resolved, exposeCreates, crossFileCreates };
  };

  const prepareConnectorSides = makeSidePreparer(fluidCadServer, dispatcher);
  const preparePickedSides = makePickedSidePreparer(fluidCadServer, dispatcher, synthesisOptionsForFile);

  router.post('/assembly-mate', async (req, res) => {
    const { filePath, create, edit } = req.body ?? {};
    const editValid = edit === undefined
      || (isMatePayload(edit) && Number.isInteger((edit as any).sourceLine) && (edit as any).sourceLine >= 1);
    if (
      typeof filePath !== 'string' || filePath.length === 0
      || (create === undefined) === (edit === undefined)
      || (create !== undefined && !isMatePayload(create))
      || !editValid
    ) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }
    const currentFile = fluidCadServer.getCurrentFileName();
    if (!currentFile) {
      res.status(404).json({ error: 'No active scene' });
      return;
    }
    if (detectKind(currentFile) !== 'assembly') {
      res.status(422).json({ success: false, reason: 'Mates target an assembly — open a *.assembly.js file first.' });
      return;
    }
    if (normalizePath(filePath) !== normalizePath(currentFile)) {
      // Sub-assembly mates live in the factory's file, and the editor host
      // applies edits against the current buffer only.
      res.status(422).json({
        success: false,
        reason: `this mate belongs to ${basename(filePath)} — open that file to edit it there.`,
      });
      return;
    }

    const payload = (create ?? edit) as MatePayloadBody;
    let assemblyMate: NonNullable<ApplyFeatureEditSpec['assemblyMate']>;
    if (payload.type === 'tangent') {
      const prepared = await prepareTangentSides(
        currentFile, [payload.geometryA!, payload.geometryB!],
      );
      if ('status' in prepared) {
        res.status(prepared.status).json(prepared.body);
        return;
      }
      // Cross-file exposures can't ride the mate transform — create each in
      // its donor file first (§7.2 sequencing). A failure part-way names the
      // exposures already written; they are inert and idempotent.
      const written: string[] = [];
      for (const create1 of prepared.crossFileCreates) {
        const sent = await dispatcher.send(create1.spec);
        if (sent.error) {
          const partial = written.length > 0
            ? ` Already written: ${written.join(', ')} (harmless — an unused expose() is inert and will be reused on retry).`
            : '';
          res.status(422).json({
            success: false,
            reason: `could not create expose('${create1.name}') in ${basename(create1.donorFile)}: ${sent.error}.${partial}`,
          });
          return;
        }
        written.push(`expose('${create1.name}') in ${basename(create1.donorFile)}`);
      }
      const resolvedPayload: AssemblyMatePayload = {
        type: 'tangent',
        geometryA: prepared.resolved[0],
        geometryB: prepared.resolved[1],
        options: payload.options,
      };
      const exposeCreates = prepared.exposeCreates.length > 0
        ? { exposeCreates: prepared.exposeCreates }
        : {};
      assemblyMate = create !== undefined
        ? { create: resolvedPayload, ...exposeCreates }
        : { edit: { ...resolvedPayload, sourceLine: (edit as any).sourceLine }, ...exposeCreates };
    } else {
      // A side picked on the model becomes a connector side first: the
      // connector standing on the pick, or one made for it. Every refusal
      // of either side answers before anything is written.
      const picked = await preparePickedSides(currentFile, [payload.connectorA, payload.connectorB]);
      if ('status' in picked) {
        res.status(picked.status).json(picked.body);
        return;
      }
      // A connector in another file's part can't ride the mate's transform:
      // each is written to its own file first, like a tangent side's
      // exposure. A failure part-way names the connectors already written;
      // a retry finds them standing on the pick and takes them.
      const written: string[] = [];
      for (const cross of picked.crossFileCreates) {
        const sent = await dispatcher.send(cross.spec);
        if (sent.error) {
          const partial = written.length > 0
            ? ` Already written: ${written.join(', ')} (a retry takes it; without one, delete it from the part).`
            : '';
          res.status(422).json({
            success: false,
            reason: `could not add connector '${cross.name}' to ${basename(cross.file)}: ${sent.error}.${partial}`,
          });
          return;
        }
        written.push(`connector('${cross.name}') in ${basename(cross.file)}`);
      }
      const prepared = await prepareConnectorSides(picked.sides);
      if ('status' in prepared) {
        res.status(prepared.status).json(withWritten(prepared.body, written));
        return;
      }
      const resolvedPayload = {
        ...payload,
        ...(prepared.resolved[0] !== undefined ? { connectorA: prepared.resolved[0] } : {}),
        ...(prepared.resolved[1] !== undefined ? { connectorB: prepared.resolved[1] } : {}),
      } as AssemblyMatePayload;
      const connectorCreates = picked.connectorCreates.length > 0
        ? { connectorCreates: picked.connectorCreates }
        : {};
      assemblyMate = create !== undefined
        ? { create: resolvedPayload, ...connectorCreates }
        : { edit: { ...resolvedPayload, sourceLine: (edit as any).sourceLine }, ...connectorCreates };
    }

    const spec: ApplyFeatureEditSpec = {
      // Placeholder feature, exactly as insertPart rides the round trip: the
      // assemblyMate side-channel supersedes every other field.
      feature: 'sketch',
      filePath: currentFile,
      producers: [],
      parts: [],
      imports: [],
      assemblyMate,
    };
    await dispatcher.dispatch(res, spec, { success: true });
  });

  // The relation dialog's commit endpoint: write a fresh `relation()`
  // statement (create) or re-render one in place (edit), through the same
  // dispatcher — preflight refusals (a side that is not a mate(), a mate
  // type with nothing to couple, a non-positive ratio) answer 422 before
  // the editor is touched.
  router.post('/assembly-relation', async (req, res) => {
    const { filePath, create, edit } = req.body ?? {};
    const editValid = edit === undefined
      || (isRelationPayload(edit) && Number.isInteger((edit as any).sourceLine) && (edit as any).sourceLine >= 1);
    if (
      typeof filePath !== 'string' || filePath.length === 0
      || (create === undefined) === (edit === undefined)
      || (create !== undefined && !isRelationPayload(create))
      || !editValid
    ) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }
    const currentFile = fluidCadServer.getCurrentFileName();
    if (!currentFile) {
      res.status(404).json({ error: 'No active scene' });
      return;
    }
    if (detectKind(currentFile) !== 'assembly') {
      res.status(422).json({ success: false, reason: 'Relations target an assembly — open a *.assembly.js file first.' });
      return;
    }
    if (normalizePath(filePath) !== normalizePath(currentFile)) {
      res.status(422).json({
        success: false,
        reason: `this relation belongs to ${basename(filePath)} — open that file to edit it there.`,
      });
      return;
    }
    const payload = (create ?? edit) as AssemblyRelationPayload;
    const relationPayload: AssemblyRelationPayload = {
      type: payload.type,
      mateA: { mateLine: payload.mateA.mateLine },
      mateB: { mateLine: payload.mateB.mateLine },
      ratio: payload.ratio,
      ...(payload.reverse ? { reverse: true } : {}),
    };
    const spec: ApplyFeatureEditSpec = {
      feature: 'sketch',
      filePath: currentFile,
      producers: [],
      parts: [],
      imports: [],
      assemblyRelation: create !== undefined
        ? { create: relationPayload }
        : { edit: { ...relationPayload, sourceLine: (edit as any).sourceLine } },
    };
    await dispatcher.dispatch(res, spec, { success: true });
  });

  // The tangent dialog's per-pick resolver (17-mate-tangent §7.3): pick in →
  // attribution over the assembly's part templates → find-or-create exposure
  // data + the canonical contact classification (seed + G1 chain + bounds)
  // the provisional solve and the in-panel pair validation consume before
  // any expose() exists.
  router.post('/classify-contact', (req, res) => {
    const pick = req.body?.pick;
    if (!isSidePick(pick)) {
      res.status(400).json({ error: 'pick must be {shapeId, sub:{type, index}}' });
      return;
    }
    try {
      const resolution = fluidCadServer.resolveContactPick?.(pick);
      if (!resolution) {
        res.status(404).json({ error: 'No rendered scene' });
        return;
      }
      if (resolution.ok === false) {
        res.status(422).json({ success: false, reason: resolution.reason });
        return;
      }
      res.json({
        success: true,
        donor: resolution.donor,
        seed: resolution.seed,
        chain: resolution.chain,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  // The mate dialog's pen button: read the connector statement's dialog-
  // editable properties from its part file. The current buffer serves the
  // open file; other files read from disk (an unsaved part buffer can be
  // stale here — the write path's editor round-trip is what verifies).
  router.post('/part-connector-properties', async (req, res) => {
    const { filePath, sourceLine } = req.body ?? {};
    if (
      typeof filePath !== 'string' || filePath.length === 0
      || !Number.isInteger(sourceLine) || sourceLine < 1
    ) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }
    let code: string | null = null;
    if (normalizePath(filePath) === normalizePath(fluidCadServer.getCurrentFileName() ?? '')) {
      code = fluidCadServer.getCurrentCode();
    }
    if (code === null) {
      try {
        code = await platform.files.readTextLater(filePath);
      } catch {
        res.status(404).json({ error: `could not read ${basename(filePath)}` });
        return;
      }
    }
    const result = await parseFeatureStatement(code, sourceLine);
    if (result.ok !== true) {
      res.status(422).json({ error: result.reason });
      return;
    }
    if (result.parsed.feature !== 'connector') {
      res.status(422).json({ error: `the statement on line ${sourceLine} is not a connector()` });
      return;
    }
    const { name, rotate, offset } = result.parsed;
    res.json({ name, rotate, offset });
  });

  // The pen button's apply: rewrite the connector statement in its part
  // file through the shared dispatcher. The spec's filePath is the part
  // file, so the dispatcher's current-file preflight self-skips and the
  // editor host's round-trip applies and verifies the transform.
  router.post('/part-connector-props', async (req, res) => {
    const { filePath, sourceLine, name, rotate, offset } = req.body ?? {};
    const rotateValid = rotate === null
      || (rotate !== undefined && typeof rotate === 'object' && rotate !== null
        && ['x', 'y', 'z'].includes((rotate as any).axis)
        && typeof (rotate as any).angle === 'number' && Number.isFinite((rotate as any).angle));
    if (
      typeof filePath !== 'string' || filePath.length === 0
      || !Number.isInteger(sourceLine) || sourceLine < 1
      || typeof name !== 'string' || name.length === 0
      || !rotateValid
      || (offset !== null && !isVec3(offset))
    ) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }
    if (!fluidCadServer.getCurrentFileName()) {
      res.status(404).json({ error: 'No active scene' });
      return;
    }
    const spec: ApplyFeatureEditSpec = {
      feature: 'sketch',
      filePath,
      producers: [],
      parts: [],
      imports: [],
      connectorProps: { sourceLine, name, rotate, offset },
    };
    await dispatcher.dispatch(res, spec, { success: true });
  });

  return router;
}
