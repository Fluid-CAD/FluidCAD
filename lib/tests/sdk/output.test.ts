// Outputs write a kind of file from a rendered scene, out of a provider's
// answer, through one run path (Outputs.run, SceneManager.runOutput), and
// are listed as plain data for the Export dialog, the CLI and MCP
// (`GET /api/outputs`). The flat pattern is the first: its files are the
// ones `exportFlatPattern` has always written. The scenes here are real
// renders through the manager.

import { describe, it, expect, afterEach, vi } from "vitest";
import { AsyncLocalStorage } from "node:async_hooks";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import type { Scene } from "../../rendering/scene.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import sheetMetal from "../../core/sheet-metal/sheet-metal.js";
import tab from "../../core/sheet-metal/tab.js";
import flange from "../../core/sheet-metal/flange.js";
import { testRect } from "../helpers/profiles.js";
import { viewerFaceIndex } from "../helpers/sheet-metal-fixtures.js";
import { BuildError } from "../../common/build-error.js";
import { FileExport } from "../../io/file-export.js";
import { FlatLayers } from "../../io/drawing/flat-layers.js";
import { FlatPatterns } from "../../features/sheet-metal/flat-pattern-service.js";
import { FlatPatternViews } from "../../features/sheet-metal/flat-pattern-view.js";
import { FlatPattern } from "../../oc/sheet-metal/flat-pattern.js";
import { flatPatternOutput } from "../../features/sheet-metal/flat-pattern-output.js";
import { defineProvider, ProviderArgsError, type ProviderContext } from "../../sdk/provider.js";
import { Providers } from "../../sdk/provider-registry.js";
import { defineOutput, Output, OutputRefusal, UnknownOutputError, type OutputSpec } from "../../sdk/output.js";
import { Outputs } from "../../sdk/output-registry.js";
import { FeatureNamespaces } from "../../sdk/feature-namespaces.js";

/** A rendered box, in a scene of its own. */
function renderBox(depth: number): Scene {
  const scene = getSceneManager().startScene();
  sketch("xy", () => {
    testRect(40, 20);
  });
  extrude(depth);
  render();
  return scene;
}

/** The L of the flat export tests: a tab 50 × 40, a flange 30 high on its short edge. */
function renderL(): Scene {
  sheetMetal(2);
  const base = tab(sketch("xy", () => { testRect(50, 40); })) as any;
  flange(30, base.endEdges(0));
  return render();
}

type Answer = { objects: number; unit: string; args: unknown };

/** A provider that counts its computes. */
function counting(id: string, args?: (raw: unknown) => unknown) {
  const compute = vi.fn(({ scene, unit }: ProviderContext, read: unknown): Answer => ({ objects: scene.getAllSceneObjects().length, unit, args: read }));
  const provider = defineProvider<unknown, Answer>({ id, compute, ...(args ? { args } : {}) });
  return { provider, compute };
}

/** An output that writes what it was given as JSON, one file. */
function echo(id: string, from: ReturnType<typeof counting>["provider"], extra: Partial<OutputSpec<any, any>> = {}) {
  const write = vi.fn((data: unknown, options: unknown, format: string, context: { args: unknown; baseName: string; unit: string }) => ({
    files: [{ fileName: `${context.baseName}.${format}`, data: JSON.stringify({ data, options, args: context.args, unit: context.unit }), mime: 'application/json' }],
    warnings: ['a note', ''],
    info: { written: 1 },
  }));
  const output = defineOutput<any, any>({ id, title: 'Echo', formats: ['json', 'txt'], from, write, ...extra });
  return { output, write };
}

