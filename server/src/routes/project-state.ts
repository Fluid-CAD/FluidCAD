import fs from 'fs';
import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import { Router } from '../http/router.ts';
import { INSTANCE_DIR_NAME } from '../instance-file.ts';

/**
 * Per-project editor state, at `<project>/.fluidcad/editor-state.json`.
 *
 * Which files a user had open belongs to the project, not to the machine, so
 * it lives beside the project rather than in global preferences (where
 * `editorOpen` and `editorWidth` do belong — those describe the window, and
 * are the same whichever project is loaded).
 *
 * `.fluidcad/` already exists for instance discovery and is gitignored by
 * `fluidcad init` (`ProjectGitignore`).
 */

const STATE_FILE_NAME = 'editor-state.json';

export type ProjectEditorState = {
  /** Open tab paths, project-relative, in strip order. */
  openTabs: string[];
  /** Which of them was focused. */
  activeTab: string | null;
  /**
   * The configuration each model file was showing, project-relative path →
   * row name (`docs/assembly-configurations-plan.md` §3.3). A file on
   * `Default` has no entry. Written by the server on every select; the
   * editor's tab writes leave it alone.
   */
  configurations?: Record<string, string>;
};

const EMPTY: ProjectEditorState = { openTabs: [], activeTab: null };

/** `configurations` as the file holds it: string keys to non-empty string names, anything else dropped. */
function readConfigurations(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [relPath, name] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof name === 'string' && name !== '') {
      out[relPath] = name;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function stateFilePath(projectPath: string): string {
  return path.join(projectPath, INSTANCE_DIR_NAME, STATE_FILE_NAME);
}

export function readProjectEditorState(projectPath: string): ProjectEditorState {
  if (!projectPath) {
    return { ...EMPTY };
  }
  try {
    const parsed = JSON.parse(platform.files.readText(stateFilePath(projectPath)));
    const openTabs = Array.isArray(parsed?.openTabs)
      ? parsed.openTabs.filter((tab: unknown): tab is string => typeof tab === 'string')
      : [];
    const configurations = readConfigurations(parsed?.configurations);
    return {
      openTabs,
      activeTab: typeof parsed?.activeTab === 'string' ? parsed.activeTab : null,
      ...(configurations ? { configurations } : {}),
    };
  } catch {
    // Absent or unreadable — a project opened for the first time, which is
    // the normal case and not a problem.
    return { ...EMPTY };
  }
}

export function writeProjectEditorState(projectPath: string, state: ProjectEditorState): void {
  const dir = path.join(projectPath, INSTANCE_DIR_NAME);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(stateFilePath(projectPath), JSON.stringify(state, null, 2) + '\n');
}

/** Per-project UI choices beside the editor's tabs (`.fluidcad/ui-state.json`): each key what one surface remembers for this project. */
export type ProjectUiState = {
  /** Where the Hub panel's installs go in this project (its Install dropdown, H12); null until chosen. */
  hubInstallTarget: 'library' | 'project' | null;
};

/**
 * Per-project UI state, at `<project>/.fluidcad/ui-state.json`: choices a
 * surface keeps for this project across reloads and restarts, apart from
 * the editor's tabs (`editor-state.json`) and from the user's preferences
 * (which are the same whichever project is loaded). `.fluidcad/` holds this
 * machine's state for the project (instance discovery, the editor's tabs),
 * never the project's content, so a choice made here belongs with it.
 *
 * Every key is listed in {@link KEYS} with its check: a write names only
 * the keys it changes, and an unknown key or value is refused rather than
 * stored. A missing or unreadable file reads as the defaults.
 */
export class ProjectUiStateStore {
  static readonly FILE_NAME = 'ui-state.json';

  static readonly DEFAULTS: ProjectUiState = { hubInstallTarget: null };

  /** Each key, and the values it takes. */
  private static readonly KEYS: { [K in keyof ProjectUiState]: (value: unknown) => value is ProjectUiState[K] } = {
    hubInstallTarget: (value): value is ProjectUiState['hubInstallTarget'] => value === 'library' || value === 'project' || value === null,
  };

  static read(projectPath: string): ProjectUiState {
    const state: ProjectUiState = { ...ProjectUiStateStore.DEFAULTS };
    if (!projectPath) {
      return state;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(platform.files.readText(ProjectUiStateStore.filePath(projectPath)));
    } catch {
      return state;
    }
    for (const key of Object.keys(ProjectUiStateStore.KEYS) as (keyof ProjectUiState)[]) {
      const value = (parsed as Record<string, unknown> | null)?.[key];
      if (ProjectUiStateStore.KEYS[key](value)) {
        state[key] = value;
      }
    }
    return state;
  }

  /**
   * The keys `patch` names, checked, merged over what is stored and written;
   * answers the whole state. A key or value it doesn't know throws
   * {@link ProjectUiStateError}, and nothing is written.
   */
  static write(projectPath: string, patch: unknown): ProjectUiState {
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
      throw new ProjectUiStateError('Send an object of the keys to change.');
    }
    const state = ProjectUiStateStore.read(projectPath);
    for (const [key, value] of Object.entries(patch)) {
      const check = ProjectUiStateStore.KEYS[key as keyof ProjectUiState];
      if (!check) {
        throw new ProjectUiStateError(`${JSON.stringify(key)} isn't a UI state key: use ${Object.keys(ProjectUiStateStore.KEYS).join(', ')}.`);
      }
      if (!check(value)) {
        throw new ProjectUiStateError(`${JSON.stringify(value)} isn't a value of ${key}.`);
      }
      (state as Record<string, unknown>)[key] = value;
    }
    const dir = path.join(projectPath, INSTANCE_DIR_NAME);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ProjectUiStateStore.filePath(projectPath), JSON.stringify(state, null, 2) + '\n');
    return state;
  }

  static filePath(projectPath: string): string {
    return path.join(projectPath, INSTANCE_DIR_NAME, ProjectUiStateStore.FILE_NAME);
  }
}

