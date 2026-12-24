import { Bytes } from '../bytes.ts';
import type { FluidCadServer } from '../fluidcad-server/index.ts';
import type { LayerOverrides, LayerTable, LayerTableOptionSnapshot, OutputFile, OutputOptionSnapshot, OutputSnapshot } from '../../../lib/dist/index.js';
import { FlatFaceRequests } from '../../../lib/dist/features/sheet-metal/flat-face-request.js';
import type { FlatFaceRequest } from '../../../lib/dist/features/sheet-metal/flat-face-request.js';
import { FlatLayers } from '../../../lib/dist/io/drawing/flat-layers.js';
import type { FlatLayerOverrides } from '../../../lib/dist/io/drawing/flat-layers.js';
import { readFlatExportLayers, readOutputLayers } from '../project-config.ts';

/** The body fields that only mean something for a 3D format; a drawing request carrying one is refused. */
export const SOLID_ONLY_OPTIONS = ['includeColors', 'resolution', 'customLinearDeflection', 'customAngularDeflectionDeg', 'scaleTo'] as const;

/** The body fields that put an SVG on its page, in millimetres on paper; any other format carrying one is refused. */
export const SVG_ONLY_OPTIONS = ['strokeWidth', 'margin'] as const;

/**
 * The 400 for a body carrying the SVG page options (`strokeWidth`, `margin`)
 * with a format that has no page; null when it carries none.
 */
export function straySvgOptions(format: string, body: Record<string, unknown>): string | null {
  const stray = SVG_ONLY_OPTIONS.filter((name) => body[name] !== undefined);
  if (stray.length === 0) {
    return null;
  }
  return `${stray.join(', ')} ${stray.length === 1 ? 'applies' : 'apply'} to an SVG drawing only, not to ${format.toUpperCase()}.`;
}

/** The output the flat pattern body (`flat: true`) asks for. */
export const FLAT_PATTERN_OUTPUT = 'flat-pattern';

/**
 * An export of an output, as `POST /api/export` takes it: which output, the
 * format, its arguments and its options by name (the output's to judge),
 * the data it hands an output that takes input (`input`, plain JSON), and
 * where in the project to write the file instead of sending it.
 */
export type OutputExportRequest = {
  output: string;
  format: string;
  args?: Record<string, unknown>;
  options?: Record<string, unknown>;
  input?: unknown;
  saveAsPath?: string;
};

/** An output export written — one file, what to tell the user, the facts that go beside it — or refused with the status and body to answer. */
export type OutputDelivery =
  | { ok: true; file: OutputFile; warnings: string[]; info: Record<string, unknown> }
  | { ok: false; status: number; body: Record<string, unknown> };

/** The server's methods an output export runs on; one whose engine predates outputs has `exportFlatPattern` alone. */
export type OutputHost = Pick<FluidCadServer, 'exportFlatPattern'> & Partial<Pick<FluidCadServer, 'listOutputs' | 'runOutput'>>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Reading the body of an output export, in either of its spellings. */
export class OutputRequests {

  /** The fields of an output export's body. */
  static readonly FIELDS = ['output', 'format', 'args', 'options', 'input', 'saveAsPath'];

  /** The longest `input` a request hands an output, as JSON in UTF-8 bytes: what a workspace's `outputs.open` sends at most. */
  static readonly MAX_INPUT_BYTES = 1024 * 1024;

  /**
   * The body fields a flat pattern has no use for: it is not a view, and it
   * writes one part.
   */
  private static readonly NOT_FLAT_FIELDS = ['shapeIds', 'assembly', 'plane', 'hiddenLines', 'tangentEdges', 'configuration', ...SOLID_ONLY_OPTIONS];

