// The product's project store in a worker, as the browser version has it, and
// the tasks `run.mjs` gives it.
import { browserFiles as files } from '../../../../lib/dist/platform/browser.js';
import { FolderWatcher } from '../../../../server/src/project-store/folder-watcher.ts';
import { PickedFolders } from '../../../../server/src/project-store/picked-folders.ts';
import { ProjectArchive } from '../../../../server/src/project-store/project-archive.ts';
import type { ProjectStore } from '../../../../server/src/project-store/project-store.ts';
import type { StoreState } from '../../../../server/src/project-store/store-state.ts';
import { StoredProjects } from '../../../../server/src/project-store/stored-projects.ts';
import { WriterLock } from '../../../../server/src/project-store/writer-lock.ts';

type Change = ['write', string, string] | ['move', string, string] | ['remove' | 'folder', string];

let store: ProjectStore;
let lock: WriterLock;
let watcher: FolderWatcher | null = null;
let events: string[] = [];
let states: StoreState[] = [];
let kept: string[] = [];

const text = (bytes: Uint8Array | null | undefined) => bytes && new TextDecoder().decode(bytes);
const at = (path: string) => `${store.root}/${path}`;
const told = (state: StoreState) => ({
  ...state, unsaved: state.unsaved.map(({ path, reason, conflict }) => [path, reason, ...(conflict ? [text(conflict.ours), text(conflict.theirs)] : [])]),
});
const options = {
  files,
  onState: (state: StoreState) => states.push(state),
  onFileEvent: ({ type, path }: { type: string; path: string }, origin: string) => events.push(`${origin} ${type} ${path}`),
  onFolderKept: (path: string) => kept.push(path),
};

/** The project as the engine has it: each file's length and a hash of it. */
async function inMemory(directory = store.root): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const { name, kind } of files.list(directory)) {
    const path = `${directory}/${name}`;
    if (kind === 'directory') {
      Object.assign(found, await inMemory(path));
    } else {
      found[path.slice(store.root.length + 1)] = await digest(files.readBytes(path));
    }
  }
  return found;
}

/** What the browser's storage holds, asked of it without the store. */
async function inStorage(directory: FileSystemDirectoryHandle, prefix = ''): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for await (const [name, handle] of directory.entries()) {
    if (handle.kind === 'directory') {
      Object.assign(found, await inStorage(handle as FileSystemDirectoryHandle, `${prefix}${name}/`));
    } else {
      found[prefix + name] = await digest(new Uint8Array(await (await (handle as FileSystemFileHandle).getFile()).arrayBuffer()));
    }
  }
  return found;
}

async function digest(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return `${bytes.length} ${[...hash.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));

const TASKS: Record<string, (input: any) => unknown> = {
  available: () => StoredProjects.open().then(() => 'yes', (error) => error.reason ?? String(error)),
  create: async (name: string) => (await (await StoredProjects.open()).create(name)).id,
  import: async ({ name, archive }) => (await (await StoredProjects.open()).import(name, Uint8Array.from(atob(archive), (char) => char.charCodeAt(0)))).id,
  list: async () => (await StoredProjects.open()).list(),
  rename: async ({ id, name }) => (await StoredProjects.open()).rename(id, name),
  sizeOf: async (id: string) => (await StoredProjects.open()).sizeOf(id),
  delete: async (id: string) => (await StoredProjects.open()).delete(id).then(() => 'deleted', (error) => error.name),
  storage: async () => inStorage(await navigator.storage.getDirectory()),

  lock: async (id: string) => {
    lock = await WriterLock.request(id, { onYield: async () => store?.close(), onState: (state) => { if (state === 'stolen') { store?.stop(); } } });
    return lock.state;
  },
  lockState: () => lock.state,
  takeOver: () => lock.takeOver(),
  hang: (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end;) { /* as a long render does */ }
  },

  open: async (id: string) => { store = await (await StoredProjects.open()).openStore(id, options); return inMemory(); },
  pack: async () => base64(new Uint8Array(await (await ProjectArchive.pack(files, store.root)).arrayBuffer())),
  unpack: async (archive: string) => ProjectArchive.unpackInto(store, await ProjectArchive.read(Uint8Array.from(atob(archive), (char) => char.charCodeAt(0)))),
  change: (changes: Change[]) => {
    for (const [kind, path, what] of changes) {
      if (kind === 'write') {
        files.makeDirectory(at(path).replace(/\/[^/]*$/, ''));
        files.write(at(path), what!);
      } else if (kind === 'move') {
        files.move(at(path), at(what!));
      } else if (kind === 'remove') {
        files.removeTree(at(path));
      } else {
        files.makeDirectory(at(path));
      }
    }
    return store.state.status;
  },
  read: (path: string) => (files.exists(at(path)) ? files.readText(at(path)) : null),
  rewrite: (path: string) => files.write(at(path), files.readText(at(path))),
  flush: async () => { const start = performance.now(); return { ...told(await store.flush()), ms: Math.round(performance.now() - start) }; },
  retry: async () => told(await store.retry()),
  resolve: async ({ path, keep }) => told(await store.resolveConflict(path, keep)),
  state: () => told(store.state),
  most: () => Math.max(...states.map(({ waiting }) => waiting)),
  memory: () => inMemory(),
  events: () => { const all = events; events = []; return all; },
  kept: () => kept,
  close: async () => { watcher?.stop(); return told(await store.close()); },

  remember: async (handle: FileSystemDirectoryHandle) => (await new PickedFolders().remember(handle)).id,
  folders: async () => Promise.all((await new PickedFolders().list()).map(async ({ id, name, handle }) => ({ id, name, permission: await PickedFolders.permissionOf(handle) }))),
  openFolder: async (id: string) => { store = await new PickedFolders().openStore(id, options); return inMemory(); },
  watch: async () => { watcher = await FolderWatcher.start(store); return watcher.isObserving; },
  unwatch: () => watcher!.stop(),
  reconcile: () => watcher!.reconcile(),
};

self.onmessage = async ({ data: { id, task, input } }) => {
  try {
    self.postMessage({ id, value: await TASKS[task](input) });
  } catch (error) {
    self.postMessage({ id, error: `${(error as Error).name}: ${(error as Error).message}` });
  }
};
self.postMessage({ id: 'ready' });
