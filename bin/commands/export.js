import { existsSync, readFileSync, writeFileSync } from 'fs';
import { basename, dirname, resolve } from 'path';
import open from 'open';
import {
  allConfigurationTargets,
  collectConfigurationExports,
  defaultSelector,
  parseConfigurationOptions,
} from '../lib/export-configurations.js';
import {
  DRAWING_PLANES,
  FLAT_HELP,
  SHEET_HELP,
  sheetHelp,
  SVG_PAGE_HELP,
  collectOption,
  drawingPlanesHelp,
  exportWarnings,
  flatManifestOutPath,
  flatOutPaths,
  manifestWithFiles,
  isDrawingFile,
  numberedFlatPath,
  parseDrawingOptions,
  parseSheetOptions,
  sheetOutPaths,
} from '../lib/export-drawing.js';
import {
  FLAT_MANIFEST_OUTPUT,
  FLAT_PATTERN_OUTPUT,
  flatPatternListing,
  formatList,
  formatOutputList,
  olderFlatBody,
  outputExportBody,
  outputOptions,
  outputsHelp,
  readOutputFlags,
  readOutputInput,
} from '../lib/export-outputs.js';
import { parseIntegerOption, parseNumberOption, projectOption, workspaceOption } from '../lib/options.js';
import { getJson, postForBuffer, responseError, sleep, withServer } from '../lib/server-client.js';

/**
 * `fluidcad export step|stl|dxf|svg|png` — the export and screenshot HTTP APIs from a
 * terminal. When the entry is a drawing file (`*.drawing.js`), `svg` and
 * `dxf` export its sheets (`--sheet`, `--strict`) instead of a view on a plane. Against a running server the scene it already serves is the one
 * exported; with nothing running the CLI forks a server, renders the entry
 * file, exports, and reaps it.
 *
 * `--output <id>` writes one of the engine's outputs instead (`GET
 * /api/outputs` lists them, `fluidcad export --list-outputs` prints that
 * list), in the format of the command it is given to, or in a format of
 * its own: `fluidcad export json --output <id>`. `--flat` is `--output
 * flat-pattern`. `--input <file.json>` hands an output that takes input the
 * data it writes from, as a workspace's page does.
 *
 * PNG is the exception to "fully headless": the screenshot pipeline renders in
 * a connected browser, so a UI client must be on the other end.
 */

const NAMED_VIEWS = [
  'front', 'back', 'left', 'right', 'top', 'bottom',
  'iso-ftr', 'iso-fbr', 'iso-ftl', 'iso-fbl',
  'iso-btr', 'iso-bbr', 'iso-btl', 'iso-bbl',
];

/** How the shared server resolution words its messages for this command. */
const EXPORT_TASK = { verb: 'export', doing: 'exporting' };

/** Why a part of `GET /api/flat-pattern?slabs=true` has no flat: it was asked for as a plain slab and is not one. */
const NOT_A_SLAB = 'not-a-slab';

const STL_RESOLUTIONS = ['coarse', 'medium', 'fine', 'custom'];
/** STL has no unit; slicers assume mm, so that is the default target. */
const STL_SCALE_TARGETS = ['mm', 'document'];

/** Grace for a freshly-connected UI to build the scene before we capture it. */
const UI_SETTLE_MS = 2000;

/** Cheap capture used only to detect that a UI client is answering. */
const UI_PROBE = { width: 64, height: 64, autoCrop: false, fitToModel: false, transparent: true };

// ─── Command wiring ─────────────────────────────────────────────────────

