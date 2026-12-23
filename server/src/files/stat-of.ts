import { platform, type FileStat } from '../../../lib/dist/platform/index.js';

/**
 * What is at `path`, for a caller that needs something there: nothing there
 * is an `ENOENT`, where `platform.files.stat` answers null.
 */
export function statOf(path: string, options?: { followLinks?: boolean }): FileStat {
  const stat = platform.files.stat(path, options);
  if (!stat) {
    throw Object.assign(new Error(`ENOENT: no such file or directory, stat '${path}'`), { code: 'ENOENT' });
  }
  return stat;
}
