import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { DRAWING_PLANES, exportWarnings, flatManifestOutPath, flatOutPaths, isDrawingFile, manifestWithFiles, numberedFlatPath, parseDrawingOptions, parseSheetOptions, sheetOutPaths } from '../lib/export-drawing.js';
import { registerExportCommand } from '../commands/export.js';
import { STANDARD_PLANES, standardPlaneView } from '../../lib/dist/math/plane.js';

// `fluidcad export dxf` and `svg`: the plane flag and the request body it
// becomes, an SVG's page flags, the warnings header, and the commands' own
// surface.

describe('DRAWING_PLANES', () => {
  it('is the engine\'s twelve standard planes, each with the view the engine gives it', () => {
    expect(Object.keys(DRAWING_PLANES).sort()).toEqual([...STANDARD_PLANES].sort());
    for (const plane of STANDARD_PLANES) {
      expect(DRAWING_PLANES[plane as keyof typeof DRAWING_PLANES]).toBe(standardPlaneView(plane));
    }
  });
});

describe('parseDrawingOptions', () => {
  it('sends the plane as asked and names the view it shows', () => {
    expect(parseDrawingOptions({ plane: 'top' })).toEqual({ view: 'top', body: { plane: 'top' } });
    expect(parseDrawingOptions({ plane: 'xz' })).toEqual({ view: 'front', body: { plane: 'xz' } });
    expect(parseDrawingOptions({ plane: '-yz' })).toEqual({ view: 'left', body: { plane: '-yz' } });
    expect(parseDrawingOptions({ plane: ' Front ' })).toEqual({ view: 'front', body: { plane: 'front' } });
  });

  it('sends the edge flags only when they are set', () => {
    expect(parseDrawingOptions({ plane: 'top', hiddenLines: true }).body).toEqual({ plane: 'top', hiddenLines: true });
    expect(parseDrawingOptions({ plane: 'top', tangentEdges: true }).body).toEqual({ plane: 'top', tangentEdges: true });
    expect(parseDrawingOptions({ plane: 'top', hiddenLines: false, tangentEdges: undefined }).body).toEqual({ plane: 'top' });
  });

  it('requires the plane, and lists the planes when it is missing or unknown', () => {
    expect(() => parseDrawingOptions({})).toThrow(/--plane is required.*top, xy, bottom, -xy, front, xz, back, -xz, right, yz, left, -yz/);
    expect(() => parseDrawingOptions({ plane: '  ' })).toThrow(/--plane is required/);
    expect(() => parseDrawingOptions({ plane: 'iso' })).toThrow(/Invalid --plane "iso"\. Expected one of: top, xy/);
    // An inherited property name is not a plane.
    expect(() => parseDrawingOptions({ plane: 'constructor' })).toThrow(/Invalid --plane/);
  });
});

describe('parseDrawingOptions — an SVG\'s page', () => {
  it('sends the stroke width and margin as numbers of millimetres, only when given', () => {
    expect(parseDrawingOptions({ plane: 'top' }, 'svg')).toEqual({ view: 'top', body: { plane: 'top' } });
    expect(parseDrawingOptions({ plane: 'xz', strokeWidth: '0.5', margin: '0' }, 'svg'))
      .toEqual({ view: 'front', body: { plane: 'xz', strokeWidth: 0.5, margin: 0 } });
    expect(parseDrawingOptions({ plane: 'top', hiddenLines: true, margin: ' 2.5 ' }, 'svg').body)
      .toEqual({ plane: 'top', hiddenLines: true, margin: 2.5 });
  });

  it('refuses a stroke width that is not above zero and a margin below it, before anything is spawned', () => {
    for (const strokeWidth of ['0', '-1', 'thin', '', 'NaN', 'Infinity']) {
      expect(() => parseDrawingOptions({ plane: 'top', strokeWidth }, 'svg'))
        .toThrow(/Invalid --stroke-width ".*"\. Expected a number of millimetres greater than 0\./);
    }
    for (const margin of ['-1', 'wide', '', 'Infinity']) {
      expect(() => parseDrawingOptions({ plane: 'top', margin }, 'svg'))
        .toThrow(/Invalid --margin ".*"\. Expected a number of millimetres, 0 or more\./);
    }
  });

  it('still requires the plane', () => {
    expect(() => parseDrawingOptions({ strokeWidth: '0.5' }, 'svg')).toThrow(/--plane is required/);
  });

  it('leaves the page flags out of a DXF request: it has no page', () => {
    expect(parseDrawingOptions({ plane: 'top', strokeWidth: '0.5', margin: '2' }).body).toEqual({ plane: 'top' });
    expect(parseDrawingOptions({ plane: 'top', strokeWidth: '0.5' }, 'dxf').body).toEqual({ plane: 'top' });
  });
});