  /**
   * A `{ output, format, args, options, input, saveAsPath }` body, checked
   * for its shape: what `args`, `options` and `input` hold is the output's
   * to judge; `input` is any JSON of at most {@link MAX_INPUT_BYTES}. A
   * field of another kind of export (`shapeIds`, `plane`, an argument
   * written at the top) is refused rather than dropped.
   */
  static read(body: Record<string, unknown>): OutputExportRequest | { error: string } {
    if (typeof body.output !== 'string' || body.output.trim() === '') {
      return { error: 'output must be the id of an output, as GET /api/outputs lists them.' };
    }
    const stray = Object.keys(body).filter((name) => body[name] !== undefined && !OutputRequests.FIELDS.includes(name));
    if (stray.length > 0) {
      return {
        error: `${stray.join(', ')} ${stray.length === 1 ? 'does' : 'do'} not apply to an output export. It takes output, format, args and options`
          + ' (the output\'s arguments and options, by name), input (the data an output that takes input writes from) and saveAsPath.',
      };
    }
    if (typeof body.format !== 'string' || body.format === '') {
      return { error: 'format must be one of the formats the output writes, as GET /api/outputs lists them.' };
    }
    for (const name of ['args', 'options'] as const) {
      if (body[name] !== undefined && !isPlainObject(body[name])) {
        return { error: `${name} must be an object of the output's ${name === 'args' ? 'arguments' : 'options'} by name.` };
      }
    }
    if (body.input !== undefined && Bytes.sizeOfText(JSON.stringify(body.input)) > OutputRequests.MAX_INPUT_BYTES) {
      return { error: `input must be at most ${OutputRequests.MAX_INPUT_BYTES} bytes as JSON (1 MiB).` };
    }
    if (body.saveAsPath !== undefined && typeof body.saveAsPath !== 'string') {
      return { error: 'saveAsPath must be a string.' };
    }
    return {
      output: body.output.trim(),
      format: body.format,
      ...(body.args !== undefined ? { args: body.args as Record<string, unknown> } : {}),
      ...(body.options !== undefined ? { options: body.options as Record<string, unknown> } : {}),
      ...(body.input !== undefined ? { input: body.input } : {}),
      ...(body.saveAsPath !== undefined ? { saveAsPath: body.saveAsPath as string } : {}),
    };
  }

  /**
   * The flat pattern body (`flat: true`) as the output export it spells:
   * the one place the older spelling becomes the newer, so both give the
   * same file.
   *
   * `{ flat: true, format, part, fixed, slabs, layers, strokeWidth, margin, saveAsPath }`
   * is `{ output: 'flat-pattern', format, args: { part, fixed, slabs },
   * options: { layers, strokeWidth, margin }, saveAsPath }`. It is checked
   * as it always was, in the words it always had: a format other than DXF
   * or SVG, a field of a view or a solid, the page options on a DXF, and
   * values that cannot be used are 400s.
   */
  static fromFlatBody(body: Record<string, unknown>): OutputExportRequest | { error: string } {
    if (body.flat !== true) {
      return { error: 'flat must be true: it asks for the flat pattern of a sheet metal part.' };
    }
    if (body.format !== 'dxf' && body.format !== 'svg') {
      return { error: FlatPatternRequests.FORMAT_ERROR };
    }
    const newer = ['output', 'args', 'options', 'input'].filter((name) => body[name] !== undefined);
    if (newer.length > 0) {
      return { error: `flat: true is the older spelling of output: "${FLAT_PATTERN_OUTPUT}", and ${newer.join(', ')} belong${newer.length === 1 ? 's' : ''} to the newer one: send one spelling.` };
    }
    const stray = OutputRequests.NOT_FLAT_FIELDS.filter((name) => body[name] !== undefined);
    if (stray.length > 0) {
      return {
        error: `${stray.join(', ')} ${stray.length === 1 ? 'does' : 'do'} not apply to a flat pattern. `
          + 'It takes part (a sheet metal part\'s shape id or name), fixed (the face on the bench), layers'
          + (body.format === 'svg' ? ', strokeWidth and margin.' : '.'),
      };
    }
    if (body.format !== 'svg') {
      const strayPage = straySvgOptions(body.format, body);
      if (strayPage) {
        return { error: strayPage };
      }
    }
    const request: OutputExportRequest = {
      output: FLAT_PATTERN_OUTPUT,
      format: body.format,
      args: {
        ...(body.part !== undefined ? { part: typeof body.part === 'string' && body.part.trim() !== '' ? body.part.trim() : body.part } : {}),
        ...(body.fixed !== undefined ? { fixed: body.fixed } : {}),
        ...(body.slabs !== undefined ? { slabs: body.slabs } : {}),
      },
      options: {
        ...(body.layers !== undefined ? { layers: body.layers } : {}),
        ...(body.format === 'svg' && body.strokeWidth !== undefined ? { strokeWidth: body.strokeWidth } : {}),
        ...(body.format === 'svg' && body.margin !== undefined ? { margin: body.margin } : {}),
      },
    };
    const problem = FlatPatternRequests.check(request);
    if (problem) {
      return { error: problem };
    }
    if (body.saveAsPath !== undefined && typeof body.saveAsPath !== 'string') {
      return { error: 'saveAsPath must be a string.' };
    }
    return { ...request, ...(body.saveAsPath !== undefined ? { saveAsPath: body.saveAsPath as string } : {}) };
  }
}

