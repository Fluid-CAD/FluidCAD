import { existsSync, writeFileSync } from 'fs';
import { basename, dirname, resolve } from 'path';
import open from 'open';
import { findEntry } from '../lib/workspace.js';
import {
  allConfigurationTargets,
  collectConfigurationExports,
  defaultSelector,
  parseConfigurationOptions,
} from '../lib/export-configurations.js';
import {
  DRAWING_PLANES,
  FLAT_HELP,
  SVG_PAGE_HELP,
  collectOption,
  drawingPlanesHelp,
  exportWarnings,
  flatOutPaths,
  parseDrawingOptions,
  parseFlatOptions,
} from '../lib/export-drawing.js';
import {
  discoverInstance,
  getFreePort,
  getJson,
  postForBuffer,
  probeHealth,
  responseError,
  sleep,
  startEphemeralServer,
} from '../lib/server-client.js';

/**
 * `fluidcad export step|stl|dxf|svg|png` — the export and screenshot HTTP APIs from a
 * terminal. Against a running server the scene it already serves is the one
 * exported; with nothing running the CLI forks a server, renders the entry
 * file, exports, and reaps it.
 *
 * PNG is the exception to "fully headless": the screenshot pipeline renders in
 * a connected browser, so a UI client must be on the other end.
 */

const NAMED_VIEWS = [
  'front', 'back', 'left', 'right', 'top', 'bottom',
  'iso-ftr', 'iso-fbr', 'iso-ftl', 'iso-fbl',
  'iso-btr', 'iso-bbr', 'iso-btl', 'iso-bbl',
];

const STL_RESOLUTIONS = ['coarse', 'medium', 'fine', 'custom'];
/** STL has no unit; slicers assume mm, so that is the default target. */
const STL_SCALE_TARGETS = ['mm', 'document'];

/** Grace for a freshly-connected UI to build the scene before we capture it. */
const UI_SETTLE_MS = 2000;

/** Cheap capture used only to detect that a UI client is answering. */
const UI_PROBE = { width: 64, height: 64, autoCrop: false, fitToModel: false, transparent: true };

// ─── Command wiring ─────────────────────────────────────────────────────

