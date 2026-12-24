// The part of Node's POSIX `path` the server uses.
export const sep = '/';
export function normalize(path) {
  const parts = [];
  for (const part of path.split('/')) {
    if (part === '..' && parts.length > 0 && parts.at(-1) !== '..') {
      parts.pop();
    } else if (part !== '' && part !== '.' && !(part === '..' && path.startsWith('/'))) {
      parts.push(part);
    }
  }
  return (path.startsWith('/') ? '/' : '') + parts.join('/') + (path.endsWith('/') && parts.length > 0 ? '/' : '') || '.';
}
export const join = (...parts) => normalize(parts.filter(Boolean).join('/'));
export const isAbsolute = (path) => path.startsWith('/');
export const resolve = (...parts) => {
  const from = parts.findLastIndex(isAbsolute);
  return normalize(['', ...parts.slice(Math.max(from, 0))].join('/')).replace(/(.)\/$/, '$1');
};
export const dirname = (path) => path.replace(/\/+$/, '').replace(/\/?[^/]*$/, '') || (path.startsWith('/') ? '/' : '.');
export const basename = (path, suffix = '') => {
  const name = path.replace(/\/+$/, '').replace(/^.*\//s, '');
  return suffix && name !== suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
};
export const extname = (path) => /[^/](\.[^./]*)$/.exec(path)?.[1] ?? '';
export const relative = (from, to) => {
  const [a, b] = [resolve(from), resolve(to)].map((path) => path.split('/').filter(Boolean));
  const same = a.findIndex((part, n) => part !== b[n]);
  const shared = same === -1 ? a.length : same;
  return [...a.slice(shared).map(() => '..'), ...b.slice(shared)].join('/');
};
const path = { sep, normalize, join, isAbsolute, resolve, dirname, basename, extname, relative };
export default Object.assign(path, { posix: path });
