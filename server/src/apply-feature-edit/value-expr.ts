// Dialog value slots: the number-or-expression type every option field uses, its validators and its renderers.

import { isExpressionText, loadedJavaScriptParser } from '../code-editor/index.ts';
import { Expressions } from '../routes/feature-ghost/expressions.ts';

/**
 * A dialog numeric slot: a plain number, or verbatim expression text
 * (`height`, `h * 2`) committed by a dialog's expression field. Expressions
 * render as-is into the statement; the build surfaces evaluation errors.
 */
export type ValueExpr = number | string;

/**
 * One `.region()` argument: a key naming a region by the statements on its
 * outer loop (`'b r t l'`), or a position in the sketch's region list.
 */
/** One `.region(…)` argument: the name a `region()` declaration in the sketch gave the region. */
export type RegionName = string;

/** One edge of the profile sketch, by source location — the lib's `RegionEdgeRef`. */
export type RegionEdgeRefSpec = {
  /** 1-indexed line of the statement that drew the edge. */
  line: number;
  /** 0-based run index when a loop executed the statement's call site more than once. */
  occurrence?: number;
  /** The statement's callee (`line`, `circle`, `rect`, `project`) — verified against the source. */
  callee: string;
  /** Sub-edge of a multi-edge statement: a macro slot (`top`) or `e<n>`. */
  edge?: string;
};

/** One half-edge of a picked region's boundary, by source location — the lib's `RegionItemRef`. */
export type RegionItemRefSpec = RegionEdgeRefSpec & {
  /** The region lies on the far side of the edge — rendered `far(entity)`. */
  far: boolean;
};

/**
 * One corner of a picked region — the lib's `RegionCrossingRef`: meeting
 * `n` (from 1) of `a` with `b`, counted along `a`. Rendered
 * `crossing(a, b, n)`, the declaration's last argument.
 */
export type RegionCrossingRefSpec = { a: RegionEdgeRefSpec; b: RegionEdgeRefSpec; n: number };

/**
 * One region a dialog picked — the lib's `RegionPick`: by the name a
 * `region()` declaration already gives it, by its boundary, or both; with
 * the corner that tells the region from its look-alikes when the boundary
 * alone does not. The transform turns picks into declarations in the
 * sketch body and names in the statement's `.region(…)` chain.
 */
export type RegionPickSpec = { name?: string; items?: RegionItemRefSpec[]; crossing?: RegionCrossingRefSpec };

/**
 * A dialog value slot bound to a variable rather than holding a literal: the
 * name the statement writes bare (`size: holeSize`, `hole(size, c)`,
 * `inst.properties.kind`) — an identifier or a dotted member path, never an
 * expression. The choice rows of a custom feature and the value arguments of
 * the built-in dialogs travel it alike.
 */
export type RefValue = { ref: string };

/**
 * What a reference may name: an identifier, or a dotted member path of
 * identifiers (`inst.properties.kind`) — the number rows' dropdown completes
 * the same shapes. Calls, indexes, optional chains and blanks are not names.
 */
const REF_RE = /^[a-zA-Z_$][\w$]*(\.[a-zA-Z_$][\w$]*)*$/;

/**
 * Validate one reference slot: the shape `{ ref: string }` holding a
 * well-formed name. A reference of the shape with a malformed name (`a + b`,
 * `size()`, `a[0]`, `a?.b`, a blank) fails as any other value does — a
 * caller telling the two apart tests the shape first (`TypedInKinds.isRef`).
 */
export function validRef(value: unknown): value is RefValue {
  return refShaped(value) && REF_RE.test(value.ref);
}

/**
 * Whether a value is a reference's shape, `{ ref: string }` — well formed or
 * not. A writer that answers "must name a variable" for a malformed name
 * (rather than fall through to its slot's literal check) tests this first.
 */
export function refShaped(value: unknown): value is RefValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  return typeof (value as { ref?: unknown }).ref === 'string';
}

/**
 * A dialog value slot holding a source expression in place of a literal: the
 * text the statement writes as it is (`left ? 'left' : 'right'`,
 * `count > 4`, `` `rib-${n}` `` read back from the source). Where a number
 * row travels its expression as a bare string, the other typed-in rows of a
 * custom feature — a choice, a boolean, a text — travel it in this shape,
 * since a bare string is one of their literals.
 */
