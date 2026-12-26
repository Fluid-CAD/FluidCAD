import path from 'path';
import { fileURLToPath } from 'url';
import { projectForPath } from '../../launcher/src/projects/app-state';

export type ArgvContext = {
  /** Where the app itself is: a development run has it among its arguments. */
  appPath: string;
  execPath: string;
  /** The folder the arguments were given in, which for a second launch is not this process's. */
  cwd: string;
};

/**
 * The project of a path passed on the command line: `fluidcad-desktop <project|file>`.
 *
 * Scans rather than slices by index. A dev run is `electron <app-dir> <project>`
 * and a packaged run is `fluidcad <project>`, and the `second-instance` event
 * hands over the *other* process's argv, which need not match either shape —
 * an index-based slice picked the app directory itself as the project.
 */
export function projectFromArgv(argv: string[], { appPath, execPath, cwd }: ArgvContext): string | null {
  for (const arg of argv.slice(1)) {
    if (arg.startsWith('-')) {
      continue;
    }
    const resolved = path.resolve(cwd, pathOf(arg));
    if (resolved === appPath || resolved === execPath) {
      continue;
    }
    const project = projectForPath(resolved);
    if (project) {
      return project;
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
