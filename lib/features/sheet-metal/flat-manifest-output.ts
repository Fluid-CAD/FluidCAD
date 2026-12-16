import type { DrawingFormat } from "../../io/drawing/index.js";
import { FileExport } from "../../io/file-export.js";
import type { ParamVal } from "../../param-registry.js";
import { defineOutput, OutputRefusal, type OutputContext, type OutputWritten } from "../../sdk/output.js";
import { Outputs } from "../../sdk/output-registry.js";
import type { LengthUnit } from "../../units/units.js";
import { FlatFaceRequests, type FlatFaceRequest } from "./flat-face-request.js";
import { FlatPatterns } from "./flat-pattern-service.js";
import { FlatPatternOutput } from "./flat-pattern-output.js";
import { FlatPatternViews, type FlatInstanceView, type FlatPatternView, type FlatPoint } from "./flat-pattern-view.js";
import { flatPatternsProvider, type FlatPatternsArgs } from "./flat-patterns-provider.js";

/**
 * What a `flat-manifest` run lists the parts unfolded about: the faces on
 * the bench, as the `flat-patterns` provider takes them (`fixed`, at most
 * one a part). Left out, each part's first wall: what the flat pattern
 * files are drawn about when they name no face. `slabs: true` lists the
 * plain slabs too: flat plates of one thickness that no sheet metal tool
 * built.
 */
export type FlatManifestArgs = { fixed?: FlatFaceRequest[]; slabs?: true };

/** The options of a `flat-manifest` run: the format of the flat pattern files it names (`files`). */
export type FlatManifestOptions = { files?: DrawingFormat };

/** One sheet metal part in a manifest. */
export type FlatManifestPart = {
  /** Its label, as the flat pattern files and the flat pane name it. */
  part: string;
  /** The flat pattern file the `flat-pattern` output writes for it, in the format `files` names. */
  file: string;
  /** How many to cut: on an assembly its instances, nested assemblies and replicas counted; 1 on a part. */
  quantity: number;
  /** On an assembly: the configuration it was inserted with, when it was. */
  configuration?: string;
  /** On an assembly: its instances, by id and name. */
  instances?: FlatInstanceView[];
  /** The material id its part's `.material()` set; null for none. */
  material: string | null;
  /** The values its part published with `property()`, by name; empty for none. */
  properties: Record<string, ParamVal>;
  thickness: number;
  /** The flat's width and height. */
  size: { width: number; height: number };
  /**
   * The flat's lower-left corner — the origin of its file — measured from
   * the part's own origin along the flat's x and y: add it to a point of
   * the file to measure that point from the part's origin.
   */
  origin: FlatPoint;
};

/** What a `flat-manifest` run writes: the unit every length is in, and every sheet metal part. */
export type FlatManifest = { unit: LengthUnit; parts: FlatManifestPart[] };

/** Reading a `flat-manifest` run, and writing its file. */
export class FlatManifestOutput {

  /** The arguments it takes, as the messages name them. */
  private static readonly ARGS = ['fixed', 'slabs'];

