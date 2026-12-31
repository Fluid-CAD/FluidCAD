import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import { Bytes } from '../bytes.ts';
import { Router, type RouteResponse } from '../http/router.ts';
import { ShapeExportSelection, type FluidCadServer, type ScratchRender } from '../fluidcad-server/index.ts';
import type { AssemblyExportPose, DrawingExportOptions, ExportOptions, SolidExportOptions } from '../../../lib/dist/index.js';
import { STANDARD_PLANES, isStandardPlane, standardPlaneView } from '../../../lib/dist/math/plane.js';
import { FLAT_PATTERN_OUTPUT, OutputExports, OutputRequests, SOLID_ONLY_OPTIONS, straySvgOptions } from './output-exports.ts';
import { SheetExports } from './sheet-exports.ts';
import { detectKind } from '../file-kind.ts';

/** The formats that write the solids themselves. */
const SOLID_FORMATS = ['step', 'stl'] as const;
/** The formats that write a 2D drawing of the solids' view on a plane. */
const DRAWING_FORMATS = ['dxf', 'svg'] as const;

type SolidFormat = typeof SOLID_FORMATS[number];
type DrawingFormat = typeof DRAWING_FORMATS[number];

const MIME_TYPES: Record<SolidFormat | DrawingFormat, string> = {
  step: 'application/step',
  stl: 'application/sla',
  dxf: 'image/vnd.dxf',
  svg: 'image/svg+xml',
};

/** Carries an export's warnings on a binary answer: a URI-encoded JSON array of strings. */
export const EXPORT_WARNINGS_HEADER = 'X-FluidCAD-Export-Warnings';

/** Carries the part a flat pattern export unfolded, URI-encoded. */
export const FLAT_PART_HEADER = 'X-FluidCAD-Flat-Part';

/** Carries what an output says about the file it wrote (`info`: the part a flat pattern unfolded), a URI-encoded JSON object. */
export const OUTPUT_INFO_HEADER = 'X-FluidCAD-Output-Info';

function isDrawingFormat(format: unknown): format is DrawingFormat {
  return (DRAWING_FORMATS as readonly unknown[]).includes(format);
}

/**
 * The drawing options of a `dxf` or `svg` body, or the 400 that says what
 * is wrong with them. `plane` is required: a drawing is a view, and no view
 * is a sensible default for every part. The 3D formats' options are refused
 * rather than dropped — a `resolution` sent with `dxf` is a caller that
 * thinks it is meshing — and so are the SVG page options on a DXF, which
 * has no page.
 */
