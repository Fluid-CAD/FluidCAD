import { Router } from '../http/router.ts';
import {
  EDITOR_FONT_SIZE_RANGE,
  GRID_MAJOR_EVERY_RANGE,
  GRID_MIN_CELL_PX_RANGE,
  MAX_WORKERS_RANGE,
  MEASURE_LENGTH_UNITS,
  PACKAGE_INSTALL_TARGETS,
  PEN_MODES,
  PICK_RADIUS_PX_RANGE,
  SNAP_RADIUS_PX_RANGE,
  TIMELINE_SKETCH_CHILDREN,
  UI_DENSITIES,
  loadPreferences,
  mergeAgentPreferences,
  parseAgentProviders,
  parseQuickFindPins,
  parseToolbarPackages,
  parseToolbarTools,
  resetPreferences,
  savePreferences,
  serializePreferenceWrite,
  type Preferences,
} from '../preferences.ts';
import type { AgentCredentials } from '../agent-credentials.ts';
import { parseProjectMaterials } from '../project-config.ts';
import { LibraryMove } from '../packages/library-move.ts';
import { PackageRoots } from '../packages/package-roots.ts';

/** Bounds an editor font family: one line of plain text, no CSS injection surface. */
const MAX_FONT_FAMILY_CHARS = 120;
const FONT_FAMILY_PATTERN = /^[\w \-'",.]*$/;

/** A finite number clamped into `[min, max]`, or null when not a number. */
function clampedNumber(value: unknown, [min, max]: [number, number]): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.min(max, Math.max(min, value));
}

/** The ids of the agent's custom providers in `prefs`. */
function customProviderIds(prefs: Preferences): string[] {
  return (prefs.agent?.providers ?? []).map((p) => p.id);
}

/**
 * Forgets the stored API keys of the custom providers `before` had and
 * `after` does not (§20.3: deleting an entry deletes its key). Nothing is
 * read or written when no entry went.
 */
function forgetRemovedProviderKeys(credentials: PreferencesRouterOptions['agentCredentials'], before: string[], after: string[]): void {
  for (const id of before.filter((id) => !after.includes(id))) {
    try {
      credentials?.delete(id);
    } catch (err: any) {
      console.error(`[preferences] could not delete the stored key of provider ${id}: ${err?.message ?? err}`);
    }
  }
}

export type PreferencesRouterOptions = {
  /** Where the agent's API keys are kept, to forget one with its provider; null where none are. */
  agentCredentials: Pick<AgentCredentials, 'delete'> | null;
};

/**
 * `onSaved` hears every preferences file this router writes, a merge or a
 * reset, so the settings the engine itself acts on (the kernel's worker
 * count) apply without waiting for a restart.
 */