/**
 * A flat pattern export checked on the server, in the words the export
 * route has always used: for the older body, and for an engine that
 * predates outputs (whose `exportFlatPattern` takes the request as it is).
 * An engine with outputs checks the same again in its own words.
 */
export class FlatPatternRequests {

  static readonly FORMAT_ERROR = 'A flat pattern is a DXF or an SVG: format must be "dxf" or "svg".';

  private static readonly ARGS = ['part', 'fixed', 'slabs'];

  private static readonly OPTIONS = ['layers', 'bendLines', 'strokeWidth', 'margin'];

  /** What is wrong with `request` as a flat pattern export, or null when nothing is. */
  static check(request: OutputExportRequest): string | null {
    if (request.format !== 'dxf' && request.format !== 'svg') {
      return FlatPatternRequests.FORMAT_ERROR;
    }
    const args = request.args ?? {};
    const extraArgs = Object.keys(args).filter((name) => args[name] !== undefined && !FlatPatternRequests.ARGS.includes(name));
    if (extraArgs.length > 0) {
      return `${extraArgs.join(', ')} ${extraArgs.length === 1 ? 'is not an argument' : 'are not arguments'} of flat-pattern: it takes part (a sheet metal part's shape id or name), fixed (the face on the bench) and slabs (true to unfold a plain flat plate too).`;
    }
    if (args.slabs !== undefined && typeof args.slabs !== 'boolean') {
      return 'slabs must be true or false: true unfolds the plain flat plates too, those no sheet metal tool built.';
    }
    if (args.part !== undefined && (typeof args.part !== 'string' || args.part.trim() === '')) {
      return 'part must be a sheet metal part\'s shape id or name.';
    }
    if (args.fixed !== undefined) {
      const problem = FlatFaceRequests.checkOne(args.fixed);
      if (problem) {
        return `fixed: ${problem}`;
      }
    }
    const options = request.options ?? {};
    const extraOptions = Object.keys(options).filter((name) => !FlatPatternRequests.OPTIONS.includes(name));
    if (extraOptions.length > 0) {
      return `${FLAT_PATTERN_OUTPUT} has no option "${extraOptions[0]}": its options are ${FlatPatternRequests.OPTIONS.join(', ')}.`;
    }
    if (request.format !== 'svg') {
      const strayPage = straySvgOptions(request.format, options);
      if (strayPage) {
        return strayPage;
      }
    }
    if (options.layers !== undefined) {
      const problem = FlatLayers.check(options.layers);
      if (problem) {
        return `layers: ${problem}`;
      }
    }
    if (options.bendLines !== undefined && typeof options.bendLines !== 'boolean') {
      return 'bendLines must be true or false.';
    }
    if (options.strokeWidth !== undefined && (!isFiniteNumber(options.strokeWidth) || options.strokeWidth <= 0)) {
      return 'strokeWidth must be a number of millimetres greater than 0.';
    }
    if (options.margin !== undefined && (!isFiniteNumber(options.margin) || options.margin < 0)) {
      return 'margin must be a number of millimetres, 0 or more.';
    }
    return null;
  }
}

/**
 * The layer tables a project saved for its outputs, in `fluidcad.json`:
 * `outputs.<id>.layers` for an output's `layers` option, and for the flat
 * pattern also its older place, `flatExport.layers` (what the export
 * dialog writes), read first, the newer laid over it cell by cell.
 */
export class ProjectLayers {

