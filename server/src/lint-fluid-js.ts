// Static import linter for `.fluid.js` sources.
//
// LLMs frequently emit a first draft that uses FluidCAD APIs (`sketch`,
// `extrude`, `face`, …) without an `import { … } from "fluidcad/core"` line —
// the script then explodes at runtime with `ReferenceError`. The MCP server
// calls this linter before writing a `.fluid.js` file so the agent gets a
// precise error pointing at the missing symbols instead of a confusing
// render failure.
//
// Tree-sitter (web-tree-sitter + tree-sitter-wasms) is reused — the parser
// instance is the same singleton the param editor in `code-editor.ts` uses.
// Doing it that way means we don't double-load the JavaScript wasm grammar.

import { getJavaScriptParser } from './code-editor/index.ts';
import { lintGlobalParamUnits, lintUnitStatements, type GlobalUnitLintContext, type LintDiagnostic } from './unit-lint.ts';
import { isParamsFile } from './file-kind.ts';
import { lintParamsTree } from './global-params/lint.ts';
import { PartDeclarationLint } from './part-declaration-lint.ts';

type TSNode = {
  type: string;
  text: string;
  startPosition: { row: number; column: number };
  endPosition: { row: number; column: number };
  startIndex: number;
  endIndex: number;
  parent: TSNode | null;
  namedChildren: TSNode[];
  namedChild(i: number): TSNode | null;
  childForFieldName(name: string): TSNode | null;
};

// Authoritative FluidCAD symbol→module map. Mirrors the exports in
// `lib/core/index.ts`, `lib/core/2d/index.ts`, `lib/filters/index.ts`,
// `lib/core/sheet-metal/index.ts`, `lib/core/drawing/index.ts`, and
// `lib/features/2d/constraints/geometry-qualifier.ts`. If a new public symbol
// is added there, add it here too — the import lint is the wall the LLM
// hits, so keep it accurate. A test compares the core list with the exports
// of `lib/core/index.ts`.
const CORE_SYMBOLS = new Set<string>([
  'axis', 'plane', 'sketch', 'fuse', 'subtract', 'common',
  'cut', 'revolve', 'extrude', 'sphere', 'cylinder', 'select', 'shell',
  'chamfer', 'fillet', 'translate', 'rotate', 'mirror', 'copy', 'repeat',
  'load', 'loft', 'sweep', 'rib', 'hole', 'wrap', 'thicken', 'fill', 'helix', 'bridge', 'curve', 'color', 'draft', 'remove', 'deleteFace',
  'part', 'assembly', 'breakpoint', 'connector', 'expose', 'property', 'insert', 'mate', 'replicate', 'relation', 'section', 'split',
  'configurations',
  'line', 'circle', 'ellipse', 'arc', 'eArc', 'offset', 'project', 'intersect',
  'bezier', 'spline', 'point', 'text', 'image',
  // Sketch datum accessors (origin + axes, constraint sketches).
  'origin', 'xAxis', 'yAxis',
  // Region declarations inside a sketch, their far-side wrapper and their corner argument.
  'region', 'far', 'crossing',
  // Document unit declaration — metadata, not a feature (unit-lint.ts).
  'unit',
  // A value declaration: it builds nothing, so it may precede unit().
  'param',
]);

/**
 * Inline conversion helpers (`extrude(inch(1))`). Matched only when the
 * identifier is being CALLED: `m`, `mm`, `cm` and `ft` are exactly the names
 * people give local variables and callback parameters, and the linter's
 * shadow tracking is top-level only — a plain-reference match would refuse
 * to write a file over its own `(m) => m * 2`. A user's own function named
 * `m` is rare enough to be the accepted trade-off.
 */
const UNIT_HELPER_SYMBOLS = new Set<string>(['mm', 'cm', 'm', 'inch', 'ft']);

const FILTER_SYMBOLS = new Set<string>(['face', 'edge']);

