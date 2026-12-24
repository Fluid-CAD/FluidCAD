import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach } from 'vitest';

/** Real folders to try project files in, gone after the test. */
export class Folders {
  private static made: string[] = [];

  static make(): string {
    const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-project-file-')));
    Folders.made.push(folder);
    return folder;
  }

  static write(folder: string, files: Record<string, string | Uint8Array | null>): string {
    for (const [name, content] of Object.entries(files)) {
      const place = path.join(folder, name);
      fs.mkdirSync(content === null ? place : path.dirname(place), { recursive: true });
      if (content !== null) {
        fs.writeFileSync(place, content);
      }
    }
    return folder;
  }

  /** Every file in `folder` with its bytes, and every folder as null. */
  static read(folder: string): Record<string, Buffer | null> {
    const entries = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).map((entry): [string, Buffer | null] => {
      const place = path.join(entry.parentPath, entry.name);
      return [path.relative(folder, place).split(path.sep).join('/'), entry.isDirectory() ? null : fs.readFileSync(place)];
    });
    return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  static remove(): void {
    Folders.made.splice(0).forEach((folder) => fs.rmSync(folder, { recursive: true, force: true }));
  }
}

afterEach(() => Folders.remove());
