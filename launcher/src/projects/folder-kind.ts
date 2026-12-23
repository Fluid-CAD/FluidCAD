import { isFluidScriptFile } from '../file-kind.ts';

/**
 * What the entries of a folder make it, for opening or creating a project
 * there. Free of Node, so the web app's start screen judges a folder the user
 * picked by the same rule.
 */
export type FolderKind = 'project' | 'empty' | 'not-empty';

/** OS litter that does not make a folder non-empty. */
const IGNORED_ENTRIES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/** A folder's entries make a project when it has an `init.js` or a model file at its top. */
export function holdsProject(entries: string[]): boolean {
  return entries.some((name) => name === 'init.js' || isFluidScriptFile(name));
}

export function folderKind(entries: string[]): FolderKind {
  if (holdsProject(entries)) {
    return 'project';
  }
  return entries.every((name) => IGNORED_ENTRIES.has(name)) ? 'empty' : 'not-empty';
}
