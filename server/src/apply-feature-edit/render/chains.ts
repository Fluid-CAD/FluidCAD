// Shared chain fragments: .scope(), .region(), and the chains that say what a feature's result is: thin walls, the operation, or a surface.

import { formatValue, type RegionName, type ValueExpr } from '../value-expr.ts';

/**
 * Render the `.scope(…)` chain from its target expressions; an empty list
 * renders nothing (whole-scene fusion, the kernel default). Always the LAST
 * chain — `.remove()`/`.new()` reset the fusion scope, so the scope must be
 * written after them to survive.
 */
export function renderScopeChain(scopeExprs: string[]): string {
  return scopeExprs.length > 0 ? `.scope(${scopeExprs.join(', ')})` : '';
}

/**
 * A region name as a single-quoted JS string literal. Names are plain
 * identifiers in practice, but a quote or backslash that did slip in must
 * not break the statement, so both are escaped.
 */
export function quoteRegionName(name: string): string {
  return `'${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/**
 * The `.region(…)` chain of a swept feature — the picked regions of its
 * profile by the names their declarations gave them, right after the call
 * so it reads as what the operation builds before how it builds it. Absent
 * or empty writes nothing: the operation takes every region. So does
 * `surface`: a surface is swept from the profile's curves, and the engine
 * refuses `.region()` beside `.surface()`.
 */
export function renderRegionChain(names: RegionName[] | undefined, surface = false): string {
  if (surface || !names || names.length === 0) {
    return '';
  }
  return `.region(${names.map(quoteRegionName).join(', ')})`;
}

/**
 * What a statement says of the result its feature leaves: the operation, the
 * thin walls of a solid, or that it is a surface. Read by every feature
 * whose result is fused, cut or kept apart (extrude, revolve, sweep, loft,
 * wrap, mirror).
 */
export type ResultChains = {
  op: 'add' | 'remove' | 'new';
  /** `.thin(a)` / `.thin(a, b)` offsets, or null for a filled solid. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /**
   * `.surface()`: the profile's curves are swept without being filled. A
   * surface is always a body of its own and has no walls to offset, so the
   * chain stands alone, in place of every other.
   */
  surface?: boolean;
};

/**
 * How a statement says it removes material: `chained`, as `.remove()`, or
 * by its `callee` — an extrude that removes is a `cut(…)` — which chains
 * nothing.
 */
export type RemovalForm = 'chained' | 'callee';

/**
 * The chains that close a feature statement: `.thin(…)`, then the operation
 * — `.remove()` or `.new()`, nothing for an add — then `.scope(…)`, which
 * must come last (see {@link renderScopeChain}). With `surface`, `.surface()`
 * alone: the engine refuses thin walls, an operation and a scope beside it,
 * so none of them is written whatever the options hold.
 */
export function renderOpChains(opts: ResultChains, scopeExprs: string[] = [], removal: RemovalForm = 'chained'): string {
  if (opts.surface) {
    return '.surface()';
  }
  let chains = '';
  if (opts.thin) {
    chains += `.thin(${opts.thin.map(formatValue).join(', ')})`;
  }
  if (opts.op === 'remove') {
    chains += removal === 'chained' ? '.remove()' : '';
  } else if (opts.op === 'new') {
    chains += '.new()';
  }
  return chains + renderScopeChain(scopeExprs);
}

/** The operations a statement's chains can name, the default first. */
const OPERATIONS = ['add', 'remove', 'new'] as const;

/**
 * The operation a statement's recognized chains name, as {@link renderOpChains}
 * writes it back: `.remove()` or `.new()`, else an add — `.add()`, the
 * default, read as written or left out. `operations` narrows the reading to
 * the ones a feature takes, the add first (a fill is joined or kept apart,
 * never removed); every one by default. A statement naming two is not one
 * the dialog can show, so it is refused.
 */
export function readOperation(recognized: ReadonlyMap<string, unknown>): { op: ResultChains['op'] } | { error: string };
export function readOperation<Op extends ResultChains['op']>(
  recognized: ReadonlyMap<string, unknown>,
  operations: readonly Op[],
): { op: Op } | { error: string };
export function readOperation(
  recognized: ReadonlyMap<string, unknown>,
  operations: readonly ResultChains['op'][] = OPERATIONS,
): { op: ResultChains['op'] } | { error: string } {
  const named = operations.filter(op => recognized.has(op));
  if (named.length > 1) {
    return { error: 'the statement chains more than one operation — edit it in the source' };
  }
  return { op: named[0] ?? operations[0] };
}
