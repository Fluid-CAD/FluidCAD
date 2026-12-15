/**
 * `fluidcad export dxf` and `fluidcad export svg`: the plane flag, the
 * request body it becomes and the warnings a drawing comes back with — kept
 * free of I/O so they are testable on their own
 * (`bin/tests/export-drawing.test.ts`).
 */

import { resolve as resolvePath } from 'path';

/**
 * The standard planes a drawing can be made on, each with the view it shows
 * — where the viewer stands. Six planes, each under its axis name and its
 * view name; the server knows the same twelve.
 */
export const DRAWING_PLANES = {
  top: 'top',
  xy: 'top',
  bottom: 'bottom',
  '-xy': 'bottom',
  front: 'front',
  xz: 'front',
  back: 'back',
  '-xz': 'back',
  right: 'right',
  yz: 'right',
  left: 'left',
  '-yz': 'left',
};

/** The response header a drawing's warnings travel in: a URI-encoded JSON array of strings. */
export const EXPORT_WARNINGS_HEADER = 'x-fluidcad-export-warnings';

/**
 * The planes as the help of a drawing subcommand (`dxf`, `svg`) lists them:
 * one line per view, with what the viewer looks along.
 */
export function drawingPlanesHelp(format) {
  return `
Planes (--plane), each by its view name or its axis name:
  top     xy    looking down the Z axis: X to the right, Y up
  bottom  -xy   looking up the Z axis
  front   xz    looking along +Y, from the −Y side: X to the right, Z up
  back    -xz   looking along −Y
  right   yz    looking along −X, from the +X side: Y to the right, Z up
  left    -yz   looking along +X

The drawing is the model's view on that plane with hidden lines removed, at
model coordinates in the document's unit: a point at (12, 7, z) is at (12, 7)
in a top view. Several solids are drawn together, one hiding another.
Without -o the file is named after the view:
  fluidcad export ${format} --plane top     → bracket-top.${format}
  fluidcad export ${format} --plane front --hidden-lines -o drawings/bracket-front.${format}`;
}

/** The DXF subcommand's planes help. */
export const DRAWING_PLANES_HELP = drawingPlanesHelp('dxf');

/** What `fluidcad export svg` says about its page, after the planes. */
export const SVG_PAGE_HELP = `
Page:
  One SVG unit is one document unit, and the page has the drawing's physical
  size (mm for a metric document, in for an imperial one), so it prints and
  cuts 1:1. --stroke-width and --margin are millimetres on paper whatever
  the document's unit; hidden and tangent edges are drawn at half the width.
  SVG's Y runs down the page, so X is the model's own and Y is measured down
  from the drawing's top edge: the picture is the right way up.
  The file has no script, style sheet or external reference.`;

/**
 * A page length flag (`--stroke-width`, `--margin`) as millimetres;
 * undefined when the flag was not given. `allowZero` is the margin's: a
 * stroke of no width draws nothing.
 */
function parsePageLength(flag, raw, { allowZero }) {
  if (raw === undefined) {
    return undefined;
  }
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
  const valid = String(raw).trim() !== '' && Number.isFinite(value) && (allowZero ? value >= 0 : value > 0);
  if (!valid) {
    throw new Error(`Invalid ${flag} "${raw}". Expected a number of millimetres${allowZero ? ', 0 or more' : ' greater than 0'}.`);
  }
  return value;
}

/**
 * The drawing flags as a request: `body` is what `POST /api/export` takes
 * beside the format and the selector, `view` the view the plane shows (the
 * default file name ends in it). `--plane` is required: a drawing is a view,
 * and no view suits every part. `format` `'svg'` reads the page flags too
 * (`--stroke-width`, `--margin`, millimetres on paper).
 */
export function parseDrawingOptions(opts, format = 'dxf') {
  const requested = typeof opts.plane === 'string' ? opts.plane.trim().toLowerCase() : opts.plane;
  if (requested === undefined || requested === '') {
    throw new Error(`--plane is required: the plane the model is drawn on. One of: ${Object.keys(DRAWING_PLANES).join(', ')}.`);
  }
  if (!Object.hasOwn(DRAWING_PLANES, requested)) {
    throw new Error(`Invalid --plane "${opts.plane}". Expected one of: ${Object.keys(DRAWING_PLANES).join(', ')}.`);
  }
  const strokeWidth = format === 'svg' ? parsePageLength('--stroke-width', opts.strokeWidth, { allowZero: false }) : undefined;
  const margin = format === 'svg' ? parsePageLength('--margin', opts.margin, { allowZero: true }) : undefined;
  return {
    view: DRAWING_PLANES[requested],
    body: {
      plane: requested,
      ...(opts.hiddenLines === true ? { hiddenLines: true } : {}),
      ...(opts.tangentEdges === true ? { tangentEdges: true } : {}),
      ...(strokeWidth !== undefined ? { strokeWidth } : {}),
      ...(margin !== undefined ? { margin } : {}),
    },
  };
}

/**
 * The warnings of an export response — what the drawing had to approximate.
 * Empty when the header is absent or is not the list it should be: a note
 * the CLI cannot read is not worth failing a written file over.
 */
