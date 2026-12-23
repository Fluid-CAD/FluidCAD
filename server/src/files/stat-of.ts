import { platform, type FileStat } from '../../../lib/dist/platform/index.js';

const REASONS = { ENOENT: 'no such file or directory', ENOTDIR: 'not a directory' };

/**
 * What is at `path`, for a caller that needs something there: where
 * `platform.files.stat` answers null, this throws as Node's own `stat` does,
 * `ENOTDIR` for a path that leads through a file and `ENOENT` for any other.
 */
export function statOf(path: string, options?: { followLinks?: boolean }): FileStat {
  const stat = platform.files.stat(path, options);
  if (stat) {
    return stat;
  }
  const code = leadsThroughFile(path) ? 'ENOTDIR' : 'ENOENT';
  throw Object.assign(new Error(`${code}: ${REASONS[code]}, stat '${path}'`), { code });
}

function leadsThroughFile(path: string): boolean {
  try {
    platform.files.canonical(path);
    return false;
  } catch (err) {
    return (err as { code?: string }).code === 'ENOTDIR';
  }
}
