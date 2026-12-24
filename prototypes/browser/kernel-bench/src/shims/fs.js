// In-memory node:fs: the "one injected writer" STEP import needs (feature 8).
export const memory = new Map();
export const mkdirSync = () => undefined;
export const writeFileSync = (path, data) => { memory.set(path, data); };
export const existsSync = (path) => memory.has(path);
export const realpathSync = undefined;
export const statSync = () => ({ mtimeMs: 0, size: 0 });
export const readdirSync = () => [];
export function readFileSync(path, encoding) {
  if (!memory.has(path)) {
    throw new Error(`no such file in memory: ${path}`);
  }
  const data = memory.get(path);
  return encoding && typeof data !== 'string' ? new TextDecoder().decode(data) : data;
}
export default { realpathSync, statSync, mkdirSync, writeFileSync, existsSync, readdirSync, readFileSync };
