import type { Scene } from "../rendering/scene.js";
import { AssemblyScene } from "../rendering/assembly-scene.js";
import type { LengthUnit } from "../units/units.js";
import { FeatureKey } from "./feature-key.js";
import { Output, OutputRefusal, UnknownOutputError } from "./output.js";
import type { OutputFile, OutputScene, OutputSnapshot } from "./output.js";
import { ProviderArgsError } from "./provider.js";
import { Providers } from "./provider-registry.js";
import type { ProviderQueryOptions } from "./provider-registry.js";

/**
 * One run of an output: the format to write, the arguments and the options
 * as a request sent them (parsed JSON; left out for none), the data it
 * hands an output that takes input (`input`, plain JSON; left out for
 * none), and the name the files are named after (the model's file name).
 */
export type OutputRequest = { format: string; args?: unknown; options?: unknown; input?: unknown; baseName: string };

/** What a run wrote: the files, what to tell the user about them, and the facts that go back beside them. */
export type OutputResult = { files: OutputFile[]; warnings: string[]; info: Record<string, unknown> };

/** The registry's part every copy of the kernel shares: the packages' outputs, by key. */
type SharedOutputs = { packages: Map<string, Output<any, any>> };

/**
 * The outputs a request may name, and running them.
 *
 * A run checks the request against the output (its formats, the scenes it
 * writes from, its input, its arguments and options), asks the provider it
 * writes from (`Providers.query`, so an answer a workspace already asked for
 * is not computed again), and hands that answer to the output's `write`,
 * with the request's input. The input never reaches the provider, so the
 * answer it keeps is the same whatever the input: nothing a run writes is
 * kept by its input.
 *
 * Kept as the providers are (`Providers`): a package's output, keyed by
 * its package, on a registry symbol every copy of the kernel reads; one of
 * no package (FluidCAD's own) by the copy that registers it. Another
 * output under a taken key takes the first one's place when both belong
 * to the same package; under a plain id, or a key another package holds,
 * it is refused.
 */
export class Outputs {

  /** The outputs of no package this copy registered, by id. */
  private static readonly registered = new Map<string, Output<any, any>>();

  /** Where {@link shared} keeps the packages' outputs: one slot for every copy. */
  private static readonly SLOT: unique symbol = Symbol.for('fluidcad.outputs') as never;

  /**
   * Make `output` listed and runnable by its id. The same output again is
   * harmless. Answers the unregister, which does nothing once another
   * output took its place. `packageName` registers it as that package's,
   * as `Providers.register` does a provider: one of no package is made the
   * package's (`Output.claimFor`); one of another package is refused.
   */
  static register(output: Output<any, any>, packageName?: string): () => void {
    if (!Output.is(output)) {
      throw new Error('Outputs.register(): the argument is an output, as defineOutput({ id, title, formats, from, write }) makes it');
    }
    if (packageName !== undefined && output.packageName === null && Outputs.registered.get(output.id) === output) {
      throw new Error(`Output "${output.id}" is registered under its plain id already: it cannot become ${packageName}'s.`);
    }
    const owner = packageName ?? output.packageName;
    const id = owner === null ? output.plainId : FeatureKey.of(owner, output.plainId);
    const map = owner === null ? Outputs.registered : Outputs.shared().packages;
    const taken = map.get(id);
    if (taken && taken !== output && (owner === null || taken.packageName !== owner)) {
      throw new Error(`An output "${id}" is registered already: each id names one output`);
    }
    if (packageName !== undefined) {
      output.claimFor(packageName);
    }
    map.set(id, output);
    return () => {
      if (map.get(id) === output) {
        map.delete(id);
      }
    };
  }

  /** The output a request names: one of no package this copy registered, else a package's. */
  static get(id: string): Output<any, any> | null {
    return Outputs.registered.get(id) ?? Outputs.shared().packages.get(id) ?? null;
  }

