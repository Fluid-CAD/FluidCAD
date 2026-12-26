import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { Command } from 'commander';
import {
  FLAT_PATTERN_OUTPUT,
  MAX_INPUT_BYTES,
  flatPatternListing,
  formatOutputList,
  olderFlatBody,
  optionValue,
  outputExportBody,
  outputOptions,
  readOutputFlags,
  readOutputInput,
} from '../lib/export-outputs.js';
import { registerExportCommand } from '../commands/export.js';
import { FlatLayers } from '../../lib/dist/io/drawing/flat-layers.js';
import '../../lib/dist/features/sheet-metal/flat-pattern-output.js';
import '../../lib/dist/features/sheet-metal/flat-manifest-output.js';
import { Outputs } from '../../lib/dist/sdk/output-registry.js';

// `fluidcad export <format> --output <id>` (WP 3.7): the flags as the
// request `POST /api/export` takes, read against the outputs the engine
// lists, `--flat` as `--output flat-pattern`, the older flat body for a
// server that predates outputs, and `--list-outputs`. The commands run
// against a fake server that lists the engine's own outputs.

/** What `GET /api/outputs` sends: the engine's own listing. */
const LISTED = () => JSON.parse(JSON.stringify(Outputs.list()));

/** The flat pattern as the engine lists it. */
const FLAT = () => LISTED().find((output: any) => output.id === FLAT_PATTERN_OUTPUT);

/** The engine's reader of a `--layer`, over a listed table's rows. */
const parseLayer = (text: string, rows: any[]) => FlatLayers.parseOption(text, FlatLayers.tableOf(rows));

