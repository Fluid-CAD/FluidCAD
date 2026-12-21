import type { Scene } from "../rendering/scene.js";
import type { LengthUnit } from "../units/units.js";
import { FlatLayers } from "../io/drawing/flat-layers.js";
import type { LayerRow, LayerTable } from "../io/drawing/flat-layers.js";
import { FeatureCall } from "./call-shape.js";
import { FeatureKey } from "./feature-key.js";
import { FeatureNamespaces } from "./feature-namespaces.js";
import type { ParamSpec, ParamSpecSnapshot } from "./meta.js";
import { Provider } from "./provider.js";
import { ValueSchema } from "./value-schema.js";

/** The kinds of scene an output writes from. */
export type OutputScene = 'part' | 'assembly';

/** A file an output wrote: its name, its content, and its media type. */
export type OutputFile = { fileName: string; data: string | Uint8Array; mime: string };

/**
 * What an output's `write` gives back: its files, what the user should be
 * told about them (`warnings`: curves approximated, things left out), and
 * facts about what was written (`info`, plain JSON, such as the part a flat
 * pattern unfolded), which go back beside the file.
 */
export type OutputWritten = { files: OutputFile[]; warnings?: string[]; info?: Record<string, unknown> };

/**
 * Where `write` writes from: the rendered scene and the unit its numbers
 * are in, the arguments as the output read them (`args`), the name the
 * files are named after (`baseName`, the model's file name), and the data
 * the request handed an output that takes it (`input`, plain JSON as it
 * came: what a workspace's page computed; `undefined` when the request
 * gave none, and for an output without `input: true`, which refuses one).
 */
export type OutputContext<A> = { scene: Scene; unit: LengthUnit; args: A; baseName: string; input?: unknown };

/**
 * An option that is a layer table: one row per kind of line the output
 * draws, each with its layer name, colour, line type and whether it is
 * written (`FlatLayers`). A request sets it as changes to the rows by kind,
 * `{ "bend-up": { "color": 5 } }`, checked against `table`; the server lays
 * them over the table the project saved.
 */
export type LayerTableOptionSpec = {
  type: 'layer-table';
  table: LayerTable;
  label?: string;
  description?: string;
};

/**
 * An option of an output: a typed-in value as a feature declares one (a
 * `ParamSpec` without a picker), or a layer table. `formats` names the
 * formats it applies to, when it does not apply to all (an SVG's page).
 */
export type OutputOptionSpec = (ParamSpec | LayerTableOptionSpec) & { formats?: readonly string[] };

/**
 * What `defineOutput()` is told: a kind of file the engine writes from a
 * rendered scene, such as a sheet metal part's flat pattern as a DXF. The
 * output writes from a provider's answer (`from`), so what a workspace shows and
 * what the file holds are computed once; or, with `input: true`, from the
 * data a request hands it as well (`context.input`), such as the quote a
 * workspace's page computed, and then it may leave `from` out. Every
 * surface lists the outputs the same way (`GET /api/outputs`) and runs
 * them the same way (`POST /api/export` with `output`).
 */
export type OutputSpec<A, O> = {
  /**
   * The output's name: `'flat-pattern'`. An output defined in a package's
   * module is asked by its key, the package's name and this id
   * (`'@acme/nest:sheets'`), as its providers are ({@link Output.id}).
   */
  id: string;
  /** What a dialog calls it: `'Flat pattern'`. */
  title: string;
  /** A sentence a dialog shows under the title. */
  description?: string;
  /** The formats it writes, by file extension: `'dxf'`, `'svg'`, `'json'`. */
  formats: readonly string[];
  /**
   * The provider whose answer `write` gets. It may be left out of an output
   * that takes `input`, which then writes from the input alone (`data` is
   * `undefined`).
   */
  from?: Provider<any, any>;
  /**
   * `true` to take the data a request hands the output: plain JSON of at
   * most 1 MiB, `write`'s `context.input` (`outputs.open { id, input }`
   * from a workspace, `--input <file.json>` on the CLI, `input` in MCP's
   * `export`). Left out, a request that sends an input is refused. The
   * Export dialog offers an output that takes input and has no `from` only
   * when a workspace opened it with an input, as it has nothing to write
   * otherwise.
   */
  input?: true;
  /**
   * Reads the arguments a request sent (parsed JSON, or undefined for
   * none) into the ones `query` and `write` take: which part, which face.
   * Throws an {@link OutputRefusal} saying what is wrong. Left out, the
   * arguments as they came.
   */
  args?: (raw: unknown) => A;
  /** What `from` is asked for the arguments. Left out, the arguments as they are. */
  query?: (args: A) => unknown;
  /** The options a request may set, by name, in the order a dialog lists them. */
  options?: Record<string, OutputOptionSpec>;
  /** The scenes it writes from; left out, both. */
  scenes?: readonly OutputScene[];
  /**
   * The files. `data` is `from`'s answer (`undefined` without `from`);
   * `options` holds the options the
   * request set, each checked against its declaration (one it left out is
   * absent: the declaration's default is what the output does without
   * it). Throws an {@link OutputRefusal} for a request the scene cannot
   * satisfy (a part it does not have, a part that cannot be unfolded).
   */
  write(data: unknown, options: O, format: string, context: OutputContext<A>): OutputWritten;
};