  /** Every registered output, by id: this copy's own, and the packages'. */
  static all(): Output<any, any>[] {
    const all = new Map(Outputs.shared().packages);
    for (const [id, output] of Outputs.registered) {
      all.set(id, output);
    }
    return [...all.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Every registered output as plain data, by id: what `GET /api/outputs` lists. */
  static list(): OutputSnapshot[] {
    return Outputs.all().map(output => output.snapshot());
  }

  /**
   * Write output `id` from `scene`, its numbers in `unit`. Throws an
   * {@link UnknownOutputError} for an id nobody registered, and an
   * {@link OutputRefusal} for a request the output refuses: 400 for a
   * format it does not write, an input it does not take (no `input: true`),
   * arguments or options it cannot use (its provider's refusal of the
   * arguments too), 422 for a scene it does not write from, and for what
   * the engine refuses to build (a `BuildError`). An output without `from`
   * writes from its input alone: `data` is `undefined`.
   * `asked` goes to the provider's query (`Providers.query`): the project's
   * root its model reads part files from, and the materials table it reads.
   */
  static run(scene: Scene, unit: LengthUnit, id: string, request: OutputRequest, asked: ProviderQueryOptions = {}): OutputResult {
    const output = Outputs.get(id);
    if (!output) {
      throw new UnknownOutputError(id, Outputs.all().map(known => known.id));
    }
    if (typeof request.format !== 'string' || !output.formats.includes(request.format)) {
      throw new OutputRefusal(`${output.title} (${id}) is written as ${Outputs.formatList(output.formats)}: format must be ${output.formats.map(format => `"${format}"`).join(' or ')}.`);
    }
    const kind: OutputScene = scene instanceof AssemblyScene ? 'assembly' : 'part';
    if (!output.scenes.includes(kind)) {
      const named = (scene: OutputScene) => (scene === 'assembly' ? 'an assembly' : 'a part');
      throw new OutputRefusal(`${output.title} (${id}) is written from ${output.scenes.map(named).join(' or ')}, not from ${named(kind)}.`, 422);
    }
    if (request.input !== undefined && !output.takesInput) {
      throw new OutputRefusal(`${output.title} (${id}) takes no input: only an output that declares input: true reads the data a request hands it.`);
    }
    const from = output.from;
    if (from !== null && Providers.get(from.id) !== from) {
      throw new Error(`Output "${id}" writes from provider "${from.id}", which is not registered.`);
    }
    try {
      const args = output.readArgs(request.args);
      const options = output.readOptions(request.options, request.format);
      const data = from === null ? undefined : Providers.query(scene, unit, from.id, output.queryOf(args), asked);
      const written = output.write(data, options, request.format, { scene, unit, args, baseName: request.baseName, input: request.input });
      return Outputs.checked(id, written);
    } catch (error) {
      throw Outputs.refusalOf(error) ?? error;
    }
  }

  /**
   * The refusal an error from a run stands for: a refusal as it is; the
   * provider's refusal of the arguments as a 400, keeping the list of
   * parts the error it stands for names (`parts`); what the engine refused
   * to build as a 422. Null for anything else, which is a failure.
   */
  private static refusalOf(error: unknown): OutputRefusal | null {
    if (error instanceof OutputRefusal) {
      return error;
    }
    if (error instanceof ProviderArgsError) {
      const parts = (error.cause as { parts?: unknown } | undefined)?.parts;
      return new OutputRefusal(error.message, 400, Array.isArray(parts) ? { parts: [...parts] } : {}, { cause: error });
    }
    if (error instanceof Error && error.name === 'BuildError') {
      return new OutputRefusal(error.message, 422, {}, { cause: error });
    }
    return null;
  }

  /** What `write` gave back, checked: a file at least, each with a name, a content and a media type. */
  private static checked(id: string, written: unknown): OutputResult {
    const { files, warnings, info } = (written ?? {}) as { files?: unknown; warnings?: unknown; info?: unknown };
    if (!Array.isArray(files) || files.length === 0) {
      throw new Error(`Output "${id}" wrote no file: write() must return { files: [{ fileName, data, mime }] }.`);
    }
    for (const file of files) {
      const ok = file !== null && typeof file === 'object'
        && typeof file.fileName === 'string' && file.fileName !== ''
        && (typeof file.data === 'string' || file.data instanceof Uint8Array)
        && typeof file.mime === 'string' && file.mime !== '';
      if (!ok) {
        throw new Error(`Output "${id}" wrote a file without a name, a content or a media type: each is { fileName, data, mime }.`);
      }
    }
    return {
      files: files as OutputFile[],
      warnings: Array.isArray(warnings) ? warnings.filter((warning): warning is string => typeof warning === 'string' && warning !== '') : [],
      info: info !== null && typeof info === 'object' && !Array.isArray(info) ? { ...info as Record<string, unknown> } : {},
    };
  }

  /** The packages' outputs, on the slot every copy of the kernel reads. */
  private static shared(): SharedOutputs {
    const holder = globalThis as unknown as Record<symbol, SharedOutputs | undefined>;
    let state = holder[Outputs.SLOT];
    if (!state) {
      state = { packages: new Map() };
      holder[Outputs.SLOT] = state;
    }
    return state;
  }

  /** `DXF or SVG`. */
  private static formatList(formats: readonly string[]): string {
    const upper = formats.map(format => format.toUpperCase());
    return upper.length < 2 ? upper.join('') : `${upper.slice(0, -1).join(', ')} or ${upper[upper.length - 1]}`;
  }
}
