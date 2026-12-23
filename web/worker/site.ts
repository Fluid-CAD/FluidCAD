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
};

/** The files the engine loads by URL, and its version. */
export class Site {
  static readonly engineVersion = FLUIDCAD_SITE.engineVersion;
  static readonly kernel = Site.at(FLUIDCAD_SITE.kernel);
  static readonly kernelWasm = Site.at(FLUIDCAD_SITE.kernelWasm);
  static readonly kernelBytes = FLUIDCAD_SITE.kernelBytes;
  static readonly grammar = Site.at(FLUIDCAD_SITE.grammar);

  /** Beside the worker, wherever the folder is served. */
  private static at(file: string): string {
    return new URL(file, import.meta.url).href;
  }
}
