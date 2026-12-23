// Keeps Node out of the code a browser build shares with the desktop.
//
//   npx tsx scripts/import-boundary.ts            lists what breaks the rules
//   npx tsx scripts/import-boundary.ts --shrink   drops what no longer does from the allow list
//
// `lib` and `server/src` are common code but for the Node layer listed here,
// and the files a browser build replaces, which may use anything. Common code
// may not:
//
//   - import a Node module, other than `path` (a browser build has a POSIX one),
//     or a package that is no use without Node;
//   - use a global only Node has (`process`, `Buffer`, `__dirname`, …);
//   - import a file of the Node layer.
//
// What broke a rule before there was one is in import-boundary.allow.json. The
// list only shrinks: something new fails the check, and so does an entry that
// is no longer needed. A type is no use of anything, since none is left in
// the JavaScript, so `import type` is always fine.

import fs from 'fs';
import { isBuiltin } from 'module';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import ts from 'typescript';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** File → what it uses against the rules: a module, a global, or a file of the Node layer. */
export type Violations = Record<string, string[]>;

export class ImportBoundary {
  static readonly ALLOW_LIST = path.join(REPO_ROOT, 'scripts/import-boundary.allow.json');

  private static readonly SOURCES = ['lib', 'server/src'];
  private static readonly SKIPPED = ['node_modules', 'dist', 'tests'];

  /** The files that are the desktop's alone: a browser build goes without them, or has its own in their place. */
  private static readonly NODE_LAYER = new Set([
    'lib/platform/node.ts',
    'server/src/agent-credentials.ts',
    'server/src/api.ts',
    'server/src/files/project-watcher.ts',
    'server/src/global-registry.ts',
    'server/src/host/engine-import-resolver.ts',
    'server/src/host/engine-resolution.ts',
    'server/src/host/local-scene-host.ts',
    'server/src/host/package-evaluation-scope.ts',
    'server/src/host/package-module-transforms.ts',
    'server/src/hub/hub-app-login.ts',
    'server/src/hub/hub-app-publish.ts',
    'server/src/hub/hub-credentials.ts',
    'server/src/hub/hub-download.ts',
    'server/src/hub/hub-file-cache.ts',
    'server/src/hub/hub-login.ts',
    'server/src/hub/hub-logout.ts',
    'server/src/hub/hub-maintainer.ts',
    'server/src/hub/hub-publisher.ts',
    'server/src/hub/hub-transport.ts',
    'server/src/http/express.ts',
    'server/src/index.ts',
    'server/src/instance-file.ts',
    'server/src/lib-identity.ts',
    'server/src/model-package/pack.ts',
    'server/src/packages/package-data-watcher.ts',
    'server/src/packages/package-editor-types.ts',
    'server/src/packages/package-scaffold.ts',
    'server/src/platform/node.ts',
    'server/src/routes/agent.ts',
    'server/src/routes/engine-types.ts',
    'server/src/web-socket-connections.ts',
  ]);

  /** The files a browser build puts its own in place of: common code may import them, and they the Node layer. */
  private static readonly REPLACED = new Set([
    'lib/platform/default.ts',
    'server/src/packages/scratch-owner.ts',
    'server/src/platform/default.ts',
  ]);

  private static readonly ALLOWED_MODULES = new Set(['path', 'node:path']);

  /** Packages that need Node or are a server; the rest run in a browser, or its bundle says otherwise. */
  private static readonly NODE_PACKAGES = new Set(['chokidar', 'esbuild', 'express', 'get-system-fonts', 'open', 'tar', 'undici', 'vite', 'ws']);

  private static readonly NODE_GLOBALS = new Set(['process', 'Buffer', '__dirname', '__filename', 'require', 'setImmediate', 'clearImmediate']);