/** A layer table option as a listing sends it: every row with its label, in the table's order. */
export type LayerTableOptionSnapshot = {
  type: 'layer-table';
  label: string;
  description?: string;
  /** The default rows, each with what the table calls its kind of line. */
  rows: (LayerRow & { label: string })[];
  /** The line types a row can take. */
  lineTypes: string[];
  formats?: string[];
};

/** An option as a listing sends it: a typed-in value as a feature's snapshot lists it, or a layer table. */
export type OutputOptionSnapshot = (ParamSpecSnapshot & { formats?: string[] }) | LayerTableOptionSnapshot;

/**
 * An output as plain data, what `GET /api/outputs` lists: what the Export
 * dialog builds its choices and forms from, the CLI its flags and the MCP
 * `export` tool its description.
 */
export type OutputSnapshot = {
  /** Its key for a package's (`@acme/nest:sheets`), its plain id for any other. */
  id: string;
  title: string;
  description?: string;
  formats: string[];
  /** The id of the provider it writes from; absent for an output that writes from its input alone. */
  from?: string;
  /** `true` for an output that takes the data a request hands it (`OutputSpec.input`); absent otherwise. */
  input?: true;
  options: Record<string, OutputOptionSnapshot>;
  scenes: OutputScene[];
  /**
   * The public name of the package it comes from (`@acme/nest`), so a
   * dialog can say where it comes from; absent for FluidCAD's own.
   */
  package?: string;
};

/**
 * A request an output cannot answer, in words for whoever sent it. `status`
 * is 400 for one that does not read (a format the output does not write,
 * an option it does not have) and 422 for one the scene cannot satisfy (a
 * part that cannot be unfolded). `details` go back beside the message, such
 * as the `parts` there are. Named `'OutputRefusal'` so a host maps it by
 * its name, without importing the class.
 */
export class OutputRefusal extends Error {
  constructor(
    message: string,
    readonly status: 400 | 422 = 400,
    readonly details: Record<string, unknown> = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'OutputRefusal';
  }
}

/**
 * A request named an output nobody registered. Named `'UnknownOutputError'`;
 * `known` lists the ids there are.
 */
export class UnknownOutputError extends Error {
  constructor(readonly id: string, readonly known: string[]) {
    super(known.length > 0
      ? `No output "${id}". The outputs are: ${known.join(', ')}.`
      : `No output "${id}": none is registered.`);
    this.name = 'UnknownOutputError';
  }
}

/**
 * A kind of file the engine writes from a rendered scene, made by
 * {@link defineOutput} and run through the registry (`Outputs`).
 *
 * It belongs to a package as a provider does (`Provider`): one defined
 * while an installed package's module evaluates is keyed by the package
 * (`@acme/nest:sheets`), and the host may register one of no package as
 * the open project's own package's. It carries a registry-symbol brand,
 * read by {@link is}, so an output made by one copy of the kernel is one to
 * every other.
 */
export class Output<A = unknown, O = Record<string, unknown>> {

  /** What a spec may hold: anything else is a typo, refused where the module loads. */
  private static readonly FIELDS = ['id', 'title', 'description', 'formats', 'from', 'input', 'args', 'query', 'options', 'scenes', 'write'];

  /** What a layer table option may hold. */
  private static readonly LAYER_TABLE_FIELDS = ['type', 'table', 'label', 'description', 'formats'];

  private static readonly SCENES: readonly OutputScene[] = ['part', 'assembly'];

  /** A format's name: a file extension, in lower case. */
  private static readonly FORMAT = /^[a-z0-9][a-z0-9+-]*$/;

  /** The brand every output carries, whichever copy of the kernel made it. */
  private static readonly BRAND: unique symbol = Symbol.for('fluidcad.output') as never;

  /** The package the output belongs to, or null (see {@link packageName}). */
  private owner: string | null;

