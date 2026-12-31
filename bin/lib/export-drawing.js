/**
 * `fluidcad export dxf` and `fluidcad export svg`: the plane flag, the
 * request body it becomes, the sheets of a drawing file (`--sheet`,
 * `--strict`, a DXF's `--text-outlines`) and the warnings a drawing comes back with — kept
 * free of I/O so they are testable on their own
 * (`bin/tests/export-drawing.test.ts`).
 */

import { dirname, relative, resolve as resolvePath, sep } from 'path';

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
export function parsePageLength(flag, raw, { allowZero }) {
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

// ─── Sheets of a drawing file ────────────────────────────────────────────

/**
 * What `fluidcad export svg` and `fluidcad export dxf` say about a drawing
 * file, after the planes.
 */
export function sheetHelp(format = 'svg') {
  const own = format === 'dxf'
    ? `
  The DXF is in millimetres of paper, origin at the sheet's bottom-left
  corner: native LINE, ARC, CIRCLE, ELLIPSE and SPLINE entities at the size
  they have on the paper, on one layer per kind of line for all views
  (VISIBLE, HIDDEN, TANGENT, HIDDEN-TANGENT) beside BORDER, TITLE-BLOCK and
  TEXT, each layer with its colour, line type and lineweight. Text is
  written as TEXT entities in the sheet's font (Liberation Sans); a program
  without that font draws it in another. --text-outlines writes each
  letter's outline as curves instead, the same everywhere and no longer
  editable as text.
    fluidcad export dxf --text-outlines`
    : `
  --stroke-width replaces the sheet's own line widths.`;
  return `
Drawing files (*.drawing.js):
  When the entry is a drawing file, ${format} exports its sheets instead of a view
  on a plane: each sheet as the page shows it, with its border, its title
  block and every view at its place and scale, in millimetres on the paper.
  The views are set in the file, so --plane, --hidden-lines, --tangent-edges,
  --margin, --shapes, --configuration and --flat do not apply and are
  refused. Without --plane the project's drawing file is the entry when it
  has exactly one; -e names another.
    fluidcad export ${format}                       → bracket.${format} (a drawing of one sheet)
    fluidcad export ${format} -e bracket.drawing.js → bracket-1.${format}, bracket-2.${format} (of two)
    fluidcad export ${format} --sheet 2 -o details.${format}
    fluidcad export ${format} --sheet Details --strict
  --sheet picks one sheet by its number, from 1, or by its name; without it
  every sheet is written, numbered when there are several (with -o, its
  path minus the extension is the base name). A view that did not build is
  left off its sheet with a warning; --strict fails the export instead and
  writes nothing.${own}`;
}

/** The SVG subcommand's drawing file help. */
export const SHEET_HELP = sheetHelp('svg');

/** Whether `filePath` is a drawing file, whose export is its sheets. */
export function isDrawingFile(filePath) {
  return typeof filePath === 'string' && /\.drawing\.js$/i.test(filePath);
}

/** The flags that set a model's view or pick its bodies, each as the option key commander gives it. */
const NOT_SHEET_FLAGS = [
  ['plane', '--plane'],
  ['hiddenLines', '--hidden-lines'],
  ['tangentEdges', '--tangent-edges'],
  ['margin', '--margin'],
  ['shapes', '--shapes'],
  ['listShapes', '--list-shapes'],
  ['configuration', '--configuration'],
  ['allConfigurations', '--all-configurations'],
];

/**
 * The flags of an export of a drawing file's sheets as the request body
 * `POST /api/export` takes beside the format: `--sheet` (a number from 1,
 * or a name), `--strict`, an SVG's `--stroke-width` and a DXF's
 * `--text-outlines`. What belongs to a model's view on a plane is refused,
 * saying the views are set in the drawing file.
 */
export function parseSheetOptions(opts, format = 'svg') {
  if (format !== 'svg' && format !== 'dxf') {
    throw new Error(`A drawing file's sheets are exported as SVG or DXF, not ${String(format).toUpperCase()}: use fluidcad export svg or fluidcad export dxf.`);
  }
  const takes = format === 'dxf' ? '--sheet, --strict and --text-outlines' : '--sheet, --strict and --stroke-width';
  const refused = NOT_SHEET_FLAGS.filter(([key]) => opts[key] !== undefined && opts[key] !== false).map(([, flag]) => flag);
  if (refused.length > 0) {
    throw new Error(
      `${refused.join(', ')} ${refused.length === 1 ? 'does' : 'do'} not apply to a drawing file: its views are set in the file, `
        + `and an export writes its sheets. A drawing file takes ${takes}.`,
    );
  }
  let sheet;
  if (opts.sheet !== undefined) {
    const text = String(opts.sheet).trim();
    if (text === '') {
      throw new Error('--sheet needs a sheet: its number, from 1, or its name.');
    }
    sheet = /^\d+$/.test(text) ? text : String(opts.sheet);
  }
  if (format !== 'dxf' && opts.textOutlines !== undefined && opts.textOutlines !== false) {
    throw new Error('--text-outlines is a DXF option: the text of a sheet\'s SVG is always its letters\' outlines.');
  }
  const strokeWidth = parsePageLength('--stroke-width', opts.strokeWidth, { allowZero: false });
  return {
    ...(sheet !== undefined ? { sheet } : {}),
    ...(opts.strict === true ? { strict: true } : {}),
    ...(strokeWidth !== undefined ? { strokeWidth } : {}),
    ...(opts.textOutlines === true ? { text: 'outlines' } : {}),
  };
}

/**
 * Where each sheet's file goes: the server's name for it (`<file>.svg`, or
 * `<file>-<n>.svg` for sheet n of several; `.dxf` for a DXF, with
 * `extension` saying so) in the current directory, or
 * with -o its path for one sheet and its path minus the extension, then
 * `-<n>`, for several. `files` are `{ fileName, sheet }`, the sheet by its
 * number.
 */
export function sheetOutPaths(files, { outOption, extension = '.svg', cwd = process.cwd() }) {
  if (!outOption) {
    return files.map((file) => resolvePath(cwd, file.fileName));
  }
  const out = resolvePath(outOption);
  if (files.length === 1) {
    return [out];
  }
  const base = out.toLowerCase().endsWith(extension.toLowerCase()) ? out.slice(0, -extension.length) : out;
  return files.map((file) => `${base}-${file.sheet}${extension}`);
}

// ─── Flat pattern (`--flat`) ─────────────────────────────────────────────

export const FLAT_HELP = `
Flat pattern (--flat):
  --flat is --output flat-pattern. Every sheet metal part of the model
  unfolded, one file each: <model>-flat.<ext>, or <model>-<part>-flat.<ext>
  when there are several (with -o, its path minus the extension is the base
  name). Parts whose names make the same file name are numbered from the
  second on (<model>-<part>-2-flat.<ext>). On an assembly each part is
  written once, in its own frame, however many times it is inserted; a
  configuration is a part of its own (<model>-tray-long-flat.<ext>).
  --manifest also writes
  <model>-flat-manifest.json (with -o, <base>-manifest.json): each part's
  file, how many to cut, its material and property() values, its
  thickness, its size, and where the flat sits from the part's origin
  (--output flat-manifest). --slabs unfolds the plain flat plates too:
  solids of one thickness that no sheet metal tool built, such as a
  laser-cut panel modelled as an extrude, each written as its outline and
  its holes. A body that is no flat plate (a bolt, a bent bracket) is then
  left out, with a note that says why. The flat is seen from above with the first wall of the part on
  the bench, its sketch-plane side down; another face is chosen in the
  app's flat pane (Set Face), not here. Each kind of line has its own
  layer — the outline (outer), the cut-outs (inner), the bend lines
  (bend-up, bend-down) and the bend extents (bend-extent, off by default) —
  with the project's saved table (fluidcad.json "flatExport") over the
  defaults. --layer changes one kind for this export, and may be given
  again:
    --layer bend-up=color:5,linetype:dashed --layer outer=name:CUT,color:6
    --layer bend-extent=export:on
  Keys: name, color (an AutoCAD colour index 1-255), linetype (continuous,
  dashed, chain), export (on, off). --bend-lines off leaves both bend
  lines out (--option bendLines=off).`;

/**
 * Where the flat patterns' manifest goes: the server's name for it
 * (`<model>-flat-manifest.json`) in the current directory, or with -o its
 * path minus the drawing's extension, then `-manifest.json`, beside the
 * flats.
 */
export function flatManifestOutPath(fileName, { outOption, extension, cwd = process.cwd() }) {
  if (!outOption) {
    return resolvePath(cwd, fileName);
  }
  const out = resolvePath(outOption);
  const base = out.toLowerCase().endsWith(extension.toLowerCase()) ? out.slice(0, -extension.length) : out;
  return `${base}-manifest.json`;
}

/**
 * The manifest's text with each part's `file` naming the file the CLI
 * wrote for that part (`written`: `{ part, path }`, the part by its
 * label), relative to the manifest's directory, so it still points at the
 * flats when -o renamed them. Parts that share a label (two bodies of one
 * part) take their files in turn: the manifest lists the parts in the order
 * they were written. A part the CLI wrote no file for keeps the server's
 * name. Written back as the server wrote it: two spaces, a newline at the
 * end.
 */
export function manifestWithFiles(text, written, manifestPath) {
  const manifest = JSON.parse(text);
  const at = dirname(manifestPath);
  const paths = Map.groupBy(written, ({ part }) => part);
  for (const row of Array.isArray(manifest?.parts) ? manifest.parts : []) {
    const path = paths.get(row?.part)?.shift()?.path;
    if (typeof path === 'string') {
      row.file = relative(at, path).split(sep).join('/');
    }
  }
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** Commander's collector for a repeatable option. */
export function collectOption(value, previous) {
  return [...(previous ?? []), value];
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

/**
 * The `n`th of several flats that would all be written at `path`: the
 * number goes after the part's name, where the engine puts it
 * (`<model>-<part>-2-flat.<ext>`, or with -o `<base>-<part>-2.<ext>`).
 */
export function numberedFlatPath(path, n, extension) {
  const tail = path.endsWith(`-flat${extension}`) ? `-flat${extension}` : extension;
  return `${path.slice(0, -tail.length)}-${n}${tail}`;
}