export function registerExportCommand(program) {
  // The export command's own flags are read wherever they are typed, before
  // the format or after it: each format's command declares the ones it
  // shares for its help, and reads their values through optsWithGlobals().
  // None has a default here, so only a flag typed reaches a format's command.
  const exportCommand = withSlabsOption(withOutputOptions(withServerOptions(program.command('export'))))
    .description('Export the model to a STEP, STL, DXF, SVG, or PNG file, or write one of the engine\'s outputs')
    .argument('[format]', 'with --output: a format the output writes that has no command of its own, such as json')
    .addHelpText('after', EXPORT_HELP)
    .action(runner(runExportCommand));

  withOutputOptions(withCommonOptions(exportCommand.command('step')))
    .description('Export the model as a STEP file (an assembly exports as one STEP assembly)')
    .option('--shapes <ids...>', 'shapes to export by position, feature name, or id (defaults to every solid and surface; on an assembly, to the whole assembly)')
    .option('--list-shapes', 'print the scene\'s shapes and exit without exporting')
    .option('--no-colors', 'write plain geometry instead of per-shape colors')
    .option('--all-configurations', 'export every configurations() row: <model>.step for Default, <model>-<Row>.step per row')
    .addHelpText('after', CONFIGURATION_HELP)
    .addHelpText('after', outputsHelp('step'))
    .action(formatRunner('step', runStepExport));

  withOutputOptions(withCommonOptions(exportCommand.command('stl')))
    .description('Export the model as an STL mesh (an assembly exports as one mesh of every placed part)')
    .option('--shapes <ids...>', 'shapes to export by position, feature name, or id (defaults to every solid and surface; on an assembly, to the whole assembly)')
    .option('--list-shapes', 'print the scene\'s shapes and exit without exporting')
    .option('--resolution <r>', `mesh resolution: ${STL_RESOLUTIONS.join(', ')} (default: medium)`)
    .option('--linear-deflection <length>', 'custom linear deflection in document units (implies --resolution custom)')
    .option('--angular-deflection <deg>', 'custom angular deflection in degrees (implies --resolution custom)')
    .option('--scale-to <target>', 'write the mesh in mm (what slicers expect) or in the document\'s units: mm, document', 'mm')
    .option('--all-configurations', 'export every configurations() row: <model>.stl for Default, <model>-<Row>.stl per row')
    .addHelpText('after', CONFIGURATION_HELP)
    .addHelpText('after', outputsHelp('stl'))
    .action(formatRunner('stl', runStlExport));

  withOutputOptions(withCommonOptions(exportCommand.command('dxf')))
    .description('Export a 2D drawing of the model\'s view on a standard plane as a DXF file (an assembly is drawn whole, every part where it sits), or the sheets of a drawing file (*.drawing.js)')
    .option('--plane <name>', `the plane the model is drawn on (required for a part or an assembly): ${Object.keys(DRAWING_PLANES).join(', ')}`)
    .option('--sheet <number|name>', 'with a drawing file: the one sheet to export, by its number from 1 or its name (default: every sheet)')
    .option('--strict', 'with a drawing file: fail, writing nothing, when a view, a dimension or another row did not build instead of leaving it off with a warning')
    .option('--text-outlines', 'with a drawing file: write each text as its letters\' outlines, which need no font, instead of TEXT entities')
    .option('--hidden-lines', 'draw the edges behind the model too, dashed, on their own HIDDEN layer')
    .option('--tangent-edges', 'draw smooth edges such as a fillet\'s borders, on their own TANGENT layer')
    .option('--shapes <ids...>', 'shapes to draw by position, feature name, or id (defaults to every solid and surface; on an assembly, to the whole assembly)')
    .option('--list-shapes', 'print the scene\'s shapes and exit without exporting')
    .option('--all-configurations', 'export every configurations() row: <model>-<view>.dxf for Default, <model>-<Row>-<view>.dxf per row')
    .option('--flat', 'the flat pattern of every sheet metal part, one file each, instead of a view on a plane (--output flat-pattern); on an assembly each part once')
    .option('--manifest', 'with --flat: also write <model>-flat-manifest.json, each part\'s file with how many to cut, its material and properties (--output flat-manifest)')
    .option('--slabs', 'with --flat: also unfold the plain flat plates, solids of one thickness that no sheet metal tool built (a laser-cut panel modelled as an extrude)')
    .option('--layer <kind=changes>', 'with --flat: one kind of line\'s layer, e.g. bend-up=color:5,linetype:dashed (repeatable)', collectOption)
    .option('--bend-lines <on|off>', 'with --flat: write the bend lines or leave them out (default: the layer table\'s)')
    .addHelpText('after', drawingPlanesHelp('dxf'))
    .addHelpText('after', sheetHelp('dxf'))
    .addHelpText('after', FLAT_HELP)
    .addHelpText('after', CONFIGURATION_HELP)
    .addHelpText('after', outputsHelp('dxf'))
    .action(formatRunner('dxf', (opts) => runDrawingExport('dxf', opts)));

  withOutputOptions(withCommonOptions(exportCommand.command('svg')))
    .description('Export a 2D drawing of the model\'s view on a standard plane as an SVG file (an assembly is drawn whole, every part where it sits), or the sheets of a drawing file (*.drawing.js)')
    .option('--plane <name>', `the plane the model is drawn on (required for a part or an assembly): ${Object.keys(DRAWING_PLANES).join(', ')}`)
    .option('--sheet <number|name>', 'with a drawing file: the one sheet to export, by its number from 1 or its name (default: every sheet)')
    .option('--strict', 'with a drawing file: fail, writing nothing, when a view, a dimension or another row did not build instead of leaving it off with a warning')
    .option('--hidden-lines', 'draw the edges behind the model too, dashed, in their own "hidden" layer')
    .option('--tangent-edges', 'draw smooth edges such as a fillet\'s borders, in their own "tangent" layer')
    .option('--stroke-width <mm>', 'stroke width of the visible edges, in millimetres on paper (default: 0.25)')
    .option('--margin <mm>', 'blank margin around the drawing, in millimetres on paper (default: 5)')
    .option('--shapes <ids...>', 'shapes to draw by position, feature name, or id (defaults to every solid and surface; on an assembly, to the whole assembly)')
    .option('--list-shapes', 'print the scene\'s shapes and exit without exporting')
    .option('--all-configurations', 'export every configurations() row: <model>-<view>.svg for Default, <model>-<Row>-<view>.svg per row')
    .option('--flat', 'the flat pattern of every sheet metal part, one file each, instead of a view on a plane (--output flat-pattern); on an assembly each part once')
    .option('--manifest', 'with --flat: also write <model>-flat-manifest.json, each part\'s file with how many to cut, its material and properties (--output flat-manifest)')
    .option('--slabs', 'with --flat: also unfold the plain flat plates, solids of one thickness that no sheet metal tool built (a laser-cut panel modelled as an extrude)')
    .option('--layer <kind=changes>', 'with --flat: one kind of line\'s layer, e.g. bend-up=color:5,linetype:dashed (repeatable)', collectOption)
    .option('--bend-lines <on|off>', 'with --flat: write the bend lines or leave them out (default: the layer table\'s)')
    .addHelpText('after', drawingPlanesHelp('svg'))
    .addHelpText('after', SVG_PAGE_HELP)
    .addHelpText('after', SHEET_HELP)
    .addHelpText('after', FLAT_HELP)
    .addHelpText('after', CONFIGURATION_HELP)
    .addHelpText('after', outputsHelp('svg'))
    .action(formatRunner('svg', (opts) => runDrawingExport('svg', opts)));

  withOutputOptions(withCommonOptions(exportCommand.command('png')))
    .description('Capture the model as a PNG (renders in a connected browser)')
    .option('--width <px>', 'image width in pixels', '800')
    .option('--height <px>', 'image height in pixels', '800')
    .option('--view <name>', `camera view: current, ${NAMED_VIEWS.join(', ')}`, 'iso-ftr')
    .option('--no-grid', 'hide the ground grid')
    .option('--show-axes', 'show the origin axes')
    .option('--transparent', 'transparent background')
    .option('--no-auto-crop', 'keep the full frame instead of cropping to the model')
    .option('--no-fit', 'do not fit the camera to the model')
    .option('--margin <px>', 'crop/fit margin in pixels', '20')
    .option('--open', 'open the viewport in the default browser to render the capture')
    .action(formatRunner('png', runPngExport));
}

function withCommonOptions(command) {
  return command
    .addOption(projectOption('project directory (defaults to cwd)'))
    .addOption(workspaceOption())
    .option('-e, --entry <file>', 'entry model file: .part.js, .assembly.js, .drawing.js or .fluid.js (auto-detected if only one exists)')
    .option('-o, --out <path>', 'output file (defaults to <entry>.<ext> in the current directory)')
    .option('-p, --port <port>', 'export from the running server on this port instead of discovering one')
    .option('--timeout <sec>', 'seconds to wait for the server to come up (and for a UI client, for png)', '60')
    .option('--configuration <name>', 'the configurations() row to export (Default for the param() literals); defaults to the row on screen');
}

