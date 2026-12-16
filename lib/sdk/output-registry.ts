import type { Scene } from "../rendering/scene.js";
import { AssemblyScene } from "../rendering/assembly-scene.js";
import type { LengthUnit } from "../units/units.js";
import { Output, OutputRefusal, UnknownOutputError } from "./output.js";
import type { OutputFile, OutputScene, OutputSnapshot } from "./output.js";
import { ProviderArgsError } from "./provider.js";
import { Providers } from "./provider-registry.js";

/**
 * One run of an output: the format to write, the arguments and the options
 * as a request sent them (parsed JSON; left out for none), and the name the
 * files are named after (the model's file name).
 */
export type OutputRequest = { format: string; args?: unknown; options?: unknown; baseName: string };

/** What a run wrote: the files, what to tell the user about them, and the facts that go back beside them. */
export type OutputResult = { files: OutputFile[]; warnings: string[]; info: Record<string, unknown> };

/**
 * The outputs a request may name, and running them.
 *
 * A run checks the request against the output (its formats, the scenes it
 * writes from, its arguments and options), asks the provider it writes
 * from (`Providers.query`, so an answer a panel already asked for is not
 * computed again), and hands that answer to the output's `write`.
 */
export class Outputs {

  private static readonly registered = new Map<string, Output<any, any>>();

  /**
   * Make `output` listed and runnable by its id. Registering it again is
   * harmless; another output under an id already taken is refused. Answers
   * the unregister.
   */
  static register(output: Output<any, any>): () => void {
    if (!(output instanceof Output)) {
      throw new Error('Outputs.register(): the argument is an output, as defineOutput({ id, title, formats, from, write }) makes it');
    }
    const taken = Outputs.registered.get(output.id);
    if (taken && taken !== output) {
      throw new Error(`An output "${output.id}" is registered already: each id names one output`);
    }
    Outputs.registered.set(output.id, output);
    return () => {
      if (Outputs.registered.get(output.id) === output) {
        Outputs.registered.delete(output.id);
      }
    };
  }

  static get(id: string): Output<any, any> | null {
    return Outputs.registered.get(id) ?? null;
  }

  /** Every registered output, by id. */
  static all(): Output<any, any>[] {
    return [...Outputs.registered.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Every registered output as plain data, by id: what `GET /api/outputs` lists. */
  static list(): OutputSnapshot[] {
    return Outputs.all().map(output => output.snapshot());
  }

  /**
   * Write output `id` from `scene`, its numbers in `unit`. Throws an
   * {@link UnknownOutputError} for an id nobody registered, and an
   * {@link OutputRefusal} for a request the output refuses: 400 for a
   * format it does not write, arguments or options it cannot use (its
   * provider's refusal of the arguments too), 422 for a scene it does not
   * write from, and for what the engine refuses to build (a `BuildError`).
   */
  static run(scene: Scene, unit: LengthUnit, id: string, request: OutputRequest): OutputResult {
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
    if (Providers.get(output.from.id) !== output.from) {
      throw new Error(`Output "${id}" writes from provider "${output.from.id}", which is not registered.`);
    }
    try {
      const args = output.readArgs(request.args);
      const options = output.readOptions(request.options, request.format);
      const data = Providers.query(scene, unit, output.from.id, output.queryOf(args));
      const written = output.write(data, options, request.format, { scene, unit, args, baseName: request.baseName });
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

  /** `DXF or SVG`. */
  private static formatList(formats: readonly string[]): string {
    const upper = formats.map(format => format.toUpperCase());
    return upper.length < 2 ? upper.join('') : `${upper.slice(0, -1).join(', ')} or ${upper[upper.length - 1]}`;
  }
}
