import { encodeSourceUrl } from './source-url.ts';

/** A place in a project file. Lines and columns are 1-based, as stack frames count them. */
export type SourcePosition = { path: string; line: number; column: number };

/**
 * The stack of an error about a file's text rather than about a call: its one
 * frame is the place itself, so whoever locates an error by its stack finds
 * it. The frame's function is `import`, which no function can be called.
 */
class PlacedStack {
  static readonly FRAME = /^\s*at import \(/;

  static of(error: Error, { path, line, column }: SourcePosition): string {
    return `${error.name}: ${error.message}\n    at import (${encodeSourceUrl(path)}:${line}:${column})`;
  }
}

/** Whether the frames of `stack` are at places in the files as written, not in the code evaluated for them. */
export function isPlacedStack(stack: string): boolean {
  return PlacedStack.FRAME.test(stack);
}

/** A module that does not parse, with the place the parser stopped at. */
export class ModuleSyntaxError extends SyntaxError {
  constructor(message: string, readonly position: SourcePosition) {
    super(`${message} (${position.path}:${position.line}:${position.column})`);
    this.name = 'SyntaxError';
    this.stack = PlacedStack.of(this, position);
  }
}

/**
 * An import that names nothing the runner can load, at its statement when it
 * is a static one: an `import()` has the frame of its call.
 */
export class ModuleResolveError extends Error {
  /** The file the import names, which is not there or cannot be a module. */
  readonly file: string | null;
  readonly position: SourcePosition | null;

  constructor(readonly reason: string, { file = null, position = null }: { file?: string | null; position?: SourcePosition | null } = {}) {
    super(position ? `${reason} (${position.path}:${position.line}:${position.column})` : reason);
    this.name = 'ModuleResolveError';
    this.file = file;
    this.position = position;
    if (position) {
      this.stack = PlacedStack.of(this, position);
    }
  }

  /** The same refusal at the import statement that met it. */
  at(position: SourcePosition): ModuleResolveError {
    return new ModuleResolveError(this.reason, { file: this.file, position });
  }
}