/**
 * The export command's own flags for finding the server and naming the
 * file: those of a format's command, without defaults, so a flag left out
 * here leaves the format's own value alone.
 */
function withServerOptions(command) {
  return command
    .addOption(projectOption('project directory (defaults to cwd)'))
    .addOption(workspaceOption())
    .option('-e, --entry <file>', 'entry model file: .part.js, .assembly.js or .fluid.js (auto-detected if only one exists)')
    .option('-o, --out <path>', 'output file (defaults to the name the engine gives it, in the current directory)')
    .option('-p, --port <port>', 'export from the running server on this port instead of discovering one')
    .option('--timeout <sec>', 'seconds to wait for the server to come up (default: 60)');
}

/** The flags that write one of the engine's outputs instead of the model's own file. */
function withOutputOptions(command) {
  return command
    .option('--output <id>', 'write one of the engine\'s outputs in this format instead, e.g. flat-pattern (see --list-outputs)')
    .option('--option <name=value>', 'with --output: one of its options, e.g. bendLines=off (repeatable)', collectOption)
    .option('--input <file.json>', 'with --output: a JSON file of the data an output that takes input writes from, as a workspace\'s page hands it (at most 1 MiB)')
    .option('--list-outputs', 'print the outputs the engine writes, with their formats and options, and exit');
}

/** `--slabs` on the export command itself, for the flat outputs written in a format with no command of its own (`fluidcad export json --output flat-manifest --slabs`). */
function withSlabsOption(command) {
  return command
    .option('--slabs', 'with --output flat-pattern or flat-manifest: also unfold the plain flat plates, solids of one thickness that no sheet metal tool built');
}

const EXPORT_HELP = `
Outputs:
  fluidcad export --list-outputs prints the outputs the engine writes: kinds
  of file beside the model's own formats, such as a sheet metal part's flat
  pattern, and those installed packages add. Write one with the command of
  its format, or, for a format with no command of its own, with the format
  here:
    fluidcad export dxf --output flat-pattern --option bendLines=off
    fluidcad export json --output <id> -o build/<file>.json
  An output that takes input writes from data a workspace's page computed;
  --input hands it that data from a JSON file:
    fluidcad export csv --output <id> --input quote.json`;

const CONFIGURATION_HELP = `
Configurations:
  A model with a configurations() table exports the row on screen unless
  --configuration names one; the session's active row is left as it is.
  --all-configurations writes one file per row, row names made file-safe:
    fluidcad export step --all-configurations   → frame.step, frame-Wide.step, frame-Compact.step
  With -o, its path (minus the extension) is the base name.
  Without --shapes each row exports its own solids and surfaces, a body the
  row adds included. --shapes picks bodies of the row on screen; a row that
  does not build one fails the export, and --all-configurations then writes
  nothing.`;

/**
 * Every failure reaches the user as one line, never a stack trace. The `await`
 * matters: flag validation throws before its command returns a promise.
 * `fn` gets the options with the export command's own merged in, the
 * command, and the command's arguments.
 */
function runner(fn) {
  return async (...args) => {
    // Commander passes the arguments, the options, then the command.
    const command = args[args.length - 1];
    try {
      await fn(command.optsWithGlobals(), command, ...args.slice(0, -2));
    } catch (err) {
      console.error(err?.message ?? err);
      process.exit(1);
    }
  };
}

/**
 * The action of a format's command: `--list-outputs` lists the outputs that
 * write `format`, `--output` (or `--flat`) writes one, and otherwise `run`
 * exports the model as the command does.
 */
function formatRunner(format, run) {
  return runner((opts, command) => {
    if (opts.listOutputs) {
      return runListOutputs(opts, format);
    }
    if (opts.output !== undefined || opts.flat === true) {
      return runOutputExport(format, opts, command);
    }
    if (opts.option !== undefined) {
      throw new Error('--option sets an option of an output: add --output <id> (fluidcad export --list-outputs lists them).');
    }
    if (opts.input !== undefined) {
      throw new Error('--input hands an output that takes input its data: add --output <id> (fluidcad export --list-outputs lists them).');
    }
    if (opts.slabs !== undefined && format !== 'dxf' && format !== 'svg') {
      throw new Error('--slabs unfolds plain flat plates as flat patterns: it goes with fluidcad export dxf --flat, or svg, or with --output flat-manifest.');
    }
    return run(opts, command);
  });
}

/**
 * `fluidcad export` itself: `--list-outputs`, or an output in a format that
 * has no command of its own (`fluidcad export json --output <id>`). With
 * neither it shows its help.
 */
function runExportCommand(opts, command, format) {
  const wanted = typeof format === 'string' ? format.trim().toLowerCase() : undefined;
  if (opts.listOutputs) {
    return runListOutputs(opts, wanted ?? null);
  }
  if (wanted === undefined) {
    if (opts.output !== undefined || opts.option !== undefined || opts.input !== undefined) {
      throw new Error('--output needs a format first: fluidcad export <format> --output <id>, e.g. fluidcad export dxf --output flat-pattern.');
    }
    command.help({ error: true });
  }
  if (opts.output === undefined) {
    throw new Error(`No format "${format}": FluidCAD exports step, stl, dxf, svg and png, and writes an output's other formats with --output <id> (fluidcad export --list-outputs lists them).`);
  }
  return runOutputExport(wanted, opts, command);
}

// ─── step / stl ─────────────────────────────────────────────────────────

function runStepExport(opts) {
  return runShapeExport('step', opts, { includeColors: opts.colors !== false });
}

function runStlExport(opts) {
  // Flag combinations are settled before anything is spawned.
  return runShapeExport('stl', opts, stlBody(opts));
}

/** The flags that belong to a drawing file's sheets, as a refusal names them. */
const SHEET_FLAGS = '--sheet, --strict and --text-outlines';

