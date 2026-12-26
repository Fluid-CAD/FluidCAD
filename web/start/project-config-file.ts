import { platform } from '../../lib/dist/platform/index.js';
import { PROJECT_CONFIG_FILENAME, readProjectConfig, writeEnginePin } from '../../server/src/project-config.ts';
import { ProjectScaffold, type ScaffoldOptions } from '../../server/src/project-scaffold.ts';
import type { ProjectContents } from '../../server/src/project-store/project-archive.ts';

/** Which files the editor has open (`server/src/project-editor-state.ts`). */
const EDITOR_STATE = '.fluidcad/editor-state.json';

/** What the start page needs to know of a project before it is opened. */
export interface ProjectConfigFile {
  /** The engine version it is pinned to, null without a pin. */
  engine: string | null;
  package: { name: string; version: string } | null;
  /** `fluidcad.json` with the pin moved to `version` and all else as it was; null when the file cannot be read as one, and is the user's to repair. */
  pinnedTo(version: string): Uint8Array | null;
}

/**
 * The engine's own code reads and writes a project through the platform's
 * files, which in a browser are in memory. It is lent a folder there, for the
 * moment it takes.
 */
function inMemory<T>(contents: Map<string, Uint8Array>, use: (root: string) => T): T {
  const root = `/start/${crypto.randomUUID()}`;
  const { files } = platform;
  files.makeDirectory(root);
  try {
    contents.forEach((bytes, name) => files.write(`${root}/${name}`, bytes));
    return use(root);
  } finally {
    files.removeTree(root);
  }
}

/** Reads the project's config through `readFile`, which answers null for a file there is none of. */
export async function readConfigFile(readFile: (name: string) => Promise<Uint8Array | null>): Promise<ProjectConfigFile> {
  const contents = new Map<string, Uint8Array>();
  for (const name of [PROJECT_CONFIG_FILENAME, 'package.json']) {
    const bytes = await readFile(name);
    if (bytes !== null) {
      contents.set(name, bytes);
    }
  }
  return inMemory(contents, (root) => {
    const { engine, package: identity } = readProjectConfig(root);
    return { engine, package: identity && { name: identity.name, version: identity.version }, pinnedTo: (version) => pinned(contents, version) };
  });
}

function pinned(contents: Map<string, Uint8Array>, version: string): Uint8Array | null {
  const current = contents.get(PROJECT_CONFIG_FILENAME);
  if (current !== undefined && !isRecord(current)) {
    return null;
  }
  return inMemory(contents, (root) => platform.files.readBytes(writeEnginePin(root, version)));
}

function isRecord(bytes: Uint8Array): boolean {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/** The files of a project that is a copy of a sample: the sample's own, with those every project has, open on `main`. */
export function sampleProject(models: Record<string, string>, main: string, engineVersion: string): ProjectContents {
  // Its sizes are millimetres, whatever the user makes their own projects in.
  const { files, directories } = scaffold({ unit: null, engineVersion });
  files.delete(ProjectScaffold.PART_FILE);
  const texts = { ...models, [EDITOR_STATE]: JSON.stringify({ openTabs: [main], activeTab: main }) };
  Object.entries(texts).forEach(([path, text]) => files.set(path, new TextEncoder().encode(text)));
  directories.add(EDITOR_STATE.split('/')[0]);
  return { files, directories };
}

/** The files of a new project, the ones `fluidcad init` writes. */
export function scaffold(options: ScaffoldOptions): ProjectContents {
  return inMemory(new Map(), (root) => ({
    files: new Map(ProjectScaffold.write(root, options).map((name) => [name, platform.files.readBytes(`${root}/${name}`)])),
    directories: new Set<string>(),
  }));
}
