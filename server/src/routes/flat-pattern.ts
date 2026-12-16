import { Router } from 'express';
import { FlatFaceRequests } from '../../../lib/dist/features/sheet-metal/flat-face-request.js';
import type { FlatFaceRequest } from '../../../lib/dist/features/sheet-metal/flat-face-request.js';
import { FlatLayers } from '../../../lib/dist/io/drawing/flat-layers.js';
import type { FlatLayerOverrides } from '../../../lib/dist/io/drawing/flat-layers.js';
import type { FluidCadServer } from '../fluidcad-server/index.ts';
import { writeFlatExportLayers } from '../project-config.ts';
import { FLAT_PATTERN_OUTPUT, ProjectLayers } from './output-exports.ts';

/**
 * The layer table the project saved for the flat pattern, checked: the
 * changes to the default table, or none when the project saved none or
 * what it saved cannot be read (`problem` then says why, and the defaults
 * are used). Read where the export reads it (`ProjectLayers`):
 * `flatExport.layers`, with `outputs.flat-pattern.layers` laid over it.
 */
export function projectFlatLayers(workspacePath: string): { layers: FlatLayerOverrides; problem: string | null } {
  const saved = ProjectLayers.of(workspacePath, FLAT_PATTERN_OUTPUT, 'layers', FlatLayers.TABLE);
  return { layers: saved.layers as FlatLayerOverrides, problem: saved.problems.length > 0 ? saved.problems.join(' ') : null };
}

/**
 * The faces a request puts on the bench, from the `fixed` query parameter:
 * a JSON list, URL-encoded. Empty when it is absent; `error` says what is
 * wrong with one that does not read.
 */