/**
 * A drawing (`dxf`, `svg`) is one view: the plane — and an SVG's page — is
 * settled before anything is spawned, and without -o the file is named
 * after the view (`bracket-top.dxf`), since one part is usually drawn on
 * several planes.
 */
function runDrawingExport(format, opts) {
  if (opts.layer !== undefined || opts.bendLines !== undefined || opts.manifest !== undefined || opts.slabs !== undefined) {
    throw new Error('--layer, --bend-lines, --manifest and --slabs are flat pattern options: add --flat (or --output flat-pattern).');
  }
  // --list-shapes prints the scene and exports nothing: it needs no plane.
  if (opts.listShapes && opts.plane === undefined) {
    return runShapeExport(format, opts, {});
  }
  // No plane: only a drawing file exports without one (its sheets). An
  // entry named that is no drawing is told so before anything is spawned;
  // otherwise the entry decides, and a part or an assembly is refused then.
  if (opts.plane === undefined || String(opts.plane).trim() === '') {
    if (typeof opts.entry === 'string' && !isDrawingFile(opts.entry)) {
      if (opts.sheet !== undefined || opts.strict !== undefined || opts.textOutlines !== undefined) {
        throw new Error(`${SHEET_FLAGS} export the sheets of a drawing file (*.drawing.js), and ${basename(opts.entry)} is none: pass -e <name>.drawing.js.`);
      }
      parseDrawingOptions(opts, format);
    }
    return runShapeExport(format, opts, () => parseDrawingOptions(opts, format).body, '', { prefer: 'drawing' });
  }
  const { body, view } = parseDrawingOptions(opts, format);
  return runShapeExport(format, opts, body, `-${view}`);
}

/**
 * The export of a drawing file (docs/tech-drawings-plan.md 5.3): its
 * sheets, as SVG or DXF. One request a sheet: without `--sheet` a drawing of
 * several answers the list of them, and each is then asked for. Every
 * sheet is exported before any file is written, so a sheet that fails
 * (`--strict`) leaves no partial set behind.
 */
async function runSheetExport(ctx, format, opts) {
  const body = { format, ...parseSheetOptions(opts, format) };
  const ask = async (sheet) => {
    const result = await postForBuffer(ctx.port, '/api/export', sheet === undefined ? body : { ...body, sheet });
    return { result, sheet };
  };
  const first = await ask(undefined);
  let answers = [first];
  if (!first.result.ok && first.result.status === 400 && body.sheet === undefined) {
    const sheets = sheetList(first.result);
    if (sheets.length > 0) {
      answers = [];
      for (const sheet of sheets) {
        answers.push(await ask(sheet.number));
      }
    }
  }
  for (const { result } of answers) {
    if (!result.ok) {
      throw new Error(`Export failed: ${exportFailure(ctx, result)}`);
    }
  }
  const files = answers.map(({ result, sheet }, index) => {
    const info = sheetInfo(result.headers);
    const number = info?.sheet ?? sheet ?? index + 1;
    return { result, sheet: number, name: info?.name, of: info?.of, fileName: fileNameOf(result.headers) ?? `${ctx.modelName}${answers.length > 1 ? `-${number}` : ''}.${format}` };
  });
  const paths = sheetOutPaths(files, { outOption: opts.out, extension: `.${format}` });
  files.forEach((file, index) => {
    const of = file.of ?? files.length;
    writeOutput(paths[index], file.result.buffer, `sheet ${file.sheet} of ${of}${file.name ? `, ${file.name}` : ''}`);
    printWarnings(file.result.headers);
  });
}

/** The sheets a refused export lists (`sheets`), or none. */
function sheetList(result) {
  try {
    const sheets = JSON.parse(result.buffer.toString('utf8'))?.sheets;
    return Array.isArray(sheets) ? sheets.filter((sheet) => Number.isInteger(sheet?.number)) : [];
  } catch {
    return [];
  }
}

/** What the server says of the sheet it wrote (`{ sheet, name, of }`), or null. */
function sheetInfo(headers) {
  try {
    const info = JSON.parse(decodeURIComponent(headers?.get?.('x-fluidcad-output-info') ?? ''));
    return Number.isInteger(info?.sheet) ? info : null;
  } catch {
    return null;
  }
}

/**
 * `nameSuffix` closes the default output name (a drawing's `-top`); a path
 * given with -o is used as it is.
 */
