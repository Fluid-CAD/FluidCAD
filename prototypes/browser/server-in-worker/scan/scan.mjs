// Lists every direct use of Node, of a Node-only package and of a Node global
// in server/src and lib (tests excluded), one record per use site.
//
//   node scan/scan.mjs             writes dist/node-uses.json
//
// Syntactic on purpose (TypeScript parser, no type checker): it takes under two
// seconds and needs no build. A use is an identifier that refers to an
// imported binding or an undeclared Node global. Type-only imports and type
// positions are not uses.
import ts from 'typescript';
import { builtinModules } from 'node:module';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HERE, LIB, REPO, SERVER_SRC } from '../paths.mjs';

const BUILTINS = new Set(builtinModules);
/** Third-party packages that need Node or a server; every other package is reported under `packages`. */
export const NODE_PACKAGES = new Set(['chokidar', 'vite', 'esbuild', 'express', 'ws', 'undici', 'get-system-fonts', 'fontkit', 'web-tree-sitter', 'ocjs-fluidcad']);
const GLOBALS = new Set(['process', 'Buffer', '__dirname', '__filename', 'require', 'setImmediate', 'clearImmediate', 'global']);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return ['node_modules', 'dist', 'tests'].includes(entry.name) ? [] : walk(full);
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') ? [full] : [];
  });
}

const moduleOf = (specifier) => {
  if (specifier.startsWith('.') || specifier.startsWith('/')) {
    return null;
  }
  if (specifier.startsWith('node:')) {
    return specifier.slice(5);
  }
  return BUILTINS.has(specifier) ? specifier : specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
};

/** Whether an identifier node is a reference to a value (not a declaration, a property name or a type). */
function isValueReference(node) {
  const p = node.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === node) return false;
  if (ts.isQualifiedName(p) || ts.isTypeReferenceNode(p) || ts.isTypeQueryNode(p)) return false;
  if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p)
    || ts.isMethodSignature(p) || ts.isEnumMember(p) || ts.isGetAccessor(p) || ts.isSetAccessor(p)) && p.name === node) return false;
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isBindingElement(p)
    || ts.isClassDeclaration(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) && p.name === node) return false;
  if (ts.isBindingElement(p) && p.propertyName === node) return false;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isLabeledStatement(p) || ts.isJsxAttribute?.(p)) return false;
  for (let at = p; at; at = at.parent) {
    if (ts.isTypeNode(at) && !ts.isExpressionWithTypeArguments(at)) return false;
    if (ts.isExpressionWithTypeArguments(at)) return ts.isHeritageClause(at.parent) && at.parent.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(at.parent.parent);
    if (ts.isStatement(at) || ts.isBlock(at)) break;
  }
  return true;
}

const scopeNames = new WeakMap();
/** The names a scope node declares itself (parameters, variables, functions, classes, catch bindings). */
function namesOf(scope) {
  let names = scopeNames.get(scope);
  if (names) {
    return names;
  }
  names = new Set();
  const bind = (name) => {
    if (ts.isIdentifier(name)) {
      names.add(name.text);
    } else {
      name.elements.forEach((e) => ts.isBindingElement(e) && bind(e.name));
    }
  };
  const list = (declarations) => declarations.forEach((d) => bind(d.name));
  if (ts.isFunctionLike(scope)) {
    scope.parameters.forEach((p) => bind(p.name));
    if (scope.name && ts.isIdentifier(scope.name) && ts.isFunctionExpression(scope)) {
      names.add(scope.name.text);
    }
  }
  if (ts.isCatchClause(scope) && scope.variableDeclaration) {
    bind(scope.variableDeclaration.name);
  }
  if ((ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) && scope.initializer && ts.isVariableDeclarationList(scope.initializer)) {
    list(scope.initializer.declarations);
  }
  for (const statement of scope.statements ?? []) {
    if (ts.isVariableStatement(statement)) {
      list(statement.declarationList.declarations);
    } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
      names.add(statement.name.text);
    }
  }
  scopeNames.set(scope, names);
  return names;
}

