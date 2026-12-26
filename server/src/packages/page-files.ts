import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import { HtmlDocuments } from '../html-view/html-document.ts';
import { PackageLayout } from './package-manifest.ts';

/** The files a page may load, by path from the folder they are served under, forward slashes. */
export type PageFileList = {
  files: string[];
  /** The ones past the limits, which the page goes without. */
  left: string[];
};

/**
 * Which files there are for a page to load. Behind a server a page asks for
 * the ones it names; where there is none (a browser's worker has the engine)
 * nothing answers a sandboxed frame, so the page's host hands it its files
 * beforehand, and needs to know them. Only the names are told: each file is
 * read through the route that serves it, whose checks are the ones that count.
 *
 * A packed `ui/` is small because pack holds it to a size. The open project's
 * own is a folder with anything in it, so what is handed over has the same
 * limits, the nearest files first.
 */
export class PageFiles {
  static readonly MAX_FILES = PackageLayout.UI_FILES;
  static readonly MAX_BYTES = PackageLayout.UI_BYTES;
  /** How many of the files left out are named: enough to say why one is missing. */
  private static readonly MAX_LEFT = 2000;

  /** The files under `folder` a page may load, as far as the limits go; entries that start with a dot and `node_modules` are passed over. */
  static under(folder: string): PageFileList {
    const names: string[] = [];
    let level = [''];
    while (level.length > 0 && names.length < PageFiles.MAX_FILES + PageFiles.MAX_LEFT) {
      const deeper: string[] = [];
      for (const directory of level) {
        for (const { name, kind } of PageFiles.entries(path.join(folder, directory))) {
          if (kind === 'directory') {
            deeper.push(`${directory}${name}/`);
          } else if (kind === 'file' && HtmlDocuments.fileType(name) !== null) {
            names.push(`${directory}${name}`);
          }
        }
      }
      level = deeper;
    }
    return PageFiles.within(folder, names);
  }

  /** Of the files `names` under `folder`, in that order, the ones the limits leave room for. */
  static within(folder: string, names: readonly string[]): PageFileList {
    const list: PageFileList = { files: [], left: [] };
    let bytes = 0;
    for (const name of names) {
      const size = platform.files.stat(path.join(folder, name))?.size ?? 0;
      if (list.files.length < PageFiles.MAX_FILES && bytes + size <= PageFiles.MAX_BYTES) {
        bytes += size;
        list.files.push(name);
      } else if (list.left.length < PageFiles.MAX_LEFT) {
        list.left.push(name);
      }
    }
    return list;
  }

  private static entries(directory: string) {
    try {
      return platform.files.list(directory)
        .filter(({ name }) => !name.startsWith('.') && name !== 'node_modules')
        .sort((a, b) => (a.name < b.name ? -1 : 1));
    } catch {
      return [];
    }
  }
}
