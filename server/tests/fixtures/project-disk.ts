import fs from 'fs';
import os from 'os';
import path from 'path';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import { FakeDisk } from './fake-directory.ts';
import { openStored } from './stored-project.ts';

/** What the tests ask of the disk a project is on: the calls of Node's `fs` they make. */
export type DiskCalls = Pick<typeof fs, 'existsSync' | 'mkdirSync' | 'readFileSync' | 'readdirSync' | 'rmSync' | 'statSync' | 'symlinkSync' | 'writeFileSync'>;

/** A project's folder, and the disk it is on as every other program sees it. */
export interface ProjectDisk {
  root: string;
  disk: DiskCalls;
  /** Resolves once the routes see what the test did to the disk, and the disk holds what the routes did. */
  settled(): Promise<void>;
  /** The folder goes, and Node's files are the platform's again. */
  close(): void;
}

/**
 * A folder for a project, for a test of the routes over it.
 *
 * The tests that import this run twice (the `stored-project` project of
 * `vitest.config.ts`): the first time the folder is a real one, the second
 * the routes work on a browser's copy in memory with a `ProjectStore` behind
 * it, and the test's own calls go to the disk behind that, through no
 * help of the store's.
 */
export async function projectDisk(prefix: string): Promise<ProjectDisk> {
  if (process.env.PROJECT_FILES !== 'store') {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
    return { root, disk: fs, settled: async () => {}, close: () => fs.rmSync(root, { recursive: true, force: true }) };
  }
  const disk = new FakeDisk();
  const { store } = await openStored(disk, { keepOpen: true });
  return {
    root: store.root,
    disk: callsOn(disk, store.root),
    settled: async () => {
      const { status, unsaved } = await store.flush();
      if (status !== 'saved') {
        throw new Error(`Not stored: ${unsaved.map((file) => `${file.path} (${file.message})`).join(', ')}`);
      }
      await store.adoptOutsideChanges();
    },
    close: () => {
      store.stop();
      installPlatform(nodePlatform);
    },
  };
}

function callsOn(disk: FakeDisk, root: string): DiskCalls {
  const { outside } = disk;
  /** `absPath` on the disk; `''` is the project's folder itself. */
  const at = (absPath: string) => path.relative(root, absPath);
  const missing = (absPath: string) => Object.assign(new Error(`ENOENT: ${absPath}`), { code: 'ENOENT' });
  const entry = (absPath: string) => {
    const found = disk.find(at(absPath).split('/').filter((name) => name !== ''));
    if (found === null) {
      throw missing(absPath);
    }
    return found;
  };
  return {
    existsSync: (absPath: string) => outside.exists(at(absPath)),
    mkdirSync: (absPath: string) => outside.makeDirectory(at(absPath)),
    readFileSync: (absPath: string, encoding?: BufferEncoding) => {
      entry(absPath);
      const bytes = Buffer.from(outside.read(at(absPath)));
      return encoding ? bytes.toString(encoding) : bytes;
    },
    readdirSync: (absPath: string) => {
      const found = entry(absPath);
      return found.kind === 'directory' ? [...found.children.keys()] : [];
    },
    rmSync: (absPath: string) => (at(absPath) === '' ? disk.top.children.clear() : outside.remove(at(absPath))),
    statSync: (absPath: string) => {
      const { kind } = entry(absPath);
      return { isDirectory: () => kind === 'directory', isFile: () => kind === 'file' };
    },
    symlinkSync: () => {
      throw new Error('EPERM: a stored project has no links');
    },
    writeFileSync: (absPath: string, content: string | Uint8Array) => outside.write(at(absPath), content),
  } as unknown as DiskCalls;
}