/** A UI state write the store refused: an unknown key or value. */
export class ProjectUiStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectUiStateError';
  }
}

/** The configuration the project remembers for `relPath`, or null for Default (or no memory). */
export function readProjectConfiguration(projectPath: string, relPath: string): string | null {
  return readProjectEditorState(projectPath).configurations?.[relPath] ?? null;
}

/**
 * Remember which configuration `relPath` shows — `null` forgets it (the file
 * is back on Default). The file's other fields are read back and kept.
 */
export function rememberProjectConfiguration(projectPath: string, relPath: string, name: string | null): void {
  const state = readProjectEditorState(projectPath);
  const configurations = { ...(state.configurations ?? {}) };
  if (name === null) {
    delete configurations[relPath];
  } else {
    configurations[relPath] = name;
  }
  const { configurations: _previous, ...rest } = state;
  writeProjectEditorState(projectPath, {
    ...rest,
    ...(Object.keys(configurations).length > 0 ? { configurations } : {}),
  });
}

export function createProjectStateRouter(projectPath: string): Router {
  const router = new Router();

  router.get('/project/ui-state', (_req, res) => {
    res.json(ProjectUiStateStore.read(projectPath));
  });

  router.patch('/project/ui-state', (req, res) => {
    if (!projectPath) {
      res.status(400).json({ error: 'This server has no project to store state for.' });
      return;
    }
    try {
      res.json(ProjectUiStateStore.write(projectPath, req.body));
    } catch (err: any) {
      if (err instanceof ProjectUiStateError) {
        res.status(400).json({ error: err.message });
        return;
      }
      // Losing a remembered choice is a papercut, not a failure worth surfacing.
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  // `/workspace/editor-state` is the route's name through 0.1.0. The page
  // ships with this server and asks the new one, but a desktop app or
  // `npx fluidcad` launcher of that age runs whatever engine a project pins,
  // and asks the old name for the file to open first.
  router.get(['/project/editor-state', '/workspace/editor-state'], (_req, res) => {
    res.json(readProjectEditorState(projectPath));
  });

  router.post('/project/editor-state', (req, res) => {
    if (!projectPath) {
      res.status(400).json({ error: 'This server has no project to store state for.' });
      return;
    }
    const { openTabs, activeTab } = req.body ?? {};
    if (!Array.isArray(openTabs) || openTabs.some((tab) => typeof tab !== 'string')) {
      res.status(400).json({ error: '`openTabs` must be an array of strings.' });
      return;
    }
    // The tab strip owns the tabs; the configurations the server remembers
    // per file ride along untouched.
    const { configurations } = readProjectEditorState(projectPath);
    const state: ProjectEditorState = {
      openTabs,
      activeTab: typeof activeTab === 'string' ? activeTab : null,
      ...(configurations ? { configurations } : {}),
    };
    try {
      writeProjectEditorState(projectPath, state);
      res.json(state);
    } catch (err: any) {
      // Losing tab state is a papercut, not a failure worth surfacing —
      // a read-only project still edits fine.
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  return router;
}
