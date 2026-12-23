// `fs` over the in-memory snapshot. Only what the bundle imports; a missing
// export is a build error, so this list is the evidence of what is reached.
import { snapshot, type Entry } from '../snapshot.ts';

const decoder = new TextDecoder();

class FsError extends Error {
  constructor(readonly code: string, operation: string, path: string) {
    super(`${code}: ${operation} '${path}'`);
  }
}

const clean = (path: unknown): string => {
  const text = String(path);
  return text.length > 1 ? text.replace(/\/+$/, '') : text;
};
const isDirectory = (path: string) => snapshot.directories.has(path);

function read(path: unknown, operation: string): Entry {
  const entry = snapshot.files.get(clean(path));
  if (!entry) {
    throw new FsError(isDirectory(clean(path)) ? 'EISDIR' : 'ENOENT', operation, clean(path));
  }
  return entry;
}

const encodingOf = (options: any) => (typeof options === 'string' ? options : options?.encoding);

export function readFileSync(path: unknown, options?: any): any {
  snapshot.count('readFileSync');
  const { bytes } = read(path, 'open');
  return encodingOf(options) ? decoder.decode(bytes) : Buffer.from(bytes);
}
export function writeFileSync(path: unknown, content: any): void {
  snapshot.count('writeFileSync');
  snapshot.write(clean(path), content);
}
export function existsSync(path: unknown): boolean {
  snapshot.count('existsSync');
  return snapshot.files.has(clean(path)) || isDirectory(clean(path));
}
class Stat {
  constructor(readonly size: number, readonly mtimeMs: number, private readonly directory: boolean) {}
  get mtime() { return new Date(this.mtimeMs); }
  readonly mode = 0o644;
  isFile() { return !this.directory; }
  isDirectory() { return this.directory; }
  isSymbolicLink() { return false; }
}
export function statSync(path: unknown, options?: any): any {
  snapshot.count('statSync');
  const at = clean(path);
  const entry = snapshot.files.get(at);
  if (entry) {
    return new Stat(entry.bytes.length, entry.mtimeMs, false);
  }
  if (isDirectory(at)) {
    return new Stat(0, 0, true);
  }
  if (options?.throwIfNoEntry === false) {
    return undefined;
  }
  throw new FsError('ENOENT', 'stat', at);
}
export const lstatSync = statSync;
export function realpathSync(path: unknown): string {
  snapshot.count('realpathSync');
  const at = clean(path);
  if (!snapshot.files.has(at) && !isDirectory(at)) {
    throw new FsError('ENOENT', 'realpath', at);
  }
  return at;
}
export function readdirSync(path: unknown, options?: any): any[] {
  snapshot.count('readdirSync');
  const at = clean(path);
  if (!isDirectory(at)) {
    throw new FsError('ENOENT', 'scandir', at);
  }
  const names = snapshot.children(at);
  if (!options?.withFileTypes) {
    return names;
  }
  return names.map((name) => {
    const full = at === '/' ? `/${name}` : `${at}/${name}`;
    const directory = isDirectory(full);
    return { name, parentPath: at, isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false };
  });
}
export function mkdirSync(path: unknown): void {
  snapshot.count('mkdirSync');
  snapshot.mkdir(clean(path));
}
export function unlinkSync(path: unknown): void {
  snapshot.count('unlinkSync');
  read(path, 'unlink');
  snapshot.remove(clean(path));
}
export function renameSync(from: unknown, to: unknown): void {
  snapshot.count('renameSync');
  const { bytes } = read(from, 'rename');
  snapshot.write(clean(to), bytes);
  snapshot.remove(clean(from));
}
export function rmSync(path: unknown): void {
  snapshot.count('rmSync');
  snapshot.remove(clean(path));
}
export const rmdirSync = rmSync;
export function appendFileSync(path: unknown, content: string): void {
  snapshot.write(clean(path), (snapshot.text(clean(path)) ?? '') + content);
}
export function accessSync(path: unknown): void {
  if (!existsSync(path)) {
    throw new FsError('ENOENT', 'access', clean(path));
  }
}
const refuse = (operation: string) => (): never => {
  throw new Error(`fs.${operation} has no meaning in the browser build`);
};
export const chmodSync = refuse('chmodSync');
export const symlinkSync = refuse('symlinkSync');
export const cpSync = refuse('cpSync');
export const createReadStream = refuse('createReadStream');
export const constants = { R_OK: 4, W_OK: 2, O_RDONLY: 0, O_NOFOLLOW: 0 };

export const readFile = async (path: unknown, options?: any) => readFileSync(path, options);
export const writeFile = async (path: unknown, content: any) => writeFileSync(path, content);
export const readdir = async (path: unknown, options?: any) => readdirSync(path, options);
export const stat = async (path: unknown) => statSync(path);
export const mkdir = async (path: unknown) => mkdirSync(path);
export const realpath = async (path: unknown) => realpathSync(path);
export const rm = async (path: unknown) => rmSync(path);
export const rename = async (from: unknown, to: unknown) => renameSync(from, to);
export const utimes = async () => {};
export const open = refuse('open');
export const promises = { readFile, writeFile, readdir, stat, mkdir, realpath, rm, rename, utimes, open };

export default {
  readFileSync, writeFileSync, existsSync, statSync, lstatSync, realpathSync, readdirSync, mkdirSync, unlinkSync, renameSync,
  rmSync, rmdirSync, appendFileSync, accessSync, chmodSync, symlinkSync, cpSync, createReadStream, constants, promises,
};