const CONSTRAINT_SYMBOLS = new Set<string>([
  // Solved-sketch constraint statements (sketch-rewrite P2).
  'coincident', 'horizontal', 'vertical', 'parallel', 'perpendicular',
  'tangent', 'angle', 'distance', 'radius', 'diameter', 'equal',
  'concentric', 'collinear', 'midpoint', 'symmetric', 'fix', 'offsetFrom',
]);

const SHAPE_SYMBOLS = new Set<string>([
  // Macro shapes (fluidcad/shapes) — atomic self-constrained units.
  'rect',
]);

/**
 * The sheet metal tools (fluidcad/sheet-metal). A test compares the list
 * with the exports of `lib/core/sheet-metal/index.ts`.
 */
const SHEET_METAL_SYMBOLS = new Set<string>(['sheetMetal', 'tab', 'flange', 'contourFlange', 'bend', 'hem', 'cutout', 'unbend', 'rebend', 'jog', 'loftedFlange']);

/**
 * The SDK's generated definitions (fluidcad/sdk) a model file uses: a
 * `definePart` export in a part file, a `defineAssembly` export (and the
 * `Generator` class it takes) in an assembly file. They declare no
 * geometry of their own — no unit-order rule reads them — but a missing
 * import fails the module as surely as a core symbol's.
 */
const SDK_SYMBOLS = new Set<string>(['definePart', 'defineAssembly', 'Generator']);

/**
 * The drawing statements (fluidcad/drawing), which a `*.drawing.js` file
 * imports. A test compares the list with the exports of
 * `lib/core/drawing/index.ts`. They start no geometry: `unit()` has its own
 * rule in a drawing file (it is refused there).
 */
const DRAWING_SYMBOLS = new Set<string>([
  'drawing', 'sheet', 'view', 'projectedView', 'sectionView', 'detailView', 'auxiliaryView',
  'dimension', 'diameter', 'radius', 'angle', 'centerline', 'centerMark', 'note',
]);

/** The module the drawing statements are imported from. */
const DRAWING_MODULE = 'fluidcad/drawing';

/** The suffix of a drawing file, which reads a name both modules export (`diameter`, `radius`, `angle`) as the drawing's. */
const DRAWING_FILE = /\.drawing\.[cm]?js$/;

const MODULE_FOR_SYMBOL = new Map<string, string>();
for (const s of CORE_SYMBOLS) {
  MODULE_FOR_SYMBOL.set(s, 'fluidcad/core');
}
for (const s of FILTER_SYMBOLS) {
  MODULE_FOR_SYMBOL.set(s, 'fluidcad/filters');
}
for (const s of CONSTRAINT_SYMBOLS) {
  MODULE_FOR_SYMBOL.set(s, 'fluidcad/constraints');
}
for (const s of SHAPE_SYMBOLS) {
  MODULE_FOR_SYMBOL.set(s, 'fluidcad/shapes');
}
for (const s of SHEET_METAL_SYMBOLS) {
  MODULE_FOR_SYMBOL.set(s, 'fluidcad/sheet-metal');
}
for (const s of UNIT_HELPER_SYMBOLS) {
  MODULE_FOR_SYMBOL.set(s, 'fluidcad/units');
}
for (const s of SDK_SYMBOLS) {
  MODULE_FOR_SYMBOL.set(s, 'fluidcad/sdk');
}
/**
 * The drawing statements whose names another module exports too: a sketch's
 * `diameter()`, `radius()` and `angle()` are fluidcad/constraints'. Outside
 * a drawing file the name is the other module's.
 */
const SHARED_DRAWING_SYMBOLS = new Set<string>();
for (const s of DRAWING_SYMBOLS) {
  if (MODULE_FOR_SYMBOL.has(s)) {
    SHARED_DRAWING_SYMBOLS.add(s);
  } else {
    MODULE_FOR_SYMBOL.set(s, DRAWING_MODULE);
  }
}

