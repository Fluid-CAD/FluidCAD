// What the package resolver's two files name from Node's modules. The check
// is over if anything calls one.
const missing = (name) => () => { throw new Error(`${name} is not available in a browser`); };
export const realpathSync = Object.assign(missing('realpathSync'), { native: missing('realpathSync.native') });
export const createRequire = () => missing('require');
export const execFileSync = missing('execFileSync');
export const tmpdir = missing('tmpdir');
export const homedir = missing('homedir');
export const fileURLToPath = missing('fileURLToPath');
export const pathToFileURL = missing('pathToFileURL');
export default new Proxy({}, { get: (_, name) => missing(String(name)) });