describe('exportWarnings', () => {
  const headers = (value?: string) => new Headers(value === undefined ? {} : { 'X-FluidCAD-Export-Warnings': value });

  it('reads the URI-encoded JSON list the server sends', () => {
    const warnings = ['2 curves were approximated by polylines.', 'größer — ünïcode'];
    expect(exportWarnings(headers(encodeURIComponent(JSON.stringify(warnings))))).toEqual(warnings);
  });

  it('is empty without the header, and for one that is not a list of strings', () => {
    expect(exportWarnings(headers())).toEqual([]);
    expect(exportWarnings(undefined)).toEqual([]);
    expect(exportWarnings(headers('%E0%A4%A'))).toEqual([]);
    expect(exportWarnings(headers(encodeURIComponent('{"a":1}')))).toEqual([]);
    expect(exportWarnings(headers(encodeURIComponent('["kept", 3, ""]')))).toEqual(['kept']);
  });
});

describe('fluidcad export dxf — the command', () => {
  function dxfCommand(): Command {
    const program = new Command();
    registerExportCommand(program);
    const exportCommand = program.commands.find((c) => c.name() === 'export')!;
    return exportCommand.commands.find((c) => c.name() === 'dxf')!;
  }

  it('sits beside step, stl and png', () => {
    const program = new Command();
    registerExportCommand(program);
    const exportCommand = program.commands.find((c) => c.name() === 'export')!;
    expect(exportCommand.commands.map((c) => c.name())).toEqual(['step', 'stl', 'dxf', 'svg', 'png']);
  });

  it('takes the plane, the edge flags, the selection and the configuration flags — and none of the mesh ones', () => {
    const flags = dxfCommand().options.map((o) => o.long);
    expect(flags).toEqual(expect.arrayContaining([
      '--plane', '--hidden-lines', '--tangent-edges', '--shapes', '--list-shapes',
      '--configuration', '--all-configurations', '--project', '--entry', '--out', '--port', '--timeout',
    ]));
    expect(flags).not.toContain('--resolution');
    expect(flags).not.toContain('--scale-to');
    expect(flags).not.toContain('--no-colors');
  });

  it('lists every plane with its view in the help', () => {
    let help = '';
    const command = dxfCommand();
    command.configureOutput({ writeOut: (text) => { help += text; } });
    command.outputHelp();
    for (const [view, axis] of [['top', 'xy'], ['bottom', '-xy'], ['front', 'xz'], ['back', '-xz'], ['right', 'yz'], ['left', '-yz']]) {
      expect(help).toMatch(new RegExp(`^  ${view}\\s+${axis}\\s`, 'm'));
    }
    expect(help).toContain('bracket-top.dxf');
  });
});

describe('fluidcad export svg — the command', () => {
  function svgCommand(): Command {
    const program = new Command();
    registerExportCommand(program);
    const exportCommand = program.commands.find((c) => c.name() === 'export')!;
    return exportCommand.commands.find((c) => c.name() === 'svg')!;
  }

  it('takes what dxf takes plus the page flags — and none of the mesh or screenshot ones', () => {
    const flags = svgCommand().options.map((o) => o.long);
    expect(flags).toEqual(expect.arrayContaining([
      '--plane', '--hidden-lines', '--tangent-edges', '--stroke-width', '--margin', '--shapes', '--list-shapes',
      '--configuration', '--all-configurations', '--project', '--entry', '--out', '--port', '--timeout',
    ]));
    expect(flags).not.toContain('--resolution');
    expect(flags).not.toContain('--scale-to');
    expect(flags).not.toContain('--no-colors');
    expect(flags).not.toContain('--width');
    expect(flags).not.toContain('--view');
    // The page flags have no default of their own: an absent flag leaves the page to the server.
    for (const flag of ['--stroke-width', '--margin']) {
      expect(svgCommand().options.find((o) => o.long === flag)!.defaultValue).toBeUndefined();
    }
  });

  it('lists every plane with its view, its own file names and what the page is, in the help', () => {
    let help = '';
    const command = svgCommand();
    command.configureOutput({ writeOut: (text) => { help += text; } });
    command.outputHelp();
    for (const [view, axis] of [['top', 'xy'], ['bottom', '-xy'], ['front', 'xz'], ['back', '-xz'], ['right', 'yz'], ['left', '-yz']]) {
      expect(help).toMatch(new RegExp(`^  ${view}\\s+${axis}\\s`, 'm'));
    }
    expect(help).toContain('bracket-top.svg');
    expect(help).not.toContain('.dxf');
    expect(help).toContain('millimetres on paper');
  });
});