/** The module `symbol` is imported from in the file at `filePath`. */
function moduleFor(symbol: string, filePath: string | undefined): string {
  if (SHARED_DRAWING_SYMBOLS.has(symbol) && filePath !== undefined && DRAWING_FILE.test(filePath)) {
    return DRAWING_MODULE;
  }
  return MODULE_FOR_SYMBOL.get(symbol)!;
}

/**
 * Statements that start geometry for the unit-order rule: every engine
 * statement except the unit declaration itself, and `breakpoint()` and
 * `param()`, which build nothing. Sketch-only symbols are included — they can't legally
 * precede `unit()` either.
 */
const GEOMETRY_CALLEES = new Set<string>(
  [...CORE_SYMBOLS, ...FILTER_SYMBOLS, ...CONSTRAINT_SYMBOLS, ...SHAPE_SYMBOLS, ...SHEET_METAL_SYMBOLS]
    .filter((s) => s !== 'unit' && s !== 'breakpoint' && s !== 'param'),
);

/** The geometry callees of one file: {@link GEOMETRY_CALLEES} less the names the file gives its own meaning. */
function geometryCalleesOf(root: TSNode): ReadonlySet<string> {
  const own = collectOwnNames(root);
  return own.size === 0 ? GEOMETRY_CALLEES : new Set([...GEOMETRY_CALLEES].filter((name) => !own.has(name)));
}

/**
 * The runtime's first-statement rule for `configurations()`
 * (docs/assembly-configurations-plan.md §3.2): the table must be installed
 * before the body resolves any value, so a `param()` that ran earlier in
 * the same body is a build error there. Caught here before the render.
 */
export const CONFIGURATIONS_AFTER_PARAM_MESSAGE =
  "configurations() must come before the body's first param() — move it to the top of the part() or assembly() callback, above every param().";

/** The callee name of a call expression when it is a bare identifier. */
function calleeName(call: TSNode): string | null {
  const fn = call.childForFieldName('function');
  return fn?.type === 'identifier' ? fn.text : null;
}

/** The statement `node` belongs to — its nearest ancestor that is a block's or the program's child. */
function statementOf(node: TSNode): TSNode | null {
  for (let current: TSNode | null = node; current && current.parent; current = current.parent) {
    if (current.parent.type === 'statement_block' || current.parent.type === 'program') {
      return current;
    }
  }
  return null;
}

/**
 * Whether `node` runs a `param()` when its statement does: a `param` call
 * anywhere in it except inside a nested `part()` / `assembly()` definition,
 * whose body is a body of its own with its own rule.
 */
function runsParam(node: TSNode): boolean {
  let found = false;
  walk(node, (n) => {
    if (found) {
      return false;
    }
    if (n.type === 'call_expression') {
      const name = calleeName(n);
      if (name === 'param') {
        found = true;
        return false;
      }
      if (name === 'part' || name === 'assembly') {
        return false;
      }
    }
    return true;
  });
  return found;
}

/**
 * Every `configurations()` statement of a callback body that a `param()`
 * statement of the same body precedes.
 */
function lintConfigurationStatements(root: TSNode): LintDiagnostic[] {
  const diagnostics: LintDiagnostic[] = [];
  walk(root, (node) => {
    if (node.type !== 'call_expression' || calleeName(node) !== 'configurations') {
      return;
    }
    const statement = statementOf(node);
    const block = statement?.parent;
    if (!statement || block?.type !== 'statement_block') {
      return;
    }
    const preceding = block.namedChildren.filter((s) => s.endIndex <= statement.startIndex);
    if (preceding.some(runsParam)) {
      diagnostics.push({
        message: CONFIGURATIONS_AFTER_PARAM_MESSAGE,
        line: node.startPosition.row,
        column: node.startPosition.column,
      });
    }
  });
  return diagnostics;
}

export type EngineSymbol = { name: string; module: string };

/**
 * The full symbol table as data, for surfaces that complete rather than lint —
 * the in-page editor's auto-import suggestions are driven by this same map,
 * so what Monaco offers and what the write guard accepts cannot drift.
 */
