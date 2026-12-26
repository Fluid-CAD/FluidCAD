import { resolve, sep } from 'path';

/**
 * Whether `path` names something inside the directory `root`, at any depth.
 * `root` itself is not inside, and neither is a sibling whose name starts
 * with its name (`/project-old` beside `/project`).
 *
 * It compares spellings and asks no file system, so a link is not seen: where
 * this guards what is read or written, hand it both paths as
 * `platform.files.canonical` spells them.
 */
export function isWithin(root: string, path: string): boolean {
  const directory = resolve(root);
  const file = resolve(path);
  // Only a file system's or a drive's own root still ends in a separator.
  return file !== directory && file.startsWith(directory.endsWith(sep) ? directory : directory + sep);
}
