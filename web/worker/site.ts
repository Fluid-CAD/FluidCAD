import type { FontFaceInfo } from '../../lib/dist/platform/index.js';
import type { PageAsset } from '../../server/src/platform/server-platform.ts';

/** What the build (`web/engine-build.ts`) says of the folder the worker is in, paths being beside the worker's own file. */
declare const FLUIDCAD_SITE: {
  engineVersion: string;
  /** The kernel package's entry, its other files beside it. */
  kernel: string;
  /** The kernel's WebAssembly, and its size: a server that compresses it does not say how much there is to come. */
  kernelWasm: string;
  kernelBytes: number;
  /** tree-sitter's grammar of JavaScript. */
  grammar: string;
  /** The fonts there are for every project: what is in each file. */
  fonts: Record<string, FontFaceInfo[]>;
  /** What goes into the pages the engine gives out. */
  pageAssets: Record<PageAsset, string>;
};

/** The files the engine loads by URL, and its version. */
export class Site {
  static readonly engineVersion = FLUIDCAD_SITE.engineVersion;
  static readonly kernel = Site.at(FLUIDCAD_SITE.kernel);
  static readonly kernelWasm = Site.at(FLUIDCAD_SITE.kernelWasm);
  static readonly kernelBytes = FLUIDCAD_SITE.kernelBytes;
  static readonly grammar = Site.at(FLUIDCAD_SITE.grammar);
  static readonly fonts = FLUIDCAD_SITE.fonts;
  static readonly pageAssets = FLUIDCAD_SITE.pageAssets;

  /** Beside the worker, wherever the folder is served. */
  static at(file: string): string {
    return new URL(file, import.meta.url).href;
  }
}
