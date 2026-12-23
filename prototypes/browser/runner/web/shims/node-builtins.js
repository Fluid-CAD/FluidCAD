// What the engine imports from Node and a browser does not have. Nothing here is reached by the models rendered.
const missing = (name) => () => { throw new Error(`${name} is not available in a browser`); };
export const existsSync = () => false;
export const readdirSync = () => [];
export const realpathSync = (path) => path;
export const statSync = () => undefined;
export const readFileSync = missing('readFileSync');
export const writeFileSync = missing('writeFileSync');
export const mkdirSync = missing('mkdirSync');
export const randomUUID = () => crypto.randomUUID();
export const join = (...parts) => parts.join('/').replace(/\/+/g, '/');
export const resolve = join;
export const dirname = (path) => path.slice(0, path.lastIndexOf('/')) || '/';
export const basename = (path) => path.slice(path.lastIndexOf('/') + 1);
export const extname = (path) => /\.[^./]*$/.exec(path)?.[0] ?? '';
export const isAbsolute = (path) => path.startsWith('/');
export const relative = (from, to) => (to.startsWith(`${from}/`) ? to.slice(from.length + 1) : to);
export const sep = '/';
// fontkit and get-system-fonts: a browser lists no fonts, and no model here writes text.
export const openSync = missing('openSync');
export const create = missing('create');
export default Object.assign(() => [], { existsSync, readdirSync, statSync, readFileSync, writeFileSync, randomUUID, join, resolve, dirname, basename, extname, isAbsolute, relative, sep, openSync, create });