  /**
   * The changes the project saved to `table`, for option `option` of
   * output `outputId`: each place read, checked against the table and
   * laid over the one before. A place that cannot be used is left out, and
   * `problems` says why (`fluidcad.json flatExport.layers: …`); `used` says
   * whether any place was.
   */
  static of(projectPath: string, outputId: string, option: string, table: LayerTable): { layers: LayerOverrides; problems: string[]; used: boolean } {
    if (!projectPath || option !== 'layers') {
      return { layers: {}, problems: [], used: false };
    }
    const places: { where: string; saved: unknown }[] = [];
    if (outputId === FLAT_PATTERN_OUTPUT) {
      places.push({ where: 'flatExport.layers', saved: readFlatExportLayers(projectPath) });
    }
    places.push({ where: `outputs.${outputId}.layers`, saved: readOutputLayers(projectPath, outputId) });
    let layers: LayerOverrides = {};
    const problems: string[] = [];
    let used = false;
    for (const { where, saved } of places) {
      if (saved === null) {
        continue;
      }
      const problem = FlatLayers.check(saved, table);
      if (problem) {
        problems.push(`fluidcad.json ${where}: ${problem}`);
        continue;
      }
      layers = FlatLayers.merge(layers, saved as LayerOverrides, table);
      used = true;
    }
    return { layers, problems, used };
  }

  /** Whether a listed option is a layer table (`{ type: 'layer-table', rows }`), not a typed-in value. */
  static isLayerTable(option: OutputOptionSnapshot): option is LayerTableOptionSnapshot {
    return 'type' in option && option.type === 'layer-table';
  }

  /** The warning an export carries for a saved table it could not use. */
  static warningOf(problem: string, used: boolean): string {
    return `${problem} ${used ? 'That table was left out.' : 'The default table was used instead.'}`;
  }

  /**
   * `options` with every layer table option of `output` that applies to
   * `format` laid over the table the project saved for it, cell by cell:
   * what the engine writes with. A table the request sent that cannot be
   * used is an `error`, named as the engine names it.
   */
  static apply(projectPath: string, output: OutputSnapshot, format: string, options: Record<string, unknown> | undefined): { options: Record<string, unknown>; warnings: string[] } | { error: string } {
    const out: Record<string, unknown> = { ...(options ?? {}) };
    const warnings: string[] = [];
    for (const [name, option] of Object.entries(output.options)) {
      if (!ProjectLayers.isLayerTable(option) || (option.formats && !option.formats.includes(format))) {
        continue;
      }
      const table = FlatLayers.tableOf(option.rows);
      const given = out[name];
      if (given !== undefined && given !== null) {
        const problem = FlatLayers.check(given, table);
        if (problem) {
          return { error: `${name}: ${problem}` };
        }
      }
      const saved = ProjectLayers.of(projectPath, output.id, name, table);
      warnings.push(...saved.problems.map((problem) => ProjectLayers.warningOf(problem, saved.used)));
      out[name] = FlatLayers.merge(saved.layers, (given ?? {}) as LayerOverrides, table);
    }
    return { options: out, warnings };
  }
}

/**
 * Running an output export on the server: through the engine's outputs
 * (`listOutputs`, `runOutput`), or — for an engine that predates them —
 * the flat pattern alone, through `exportFlatPattern`. Either way one file,
 * written afresh for every request: nothing here keeps an answer, so two
 * requests that differ only by their input write two files.
 */
export class OutputExports {

  private static readonly FLAT_MIME: Record<'dxf' | 'svg', string> = {
    dxf: 'image/vnd.dxf',
    svg: 'image/svg+xml',
  };

  static run(host: OutputHost, request: OutputExportRequest, projectPath: string): OutputDelivery {
    const listed = typeof host.listOutputs === 'function' ? host.listOutputs() : null;
    return listed === null || typeof host.runOutput !== 'function'
      ? OutputExports.flatAlone(host, request, projectPath)
      : OutputExports.registered(host.runOutput.bind(host), listed, request, projectPath);
  }

