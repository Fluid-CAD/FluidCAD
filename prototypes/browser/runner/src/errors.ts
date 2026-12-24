/** A place in a project file. Lines and columns are 1-based, as stack frames count them. */
export type SourcePosition = { path: string; line: number; column: number };

/** A module that does not parse, with the place the parser stopped at. */
export class ModuleSyntaxError extends SyntaxError {
  constructor(message: string, readonly position: SourcePosition) {
    super(`${message} (${position.path}:${position.line}:${position.column})`);
    this.name = 'SyntaxError';
  }
}

/** An import that names nothing the runner can load, at the import's place when it is a static one. */
export class ModuleResolveError extends Error {
  constructor(message: string, readonly position: SourcePosition | null = null) {
    super(position ? `${message} (${position.path}:${position.line}:${position.column})` : message);
    this.name = 'ModuleResolveError';
  }
}
