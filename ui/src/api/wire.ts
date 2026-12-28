// The value shapes every request shares: an expression slot, a declared
// variable, a source location.

import type { SourceLocation } from '../types';

export type { SourceLocation };

/**
 * A dialog numeric slot on the wire: a plain number, or verbatim expression
 * text (`height`, `h * 2`) committed by an expression field. The server
 * renders expressions as-is into the statement.
 */
export type ValueExpr = number | string;

/** A `const <name> = <initializer>` declaration an expression field committed. */
export type NewVariable = { name: string; initializer: string };

export type SourceLocationParam = { filePath?: string; line: number; column: number };
