import path from 'path';
import { platform } from '../../lib/dist/platform/index.js';
import { INSTANCE_DIR_NAME } from './instance-dir.ts';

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
  platform.files.makeDirectory(dir);
  platform.files.write(stateFilePath(projectPath), JSON.stringify(state, null, 2) + '\n');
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