export function fixedFacesOf(raw: unknown): { fixed: FlatFaceRequest[] } | { error: string } {
  if (raw === undefined || raw === '') {
    return { fixed: [] };
  }
  if (typeof raw !== 'string') {
    return { error: 'fixed: send it once, as a JSON list.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: 'fixed: it is not JSON.' };
  }
  const problem = FlatFaceRequests.check(parsed);
  return problem ? { error: `fixed: ${problem}` } : { fixed: parsed as FlatFaceRequest[] };
}

/**
 * Whether a request asks for the plain slabs too, from the `slabs` query
 * parameter: `true` or `false`. False when it is absent; `error` says what
 * is wrong with any other value.
 */
export function slabsOf(raw: unknown): { slabs: boolean } | { error: string } {
  if (raw === undefined || raw === '' || raw === 'false') {
    return { slabs: false };
  }
  return raw === 'true' ? { slabs: true } : { error: 'slabs: send true or false. True unfolds the plain flat plates too, those no sheet metal tool built.' };
}

/**
 * The flat pane's data and the export's layer table (step 15).
 *
 * - `GET /api/flat-pattern` — every sheet metal part of the current scene
 *   unfolded (`FlatPatternView`): the drawing seen from above with the fixed
 *   face on the bench, the bend table's rows, each wall's and bend's faces
 *   in the folded part (for cross-highlighting), and the error of a part
 *   that cannot be unfolded with the faces to show. Parts that are not
 *   sheet metal are left out. The engine caches the patterns, so the pane
 *   asks again after every render. On an assembly each part template —
 *   a part as one `insert()` built it, a configuration its own — is
 *   listed once, in the part's own frame, labelled so no two share a name
 *   (`tray`, `tray (Long)`, `tray 2`), with `quantity` (the instances the
 *   assembly holds, nested ones and replicas counted), `configuration`
 *   when it was inserted with one, and `instances` (`{ id, name }`). A
 *   part's answer carries none of the three.
 *
 *   The face on the bench is the request's to say, in `fixed`: a JSON list
 *   (URL-encoded) with at most one face a part. A face is picked on the
 *   folded part, `{ "part": <shape id or name>, "face": <index> }` (`part`
 *   may be left out with one sheet metal part), or named as an answer
 *   named it in `fixed.face`: `{ "statement": { filePath, line, column },
 *   "wall": <n>, "side": "a" | "b" }`, which finds the same wall after a
 *   rebuild. Without it each part lies on its first wall. The server keeps
 *   none of it. A part's answer says in `fixed` which wall stays fixed,
 *   whether the request chose it (`explicit`) and how to name the face
 *   again (`face`); a named face whose wall is gone chooses nothing, so
 *   its part answers with the default and `explicit: false`. A picked face
 *   that is no wall's is that part's `error` (`fixed-not-wall`); a part or
 *   a face the scene does not have is a 400.
 *
 *   `slabs=true` lists the plain slabs too: flat plates of one thickness
 *   that no sheet metal tool built — an extruded panel, an imported plate.
 *   Each is a part with `slab: true`, the `thickness` found, one wall, no
 *   bend, and its outline and holes as its flat. Every other solid is
 *   then listed too, with `slab: true` and why it is no slab as its
 *   `error` (`not-a-slab`, with the faces in the way): a wedge, a stepped
 *   plate, a bent body. Without it the answer is as it always was.
 *
 *   The answer is the engine's `flat-patterns` provider's, so it is the
 *   one `GET /api/query/flat-patterns?args={"fixed":[…],"slabs":true}`
 *   gives for the same faces and slabs, and faces either route refuses (a list that does not read,
 *   a part or a face the scene does not have) are refused by both in the
 *   same words.
 * - `GET /api/project/flat-export` — the layer table the export uses: the
 *   resolved rows (`layers`), the project's saved changes (`overrides`) and
 *   the defaults.
 * - `PUT /api/project/flat-export` — `{ layers }` saves the changes in the
 *   project's `fluidcad.json`, beside the unit; `{ layers: null }` goes back
 *   to the defaults. A table that cannot be used is a 400 that says why.
 */
export function createFlatPatternRouter(fluidCadServer: Pick<FluidCadServer, 'getFlatPatterns'>, workspacePath: string): Router {
  const router = Router();

  router.get('/flat-pattern', (req, res) => {
    const asked = fixedFacesOf(req.query.fixed);
    if ('error' in asked) {
      res.status(400).json({ error: asked.error });
      return;
    }
    const wanted = slabsOf(req.query.slabs);
    if ('error' in wanted) {
      res.status(400).json({ error: wanted.error });
      return;
    }
    try {
      const parts = fluidCadServer.getFlatPatterns(asked.fixed, wanted);
      if (parts === null) {
        res.status(404).json({ error: 'No active scene, or an engine that predates flat patterns.' });
        return;
      }
      res.json({ parts });
    } catch (err: any) {
      // The engine answers from its `flat-patterns` provider, which may refuse the faces as arguments it cannot use.
      if (err?.name === 'FlatFaceRequestError' || err?.name === 'ProviderArgsError') {
        res.status(400).json({ error: err.message, ...(Array.isArray(err.parts) ? { parts: err.parts } : {}) });
        return;
      }
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  router.get('/project/flat-export', (_req, res) => {
    const { layers, problem } = projectFlatLayers(workspacePath);
    res.json({
      layers: FlatLayers.resolve(layers),
      overrides: layers,
      defaults: FlatLayers.DEFAULTS,
      labels: FlatLayers.LABELS,
      ...(problem ? { problem } : {}),
    });
  });

  router.put('/project/flat-export', (req, res) => {
    const { layers } = req.body ?? {};
    if (layers !== null) {
      const problem = FlatLayers.check(layers);
      if (problem || layers === undefined) {
        res.status(400).json({ error: problem ?? 'Send { layers }: the changes to the default table by kind of line, or null for the defaults.' });
        return;
      }
    }
    if (!workspacePath) {
      res.status(409).json({ error: 'No workspace is open — there is no fluidcad.json to write.' });
      return;
    }
    try {
      // Only what differs from the defaults is saved, so a table reset cell by cell leaves nothing behind.
      const changes = layers === null ? null : changedCells(layers as FlatLayerOverrides);
      const configPath = writeFlatExportLayers(workspacePath, changes && Object.keys(changes).length > 0 ? changes : null);
      const saved = projectFlatLayers(workspacePath).layers;
      res.json({ layers: FlatLayers.resolve(saved), overrides: saved, configPath });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  return router;
}

/** The cells of `layers` that differ from the defaults, by kind. */
function changedCells(layers: FlatLayerOverrides): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const kind of FlatLayers.KINDS) {
    const change = layers[kind];
    if (!change) {
      continue;
    }
    const defaults = FlatLayers.defaultOf(kind) as Record<string, unknown>;
    const cells: Record<string, unknown> = {};
    for (const [cell, value] of Object.entries(change)) {
      const normalized = cell === 'name' && typeof value === 'string' ? value.trim() : value;
      if (normalized !== undefined && normalized !== defaults[cell]) {
        cells[cell] = normalized;
      }
    }
    if (Object.keys(cells).length > 0) {
      out[kind] = cells;
    }
  }
  return out;
}