export function listEngineSymbols(): EngineSymbol[] {
  return [
    ...Array.from(MODULE_FOR_SYMBOL, ([name, module]) => ({ name, module })),
    // A name two modules export is listed under each.
    ...Array.from(SHARED_DRAWING_SYMBOLS, (name) => ({ name, module: DRAWING_MODULE })),
  ];
}

export type MissingImport = {
  symbol: string;
  module: string;
  /** Zero-based line where the unbound use first appears. */
  line: number;
  /** Zero-based UTF-16 column where the unbound use first appears. */
  column: number;
};

export type LintFluidJsResult = {
  /** Free-variable usages of known symbols that lack an import. */
  missing: MissingImport[];
  /** A copy-pasteable block of suggested import statements, grouped by module. */
  suggestion: string;
  /**
   * File-level rule violations the runtime would reject: `unit()` placement,
   * `configurations()` ordering and the part rules (every part exported
   * from the top level, names unique in the file) in a model, and for a `*.params.js`
   * path the params-file rules of `docs/global-parameters-plan.md` §2.2
   * (`global-params/lint.ts`), `configurations()` among them.
   */
  diagnostics: LintDiagnostic[];
};

export type LintFluidJsOptions = {
  /**
   * The file the code will be written to — `unit()` is illegal in
   * `*.assembly.js`, and a `*.params.js` file follows its own rules.
   */
  filePath?: string;
  /**
   * The project unit, the file's own unit and the project parameters, when
   * the caller has them: a numeric global read in a file whose unit differs
   * from the project's is reported with the converter to wrap it in. Absent,
   * that rule is skipped (a bare lint has no catalog to ask).
   */
  globalUnits?: GlobalUnitLintContext;
};

/** True when `node` is the callee of a call expression (`m(…)`, not `m * 2`). */
function isCalleeUse(node: TSNode): boolean {
  const parent = node.parent;
  if (!parent || parent.type !== 'call_expression') {
    return false;
  }
  const fn = parent.childForFieldName('function');
  return !!fn && fn.startIndex === node.startIndex;
}

/**
 * Walk every named child recursively, invoking `visit` once per node. The
 * walker stops descending into a subtree when `visit` returns `false`.
 */
function walk(node: TSNode, visit: (n: TSNode) => boolean | void): void {
  const cont = visit(node);
  if (cont === false) {
    return;
  }
  for (const child of node.namedChildren) {
    walk(child, visit);
  }
}

/**
 * Determine whether `node` (an `identifier`) is at a position the JS spec
 * treats as a *reference* (would throw `ReferenceError` if unbound) vs a
 * *binding* (a declared name) vs a *property name* (never a reference at
 * all).
 *
 * Tree-sitter's JavaScript grammar has distinct node types for some of
 * these (`property_identifier`, `shorthand_property_identifier_pattern`,
 * etc.), but plain `identifier` nodes still cover a lot of ground and we
 * have to look at parent context to classify them.
 */
