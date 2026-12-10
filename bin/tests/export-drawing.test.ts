import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { DRAWING_PLANES, exportWarnings, flatOutPaths, parseDrawingOptions, parseFlatOptions } from '../lib/export-drawing.js';
import { FlatLayers } from '../../lib/dist/io/drawing/flat-layers.js';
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
      '--configuration', '--all-configurations', '--workspace', '--entry', '--out', '--port', '--timeout',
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
      '--configuration', '--all-configurations', '--workspace', '--entry', '--out', '--port', '--timeout',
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

describe('parseFlatOptions', () => {
  const parse = (text: string) => FlatLayers.parseOption(text);

  it('asks for the flat with no layer changes by default: the project\'s table applies', () => {
    expect(parseFlatOptions({ flat: true }, 'dxf', parse)).toEqual({ format: 'dxf', flat: true });
  });

  it('gathers the --layer options per kind, a later one adding to an earlier', () => {
    const body = parseFlatOptions({
      flat: true,
      layer: ['bend-up=color:5,linetype:dashed', 'outer=name:CUT,color:6', 'bend-up=export:off', 'bend-extent=export:on'],
    }, 'dxf', parse);
    expect(body.layers).toEqual({
      'bend-up': { color: 5, lineType: 'dashed', export: false },
      outer: { name: 'CUT', color: 6 },
      'bend-extent': { export: true },
    });
  });

  it('--bend-lines off leaves both bend lines out; on writes them', () => {
    expect(parseFlatOptions({ flat: true, bendLines: 'off' }, 'svg', parse).layers).toEqual({
      'bend-up': { export: false }, 'bend-down': { export: false },
    });
    expect(parseFlatOptions({ flat: true, bendLines: 'ON', layer: ['bend-up=color:3'] }, 'dxf', parse).layers).toEqual({
      'bend-up': { color: 3, export: true }, 'bend-down': { export: true },
    });
    expect(() => parseFlatOptions({ flat: true, bendLines: 'maybe' }, 'dxf', parse)).toThrow('Invalid --bend-lines "maybe". Expected on or off.');
  });

  it('refuses a --layer it cannot read, in the engine\'s words', () => {
    expect(() => parseFlatOptions({ flat: true, layer: ['etch=color:3'] }, 'dxf', parse)).toThrow(/unknown kind of line "etch"/);
    expect(() => parseFlatOptions({ flat: true, layer: ['outer=color:0'] }, 'dxf', parse)).toThrow(/whole number from 1 to 255/);
  });

  it('refuses the flags of a view on a plane', () => {
    expect(() => parseFlatOptions({ flat: true, plane: 'top' }, 'dxf', parse)).toThrow(/^--plane does not apply to --flat/);
    expect(() => parseFlatOptions({ flat: true, hiddenLines: true, shapes: ['1'] }, 'dxf', parse))
      .toThrow(/^--hidden-lines, --shapes do not apply to --flat/);
    expect(() => parseFlatOptions({ flat: true, configuration: 'Wide' }, 'dxf', parse)).toThrow(/--configuration does not apply/);
  });

  it('reads an SVG\'s page flags, and leaves them out of a DXF', () => {
    expect(parseFlatOptions({ flat: true, strokeWidth: '0.5', margin: '0' }, 'svg', parse)).toEqual({ format: 'svg', flat: true, strokeWidth: 0.5, margin: 0 });
    expect(parseFlatOptions({ flat: true, strokeWidth: '0.5' }, 'dxf', parse)).toEqual({ format: 'dxf', flat: true });
  });
});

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
      expect(flags).toEqual(expect.arrayContaining(['--flat', '--layer', '--bend-lines']));
      const layer = command(name).parseOptions(['--layer', 'outer=color:6', '--layer', 'inner=color:6']);
      expect(layer.unknown).toEqual([]);
      let help = '';
      const cmd = command(name);
      cmd.configureOutput({ writeOut: (text) => { help += text; } });
      cmd.outputHelp();
      expect(help).toContain('Flat pattern (--flat)');
      expect(help).toContain(`<model>-<part>-flat.<ext>`);
      expect(help).toContain('--layer bend-up=color:5,linetype:dashed');
    }
  });
});