  private constructor(
    private readonly spec: Readonly<OutputSpec<A, O>>,
    /** The typed-in options, checked and resolved. */
    private readonly schema: ValueSchema,
    /** The layer table options, by name. */
    private readonly tables: ReadonlyMap<string, LayerTableOptionSpec>,
    /** The formats each option applies to, for the options that apply to some only. */
    private readonly optionFormats: ReadonlyMap<string, readonly string[]>,
    owner: string | null,
  ) {
    this.owner = owner;
    Object.defineProperty(this, Output.BRAND, { value: true });
  }

  /** Whether `value` is an output, made by this copy of the kernel or another. */
  static is(value: unknown): value is Output<any, any> {
    return value instanceof Output
      || (typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[Output.BRAND] === true);
  }

  /** Check `spec` and make its output. A spec that cannot work throws, naming the field. */
  static define<A, O>(spec: OutputSpec<A, O>): Output<A, O> {
    if (!FeatureCall.isPlainObject(spec)) {
      throw new Error('defineOutput(): the argument describes the output, such as { id: \'flat-pattern\', title, formats, from, write(data, options, format, context) { … } }');
    }
    const id = (spec as { id?: unknown }).id;
    if (typeof id !== 'string' || id === '' || /\s/.test(id)) {
      throw new Error(`defineOutput(): 'id' must be a name without spaces, such as 'flat-pattern', got ${JSON.stringify(id) ?? String(id)}`);
    }
    const where = `output '${id}'`;
    for (const field of Object.keys(spec)) {
      if (!Output.FIELDS.includes(field)) {
        throw new Error(`${where}: '${field}' is not a field of an output — it has ${Output.FIELDS.join(', ')}`);
      }
    }
    if (typeof spec.title !== 'string' || spec.title.trim() === '') {
      throw new Error(`${where}: 'title' must be the words a dialog calls it, such as 'Flat pattern'`);
    }
    if (spec.description !== undefined && typeof spec.description !== 'string') {
      throw new Error(`${where}: 'description' must be a sentence, or left out`);
    }
    if (!Array.isArray(spec.formats) || spec.formats.length === 0 || spec.formats.some(format => typeof format !== 'string' || !Output.FORMAT.test(format))) {
      throw new Error(`${where}: 'formats' must list the formats it writes by extension in lower case, such as ['dxf', 'svg']`);
    }
    if (spec.input !== undefined && spec.input !== true) {
      throw new Error(`${where}: 'input' must be true, to take the data a request hands it, or left out`);
    }
    if (spec.from === undefined && spec.input !== true) {
      throw new Error(`${where}: 'from' must be the provider it writes from, as defineProvider({ id, compute }) makes it; only an output with input: true may leave it out`);
    }
    if (spec.from !== undefined && !Provider.is(spec.from)) {
      throw new Error(`${where}: 'from' must be the provider it writes from, as defineProvider({ id, compute }) makes it`);
    }
    if (typeof spec.write !== 'function') {
      throw new Error(`${where}: 'write' must be a function, write(data, options, format, context), that returns { files }`);
    }
    for (const field of ['args', 'query'] as const) {
      if (spec[field] !== undefined && typeof spec[field] !== 'function') {
        throw new Error(`${where}: '${field}' must be a function, or left out`);
      }
    }
    if (spec.scenes !== undefined
      && (!Array.isArray(spec.scenes) || spec.scenes.length === 0 || spec.scenes.some(scene => !Output.SCENES.includes(scene)))) {
      throw new Error(`${where}: 'scenes' must list one or both of ${Output.SCENES.join(', ')}, or be left out for both`);
    }
    const { schema, tables, optionFormats } = Output.readOptions(where, spec.options, spec.formats);
    return new Output(Object.freeze({ ...spec }), schema, tables, optionFormats, FeatureNamespaces.current());
  }

