import { DirectoryFiles } from './directory-files.ts';
import { ProjectArchiveError, type ProjectContents } from './project-archive.ts';
import type { ProjectStore } from './project-store.ts';
import { StorePath } from './store-path.ts';

/** Puts what a project file holds in the project of an open store. */
export class ProjectUnpacking {
  /**
   * Puts the contents in the project of an open store, which stores them in
   * its own time. Refused as `in-the-way` when the project has other files
   * under these names. A tab that ends before all is stored leaves some of
   * the files, and unpacking once more adds the rest.
   */
  static into(store: ProjectStore, contents: ProjectContents): void {
    const inTheWay = ProjectUnpacking.inTheWay(store, contents);
    if (inTheWay.length > 0) {
      throw new ProjectArchiveError('in-the-way', `This folder has other files of these names: ${inTheWay.slice(0, 3).join(', ')}${inTheWay.length > 3 ? ', …' : ''}.`, inTheWay);
    }
    ProjectUnpacking.addMissing(store, contents);
  }

  /** Puts in the project what it lacks of the contents, or has as an empty file: what a tab that ended while it stored them leaves. */
  static addMissing({ files, root }: ProjectStore, contents: ProjectContents): void {
    const kindAt = (path: string) => files.stat(`${root}/${path}`)?.kind;
    const isBelowFile = (path: string) => StorePath.parentsOf(path).some((parent) => kindAt(parent) === 'file');
    for (const path of StorePath.outermostFirst(contents.directories)) {
      if (kindAt(path) === undefined && !isBelowFile(path)) {
        files.makeDirectory(`${root}/${path}`);
      }
    }
    for (const path of StorePath.inWriteOrder(contents.files.keys())) {
      const bytes = contents.files.get(path);
      const existing = files.stat(`${root}/${path}`);
      const isMissing = existing === null ? !isBelowFile(path) : existing.kind === 'file' && existing.size === 0 && bytes.length > 0;
      if (isMissing) {
        files.write(`${root}/${path}`, bytes);
      }
    }
  }

  /** The project's files that are not the ones the contents have at their place, or would be one with them on a disk that ignores case. */
  private static inTheWay({ files, root, unreadable }: ProjectStore, contents: ProjectContents): string[] {
    const names = new Map<string, string>();
    [...contents.files.keys(), ...contents.directories].forEach((path) => names.set(StorePath.folded(path), path));
    const found = [...unreadable.keys()].filter((path) => names.has(StorePath.folded(path)));
    const visit = (directory: string): void => {
      for (const { name, kind } of files.list(directory === '' ? root : `${root}/${directory}`)) {
        const path = directory === '' ? name : `${directory}/${name}`;
        const ours = names.get(StorePath.folded(path));
        if (kind === 'directory') {
          if (ours !== undefined && contents.files.has(ours)) {
            found.push(path);
          } else if (ours !== undefined) {
            visit(path);
          }
          continue;
        }
        const bytes = files.readBytes(`${root}/${path}`);
        const isOurs = ours === path && contents.files.has(ours) && (bytes.length === 0 || DirectoryFiles.sameBytes(bytes, contents.files.get(ours)));
        if (ours !== undefined && !isOurs) {
          found.push(path);
        }
      }
    };
    visit('');
    return found.sort();
  }
}
