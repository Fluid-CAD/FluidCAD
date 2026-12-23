import { create } from 'fontkit-browser-build';
export { create };
/** fontkit's browser build has no openSync: the engine's import of it fails the build without this. */
export function openSync(path: string): never {
  throw new Error(`no font file ${path}`);
}
export default { create, openSync };