  /**
   * The options, checked: the typed-in ones as a value schema (a picker is
   * refused: an option is typed in), the layer tables apart, and the
   * formats an option names, which must be the output's.
   */
  private static readOptions(where: string, options: unknown, formats: readonly string[]): {
    schema: ValueSchema;
    tables: Map<string, LayerTableOptionSpec>;
    optionFormats: Map<string, readonly string[]>;
  } {
    if (options !== undefined && !FeatureCall.isPlainObject(options)) {
      throw new Error(`${where}: 'options' must be an object of its options by name, or left out`);
    }
    const scalars: Record<string, unknown> = {};
    const tables = new Map<string, LayerTableOptionSpec>();
    const optionFormats = new Map<string, readonly string[]>();
    for (const [name, value] of Object.entries(options ?? {})) {
      if (!FeatureCall.isPlainObject(value)) {
        throw new Error(`${where}: option '${name}' must be an object such as { type: 'boolean' } or { type: 'layer-table', table }`);
      }
      const { formats: only, ...spec } = value as Record<string, unknown>;
      if (only !== undefined) {
        if (!Array.isArray(only) || only.length === 0 || only.some(format => !formats.includes(format as string))) {
          throw new Error(`${where}: option '${name}': 'formats' must list some of the output's formats (${formats.join(', ')}), or be left out for all`);
        }
        optionFormats.set(name, Object.freeze([...only as string[]]));
      }
      if ('picker' in spec) {
        throw new Error(`${where}: option '${name}' is a picker: an output's options are typed in`);
      }
      if (spec.type === 'layer-table') {
        tables.set(name, Output.layerTable(`${where}: option '${name}'`, spec));
        continue;
      }
      scalars[name] = spec;
    }
    return { schema: ValueSchema.declare(scalars, where), tables, optionFormats };
  }

  /** A layer table option, checked: a table with a label for each of its kinds. */
  private static layerTable(where: string, value: Record<string, unknown>): LayerTableOptionSpec {
    for (const field of Object.keys(value)) {
      if (!Output.LAYER_TABLE_FIELDS.includes(field)) {
        throw new Error(`${where}: '${field}' is not a field of a layer table option — it has ${Output.LAYER_TABLE_FIELDS.join(', ')}`);
      }
    }
    const table = value.table as LayerTable | undefined;
    if (!table || !Array.isArray(table.defaults) || table.defaults.length === 0 || !FeatureCall.isPlainObject(table.labels)
      || table.defaults.some(row => typeof row?.kind !== 'string' || typeof table.labels[row.kind] !== 'string')) {
      throw new Error(`${where}: 'table' must be a layer table, { defaults, labels }, with a label for each kind of line`);
    }
    for (const field of ['label', 'description'] as const) {
      if (value[field] !== undefined && typeof value[field] !== 'string') {
        throw new Error(`${where}: '${field}' must be text, or left out`);
      }
    }
    return Object.freeze({ ...value }) as LayerTableOptionSpec;
  }

  /** The name a request asks by: the key of a package's output (`@acme/nest:sheets`), the plain id of any other. */
  get id(): string {
    return this.owner === null ? this.spec.id : FeatureKey.of(this.owner, this.spec.id);
  }

  /** The id its source declares. */
  get plainId(): string {
    return this.spec.id;
  }

  /** The public name of the package it belongs to, or null for FluidCAD's own and any other of no package. */
  get packageName(): string | null {
    return this.owner;
  }

  /**
   * Make an output of no package `packageName`'s, as `Provider.claimFor`
   * does a provider: what the registry does for an output the host
   * registers as a package's (`Outputs.register(output, packageName)`).
   */
  claimFor(packageName: string): void {
    if (this.owner === packageName) {
      return;
    }
    if (this.owner !== null) {
      throw new Error(`Output "${this.id}" belongs to ${this.owner}, not to ${packageName}.`);
    }
    this.owner = packageName;
  }

  get title(): string {
    return this.spec.title;
  }

  get formats(): readonly string[] {
    return this.spec.formats;
  }

  /** The provider it writes from; null for an output that writes from its input alone. */
  get from(): Provider<any, any> | null {
    return this.spec.from ?? null;
  }

  /** Whether it takes the data a request hands it (`input: true`). */
  get takesInput(): boolean {
    return this.spec.input === true;
  }

  /** The scenes it writes from. */
  get scenes(): readonly OutputScene[] {
    return this.spec.scenes ?? Output.SCENES;
  }

  /** The names of its options, in declaration order. */
  optionNames(): string[] {
    return Object.keys(this.spec.options ?? {});
  }

  /** The output as plain data, as a listing sends it (see {@link OutputSnapshot}). */
  snapshot(): OutputSnapshot {
    const scalars = this.schema.snapshot();
    const options: Record<string, OutputOptionSnapshot> = {};
    for (const name of this.optionNames()) {
      const only = this.optionFormats.get(name);
      const table = this.tables.get(name);
      const listed: OutputOptionSnapshot = table ? Output.tableSnapshot(name, table) : scalars[name];
      options[name] = only ? { ...listed, formats: [...only] } : listed;
    }
    return {
      id: this.id,
      title: this.spec.title,
      ...(this.spec.description !== undefined ? { description: this.spec.description } : {}),
      formats: [...this.spec.formats],
      ...(this.spec.from !== undefined ? { from: this.spec.from.id } : {}),
      ...(this.spec.input === true ? { input: true as const } : {}),
      options,
      scenes: [...this.scenes],
      ...(this.owner !== null ? { package: this.owner } : {}),
    };
  }

