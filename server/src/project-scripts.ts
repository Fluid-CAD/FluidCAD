// The model files of the project as the editor holds them — what a
// cross-file analysis reads when it has to know who else names something a
// file declares (a renamed param's readers, the assemblies mating on a part's
// connector).

import { join } from 'path';
import { platform } from '../../lib/dist/platform/index.js';
import { ProjectFiles } from './files/project-files.ts';
import { isScriptPath } from './file-unit.ts';
import { normalizePath } from './normalize-path.ts';

/** The slice of the server this reads: the rendered file, its text, and the host's other buffers. */
export type ScriptServer = {
  getCurrentFileName(): string;
  getCurrentCode(): string | null;
  getLiveBuffer?(filePath: string): string | null;
};

export class ProjectScripts {
  constructor(
    private readonly server: ScriptServer,
    private readonly projectPath: string,
  ) {}

  /**
   * A model file's text as the editor holds it: the rendered file's live
   * text, another file's host buffer when there is one, else the disk.
   * Null when the file cannot be read.
   */
  async read(filePath: string): Promise<string | null> {
    const wanted = normalizePath(filePath);
    if (wanted === normalizePath(this.server.getCurrentFileName())) {
      return this.server.getCurrentCode();
    }
    const buffer = this.server.getLiveBuffer?.(wanted) ?? null;
    if (buffer !== null) {
      return buffer;
    }
    try {
      return await platform.files.readTextLater(wanted);
    } catch {
      return null;
    }
  }

  /**
   * Every readable project script other than `filePath`, with its text.
   * Empty when the server runs without a project. `accept` widens (or
   * narrows) which files count — the model scripts by default; a
   * declaration in a `*.params.js` file is read by other params files too.
   */
  async others(
    filePath: string,
    accept: (relPath: string) => boolean = isScriptPath,
  ): Promise<{ filePath: string; code: string }[]> {
    if (this.projectPath === '') {
      return [];
    }
    const except = normalizePath(filePath);
    const out: { filePath: string; code: string }[] = [];
    for (const rel of await ProjectFiles.collect(this.projectPath)) {
      const other = normalizePath(join(this.projectPath, rel));
      if (!accept(rel) || other === except) {
        continue;
      }
      const code = await this.read(other);
      if (code !== null) {
        out.push({ filePath: other, code });
      }
    }
    return out;
  }
}