  /** Every rule common code breaks today, by file, in order. */
  static scan(): Violations {
    const found: Violations = {};
    for (const file of ImportBoundary.SOURCES.flatMap((dir) => ImportBoundary.sourcesIn(dir)).sort()) {
      if (ImportBoundary.NODE_LAYER.has(file) || ImportBoundary.REPLACED.has(file)) {
        continue;
      }
      const used = ImportBoundary.violationsOf(file, fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'));
      if (used.length > 0) {
        found[file] = used;
      }
    }
    return found;
  }

  /** What `source`, the text of the common file `file` (from the repository's root), uses against the rules, sorted. */
  static violationsOf(file: string, source: string): string[] {
    if (!ImportBoundary.maybeViolates(file, source)) {
      return [];
    }
    // The JavaScript, so that types and the imports only they use are gone.
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    });
    const parsed = ts.createSourceFile(`${file}.js`, outputText, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
    const found = new Set<string>();
    const visit = (node: ts.Node): void => {
      const specifier = ImportBoundary.specifierOf(node);
      const used = specifier !== null
        ? ImportBoundary.forbiddenImport(file, specifier)
        : ImportBoundary.nodeGlobal(node);
      if (used !== null) {
        found.add(used);
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed);
    return [...found].sort();
  }

  /** What `found` holds that `allowed` does not. */
  static missingFrom(allowed: Violations, found: Violations): Violations {
    const out: Violations = {};
    for (const [file, used] of Object.entries(found)) {
      const missing = used.filter((what) => !(allowed[file] ?? []).includes(what));
      if (missing.length > 0) {
        out[file] = missing;
      }
    }
    return out;
  }

  static allowed(): Violations {
    return JSON.parse(fs.readFileSync(ImportBoundary.ALLOW_LIST, 'utf8'));
  }

  /** Drops every allowance `found` no longer needs, and adds none. */
  static shrink(found: Violations): void {
    const allowed = ImportBoundary.allowed();
    const kept = Object.entries(allowed)
      .map(([file, used]) => [file, used.filter((what) => (found[file] ?? []).includes(what))] as const)
      .filter(([, used]) => used.length > 0);
    fs.writeFileSync(ImportBoundary.ALLOW_LIST, ImportBoundary.print(Object.fromEntries(kept) as Violations));
  }

  /** The allow list's JSON, a line per file so that a change to one is a change to a line. */
  static print(violations: Violations): string {
    const lines = Object.entries(violations).map(([file, used]) => `  ${JSON.stringify(file)}: [${used.map((what) => JSON.stringify(what)).join(', ')}]`);
    return `{\n${lines.join(',\n')}\n}\n`;
  }

  /** The files of the Node layer that are gone, which the list must drop. */
  static missingNodeFiles(): string[] {
    return [...ImportBoundary.NODE_LAYER, ...ImportBoundary.REPLACED].filter((file) => !fs.existsSync(path.join(REPO_ROOT, file)));
  }

  /** Whether `source` as written, types and all, names something forbidden: most files do not, and are read no further. */
  private static maybeViolates(file: string, source: string): boolean {
    return ts.preProcessFile(source).importedFiles.some(({ fileName }) => ImportBoundary.forbiddenImport(file, fileName) !== null)
      || new RegExp(`\\b(${[...ImportBoundary.NODE_GLOBALS, 'dirname', 'filename'].join('|')})\\b`).test(source);
  }

  private static sourcesIn(dir: string): string[] {
    return fs.readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        return ImportBoundary.SKIPPED.includes(entry.name) ? [] : ImportBoundary.sourcesIn(file);
      }
      return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') ? [file] : [];
    });
  }

  /** The module an import, a re-export or an `import()` names; null for any other node, or a name computed as it runs. */
  private static specifierOf(node: ts.Node): string | null {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      return node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null;
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [name] = node.arguments;
      return name && ts.isStringLiteralLike(name) ? name.text : null;
    }
    return null;
  }

  private static forbiddenImport(from: string, specifier: string): string | null {
    if (specifier.startsWith('.')) {
      // The server imports `lib` as it is built.
      const target = path.posix.join(path.posix.dirname(from), specifier).replace(/^lib\/dist\//, 'lib/').replace(/\.js$/, '.ts');
      return ImportBoundary.NODE_LAYER.has(target) ? target : null;
    }
    if (isBuiltin(specifier)) {
      return ImportBoundary.ALLOWED_MODULES.has(specifier) ? null : specifier.replace(/^node:/, '');
    }
    const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
    return ImportBoundary.NODE_PACKAGES.has(name) ? name : null;
  }

  private static nodeGlobal(node: ts.Node): string | null {
    if (ts.isPropertyAccessExpression(node) && ts.isMetaProperty(node.expression)) {
      return ['dirname', 'filename'].includes(node.name.text) ? `import.meta.${node.name.text}` : null;
    }
    if (!ts.isIdentifier(node) || !ImportBoundary.NODE_GLOBALS.has(node.text)) {
      return null;
    }
    const { parent } = node;
    const isMember = ts.isPropertyAccessExpression(parent) && parent.name === node && parent.expression.getText() !== 'globalThis';
    const isKey = (ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent)) && parent.name === node;
    return isMember || isKey ? null : node.text;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = ImportBoundary.scan();
  if (process.argv.includes('--shrink')) {
    ImportBoundary.shrink(found);
  }
  const allowed = ImportBoundary.allowed();
  const added = ImportBoundary.missingFrom(allowed, found);
  const stale = ImportBoundary.missingFrom(found, allowed);
  for (const [file, used] of Object.entries(added)) {
    console.error(`${file} uses ${used.join(', ')}, which a browser build does not have.`);
  }
  for (const [file, used] of Object.entries(stale)) {
    console.error(`${file} no longer uses ${used.join(', ')}: run this with --shrink.`);
  }
  console.log(`${Object.keys(allowed).length} files are still allowed to use Node.`);
  process.exitCode = Object.keys(added).length + Object.keys(stale).length > 0 ? 1 : 0;
}