export function registerExportCommand(program) {
  const exportCommand = program
    .command('export')
    .description('Export the model to a STEP, STL, DXF, SVG, or PNG file');

  withCommonOptions(exportCommand.command('step'))
    .description('Export the model as a STEP file (an assembly exports as one STEP assembly)')
    .option('--shapes <ids...>', 'shapes to export by position, feature name, or id (defaults to every solid and surface; on an assembly, to the whole assembly)')
    .option('--list-shapes', 'print the scene\'s shapes and exit without exporting')
    .option('--no-colors', 'write plain geometry instead of per-shape colors')
    .option('--all-configurations', 'export every configurations() row: <model>.step for Default, <model>-<Row>.step per row')
    .addHelpText('after', CONFIGURATION_HELP)
    .action(runner(runStepExport));

  withCommonOptions(exportCommand.command('stl'))
    .description('Export the model as an STL mesh (an assembly exports as one mesh of every placed part)')
    .option('--shapes <ids...>', 'shapes to export by position, feature name, or id (defaults to every solid and surface; on an assembly, to the whole assembly)')
    .option('--list-shapes', 'print the scene\'s shapes and exit without exporting')
    .option('--resolution <r>', `mesh resolution: ${STL_RESOLUTIONS.join(', ')} (default: medium)`)
    .option('--linear-deflection <length>', 'custom linear deflection in document units (implies --resolution custom)')
    .option('--angular-deflection <deg>', 'custom angular deflection in degrees (implies --resolution custom)')
    .option('--scale-to <target>', 'write the mesh in mm (what slicers expect) or in the document\'s units: mm, document', 'mm')
    .option('--all-configurations', 'export every configurations() row: <model>.stl for Default, <model>-<Row>.stl per row')
    .addHelpText('after', CONFIGURATION_HELP)
    .action(runner(runStlExport));

  withCommonOptions(exportCommand.command('dxf'))
    .description('Export a 2D drawing of the model\'s view on a standard plane as a DXF file (an assembly is drawn whole, every part where it sits)')
    .option('--plane <name>', `the plane the model is drawn on (required): ${Object.keys(DRAWING_PLANES).join(', ')}`)
    .option('--hidden-lines', 'draw the edges behind the model too, dashed, on their own HIDDEN layer')
    .option('--tangent-edges', 'draw smooth edges such as a fillet\'s borders, on their own TANGENT layer')
    .option('--shapes <ids...>', 'shapes to draw by position, feature name, or id (defaults to every solid and surface; on an assembly, to the whole assembly)')
    .option('--list-shapes', 'print the scene\'s shapes and exit without exporting')
    .option('--all-configurations', 'export every configurations() row: <model>-<view>.dxf for Default, <model>-<Row>-<view>.dxf per row')
    .option('--flat', 'the flat pattern of every sheet metal part, one file each, instead of a view on a plane')
    .option('--layer <kind=changes>', 'with --flat: one kind of line\'s layer, e.g. bend-up=color:5,linetype:dashed (repeatable)', collectOption)
    .option('--bend-lines <on|off>', 'with --flat: write the bend lines or leave them out (default: the layer table\'s)')
    .addHelpText('after', drawingPlanesHelp('dxf'))
    .addHelpText('after', FLAT_HELP)
    .addHelpText('after', CONFIGURATION_HELP)
    .action(runner((opts) => runDrawingExport('dxf', opts)));

  withCommonOptions(exportCommand.command('svg'))
    .description('Export a 2D drawing of the model\'s view on a standard plane as an SVG file (an assembly is drawn whole, every part where it sits)')
    .option('--plane <name>', `the plane the model is drawn on (required): ${Object.keys(DRAWING_PLANES).join(', ')}`)
    .option('--hidden-lines', 'draw the edges behind the model too, dashed, in their own "hidden" layer')
    .option('--tangent-edges', 'draw smooth edges such as a fillet\'s borders, in their own "tangent" layer')
    .option('--stroke-width <mm>', 'stroke width of the visible edges, in millimetres on paper (default: 0.25)')
    .option('--margin <mm>', 'blank margin around the drawing, in millimetres on paper (default: 5)')
    .option('--shapes <ids...>', 'shapes to draw by position, feature name, or id (defaults to every solid and surface; on an assembly, to the whole assembly)')
    .option('--list-shapes', 'print the scene\'s shapes and exit without exporting')
    .option('--all-configurations', 'export every configurations() row: <model>-<view>.svg for Default, <model>-<Row>-<view>.svg per row')
    .option('--flat', 'the flat pattern of every sheet metal part, one file each, instead of a view on a plane')
    .option('--layer <kind=changes>', 'with --flat: one kind of line\'s layer, e.g. bend-up=color:5,linetype:dashed (repeatable)', collectOption)
    .option('--bend-lines <on|off>', 'with --flat: write the bend lines or leave them out (default: the layer table\'s)')
    .addHelpText('after', drawingPlanesHelp('svg'))
    .addHelpText('after', SVG_PAGE_HELP)
    .addHelpText('after', FLAT_HELP)
    .addHelpText('after', CONFIGURATION_HELP)
    .action(runner((opts) => runDrawingExport('svg', opts)));

  withCommonOptions(exportCommand.command('png'))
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
    .action(runner(runPngExport));
}

function withCommonOptions(command) {
  return command
    .option('-w, --workspace <path>', 'workspace directory (defaults to cwd)')
    .option('-e, --entry <file>', 'entry model file: .part.js, .assembly.js or .fluid.js (auto-detected if only one exists)')
    .option('-o, --out <path>', 'output file (defaults to <entry>.<ext> in the current directory)')
    .option('-p, --port <port>', 'export from the running server on this port instead of discovering one')
    .option('--timeout <sec>', 'seconds to wait for the server to come up (and for a UI client, for png)', '60')
    .option('--configuration <name>', 'the configurations() row to export (Default for the param() literals); defaults to the row on screen');
}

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
 */