export function exportWarnings(headers) {
  const raw = headers?.get?.(EXPORT_WARNINGS_HEADER);
  if (typeof raw !== 'string' || raw === '') {
    return [];
  }
  try {
    const parsed = JSON.parse(decodeURIComponent(raw));
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string' && entry.length > 0) : [];
  } catch {
    return [];
  }
}

// ─── Flat pattern (`--flat`) ─────────────────────────────────────────────

/** The drawing flags that make no sense on a flat pattern, by their option key and flag. */
const NOT_FLAT_FLAGS = [
  ['plane', '--plane'],
  ['hiddenLines', '--hidden-lines'],
  ['tangentEdges', '--tangent-edges'],
  ['shapes', '--shapes'],
  ['listShapes', '--list-shapes'],
  ['allConfigurations', '--all-configurations'],
  ['configuration', '--configuration'],
];

export const FLAT_HELP = `
Flat pattern (--flat):
  Every sheet metal part of the model unfolded, one file each:
  <model>-flat.<ext>, or <model>-<part>-flat.<ext> when there are several
  (with -o, its path minus the extension is the base name). The flat is
  seen from above with the first wall of the part on the bench, its
  sketch-plane side down; another face is chosen in the app's flat pane
  (Set Face), not here. Each kind of line has its own layer — the
  outline (outer), the cut-outs (inner), the bend lines (bend-up,
  bend-down) and the bend extents (bend-extent, off by default) — with the
  project's saved table (fluidcad.json "flatExport") over the defaults.
  --layer changes one kind for this export, and may be given again:
    --layer bend-up=color:5,linetype:dashed --layer outer=name:CUT,color:6
    --layer bend-extent=export:on
  Keys: name, color (an AutoCAD colour index 1-255), linetype (continuous,
  dashed, chain), export (on, off). --bend-lines off leaves both bend
  lines out.`;

/** Commander's collector for a repeatable option. */
export function collectOption(value, previous) {
  return [...(previous ?? []), value];
}

/**
 * The `--flat` flags as a request body: the layer changes (`--layer`,
 * `--bend-lines`) and an SVG's page flags. `parseOption` is the engine's
 * `FlatLayers.parseOption`, which reads one `--layer` and throws, worded,
 * on one it cannot. A flag that belongs to a view on a plane is refused.
 */
export function parseFlatOptions(opts, format, parseOption) {
  const stray = NOT_FLAT_FLAGS.filter(([key]) => opts[key] !== undefined && opts[key] !== false).map(([, flag]) => flag);
  if (stray.length > 0) {
    throw new Error(`${stray.join(', ')} ${stray.length === 1 ? 'does' : 'do'} not apply to --flat: a flat pattern is not a view on a plane, and every sheet metal part is written.`);
  }
  const layers = {};
  for (const text of opts.layer ?? []) {
    let parsed;
    try {
      parsed = parseOption(text);
    } catch (err) {
      // The engine's message names the option already: `--layer etch=color:3: unknown kind of line "etch"; …`.
      throw new Error(err?.message ?? String(err));
    }
    layers[parsed.kind] = { ...(layers[parsed.kind] ?? {}), ...parsed.change };
  }
  if (opts.bendLines !== undefined) {
    const value = String(opts.bendLines).trim().toLowerCase();
    if (value !== 'on' && value !== 'off') {
      throw new Error(`Invalid --bend-lines "${opts.bendLines}". Expected on or off.`);
    }
    for (const kind of ['bend-up', 'bend-down']) {
      layers[kind] = { ...(layers[kind] ?? {}), export: value === 'on' };
    }
  }
  const strokeWidth = format === 'svg' ? parsePageLength('--stroke-width', opts.strokeWidth, { allowZero: false }) : undefined;
  const margin = format === 'svg' ? parsePageLength('--margin', opts.margin, { allowZero: true }) : undefined;
  return {
    format,
    flat: true,
    ...(Object.keys(layers).length > 0 ? { layers } : {}),
    ...(strokeWidth !== undefined ? { strokeWidth } : {}),
    ...(margin !== undefined ? { margin } : {}),
  };
}

/**
 * Where each part's file goes: the server's name for it
 * (`<model>[-<part>]-flat.<ext>`) in the current directory, or with -o its
 * path for one part and its path minus the extension, then `-<part>`, for
 * several.
 */
export function flatOutPaths(files, { outOption, modelSlug, extension, cwd = process.cwd() }) {
  if (!outOption) {
    return files.map((file) => resolvePath(cwd, file.fileName));
  }
  const out = resolvePath(outOption);
  if (files.length === 1) {
    return [out];
  }
  const base = out.toLowerCase().endsWith(extension.toLowerCase()) ? out.slice(0, -extension.length) : out;
  return files.map((file) => {
    // The server's name is <model>-<part>-flat.<ext>: the part's piece follows the model's.
    const stem = file.fileName.slice(0, -extension.length).replace(/-flat$/, '');
    const piece = stem.startsWith(`${modelSlug}-`) ? stem.slice(modelSlug.length + 1) : stem;
    return `${base}-${piece}${extension}`;
  });
}