  /**
   * The engine's output: an id it lists, a format the output writes, an
   * input only for an output its listing says takes one (an engine that
   * predates input lists none that does, and would drop it), the project's
   * layer tables under the request's, then the engine's run.
   */
  private static registered(
    runOutput: NonNullable<OutputHost['runOutput']>,
    listed: OutputSnapshot[],
    request: OutputExportRequest,
    projectPath: string,
  ): OutputDelivery {
    const ids = listed.map((output) => output.id);
    const output = listed.find((candidate) => candidate.id === request.output);
    if (!output) {
      return {
        ok: false, status: 400,
        body: { error: ids.length > 0 ? `No output "${request.output}". The outputs are: ${ids.join(', ')}.` : `No output "${request.output}": the engine has none.`, outputs: ids },
      };
    }
    if (!output.formats.includes(request.format)) {
      const upper = output.formats.map((format) => format.toUpperCase());
      const written = upper.length < 2 ? upper.join('') : `${upper.slice(0, -1).join(', ')} or ${upper[upper.length - 1]}`;
      return {
        ok: false, status: 400,
        body: { error: `${output.title} (${output.id}) is written as ${written}: format must be ${output.formats.map((format) => `"${format}"`).join(' or ')}.`, formats: output.formats },
      };
    }
    if (request.input !== undefined && output.input !== true) {
      return {
        ok: false, status: 400,
        body: { error: `${output.title} (${output.id}) takes no input: only an output that declares input: true reads the data a request hands it.` },
      };
    }
    const prepared = ProjectLayers.apply(projectPath, output, request.format, request.options);
    if ('error' in prepared) {
      return { ok: false, status: 400, body: { error: prepared.error } };
    }
    const outcome = runOutput(output.id, {
      format: request.format,
      ...(request.args !== undefined ? { args: request.args } : {}),
      options: prepared.options,
      ...(request.input !== undefined ? { input: request.input } : {}),
    });
    if (!outcome) {
      return { ok: false, status: 404, body: { error: 'No active scene to export.' } };
    }
    if (outcome.ok === false) {
      return { ok: false, status: outcome.status, body: { error: outcome.reason, ...(outcome.details ?? {}) } };
    }
    if (outcome.files.length !== 1) {
      return {
        ok: false, status: 500,
        body: { error: `${output.title} (${output.id}) wrote ${outcome.files.length} files: an export request answers with one file.` },
      };
    }
    return { ok: true, file: outcome.files[0], warnings: [...prepared.warnings, ...outcome.warnings], info: outcome.info };
  }

  /**
   * An engine that predates outputs writes the flat pattern alone: the
   * request checked here, the project's table under its layers and the bend
   * lines over them, then `exportFlatPattern`.
   */
  private static flatAlone(host: OutputHost, request: OutputExportRequest, projectPath: string): OutputDelivery {
    if (request.output !== FLAT_PATTERN_OUTPUT) {
      return {
        ok: false, status: 400,
        body: { error: `No output "${request.output}": this project's engine predates outputs, and writes the flat pattern (${FLAT_PATTERN_OUTPUT}) alone.`, outputs: [FLAT_PATTERN_OUTPUT] },
      };
    }
    if (request.input !== undefined) {
      return { ok: false, status: 400, body: { error: `The flat pattern (${FLAT_PATTERN_OUTPUT}) takes no input.` } };
    }
    const problem = FlatPatternRequests.check(request);
    if (problem) {
      return { ok: false, status: 400, body: { error: problem } };
    }
    const format = request.format as 'dxf' | 'svg';
    const args = request.args ?? {};
    const options = request.options ?? {};
    const saved = ProjectLayers.of(projectPath, FLAT_PATTERN_OUTPUT, 'layers', FlatLayers.TABLE);
    const layers = FlatLayers.merge(saved.layers as FlatLayerOverrides, (options.layers as FlatLayerOverrides | undefined) ?? {});
    const page = {
      ...(options.strokeWidth !== undefined ? { strokeWidth: options.strokeWidth as number } : {}),
      ...(options.margin !== undefined ? { margin: options.margin as number } : {}),
    };
    const outcome = host.exportFlatPattern({
      format,
      layers: typeof options.bendLines === 'boolean' ? FlatLayers.withBendLines(layers, options.bendLines) : layers,
      ...(typeof args.part === 'string' ? { part: args.part.trim() } : {}),
      ...(args.fixed !== undefined ? { fixed: args.fixed as FlatFaceRequest } : {}),
      ...(args.slabs === true ? { slabs: true } : {}),
      ...(Object.keys(page).length > 0 ? { svg: page } : {}),
    });
    if (!outcome) {
      return { ok: false, status: 404, body: { error: 'No active scene to export.' } };
    }
    if ('reason' in outcome) {
      return { ok: false, status: outcome.status, body: { error: outcome.reason, ...(outcome.parts ? { parts: outcome.parts } : {}) } };
    }
    return {
      ok: true,
      file: { fileName: outcome.fileName, data: outcome.data, mime: OutputExports.FLAT_MIME[format] },
      warnings: [...saved.problems.map((problem) => ProjectLayers.warningOf(problem, saved.used)), ...(outcome.warnings ?? [])],
      info: { part: outcome.part },
    };
  }
}
