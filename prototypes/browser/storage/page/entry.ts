// What the run scripts call through `page.evaluate`, as `window.P`.
import { packProject, readProjectFile, unpackProject } from '../src/project-file.ts';
import { ProjectStore, sameStamp, type FileStamp, type ProjectSnapshot } from '../src/project-store.ts';
import { ProjectWatcher, type FileSystemChangeRecord, type ProjectChange } from '../src/project-watcher.ts';
import { ProjectWriter } from '../src/project-writer.ts';

interface Timing { n: number; median: number; p95: number; max: number }

function summarize(samples: number[]): Timing {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number): number => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 100) / 100;
  return { n: sorted.length, median: at(0.5), p95: at(0.95), max: at(1) };
}

async function time<T>(n: number, run: (i: number) => Promise<T>): Promise<Timing> {
  const samples: number[] = [];
  for (let i = 0; i < n; i++) {
    const start = performance.now();
    await run(i);
    samples.push(performance.now() - start);
  }
  return summarize(samples);
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function opfs(id: string): Promise<ProjectStore> {
  const root = await navigator.storage.getDirectory();
  return new ProjectStore(await root.getDirectoryHandle(id, { create: true }), { externalWriters: false });
}

async function clearOpfs(): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const names: string[] = [];
  for await (const name of root.keys()) {
    names.push(name);
  }
  for (const name of names) {
    await root.removeEntry(name, { recursive: true });
  }
}

/** A generated project fetched from the server, in the shape a snapshot of it would have. */
async function loadFixture(fixture: string): Promise<ProjectSnapshot> {
  const manifest: string[] = await (await fetch(`/fixtures/${fixture}/manifest`)).json();
  const snapshot: ProjectSnapshot = { files: new Map(), directories: new Set(), unreadable: new Map() };
  for (const path of manifest) {
    const bytes = new Uint8Array(await (await fetch(`/fixtures/${fixture}/file/${path}`)).arrayBuffer());
    snapshot.files.set(path, { bytes, size: bytes.byteLength, mtime: Date.now() });
  }
  return snapshot;
}

/** Copies a generated project from the server into a store. */
async function seed(store: ProjectStore, fixture: string): Promise<{ files: number; bytes: number; ms: number }> {
  const { files } = await loadFixture(fixture);
  const start = performance.now();
  let bytes = 0;
  for (const [path, file] of files) {
    await store.write(path, file.bytes);
    bytes += file.size;
  }
  return { files: files.size, bytes, ms: Math.round(performance.now() - start) };
}

async function digests({ files }: ProjectSnapshot): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const path of [...files.keys()].sort()) {
    result[path] = await sha256(files.get(path)!.bytes);
  }
  return result;
}

const model = (i: number, size = 4096): string => `// edit ${i}\n`.padEnd(size, 'const width = 10;\n');

/** The operations the product repeats: open, reconcile, save, rename. */
async function measureStore(store: ProjectStore, writes = 100): Promise<Record<string, unknown>> {
  const snapshot = await time(7, () => store.snapshot());
  const list = await time(7, () => store.list());
  const newFile = await time(20, (i) => store.write(`bench/new-${i}.js`, model(i)));
  await store.write('bench/model.js', model(-1));
  let stamp = await store.stat('bench/model.js');
  const smallWrite = await time(writes, async (i) => { stamp = await store.write('bench/model.js', model(i), { expected: stamp }); });
  const large = new Uint8Array(1 << 20).fill(65);
  const write1MB = await time(20, () => store.write('bench/large.bin', large));
  const parallel = await time(5, (i) => Promise.all(Array.from({ length: 20 }, (_, k) => store.write(`bench/new-${k}.js`, model(i)))));
  const renameFile = await time(20, (i) => store.rename(`bench/new-${i}.js`, `bench/moved-${i}.js`));
  const renameDirectory = await time(1, () => store.rename('bench', 'bench-moved')); // 22 files
  await store.remove('bench-moved');
  return { snapshot, list, newFile, smallWrite, write1MB, write20InParallel: parallel, renameFile, renameDirectoryOf22: renameDirectory };
}

/** The ZIP half of an unpack, for an engine whose browser storage cannot be written. */
async function unpackToMemory(archive: Blob): Promise<ProjectSnapshot> {
  const { files, directories } = await readProjectFile(archive);
  const snapshot: ProjectSnapshot = { files: new Map(), directories, unreadable: new Map() };
  for (const [path, entry] of files) {
    const bytes = await entry.async('uint8array');
    snapshot.files.set(path, { bytes, size: bytes.byteLength, mtime: entry.date.getTime() });
  }
  return snapshot;
}

const canWriteOpfs = (): boolean => typeof FileSystemFileHandle === 'function' && 'createWritable' in FileSystemFileHandle.prototype;

