import fs from 'fs';
import path from 'path';
import { SAMPLES, SampleAddresses } from './catalog.ts';

/** The samples as they are in the repository. */
export class SampleFiles {
  private static readonly PROJECTS = path.join(import.meta.dirname, 'projects');
  /** Taken by `npm run pictures:samples`. */
  static readonly PICTURES = path.join(import.meta.dirname, 'pictures');

  /** The texts of a sample's files, by path. */
  static of(id: string): Record<string, string> {
    const folder = path.join(SampleFiles.PROJECTS, id);
    return Object.fromEntries(fs.readdirSync(folder).sort().map((name) => [name, fs.readFileSync(path.join(folder, name), 'utf8')]));
  }

  /** Puts them where the start page asks for them. */
  static write(site: string): void {
    fs.mkdirSync(path.join(site, SampleAddresses.FOLDER), { recursive: true });
    for (const { id } of SAMPLES) {
      fs.writeFileSync(path.join(site, SampleAddresses.filesOf(id)), JSON.stringify(SampleFiles.of(id)));
      fs.copyFileSync(path.join(SampleFiles.PICTURES, `${id}.png`), path.join(site, SampleAddresses.pictureOf(id)));
    }
  }
}