function runner(fn) {
  return async (opts) => {
    try {
      await fn(opts);
    } catch (err) {
      console.error(err?.message ?? err);
      process.exit(1);
    }
  };
}

// ─── step / stl ─────────────────────────────────────────────────────────

function runStepExport(opts) {
  return runShapeExport('step', opts, { includeColors: opts.colors !== false });
}

function runStlExport(opts) {
  // Flag combinations are settled before anything is spawned.
  return runShapeExport('stl', opts, stlBody(opts));
}

/**
 * A drawing (`dxf`, `svg`) is one view: the plane — and an SVG's page — is
 * settled before anything is spawned, and without -o the file is named
 * after the view (`bracket-top.dxf`), since one part is usually drawn on
 * several planes.
 */
function runDrawingExport(format, opts) {
  if (opts.flat) {
    return runFlatExport(format, opts);
  }
  if (opts.layer !== undefined || opts.bendLines !== undefined) {
    throw new Error('--layer and --bend-lines are flat pattern options: add --flat.');
  }
  // --list-shapes prints the scene and exports nothing: it needs no plane.
  if (opts.listShapes && opts.plane === undefined) {
    return runShapeExport(format, opts, {});
  }
  const { body, view } = parseDrawingOptions(opts, format);
  return runShapeExport(format, opts, body, `-${view}`);
}

/**
 * `nameSuffix` closes the default output name (a drawing's `-top`); a path
 * given with -o is used as it is.
 */
async function runShapeExport(format, opts, formatBody, nameSuffix = '') {
  const requested = parseShapeIds(opts.shapes);
  const configurations = parseConfigurationOptions(opts);
  const configurationBody = configurations?.kind === 'one' ? { configuration: configurations.name } : {};

  await withServer(opts, async (ctx) => {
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
  });
}

/**
 * `--flat`: the flat pattern of every sheet metal part the server's scene
 * holds (`GET /api/flat-pattern`), one export request each. Every part is
 * exported before any file is written, so a part that cannot be unfolded
 * leaves no partial set behind, and is named in the failure.
 */