  private static tableSnapshot(name: string, option: LayerTableOptionSpec): LayerTableOptionSnapshot {
    const { table } = option;
    return {
      type: 'layer-table',
      label: option.label ?? name,
      ...(option.description !== undefined ? { description: option.description } : {}),
      rows: table.defaults.map(row => ({ ...row, label: table.labels[row.kind] })),
      lineTypes: [...FlatLayers.LINE_TYPES],
    };
  }

  /**
   * The arguments `write` takes for what a request sent: the spec's `args`
   * reading, or `raw` as it is.
   */
  readArgs(raw: unknown): A {
    return this.spec.args ? this.spec.args(raw) : raw as A;
  }

  /** What `from` is asked for `args`. */
  queryOf(args: A): unknown {
    return this.spec.query ? this.spec.query(args) : args;
  }

  /**
   * The options a request set (parsed JSON; undefined for none), checked
   * for `format`: an object of options the output has, each one that
   * applies to the format, each value as its declaration says (a layer
   * table as changes to its rows). An option sent as `null` counts as left
   * out. Throws an {@link OutputRefusal} naming the option.
   */
  readOptions(raw: unknown, format: string): O {
    if (raw === undefined || raw === null) {
      return {} as O;
    }
    const id = this.id;
    if (!FeatureCall.isPlainObject(raw)) {
      throw new OutputRefusal(`options must be an object of ${id}'s options by name.`);
    }
    const known = this.optionNames();
    const options: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(raw)) {
      if (!known.includes(name)) {
        throw new OutputRefusal(known.length > 0
          ? `${id} has no option "${name}": its options are ${known.join(', ')}.`
          : `${id} has no option "${name}": it takes none.`);
      }
      if (value === undefined || value === null) {
        continue;
      }
      const only = this.optionFormats.get(name);
      if (only && !only.includes(format)) {
        throw new OutputRefusal(`${name} applies to ${only.map(f => f.toUpperCase()).join(' and ')} only, not to ${format.toUpperCase()}.`);
      }
      const table = this.tables.get(name);
      if (table) {
        const problem = FlatLayers.check(value, table.table);
        if (problem) {
          throw new OutputRefusal(`${name}: ${problem}`);
        }
        options[name] = value;
        continue;
      }
      try {
        options[name] = ValueSchema.checkScalar(id, name, this.schema.spec(name)!, value);
      } catch (error) {
        throw new OutputRefusal(error instanceof Error ? error.message : String(error), 400, {}, { cause: error });
      }
    }
    return options as O;
  }

  write(data: unknown, options: O, format: string, context: OutputContext<A>): OutputWritten {
    return this.spec.write(data, options, format, context);
  }
}

/**
 * An output: a kind of file the engine writes from a rendered scene, out of
 * a provider's answer, registered to make it listed and runnable.
 *
 * ```js
 * // providers/objects.provider.js, beside the provider it writes from
 * import { defineOutput } from 'fluidcad/sdk';
 *
 * export const objectList = defineOutput({
 *   id: 'object-list', title: 'Object list', formats: ['json'],
 *   from: objectCount,
 *   write: (data, _options, _format, { baseName }) => ({
 *     files: [{ fileName: `${baseName}-objects.json`, data: JSON.stringify(data), mime: 'application/json' }],
 *   }),
 * });
 * ```
 *
 * An output with `input: true` also takes the data a request hands it,
 * `context.input` — the quote a workspace's page computed, handed over with
 * `outputs.open({ id, input })` — and may then leave `from` out:
 *
 * ```js
 * export const cutList = defineOutput({
 *   id: 'cut-list', title: 'Cut list', formats: ['csv'], input: true,
 *   write: (_data, _options, _format, { baseName, input }) => ({
 *     files: [{ fileName: `${baseName}-cuts.csv`, data: input.rows.join('\n'), mime: 'text/csv' }],
 *   }),
 * });
 * ```
 *
 * A package exports its outputs from a module of its `providers/` folder,
 * beside the providers they write from, and the engine registers them,
 * keyed by the package. The engine's own register theirs with
 * `Outputs.register`, which `fluidcad/sdk` does not export.
 */
export function defineOutput<A, O>(spec: OutputSpec<A, O>): Output<A, O> {
  return Output.define(spec);
}