export function createPreferencesRouter(onSaved: (prefs: Preferences) => void, options: PreferencesRouterOptions): Router {
  const router = new Router();
  const credentials = options.agentCredentials;
  // Writes are read-modify-write on one file, so two POSTs in flight at once
  // (the grid chip persists a pitch and the lock back to back) would each
  // load the pre-edit file and the later `writeFile` could land mid-way
  // through the earlier one — a torn, unparseable preferences.json. One
  // chain, shared with the agent's own writes, serializes them; each request
  // still answers with its own result.
  const serialized = serializePreferenceWrite;

  router.get('/preferences', async (_req, res) => {
    try {
      const prefs = await loadPreferences();
      res.json(prefs);
    } catch (err: any) {
      res.status(500).json({ error: err.message || String(err) });
    }
  });

  router.post('/preferences', async (req, res) => {
    try {
      const body = req.body;
      // The one setting refused out loud rather than dropped: a library
      // folder the user typed that can't hold packages. Nothing is saved.
      const libraryProblem = typeof body.packageLibraryPath === 'string' && body.packageLibraryPath.trim() !== ''
        ? PackageRoots.checkLibraryPath(body.packageLibraryPath.trim())
        : null;
      if (libraryProblem) {
        res.status(400).json({ error: libraryProblem, key: 'packageLibraryPath' });
        return;
      }
      // The agent's custom providers are refused out loud too: an entry the
      // user typed must not vanish quietly. Nothing is saved.
      const providers = body.agent && typeof body.agent === 'object' ? body.agent.providers : undefined;
      if (providers !== undefined && providers !== null) {
        const parsed = parseAgentProviders(providers);
        if ('error' in parsed) {
          res.status(400).json({ error: parsed.error, key: 'agent.providers' });
          return;
        }
      }
      let providersBefore: string[] = [];
      const libraryBefore = PackageRoots.libraryPath();
      const saved = await serialized(async () => {
        const current = await loadPreferences();
        providersBefore = customProviderIds(current);
        if (body.theme && typeof body.theme === 'string') {
          current.theme = body.theme;
        }
        if (UI_DENSITIES.includes(body.uiDensity)) {
          current.uiDensity = body.uiDensity;
        }
        if (PEN_MODES.includes(body.penMode)) {
          current.penMode = body.penMode;
        }
        if (typeof body.showGrid === 'boolean') {
          current.showGrid = body.showGrid;
        }
        if (typeof body.showConnectors === 'boolean') {
          current.showConnectors = body.showConnectors;
        }
        if (body.cameraMode === 'perspective' || body.cameraMode === 'orthographic') {
          current.cameraMode = body.cameraMode;
        }
        if (typeof body.showBuildTimings === 'boolean') {
          current.showBuildTimings = body.showBuildTimings;
        }
        if (typeof body.dimTangentEdges === 'boolean') {
          current.dimTangentEdges = body.dimTangentEdges;
        }
        if (MEASURE_LENGTH_UNITS.includes(body.measureLengthUnit)) {
          current.measureLengthUnit = body.measureLengthUnit;
        }
        if (typeof body.gridAdaptive === 'boolean') {
          current.gridAdaptive = body.gridAdaptive;
        }
        const minCellPx = clampedNumber(body.gridMinCellPx, GRID_MIN_CELL_PX_RANGE);
        if (minCellPx !== null) {
          current.gridMinCellPx = minCellPx;
        }
        if (body.gridFixedSpacing && typeof body.gridFixedSpacing === 'object') {
          // Per-unit merge: a client sends only the unit it edited, and a
          // non-positive pitch would blank the grid, so each key is validated
          // on its own.
          for (const unit of MEASURE_LENGTH_UNITS) {
            const pitch = body.gridFixedSpacing[unit];
            if (typeof pitch === 'number' && Number.isFinite(pitch) && pitch > 0) {
              current.gridFixedSpacing[unit] = pitch;
            }
          }
        }
        const majorEvery = clampedNumber(body.gridMajorEvery, GRID_MAJOR_EVERY_RANGE);
        if (majorEvery !== null) {
          current.gridMajorEvery = Math.round(majorEvery);
        }
        if (typeof body.editorOpen === 'boolean') {
          current.editorOpen = body.editorOpen;
        }
        if (typeof body.editorWidth === 'number' && Number.isFinite(body.editorWidth)) {
          current.editorWidth = body.editorWidth;
        }
        if (
          typeof body.editorFontFamily === 'string' &&
          body.editorFontFamily.length <= MAX_FONT_FAMILY_CHARS &&
          FONT_FAMILY_PATTERN.test(body.editorFontFamily)
        ) {
          current.editorFontFamily = body.editorFontFamily.trim();
        }
        const fontSize = clampedNumber(body.editorFontSize, EDITOR_FONT_SIZE_RANGE);
        if (fontSize !== null) {
          current.editorFontSize = Math.round(fontSize);
        }
        if (typeof body.editorWordWrap === 'boolean') {
          current.editorWordWrap = body.editorWordWrap;
        }
        const snapRadius = clampedNumber(body.snapRadiusPx, SNAP_RADIUS_PX_RANGE);
        if (snapRadius !== null) {
          current.snapRadiusPx = Math.round(snapRadius);
        }
        const pickRadius = clampedNumber(body.pickRadiusPx, PICK_RADIUS_PX_RANGE);
        if (pickRadius !== null) {
          current.pickRadiusPx = Math.round(pickRadius);
        }
        if (MEASURE_LENGTH_UNITS.includes(body.defaultProjectUnit)) {
          current.defaultProjectUnit = body.defaultProjectUnit;
        }
        if (TIMELINE_SKETCH_CHILDREN.includes(body.timelineSketchChildren)) {
          current.timelineSketchChildren = body.timelineSketchChildren;
        }
        if (typeof body.timelineShowConstraints === 'boolean') {
          current.timelineShowConstraints = body.timelineShowConstraints;
        }
        if (typeof body.timelineShowRegions === 'boolean') {
          current.timelineShowRegions = body.timelineShowRegions;
        }
        const maxWorkers = clampedNumber(body.maxWorkers, MAX_WORKERS_RANGE);
        if (maxWorkers !== null) {
          current.maxWorkers = Math.round(maxWorkers);
        }
        // The Materials tab sends the whole map (an empty one clears it);
        // a map that fails the fluidcad.json rules is ignored, like any
        // other out-of-range value here.
        if (body.materials !== undefined) {
          const materials = parseProjectMaterials(body.materials);
          if ('materials' in materials) {
            current.materials = materials.materials;
          }
        }
        // Empty puts the library back at its default.
        if (typeof body.packageLibraryPath === 'string') {
          current.packageLibraryPath = body.packageLibraryPath.trim();
        }
        if (PACKAGE_INSTALL_TARGETS.includes(body.packageInstallTarget)) {
          current.packageInstallTarget = body.packageInstallTarget;
        }
        // The whole list, as the toolbar holds it (an empty one unpins all).
        const toolbarPackages = parseToolbarPackages(body.toolbarPackages);
        if (toolbarPackages !== null) {
          current.toolbarPackages = toolbarPackages;
        }
        // Likewise the pinned tools, whole.
        const toolbarTools = parseToolbarTools(body.toolbarTools);
        if (toolbarTools !== null) {
          current.toolbarTools = toolbarTools;
        }
        // The whole list as Quick Find holds it; null puts the defaults back.
        const quickFindPins = parseQuickFindPins(body.quickFindPins);
        if (quickFindPins !== undefined) {
          current.quickFindPins = quickFindPins;
        }
        // Field by field: a client sends the fields it edited.
        if (body.agent !== undefined) {
          current.agent = mergeAgentPreferences(current.agent, body.agent);
        }
        await savePreferences(current);
        return current;
      });
      forgetRemovedProviderKeys(credentials, providersBefore, customProviderIds(saved));
      // The library may have moved: every cached package-root verdict goes,
      // and the folder it left is remembered for the copy offer.
      PackageRoots.forget();
      LibraryMove.note(libraryBefore, PackageRoots.libraryPath());
      onSaved(saved);
      res.json(saved);
    } catch (err: any) {
      res.status(500).json({ error: err.message || String(err) });
    }
  });

  // "Reset all to defaults": the whole file goes back to the built-in
  // values. Serialized with the merges above so a save racing the reset
  // cannot resurrect the old file.
  router.post('/preferences/reset', async (_req, res) => {
    try {
      const libraryBefore = PackageRoots.libraryPath();
      let providersBefore: string[] = [];
      const prefs = await serialized(async () => {
        providersBefore = customProviderIds(await loadPreferences());
        return resetPreferences();
      });
      forgetRemovedProviderKeys(credentials, providersBefore, customProviderIds(prefs));
      PackageRoots.forget();
      LibraryMove.note(libraryBefore, PackageRoots.libraryPath());
      onSaved(prefs);
      res.json(prefs);
    } catch (err: any) {
      res.status(500).json({ error: err.message || String(err) });
    }
  });

  return router;
}
