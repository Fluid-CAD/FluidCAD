import { encodeSourceUrl } from './source-url.ts';
import { StackFrames } from './stack-frames.ts';

/**
 * Turns a module's text into its function, under a name the engine puts in
 * stack frames. Which way does that differs by engine: {@link moduleLoader}
 * asks it.
 */
export type ModuleLoader = {
  /** What the loader puts before the text, on its first line. */
  readonly prefix: string;
  /**
   * Whether some calls have no frame that says where they are, so that a
   * statement would be placed at whoever called the function it is in.
   * JavaScriptCore drops a strict function that returns a call while the
   * call runs (proper tail calls: `() => cylinder(1)`), and gives a class
   * field's value a frame without a place.
   */
  readonly dropsFrames: boolean;
  /** The value of the expression `code`, the text of the module at `path`. */
  load(path: string, code: string): unknown;
  /** The path of the module a frame's file is, or the file itself. */
  pathOf(file: string): string;
};

/**
 * An indirect `eval` whose text names its path in a `sourceURL` comment.
 * Chromium and Firefox put that name in frames, and what was evaluated is
 * collected like any function. Needs `'unsafe-eval'`.
 */
export class EvalLoader implements ModuleLoader {
  readonly prefix = '';
  readonly dropsFrames = false;

  /** `evaluate` replaces the plain `eval`, for a page whose policy asks for trusted types. */
  constructor(private readonly evaluate: (code: string) => unknown = code => (0, eval)(code)) {}

  load(path: string, code: string): unknown {
    return this.evaluate(`${code}\n//# sourceURL=${encodeSourceUrl(path)}`);
  }

  pathOf(file: string): string {
    return file;
  }

  /** Whether this engine names evaluated code in its frames at all. WebKit does not. */
  namesFrames(): boolean {
    try {
      const stack = this.load('/probe.part.js', '(function(){return [new Error().stack][0]})') as () => string;
      return StackFrames.parse(stack()).some(frame => frame.path === '/probe.part.js');
    } catch {
      return false;
    }
  }
}

/**
 * A native module at a Blob URL whose default export is the function. The
 * URL is what frames name, so the loader keeps whose it is. WebKit needs
 * this: it gives a frame of evaluated code neither file nor line. The
 * engine holds each such module for good, so a file costs its text again on
 * every change; a render of unchanged files costs nothing. Needs `blob:`
 * among the script sources.
 */
export class BlobLoader implements ModuleLoader {
  readonly prefix = 'export default ';
  readonly dropsFrames = true;
  /** Every URL ever given out: a pass still running may have an older text's frames. */
  private readonly paths = new Map<string, string>();

  async load(path: string, code: string): Promise<unknown> {
    const url = URL.createObjectURL(new Blob([this.prefix, code], { type: 'text/javascript' }));
    this.paths.set(url, path);
    try {
      return ((await import(/* @vite-ignore */ url)) as { default: unknown }).default;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  pathOf(file: string): string {
    return this.paths.get(file) ?? file;
  }
}

/** The loader whose frames this engine names. */
export function moduleLoader(): ModuleLoader {
  const evaluated = new EvalLoader();
  return evaluated.namesFrames() ? evaluated : new BlobLoader();
}