export function isReferenceUse(node: TSNode): boolean {
  if (node.type !== 'identifier') {
    return false;
  }
  const parent = node.parent;
  if (!parent) {
    return true;
  }

  switch (parent.type) {
    case 'import_specifier':
    case 'namespace_import':
    case 'import_clause':
    case 'import_statement':
      // Anything inside an `import` statement is bookkeeping, not a use.
      return false;

    case 'variable_declarator': {
      // `const X = ...` → the `name` field is a binding.
      const nameField = parent.childForFieldName('name');
      if (nameField && nameField.startIndex === node.startIndex) {
        return false;
      }
      return true;
    }

    case 'function_declaration':
    case 'function_expression':
    case 'generator_function_declaration':
    case 'class_declaration':
    case 'class_expression':
    case 'method_definition': {
      const nameField = parent.childForFieldName('name');
      if (nameField && nameField.startIndex === node.startIndex) {
        return false;
      }
      return true;
    }

    case 'formal_parameters':
    case 'required_parameter':
    case 'optional_parameter':
    case 'rest_pattern':
      // Parameter names are bindings.
      return false;

    case 'arrow_function': {
      // `(x) => …` or `x => …` — parameter is a binding when it's the
      // function's `parameter` field.
      const param = parent.childForFieldName('parameter');
      if (param && param.startIndex === node.startIndex) {
        return false;
      }
      return true;
    }

    case 'member_expression': {
      // `obj.foo` — the `property` field is a name lookup, not a reference.
      const prop = parent.childForFieldName('property');
      if (prop && prop.startIndex === node.startIndex) {
        return false;
      }
      return true;
    }

    case 'pair': {
      // `{ key: value }` — `key` (if an identifier) is a property name.
      const key = parent.childForFieldName('key');
      if (key && key.startIndex === node.startIndex) {
        return false;
      }
      return true;
    }

    case 'property_signature':
    case 'public_field_definition':
      // Class/object field declarations — the name slot is a binding.
      return false;

    case 'labeled_statement':
      // `label: stmt` — labels are not references.
      return false;
  }

  return true;
}

/**
 * Walk an `import_statement` and collect every name it locally binds.
 * Handles:
 *   - `import x from "…"`               (default)
 *   - `import { a, b as c } from "…"`   (named, with renaming)
 *   - `import x, { a } from "…"`        (default + named)
 *   - `import * as ns from "…"`         (namespace)
 *   - `import "…"`                      (side-effect, binds nothing)
 */
function collectImportedNames(importNode: TSNode, into: Set<string>): void {
  walk(importNode, (n) => {
    if (n.type === 'import_specifier') {
      // `{ a as b }` → `alias` field (b) is what binds; otherwise `name` (a).
      const alias = n.childForFieldName('alias');
      const name = n.childForFieldName('name');
      const local = alias ?? name;
      if (local && local.type === 'identifier') {
        into.add(local.text);
      }
      return false;
    }
    if (n.type === 'namespace_import') {
      const id = n.namedChildren.find((c) => c.type === 'identifier');
      if (id) {
        into.add(id.text);
      }
      return false;
    }
    if (n.type === 'import_clause') {
      // The default import (if any) is a direct `identifier` child.
      for (const child of n.namedChildren) {
        if (child.type === 'identifier') {
          into.add(child.text);
        }
      }
    }
  });
}

/**
 * Collect names that are bound at the top level of the program: `const`,
 * `let`, `var`, `function`, `class`. Used so user code like
 * `const sketch = …` shadows the FluidCAD `sketch` without tripping the
 * lint. A name declared inside a function or a block shadows only there:
 * see {@link collectScopedNames}.
 */
function collectTopLevelDeclaredNames(root: TSNode, into: Set<string>): void {
  for (const stmt of root.namedChildren) {
    if (stmt.type === 'variable_declaration' || stmt.type === 'lexical_declaration') {
      for (const decl of stmt.namedChildren) {
        if (decl.type !== 'variable_declarator') {
          continue;
        }
        const name = decl.childForFieldName('name');
        if (name && name.type === 'identifier') {
          into.add(name.text);
        }
        // Destructuring (`const { a, b } = …`) — pick up shorthand pattern names.
        if (name) {
          walk(name, (n) => {
            if (
              n.type === 'shorthand_property_identifier_pattern' ||
              n.type === 'identifier'
            ) {
              if (n.parent && n.parent.type !== 'pair_pattern') {
                into.add(n.text);
              }
            }
          });
        }
      }
    }
    if (stmt.type === 'function_declaration' || stmt.type === 'class_declaration') {
      const name = stmt.childForFieldName('name');
      if (name && name.type === 'identifier') {
        into.add(name.text);
      }
    }
  }
}