export type ExprValue = { expr: string };

/** Whether a value is an expression's shape, `{ expr: string }` — well formed or not. */
export function exprShaped(value: unknown): value is ExprValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  return typeof (value as { expr?: unknown }).expr === 'string';
}

/**
 * Validate one expression slot for writing: the shape `{ expr: string }`
 * holding text a statement may carry as one argument — what a number row's
 * expression must be (`isExpressionText`: one line, no comment, balanced,
 * no top-level comma or assignment) and, through the grammar, one single
 * expression (`a b`, `(a`, a declaration are none). A dialog's write parses
 * the file before it writes a value, so the parser is loaded by then; the
 * text check alone decides should it not be.
 */
export function validExpr(value: unknown): value is ExprValue {
  if (!exprShaped(value) || !isExpressionText(value.expr)) {
    return false;
  }
  const parser = loadedJavaScriptParser();
  return parser === null || Expressions.parse(value.expr.trim(), parser) !== null;
}

/** A repeat count slot: an integer of at least 2, or safe expression text. */
export function validCountValue(value: unknown): value is ValueExpr {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 2;
  }
  return isExpressionText(value);
}

/**
 * Validate one ValueExpr slot: a finite number meeting the constraints, or
 * safe expression text (constraints can't be checked statically there — the
 * build reports them).
 */
export function validValueExpr(
  value: unknown,
  opts: { nonzero?: boolean; positive?: boolean } = {},
): value is ValueExpr {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return false;
    }
    if (opts.nonzero && value === 0) {
      return false;
    }
    if (opts.positive && value <= 0) {
      return false;
    }
    return true;
  }
  return isExpressionText(value);
}

/**
 * A signed value slot — an offset's distance, a thicken's thickness: the
 * sign picks the side. Where the engine refuses a literal zero, which has no
 * side (an offset curve, a thicken), the routes, the transform and the edit
 * refuse it as the build would, in its words (`zero`); where it takes one
 * (an offset surface copies its faces), so do they. An expression is left
 * to the build, which reports what it comes to.
 */
export class SignedValue {
  /** `field` names the slot in a refusal of its shape; `zero` is the engine's refusal of a zero, null where it takes one. */
  constructor(readonly field: string, readonly zero: string | null = null) {}

  /** Why `value` cannot be written, or null: a number or an expression, and no literal zero the engine refuses. */
  error(value: unknown): string | null {
    if (!validValueExpr(value)) {
      return `${this.field} must be a number or expression`;
    }
    const text = String(value).trim();
    return this.zero !== null && text !== '' && Number(text) === 0 ? this.zero : null;
  }

  /** {@link error} as a spec's refusal: the engine's words for a zero, else `malformed` with what is wrong. */
  specError(value: unknown, malformed: (detail: string) => string): string | null {
    const error = this.error(value);
    return error === null || error === this.zero ? error : malformed(error);
  }
}

export function formatNumber(value: number | undefined): string {
  return Number.isFinite(value) ? String(value) : '1';
}

/** A ValueExpr slot's rendering: a number literal, or the expression verbatim. */
export function formatValue(value: ValueExpr | undefined | null): string {
  if (typeof value === 'string') {
    return value.trim();
  }
  return formatNumber(value ?? undefined);
}

export function validEditThin(thin: unknown): thin is [ValueExpr] | [ValueExpr, ValueExpr] | null {
  if (thin === null) {
    return true;
  }
  return Array.isArray(thin) && thin.length >= 1 && thin.length <= 2
    && thin.every(t => validValueExpr(t, { nonzero: true }));
}

/** A sweep `.extend()` amount: absent or null writes no chain; a value must be positive. */
export function validEditExtend(amount: unknown): amount is ValueExpr | null | undefined {
  return amount === undefined || amount === null || validValueExpr(amount, { positive: true });
}

export function validNonzeroOrNull(value: unknown): value is ValueExpr | null {
  return value === null || validValueExpr(value, { nonzero: true });
}

/** A nullable ValueExpr slot: null (the option is omitted) or a valid value. */
export function validValueExprOrNull(
  value: unknown,
  opts: { nonzero?: boolean; positive?: boolean } = {},
): value is ValueExpr | null {
  return value === null || validValueExpr(value, opts);
}