async function runShapeExport(format, opts, formatBody, nameSuffix = '', { prefer } = {}) {
  const requested = parseShapeIds(opts.shapes);
  const configurations = parseConfigurationOptions(opts);
  const configurationBody = configurations?.kind === 'one' ? { configuration: configurations.name } : {};

  await withServer(opts, EXPORT_TASK, async (ctx) => {
    // The file's kind decides what a 2D export means: a drawing file's is
    // its sheets. STEP and STL of one go to the server, which says where
    // they are exported from.
    if (isDrawingFile(ctx.file) && (format === 'svg' || format === 'dxf')) {
      await runSheetExport(ctx, format, opts);
      return;
    }
    if (opts.sheet !== undefined || opts.strict !== undefined || opts.textOutlines !== undefined) {
      throw new Error(
        `${SHEET_FLAGS} export the sheets of a drawing file (*.drawing.js), and ${ctx.file ? basename(ctx.file) : 'the model on screen'} is none: `
          + 'pass -e <name>.drawing.js.',
      );
    }
    // A body that waited for the entry: the flags of a view on a plane.
    if (typeof formatBody === 'function') {
      formatBody = formatBody();
    }
    const extension = `.${format}`;
    const assembly = isAssemblyFile(ctx.file);
    // No --shapes: an assembly exports as a whole — every instance where it
    // sits — and any other file every solid and surface of the scene exported, which
    // for another configuration row is that row's own set of bodies.
    const selector = opts.listShapes ? null : defaultSelector({ assembly, requested });
    if (selector) {
      const detail = assembly ? 'whole assembly' : 'every solid and surface';
      if (configurations?.kind === 'all') {
        await exportEachConfiguration(ctx, opts, extension, { format, ...selector, ...formatBody }, detail, nameSuffix);
        return;
      }
      const result = await postForBuffer(ctx.port, '/api/export', { format, ...selector, ...formatBody, ...configurationBody });
      if (!result.ok) {
        throw new Error(`Export failed: ${exportFailure(ctx, result)}`);
      }
      const outPath = resolveOut(opts.out, `${ctx.modelName}${nameSuffix}`, extension);
      writeOutput(outPath, result.buffer, detail);
      printWarnings(result.headers);
      // The engine solves the mates itself and exports the parts there. Only
      // when it could not (or the project's engine predates that) do they
      // land on their insert() poses, and the user should know.
      if (result.headers.get('x-fluidcad-assembly-poses') === 'statement') {
        process.stderr.write(
          'Note: the mates could not be solved, so parts sit where the source places them. ' +
            'Export from the viewer for the mated layout.\n',
        );
      }
      return;
    }

    // --shapes (or --list-shapes): ids of the scene on screen; the server
    // maps them onto another row's render and refuses one it does not build.
    const shapes = await fetchShapes(ctx);
    const owners = await fetchOwners(ctx, shapes);
    if (opts.listShapes) {
      printShapes(shapes, owners);
      return;
    }

    const shapeIds = selectShapes(shapes, requested, owners);
    const detail = `${shapeIds.length} shape${shapeIds.length === 1 ? '' : 's'}`;
    if (configurations?.kind === 'all') {
      await exportEachConfiguration(ctx, opts, extension, { format, shapeIds, ...formatBody }, detail, nameSuffix);
      return;
    }
    const result = await postForBuffer(ctx.port, '/api/export', { format, shapeIds, ...formatBody, ...configurationBody });
    if (!result.ok) {
      throw new Error(`Export failed: ${responseError(result)}`);
    }

    const outPath = resolveOut(opts.out, `${ctx.modelName}${nameSuffix}`, extension);
    writeOutput(outPath, result.buffer, detail);
    printWarnings(result.headers);
  }, { prefer });
}

// ─── outputs (--output, --flat) ─────────────────────────────────────────

/**
 * `--output <id>` (and `--flat`, which is `--output flat-pattern`): one of
 * the engine's outputs, as `GET /api/outputs` lists it, written in
 * `format`. The flags are read before anything is spawned, then against
 * the output's listing: its formats, and its options by name and type.
 *
 * The flat pattern writes every sheet metal part, one request each, and
 * with `--manifest` the manifest beside them, one more (see
 * {@link exportEachFlatPattern}); any other output is one request, one
 * file. `--slabs` is the `slabs` argument of the flat pattern and of its
 * manifest: the plain flat plates are parts too. A server, or a
 * project's engine, that predates outputs writes the flat pattern
 * alone: it gets the older body (`flat: true`), which writes the same
 * file, and has no manifest to write and no slab to unfold. `--input` is
 * read before anything is spawned too, and goes only to an output whose
 * listing says it takes input.
 */
async function runOutputExport(format, opts, command) {
  const flags = readOutputFlags(opts, format, givenFlags(command));
  const input = flags.inputPath !== undefined ? readInputFile(flags.inputPath) : undefined;
  // The engine's own reader of a --layer option: the CLI and the server agree on the words.
  const { FlatLayers } = await import('../../lib/dist/io/drawing/flat-layers.js');
  const parseLayer = (text, rows) => FlatLayers.parseOption(text, FlatLayers.tableOf(rows));
  await withServer(opts, EXPORT_TASK, async (ctx) => {
    const listed = await fetchOutputs(ctx);
    const output = listed?.find((candidate) => candidate.id === flags.output) ?? null;
    if (!output && flags.output !== FLAT_PATTERN_OUTPUT) {
      throw new Error(listed === null
        ? `The server on port ${ctx.port} predates outputs: it writes the flat pattern alone (--flat).`
        : listed.length > 0
          ? `No output "${flags.output}". The outputs are: ${listed.map((known) => known.id).join(', ')} (fluidcad export --list-outputs).`
          : `No output "${flags.output}": the engine lists none.`);
    }
    const known = output ?? flatPatternListing(
      FlatLayers.DEFAULTS.map((row) => ({ ...row, label: FlatLayers.LABELS[row.kind] })),
      [...FlatLayers.LINE_TYPES],
    );
    if (!known.formats.includes(format)) {
      throw new Error(`${known.title} (${known.id}) is written as ${formatList(known.formats)}: fluidcad export ${known.formats[0]} --output ${known.id}.`);
    }
    if (input !== undefined && known.input !== true) {
      throw new Error(`${known.title} (${known.id}) takes no input: --input goes with an output that declares input: true (fluidcad export --list-outputs says which).`);
    }
    const options = outputOptions(flags, known, parseLayer);
    if (known.id === FLAT_PATTERN_OUTPUT) {
      if (flags.manifest && !listed?.some((candidate) => candidate.id === FLAT_MANIFEST_OUTPUT)) {
        throw new Error(`The server on port ${ctx.port} does not write the flat patterns' manifest: its fluidcad predates it. Drop --manifest, or update fluidcad.`);
      }
      if (flags.slabs && !output) {
        throw new Error(`The server on port ${ctx.port} does not unfold plain slabs: its fluidcad predates them. Drop --slabs, or update fluidcad.`);
      }
      const slabs = flags.slabs ? { slabs: true } : {};
      await exportEachFlatPattern(ctx, opts, format, output
        ? (part) => outputExportBody(FLAT_PATTERN_OUTPUT, format, options, { part, ...slabs })
        : (part) => ({ ...olderFlatBody(format, options), part }), flags);
      return;
    }
    const result = await postForBuffer(ctx.port, '/api/export', outputExportBody(known.id, format, options, flags.slabs ? { slabs: true } : undefined, input));
    if (!result.ok) {
      throw new Error(`Export failed: ${exportFailure(ctx, result)}`);
    }
    // The engine's name, kept in the current directory whatever it holds.
    const fileName = basename(fileNameOf(result.headers) ?? `${slugOf(ctx.modelName)}-${slugOf(known.id)}.${format}`);
    writeOutput(opts.out ? resolve(opts.out) : resolve(process.cwd(), fileName), result.buffer, known.title);
    printWarnings(result.headers);
  });
}