  /**
   * The arguments a run sent (parsed JSON), read: `{ fixed, slabs }`, both
   * optional: the list `GET /api/flat-pattern` takes, and whether the
   * plain slabs are listed too (kept only when true). Anything else is an
   * {@link OutputRefusal}.
   */
  static readArgs(raw: unknown): FlatManifestArgs {
    if (raw === undefined || raw === null) {
      return {};
    }
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw new OutputRefusal('flat-manifest takes { fixed, slabs }: fixed the faces to lay on the bench, at most one a part; slabs: true lists plain flat plates too.');
    }
    const extra = Object.keys(raw).filter(key => !FlatManifestOutput.ARGS.includes(key));
    if (extra.length > 0) {
      throw new OutputRefusal(`${extra.join(', ')} ${extra.length === 1 ? 'is not an argument' : 'are not arguments'} of flat-manifest: it takes fixed, the faces to lay on the bench, and slabs, true to list plain flat plates too.`);
    }
    const { fixed, slabs } = raw as { fixed?: unknown; slabs?: unknown };
    if (slabs !== undefined && typeof slabs !== 'boolean') {
      throw new OutputRefusal(FlatPatternOutput.SLABS_ERROR);
    }
    const asked = slabs === true ? { slabs: true as const } : {};
    if (fixed === undefined) {
      return asked;
    }
    const problem = FlatFaceRequests.check(fixed);
    if (problem) {
      throw new OutputRefusal(`fixed: ${problem}`);
    }
    return { fixed: [...fixed as FlatFaceRequest[]], ...asked };
  }

  /** What the `flat-patterns` provider is asked for a run. */
  static queryOf(args: FlatManifestArgs): FlatPatternsArgs {
    return { fixed: args.fixed ?? [], ...(args.slabs === true ? { slabs: true as const } : {}) };
  }

  /**
   * The manifest of every sheet metal part as JSON: what to cut, how many,
   * of what, and where each flat sits from its part's origin. `views` is
   * the provider's answer, so the parts, their labels, sizes and refusals
   * are the flat pane's; `file` is the name the `flat-pattern` output gives
   * the part's file for the same model. The origin is measured on the
   * engine's own unfold of the part (`FlatPatterns.of`, cached per solid
   * and face). A scene with no sheet metal part, and one with a part that
   * cannot be unfolded, writes no manifest: a list that leaves a part out
   * would cut too few. Named `<baseName>-flat-manifest.json`.
   *
   * With slabs asked for, a body that is no slab — a bolt, a bent bracket
   * beside the panels — is no part to cut: it is left out of the list, as
   * the flat pattern files leave it out, and a warning names it with why,
   * so a panel that was meant to be flat is not missed in silence.
   */
  static write(views: readonly FlatPatternView[], options: FlatManifestOptions, context: OutputContext<FlatManifestArgs>): OutputWritten {
    if (views.length === 0) {
      throw new OutputRefusal(FlatPatternOutput.nothingToUnfold(context.args.slabs === true));
    }
    const listed = FlatPatternOutput.partsOf(views);
    const leftOut = views.filter(view => !listed.includes(view));
    if (listed.length === 0) {
      throw new OutputRefusal(FlatPatternOutput.noSlabAmong(views), 422);
    }
    const labels = listed.map(view => view.label);
    const refused = listed.find(view => view.error !== null);
    if (refused) {
      throw new OutputRefusal(`${refused.label} cannot be unfolded: ${refused.error!.message}`, 422, { parts: labels });
    }
    const query = FlatManifestOutput.queryOf(context.args);
    const flats = FlatPatterns.of(context.scene, query.fixed, { slabs: query.slabs === true });
    const files = options.files ?? 'dxf';
    const parts = listed.map((view): FlatManifestPart => {
      const flat = flats.find(candidate => candidate.solid.id === view.shapeId);
      if (!flat?.pattern) {
        throw new OutputRefusal(`${view.label} cannot be unfolded: ${flat?.error?.message ?? 'the engine found no flat pattern for it.'}`, 422, { parts: labels });
      }
      const part = flat.inserted?.part ?? FlatPatterns.enclosingPart(flat.holder);
      return {
        part: view.label,
        file: FileExport.flatFileName(context.baseName, listed.length > 1 ? view.label : null, files),
        quantity: view.quantity ?? 1,
        ...(view.configuration !== undefined ? { configuration: view.configuration } : {}),
        ...(view.instances !== undefined ? { instances: view.instances } : {}),
        material: part?.getMaterial() ?? null,
        properties: part?.getPropertyValues() ?? {},
        thickness: view.thickness,
        size: view.size!,
        origin: FlatPatternViews.cornerFromOrigin(flat.pattern, context.unit),
      };
    });
    const manifest: FlatManifest = { unit: context.unit, parts };
    return {
      files: [{
        fileName: FileExport.flatManifestFileName(context.baseName),
        data: `${JSON.stringify(manifest, null, 2)}\n`,
        mime: 'application/json',
      }],
      warnings: leftOut.map(view => `${view.label} is left out: ${view.error!.message}`),
      info: { parts: labels },
    };
  }
}

/**
 * `flat-manifest`: a JSON list of every sheet metal part's flat pattern
 * file, beside the files themselves — what a nesting or CAM step needs to
 * lay the parts out and cut the right count of each: the part, its file,
 * how many, its material and `property()` values, its thickness, the
 * flat's size, and where the flat sits from the part's origin.
 *
 * On an assembly each part template is listed once with the instances the
 * assembly holds as its quantity. It writes from the `flat-patterns`
 * provider, as `flat-pattern` does, so the two agree on the parts, their
 * labels and their file names. With the `slabs` argument the plain slabs —
 * flat plates of one thickness that no sheet metal tool built — are parts
 * too, and the other bodies are left out with a warning each. Registered
 * when this module loads, which the scene manager's does.
 */
export const flatManifestOutput = defineOutput<FlatManifestArgs, FlatManifestOptions>({
  id: 'flat-manifest',
  title: 'Flat pattern manifest',
  description: 'The flat pattern files as a JSON list: each part\'s file, quantity, material, properties, thickness, size and origin',
  formats: ['json'],
  from: flatPatternsProvider,
  scenes: ['part', 'assembly'],
  args: raw => FlatManifestOutput.readArgs(raw),
  query: args => FlatManifestOutput.queryOf(args),
  options: {
    files: {
      type: 'radio',
      options: [{ value: 'dxf', label: 'DXF' }, { value: 'svg', label: 'SVG' }],
      default: 'dxf',
      display: 'inline',
      label: 'Flat pattern files',
      description: 'The format the flat pattern files it names are written in: the manifest names each part\'s file as the flat pattern export names it.',
    },
  },
  write: (data, options, _format, context) => FlatManifestOutput.write(data as FlatPatternView[], options, context),
});

Outputs.register(flatManifestOutput);