/** A second output, as a package might register one: another format, and options of every kind. */
const OBJECT_LIST = {
  id: '@acme/stock:object-list',
  title: 'Object list',
  formats: ['json'],
  from: '@acme/stock:objects',
  scenes: ['part', 'assembly'],
  options: {
    verbose: { type: 'boolean', label: 'Verbose' },
    count: { type: 'integer', label: 'Count', default: 1 },
    gap: { type: 'length', label: 'Gap', suffix: 'mm' },
    sort: { type: 'select', label: 'Sort', options: [{ value: 'name', label: 'By name' }, { value: 2, label: 'Two' }] },
    tags: { type: 'select', multiple: true, label: 'Tags', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
    note: { type: 'text', label: 'Note' },
  },
};

/** An output that takes input and writes from it alone, as Kerf's cut list does: what its page computed. */
const CUT_LIST = {
  id: '@fluidcad/kerf:quote',
  title: 'Cut list (CSV)',
  formats: ['csv'],
  input: true,
  scenes: ['part', 'assembly'],
  options: {},
};

describe('readOutputFlags', () => {
  it('--input names the file of data an output that takes input writes from, read later', () => {
    expect(readOutputFlags({ output: CUT_LIST.id, input: 'quote.json' }, 'csv', [{ key: 'input', flag: '--input' }])).toMatchObject({ output: CUT_LIST.id, inputPath: 'quote.json' });
    expect(readOutputFlags({ output: CUT_LIST.id }, 'csv')).not.toHaveProperty('inputPath');
    expect(() => readOutputFlags({ output: CUT_LIST.id, input: ' ' }, 'csv')).toThrow('--input needs a JSON file: the data an output that takes input writes from, e.g. --input quote.json.');
  });

  it('--flat names the flat pattern, as --output flat-pattern does, and the two together are one', () => {
    const flat = readOutputFlags({ flat: true }, 'dxf');
    expect(flat).toEqual({ output: 'flat-pattern', format: 'dxf', layers: [], settings: [], manifest: false, slabs: false });
    expect(readOutputFlags({ output: 'flat-pattern' }, 'dxf')).toEqual(flat);
    expect(readOutputFlags({ output: ' flat-pattern ', flat: true }, 'dxf')).toEqual(flat);
    expect(() => readOutputFlags({ flat: true, output: 'nest' }, 'dxf')).toThrow('--flat is --output flat-pattern: give one of them, not --output nest as well.');
    expect(() => readOutputFlags({ output: '  ' }, 'dxf')).toThrow(/--output needs the id of an output/);
  });

  it('--manifest asks for the manifest beside the flat patterns, and goes with them only', () => {
    expect(readOutputFlags({ flat: true, manifest: true }, 'svg', [{ key: 'manifest', flag: '--manifest' }])).toMatchObject({ output: 'flat-pattern', manifest: true });
    expect(readOutputFlags({ output: 'flat-pattern', manifest: true }, 'dxf')).toMatchObject({ manifest: true });
    expect(() => readOutputFlags({ output: 'flat-manifest', manifest: true }, 'json')).toThrow(
      '--manifest writes the flat patterns\' manifest beside their files: it goes with --flat (--output flat-pattern). For the manifest alone: fluidcad export json --output flat-manifest.',
    );
  });

  it('--slabs asks for the plain slabs too, and goes with the flat pattern and its manifest only', () => {
    expect(readOutputFlags({ flat: true, slabs: true }, 'dxf', [{ key: 'slabs', flag: '--slabs' }])).toMatchObject({ output: 'flat-pattern', slabs: true });
    expect(readOutputFlags({ output: 'flat-manifest', slabs: true }, 'json')).toMatchObject({ output: 'flat-manifest', slabs: true });
    expect(() => readOutputFlags({ output: '@acme/stock:object-list', slabs: true }, 'json')).toThrow(
      '--slabs unfolds plain flat plates as well as sheet metal parts: it goes with --flat (--output flat-pattern) or --output flat-manifest.',
    );
  });

  it('keeps the --layer changes in order, and reads --bend-lines, an SVG\'s page and every --option with the flag it came from', () => {
    const flags = readOutputFlags({
      flat: true,
      layer: ['bend-up=color:5', 'outer=name:CUT'],
      bendLines: ' OFF ',
      strokeWidth: '0.5',
      margin: '0',
      option: ['note=a = b', 'count=3'],
    }, 'svg');
    expect(flags.layers).toEqual(['bend-up=color:5', 'outer=name:CUT']);
    expect(flags.settings).toEqual([
      { name: 'bendLines', value: false, flag: '--bend-lines' },
      { name: 'strokeWidth', value: 0.5, flag: '--stroke-width' },
      { name: 'margin', value: 0, flag: '--margin' },
      { name: 'note', text: 'a = b', flag: '--option note=a = b' },
      { name: 'count', text: '3', flag: '--option count=3' },
    ]);
  });

  it('refuses what does not read, before anything is spawned', () => {
    expect(() => readOutputFlags({ flat: true, bendLines: 'maybe' }, 'dxf')).toThrow('Invalid --bend-lines "maybe". Expected on or off.');
    expect(() => readOutputFlags({ flat: true, strokeWidth: '0' }, 'svg')).toThrow(/Invalid --stroke-width "0"/);
    expect(() => readOutputFlags({ flat: true, margin: '-1' }, 'svg')).toThrow(/Invalid --margin "-1"/);
    expect(() => readOutputFlags({ output: 'x', option: ['verbose'] }, 'json')).toThrow('--option verbose: give it as name=value, e.g. --option bendLines=off.');
    expect(() => readOutputFlags({ output: 'x', option: ['=on'] }, 'json')).toThrow(/give it as name=value/);
  });

  it('refuses the flags of a view, a selection or a mesh, in words for --flat and for --output', () => {
    expect(() => readOutputFlags({ flat: true }, 'dxf', [{ key: 'plane', flag: '--plane' }]))
      .toThrow(/^--plane does not apply to --flat: a flat pattern is not a view on a plane/);
    expect(() => readOutputFlags({ flat: true }, 'dxf', [{ key: 'hiddenLines', flag: '--hidden-lines' }, { key: 'shapes', flag: '--shapes' }]))
      .toThrow(/^--hidden-lines, --shapes do not apply to --flat/);
    expect(() => readOutputFlags({ output: 'x' }, 'step', [{ key: 'colors', flag: '--no-colors' }, { key: 'configuration', flag: '--configuration' }]))
      .toThrow(/^--no-colors, --configuration do not apply to --output: an output writes what it writes/);
    // The page flags are an SVG's: on a PNG `--margin` is its own, in pixels.
    expect(() => readOutputFlags({ output: 'x' }, 'png', [{ key: 'margin', flag: '--margin' }])).toThrow(/^--margin does not apply to --output/);
    const allowed = ['project', 'entry', 'out', 'port', 'timeout', 'output', 'option', 'flat', 'layer', 'bendLines', 'strokeWidth', 'margin']
      .map((key) => ({ key, flag: `--${key}` }));
    expect(() => readOutputFlags({ flat: true }, 'svg', allowed)).not.toThrow();
  });
});

describe('outputOptions — the flags read against the listed output', () => {
  it('sends the --layer changes as the layer table, merged by kind, and --bend-lines as bendLines', () => {
    const flags = readOutputFlags({
      flat: true,
      layer: ['bend-up=color:5,linetype:dashed', 'outer=name:CUT,color:6', 'bend-up=export:off', 'bend-extent=export:on'],
      bendLines: 'off',
    }, 'dxf');
    expect(outputOptions(flags, FLAT(), parseLayer)).toEqual({
      layers: {
        'bend-up': { color: 5, lineType: 'dashed', export: false },
        outer: { name: 'CUT', color: 6 },
        'bend-extent': { export: true },
      },
      bendLines: false,
    });
  });

  it('--option sets the same options by name, in any case or with dashes, as the output declares them', () => {
    const spelled = (opts: object, format = 'svg') => outputOptions(readOutputFlags({ flat: true, ...opts }, format), FLAT(), parseLayer);
    expect(spelled({ option: ['bendLines=off'] })).toEqual(spelled({ bendLines: 'off' }));
    expect(spelled({ option: ['bend-lines=no'] })).toEqual({ bendLines: false });
    expect(spelled({ option: ['strokeWidth=0.5', 'Margin=2'] })).toEqual(spelled({ strokeWidth: '0.5', margin: '2' }));
    // The output's order, whatever the order given.
    expect(Object.keys(spelled({ option: ['margin=2', 'bendLines=on'], layer: ['outer=color:6'] }))).toEqual(['layers', 'bendLines', 'margin']);
  });

  it('reads --layer in the engine\'s words, against the listed table', () => {
    const flags = readOutputFlags({ flat: true, layer: ['etch=color:3'] }, 'dxf');
    expect(() => outputOptions(flags, FLAT(), parseLayer)).toThrow(/unknown kind of line "etch"/);
    expect(() => outputOptions(readOutputFlags({ flat: true, layer: ['outer=color:0'] }, 'dxf'), FLAT(), parseLayer)).toThrow(/whole number from 1 to 255/);
    // A table the engine lists with a kind of its own takes it.
    const etched = FLAT();
    etched.options.layers.rows.push({ kind: 'etch', name: 'ETCH', color: 3, lineType: 'continuous', export: true, label: 'Etch' });
    expect(outputOptions(flags, etched, parseLayer)).toEqual({ layers: { etch: { color: 3 } } });
  });

  it('refuses an option the output does not have, one set twice, and --layer on an output with no table', () => {
    expect(() => outputOptions(readOutputFlags({ flat: true, option: ['shade=on'] }, 'dxf'), FLAT(), parseLayer))
      .toThrow('flat-pattern has no option "shade" (--option shade=on): its options are layers, bendLines, strokeWidth, margin.');
    expect(() => outputOptions(readOutputFlags({ flat: true, bendLines: 'on', option: ['bendLines=off'] }, 'dxf'), FLAT(), parseLayer))
      .toThrow('bendLines is set twice: by --bend-lines and by --option bendLines=off.');
    expect(() => outputOptions(readOutputFlags({ flat: true, option: ['layers={}'] }, 'dxf'), FLAT(), parseLayer))
      .toThrow(/layers is a layer table: change its rows with --layer kind=changes/);
    expect(() => outputOptions(readOutputFlags({ output: OBJECT_LIST.id, layer: ['outer=color:6'] }, 'json'), OBJECT_LIST, parseLayer))
      .toThrow(`${OBJECT_LIST.id} has no layer table: --layer does not apply to it.`);
    expect(() => outputOptions(readOutputFlags({ output: 'bare', option: ['a=1'] }, 'json'), { id: 'bare', options: {} }, parseLayer))
      .toThrow('bare has no option "a" (--option a=1): it takes none.');
  });
});

describe('optionValue — an --option as its type takes it', () => {
  const spec = OBJECT_LIST.options;

  it('reads numbers, whole numbers, on/off, a choice by value or label, a list of choices and text', () => {
    expect(optionValue('count', spec.count, ' 3 ')).toBe(3);
    expect(optionValue('gap', spec.gap, '2.5')).toBe(2.5);
    expect(optionValue('verbose', spec.verbose, 'YES')).toBe(true);
    expect(optionValue('verbose', spec.verbose, 'off')).toBe(false);
    expect(optionValue('sort', spec.sort, 'name')).toBe('name');
    expect(optionValue('sort', spec.sort, '2')).toBe(2);
    expect(optionValue('sort', spec.sort, 'two')).toBe(2);
    expect(optionValue('tags', spec.tags, 'a, B')).toEqual(['a', 'b']);
    expect(optionValue('note', spec.note, ' as typed ')).toBe(' as typed ');
  });

  it('refuses a value its type cannot take, naming the flag', () => {
    expect(() => optionValue('count', spec.count, '2.5')).toThrow('Invalid --option count=2.5: count is a whole number.');
    expect(() => optionValue('gap', spec.gap, 'wide')).toThrow('Invalid --option gap=wide: gap is a number of mm.');
    expect(() => optionValue('gap', spec.gap, '')).toThrow(/gap is a number/);
    expect(() => optionValue('verbose', spec.verbose, 'maybe')).toThrow('Invalid --option verbose=maybe: verbose is on or off.');
    expect(() => optionValue('sort', spec.sort, 'size')).toThrow('Invalid --option sort=size: sort is one of name, 2.');
  });
});

describe('the request bodies', () => {
  it('an output export is { output, format, args, options, input }, the empty ones left out', () => {
    expect(outputExportBody('flat-pattern', 'dxf', { bendLines: false }, { part: 's1' }))
      .toEqual({ output: 'flat-pattern', format: 'dxf', args: { part: 's1' }, options: { bendLines: false } });
    expect(outputExportBody('flat-pattern', 'dxf', {}, {})).toEqual({ output: 'flat-pattern', format: 'dxf' });
    expect(outputExportBody(CUT_LIST.id, 'csv', {}, undefined, { rows: [] })).toEqual({ output: CUT_LIST.id, format: 'csv', input: { rows: [] } });
    expect(outputExportBody(CUT_LIST.id, 'csv', {}, undefined, null)).toEqual({ output: CUT_LIST.id, format: 'csv', input: null });
  });

  it('an --input file is any JSON of at most 1 MiB once written as JSON; text that is no JSON, or longer, is refused naming the file', () => {
    expect(readOutputInput('{ "rows": [["Shelf", 600, 2]] }\n', 'quote.json')).toEqual({ rows: [['Shelf', 600, 2]] });
    expect(readOutputInput('[1, 2]', 'q.json')).toEqual([1, 2]);
    expect(() => readOutputInput('rows: 1', 'quote.json')).toThrow(/^--input quote\.json is not JSON: /);
    // Spaces the file holds do not count: the input is measured as it is sent.
    expect(readOutputInput(`${' '.repeat(MAX_INPUT_BYTES)}"a"`, 'wide.json')).toBe('a');
    expect(() => readOutputInput(JSON.stringify('x'.repeat(MAX_INPUT_BYTES)), 'big.json'))
      .toThrow(`--input big.json is ${MAX_INPUT_BYTES + 2} bytes as JSON: an output's input is at most ${MAX_INPUT_BYTES} bytes (1 MiB).`);
  });

  it('the older flat body is what the CLI sent before outputs: bendLines folded into the layer table', () => {
    expect(olderFlatBody('dxf', {})).toEqual({ format: 'dxf', flat: true });
    expect(olderFlatBody('dxf', { layers: { 'bend-up': { color: 3 } }, bendLines: true })).toEqual({
      format: 'dxf', flat: true, layers: { 'bend-up': { color: 3, export: true }, 'bend-down': { export: true } },
    });
    expect(olderFlatBody('svg', { bendLines: false, strokeWidth: 0.5, margin: 0 })).toEqual({
      format: 'svg', flat: true, layers: { 'bend-up': { export: false }, 'bend-down': { export: false } }, strokeWidth: 0.5, margin: 0,
    });
  });

  it('the flat pattern the CLI knows without asking has the options the engine lists, of the same types', () => {
    const known = flatPatternListing(FLAT().options.layers.rows, [...FlatLayers.LINE_TYPES]);
    const listed = FLAT();
    expect(known.formats).toEqual(listed.formats);
    expect(Object.keys(known.options)).toEqual(Object.keys(listed.options));
    for (const [name, option] of Object.entries(known.options) as [string, any][]) {
      expect(option.type, name).toBe(listed.options[name].type);
      expect(option.formats, name).toEqual(listed.options[name].formats);
    }
    expect(known.options.layers.rows).toEqual(listed.options.layers.rows);
  });
});

describe('formatOutputList — --list-outputs', () => {
  it('lists each output with its formats, what it writes from and its options, with the flags that set them', () => {
    const text = formatOutputList(LISTED());
    expect(text).toBe([
      '2 outputs:',
      '',
      '  flat-manifest  Flat pattern manifest',
      '    The flat pattern files as a JSON list: each part\'s file, quantity, material, properties, thickness, size and origin',
      '    Formats: json. Written from a part or an assembly.',
      '    Options:',
      '      files  Flat pattern files: one of dxf, svg, default dxf.',
      '',
      '  flat-pattern  Flat pattern',
      '    A sheet metal part unfolded: its outline, cut-outs and bend lines, each on its own layer',
      '    Formats: dxf, svg. Written from a part or an assembly.',
      '    Options:',
      '      layers       Layers: a layer table of outer, inner, bend-up, bend-down, bend-extent. Also --layer kind=changes.',
      '      bendLines    Bend lines: on or off, default on. Also --bend-lines on|off.',
      '      strokeWidth  Stroke width: a number in mm, default 0.25, SVG only. Also --stroke-width <mm>.',
      '      margin       Margin: a number in mm, default 5, SVG only. Also --margin <mm>.',
      '',
      'Write one with: fluidcad export <format> --output <id> [--option name=value ...] [--input <file.json>]',
    ].join('\n'));
  });

  it('says an output takes input, and when it writes from nothing else', () => {
    expect(formatOutputList([CUT_LIST])).toContain([
      '  @fluidcad/kerf:quote  Cut list (CSV)',
      '    Formats: csv. Written from a part or an assembly.',
      '    Takes input, all it writes from: --input <file.json>, the data a workspace\'s page hands it.',
    ].join('\n'));
    expect(formatOutputList([{ ...OBJECT_LIST, input: true }])).toContain('    Takes input: --input <file.json>, the data a workspace\'s page hands it.');
    expect(formatOutputList([OBJECT_LIST])).not.toContain('Takes input');
  });

  it('keeps to the outputs of a format when given one', () => {
    const both = [...LISTED(), OBJECT_LIST];
    expect(formatOutputList(both, 'json')).toMatch(/^2 outputs that write JSON:\n\n {2}flat-manifest {2}Flat pattern manifest\n/);
    expect(formatOutputList(both, 'json')).toMatch(/\n {2}@acme\/stock:object-list {2}Object list\n {4}Formats: json\. Written from a part or an assembly\./);
    expect(formatOutputList(both, 'json')).toContain('sort     Sort: one of name, 2.');
    expect(formatOutputList(both, 'json')).toContain('tags     Tags: some of a, b.');
    expect(formatOutputList(both, 'step')).toBe('No output writes STEP.');
    expect(formatOutputList([])).toBe('The engine lists no outputs.');
  });
});

// The commands, run against a fake server on --port: what they ask for and
// what they post.

type Served = { outputs: 'listed' | 'page' | 'none'; extra?: object[]; parts?: { shapeId: string; label: string; quantity?: number }[]; omit?: string[]; slabs?: { shapeId: string; label: string; slab: true; quantity?: number; error: { reason: string; message: string } | null }[] };

/** A part's label as the engine writes it in a file name. */
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

let server: http.Server;
let port = 0;
let served: Served;
let requests: { method: string; url: string; body: any }[];
let dir: string;
let logged: string[];
let failed: string[];

beforeEach(async () => {
  served = { outputs: 'listed' };
  requests = [];
  logged = [];
  failed = [];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-export-outputs-'));
  vi.spyOn(console, 'log').mockImplementation((text: string) => { logged.push(String(text)); });
  vi.spyOn(console, 'error').mockImplementation((text: string) => { failed.push(String(text)); });
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(process, 'exit').mockImplementation(((code: number) => { throw new Error(`exit ${code}`); }) as never);
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const url = req.url ?? '';
      requests.push({ method: req.method ?? '', url, body: text ? JSON.parse(text) : null });
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url === '/api/health') {
        json(200, { ok: true });
      } else if (url === '/api/scene/summary') {
        json(200, { file: '/ws/tray.part.js', objects: [] });
      } else if (url === '/api/outputs') {
        if (served.outputs === 'page') {
          // A server from before outputs answers an unknown path with its page.
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end('<!doctype html><html></html>');
        } else {
          const listed = [...LISTED(), ...(served.extra ?? [])].filter((output: any) => !(served.omit ?? []).includes(output.id));
          json(200, { outputs: served.outputs === 'none' ? [] : listed });
        }
      } else if (url === '/api/flat-pattern') {
        json(200, { parts: served.parts ?? [{ shapeId: 's1', label: 'Tray' }] });
      } else if (url === '/api/flat-pattern?slabs=true') {
        // With slabs asked for, the plain plates and the bodies that are none are listed too.
        json(200, { parts: [...(served.parts ?? [{ shapeId: 's1', label: 'Tray' }]), ...(served.slabs ?? [])] });
      } else if (url === '/api/export' && req.method === 'POST') {
        const body = JSON.parse(text);
        const parts: { shapeId: string; label: string; quantity?: number }[] = [
          ...(served.parts ?? [{ shapeId: 's1', label: 'Tray' }]),
          ...(body.args?.slabs === true ? (served.slabs ?? []).filter((part) => part.error === null) : []),
        ];
        if (body.output === 'flat-manifest') {
          // The engine names each part's file as its flat pattern export does.
          const rows = parts.map((part) => ({ part: part.label, file: `tray-${slug(part.label)}-flat.${body.options?.files ?? 'dxf'}`, quantity: part.quantity ?? 1 }));
          res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': 'attachment; filename="tray-flat-manifest.json"' });
          res.end(`${JSON.stringify({ unit: 'mm', parts: rows }, null, 2)}\n`);
          return;
        }
        const label = parts.length > 1 ? parts.find((part) => part.shapeId === body.args?.part)?.label : undefined;
        const name = body.output === OBJECT_LIST.id ? 'tray-objects.json' : label ? `tray-${slug(label)}-flat.${body.format}` : `tray-flat.${body.format}`;
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"` });
        res.end(`file of ${JSON.stringify(body)}`);
      } else {
        json(404, { error: 'not found' });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  port = (server.address() as { port: number }).port;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});

/** `fluidcad export …` against the fake server; resolves when it is done, rejects on `exit 1`. */
async function run(...args: string[]): Promise<void> {
  const program = new Command();
  registerExportCommand(program);
  await program.parseAsync(['node', 'fluidcad', 'export', ...args], { from: 'node' });
}

/** The bodies posted to `/api/export`. */
function exports(): any[] {
  return requests.filter((r) => r.url === '/api/export').map((r) => r.body);
}

describe('fluidcad export dxf / svg --flat and --output flat-pattern', () => {
  it('send the same request: the output, the part, the --layer changes and --bend-lines as bendLines', async () => {
    const layers = ['--layer', 'bend-up=color:5,linetype:dashed', '--layer', 'outer=name:CUT,color:6'];
    await run('dxf', '--flat', ...layers, '--bend-lines', 'off', '-p', String(port), '-o', path.join(dir, 'a.dxf'));
    await run('dxf', '--output', 'flat-pattern', ...layers, '--bend-lines', 'off', '-p', String(port), '-o', path.join(dir, 'b.dxf'));
    await run('dxf', '--output', 'flat-pattern', ...layers, '--option', 'bendLines=off', '-p', String(port), '-o', path.join(dir, 'c.dxf'));
    const [flat, output, option] = exports();
    expect(flat).toEqual({
      output: 'flat-pattern',
      format: 'dxf',
      args: { part: 's1' },
      options: { layers: { 'bend-up': { color: 5, lineType: 'dashed' }, outer: { name: 'CUT', color: 6 } }, bendLines: false },
    });
    expect(output).toEqual(flat);
    expect(option).toEqual(flat);
    expect(fs.readFileSync(path.join(dir, 'a.dxf'), 'utf8')).toBe(fs.readFileSync(path.join(dir, 'b.dxf'), 'utf8'));
    expect(failed).toEqual([]);
  });

  it('an SVG\'s --stroke-width and --margin are the output\'s options of those names', async () => {
    await run('svg', '--flat', '--stroke-width', '0.5', '--margin', '2', '-p', String(port), '-o', path.join(dir, 'a.svg'));
    await run('svg', '--output', 'flat-pattern', '--option', 'strokeWidth=0.5', '--option', 'margin=2', '-p', String(port), '-o', path.join(dir, 'b.svg'));
    const [flat, output] = exports();
    expect(flat).toEqual({ output: 'flat-pattern', format: 'svg', args: { part: 's1' }, options: { strokeWidth: 0.5, margin: 2 } });
    expect(output).toEqual(flat);
  });

  it('writes every part, one request each, and takes the export command\'s flags before the format too', async () => {
    served.parts = [{ shapeId: 's1', label: 'L bracket' }, { shapeId: 's2', label: 'U channel' }];
    await run('-p', String(port), 'dxf', '--flat', '-o', path.join(dir, 'parts.dxf'));
    expect(exports()).toEqual([
      { output: 'flat-pattern', format: 'dxf', args: { part: 's1' } },
      { output: 'flat-pattern', format: 'dxf', args: { part: 's2' } },
    ]);
  });

  it('--manifest: every part\'s flat, then the manifest naming the files written, with -o renamed and without', async () => {
    served.parts = [{ shapeId: 's1', label: 'tray', quantity: 2 }, { shapeId: 's2', label: 'tray (Long)', quantity: 1 }];
    await run('dxf', '--flat', '--manifest', '-p', String(port), '-o', path.join(dir, 'rig.dxf'));
    expect(exports()).toEqual([
      { output: 'flat-pattern', format: 'dxf', args: { part: 's1' } },
      { output: 'flat-pattern', format: 'dxf', args: { part: 's2' } },
      { output: 'flat-manifest', format: 'json', options: { files: 'dxf' } },
    ]);
    expect(fs.readdirSync(dir).sort()).toEqual(['rig-manifest.json', 'rig-tray-long.dxf', 'rig-tray.dxf']);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'rig-manifest.json'), 'utf8'));
    expect(manifest.parts).toEqual([
      { part: 'tray', file: 'rig-tray.dxf', quantity: 2 },
      { part: 'tray (Long)', file: 'rig-tray-long.dxf', quantity: 1 },
    ]);
    const size = (name: string) => fs.statSync(path.join(dir, name)).size;
    expect(logged).toEqual([
      `Wrote ${path.join(dir, 'rig-tray.dxf')} (${size('rig-tray.dxf')} bytes, flat pattern of tray, quantity 2)`,
      `Wrote ${path.join(dir, 'rig-tray-long.dxf')} (${size('rig-tray-long.dxf')} bytes, flat pattern of tray (Long), quantity 1)`,
      `Wrote ${path.join(dir, 'rig-manifest.json')} (${size('rig-manifest.json')} bytes, manifest of 2 parts)`,
    ]);

    // Without -o the engine's names, in the current directory: the manifest's files are those.
    const here = fs.mkdtempSync(path.join(dir, 'cwd-'));
    vi.spyOn(process, 'cwd').mockReturnValue(here);
    await run('svg', '--flat', '--manifest', '-p', String(port));
    expect(exports()[5]).toEqual({ output: 'flat-manifest', format: 'json', options: { files: 'svg' } });
    expect(fs.readdirSync(here).sort()).toEqual(['tray-flat-manifest.json', 'tray-tray-flat.svg', 'tray-tray-long-flat.svg']);
    expect(JSON.parse(fs.readFileSync(path.join(here, 'tray-flat-manifest.json'), 'utf8')).parts.map((row: any) => row.file))
      .toEqual(['tray-tray-flat.svg', 'tray-tray-long-flat.svg']);
    expect(failed).toEqual([]);
  });

  it('writes every part to a file of its own when an engine from before file names were told apart gives two the same, and the manifest names each', async () => {
    // Three bodies of one part, a part that is the same in a file name, and one whose name is a number the others would take.
    served.parts = ['Plates', 'Plates', 'plates', 'Plates 2'].map((label, at) => ({ shapeId: `s${at}`, label }));
    const partOf = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8').slice('file of '.length)).args.part;
    const rowsOf = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')).parts.map((row: any) => row.file);
    await run('svg', '--flat', '--manifest', '-p', String(port), '-o', path.join(dir, 'kit.svg'));
    const renamed = ['kit-plates.svg', 'kit-plates-3.svg', 'kit-plates-4.svg', 'kit-plates-2.svg'];
    expect(logged.slice(0, 4).map((text) => path.basename(text.split(' ')[1]))).toEqual(renamed);
    expect(renamed.map((name) => partOf(path.join(dir, name)))).toEqual(['s0', 's1', 's2', 's3']);
    expect(rowsOf(path.join(dir, 'kit-manifest.json'))).toEqual(renamed);

    const here = fs.mkdtempSync(path.join(dir, 'cwd-'));
    vi.spyOn(process, 'cwd').mockReturnValue(here);
    await run('dxf', '--flat', '--manifest', '-p', String(port));
    const named = ['tray-plates-flat.dxf', 'tray-plates-3-flat.dxf', 'tray-plates-4-flat.dxf', 'tray-plates-2-flat.dxf'];
    expect(fs.readdirSync(here).sort()).toEqual([...named, 'tray-flat-manifest.json'].sort());
    expect(named.map((name) => partOf(path.join(here, name)))).toEqual(['s0', 's1', 's2', 's3']);
    expect(rowsOf(path.join(here, 'tray-flat-manifest.json'))).toEqual(named);
    expect(failed).toEqual([]);
  });

  it('--manifest is refused without --flat, and against a server whose engine does not write it, before any export', async () => {
    await expect(run('dxf', '--plane', 'top', '--manifest', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe('--layer, --bend-lines, --manifest and --slabs are flat pattern options: add --flat (or --output flat-pattern).');
    served.omit = ['flat-manifest'];
    await expect(run('dxf', '--flat', '--manifest', '-p', String(port), '-o', path.join(dir, 'a.dxf'))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe(`The server on port ${port} does not write the flat patterns' manifest: its fluidcad predates it. Drop --manifest, or update fluidcad.`);
    served.outputs = 'page';
    await expect(run('dxf', '--flat', '--manifest', '-p', String(port), '-o', path.join(dir, 'a.dxf'))).rejects.toThrow('exit 1');
    expect(exports()).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('--slabs: asks for the slabs, sends it with every part and the manifest, and leaves the bodies that are no slab out with a note', async () => {
    const noSlab = { reason: 'not-a-slab', message: 'This body is not a flat sheet: it has no flat face.' };
    served.parts = [];
    served.slabs = [
      { shapeId: 'p1', label: 'side', slab: true, quantity: 2, error: null },
      { shapeId: 'p2', label: 'bolt', slab: true, quantity: 8, error: noSlab },
      { shapeId: 'p3', label: 'base', slab: true, quantity: 1, error: null },
    ];
    const notes = vi.mocked(process.stderr.write);
    await run('dxf', '--flat', '--slabs', '--manifest', '-p', String(port), '-o', path.join(dir, 'kit.dxf'));
    expect(requests.filter((r) => r.url.startsWith('/api/flat-pattern')).map((r) => r.url)).toEqual(['/api/flat-pattern?slabs=true']);
    expect(exports()).toEqual([
      { output: 'flat-pattern', format: 'dxf', args: { part: 'p1', slabs: true } },
      { output: 'flat-pattern', format: 'dxf', args: { part: 'p3', slabs: true } },
      { output: 'flat-manifest', format: 'json', args: { slabs: true }, options: { files: 'dxf' } },
    ]);
    expect(notes.mock.calls.map(([text]) => String(text))).toContain('Note: bolt is left out: This body is not a flat sheet: it has no flat face.\n');
    expect(fs.readdirSync(dir).sort()).toEqual(['kit-base.dxf', 'kit-manifest.json', 'kit-side.dxf']);
    // The manifest alone takes it too, as the output's argument.
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    await run('json', '--output', 'flat-manifest', '--slabs', '-p', String(port));
    expect(exports()[3]).toEqual({ output: 'flat-manifest', format: 'json', args: { slabs: true } });
    // Without --slabs nothing of it is sent.
    served.parts = [{ shapeId: 's1', label: 'Tray' }];
    await run('dxf', '--flat', '-p', String(port), '-o', path.join(dir, 'plain.dxf'));
    expect(requests.filter((r) => r.url.startsWith('/api/flat-pattern')).pop()!.url).toBe('/api/flat-pattern');
    expect(exports()[4]).toEqual({ output: 'flat-pattern', format: 'dxf', args: { part: 's1' } });
  });

  it('--slabs fails when no body is a flat sheet, saying why of each, and is refused where it does not apply, before any export', async () => {
    served.parts = [];
    served.slabs = [{ shapeId: 'p2', label: 'wedge', slab: true, error: { reason: 'not-a-slab', message: 'This body is not a flat sheet: a face is tilted.' } }];
    await expect(run('dxf', '--flat', '--slabs', '-p', String(port), '-o', path.join(dir, 'a.dxf'))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe('Export failed: no body of the model is a flat sheet.\nwedge: This body is not a flat sheet: a face is tilted.');
    served.slabs = [];
    await expect(run('dxf', '--flat', '--slabs', '-p', String(port), '-o', path.join(dir, 'a.dxf'))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe('The model has no sheet metal part and no solid to unfold as a plain slab.');
    await expect(run('dxf', '--plane', 'top', '--slabs', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe('--layer, --bend-lines, --manifest and --slabs are flat pattern options: add --flat (or --output flat-pattern).');
    await expect(run('--slabs', 'step', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toMatch(/^--slabs unfolds plain flat plates as flat patterns/);
    served.outputs = 'page';
    await expect(run('dxf', '--flat', '--slabs', '-p', String(port), '-o', path.join(dir, 'a.dxf'))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe(`The server on port ${port} does not unfold plain slabs: its fluidcad predates them. Drop --slabs, or update fluidcad.`);
    expect(exports()).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('against a server that predates outputs, --flat sends the older body: what the CLI sent before them', async () => {
    served.outputs = 'page';
    await run('dxf', '--flat', '--layer', 'bend-up=color:3', '--bend-lines', 'ON', '-p', String(port), '-o', path.join(dir, 'a.dxf'));
    await run('svg', '--output', 'flat-pattern', '--stroke-width', '0.5', '--margin', '0', '-p', String(port), '-o', path.join(dir, 'a.svg'));
    expect(exports()).toEqual([
      { format: 'dxf', flat: true, layers: { 'bend-up': { color: 3, export: true }, 'bend-down': { export: true } }, part: 's1' },
      { format: 'svg', flat: true, strokeWidth: 0.5, margin: 0, part: 's1' },
    ]);
    // So does a server whose project's engine lists none.
    served.outputs = 'none';
    await run('dxf', '--flat', '-p', String(port), '-o', path.join(dir, 'b.dxf'));
    expect(exports()[2]).toEqual({ format: 'dxf', flat: true, part: 's1' });
  });

  it('refuses, before any export, what the listing says is not there', async () => {
    await expect(run('dxf', '--output', 'nest', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe('No output "nest". The outputs are: flat-manifest, flat-pattern (fluidcad export --list-outputs).');
    await expect(run('step', '--output', 'flat-pattern', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe('Flat pattern (flat-pattern) is written as DXF or SVG: fluidcad export dxf --output flat-pattern.');
    await expect(run('dxf', '--flat', '--option', 'shade=on', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toMatch(/^flat-pattern has no option "shade"/);
    served.outputs = 'page';
    await expect(run('dxf', '--output', 'nest', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe(`The server on port ${port} predates outputs: it writes the flat pattern alone (--flat).`);
    expect(exports()).toEqual([]);
  });

  it('refuses --option without --output, and the flags of a view with --flat, before asking the server anything', async () => {
    await expect(run('dxf', '--plane', 'top', '--option', 'bendLines=off', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toMatch(/^--option sets an option of an output: add --output <id>/);
    await expect(run('dxf', '--flat', '--plane', 'top', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toMatch(/^--plane does not apply to --flat/);
    expect(requests).toEqual([]);
  });
});

describe('fluidcad export <format> --output <id> — another output', () => {
  it('writes an output in a format with no command of its own, its options read by type, the file named by the engine', async () => {
    served.extra = [OBJECT_LIST];
    // Without -o the file goes in the current directory.
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    await run('json', '--output', OBJECT_LIST.id, '--option', 'verbose=on', '--option', 'count=3', '--option', 'sort=Two', '--option', 'tags=a,b', '-p', String(port));
    expect(exports()).toEqual([{ output: OBJECT_LIST.id, format: 'json', options: { verbose: true, count: 3, sort: 2, tags: ['a', 'b'] } }]);
    expect(fs.readFileSync(path.join(dir, 'tray-objects.json'), 'utf8')).toMatch(/^file of /);
    expect(requests.some((r) => r.url === '/api/flat-pattern')).toBe(false);
  });

  it('--input hands an output that takes input the file\'s JSON, as a workspace\'s page does, and writes the file the engine names', async () => {
    served.extra = [CUT_LIST];
    const quote = path.join(dir, 'quote.json');
    fs.writeFileSync(quote, JSON.stringify({ unit: 'mm', rows: [['Shelf', 600, 2], ['Leg', 720, 4]] }, null, 2));
    const out = path.join(dir, 'cuts.csv');
    await run('csv', '--output', CUT_LIST.id, '--input', quote, '-o', out, '-p', String(port));
    expect(exports()).toEqual([{ output: CUT_LIST.id, format: 'csv', input: { unit: 'mm', rows: [['Shelf', 600, 2], ['Leg', 720, 4]] } }]);
    expect(fs.readFileSync(out, 'utf8')).toBe(`file of ${JSON.stringify(exports()[0])}`);
  });

  it('refuses --input for an output that takes none, without --output, and a file it cannot read, before any export', async () => {
    served.extra = [OBJECT_LIST];
    const quote = path.join(dir, 'quote.json');
    fs.writeFileSync(quote, '{"rows":[]}');
    await expect(run('json', '--output', OBJECT_LIST.id, '--input', quote, '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe(`Object list (${OBJECT_LIST.id}) takes no input: --input goes with an output that declares input: true (fluidcad export --list-outputs says which).`);
    await expect(run('dxf', '--flat', '--input', quote, '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe('Flat pattern (flat-pattern) takes no input: --input goes with an output that declares input: true (fluidcad export --list-outputs says which).');
    await expect(run('dxf', '--plane', 'top', '--input', quote, '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toMatch(/^--input hands an output that takes input its data: add --output <id>/);
    await expect(run('csv', '--input', quote, '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toMatch(/^No format "csv"/);
    const before = requests.length;
    await expect(run('csv', '--output', CUT_LIST.id, '--input', path.join(dir, 'missing.json'), '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toBe(`--input ${path.join(dir, 'missing.json')} cannot be read: there is no such file.`);
    fs.writeFileSync(quote, 'rows');
    await expect(run('csv', '--output', CUT_LIST.id, '--input', quote, '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toMatch(/is not JSON: /);
    // Read before anything is asked of the server.
    expect(requests.length).toBe(before);
    expect(exports()).toEqual([]);
  });

  it('refuses a format that names no command without --output, and --output without a format', async () => {
    await expect(run('json', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toMatch(/^No format "json": FluidCAD exports step, stl, dxf, svg and png/);
    await expect(run('--output', 'flat-pattern', '-p', String(port))).rejects.toThrow('exit 1');
    expect(failed.pop()).toMatch(/^--output needs a format first/);
  });
});

describe('fluidcad export --list-outputs', () => {
  it('prints what the engine lists, every output or those of the command\'s format', async () => {
    served.extra = [OBJECT_LIST];
    await run('--list-outputs', '-p', String(port));
    expect(logged).toEqual([formatOutputList([...LISTED(), OBJECT_LIST])]);
    await run('dxf', '--list-outputs', '-p', String(port));
    expect(logged[1]).toBe(formatOutputList(LISTED(), 'dxf'));
    await run('step', '--list-outputs', '-p', String(port));
    expect(logged[2]).toBe('No output writes STEP.');
    expect(exports()).toEqual([]);
  });

  it('says so for a server, or an engine, that predates outputs', async () => {
    served.outputs = 'page';
    await run('--list-outputs', '-p', String(port));
    expect(logged.pop()).toBe(`The server on port ${port} predates outputs: it writes the flat pattern alone, with --flat.`);
    served.outputs = 'none';
    await run('--list-outputs', '-p', String(port));
    expect(logged.pop()).toMatch(/^The engine lists no outputs: the project's fluidcad predates them\. --flat still writes the flat pattern\./);
  });
});

describe('the commands\' flags', () => {
  it('every format\'s command declares --output, --option and --list-outputs, and says what they do', () => {
    const program = new Command();
    registerExportCommand(program);
    const exportCommand = program.commands.find((c) => c.name() === 'export')!;
    expect(exportCommand.options.map((o) => o.long)).toEqual(expect.arrayContaining(['--list-outputs', '--output', '--option', '--project', '--port']));
    for (const name of ['step', 'stl', 'dxf', 'svg', 'png']) {
      const command = exportCommand.commands.find((c) => c.name() === name)!;
      expect(command.options.map((o) => o.long)).toEqual(expect.arrayContaining(['--output', '--option', '--list-outputs']));
    }
    let help = '';
    const dxf = exportCommand.commands.find((c) => c.name() === 'dxf')!;
    dxf.configureOutput({ writeOut: (text) => { help += text; } });
    dxf.outputHelp();
    expect(help).toContain('Outputs (--output):');
    expect(help).toContain('fluidcad export dxf --output flat-pattern --option bendLines=off');
    expect(help).toContain('--flat is --output flat-pattern.');
  });
});