async function measurePack(id: string, fixture: string, rounds: number): Promise<Record<string, unknown>> {
  const snapshot = await loadFixture(fixture);
  const before = await digests(snapshot);
  const packs: number[] = [];
  const unpacks: number[] = [];
  let archive = new Blob();
  let identical = true;
  for (let i = 0; i < rounds; i++) {
    let start = performance.now();
    archive = await packProject(snapshot);
    packs.push(performance.now() - start);
    let unpacked: ProjectSnapshot;
    if (canWriteOpfs()) {
      const target = await opfs(`${id}-unpacked-${i}`);
      start = performance.now();
      await unpackProject(archive, target);
      unpacks.push(performance.now() - start);
      unpacked = await target.snapshot();
    } else {
      start = performance.now();
      unpacked = await unpackToMemory(archive);
      unpacks.push(performance.now() - start);
    }
    identical &&= JSON.stringify(await digests(unpacked)) === JSON.stringify(before);
  }
  await fetch(`/upload/${id}`, { method: 'POST', body: archive });
  const start = performance.now();
  const fastest = await packProject(snapshot, { level: 1 });
  const packLevel1 = { ms: Math.round(performance.now() - start), archiveBytes: fastest.size };
  return { unpackedInto: canWriteOpfs() ? 'browser storage' : 'memory only', packLevel1, pack: summarize(packs), unpack: summarize(unpacks), archiveBytes: archive.size, identical };
}