async function runFlatExport(format, opts) {
  // The engine's own reader of a --layer option: the CLI and the server agree on the words.
  const { FlatLayers } = await import('../../lib/dist/io/drawing/flat-layers.js');
  const body = parseFlatOptions(opts, format, (text) => FlatLayers.parseOption(text));
  await withServer(opts, async (ctx) => {
    const listed = await getJson(ctx.port, '/api/flat-pattern');
    if (!listed.ok) {
      throw new Error(listed.status === 404
        ? `The server on port ${ctx.port} has not rendered a model yet, or it cannot unfold sheet metal.`
        : `Could not read the model's sheet metal parts: ${listed.body?.error ?? `HTTP ${listed.status}`}`);
    }
    const parts = Array.isArray(listed.body?.parts) ? listed.body.parts : [];
    if (parts.length === 0) {
      throw new Error('The model has no sheet metal part to unfold.');
    }
    const files = [];
    for (const part of parts) {
      const name = parts.length > 1 ? `${part.label}: ` : '';
      if (part.error) {
        throw new Error(`Export failed: ${name}${part.error.message}`);
      }
      const result = await postForBuffer(ctx.port, '/api/export', { ...body, part: part.shapeId });
      if (!result.ok) {
        throw new Error(`Export failed: ${name}${exportFailure(ctx, result)}`);
      }
      files.push({ label: part.label, fileName: fileNameOf(result.headers) ?? `${ctx.modelName}-flat.${format}`, buffer: result.buffer, headers: result.headers });
    }
    const outPaths = flatOutPaths(files, { outOption: opts.out, modelSlug: slugOf(ctx.modelName), extension: `.${format}` });
    files.forEach((file, index) => {
      writeOutput(outPaths[index], file.buffer, `flat pattern of ${file.label}`);
      printWarnings(file.headers);
    });
  });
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

  await withServer(opts, async (ctx) => {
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

// ─── Server resolution ──────────────────────────────────────────────────

/**
 * Hand `run` a server to export from: the one already serving this workspace,
 * or a fresh one that dies with the command.
 */
async function withServer(opts, run) {
  const workspace = resolve(opts.workspace ?? process.cwd());
  const timeoutMs = parseTimeout(opts.timeout);

  const attachedPort = await resolveAttachedPort(workspace, opts.port);
  if (attachedPort !== null) {
    const served = await attachedModel(attachedPort, workspace, opts.entry);
    return run({ mode: 'attached', port: attachedPort, workspace, timeoutMs, file: served.file, modelName: served.modelName });
  }

  const entry = findEntry(workspace, opts.entry);
  const port = await getFreePort();
  process.stderr.write(`Starting FluidCAD and rendering ${basename(entry)}...\n`);
  const server = await startEphemeralServer({
    workspacePath: workspace,
    entry,
    port,
    deadlineAt: Date.now() + timeoutMs,
  });

  try {
    return await run({
      mode: 'ephemeral',
      port,
      workspace,
      timeoutMs,
      entry,
      file: entry,
      modelName: modelName(entry),
    });
  } finally {
    server.kill();
  }
}

async function resolveAttachedPort(workspace, portOption) {
  if (portOption !== undefined) {
    const port = parseIntegerOption(portOption, '--port', { min: 1, max: 65535 });
    if (!(await probeHealth(port))) {
      throw new Error(
        `No FluidCAD server is responding on port ${port}. ` +
          'Start one with `fluidcad serve`, or drop --port to let the CLI spawn its own.',
      );
    }
    return port;
  }
  const instance = await discoverInstance(workspace);
  return instance ? instance.port : null;
}

/**
 * The file the running server is serving and the output name derived from it
 * — that scene is what gets exported, whether or not `--entry` agrees.
 */
async function attachedModel(port, workspace, entryOption) {
  const summary = await getJson(port, '/api/scene/summary');
  const served = summary.ok && typeof summary.body?.file === 'string' ? summary.body.file : null;

  if (entryOption) {
    const entry = findEntry(workspace, entryOption);
    if (served && resolve(served) !== entry) {
      process.stderr.write(
        `Warning: a FluidCAD server is already running on port ${port} — exporting ${basename(served)}, ` +
          `not ${basename(entry)}. Stop that server to export a different file.\n`,
      );
    }
    const file = served ?? entry;
    return { file, modelName: modelName(file) };
  }
  if (served) {
    return { file: served, modelName: modelName(served) };
  }
  const entry = tryFindEntry(workspace);
  return { file: entry, modelName: entry ? modelName(entry) : 'model' };
}

function tryFindEntry(workspace) {
  try {
    return findEntry(workspace);
  } catch {
    // Zero or several candidates: the running server's scene is what counts,
    // and we only wanted a name for the output file.
    return null;
  }
}

// ─── Output ─────────────────────────────────────────────────────────────

function modelName(filePath) {
  const base = basename(filePath).replace(/\.(fluid|assembly|part)\.js$/i, '').replace(/\.js$/i, '');
  return base || 'model';
}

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

// ─── Option parsing ─────────────────────────────────────────────────────

function parseTimeout(value) {
  const seconds = parseNumberOption(value, '--timeout', { min: 0, exclusive: true }) ?? 60;
  return seconds * 1000;
}

function parseNumberOption(value, flag, { min, exclusive = false } = {}) {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ${flag} "${value}": expected a number.`);
  }
  if (min !== undefined && (exclusive ? parsed <= min : parsed < min)) {
    throw new Error(`Invalid ${flag} "${value}": expected a number ${exclusive ? 'greater than' : 'of at least'} ${min}.`);
  }
  return parsed;
}

function parseIntegerOption(value, flag, { min, max } = {}) {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    throw new Error(`Invalid ${flag} "${value}": expected a whole number.`);
  }
  if ((min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
    throw new Error(`Invalid ${flag} "${value}": expected a whole number between ${min} and ${max}.`);
  }
  return parsed;
}
