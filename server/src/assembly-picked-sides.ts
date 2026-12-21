import { basename } from 'path';
import type { FluidCadServer } from './fluidcad-server/index.ts';
import type { FeatureEditDispatcher } from './edit-dispatch.ts';
import { validConnectorAnchor, type ApplyFeatureEditSpec } from './apply-feature-edit/index.ts';
import { isViaEntry, type MateConnectorSideBody, type MateViaEntryBody } from './assembly-side-refs.ts';
import { normalizePath } from './normalize-path.ts';
import { MATE_PICKS_NEED_NEWER_ENGINE } from './routes/apply-feature/endpoints/selection.ts';

/**
 * A mate side picked on the model where no connector stands: a face or an
 * edge of an inserted part, and the point of it the hover offered. Apply
 * finds the connector already standing there or makes one — nothing is
 * written while the dialog is open.
 */
export type MatePickedSideBody = {
  /** The row the side's statement anchors on, as a connector side names it. */
  instanceLine: number;
  replicaRow?: number;
  viaParts?: MateViaEntryBody[];
  pick: SidePick;
  anchor: PickedAnchor;
};

type SidePick = { shapeId: string; sub: { type: 'edge' | 'face'; index: number } };

/** The points a hover offers: a face's centre, an edge's centre or one of its ends. */
type PickedAnchor = { kind: 'center' | 'start' | 'end' };

/** The synthesis options a route builds over the file a statement lands in. */
type FileSynthesisOptions = (filePath: string | null | undefined) => Promise<Record<string, unknown> | undefined>;

function isSidePick(v: unknown): v is SidePick {
  const p = v as SidePick;
  return v !== null && typeof v === 'object'
    && typeof p.shapeId === 'string' && p.shapeId.length > 0
    && p.sub !== null && typeof p.sub === 'object'
    && (p.sub.type === 'face' || p.sub.type === 'edge')
    && Number.isInteger(p.sub.index) && p.sub.index >= 0;
}

export function isPickedSide(v: unknown): v is MatePickedSideBody {
  if (v === null || typeof v !== 'object') {
    return false;
  }
  const o = v as any;
  const anchor = o.anchor;
  return Number.isInteger(o.instanceLine) && o.instanceLine >= 1
    && o.connectorName === undefined && o.exposeName === undefined
    && isSidePick(o.pick)
    && anchor !== null && typeof anchor === 'object' && validConnectorAnchor(anchor)
    && (anchor.kind === 'center' || anchor.kind === 'start' || anchor.kind === 'end')
    && (o.replicaRow === undefined || (Number.isInteger(o.replicaRow) && o.replicaRow >= 0))
    && (o.viaParts === undefined || (Array.isArray(o.viaParts) && o.viaParts.every(isViaEntry)));
}

/** What picked sides resolve to: every side a connector side, and the statements that make the new connectors. */
export type PreparedPickedSides = {
  /** The sides as given, each picked one replaced by the connector side it became. */
  sides: (MateConnectorSideBody | undefined)[];
  /** Connectors to make in the assembly's own file — folded into the mate's transform. */
  connectorCreates: ApplyFeatureEditSpec[];
  /** Connectors to make in other files' parts — dispatched before the mate. */
  crossFileCreates: { spec: ApplyFeatureEditSpec; file: string; name: string }[];
};

type Refusal = { status: number; body: unknown };

const refuse = (status: number, reason: string, extra: Record<string, unknown> = {}): Refusal =>
  ({ status, body: { success: false, reason, ...extra } });

/** `c1`, `c2`, … — the first the part does not hold. */
function allocateConnectorName(taken: readonly string[]): string {
  for (let n = 1; ; n++) {
    const candidate = `c${n}`;
    if (!taken.includes(candidate)) {
      return candidate;
    }
  }
}

/**
 * Turn a mate's picked sides into connector sides (find-or-create):
 *
 * - **A connector already stands on the anchor** — the part's own, or one an
 *   earlier mate made: the side takes it, and nothing is written.
 * - **A part of the project**: a `connector('cN', …).implicit()` statement in
 *   the part's own body, with the selector the Connector tool would write —
 *   folded into the mate's transform when the part lives in the assembly's
 *   file, dispatched to the part's file first when it does not.
 * - **A part the project cannot edit** (an installed package's, a generated
 *   part): `connector(definition, 'cN', () => …).implicit()` in the assembly
 *   file, before the part's first insert — its selector written without any
 *   of the part's variables, which this file cannot name.
 *
 * Two sides picking one anchor of one part (two instances of a part, mated
 * face to face) share the connector made for it.
 */
