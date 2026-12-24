import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build, type Plugin } from 'esbuild';
import { openSync } from 'fontkit';
import { FontFaces } from '../lib/dist/io/font-faces.js';
import type { FontFaceInfo } from '../lib/dist/platform/index.js';
import type { PageAsset } from '../server/src/platform/server-platform.ts';

const WEB = import.meta.dirname;
const REPO_ROOT = path.resolve(WEB, '..');

/** The engine as a browser runs it: the worker, bundled, and beside it the kernel, the grammar and the fonts it loads by URL. */
export class EngineBuild {
  /** The folder of the site they go in. */
  static readonly FOLDER = 'engine';

  /** The version all of this is of. */
  static readonly version = (JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string }).version;

  /** The kernel's files that a browser asks for, of its package. */
  private static readonly KERNEL_FILES = [
    'index.js', 'aliases.generated.js', 'opencascade.fluidcad.multi-threaded.js', 'opencascade.fluidcad.multi-threaded.wasm',
  ];

  /** The fonts every project has, each folder with the licence that lets them be shipped. */
  private static readonly FONTS = path.join(WEB, 'fonts/liberation');

  /**
   * The files a browser build puts its own in place of (`REPLACED` in
   * `scripts/import-boundary.ts`). The server reads the compiled library, so
   * the library's is there twice.
   */
  private static readonly REPLACED: Record<string, string> = {
    'lib/platform/default.js': 'lib/platform/browser.ts',
    'lib/dist/platform/default.js': 'lib/dist/platform/browser.js',
    'server/src/platform/default.ts': 'web/worker/server-platform.ts',
    'server/src/packages/scratch-owner.ts': 'web/worker/scratch-owner.ts',
  };

  /**
   * What makes a bundle of the engine one for a browser: a POSIX `path`, the
   * kernel served rather than bundled, and the browser's own files in place
   * of the machine's. tree-sitter's one file for every machine asks for `fs`
   * once it has found itself in Node, which a bundler cannot see it never
   * does in a browser.
   */
  static readonly browser: Plugin = {
    name: 'browser-engine',
    setup({ onResolve }) {
      onResolve({ filter: /^path$/ }, () => ({ path: EngineBuild.installed('path-browserify') }));
      onResolve({ filter: /^ocjs-fluidcad$/ }, () => ({ path: path.join(WEB, 'worker/kernel.ts') }));
      onResolve({ filter: /\/(default|scratch-owner)\.(js|ts)$/ }, ({ path: specifier, resolveDir }) => {
        const file = path.relative(REPO_ROOT, path.resolve(resolveDir, specifier)).replaceAll(path.sep, '/');
        const own = EngineBuild.REPLACED[file];
        return own === undefined ? null : { path: path.join(REPO_ROOT, own) };
      });
      onResolve({ filter: /^fs$/ }, ({ importer }) =>
        importer.endsWith(path.join('web-tree-sitter', 'tree-sitter.js')) ? { path: 'fs', external: true } : null);
    },
  };

  /** Writes the engine into the site at `site`; answers the worker's path in it, and the files that are in the worker. Needs `lib/dist`. */
  static async write(site: string): Promise<{ worker: string; bundled: string[] }> {
    const folder = path.join(site, EngineBuild.FOLDER);
    fs.mkdirSync(folder, { recursive: true });
    const kernel = EngineBuild.writeKernel(folder);
    const grammar = EngineBuild.writeHashed(folder, path.join(REPO_ROOT, 'server/vendor/tree-sitter-javascript.wasm'));
    // tree-sitter looks for its own by this name, beside the worker.
    fs.copyFileSync(EngineBuild.installed('web-tree-sitter/tree-sitter.wasm'), path.join(folder, 'tree-sitter.wasm'));
    const wasm = EngineBuild.KERNEL_FILES.at(-1)!;
    const { outputFiles, metafile } = await build({
      metafile: true,
      entryPoints: { worker: path.join(WEB, 'worker/main.ts') },
      absWorkingDir: REPO_ROOT,
      bundle: true,
      write: false,
      outdir: folder,
      entryNames: '[name]-[hash]',
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      // A class's name is shown to the user now and then, and read by the engine.
      keepNames: true,
      logLevel: 'warning',
      define: {
        FLUIDCAD_SITE: JSON.stringify({
          engineVersion: EngineBuild.version,
          kernel: `./${kernel}/index.js`,
          kernelWasm: `./${kernel}/${wasm}`,
          kernelBytes: fs.statSync(path.join(folder, kernel, wasm)).size,
          grammar: `./${grammar}`,
          fonts: EngineBuild.writeFonts(folder),
          pageAssets: EngineBuild.pageAssets(),
        }),
      },
      plugins: [EngineBuild.browser],
    });
    const [worker] = outputFiles;
    fs.writeFileSync(worker.path, worker.contents);
    const bundled = Object.values(metafile.outputs).flatMap(({ inputs }) =>
      Object.entries(inputs).filter(([, { bytesInOutput }]) => bytesInOutput > 0).map(([file]) => path.join(REPO_ROOT, file)));
    return { worker: `${EngineBuild.FOLDER}/${path.basename(worker.path)}`, bundled };
  }

  /** What the engine puts in the pages it gives out, by file name. */
  private static pageAssets(): Record<PageAsset, string> {
    const read = (name: PageAsset) => fs.readFileSync(path.join(REPO_ROOT, 'server/src/html-view', name), 'utf8');
    return { 'bridge.js': read('bridge.js'), 'workspace-client.js': read('workspace-client.js'), 'workspace-kit.css': read('workspace-kit.css') };
  }

  /** The kernel's files under their own names, by which they ask for each other, in a folder named by what is in them. */
  private static writeKernel(folder: string): string {
    const source = path.dirname(EngineBuild.installed('ocjs-fluidcad'));
    const contents = EngineBuild.KERNEL_FILES.map((name) => fs.readFileSync(path.join(source, name)));
    const kernel = `kernel-${EngineBuild.hash(...contents)}`;
    fs.mkdirSync(path.join(folder, kernel), { recursive: true });
    EngineBuild.KERNEL_FILES.forEach((name, i) => fs.writeFileSync(path.join(folder, kernel, name), contents[i]));
    return kernel;
  }

  /** The fonts and their licence, in a folder named by what is in them; answers what is in each file, by its path beside the worker. */
  private static writeFonts(folder: string): Record<string, FontFaceInfo[]> {
    const names = fs.readdirSync(EngineBuild.FONTS).sort();
    const contents = names.map((name) => fs.readFileSync(path.join(EngineBuild.FONTS, name)));
    const fonts = `fonts-${EngineBuild.hash(...contents)}`;
    fs.mkdirSync(path.join(folder, fonts));
    names.forEach((name, i) => fs.writeFileSync(path.join(folder, fonts, name), contents[i]));
    return Object.fromEntries(names.filter((name) => name.endsWith('.ttf')).map((name) =>
      [`./${fonts}/${name}`, FontFaces.in(openSync(path.join(EngineBuild.FONTS, name))).map((face) => FontFaces.describe(face)!)]));
  }

  private static writeHashed(folder: string, source: string): string {
    const content = fs.readFileSync(source);
    const { name, ext } = path.parse(source);
    const hashed = `${name}-${EngineBuild.hash(content)}${ext}`;
    fs.writeFileSync(path.join(folder, hashed), content);
    return hashed;
  }

  /** The file an import of `specifier` finds. */
  private static installed(specifier: string): string {
    return fileURLToPath(import.meta.resolve(specifier));
  }

  private static hash(...contents: Uint8Array[]): string {
    const hash = crypto.createHash('sha256');
    contents.forEach((content) => hash.update(content));
    return hash.digest('hex').slice(0, 12);
  }
}