/** Whether a local declaration hides the import or global of this name (`global` is a common variable name here). */
function isShadowed(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (namesOf(at).has(node.text)) {
      return true;
    }
  }
  return false;
}

/** The dotted operation at a reference: `fs.promises.readFile` for a namespace, `readFile` for a named import. */
function operationOf(node) {
  const names = [];
  let at = node;
  while (ts.isPropertyAccessExpression(at.parent) && at.parent.expression === at) {
    at = at.parent;
    names.push(at.name.text);
  }
  return names;
}

function enclosing(node) {
  const names = [];
  for (let at = node.parent; at; at = at.parent) {
    if ((ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at) || ts.isClassDeclaration(at) || ts.isGetAccessor(at) || ts.isPropertyDeclaration(at)) && at.name) {
      names.unshift(at.name.getText());
    } else if (ts.isConstructorDeclaration(at)) {
      names.unshift('constructor');
    } else if (ts.isVariableDeclaration(at) && at.initializer && (ts.isArrowFunction(at.initializer) || ts.isFunctionExpression(at.initializer))) {
      names.unshift(at.name.getText());
    }
  }
  return names.join('.') || '(module scope)';
}

/** Whether the site runs when the module is imported rather than when something is called. */
function atModuleScope(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isFunctionLike(at)) return false;
    if (ts.isPropertyDeclaration(at) && !at.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) return false;
  }
  return true;
}

/** `import { x } …; export { x };` keeps the import. */
function exportsLocally(source, name) {
  return source.statements.some((s) => (ts.isExportDeclaration(s) && !s.moduleSpecifier && !s.isTypeOnly && s.exportClause && ts.isNamedExports(s.exportClause)
    && s.exportClause.elements.some((e) => !e.isTypeOnly && (e.propertyName ?? e.name).text === name)) || (ts.isExportAssignment(s) && ts.isIdentifier(s.expression) && s.expression.text === name));
}