// `--flat`: every sheet metal part's flat pattern, one file each (step 15).
// How its flags become the request is in export-outputs.test.ts: `--flat`
// is `--output flat-pattern`.

describe('flatOutPaths', () => {
  const files = [{ fileName: 'two-l-bracket-flat.dxf' }, { fileName: 'two-u-channel-flat.dxf' }];

  it('takes the server\'s names in the current directory', () => {
    expect(flatOutPaths(files, { outOption: undefined, modelSlug: 'two', extension: '.dxf', cwd: '/w' }))
      .toEqual(['/w/two-l-bracket-flat.dxf', '/w/two-u-channel-flat.dxf']);
  });

  it('with -o: its path for one part, its path minus the extension then -<part> for several', () => {
    expect(flatOutPaths([{ fileName: 'tray-flat.dxf' }], { outOption: '/out/cut.dxf', modelSlug: 'tray', extension: '.dxf' })).toEqual(['/out/cut.dxf']);
    expect(flatOutPaths(files, { outOption: '/out/parts.dxf', modelSlug: 'two', extension: '.dxf' }))
      .toEqual(['/out/parts-l-bracket.dxf', '/out/parts-u-channel.dxf']);
  });
});

describe('flatManifestOutPath and manifestWithFiles — --manifest', () => {
  it('takes the server\'s name in the current directory, or with -o its path minus the extension then -manifest.json', () => {
    expect(flatManifestOutPath('rig-flat-manifest.json', { outOption: undefined, extension: '.dxf', cwd: '/w' })).toBe('/w/rig-flat-manifest.json');
    expect(flatManifestOutPath('rig-flat-manifest.json', { outOption: '/out/parts.dxf', extension: '.dxf' })).toBe('/out/parts-manifest.json');
    expect(flatManifestOutPath('rig-flat-manifest.json', { outOption: '/out/parts', extension: '.svg' })).toBe('/out/parts-manifest.json');
  });

  it('names each part\'s file as written, from the manifest\'s directory, and keeps every other field', () => {
    const text = `${JSON.stringify({
      unit: 'mm',
      parts: [
        { part: 'tray', file: 'rig-tray-flat.dxf', quantity: 2, origin: [-1, 2] },
        { part: 'plate', file: 'rig-plate-flat.dxf', quantity: 1, origin: [10, 5] },
        { part: 'lid', file: 'rig-lid-flat.dxf', quantity: 1, origin: [0, 0] },
      ],
    }, null, 2)}\n`;
    const written = [{ part: 'tray', path: '/out/parts-tray.dxf' }, { part: 'plate', path: '/out/cut/parts-plate.dxf' }];
    const rewritten = manifestWithFiles(text, written, '/out/parts-manifest.json');
    expect(rewritten.endsWith('}\n')).toBe(true);
    expect(JSON.parse(rewritten)).toEqual({
      unit: 'mm',
      parts: [
        { part: 'tray', file: 'parts-tray.dxf', quantity: 2, origin: [-1, 2] },
        { part: 'plate', file: 'cut/parts-plate.dxf', quantity: 1, origin: [10, 5] },
        { part: 'lid', file: 'rig-lid-flat.dxf', quantity: 1, origin: [0, 0] },
      ],
    });
    // The server's names, written where they say: the text is as the server wrote it.
    const same = [{ part: 'tray', path: '/w/rig-tray-flat.dxf' }, { part: 'plate', path: '/w/rig-plate-flat.dxf' }, { part: 'lid', path: '/w/rig-lid-flat.dxf' }];
    expect(manifestWithFiles(text, same, '/w/rig-flat-manifest.json')).toBe(text);
  });
});

describe('parts that share a label or a file name', () => {
  it('the manifest\'s rows of one label take the files written for it in turn', () => {
    const text = JSON.stringify({ unit: 'mm', parts: ['Plates', 'Lid', 'Plates'].map((part, at) => ({ part, file: 'kit-plates-flat.svg', origin: [at, 0] })) });
    const written = [{ part: 'Plates', path: '/out/kit-plates.svg' }, { part: 'Lid', path: '/out/kit-lid.svg' }, { part: 'Plates', path: '/out/kit-plates-2.svg' }];
    expect(JSON.parse(manifestWithFiles(text, written, '/out/kit-manifest.json')).parts).toEqual([
      { part: 'Plates', file: 'kit-plates.svg', origin: [0, 0] },
      { part: 'Lid', file: 'kit-lid.svg', origin: [1, 0] },
      { part: 'Plates', file: 'kit-plates-2.svg', origin: [2, 0] },
    ]);
  });

  it('a path taken gets its number after the part\'s name, where the engine puts it', () => {
    expect(numberedFlatPath('/w/kit-plates-flat.dxf', 2, '.dxf')).toBe('/w/kit-plates-2-flat.dxf');
    expect(numberedFlatPath('/out/parts-plates.svg', 3, '.svg')).toBe('/out/parts-plates-3.svg');
  });
});