describe("outputs", () => {
  setupOC();

  // The registries are the process's: every provider and output a test registers goes when it ends.
  const unregisters: (() => void)[] = [];
  function registered<T extends { id: string }>(item: T): T {
    unregisters.push(item instanceof Output ? Outputs.register(item) : Providers.register(item as any));
    return item;
  }

  afterEach(() => {
    while (unregisters.length > 0) {
      unregisters.pop()!();
    }
    vi.restoreAllMocks();
  });

  it("refuses a spec that cannot work, naming the field", () => {
    const { provider } = counting("test-define");
    const write = () => ({ files: [] });
    const base = { id: 'test-out', title: 'Test', formats: ['json'], from: provider, write };
    expect(() => defineOutput(null as any)).toThrow(/describes the output/);
    expect(() => defineOutput({ ...base, id: 'two words' })).toThrow("'id' must be a name without spaces");
    expect(() => defineOutput({ ...base, formt: ['json'] } as any)).toThrow("output 'test-out': 'formt' is not a field of an output");
    expect(() => defineOutput({ ...base, title: ' ' })).toThrow("'title' must be the words a dialog calls it");
    expect(() => defineOutput({ ...base, formats: [] })).toThrow("'formats' must list the formats it writes");
    expect(() => defineOutput({ ...base, formats: ['DXF'] })).toThrow("'formats' must list the formats it writes");
    expect(() => defineOutput({ ...base, from: { id: 'x' } as any })).toThrow("'from' must be the provider it writes from");
    expect(() => defineOutput({ ...base, write: undefined as any })).toThrow("'write' must be a function");
    expect(() => defineOutput({ ...base, scenes: ['sheet'] as any })).toThrow("'scenes' must list one or both of part, assembly");
    expect(() => defineOutput({ ...base, options: { page: { type: 'number', formats: ['svg'] } } })).toThrow("option 'page': 'formats' must list some of the output's formats (json)");
    expect(() => defineOutput({ ...base, options: { face: { picker: 'face' } } })).toThrow("option 'face' is a picker");
    expect(() => defineOutput({ ...base, options: { depth: { type: 'length', colour: 3 } as any } })).toThrow(/unknown field 'colour'/);
    expect(() => defineOutput({ ...base, options: { layers: { type: 'layer-table', table: { defaults: [{ kind: 'cut' }], labels: {} } } as any } }))
      .toThrow("option 'layers': 'table' must be a layer table");
  });

  it("takes input with input: true, and may then leave 'from' out; refuses an output with neither, and an input that is not true", () => {
    const { provider } = counting("test-input-define");
    const write = () => ({ files: [] });
    const base = { id: 'test-in', title: 'Test', formats: ['json'], write };
    expect(() => defineOutput(base as any)).toThrow("output 'test-in': 'from' must be the provider it writes from, as defineProvider({ id, compute }) makes it; only an output with input: true may leave it out");
    expect(() => defineOutput({ ...base, input: 'yes' } as any)).toThrow("output 'test-in': 'input' must be true, to take the data a request hands it, or left out");
    expect(() => defineOutput({ ...base, input: false } as any)).toThrow("'input' must be true");
    expect(() => defineOutput({ ...base, from: { id: 'x' }, input: true } as any)).toThrow("'from' must be the provider it writes from");

    const alone = defineOutput({ ...base, input: true });
    expect(alone.from).toBeNull();
    expect(alone.takesInput).toBe(true);
    expect(alone.snapshot()).toEqual({ id: 'test-in', title: 'Test', formats: ['json'], input: true, options: {}, scenes: ['part', 'assembly'] });
    const both = defineOutput({ ...base, from: provider, input: true });
    expect(both.snapshot()).toMatchObject({ from: 'test-input-define', input: true });
    const plain = defineOutput({ ...base, from: provider });
    expect(plain.takesInput).toBe(false);
    expect('input' in plain.snapshot()).toBe(false);
  });

  it("lists every output as plain data, by id: typed-in options as a feature's snapshot lists them, a layer table as its rows", () => {
    const { provider } = counting("test-list");
    registered(provider);
    const table = { defaults: [{ kind: 'cut', name: 'CUT', color: 1, lineType: 'continuous' as const, export: true }], labels: { cut: 'Cut line' } };
    registered(echo('test-b', provider, {
      description: 'Writes it twice.',
      scenes: ['assembly'],
      options: {
        twice: { type: 'boolean', description: 'Write it twice.' },
        gap: { type: 'length', default: 2, min: 0, formats: ['txt'] },
        layers: { type: 'layer-table', table, label: 'Layers' },
      },
    }).output);
    registered(echo('test-a', provider).output);

    const listed = Outputs.list().filter(output => output.id.startsWith('test-'));
    expect(listed.map(output => output.id)).toEqual(['test-a', 'test-b']);
    expect(JSON.parse(JSON.stringify(listed))).toEqual(listed);
    expect(listed[0]).toEqual({ id: 'test-a', title: 'Echo', formats: ['json', 'txt'], from: 'test-list', options: {}, scenes: ['part', 'assembly'] });
    expect(listed[1]).toEqual({
      id: 'test-b',
      title: 'Echo',
      description: 'Writes it twice.',
      formats: ['json', 'txt'],
      from: 'test-list',
      scenes: ['assembly'],
      options: {
        twice: { type: 'boolean', description: 'Write it twice.', default: false, label: 'Twice' },
        gap: { type: 'length', default: 2, min: 0, label: 'Gap', formats: ['txt'] },
        layers: {
          type: 'layer-table',
          label: 'Layers',
          rows: [{ kind: 'cut', name: 'CUT', color: 1, lineType: 'continuous', export: true, label: 'Cut line' }],
          lineTypes: ['continuous', 'dashed', 'chain'],
        },
      },
    });
    // The rows a listing gives are a table again, for the CLI's --layer.
    expect(FlatLayers.tableOf((listed[1].options.layers as any).rows)).toEqual(table);
  });

  it("refuses a second output under an id already taken; the same one again is harmless", () => {
    const { provider } = counting("test-taken");
    const first = echo('test-taken', provider).output;
    registered(first);
    expect(() => Outputs.register(first)).not.toThrow();
    expect(() => Outputs.register(echo('test-taken', provider).output)).toThrow('An output "test-taken" is registered already');
  });

  it("runs an output from its provider's answer: the arguments read, the provider asked once per scene and arguments, the options as the request set them", () => {
    const { provider, compute } = counting("test-run");
    registered(provider);
    const { output, write } = echo('test-run', provider, {
      args: raw => ({ n: (raw as { n?: number } | undefined)?.n ?? 1 }),
      query: args => ({ size: (args as { n: number }).n * 10 }),
      options: { twice: { type: 'boolean' }, gap: { type: 'length', default: 2 } },
    });
    registered(output);
    const scene = renderBox(10);

    const first = Outputs.run(scene, 'mm', 'test-run', { format: 'json', args: { n: 3 }, options: { twice: true, gap: null }, baseName: 'box' });
    expect(first.files).toHaveLength(1);
    expect(first.files[0]).toMatchObject({ fileName: 'box.json', mime: 'application/json' });
    expect(JSON.parse(first.files[0].data as string)).toEqual({
      data: { objects: scene.getAllSceneObjects().length, unit: 'mm', args: { size: 30 } },
      options: { twice: true },
      args: { n: 3 },
      unit: 'mm',
    });
    expect(first.warnings).toEqual(['a note']);
    expect(first.info).toEqual({ written: 1 });
    expect(write.mock.calls[0][2]).toBe('json');
    expect(write.mock.calls[0][3]).toMatchObject({ scene, unit: 'mm', baseName: 'box' });

    // The same arguments again, in another format: the provider's answer is the one it gave.
    Outputs.run(scene, 'mm', 'test-run', { format: 'txt', args: { n: 3 }, baseName: 'box' });
    expect(compute).toHaveBeenCalledTimes(1);
    Outputs.run(scene, 'mm', 'test-run', { format: 'txt', args: { n: 4 }, baseName: 'box' });
    expect(compute).toHaveBeenCalledTimes(2);
    // A new render computes again.
    Outputs.run(renderBox(12), 'mm', 'test-run', { format: 'txt', args: { n: 3 }, baseName: 'box' });
    expect(compute).toHaveBeenCalledTimes(3);
  });

  it("hands an output that takes input the request's input as context.input, fresh for every run; one without a provider gets no data", () => {
    const { provider, compute } = counting("test-input-run");
    registered(provider);
    const alone = vi.fn((data: unknown, _options: unknown, format: string, context: { input?: unknown; baseName: string }) => ({
      files: [{ fileName: `${context.baseName}-cuts.${format}`, data: JSON.stringify({ data: data ?? null, input: context.input ?? null }), mime: 'text/csv' }],
    }));
    registered(defineOutput({ id: 'test-cut-list', title: 'Cut list', formats: ['csv'], input: true, write: alone }));
    const { output: both, write: bothWrite } = echo('test-input-both', provider, { input: true });
    registered(both);
    const scene = renderBox(10);

    const first = Outputs.run(scene, 'mm', 'test-cut-list', { format: 'csv', input: { rows: [['Shelf', 600, 2]] }, baseName: 'desk' });
    expect(first.files[0].fileName).toBe('desk-cuts.csv');
    expect(JSON.parse(first.files[0].data as string)).toEqual({ data: null, input: { rows: [['Shelf', 600, 2]] } });
    expect(alone.mock.calls[0][0]).toBeUndefined();
    expect(alone.mock.calls[0][3]).toMatchObject({ scene, unit: 'mm', baseName: 'desk', input: { rows: [['Shelf', 600, 2]] } });
    // Another input writes another file: nothing is kept by the input.
    const second = Outputs.run(scene, 'mm', 'test-cut-list', { format: 'csv', input: { rows: [['Top', 800, 1]] }, baseName: 'desk' });
    expect(JSON.parse(second.files[0].data as string).input).toEqual({ rows: [['Top', 800, 1]] });
    // Without one, input is undefined.
    Outputs.run(scene, 'mm', 'test-cut-list', { format: 'csv', baseName: 'desk' });
    expect(alone.mock.calls[2][3].input).toBeUndefined();

    // With a provider as well: its answer, asked once whatever the input, and the input beside it.
    Outputs.run(scene, 'mm', 'test-input-both', { format: 'json', input: [1], baseName: 'b' });
    Outputs.run(scene, 'mm', 'test-input-both', { format: 'json', input: [2], baseName: 'b' });
    expect(compute).toHaveBeenCalledTimes(1);
    expect(bothWrite.mock.calls.map(call => (call[3] as { input?: unknown }).input)).toEqual([[1], [2]]);
    expect(bothWrite.mock.calls[1][0]).toEqual({ objects: scene.getAllSceneObjects().length, unit: 'mm', args: undefined });
  });

  it("refuses an input for an output that takes none, as a 400, before it writes", () => {
    const { provider } = counting("test-no-input");
    registered(provider);
    const { output, write } = echo('test-no-input', provider);
    registered(output);
    const scene = renderBox(10);
    expect(() => Outputs.run(scene, 'mm', 'test-no-input', { format: 'json', input: { rows: [] }, baseName: 'b' })).toThrow(expect.objectContaining({
      name: 'OutputRefusal', status: 400, message: 'Echo (test-no-input) takes no input: only an output that declares input: true reads the data a request hands it.',
    }));
    expect(write).not.toHaveBeenCalled();
    expect(getSceneManager().runOutput(scene, 'test-no-input', { format: 'json', input: null, baseName: 'b' })).toMatchObject({ ok: false, status: 400 });
  });

  it("refuses an unknown id with the ids there are, a format the output does not write, and a scene it does not write from", () => {
    const { provider } = counting("test-refuse");
    registered(provider);
    registered(echo('test-refuse', provider, { scenes: ['assembly'] }).output);
    registered(echo('test-refuse-part', provider).output);
    const scene = renderBox(10);

    const unknown = (() => { try { Outputs.run(scene, 'mm', 'test-nothing', { format: 'json', baseName: 'b' }); } catch (error) { return error; } })();
    expect(unknown).toBeInstanceOf(UnknownOutputError);
    expect((unknown as UnknownOutputError).name).toBe('UnknownOutputError');
    expect((unknown as UnknownOutputError).known).toEqual(expect.arrayContaining(['flat-pattern', 'test-refuse', 'test-refuse-part']));
    expect((unknown as Error).message).toMatch(/^No output "test-nothing"\. The outputs are: .*flat-pattern/);

    const refusal = (format: string, id = 'test-refuse-part') => {
      try {
        Outputs.run(scene, 'mm', id, { format, baseName: 'b' });
      } catch (error) {
        return error as OutputRefusal;
      }
      throw new Error('not refused');
    };
    expect(refusal('dxf')).toMatchObject({ name: 'OutputRefusal', status: 400, message: 'Echo (test-refuse-part) is written as JSON or TXT: format must be "json" or "txt".' });
    expect(refusal('json', 'test-refuse')).toMatchObject({ status: 422, message: 'Echo (test-refuse) is written from an assembly, not from a part.' });
  });

  it("refuses options it does not have, a value its declaration refuses, an option for another format, and a layer table that cannot be used", () => {
    const { provider } = counting("test-options");
    registered(provider);
    const { output, write } = echo('test-options', provider, {
      options: {
        twice: { type: 'boolean' },
        gap: { type: 'length', min: 0, formats: ['txt'] },
        layers: { type: 'layer-table', table: FlatLayers.TABLE },
      },
    });
    registered(output);
    const scene = renderBox(10);
    const run = (format: string, options: unknown) => () => Outputs.run(scene, 'mm', 'test-options', { format, options, baseName: 'b' });

    expect(run('json', [1])).toThrow('options must be an object of test-options\'s options by name.');
    expect(run('json', { twise: true })).toThrow('test-options has no option "twise": its options are twice, gap, layers.');
    expect(run('json', { twice: 'yes' })).toThrow("test-options: 'twice' must be true or false, got 'yes'");
    expect(run('json', { gap: 1 })).toThrow('gap applies to TXT only, not to JSON.');
    expect(run('txt', { gap: -1 })).toThrow("test-options: 'gap' must be at least 0, got -1");
    expect(run('json', { layers: { etch: { color: 3 } } })).toThrow('layers: Unknown kind of line "etch": the rows are outer, inner, bend-up, bend-down, bend-extent.');
    expect(write).not.toHaveBeenCalled();
    expect(() => run('txt', { twice: false, gap: 0, layers: { outer: { color: 6 } } })()).not.toThrow();
    expect(write.mock.calls[0][1]).toEqual({ twice: false, gap: 0, layers: { outer: { color: 6 } } });
  });

  it("passes the provider's refusal of the arguments on as a 400, keeping the parts it names, and what the engine refuses to build as a 422", () => {
    const { provider } = counting("test-args", raw => {
      if (raw !== undefined) {
        throw new ProviderArgsError('No part "Lid".', { cause: Object.assign(new Error('No part "Lid".'), { parts: ['Tray'] }) });
      }
      return raw;
    });
    registered(provider);
    registered(echo('test-args', provider).output);
    registered(echo('test-build', provider, { write: () => { throw new BuildError('Nothing to export.', 'Pick a solid.'); } }).output);
    const scene = renderBox(10);

    let refused: unknown;
    try {
      Outputs.run(scene, 'mm', 'test-args', { format: 'json', args: { part: 'Lid' }, baseName: 'b' });
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(OutputRefusal);
    expect(refused).toMatchObject({ status: 400, message: 'No part "Lid".', details: { parts: ['Tray'] } });
    expect(() => Outputs.run(scene, 'mm', 'test-build', { format: 'json', baseName: 'b' })).toThrow(expect.objectContaining({ name: 'OutputRefusal', status: 422, message: 'Nothing to export.\nHint: Pick a solid.' }));
  });

  it("refuses an answer with no file, or a file without a name, a content or a media type", () => {
    const { provider } = counting("test-files");
    registered(provider);
    registered(echo('test-none', provider, { write: () => ({ files: [] }) }).output);
    registered(echo('test-nameless', provider, { write: () => ({ files: [{ fileName: '', data: 'x', mime: 'text/plain' }] }) }).output);
    const scene = renderBox(10);
    expect(() => Outputs.run(scene, 'mm', 'test-none', { format: 'json', baseName: 'b' })).toThrow('Output "test-none" wrote no file');
    expect(() => Outputs.run(scene, 'mm', 'test-nameless', { format: 'json', baseName: 'b' })).toThrow('wrote a file without a name, a content or a media type');
  });

  it("SceneManager.runOutput answers with the files, or with why: an unknown id is a 400 naming the outputs there are", () => {
    const { provider } = counting("test-manager");
    registered(provider);
    registered(echo('test-manager', provider).output);
    const scene = renderBox(10);
    const manager = getSceneManager();

    expect(manager.outputs().map(output => output.id)).toEqual(expect.arrayContaining(['flat-pattern', 'test-manager']));
    const written = manager.runOutput(scene, 'test-manager', { format: 'txt', baseName: 'box' });
    expect(written).toMatchObject({ ok: true, files: [{ fileName: 'box.txt' }], warnings: ['a note'], info: { written: 1 } });
    const inches = manager.runOutput(scene, 'test-manager', { format: 'txt', baseName: 'box', unit: 'in' });
    expect(JSON.parse((inches as any).files[0].data).unit).toBe('in');

    const unknown = manager.runOutput(scene, 'test-nothing', { format: 'txt', baseName: 'box' });
    expect(unknown).toMatchObject({ ok: false, status: 400, details: { outputs: expect.arrayContaining(['flat-pattern', 'test-manager']) } });
    expect(manager.runOutput(scene, 'test-manager', { format: 'dxf', baseName: 'box' })).toEqual({
      ok: false, status: 400, reason: 'Echo (test-manager) is written as JSON or TXT: format must be "json" or "txt".',
    });
  });
});

describe("a package's outputs", () => {
  setupOC();

  const evaluating = new AsyncLocalStorage<string | null>();
  /** Run `body` as the evaluation of a module `owner` owns, as the server's scene host tells it. */
  function as<T>(owner: string | null, body: () => T): T {
    FeatureNamespaces.use(() => evaluating.getStore() ?? null);
    return evaluating.run(owner, body);
  }

  const unregisters: (() => void)[] = [];
  afterEach(() => {
    while (unregisters.length > 0) {
      unregisters.pop()!();
    }
    FeatureNamespaces.use(null);
    vi.restoreAllMocks();
  });

  it("is keyed by the package whose module is evaluating, lists its package, and writes from its provider's key", () => {
    const { provider } = as("@acme/nest", () => counting("sheets"));
    const { output } = as("@acme/nest", () => echo("sheets-json", provider));
    expect(output.id).toBe("@acme/nest:sheets-json");
    expect(output.plainId).toBe("sheets-json");
    expect(output.packageName).toBe("@acme/nest");
    unregisters.push(Providers.register(provider), Outputs.register(output));

    const listed = Outputs.list().find(entry => entry.id === "@acme/nest:sheets-json");
    expect(listed).toMatchObject({ id: "@acme/nest:sheets-json", from: "@acme/nest:sheets", package: "@acme/nest" });
    expect(Outputs.list().find(entry => entry.id === "flat-pattern")).not.toHaveProperty("package");

    const scene = renderBox(10);
    expect(getSceneManager().runOutput(scene, "@acme/nest:sheets-json", { format: "json", baseName: "box" })).toMatchObject({ ok: true, files: [{ fileName: "box.json" }] });
  });

  it("keys one of no package by the package the host registers it as", () => {
    const { provider } = counting("test-own-sheets");
    const { output } = echo("test-own-json", provider);
    unregisters.push(Providers.register(provider, "@acme/own"), Outputs.register(output, "@acme/own"));
    expect(Outputs.get("@acme/own:test-own-json")).toBe(output);
    expect(output.snapshot()).toMatchObject({ id: "@acme/own:test-own-json", from: "@acme/own:test-own-sheets", package: "@acme/own" });
    const theirs = as("@acme/nest", () => echo("test-theirs", provider).output);
    expect(() => Outputs.register(theirs, "@acme/own")).toThrow('Output "@acme/nest:test-theirs" belongs to @acme/nest, not to @acme/own.');
  });

  it("takes the first one's place when the same package defines it again; a plain id is still refused", () => {
    const { provider } = as("@acme/nest", () => counting("sheets"));
    unregisters.push(Providers.register(provider));
    const first = as("@acme/nest", () => echo("sheets-json", provider).output);
    const second = as("@acme/nest", () => echo("sheets-json", provider).output);
    const unregisterFirst = Outputs.register(first);
    unregisters.push(Outputs.register(second));
    expect(Outputs.get("@acme/nest:sheets-json")).toBe(second);
    unregisterFirst();
    expect(Outputs.get("@acme/nest:sheets-json")).toBe(second);

    const plain = counting("test-plain-out").provider;
    unregisters.push(Outputs.register(echo("test-plain-out", plain).output));
    expect(() => Outputs.register(echo("test-plain-out", plain).output)).toThrow('An output "test-plain-out" is registered already');
  });

  it("is one registry for every copy of the kernel, and takes a provider another copy made as its source", async () => {
    // @ts-expect-error the query makes it another module to the module runner: a second copy, which TypeScript has no declarations for
    const registryCopy = await import("../../sdk/output-registry.js?second-copy") as typeof import("../../sdk/output-registry.js");
    // @ts-expect-error the query makes it another module to the module runner: a second copy, which TypeScript has no declarations for
    const providerCopy = await import("../../sdk/provider.js?second-copy") as typeof import("../../sdk/provider.js");
    // @ts-expect-error the query makes it another module to the module runner: a second copy, which TypeScript has no declarations for
    const outputCopy = await import("../../sdk/output.js?second-copy") as typeof import("../../sdk/output.js");
    const provider = as("@acme/nest", () => providerCopy.defineProvider({ id: "sheets", compute: () => ({ sheets: 2 }) }));
    const output = as("@acme/nest", () => outputCopy.defineOutput({
      id: "sheets-json", title: "Sheets", formats: ["json"], from: provider,
      write: (data: unknown, _options: unknown, _format: string, { baseName }: { baseName: string }) => ({ files: [{ fileName: `${baseName}.json`, data: JSON.stringify(data), mime: "application/json" }] }),
    }));
    expect(Output.is(output)).toBe(true);
    expect(output).not.toBeInstanceOf(Output);
    unregisters.push(Providers.register(provider), registryCopy.Outputs.register(output));
    expect(Outputs.get("@acme/nest:sheets-json")).toBe(output);
    const scene = renderBox(10);
    const written = getSceneManager().runOutput(scene, "@acme/nest:sheets-json", { format: "json", baseName: "box" });
    expect(written).toMatchObject({ ok: true, files: [{ fileName: "box.json", data: '{"sheets":2}' }] });
  });
});

describe("the flat-pattern output", () => {
  setupOC();

  afterEach(() => {
    vi.restoreAllMocks();
    FlatPattern.clearCache();
  });

  it("is listed with its formats, the scenes it writes from and its options: the layer table, bendLines and the SVG page", () => {
    const listed = getSceneManager().outputs().find(output => output.id === 'flat-pattern');
    expect(listed).toEqual({
      id: 'flat-pattern',
      title: 'Flat pattern',
      description: expect.any(String),
      formats: ['dxf', 'svg'],
      from: 'flat-patterns',
      scenes: ['part', 'assembly'],
      options: {
        layers: {
          type: 'layer-table',
          label: 'Layers',
          description: expect.any(String),
          rows: FlatLayers.DEFAULTS.map(row => ({ ...row, label: FlatLayers.LABELS[row.kind] })),
          lineTypes: ['continuous', 'dashed', 'chain'],
        },
        bendLines: { type: 'boolean', default: true, label: 'Bend lines', description: expect.any(String) },
        strokeWidth: { type: 'number', default: 0.25, min: 0, suffix: 'mm', label: 'Stroke width', description: expect.any(String), formats: ['svg'] },
        margin: { type: 'number', default: 5, min: 0, suffix: 'mm', label: 'Margin', description: expect.any(String), formats: ['svg'] },
      },
    });
    expect(FlatLayers.tableOf((listed!.options.layers as any).rows)).toEqual(FlatLayers.TABLE);
  });

  it("writes the file FileExport.exportFlat writes, from the flat-patterns provider's answer the pane already asked for", () => {
    const scene = renderL();
    const manager = getSceneManager();
    const views = vi.spyOn(FlatPatternViews, 'of');
    manager.flatPatterns(scene);
    expect(views).toHaveBeenCalledTimes(1);

    const [part] = FlatPatterns.of(scene);
    for (const format of ['dxf', 'svg'] as const) {
      const outcome = manager.runOutput(scene, flatPatternOutput.id, { format, baseName: 'model' });
      const expected = FileExport.exportFlat(part.pattern!, { format, unit: 'mm', layers: {} }, `model-flat.${format}`);
      expect(outcome).toEqual({
        ok: true,
        files: [{ fileName: `model-flat.${format}`, data: expected.data, mime: format === 'dxf' ? 'image/vnd.dxf' : 'image/svg+xml' }],
        warnings: expected.warnings ?? [],
        info: { part: part.label },
      });
      // The same file exportFlatPattern writes.
      expect((manager.exportFlatPattern(scene, { format, baseName: 'model' }) as { data: string }).data).toBe(expected.data);
    }
    // Every run asked the provider for the faces the pane asked for: answered from its cache.
    expect(views).toHaveBeenCalledTimes(1);
  });

  it("takes the part, the face on the bench, the layer table and the SVG page as exportFlatPattern takes them", () => {
    const scene = renderL();
    const manager = getSceneManager();
    const [part] = FlatPatterns.of(scene);
    const run = (request: { format: 'dxf' | 'svg'; args?: unknown; options?: unknown }) =>
      (manager.runOutput(scene, 'flat-pattern', { ...request, baseName: 'model' }) as { files: { data: string }[] }).files[0].data;
    const old = (request: Record<string, unknown>) =>
      (manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model', ...request } as any) as { data: string }).data;

    expect(run({ format: 'dxf', args: { part: part.label } })).toBe(old({ part: part.label }));
    expect(run({ format: 'dxf', args: { part: ` ${part.solid.id} ` } })).toBe(old({}));
    const layers = { outer: { name: 'CUT', color: 6 }, 'bend-extent': { export: true } };
    expect(run({ format: 'dxf', options: { layers } })).toBe(old({ layers }));
    expect(run({ format: 'svg', options: { strokeWidth: 0.5, margin: 0 } }))
      .toBe((manager.exportFlatPattern(scene, { format: 'svg', baseName: 'model', svg: { strokeWidth: 0.5, margin: 0 } }) as { data: string }).data);
    // The tab's top face on the bench: the blank turned over, as exportFlatPattern turns it.
    const top = { face: viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]) };
    expect(run({ format: 'dxf', args: { fixed: top } })).toBe(old({ fixed: top }));
    expect(run({ format: 'dxf', args: { fixed: top } })).not.toBe(old({}));
  });

  it("bendLines over the layer table: false leaves both bend lines out, true writes them where the table left them out", () => {
    const scene = renderL();
    const manager = getSceneManager();
    const dxf = (options: unknown) => (manager.runOutput(scene, 'flat-pattern', { format: 'dxf', options, baseName: 'model' }) as { files: { data: string }[] }).files[0].data;
    const bendLayers = (text: string) => ['BEND_UP', 'BEND_DOWN'].filter(layer => text.split(/\r?\n/).some((line, i, all) => line === layer && all[i - 1]?.trim() === '8'));

    expect(bendLayers(dxf({}))).toEqual(['BEND_UP']);
    expect(bendLayers(dxf({ bendLines: false }))).toEqual([]);
    const off = { 'bend-up': { export: false }, 'bend-down': { export: false } };
    expect(bendLayers(dxf({ layers: off }))).toEqual([]);
    expect(dxf({ layers: off, bendLines: true })).toBe(dxf({}));
    expect(FlatLayers.withBendLines({ 'bend-up': { color: 3 } }, false)).toEqual({ 'bend-up': { color: 3, export: false }, 'bend-down': { export: false } });
  });

  it("refuses arguments and options it cannot use, and a scene with no sheet metal part, an assembly's too", () => {
    const scene = renderL();
    const manager = getSceneManager();
    const refusal = (request: { format: string; args?: unknown; options?: unknown }, on = scene) => {
      const outcome = manager.runOutput(on, 'flat-pattern', { ...request, baseName: 'model' });
      return outcome.ok === false ? { status: outcome.status, reason: outcome.reason, ...(outcome.details ? { details: outcome.details } : {}) } : null;
    };
    expect(refusal({ format: 'step' })).toEqual({ status: 400, reason: 'Flat pattern (flat-pattern) is written as DXF or SVG: format must be "dxf" or "svg".' });
    expect(refusal({ format: 'dxf', args: { part: '' } })).toEqual({ status: 400, reason: 'part must be a sheet metal part\'s shape id or name.' });
    expect(refusal({ format: 'dxf', args: { face: 3 } })).toEqual({
      status: 400, reason: 'face is not an argument of flat-pattern: it takes part (a sheet metal part\'s shape id or name), fixed (the face on the bench) and slabs (true to unfold a plain flat plate too).',
    });
    expect(refusal({ format: 'dxf', args: { fixed: [{ face: 4 }] } })).toEqual({ status: 400, reason: 'fixed: a face is { part, face } or { statement, wall, side }.' });
    expect(refusal({ format: 'dxf', args: { part: 'Lid' } })).toEqual({ status: 400, reason: expect.stringMatching(/^No sheet metal part "Lid"\. The parts are: /), details: { parts: [expect.any(String)] } });
    expect(refusal({ format: 'dxf', args: { fixed: { face: 400 } } })).toMatchObject({ status: 400, reason: expect.stringMatching(/^Face 400 is not a face of /) });
    expect(refusal({ format: 'dxf', options: { strokeWidth: 0.5 } })).toEqual({ status: 400, reason: 'strokeWidth applies to SVG only, not to DXF.' });
    expect(refusal({ format: 'svg', options: { strokeWidth: 0 } })).toEqual({ status: 400, reason: 'strokeWidth must be a number of millimetres greater than 0.' });
    expect(refusal({ format: 'dxf', options: { layers: { outer: { lineType: 'dotted' } } } })).toEqual({
      status: 400, reason: 'layers: Outer outline: the line type is one of continuous, dashed, chain; got dotted.',
    });
    expect(refusal({ format: 'dxf' }, renderBox(5))).toEqual({ status: 400, reason: 'This model has no sheet metal part to unfold.' });

    const assembly = getSceneManager().startAssemblyScene();
    render();
    // An assembly writes its sheet metal parts' flats (lib/tests/features/sheet-metal/assembly-flats.test.ts); this one has none.
    expect(refusal({ format: 'dxf' }, assembly)).toEqual({ status: 400, reason: 'This model has no sheet metal part to unfold.' });
  });
});