async function storageFacts(): Promise<Record<string, unknown>> {
  const attempt = async (run: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await Promise.race([run(), new Promise((resolve) => setTimeout(resolve, 3000, 'no answer in 3 s'))]);
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  };
  return {
    picker: 'showDirectoryPicker' in window,
    observer: 'FileSystemObserver' in window,
    createWritable: typeof FileSystemFileHandle === 'function' && 'createWritable' in FileSystemFileHandle.prototype,
    move: typeof FileSystemFileHandle === 'function' && 'move' in FileSystemFileHandle.prototype,
    opfs: await attempt(async () => { await (await opfs('probe')).write('a.txt', 'a'); return 'works'; }),
    estimate: await attempt(async () => { const { usage, quota } = await navigator.storage.estimate(); return { usage, quotaGiB: Math.round((quota ?? 0) / 2 ** 30 * 100) / 100 }; }),
    persisted: await attempt(() => navigator.storage.persisted()),
    persist: await attempt(() => navigator.storage.persist()),
    persistedAfter: await attempt(() => navigator.storage.persisted()),
    handleInIndexedDB: await attempt(async () => { await idbPut('probe', (await opfs('probe')).root); return (await idbGet('probe'))?.kind; }),
  };
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('storage-prototype', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('handles');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbPut(key: string, handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('handles', 'readwrite');
    transaction.objectStore('handles').put(handle, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
  db.close();
}

async function idbGet(key: string): Promise<FileSystemDirectoryHandle | undefined> {
  const db = await database();
  const handle = await new Promise<FileSystemDirectoryHandle | undefined>((resolve, reject) => {
    const request = db.transaction('handles').objectStore('handles').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return handle;
}

/** Resolves with the handle of the next directory dropped on the page. */
function nextDrop(): Promise<FileSystemDirectoryHandle> {
  return new Promise((resolve, reject) => {
    addEventListener('dragover', (event) => event.preventDefault());
    addEventListener('drop', (event) => {
      event.preventDefault();
      const item = event.dataTransfer!.items[0] as DataTransferItem & { getAsFileSystemHandle(): Promise<FileSystemDirectoryHandle> };
      item.getAsFileSystemHandle().then(resolve, reject);
    }, { once: true });
  });
}

interface RawRecord { at: number; batch: number; type: string; path: string; from?: string; kind?: string }

/** Every record as the browser delivers it, with the time it arrived. */
class Recorder {
  records: RawRecord[] = [];
  private batch = 0;
  private observer: { observe(handle: FileSystemHandle, options: object): Promise<void>; disconnect(): void } | null = null;

  async start(handle: FileSystemHandle): Promise<string> {
    const Observer = (window as unknown as { FileSystemObserver: new (callback: (records: FileSystemChangeRecord[]) => void) => NonNullable<Recorder['observer']> }).FileSystemObserver;
    this.observer = new Observer((records) => {
      const at = Date.now();
      this.batch++;
      for (const record of records) {
        this.records.push({
          at, batch: this.batch, type: record.type, path: record.relativePathComponents.join('/'),
          from: record.relativePathMovedFrom?.join('/'), kind: record.changedHandle?.kind,
        });
      }
    });
    const start = performance.now();
    try {
      await this.observer.observe(handle, { recursive: true });
      return `observing after ${Math.round(performance.now() - start)} ms`;
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  }

  take(): RawRecord[] {
    return this.records.splice(0);
  }

  stop(): void {
    this.observer?.disconnect();
  }
}

const live: { store?: ProjectStore; watcher?: ProjectWatcher; changes: ProjectChange[] } = { changes: [] };

/** What a browser that nobody drives does with `?auto=<name>`: runs it and posts the answer to the server. */
const AUTO: Record<string, () => Promise<unknown>> = {
  facts: () => storageFacts(),
  async handle() {
    const handle = await idbGet('probe');
    const file = await (await handle!.getFileHandle('a.txt')).getFile();
    return { stored: `${handle!.name}/a.txt holds "${await file.text()}"`, persisted: await navigator.storage.persisted() };
  },
  async writes() {
    const store = await opfs('writes');
    return { newFile: await time(20, (i) => store.write(`new-${i}.js`, model(i))), smallWrite: await time(50, (i) => store.write('model.js', model(i))) };
  },
  async store() {
    const results: Record<string, unknown> = {};
    for (const name of ['small', 'packages', 'asset']) {
      const store = await opfs(name);
      results[name] = { seed: await seed(store, name), ...(await measureStore(store)) };
    }
    return results;
  },
  async projectFile() {
    const results: Record<string, unknown> = {};
    for (const name of ['small', 'packages', 'asset']) {
      results[name] = await measurePack(`manual-${name}`, name, 1);
    }
    return results;
  },
};

async function postReport(name: string, value: unknown): Promise<void> {
  await fetch(`/report/${name}`, { method: 'POST', body: JSON.stringify({ userAgent: navigator.userAgent, value }) });
}

const query = new URLSearchParams(location.search);
const auto = query.get('auto');
if (auto) {
  AUTO[auto]().catch((error) => `${error.name}: ${error.message}`)
    .then((value) => postReport(auto, value))
    .then(() => { document.title = 'done'; });
}
if (query.has('manual')) {
  showManualPage();
}

/** Buttons for a person at a browser no script can reach: real Safari, and Chrome on Windows and macOS. */
function showManualPage(): void {
  const output = document.createElement('pre');
  const print = (text: string): void => { output.textContent += `${text}\n`; };
  const button = (label: string, run: () => Promise<unknown>): void => {
    const element = document.createElement('button');
    element.textContent = label;
    element.onclick = async () => {
      print(`> ${label}`);
      const value = await run().catch((error) => `${error.name}: ${error.message}`);
      print(JSON.stringify(value, null, 1));
      await postReport('manual', { label, value });
    };
    document.body.append(element);
  };
  for (const [name, run] of Object.entries(AUTO)) {
    button(name, run);
  }
  const useFolder = async (handle: FileSystemDirectoryHandle): Promise<unknown> => {
    live.store = new ProjectStore(handle, { externalWriters: true });
    const recorder = new Recorder();
    const observing = await recorder.start(handle).catch((error) => String(error));
    setInterval(() => recorder.take().forEach((record) => print(`${record.type} ${record.from ? `${record.from} -> ` : ''}${record.path} (${record.kind ?? 'no handle'})`)), 200);
    return { name: handle.name, observing };
  };
  if ('showDirectoryPicker' in window) {
    button('pick a folder', async () => {
      const handle = await (window as unknown as { showDirectoryPicker(options: object): Promise<FileSystemDirectoryHandle> }).showDirectoryPicker({ mode: 'readwrite' });
      await idbPut('project', handle);
      return useFolder(handle);
    });
    button('reopen the last folder', async () => {
      const handle = (await idbGet('project')) as FileSystemDirectoryHandle & { queryPermission(options: object): Promise<string>; requestPermission(options: object): Promise<string> };
      const before = await handle.queryPermission({ mode: 'readwrite' });
      return { before, after: await handle.requestPermission({ mode: 'readwrite' }), ...(await useFolder(handle) as object) };
    });
    button('time the folder', () => measureStore(live.store!));
    button('rename case-test.js to Case-Test.js', async () => {
      await live.store!.write('case-test.js', 'kept');
      await live.store!.rename('case-test.js', 'Case-Test.js');
      return [...(await live.store!.list()).files.keys()].filter((path) => path.toLowerCase() === 'case-test.js');
    });
    button('start a write and leave it open', async () => {
      const stream = await (await live.store!.root.getFileHandle('open-write.js', { create: true })).createWritable();
      await stream.write('half');
      (window as unknown as { openStream: unknown }).openStream = stream;
      return 'now quit the browser and look for open-write.js.crswap';
    });
  }
  document.body.append(output);
}

const P = {
  ProjectStore, ProjectWatcher, ProjectWriter, Recorder, packProject, readProjectFile, unpackProject, sameStamp,
  opfs, clearOpfs, seed, digests, measureStore, measurePack, storageFacts, idbPut, idbGet, nextDrop, time, model, live,
};
export type PageApi = typeof P;
export type { FileStamp };
(window as unknown as { P: PageApi }).P = P;