/**
 * The names the file itself gives a meaning: its top-level declarations,
 * and what it imports from a module that is not the engine's. A call of one
 * is the file's own function, whatever engine statement shares its name —
 * `const curve = (t) => …` is not `curve()` from fluidcad/core.
 */
function collectOwnNames(root: TSNode): Set<string> {
  const own = new Set<string>();
  collectTopLevelDeclaredNames(root, own);
  for (const stmt of root.namedChildren) {
    if (stmt.type !== 'import_statement') {
      continue;
    }
    const source = stmt.childForFieldName('source');
    if (!source || !/^['"]fluidcad(\/|['"])/.test(source.text)) {
      collectImportedNames(stmt, own);
    }
  }
  return own;
}

/** The nodes a name is declared in: a block, a function (its parameters), a loop head, a catch. */
const SCOPE_TYPES = new Set([
  'program', 'statement_block', 'arrow_function', 'function_expression', 'function', 'function_declaration',
  'generator_function', 'generator_function_declaration', 'method_definition', 'for_statement',
  'for_in_statement', 'catch_clause', 'class_body',
]);

/** Where `var` and a function's parameters land: the nearest function (or the program). */
const FUNCTION_SCOPE_TYPES = new Set([
  'program', 'arrow_function', 'function_expression', 'function', 'function_declaration',
  'generator_function', 'generator_function_declaration', 'method_definition',
]);

function scopeKey(node: TSNode): string {
  return `${node.type}:${node.startIndex}:${node.endIndex}`;
}

function enclosing(node: TSNode, types: Set<string>): TSNode | null {
  for (let at = node.parent; at; at = at.parent) {
    if (types.has(at.type)) {
      return at;
    }
  }
  return null;
}

/** The names a binding pattern declares: `a`, `{ a, b: c, ...d }`, `[e, f = 1]`. */
function patternNames(pattern: TSNode | null, into: string[]): void {
  if (!pattern) {
    return;
  }
  switch (pattern.type) {
    case 'identifier':
    case 'shorthand_property_identifier_pattern':
      into.push(pattern.text);
      return;
    case 'pair_pattern':
      patternNames(pattern.childForFieldName('value'), into);
      return;
    case 'assignment_pattern':
    case 'object_assignment_pattern':
      patternNames(pattern.childForFieldName('left'), into);
      return;
    default:
      for (const child of pattern.namedChildren) {
        patternNames(child, into);
      }
  }
}

/**
 * Every name the code declares, by the scope it is declared in: `const`,
 * `let`, `var`, functions, classes, parameters, catch bindings. A local
 * `const axis = sketch(…)` inside a part body then shadows the FluidCAD
 * `axis` for the references in that body, and only there.
 */
function collectScopedNames(root: TSNode): Map<string, Set<string>> {
  const scopes = new Map<string, Set<string>>();
  const declare = (scope: TSNode | null, names: string[]) => {
    if (!scope) {
      return;
    }
    const key = scopeKey(scope);
    const set = scopes.get(key) ?? new Set<string>();
    names.forEach(name => set.add(name));
    scopes.set(key, set);
  };
  walk(root, (n) => {
    if (n.type === 'variable_declarator') {
      const names: string[] = [];
      patternNames(n.childForFieldName('name'), names);
      const isVar = n.parent?.type === 'variable_declaration';
      declare(enclosing(n, isVar ? FUNCTION_SCOPE_TYPES : SCOPE_TYPES), names);
    } else if (n.type === 'class_declaration') {
      const name = n.childForFieldName('name');
      if (name) {
        declare(enclosing(n, SCOPE_TYPES), [name.text]);
      }
    } else if (FUNCTION_SCOPE_TYPES.has(n.type) && n.type !== 'program') {
      if (n.type === 'function_declaration' || n.type === 'generator_function_declaration') {
        // A declaration names itself in the scope around it, and its
        // parameters inside it like any other function.
        const name = n.childForFieldName('name');
        if (name) {
          declare(enclosing(n, SCOPE_TYPES), [name.text]);
        }
      }
      const names: string[] = [];
      const params = n.childForFieldName('parameters');
      if (params) {
        patternNames(params, names);
      } else {
        // `x => …`: a lone parameter with no parentheses.
        patternNames(n.childForFieldName('parameter'), names);
      }
      if (n.type === 'function_expression' || n.type === 'function') {
        // A named function expression binds its own name inside itself.
        const name = n.childForFieldName('name');
        if (name) {
          names.push(name.text);
        }
      }
      declare(n, names);
    } else if (n.type === 'for_in_statement' && n.childForFieldName('kind')) {
      // `for (const [i, x] of …)`: the head declares its pattern for the loop.
      const names: string[] = [];
      patternNames(n.childForFieldName('left'), names);
      declare(n, names);
    } else if (n.type === 'catch_clause') {
      const names: string[] = [];
      patternNames(n.childForFieldName('parameter'), names);
      declare(n, names);
    }
  });
  return scopes;
}

/** Whether a scope around `node` declares `name`. */
function isLocallyBound(node: TSNode, name: string, scopes: Map<string, Set<string>>): boolean {
  for (let at = node.parent; at; at = at.parent) {
    if (SCOPE_TYPES.has(at.type) && scopes.get(scopeKey(at))?.has(name)) {
      return true;
    }
  }
  return false;
}

export async function lintFluidJs(code: string, options: LintFluidJsOptions = {}): Promise<LintFluidJsResult> {
  const parser = await getJavaScriptParser();
  const tree = parser.parse(code) as { rootNode: TSNode };
  const root = tree.rootNode;

  const bound = new Set<string>();
  for (const stmt of root.namedChildren) {
    if (stmt.type === 'import_statement') {
      collectImportedNames(stmt, bound);
    }
  }
  collectTopLevelDeclaredNames(root, bound);
  const scoped = collectScopedNames(root);

  const missingByName = new Map<string, MissingImport>();
  walk(root, (n) => {
    if (n.type === 'import_statement') {
      return false;
    }
    if (n.type !== 'identifier') {
      return;
    }
    if (!MODULE_FOR_SYMBOL.has(n.text)) {
      return;
    }
    if (bound.has(n.text) || isLocallyBound(n, n.text, scoped)) {
      return;
    }
    if (!isReferenceUse(n)) {
      return;
    }
    if ((UNIT_HELPER_SYMBOLS.has(n.text) || (DRAWING_SYMBOLS.has(n.text) && !SHARED_DRAWING_SYMBOLS.has(n.text))) && !isCalleeUse(n)) {
      return;
    }
    if (missingByName.has(n.text)) {
      return;
    }
    missingByName.set(n.text, {
      symbol: n.text,
      module: moduleFor(n.text, options.filePath),
      line: n.startPosition.row,
      column: n.startPosition.column,
    });
  });

  const sorted = Array.from(missingByName.values()).sort((a, b) =>
    a.symbol.localeCompare(b.symbol),
  );
  const byModule = new Map<string, string[]>();
  for (const m of sorted) {
    const list = byModule.get(m.module) ?? [];
    list.push(m.symbol);
    byModule.set(m.module, list);
  }
  const suggestion = Array.from(byModule.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([mod, syms]) => `import { ${syms.join(', ')} } from "${mod}";`)
    .join('\n');

  // A params file holds values, so the unit-order rule has nothing to say
  // about it; its own rules (no geometry, every param() exported, …) apply.
  const diagnostics = options.filePath && isParamsFile(options.filePath)
    ? lintParamsTree(tree as any, options.filePath)
    : [
      ...lintUnitStatements(root, options.filePath, geometryCalleesOf(root)),
      ...lintConfigurationStatements(root),
      ...PartDeclarationLint.lint(root as any),
      ...(options.globalUnits ? lintGlobalParamUnits(root, options.filePath, options.globalUnits) : []),
    ];

  return {
    missing: sorted,
    suggestion,
    diagnostics,
  };
}
