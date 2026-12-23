// Lists every route of every router with the Express features its handler
// reaches, and marks the ones that are not "JSON in, JSON out".
//
//   node scan/routes.mjs           writes evidence/routes.json and prints the misfits
//
// A handler's features include those of the functions and methods it calls in
// the same file, and of the helpers that are handed `res` from another file.
import ts from 'typescript';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { HERE, REPO, SERVER_SRC } from '../paths.mjs';

const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'use', 'all']);
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
const files = walk(SERVER_SRC).filter((f) => /from 'express'/.test(readFileSync(f, 'utf8')) && !f.endsWith('server/src/index.ts'));
const sources = new Map(files.map((f) => [f, ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.ESNext, true)]));

/** function or method name → its nodes, over every file that knows Express. */
const callables = new Map();
for (const [file, source] of sources) {
  const visit = (node) => {
    const body = (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) ? node
      : ts.isVariableDeclaration(node) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) ? node : null;
    if (body?.name) {
      const key = body.name.getText();
      let owner = body.parent;
      while (owner && !ts.isClassLike(owner)) owner = owner.parent;
      (callables.get(key) ?? callables.set(key, []).get(key)).push({ file, node: body, className: owner?.name?.text ?? null });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const unresolved = new Set();
/** The declarations a call may reach: the same file's first, else another file's when it is handed `req` or `res`. */
function targetsOf(expression, name, file, handsOver) {
  const all = callables.get(name) ?? [];
  const receiver = ts.isPropertyAccessExpression(expression) ? expression.expression.getText() : null;
  const named = receiver && /^[A-Z]/.test(receiver) ? all.filter((c) => c.className === receiver) : all;
  const here = named.filter((c) => c.file === file);
  if (here.length > 0) return here;
  if (!handsOver) return [];
  if (named.length > 1) {
    unresolved.add(`${receiver ?? ''}.${name} in ${relative(REPO, file)}`);
    return [];
  }
  return named;
}

/** What of `req` and `res` a node touches, following calls. */
function featuresOf(node, file, seen = new Set()) {
  const found = new Set();
  if (seen.has(node)) {
    return found;
  }
  seen.add(node);
  const visit = (at) => {
    if (ts.isPropertyAccessExpression(at) && ts.isIdentifier(at.expression) && /^_?(req|res)$/.test(at.expression.text)) {
      found.add(`${at.expression.text.replace('_', '')}.${at.name.text}`);
    }
    if (ts.isCallExpression(at)) {
      const callee = ts.isIdentifier(at.expression) ? at.expression.text : ts.isPropertyAccessExpression(at.expression) ? at.expression.name.text : null;
      const handsOver = at.arguments.some((a) => ts.isIdentifier(a) && /^_?(req|res)$/.test(a.text));
      for (const target of callee ? targetsOf(at.expression, callee, file, handsOver) : []) {
        featuresOf(target.node, target.file, seen).forEach((f) => found.add(f));
      }
    }
    ts.forEachChild(at, visit);
  };
  visit(node);
  return found;
}

// `headersSent` and `destroyed` are guards a handler reads before answering; any dispatcher answers them.
const JSON_ONLY = new Set(['res.headersSent', 'res.destroyed', 'req.body', 'req.params', 'req.query', 'res.status', 'res.json', 'res.statusCode']);
const routes = [];
for (const [file, source] of sources) {
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && /router$/i.test(node.expression.expression.getText()) && VERBS.has(node.expression.name.text)) {
      const [first, ...rest] = node.arguments;
      const features = new Set();
      for (const handler of rest.length > 0 ? rest : [first]) {
        featuresOf(handler, file).forEach((f) => features.add(f));
        // A handler passed by name.
        if (ts.isIdentifier(handler) || ts.isPropertyAccessExpression(handler)) {
          const name = ts.isIdentifier(handler) ? handler.text : handler.name.text;
          (callables.get(name) ?? []).filter((c) => c.file === file).forEach((c) => featuresOf(c.node, file).forEach((f) => features.add(f)));
        }
      }
      const cacheHeaderOnly = !features.has('res.send') && !features.has('res.on');
      const beyond = [...features].filter((f) => !JSON_ONLY.has(f) && !(cacheHeaderOnly && f === 'res.setHeader')).sort();
      routes.push({
        method: node.expression.name.text.toUpperCase(),
        path: ts.isStringLiteralLike(first) ? first.text : first.getText(),
        file: relative(REPO, file), line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        ...(features.has('res.setHeader') && cacheHeaderOnly ? { setsHeader: true } : {}),
        beyond,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
routes.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
mkdirSync(resolve(HERE, 'evidence'), { recursive: true });
writeFileSync(resolve(HERE, 'evidence/routes.json'), JSON.stringify(routes, null, 1) + '\n');
const misfits = routes.filter((r) => r.beyond.length > 0);
console.log(`${routes.length} routes in ${new Set(routes.map((r) => r.file)).size} files; ${routes.length - misfits.length} are JSON in, JSON out (${routes.filter((r) => r.setsHeader).length} of them also set a header)`);
for (const r of misfits) {
  console.log(`  ${r.method.padEnd(6)} ${r.path}  ${r.file.replace('server/src/', '')}:${r.line}  ${r.beyond.join(' ')}`);
}
if (unresolved.size > 0) {
  console.log('calls handed req/res that match several declarations (check by hand):\n  ' + [...unresolved].join('\n  '));
}
