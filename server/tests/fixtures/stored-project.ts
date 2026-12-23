import { afterEach } from 'vitest';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import type { ProjectFileEvent } from '../../src/files/project-watcher.ts';
import { ProjectStore, type ProjectStoreOptions } from '../../src/project-store/project-store.ts';
import type { StoreState } from '../../src/project-store/store-state.ts';
import type { FakeDisk } from './fake-directory.ts';

/** A project open over a {@link FakeDisk}, as a worker has it: the engine's files, the store behind them, and what it told. */
export interface StoredProject {
  store: ProjectStore;
  files: MemoryFiles;
  /** `<type> <path>` of each event, by who made the change. */
  events: { engine: string[]; outside: string[] };
  told: ProjectFileEvent[];
  states: StoreState[];
  kept: string[];
  /** `path` as the engine spells it. */
  at(path: string): string;
}

const ROOT = ProjectStore.rootOf('project');
const opened: ProjectStore[] = [];

afterEach(() => {
  if (opened.length > 0) {
    opened.splice(0).forEach((store) => store.stop());
    installPlatform(nodePlatform);
  }
});

/** The test's end closes it and puts Node's files back, unless it is to be kept open (`keepOpen`) for the file's other tests. */
export async function openStored(disk: FakeDisk, { keepOpen = false, ...options }: Partial<ProjectStoreOptions> & { keepOpen?: boolean } = {}): Promise<StoredProject> {
  const files = new MemoryFiles();
  installPlatform({ ...nodePlatform, files });
  const project: Omit<StoredProject, 'store'> = {
    files, events: { engine: [], outside: [] }, told: [], states: [], kept: [], at: (path) => `${ROOT}/${path}`,
  };
  const store = await ProjectStore.open({
    directory: disk.handle(),
    files,
    root: ROOT,
    onState: (state) => project.states.push(state),
    onFileEvent: (event, origin) => {
      project.told.push(event);
      project.events[origin].push(`${event.type} ${event.path}`);
    },
    onFolderKept: (path) => project.kept.push(path),
    // Nothing is tried again by itself unless a test asks for it.
    retryDelaysMs: [1_000_000],
    ...options,
  });
  if (!keepOpen) {
    opened.push(store);
  }
  return Object.assign(project, { store });
}

/** Resolves once the page has come to rest: done, or ended by {@link FakeDisk.killAt}. */
export async function atRest(disk: FakeDisk): Promise<void> {
  for (let quiet = 0, before = -1; quiet < 3; quiet = disk.operations === before ? quiet + 1 : 0) {
    before = disk.operations;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Runs `change` on a fresh disk again and again, the tab ending one
 * operation later each time, until it is let through whole. `check` is told
 * what each left, and a page opened after it.
 */
export async function endingAnywhere(
  makeDisk: () => FakeDisk,
  change: (project: StoredProject) => void,
  check: (disk: FakeDisk, left: Record<string, string | null>, reopened: StoredProject) => void | Promise<void>,
): Promise<number> {
  for (let operation = 0; ; operation++) {
    const disk = makeDisk();
    const project = await openStored(disk);
    const before = disk.operations;
    disk.killAt = before + operation;
    change(project);
    await atRest(disk);
    const isWhole = disk.operations <= disk.killAt;
    disk.kill();
    const left = disk.outside.tree();
    await check(disk, left, await openStored(disk));
    if (isWhole) {
      return operation;
    }
  }
}