describe('fluidcad export dxf / svg --flat — the commands', () => {
  function command(name: 'dxf' | 'svg'): Command {
    const program = new Command();
    registerExportCommand(program);
    const exportCommand = program.commands.find((c) => c.name() === 'export')!;
    return exportCommand.commands.find((c) => c.name() === name)!;
  }

  it('takes --flat, a repeatable --layer and --bend-lines, and says what they do in the help', () => {
    for (const name of ['dxf', 'svg'] as const) {
      const flags = command(name).options.map((o) => o.long);
      expect(flags).toEqual(expect.arrayContaining(['--flat', '--manifest', '--layer', '--bend-lines']));
      const layer = command(name).parseOptions(['--layer', 'outer=color:6', '--layer', 'inner=color:6']);
      expect(layer.unknown).toEqual([]);
      let help = '';
      const cmd = command(name);
      cmd.configureOutput({ writeOut: (text) => { help += text; } });
      cmd.outputHelp();
      expect(help).toContain('Flat pattern (--flat)');
      expect(help).toContain(`<model>-<part>-flat.<ext>`);
      expect(help).toContain('--layer bend-up=color:5,linetype:dashed');
      expect(help).toContain('<model>-flat-manifest.json');
    }
  });
});

describe('the sheets of a drawing file', () => {
  it('knows a drawing file by its suffix', () => {
    expect(isDrawingFile('/ws/bracket.drawing.js')).toBe(true);
    expect(isDrawingFile('Bracket.DRAWING.JS')).toBe(true);
    expect(isDrawingFile('/ws/bracket.part.js')).toBe(false);
    expect(isDrawingFile('/ws/drawing.js')).toBe(false);
    expect(isDrawingFile(null)).toBe(false);
  });

  it('sends nothing for a plain export of every sheet', () => {
    expect(parseSheetOptions({})).toEqual({});
    // Flags commander leaves at false were not given.
    expect(parseSheetOptions({ hiddenLines: false, tangentEdges: false })).toEqual({});
  });

  it('sends the sheet as typed, a number or a name, with strict and the stroke width', () => {
    expect(parseSheetOptions({ sheet: '2' })).toEqual({ sheet: '2' });
    expect(parseSheetOptions({ sheet: ' 3 ' })).toEqual({ sheet: '3' });
    expect(parseSheetOptions({ sheet: 'Details' })).toEqual({ sheet: 'Details' });
    expect(parseSheetOptions({ sheet: 'Sheet 2', strict: true, strokeWidth: '0.35' })).toEqual({ sheet: 'Sheet 2', strict: true, strokeWidth: 0.35 });
    expect(() => parseSheetOptions({ sheet: '  ' })).toThrow('--sheet needs a sheet: its number, from 1, or its name.');
    expect(() => parseSheetOptions({ strokeWidth: '0' })).toThrow(/Invalid --stroke-width "0"/);
  });

  it('refuses the flags of a view on a plane, saying the views are set in the file', () => {
    expect(() => parseSheetOptions({ plane: 'top' }))
      .toThrow('--plane does not apply to a drawing file: its views are set in the file, and an export writes its sheets. A drawing file takes --sheet, --strict and --stroke-width.');
    expect(() => parseSheetOptions({ plane: 'top', hiddenLines: true, tangentEdges: true, margin: '2' }))
      .toThrow(/^--plane, --hidden-lines, --tangent-edges, --margin do not apply to a drawing file/);
    for (const [opts, flag] of [
      [{ shapes: ['1'] }, '--shapes'],
      [{ listShapes: true }, '--list-shapes'],
      [{ configuration: 'Wide' }, '--configuration'],
      [{ allConfigurations: true }, '--all-configurations'],
    ] as const) {
      expect(() => parseSheetOptions(opts)).toThrow(new RegExp(`^${flag} does not apply to a drawing file`));
    }
  });

  it('takes a DXF\'s sheets the same way, with --text-outlines for its text', () => {
    expect(parseSheetOptions({}, 'dxf')).toEqual({});
    expect(parseSheetOptions({ sheet: '1', strict: true }, 'dxf')).toEqual({ sheet: '1', strict: true });
    expect(parseSheetOptions({ textOutlines: true }, 'dxf')).toEqual({ text: 'outlines' });
    expect(parseSheetOptions({ sheet: 'Details', textOutlines: true }, 'dxf')).toEqual({ sheet: 'Details', text: 'outlines' });
    expect(() => parseSheetOptions({ plane: 'top' }, 'dxf'))
      .toThrow('--plane does not apply to a drawing file: its views are set in the file, and an export writes its sheets. A drawing file takes --sheet, --strict and --text-outlines.');
    // An SVG's text is always outlines; any other format has no sheets.
    expect(() => parseSheetOptions({ textOutlines: true })).toThrow('--text-outlines is a DXF option: the text of a sheet\'s SVG is always its letters\' outlines.');
    expect(() => parseSheetOptions({}, 'step')).toThrow('A drawing file\'s sheets are exported as SVG or DXF, not STEP: use fluidcad export svg or fluidcad export dxf.');
  });

  it('names one sheet after the file, and several by their numbers', () => {
    const cwd = '/work';
    expect(sheetOutPaths([{ fileName: 'bracket.svg', sheet: 1 }], { cwd })).toEqual(['/work/bracket.svg']);
    expect(sheetOutPaths([{ fileName: 'bracket-1.svg', sheet: 1 }, { fileName: 'bracket-2.svg', sheet: 2 }], { cwd }))
      .toEqual(['/work/bracket-1.svg', '/work/bracket-2.svg']);
  });

  it('with -o writes one sheet there, and several under its path minus the extension', () => {
    expect(sheetOutPaths([{ fileName: 'bracket-2.svg', sheet: 2 }], { outOption: '/out/details.svg' })).toEqual(['/out/details.svg']);
    expect(sheetOutPaths([{ fileName: 'bracket-1.svg', sheet: 1 }, { fileName: 'bracket-2.svg', sheet: 2 }], { outOption: '/out/plate.SVG' }))
      .toEqual(['/out/plate-1.svg', '/out/plate-2.svg']);
    expect(sheetOutPaths([{ fileName: 'a-1.svg', sheet: 1 }, { fileName: 'a-3.svg', sheet: 3 }], { outOption: '/out/plate' }))
      .toEqual(['/out/plate-1.svg', '/out/plate-3.svg']);
  });

  it('names a DXF\'s sheets with its own extension', () => {
    expect(sheetOutPaths([{ fileName: 'bracket.dxf', sheet: 1 }], { cwd: '/work', extension: '.dxf' })).toEqual(['/work/bracket.dxf']);
    expect(sheetOutPaths([{ fileName: 'bracket-1.dxf', sheet: 1 }, { fileName: 'bracket-2.dxf', sheet: 2 }], { outOption: '/out/plate.dxf', extension: '.dxf' }))
      .toEqual(['/out/plate-1.dxf', '/out/plate-2.dxf']);
    expect(sheetOutPaths([{ fileName: 'bracket-2.dxf', sheet: 2 }], { outOption: '/out/details.dxf', extension: '.dxf' })).toEqual(['/out/details.dxf']);
  });

  it('the svg and dxf commands take --sheet and --strict and say what a drawing file exports', () => {
    const program = new Command();
    registerExportCommand(program);
    const exportCommand = program.commands.find((command) => command.name() === 'export')!;
    for (const format of ['svg', 'dxf']) {
      const command = exportCommand.commands.find((candidate) => candidate.name() === format)!;
      const flags = command.options.map((option) => option.long);
      expect(flags).toContain('--sheet');
      expect(flags).toContain('--strict');
      expect(flags.includes('--text-outlines')).toBe(format === 'dxf');
      let help = '';
      command.configureOutput({ writeOut: (text) => { help += text; } });
      command.outputHelp();
      expect(help).toContain('Drawing files (*.drawing.js):');
      expect(help).toContain(`When the entry is a drawing file, ${format} exports its sheets`);
      expect(help).toContain('--sheet picks one sheet by its number, from 1, or by its name');
      expect(help).toContain(`fluidcad export ${format} --sheet Details --strict`);
      expect(help).not.toMatch(/not available yet/);
      expect(help.includes('--text-outlines writes each')).toBe(format === 'dxf');
      expect(help.includes('--stroke-width replaces the sheet\'s own line widths.')).toBe(format === 'svg');
    }
    // Step has neither: a drawing file exports no solids.
    const step = exportCommand.commands.find((command) => command.name() === 'step')!;
    expect(step.options.map((option) => option.long)).not.toContain('--sheet');
  });
});
