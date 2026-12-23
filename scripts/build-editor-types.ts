// Writes the declarations the in-page editor completes from as files beside
// the page, for a site that has no server to read them from the engine's
// package (`GET /api/engine/types`):
//
//   npm run build:editor-types -- <the site's folder>
//
// `editor-types/engine.json` and `editor-types/occt.json` are what the routes
// answer, byte for byte, and `ui/src/editor/editor-api.ts` asks for them where
// there are no such routes. Run it after `build:lib` and `build:server`, whose
// declarations they are, and publish them with the engine they describe.

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { readEngineTypes, readOcctTypes } from '../server/src/routes/engine-types.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export class EditorTypes {
  /** The folder of the site the files go in, and the page looks in. */
  static readonly FOLDER = 'editor-types';

  /** Writes the files into the site at `site`; answers their paths. */
  static write(site: string): string[] {
    const { version } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string };
    const occt = readOcctTypes();
    if (!occt) {
      throw new Error('The OpenCascade binding\'s declarations are not installed: run `npm ci` first.');
    }
    const folder = path.join(site, EditorTypes.FOLDER);
    fs.mkdirSync(folder, { recursive: true });
    return Object.entries({ engine: readEngineTypes(), occt }).map(([name, payload]) => {
      if (payload.files.length === 0) {
        throw new Error(`No declarations for ${name}.json: build the engine first.`);
      }
      const file = path.join(folder, `${name}.json`);
      fs.writeFileSync(file, JSON.stringify({ version, ...payload }));
      return file;
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const site = process.argv[2];
  if (!site) {
    console.error('Usage: npm run build:editor-types -- <the site\'s folder>');
    process.exit(1);
  }
  for (const file of EditorTypes.write(path.resolve(site))) {
    console.log(`${path.relative(process.cwd(), file)} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
  }
}