function parseDrawingOptions(format: DrawingFormat, body: Record<string, unknown>): DrawingExportOptions | { error: string; planes?: readonly string[] } {
  const stray = SOLID_ONLY_OPTIONS.filter((name) => body[name] !== undefined);
  if (stray.length > 0) {
    return {
      error: `${stray.join(', ')} ${stray.length === 1 ? 'does' : 'do'} not apply to a ${format.toUpperCase()} drawing. `
        + (format === 'svg'
          ? 'An SVG drawing takes plane, hiddenLines, tangentEdges, strokeWidth and margin.'
          : 'A drawing takes plane, hiddenLines and tangentEdges.'),
    };
  }
  if (format !== 'svg') {
    const strayPage = straySvgOptions(format, body);
    if (strayPage) {
      return { error: strayPage };
    }
  }
  if (!isStandardPlane(body.plane)) {
    return {
      error: `${format.toUpperCase()} draws the model's view on a plane: plane must be one of ${STANDARD_PLANES.join(', ')}.`,
      planes: STANDARD_PLANES,
    };
  }
  for (const name of ['hiddenLines', 'tangentEdges'] as const) {
    if (body[name] !== undefined && typeof body[name] !== 'boolean') {
      return { error: `${name} must be a boolean.` };
    }
  }
  // Both in millimetres on paper, whatever the document's unit.
  const page: { strokeWidth?: number; margin?: number } = {};
  if (format === 'svg') {
    if (body.strokeWidth !== undefined) {
      if (!isFiniteNumber(body.strokeWidth) || body.strokeWidth <= 0) {
        return { error: 'strokeWidth must be a number of millimetres greater than 0.' };
      }
      page.strokeWidth = body.strokeWidth;
    }
    if (body.margin !== undefined) {
      if (!isFiniteNumber(body.margin) || body.margin < 0) {
        return { error: 'margin must be a number of millimetres, 0 or more.' };
      }
      page.margin = body.margin;
    }
  }
  return {
    format,
    plane: body.plane,
    ...(body.hiddenLines !== undefined ? { hiddenLines: body.hiddenLines as boolean } : {}),
    ...(body.tangentEdges !== undefined ? { tangentEdges: body.tangentEdges as boolean } : {}),
    ...(Object.keys(page).length > 0 ? { svg: page } : {}),
  };
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isVec3(v: unknown): v is { x: number; y: number; z: number } {
  return v !== null && typeof v === 'object'
    && isFiniteNumber((v as any).x) && isFiniteNumber((v as any).y) && isFiniteNumber((v as any).z);
}

function isQuat(v: unknown): v is { x: number; y: number; z: number; w: number } {
  return isVec3(v) && isFiniteNumber((v as any).w);
}

/**
 * The `assembly.poses` list as sent by the UI: one live world pose per
 * instance. Returns the parsed list, `undefined` when the client sent none
 * (the engine's own solve places the instances), or an error string.
 */
function parseAssemblyPoses(assembly: unknown): AssemblyExportPose[] | undefined | string {
  if (assembly === null || typeof assembly !== 'object' || Array.isArray(assembly)) {
    return 'assembly must be an object.';
  }
  const poses = (assembly as { poses?: unknown }).poses;
  if (poses === undefined) {
    return undefined;
  }
  if (!Array.isArray(poses)) {
    return 'assembly.poses must be an array.';
  }
  const parsed: AssemblyExportPose[] = [];
  for (const pose of poses) {
    if (
      pose === null || typeof pose !== 'object'
      || typeof pose.instanceId !== 'string' || pose.instanceId.length === 0
      || !isVec3(pose.position) || !isQuat(pose.quaternion)
    ) {
      return 'assembly.poses entries need instanceId, position {x,y,z} and quaternion {x,y,z,w}.';
    }
    parsed.push({ instanceId: pose.instanceId, position: pose.position, quaternion: pose.quaternion });
  }
  return parsed;
}

/**
 * `POST /api/export` with `configuration`: the named `configurations()` row
 * is rendered for the request alone (`FluidCadServer.renderWithConfiguration`)
 * and exported from — the session's active row, overrides and the scene the
 * viewer shows are untouched (`docs/assembly-configurations-plan.md` §3.7).
 * The row that is already active exports the live scene, tweaks included;
 * `'Default'` is the literals. An assembly exported from a scratch render
 * sits where the engine's mate solve of that render puts it — the viewer's
 * live poses belong to the configuration on screen — and says so in
 * `X-FluidCAD-Assembly-Poses`.
 * A name the file does not declare is a 400 listing the declared names.
 *
 * `shapeIds: "all"` exports every solid and surface of the scene exported
 * — the row's own render when it is not on screen, so a row that adds or
 * drops a body exports its own set. Listed ids are the scene on screen's;
 * one the row does not build is a 400 naming the body and the row
 * (`missing`), never some other body (`ShapeExportSelection`). STEP writes
 * solids and surfaces; STL, DXF and SVG write the solids and list the
 * surfaces they left out in the warnings, and a selection of surfaces alone
 * is a 422 that points to STEP. Curves are never exported.
 *
 * `format: "dxf"` or `"svg"` writes a 2D drawing instead of the solids:
 * their view on the standard plane `plane` names (required — `top`,
 * `front`, `xy`, `-xz` …), hidden-line removed, at model coordinates in the
 * document's unit. `hiddenLines` and `tangentEdges` add those edges on
 * their own layers. The solids of the selection are drawn together, one
 * hiding another; `assembly` draws every instance where it sits, the same
 * way. The file is `export-<view>.dxf` / `.svg`, an assembly's
 * `<name>-<view>.dxf` / `.svg`; what the drawing had to approximate comes
 * back in `X-FluidCAD-Export-Warnings` (a URI-encoded JSON array of
 * strings), or as `warnings` beside `savedTo`. The 3D formats' options are
 * a 400 here.
 *
 * An SVG is put on a page: `strokeWidth` (default 0.25) is the stroke of
 * its visible edges and `margin` (default 5) the blank band around the
 * drawing, both in millimetres on paper whatever the document's unit. Any
 * other format carrying one of them is a 400. The document has no script,
 * no style sheet and no external reference: it is safe behind an `<img>`.
 *
 * `{ output, format, args, options, input, saveAsPath }` runs one of the engine's
 * outputs instead (`GET /api/outputs` lists them, each with its formats,
 * its options and the scenes it writes from): `args` and `options` are the
 * output's, by name, and the engine checks them. An output with a layer
 * table option (`type: 'layer-table'`) writes with the table the project
 * saved for it (`fluidcad.json` `outputs.<id>.layers`) under the request's
 * changes, cell by cell; a saved table that cannot be used is left out
 * with a warning. An id the engine does not list, a format the output does
 * not write and options it does not have are 400s; a request the scene
 * cannot satisfy is the engine's 422. What the output says about its file
 * (`info`) comes back in `X-FluidCAD-Output-Info` (a URI-encoded JSON
 * object), or beside `savedTo`. One file a request.
 *
 * `input` hands an output that takes it (listed with `input: true`) the
 * data it writes from — what a workspace's page computed, given to
 * `outputs.open`, the CLI's `--input <file.json>`, the MCP `export` tool's
 * `input` — any JSON of at most 1 MiB, which the output reads as
 * `context.input`; such an output may write from no provider (no `from`
 * in its listing). An input for any other output is a 400. The file is
 * written afresh for every request: no answer is kept, so another input
 * writes another file.
 *
 * `output: "flat-pattern"` with `dxf` or `svg` writes a sheet metal part's
 * flat pattern (step 15): the outline and its cut-outs, the bend lines up
 * and down and, when switched on, the bend extents, each kind of line on its
 * own layer, seen from above with the fixed face on the bench, its
 * lower-left corner at the origin, in the document's unit. `args.part`
 * names the part (its shape id or its name, as `GET /api/flat-pattern`
 * lists them); it may be left out when the scene has one sheet metal part,
 * and a scene with several answers a 400 that lists them (`parts`).
 * `args.fixed` is the face of that part that lies on the bench, in either
 * form `GET /api/flat-pattern` takes: `{ face }`, a face picked on the
 * folded part by its index, or `{ statement, wall, side }` as an answer
 * named it; left out, the part lies on its first wall. A face that is no
 * wall's, or that is on the part no more, is a 422 that says so: the
 * export never falls back to another face. `args.slabs: true` counts the
 * plain slabs among the parts — flat plates of one thickness that no sheet
 * metal tool built, as `GET /api/flat-pattern?slabs=true` lists them — and
 * writes one as its outline and holes; a body that is no slab is then a
 * 422 that says why when `args.part` names it, and is not one of the
 * parts otherwise. `options.layers` changes the
 * layer table for this export only, over the project's saved table (its
 * older place, `flatExport.layers`, then `outputs.flat-pattern.layers`),
 * `options.bendLines` writes both bend lines or leaves both out over the
 * table, and `options.strokeWidth` and `options.margin` put an SVG on its
 * page. A part that cannot be unfolded is a 422 that says why. The file is
 * `<file>-flat.<fmt>`, or `<file>-<part>-flat.<fmt>` when the scene has
 * several parts, numbered (`<file>-<part>-2-flat.<fmt>`) from the second
 * of the parts whose names make the same one; the part comes back in `X-FluidCAD-Flat-Part` (or as
 * `part` beside `savedTo`). On an assembly the parts are its part
 * templates, each once in its own frame and named as `GET
 * /api/flat-pattern` lists them (`tray`, `tray (Long)`): a file a part,
 * whatever the assembly holds of it, with that count in `info.quantity`.
 *
 * `output: "flat-manifest"` with `json` writes the list that goes beside
 * those files, `<file>-flat-manifest.json`: `{ unit, parts }`, each part
 * with its label, the file the flat pattern export names for it (in the
 * format `options.files` names, `dxf` by default), the quantity to cut
 * (an assembly's instances of it; 1 on a part), its material and
 * `property()` values, its thickness, the flat's size, and `origin`, the
 * flat's lower-left corner measured from the part's own origin.
 * `args.fixed` lays faces on the bench as `GET /api/flat-pattern` takes
 * them. A model with a part that cannot be unfolded writes none (422).
 * `args.slabs: true` lists the plain slabs too, and leaves the bodies that
 * are no slab out, each named in `X-FluidCAD-Export-Warnings` with why.
 * One request writes one file, so a set of flats and its manifest is a
 * request each: the CLI's `--flat --manifest` sends them in turn.
 *
 * `flat: true` is the older spelling of that output:
 * `{ flat: true, format, part, fixed, slabs, layers, strokeWidth, margin, saveAsPath }`
 * is read as `{ output: "flat-pattern", format, args: { part, fixed, slabs },
 * options: { layers, strokeWidth, margin }, saveAsPath }`
 * (`OutputRequests.fromFlatBody`), checked in the words it always had, so
 * both spellings write the same file. An engine that predates outputs
 * writes the flat pattern alone, in either spelling.
 *
 * When the file on screen is a `*.drawing.js`, none of the above applies:
 * `format: "svg"` writes one of the drawing's sheets, and everything that
 * belongs to a model is refused — see {@link SheetExports}.
 *
 * `GET /api/outputs` — `{ outputs }`: every output the engine writes, as
 * plain data (`OutputSnapshot`); empty for an engine that predates outputs.
 */
export function createExportRouter(fluidCadServer: FluidCadServer, projectPath: string): Router {
  const router = new Router();
  // Resolve the project root once so symlink checks below match the path
  // we actually allow writes into.
  const projectRoot = (() => {
    try {
      return platform.files.canonical(projectPath);
    } catch {
      return path.resolve(projectPath);
    }
  })();

  /**
   * Sends the file, or writes it at `saveAsPath` inside the project and
   * answers where (with `extra` beside `savedTo`). Warnings travel in
   * `X-FluidCAD-Export-Warnings`, or as `warnings` beside `savedTo`.
   */
  function deliver(
    res: RouteResponse,
    file: {
      bytes: Uint8Array;
      fileName: string;
      mimeType: string;
      warnings: string[];
      saveAsPath?: string;
      extra?: Record<string, unknown>;
      headers?: Record<string, string>;
    },
  ): void {
    const { bytes, fileName, mimeType, warnings, saveAsPath } = file;
    if (saveAsPath) {
      // Resolve against the project root, then verify the canonical path
      // (after symlink resolution of the parent) still lives inside it.
      const candidate = path.resolve(projectRoot, saveAsPath);
      const parent = path.dirname(candidate);
      let parentReal: string;
      try {
        parentReal = platform.files.canonical(parent);
      } catch {
        res.status(400).json({ error: `Parent directory does not exist: ${parent}` });
        return;
      }
      const canonical = path.join(parentReal, path.basename(candidate));
      const rel = path.relative(projectRoot, canonical);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        res.status(400).json({ error: `saveAsPath escapes project root: ${saveAsPath}` });
        return;
      }
      platform.files.write(canonical, bytes);
      res.json({ savedTo: canonical, bytesWritten: bytes.length, ...(file.extra ?? {}), ...(warnings.length > 0 ? { warnings } : {}) });
      return;
    }

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    for (const [name, value] of Object.entries(file.headers ?? {})) {
      res.setHeader(name, value);
    }
    if (warnings.length > 0) {
      // Header values are Latin-1: the list travels URI-encoded.
      res.setHeader(EXPORT_WARNINGS_HEADER, encodeURIComponent(JSON.stringify(warnings)));
    }
    res.send(Bytes.giveAway(bytes));
  }

  router.get('/outputs', (_req, res) => {
    try {
      res.json({ outputs: (typeof fluidCadServer.listOutputs === 'function' ? fluidCadServer.listOutputs() : null) ?? [] });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  router.post('/export', async (req, res) => {
    const { format, shapeIds, assembly, includeColors, resolution, customAngularDeflectionDeg, customLinearDeflection, saveAsPath, scaleTo, configuration } = req.body;

    // The file's kind decides what an export means: a drawing's is one of
    // its sheets (`SheetExports`), whatever else the body asks for.
    const current = typeof fluidCadServer.getCurrentFileName === 'function' ? fluidCadServer.getCurrentFileName() : null;
    if (current && detectKind(current) === 'drawing') {
      try {
        const answer = SheetExports.answer(
          fluidCadServer.getDrawing(),
          req.body ?? {},
          fluidCadServer.exportBaseName(),
          (sheet, options) => fluidCadServer.writeDrawingSheet(sheet, options),
        );
        if (answer.ok === false) {
          res.status(answer.status).json(answer.body);
          return;
        }
        deliver(res, {
          bytes: Bytes.ofText(answer.data),
          fileName: answer.fileName,
          mimeType: MIME_TYPES[answer.format],
          warnings: answer.warnings,
          saveAsPath,
          extra: answer.info,
          headers: { [OUTPUT_INFO_HEADER]: encodeURIComponent(JSON.stringify(answer.info)) },
        });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || String(err) });
      }
      return;
    }
    if (req.body?.sheet !== undefined || req.body?.strict !== undefined || req.body?.text !== undefined) {
      res.status(400).json({
        error: 'sheet, strict and text export the sheets of a drawing file (*.drawing.js), and the file on screen is none: open the drawing file to export its sheets.',
      });
      return;
    }

    // An output, in either spelling: the older flat pattern body is read
    // as the output export it spells, so both write the same file.
    if (req.body?.flat !== undefined || req.body?.output !== undefined) {
      const request = req.body.flat !== undefined ? OutputRequests.fromFlatBody(req.body) : OutputRequests.read(req.body);
      if ('error' in request) {
        res.status(400).json({ error: request.error });
        return;
      }
      try {
        const delivery = OutputExports.run(fluidCadServer, request, projectPath);
        if (delivery.ok === false) {
          res.status(delivery.status).json(delivery.body);
          return;
        }
        const { file, info } = delivery;
        const headers: Record<string, string> = {};
        if (Object.keys(info).length > 0) {
          headers[OUTPUT_INFO_HEADER] = encodeURIComponent(JSON.stringify(info));
        }
        if (request.output === FLAT_PATTERN_OUTPUT && typeof info.part === 'string') {
          headers[FLAT_PART_HEADER] = encodeURIComponent(info.part);
        }
        deliver(res, {
          bytes: typeof file.data === 'string' ? Bytes.ofText(file.data) : new Uint8Array(file.data),
          fileName: file.fileName,
          mimeType: file.mime,
          warnings: delivery.warnings.filter((warning) => typeof warning === 'string' && warning.length > 0),
          saveAsPath: request.saveAsPath,
          extra: info,
          headers,
        });
      } catch (err: any) {
        const status = err?.name === 'BuildError' || err?.name === 'FlatLayerError' ? 422 : 500;
        res.status(status).json({ error: err?.message || String(err) });
      }
      return;
    }

    const drawingFormat = isDrawingFormat(format);
    if (!drawingFormat && !(SOLID_FORMATS as readonly unknown[]).includes(format)) {
      res.status(400).json({ error: 'Invalid format. Must be "step", "stl", "dxf" or "svg".' });
      return;
    }
    if (!drawingFormat) {
      const strayPage = straySvgOptions(format, req.body);
      if (strayPage) {
        res.status(400).json({ error: strayPage });
        return;
      }
    }

    // Exactly one selector: a list of solids, or the whole assembly.
    const hasShapeIds = shapeIds !== undefined;
    const hasAssembly = assembly !== undefined;
    if (hasShapeIds === hasAssembly) {
      res.status(400).json({ error: 'Pass exactly one of shapeIds (solids and surfaces to export) or assembly (the whole assembly).' });
      return;
    }
    if (hasShapeIds && !ShapeExportSelection.isSelection(shapeIds)) {
      res.status(400).json({ error: 'shapeIds must be a non-empty array of shape ids, or "all" (every solid and surface of the scene exported).' });
      return;
    }
    let livePoses: AssemblyExportPose[] | undefined;
    if (hasAssembly) {
      const parsed = parseAssemblyPoses(assembly);
      if (typeof parsed === 'string') {
        res.status(400).json({ error: parsed });
        return;
      }
      livePoses = parsed;
    }

    let drawing: DrawingExportOptions | undefined;
    if (drawingFormat) {
      const parsed = parseDrawingOptions(format, req.body);
      if ('error' in parsed) {
        res.status(400).json(parsed);
        return;
      }
      drawing = parsed;
    }

    if (format === 'stl') {
      const validResolutions = ['coarse', 'medium', 'fine', 'custom'];
      if (resolution && !validResolutions.includes(resolution)) {
        res.status(400).json({ error: 'Invalid resolution.' });
        return;
      }
      if (resolution === 'custom') {
        if (typeof customLinearDeflection !== 'number' || typeof customAngularDeflectionDeg !== 'number') {
          res.status(400).json({ error: 'Custom resolution requires customLinearDeflection and customAngularDeflectionDeg.' });
          return;
        }
      }
      if (scaleTo !== undefined && scaleTo !== 'mm' && scaleTo !== 'document') {
        res.status(400).json({ error: 'Invalid scaleTo. Must be "mm" or "document".' });
        return;
      }
    }

    if (saveAsPath !== undefined && typeof saveAsPath !== 'string') {
      res.status(400).json({ error: 'saveAsPath must be a string.' });
      return;
    }
    if (configuration !== undefined && (typeof configuration !== 'string' || configuration.trim() === '')) {
      res.status(400).json({ error: 'configuration must be a non-empty string — a configurations() row name, or Default.' });
      return;
    }

    // A row other than the one showing is a scratch render of its own; the
    // active row (or no row asked for) is the live scene.
    let scratch: Extract<ScratchRender, { ok: true }> | undefined;
    if (configuration !== undefined) {
      const file = fluidCadServer.getCurrentFileName();
      if (!file) {
        res.status(404).json({ error: 'No active scene to export.' });
        return;
      }
      if (configuration !== fluidCadServer.getActiveConfiguration(file)) {
        let rendered: ScratchRender | null;
        try {
          rendered = await fluidCadServer.renderWithConfiguration(file, configuration);
        } catch (err: any) {
          res.status(500).json({ error: err?.message || String(err) });
          return;
        }
        if (!rendered) {
          res.status(404).json({ error: 'No active scene to export.' });
          return;
        }
        if (rendered.ok === false) {
          res.status(400).json({ error: rendered.reason, names: rendered.names });
          return;
        }
        scratch = rendered;
        // The viewer's poses belong to the configuration on screen; the
        // engine solves the row it renders.
        livePoses = undefined;
      }
    }

    const solidOptions: SolidExportOptions = {
      format,
      includeColors,
      resolution: resolution || 'medium',
      customLinearDeflection,
      customAngularDeflectionDeg,
      // The shapes' unit is the scene's; the engine fills it in. Only the
      // STL target scale is the client's choice.
      ...(format === 'stl' && scaleTo ? { scaleTo } : {}),
    };
    const options: ExportOptions = drawing ?? solidOptions;

    try {
      let result: { data: string | Uint8Array; fileName: string; warnings?: string[] };
      if (hasAssembly) {
        const outcome = fluidCadServer.exportAssembly(options, livePoses, scratch);
        if (!outcome) {
          res.status(404).json({ error: 'No active scene to export.' });
          return;
        }
        if ('reason' in outcome) {
          res.status(422).json({ error: outcome.reason });
          return;
        }
        res.setHeader('X-FluidCAD-Assembly-Poses', outcome.posesSource);
        result = outcome;
      } else {
        const exported = fluidCadServer.exportShapes(shapeIds, options, scratch);
        if (!exported) {
          res.status(404).json({ error: 'No active scene to export.' });
          return;
        }
        if ('reason' in exported) {
          res.status(exported.status).json({ error: exported.reason, ...(exported.missing ? { missing: exported.missing } : {}) });
          return;
        }
        result = exported;
      }

      const mimeType = MIME_TYPES[format as SolidFormat | DrawingFormat];
      // A drawing is named after its view whatever name the plane was asked
      // under: `xy` and `top` are both `export-top.dxf` (or `.svg`). An
      // assembly's carries the assembly's name as well (`rig-top.dxf`).
      const fileName = drawing && !hasAssembly ? `export-${standardPlaneView(drawing.plane)}.${drawing.format}` : result.fileName;
      const warnings = (result.warnings ?? []).filter((warning) => typeof warning === 'string' && warning.length > 0);
      const bytes = typeof result.data === 'string'
        ? Bytes.ofText(result.data)
        : result.data;

      deliver(res, { bytes, fileName, mimeType, warnings, saveAsPath });
    } catch (err: any) {
      // A build error is the request asking for what the format cannot hold
      // (surfaces alone as STL): the user's to fix, not the server's fault.
      const status = err?.name === 'BuildError' ? 422 : 500;
      res.status(status).json({ error: err.message || String(err) });
    } finally {
      scratch?.dispose();
    }
  });

  return router;
}
