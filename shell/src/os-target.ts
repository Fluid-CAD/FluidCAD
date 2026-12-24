import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { projectForPath } from '../../launcher/src/projects/app-state';
import { ProjectArchive } from '../../server/src/project-store/project-archive';

/** What the operating system asks the app to open. */
export type OsTarget =
  /** A project's folder, given itself or by a file in it. */
  | { kind: 'project'; path: string }
  /** A project packed in one file, which has no folder yet. */
  | { kind: 'project-file'; path: string };

export type ArgvContext = {
  /** Where the app itself is: a development run has it among its arguments. */
  appPath: string;
  execPath: string;
  /** The folder the arguments were given in, which for a second launch is not this process's. */
  cwd: string;
};

/** What `target`, a path from a file manager or a command line, is to be opened as; null when nothing is there. */
export function osTargetOf(target: string): OsTarget | null {
  if (isProjectFile(target)) {
    return { kind: 'project-file', path: path.resolve(target) };
  }
  const project = projectForPath(target);
  return project === null ? null : { kind: 'project', path: project };
}

/**
 * A path passed on the command line: `fluidcad-desktop <project|file>`.
 *
 * Scans rather than slices by index. A dev run is `electron <app-dir> <project>`
 * and a packaged run is `fluidcad <project>`, and the `second-instance` event
 * hands over the *other* process's argv, which need not match either shape —
 * an index-based slice picked the app directory itself as the project.
 */
export function osTargetFromArgv(argv: string[], { appPath, execPath, cwd }: ArgvContext): OsTarget | null {
  for (const arg of argv.slice(1)) {
    if (arg.startsWith('-')) {
      continue;
    }
    const resolved = path.resolve(cwd, pathOf(arg));
    if (resolved === appPath || resolved === execPath) {
      continue;
    }
    const target = osTargetOf(resolved);
    if (target) {
      return target;
    }
  }
  return null;
}

/** Linux file managers may give a `file:` address (`%U` in the desktop entry). */
function pathOf(arg: string): string {
  try {
    return arg.startsWith('file:') ? fileURLToPath(arg) : arg;
  } catch {
    return arg;
  }
}

function isProjectFile(target: string): boolean {
  return target.toLowerCase().endsWith(ProjectArchive.EXTENSION) && (fs.statSync(target, { throwIfNoEntry: false })?.isFile() ?? false);
}
