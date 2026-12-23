// Modules the browser build leaves out. Each export throws when it is used,
// not when it is imported, so reaching one at run time is visible.
const refuse = (what: string): any => new Proxy(class {}, {
  construct() { throw new Error(`${what} is not in the browser build`); },
  apply() { throw new Error(`${what} is not in the browser build`); },
});
const refuseCall = (what: string): any => () => { throw new Error(`${what} is not in the browser build`); };

// vite
export const createServer = refuseCall('createServer');
export const createServerModuleRunner = refuseCall('createServerModuleRunner');
export const ESModulesEvaluator = refuse('ESModulesEvaluator');
// esbuild
export const build = refuseCall('esbuild.build');
// chokidar
export const watch = () => ({ on() { return this; }, close: async () => {}, add() {}, unwatch() {} });
// undici
export const EnvHttpProxyAgent = refuse('EnvHttpProxyAgent');
export const setGlobalDispatcher = refuseCall('setGlobalDispatcher');
// module, url, os, http, stream, async_hooks
export const createRequire = refuseCall('createRequire');
export const pathToFileURL = (path: string) => new URL(`file://${path}`);
export const fileURLToPath = (url: string) => new URL(url).pathname;
export const homedir = () => '/home';
export const release = () => '0';
export const Readable = { toWeb: refuseCall('Readable.toWeb') };
export class AsyncLocalStorage { getStore() { return undefined; } run(_store: unknown, fn: () => unknown) { return fn(); } }
export default { createServer, build, watch, homedir, release, createRequire, pathToFileURL, fileURLToPath };