/**
 * The flat pattern of every sheet metal part the server's scene holds
 * (`GET /api/flat-pattern`), one export request each, `bodyOf(part)` the
 * request for a part's shape id. On an assembly that is each part once,
 * whatever it holds of it: the quantity is said beside each file. With
 * `manifest`, the flat patterns' manifest too (`flat-manifest`, naming
 * files in `format`), its files naming the ones written here. Every file
 * is exported before any is written, so a part that cannot be unfolded
 * leaves no partial set behind, and is named in the failure. No two are
 * written at one path: the engine names each part's file apart, and the
 * paths are checked again here, for an engine that predates that and for
 * the names -o makes.
 *
 * With `slabs` the plain flat plates are parts too
 * (`GET /api/flat-pattern?slabs=true`). The scene's other solids come back
 * with why each is no slab: they are no parts to cut, so each is left out
 * with a note on stderr, and the export fails only when nothing is left.
 */
async function exportEachFlatPattern(ctx, opts, format, bodyOf, { manifest = false, slabs = false } = {}) {
  const listed = await getJson(ctx.port, `/api/flat-pattern${slabs ? '?slabs=true' : ''}`);
  if (!listed.ok) {
    throw new Error(listed.status === 404
      ? `The server on port ${ctx.port} has not rendered a model yet, or it cannot unfold sheet metal.`
      : `Could not read the model's sheet metal parts: ${listed.body?.error ?? `HTTP ${listed.status}`}`);
  }
  const every = Array.isArray(listed.body?.parts) ? listed.body.parts : [];
  if (every.length === 0) {
    throw new Error(slabs
      ? 'The model has no sheet metal part and no solid to unfold as a plain slab.'
      : 'The model has no sheet metal part to unfold.');
  }
  const leftOut = every.filter((part) => part.error?.reason === NOT_A_SLAB);
  const parts = every.filter((part) => !leftOut.includes(part));
  if (parts.length === 0) {
    throw new Error(`Export failed: no body of the model is a flat sheet.\n${leftOut.map((part) => `${part.label}: ${part.error.message}`).join('\n')}`);
  }
  for (const part of leftOut) {
    process.stderr.write(`Note: ${part.label} is left out: ${part.error.message}\n`);
  }
  const files = [];
  for (const part of parts) {
    const name = parts.length > 1 ? `${part.label}: ` : '';
    if (part.error) {
      throw new Error(`Export failed: ${name}${part.error.message}`);
    }
    const result = await postForBuffer(ctx.port, '/api/export', bodyOf(part.shapeId));
    if (!result.ok) {
      throw new Error(`Export failed: ${name}${exportFailure(ctx, result)}`);
    }
    files.push({
      label: part.label,
      quantity: Number.isInteger(part.quantity) ? part.quantity : null,
      fileName: basename(fileNameOf(result.headers) ?? `${ctx.modelName}-flat.${format}`),
      buffer: result.buffer,
      headers: result.headers,
    });
  }
  let list = null;
  if (manifest) {
    const result = await postForBuffer(ctx.port, '/api/export', outputExportBody(FLAT_MANIFEST_OUTPUT, 'json', { files: format }, slabs ? { slabs: true } : undefined));
    if (!result.ok) {
      throw new Error(`Export failed: the manifest: ${exportFailure(ctx, result)}`);
    }
    list = { fileName: basename(fileNameOf(result.headers) ?? `${slugOf(ctx.modelName)}-flat-manifest.json`), buffer: result.buffer };
  }
  const extension = `.${format}`;
  const { FileNames } = await import('../../lib/dist/io/file-names.js');
  const outPaths = FileNames.distinct(
    flatOutPaths(files, { outOption: opts.out, modelSlug: slugOf(ctx.modelName), extension }),
    (path, n) => numberedFlatPath(path, n, extension),
  );
  files.forEach((file, index) => {
    writeOutput(outPaths[index], file.buffer, `flat pattern of ${file.label}${file.quantity !== null ? `, quantity ${file.quantity}` : ''}`);
    printWarnings(file.headers);
  });
  if (list) {
    const outPath = flatManifestOutPath(list.fileName, { outOption: opts.out, extension });
    const text = manifestWithFiles(list.buffer.toString('utf-8'), files.map((file, index) => ({ part: file.label, path: outPaths[index] })), outPath);
    writeOutput(outPath, Buffer.from(text, 'utf-8'), `manifest of ${files.length} part${files.length === 1 ? '' : 's'}`);
  }
}

/**
 * `--list-outputs`: the outputs the engine writes, or those that write
 * `format`. The list does not depend on the model, so a server the CLI
 * starts for it renders nothing.
 */
async function runListOutputs(opts, format = null) {
  await withServer(opts, EXPORT_TASK, async (ctx) => {
    const listed = await fetchOutputs(ctx);
    if (listed === null) {
      console.log(`The server on port ${ctx.port} predates outputs: it writes the flat pattern alone, with --flat.`);
      return;
    }
    if (listed.length === 0) {
      console.log('The engine lists no outputs: the project\'s fluidcad predates them. --flat still writes the flat pattern.');
      return;
    }
    console.log(formatOutputList(listed, format));
  }, { render: false });
}

/**
 * The outputs the server lists (`GET /api/outputs`), or null for a server
 * that predates them: it has no such route, and answers with its page or a
 * 404.
 */
async function fetchOutputs(ctx) {
  const listed = await getJson(ctx.port, '/api/outputs');
  if (listed.ok && Array.isArray(listed.body?.outputs)) {
    return listed.body.outputs;
  }
  if (!listed.ok && listed.status !== 404) {
    throw new Error(`Could not list the engine's outputs: ${listed.body?.error ?? `HTTP ${listed.status}`}`);
  }
  return null;
}

/** The input `--input <path>` names: the file read, as JSON. A file that cannot be read is refused naming it. */
function readInputFile(path) {
  let text;
  try {
    text = readFileSync(resolve(path), 'utf8');
  } catch (err) {
    throw new Error(`--input ${path} cannot be read: ${err?.code === 'ENOENT' ? 'there is no such file' : (err?.message ?? err)}.`);
  }
  return readOutputInput(text, path);
}