export function makePickedSidePreparer(
  fluidCadServer: FluidCadServer,
  dispatcher: FeatureEditDispatcher,
  synthesisOptionsForFile: FileSynthesisOptions,
): (
  currentFile: string,
  sides: (MateConnectorSideBody | MatePickedSideBody | undefined)[],
) => Promise<PreparedPickedSides | Refusal> {
  return async (currentFile, sides) => {
    const out: (MateConnectorSideBody | undefined)[] = [];
    const connectorCreates: ApplyFeatureEditSpec[] = [];
    const crossFileCreates: PreparedPickedSides['crossFileCreates'] = [];
    /** Names given in this request, per part: two new connectors of one part must differ. */
    const allocated = new Map<string, string[]>();
    /** The connector made for an anchor in this request, for a second side picking it. */
    const made = new Map<string, string>();

    for (const side of sides) {
      if (!side || !isPickedSide(side)) {
        out.push(side as MateConnectorSideBody | undefined);
        continue;
      }
      const { pick, anchor } = side;
      const address = {
        instanceLine: side.instanceLine,
        ...(side.replicaRow !== undefined ? { replicaRow: side.replicaRow } : {}),
        ...(side.viaParts ? { viaParts: side.viaParts } : {}),
      };

      if (!fluidCadServer.hasMatePicks()) {
        return refuse(422, MATE_PICKS_NEED_NEWER_ENGINE);
      }
      const resolution = fluidCadServer.resolveMatePick(pick);
      if (!resolution) {
        return refuse(404, 'No rendered scene');
      }
      if (resolution.ok === false) {
        return refuse(422, resolution.reason);
      }
      const part = resolution.part as {
        partName: string; filePath: string; line: number; column: number;
        connectorNames: string[]; generated: boolean; foreignUnit: boolean;
      };

      const frames = fluidCadServer.suggestConnectorFrames(pick, 'connector');
      if (!frames) {
        return refuse(404, 'No rendered scene');
      }
      if (frames.ok === false) {
        return refuse(422, frames.reason);
      }
      const candidate = (frames.anchors as { anchor: { kind: string }; existing?: { name: string; slot?: number } }[])
        .find(a => a.anchor.kind === anchor.kind);
      if (!candidate) {
        return refuse(422, `that ${pick.sub.type} has no ${anchor.kind} to stand a connector on`);
      }
      if (candidate.existing) {
        out.push({
          ...address,
          connectorName: candidate.existing.name,
          ...(candidate.existing.slot !== undefined ? { slot: candidate.existing.slot } : {}),
        });
        continue;
      }

      const partKey = `${normalizePath(part.filePath)}:${part.line}:${part.column}`;
      const anchorKey = `${partKey}|${pick.shapeId}:${pick.sub.type}:${pick.sub.index}|${anchor.kind}`;
      const shared = made.get(anchorKey);
      if (shared) {
        out.push({ ...address, connectorName: shared });
        continue;
      }
      const name = allocateConnectorName([...part.connectorNames, ...(allocated.get(partKey) ?? [])]);

      const declared = part.generated || dispatcher.isReadOnly(part.filePath);
      if (declared) {
        // The assembly declares the connector on the definition: it has to
        // name the definition, which only the file that inserts it can.
        if (side.viaParts && side.viaParts.length > 0) {
          return refuse(422, `${part.partName} is inserted by a sub-assembly, and its file is not this project's to edit — a connector for it can't be added from here yet. Mate it to a connector it already has.`);
        }
        if (side.replicaRow !== undefined) {
          return refuse(422, `this copy of ${part.partName} was made by replicate() — pick the same face on the part it copies, and every copy takes the connector`);
        }
        if (part.foreignUnit) {
          return refuse(422, `${part.partName} is built in another unit than this assembly — a connector for it can't be added from here yet. Mate it to a connector it already has.`);
        }
        const synth = fluidCadServer.synthesizeApplyFeature([pick], 'connector', name, [], {
          bindable: () => false,
          connector: { anchor },
        });
        if (!synth) {
          return refuse(404, 'No rendered scene');
        }
        if (!synth.ok) {
          return refuse(422, synth.reason, synth.pick ? { pick: synth.pick } : {});
        }
        const source = typeof synth.args === 'string' ? synth.args : '';
        if (source.length === 0 || source.includes('{{')) {
          return refuse(422, `no selector names that ${pick.sub.type} of ${part.partName} without the part's own statements — mate it to a connector it already has`);
        }
        connectorCreates.push({
          feature: 'sketch',
          filePath: currentFile,
          producers: [],
          parts: [],
          imports: [],
          declaredConnector: { insertLine: side.instanceLine, name, source },
        });
      } else {
        // The part's own file takes the statement, so the selector may read
        // its statements — built over that file's names and parameters.
        const fileOptions = await synthesisOptionsForFile(part.filePath);
        const synth = fluidCadServer.synthesizeApplyFeature([pick], 'connector', name, [], {
          ...fileOptions,
          connector: { anchor },
        });
        if (!synth) {
          return refuse(404, 'No rendered scene');
        }
        if (!synth.ok) {
          return refuse(422, synth.reason, synth.pick ? { pick: synth.pick } : {});
        }
        const spec: ApplyFeatureEditSpec = {
          ...synth.spec,
          connector: { ...synth.spec.connector, name, implicit: true },
        };
        if (dispatcher.isReadOnly(spec.filePath)) {
          return refuse(422, `${basename(spec.filePath)} belongs to an installed package and is read-only`);
        }
        if (normalizePath(spec.filePath) === normalizePath(currentFile)) {
          connectorCreates.push(spec);
        } else {
          crossFileCreates.push({ spec, file: spec.filePath, name });
        }
      }
      allocated.set(partKey, [...(allocated.get(partKey) ?? []), name]);
      made.set(anchorKey, name);
      out.push({ ...address, connectorName: name });
    }

    // A part-file statement is addressed by many lines of the render, a
    // declaration by one: the part's go first, each carried across the ones
    // before it by the transform.
    connectorCreates.sort((a, b) => Number(a.declaredConnector !== undefined) - Number(b.declaredConnector !== undefined));
    return { sides: out, connectorCreates, crossFileCreates };
  };
}
