// Builds FluidCAD as a folder any static server can serve, the engine and all:
//
//   npm run build:web                       into web/dist
//   npm run build:web -- --base=/v1/        for a host that serves it there
//
// The files are the same whatever the path: only `_headers`, which names
// the paths in full, is written for `--base`. The script builds `lib` and
// `server` first: the engine and the editor's types are made of their output.

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { parseArgs } from 'util';
import { build } from 'vite';
import { EditorTypes } from '../scripts/build-editor-types.ts';
import { EngineBuild } from './engine-build.ts';
import { SiteHeaders } from './site-headers.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

export class WebBuild {
  static readonly OUTPUT = path.join(import.meta.dirname, 'dist');

  static async run(base: string): Promise<void> {
    const site = WebBuild.OUTPUT;
    fs.rmSync(site, { recursive: true, force: true });
    const worker = await EngineBuild.write(site);
    await build({
      configFile: path.join(REPO_ROOT, 'ui/vite.web.config.ts'),
      define: { 'import.meta.env.ENGINE_WORKER': JSON.stringify(worker), 'import.meta.env.HUB_ORIGIN': JSON.stringify(SiteHeaders.HUB) },
      build: { outDir: site, emptyOutDir: false },
    });
    EditorTypes.write(site);
    fs.writeFileSync(path.join(site, SiteHeaders.FILE), SiteHeaders.file(base));
  }

  /** The folder's files with their sizes, the largest first. */
  static files(): { path: string; bytes: number }[] {
    return fs.readdirSync(WebBuild.OUTPUT, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => ({ path: path.relative(WebBuild.OUTPUT, file), bytes: fs.statSync(file).size }))
      .sort((a, b) => b.bytes - a.bytes);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { base: { type: 'string', default: '/' } } });
  await WebBuild.run(values.base);
  const files = WebBuild.files();
  const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
  console.log(`web/dist: ${files.length} files, ${megabytes(files.reduce((sum, { bytes }) => sum + bytes, 0))}`);
  files.slice(0, 8).forEach((file) => console.log(`  ${megabytes(file.bytes).padStart(8)}  ${file.path}`));
}