/**
 * The flags of `command` typed on the command line, as `{ key, flag }`: an
 * output export refuses the ones it has no use for. The export command's
 * own flags are never the format command's, and are all an output's.
 */
function givenFlags(command) {
  return command.options
    .filter((option) => command.getOptionValueSource(option.attributeName()) === 'cli')
    .map((option) => ({ key: option.attributeName(), flag: option.long ?? option.short }));
}

/** The file name a response's Content-Disposition gives, or null. */
function fileNameOf(headers) {
  const disposition = headers?.get?.('content-disposition') ?? '';
  const match = /filename="([^"]+)"/i.exec(disposition);
  return match ? match[1] : null;
}

/** A name as the server writes it into a file name. */
function slugOf(text) {
  return String(text).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * `--all-configurations`: the rows come from `GET /api/configurations` (what
 * the server's render declared), and each is one export request — the
 * server renders a row other than the one on screen for that request alone.
 * `shapeIds: "all"` gives each row its own bodies; listed ids are the scene
 * on screen's, mapped onto each row's render. Every row is exported before
 * any file is written, so a row that fails leaves no partial set behind.
 */
async function exportEachConfiguration(ctx, opts, extension, body, detail, nameSuffix = '') {
  const table = await getJson(ctx.port, '/api/configurations');
  if (!table.ok) {
    throw new Error(`Could not read the model's configurations: ${table.body?.error ?? `HTTP ${table.status}`}`);
  }
  const names = Array.isArray(table.body?.names) ? table.body.names : [];
  if (names.length === 0) {
    process.stderr.write('Note: the model declares no configurations() table — exporting Default only.\n');
  }
  const targets = allConfigurationTargets(names, { outOption: opts.out, modelName: ctx.modelName, extension, suffix: nameSuffix });
  const files = await collectConfigurationExports(
    targets,
    (configuration) => postForBuffer(ctx.port, '/api/export', { ...body, configuration }),
    (result) => exportFailure(ctx, result),
  );
  for (const { configuration, outPath, buffer, headers } of files) {
    writeOutput(outPath, buffer, `${detail}, ${configuration}`);
    printWarnings(headers);
  }
}

/** What the server says about a file it wrote — a drawing whose curves had to be approximated — on stderr. */
function printWarnings(headers) {
  for (const warning of exportWarnings(headers)) {
    process.stderr.write(`Warning: ${warning}\n`);
  }
}

/** A failed export's message; a 404 means the server has no scene, which the export route words for the UI. */
function exportFailure(ctx, result) {
  if (result.status === 404) {
    return `The server on port ${ctx.port} has not rendered a model yet — open a model file in it first.`;
  }
  return responseError(result);
}

function isAssemblyFile(filePath) {
  return typeof filePath === 'string' && /\.assembly\.js$/i.test(filePath);
}

function stlBody(opts) {
  const scaleTo = opts.scaleTo ?? 'mm';
  if (!STL_SCALE_TARGETS.includes(scaleTo)) {
    throw new Error(`Invalid --scale-to "${scaleTo}". Expected one of: ${STL_SCALE_TARGETS.join(', ')}.`);
  }
  return { scaleTo, ...stlResolutionBody(opts) };
}

function stlResolutionBody(opts) {
  const linear = parseNumberOption(opts.linearDeflection, '--linear-deflection', { min: 0, exclusive: true });
  const angular = parseNumberOption(opts.angularDeflection, '--angular-deflection', { min: 0, exclusive: true });
  const requested = opts.resolution;

  if (requested !== undefined && !STL_RESOLUTIONS.includes(requested)) {
    throw new Error(`Invalid --resolution "${requested}". Expected one of: ${STL_RESOLUTIONS.join(', ')}.`);
  }

  const hasDeflection = linear !== undefined || angular !== undefined;
  if (hasDeflection && requested !== undefined && requested !== 'custom') {
    throw new Error(
      `--resolution ${requested} conflicts with the deflection flags, which imply --resolution custom.`,
    );
  }
  if (requested !== 'custom' && !hasDeflection) {
    return { resolution: requested ?? 'medium' };
  }
  if (linear === undefined || angular === undefined) {
    throw new Error(
      'Custom resolution needs both --linear-deflection <length> and --angular-deflection <deg>.',
    );
  }
  return {
    resolution: 'custom',
    customLinearDeflection: linear,
    customAngularDeflectionDeg: angular,
  };
}

function parseShapeIds(shapes) {
  if (shapes === undefined) {
    return null;
  }
  const tokens = shapes
    .flatMap((value) => String(value).split(','))
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) {
    throw new Error('--shapes needs at least one shape.');
  }
  return [...new Set(tokens)];
}

async function fetchShapes(ctx) {
  const result = await getJson(ctx.port, '/api/scene/shapes');
  if (result.status === 404) {
    throw new Error(
      `The server on port ${ctx.port} has not rendered a model yet — open a model file in it first.`,
    );
  }
  if (!result.ok) {
    throw new Error(`Could not list the scene's shapes: ${result.body?.error ?? `HTTP ${result.status}`}`);
  }
  return result.body?.shapes ?? [];
}

/** The feature each shape came out of, by scene-object id. */
async function fetchOwners(ctx, shapes) {
  if (shapes.length === 0) {
    return new Map();
  }
  const summary = await getJson(ctx.port, '/api/scene/summary');
  const owners = new Map();
  for (const object of summary.body?.objects ?? []) {
    if (typeof object?.id === 'string') {
      owners.set(object.id, object.name || object.kind || '');
    }
  }
  return owners;
}

function selectShapes(shapes, requested, owners) {
  if (shapes.length === 0) {
    throw new Error('The scene has no shapes to export.');
  }
  const available = shapes.map((s) => s.shapeId);
  if (!requested) {
    return available;
  }

  const selected = [];
  const unknown = [];
  for (const token of requested) {
    const matched = resolveShapeToken(shapes, owners, token);
    if (matched === null) {
      unknown.push(token);
      continue;
    }
    selected.push(...matched);
  }
  if (unknown.length > 0) {
    throw new Error(
      `Unknown shape${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.\n` +
        `Available ids: ${available.join(', ')}\n` +
        `Or pass a position (1-${shapes.length}) or a feature name (${featureNames(shapes, owners).join(', ')}).`,
    );
  }
  return [...new Set(selected)];
}

/**
 * A `--shapes` token is a shape id, a 1-based position in `--list-shapes`
 * order, or the name of the feature that produced it. Ids are minted fresh on
 * every render, so position and name are the handles that survive a re-run.
 * Returns the matching ids, or null when the token names nothing.
 */
function resolveShapeToken(shapes, owners, token) {
  const byId = shapes.filter((s) => s.shapeId === token);
  if (byId.length > 0) {
    return byId.map((s) => s.shapeId);
  }
  if (/^\d+$/.test(token)) {
    const position = Number(token);
    return position >= 1 && position <= shapes.length ? [shapes[position - 1].shapeId] : null;
  }
  const wanted = token.toLowerCase();
  const byName = shapes.filter((s) => (owners.get(s.sceneObjectId) ?? '').toLowerCase() === wanted);
  return byName.length > 0 ? byName.map((s) => s.shapeId) : null;
}

function featureNames(shapes, owners) {
  const names = shapes.map((s) => owners.get(s.sceneObjectId)).filter((name) => !!name);
  return [...new Set(names)];
}

/** `--list-shapes`: position, id, type, and the feature each shape came from. */
function printShapes(shapes, owners) {
  if (shapes.length === 0) {
    console.log('The scene has no shapes.');
    return;
  }

  const idWidth = Math.max(...shapes.map((s) => s.shapeId.length));
  const typeWidth = Math.max(...shapes.map((s) => (s.type ?? '').length));
  const positionWidth = String(shapes.length).length;
  console.log(`${shapes.length} shape${shapes.length === 1 ? '' : 's'}:`);
  shapes.forEach((shape, index) => {
    const position = String(index + 1).padStart(positionWidth);
    const owner = owners.get(shape.sceneObjectId) ?? '';
    console.log(
      `  ${position}  ${shape.shapeId.padEnd(idWidth)}  ${(shape.type ?? '').padEnd(typeWidth)}  ${owner}`.trimEnd(),
    );
  });
  console.log('\nPass --shapes a position, a feature name, or an id (ids change on every render).');
}

// ─── png ────────────────────────────────────────────────────────────────

async function runPngExport(opts) {
  const configuration = parseConfigurationOptions(opts, { allowAll: false });
  const body = { ...screenshotBody(opts), ...(configuration ? { configuration: configuration.name } : {}) };

  await withServer(opts, EXPORT_TASK, async (ctx) => {
    const png = await capturePng(ctx, opts, body);
    const outPath = resolveOut(opts.out, ctx.modelName, '.png');
    writeOutput(outPath, png, `${body.view.kind === 'named' ? body.view.name : 'current'} view`);
  });
}

function screenshotBody(opts) {
  const view = opts.view ?? 'iso-ftr';
  if (view !== 'current' && !NAMED_VIEWS.includes(view)) {
    throw new Error(`Invalid --view "${view}". Expected one of: current, ${NAMED_VIEWS.join(', ')}.`);
  }
  return {
    width: parseIntegerOption(opts.width, '--width', { min: 1, max: 8192 }) ?? 800,
    height: parseIntegerOption(opts.height, '--height', { min: 1, max: 8192 }) ?? 800,
    margin: parseNumberOption(opts.margin, '--margin', { min: 0 }) ?? 20,
    showGrid: opts.grid !== false,
    showAxes: opts.showAxes === true,
    transparent: opts.transparent === true,
    autoCrop: opts.autoCrop !== false,
    fitToModel: opts.fit !== false,
    view: view === 'current' ? { kind: 'current' } : { kind: 'named', name: view },
  };
}

/**
 * PNGs are rendered by a connected browser, so a capture either lands right
 * away (a UI is already there) or we wait for one to show up.
 */
async function capturePng(ctx, opts, body) {
  const first = await postForBuffer(ctx.port, '/api/screenshot', body);
  if (first.ok) {
    return first.buffer;
  }
  if (first.status !== 503) {
    throw new Error(`Screenshot failed: ${responseError(first)}`);
  }

  const url = `http://localhost:${ctx.port}`;
  if (ctx.mode === 'attached' && !opts.open) {
    throw new Error(
      `No FluidCAD UI is connected to the server on port ${ctx.port}, and PNGs are rendered in the browser.\n` +
        `Open ${url} in a browser, re-run with --open, or stop that server so the CLI can spawn its own.`,
    );
  }

  await waitForUiClient(ctx, opts, url);
  // The UI connects before it has built the scene; give it a moment.
  await sleep(UI_SETTLE_MS);

  const capture = await postForBuffer(ctx.port, '/api/screenshot', body);
  if (!capture.ok) {
    throw new Error(`Screenshot failed: ${responseError(capture)}`);
  }
  return capture.buffer;
}

async function waitForUiClient(ctx, opts, url) {
  process.stderr.write(`Waiting for a browser at ${url} to render the capture...\n`);
  if (opts.open) {
    open(url).catch((err) => {
      process.stderr.write(`Could not open a browser: ${err.message}\n`);
    });
  }

  const deadline = Date.now() + ctx.timeoutMs;
  for (;;) {
    const probe = await postForBuffer(ctx.port, '/api/screenshot', UI_PROBE);
    if (probe.status !== 503) {
      return;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out after ${Math.round(ctx.timeoutMs / 1000)}s waiting for a UI client at ${url}. ` +
          'Open that URL in a browser (or pass --open) — FluidCAD renders PNGs in the browser.',
      );
    }
    await sleep(1000);
  }
}

// ─── Output ─────────────────────────────────────────────────────────────

function resolveOut(outOption, name, extension) {
  return outOption ? resolve(outOption) : resolve(process.cwd(), `${name}${extension}`);
}

function writeOutput(outPath, bytes, detail) {
  const parent = dirname(outPath);
  if (!existsSync(parent)) {
    throw new Error(`Output directory does not exist: ${parent}`);
  }
  writeFileSync(outPath, bytes);
  console.log(`Wrote ${outPath} (${bytes.length} bytes, ${detail})`);
}