export function scanFile(file) {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
  const rel = relative(REPO, file).replaceAll('\\', '/');
  const bindings = new Map();
  const imports = [];
  const uses = [];
  const importedNames = new Set();
  const usedNames = new Set();
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const lines = text.split('\n');
  const record = (node, module, operation, extra = {}) => {
    const line = lineOf(node);
    uses.push({ file: rel, line, module, operation, in: enclosing(node), ...(atModuleScope(node) ? { onImport: true } : {}), ...extra, text: lines[line - 1].trim().slice(0, 160) });
  };
  for (const statement of source.statements) {
    if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) || !statement.moduleSpecifier) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
    const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : [];
    const exported = ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause) ? statement.exportClause.elements : [];
    const allNamedAreTypes = !clause?.name && ((named.length > 0 && named.every((e) => e.isTypeOnly)) || (exported.length > 0 && exported.every((e) => e.isTypeOnly)));
    const typeOnly = !!clause?.isTypeOnly || !!statement.isTypeOnly || allNamedAreTypes;
    const names = [clause?.name?.text, clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings) ? clause.namedBindings.name.text : null, ...named.filter((e) => !e.isTypeOnly).map((e) => e.name.text)].filter(Boolean);
    names.forEach((name) => importedNames.add(name));
    // `names` null: a bare import or a re-export, always kept.
    imports.push({ specifier, line: lineOf(statement), typeOnly, names: clause ? names : null });
    const module = moduleOf(specifier);
    if (!module || typeOnly || !clause) {
      continue;
    }
    if (clause.name) {
      bindings.set(clause.name.text, { module, member: null });
    }
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      bindings.set(clause.namedBindings.name.text, { module, member: null });
    }
    for (const element of named) {
      if (!element.isTypeOnly) {
        bindings.set(element.name.text, { module, member: (element.propertyName ?? element.name).text });
      }
    }
  }
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      const specifier = argument && ts.isStringLiteralLike(argument) ? argument.text : null;
      const module = specifier && moduleOf(specifier);
      if (module) {
        record(node, module, 'import()', { dynamic: true });
      } else if (specifier === null) {
        record(node, '(computed import)', 'import()', { dynamic: true });
      }
      imports.push({ specifier: specifier ?? '(computed)', line: lineOf(node), typeOnly: false, dynamic: true });
    }
    if (ts.isMetaProperty(node) && ts.isPropertyAccessExpression(node.parent) && ['dirname', 'filename', 'url', 'resolve'].includes(node.parent.name.text)) {
      record(node, 'import.meta', node.parent.name.text);
    }
    if (ts.isIdentifier(node) && (bindings.has(node.text) || GLOBALS.has(node.text) || node.text === 'globalThis' || importedNames.has(node.text)) && isValueReference(node) && !isShadowed(node)) {
      usedNames.add(node.text);
      const binding = bindings.get(node.text);
      const tail = operationOf(node);
      if (binding) {
        const path = [...(binding.member ? [binding.member] : []), ...tail];
        record(node, binding.module, path.join('.') || '(value)');
      } else if (GLOBALS.has(node.text)) {
        record(node, node.text, tail.join('.') || '(value)');
      } else if (node.text === 'globalThis' && GLOBALS.has(tail[0])) {
        record(node, tail[0], tail.slice(1).join('.') || '(value)');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  // An import whose names are only used as types is erased by TypeScript and esbuild alike.
  for (const entry of imports) {
    if (!entry.typeOnly && entry.names && !entry.names.some((name) => usedNames.has(name) || exportsLocally(source, name))) {
      entry.typeOnly = true;
    }
  }
  return { file: rel, imports, uses };
}

export function scanAll() {
  const files = [...walk(SERVER_SRC), ...walk(LIB)].map(scanFile);
  const isNode = (use) => BUILTINS.has(use.module) || BUILTINS.has(use.module.split('/')[0]) || NODE_PACKAGES.has(use.module) || GLOBALS.has(use.module) || use.module === 'import.meta' || use.module === '(computed import)';
  const uses = files.flatMap((f) => f.uses).filter(isNode);
  const packages = {};
  for (const { file, imports } of files) {
    for (const { specifier, typeOnly } of imports) {
      const module = specifier === '(computed)' ? null : moduleOf(specifier);
      if (module && !typeOnly && !BUILTINS.has(module) && !BUILTINS.has(module.split('/')[0])) {
        (packages[module] ??= []).push(file);
      }
    }
  }
  return { files, uses, packages };
}

/** file → the files it imports for a value, resolved to repository-relative .ts paths (lib/dist → lib). */
export function importGraph(files) {
  const known = new Set(files.map((f) => f.file));
  const graph = new Map();
  for (const { file, imports } of files) {
    const out = [];
    for (const { specifier, typeOnly, line, dynamic } of imports) {
      if (typeOnly || !specifier.startsWith('.')) {
        continue;
      }
      let target = relative(REPO, resolve(REPO, dirname(file), specifier)).replaceAll('\\', '/').replace(/^lib\/dist\//, 'lib/').replace(/\.js$/, '.ts');
      if (known.has(target)) {
        out.push({ target, line, dynamic: !!dynamic });
      }
    }
    graph.set(file, out);
  }
  return graph;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { files, uses, packages } = scanAll();
  mkdirSync(resolve(HERE, 'dist'), { recursive: true });
  writeFileSync(resolve(HERE, 'dist/node-uses.json'), JSON.stringify({ files: files.length, uses, packages }, null, 1) + '\n');
  const count = (key) => Object.entries(uses.reduce((acc, use) => ({ ...acc, [key(use)]: (acc[key(use)] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  console.log(`${files.length} files, ${uses.length} uses in ${new Set(uses.map((u) => u.file)).size} files`);
  for (const [module, n] of count((u) => u.module)) {
    console.log(`  ${String(n).padStart(4)}  ${module}`);
  }
  console.log('packages imported for a value:', Object.fromEntries(Object.entries(packages).map(([k, v]) => [k, v.length])));
}
