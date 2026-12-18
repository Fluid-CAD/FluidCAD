import fs from 'fs';
import os from 'os';
import path from 'path';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FRAME_EVENTS, FRAME_HANDLE_METHODS, FRAME_METHODS, WORKSPACE_PERMISSIONS } from '../../ui/src/workspace/frame-bridge.ts';
import { ProjectJsconfig } from '../src/project-jsconfig.ts';

// The types of `window.fluidcad.workspace` (docs/workspace-improvements-plan.md,
// WP A2): `server/src/html-view/workspace-client.d.ts`, published as
// `fluidcad/workspace`. Its two maps are held to the page's tables, which
// are the contract: a method or an event the bridge has and the types lack
// (or the other way round) fails here. A page written as an author would
// write it is compiled against the file, as a project's tsserver finds it
// through the package's exports.

const SOURCE = path.resolve(import.meta.dirname, '../src/html-view/workspace-client.d.ts');
const FIXTURE = path.resolve(import.meta.dirname, 'fixtures/workspace-types/page.ts');
const FRAME_BRIDGE = path.resolve(import.meta.dirname, '../../ui/src/workspace/frame-bridge.ts');
const PACKAGE_JSON = path.resolve(import.meta.dirname, '../../package.json');

/** The libraries a page compiles with: the language and the DOM. */
const LIB = ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'];

/** The declarations read by a checker: what each exported interface or type holds. */
const declared = (() => {
  const program = ts.createProgram([SOURCE], { strict: true, noEmit: true, types: [], lib: LIB });
  const checker = program.getTypeChecker();
  const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(SOURCE)!)!);
  const type = (name: string): ts.Type => {
    const symbol = exports.find(found => found.name === name);
    expect(symbol, `workspace-client.d.ts exports no ${name}`).toBeDefined();
    return checker.getDeclaredTypeOfSymbol(symbol!);
  };
  return {
    checker,
    /** The members of an exported interface, by name. */
    members: (name: string) => type(name).getProperties().map(property => property.name),
    /** The strings of an exported union of string literals. */
    literals: (name: string) => {
      const union = type(name);
      return (union.isUnion() ? union.types : [union]).map(member => (member as ts.StringLiteralType).value);
    },
    /** The type of `params` of a row of the request map, without `undefined`. */
    params: (method: string) => {
      const row = type('WorkspaceRequests').getProperty(method)!;
      const params = checker.getTypeOfSymbol(row).getProperty('params')!;
      return checker.getNonNullableType(checker.getTypeOfSymbol(params));
    },
  };
})();

describe('the types of window.fluidcad.workspace, held to the bridge\'s tables', () => {
  it('has a request row for every row of FRAME_METHODS, and none it lacks', () => {
    expect(declared.members('WorkspaceRequests').sort()).toEqual(Object.keys(FRAME_METHODS).sort());
  });

  it('has an event row for every row of FRAME_EVENTS, and none it lacks', () => {
    expect(declared.members('WorkspaceEvents').sort()).toEqual(Object.keys(FRAME_EVENTS).sort());
  });

  it('lets every method of FRAME_HANDLE_METHODS name a model the page built', () => {
    for (const method of FRAME_HANDLE_METHODS) {
      expect(declared.checker.getPropertyOfType(declared.params(method), 'model'), `${method} takes no "model"`).toBeDefined();
    }
  });

  it('names the permissions the page grants, and every code a refusal carries', () => {
    expect(declared.literals('WorkspacePermission').sort()).toEqual([...WORKSPACE_PERMISSIONS].sort());
    // The page's codes, and the client's own: no answer in time, a build refused or cancelled.
    const bridge = /export type FrameErrorCode = ([^;]+);/.exec(fs.readFileSync(FRAME_BRIDGE, 'utf8'));
    expect(bridge, 'frame-bridge.ts no longer declares FrameErrorCode as a union of strings').not.toBeNull();
    const codes = [...bridge![1].matchAll(/'([^']+)'/g)].map(match => match[1]);
    expect(declared.literals('WorkspaceErrorCode').sort()).toEqual([...codes, 'timeout', 'refused', 'cancelled'].sort());
  });
});

describe('fluidcad/workspace', () => {
  it('is a types-only export of the package, copied into server/dist by build:server', () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8'));
    expect(pkg.exports['./workspace']).toEqual({ types: './server/dist/html-view/workspace-client.d.ts' });
    expect(pkg.scripts['build:server']).toContain("'workspace-client.d.ts'");
  });

  it('the fixture page asks every method and hears every event, so the compile below covers each row', () => {
    const page = fs.readFileSync(FIXTURE, 'utf8');
    for (const method of Object.keys(FRAME_METHODS)) {
      expect(page.includes(`request('${method}'`), `add a call of ${method} to fixtures/workspace-types/page.ts`).toBe(true);
    }
    for (const name of Object.keys(FRAME_EVENTS)) {
      expect(page.includes(`on('${name}'`), `add a listener of ${name} to fixtures/workspace-types/page.ts`).toBe(true);
    }
  });

  /**
   * A project as a package's author has it: the jsconfig `fluidcad init`
   * writes, the engine in `node_modules/fluidcad` with this package's
   * `exports` entry for `./workspace` and the file where it points, and the
   * page in `ui/`.
   */
  let project: string;
  beforeAll(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-workspace-types-'));
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8'));
    const engine = path.join(project, 'node_modules', 'fluidcad');
    const target = path.join(engine, pkg.exports['./workspace'].types);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(SOURCE, target);
    fs.writeFileSync(path.join(engine, 'package.json'), JSON.stringify({ name: 'fluidcad', type: 'module', exports: { './workspace': pkg.exports['./workspace'] } }));
    fs.writeFileSync(path.join(project, ProjectJsconfig.FILENAME), ProjectJsconfig.text());
    fs.mkdirSync(path.join(project, 'ui'));
    fs.copyFileSync(FIXTURE, path.join(project, 'ui', 'page.ts'));
  });
  afterAll(() => {
    fs.rmSync(project, { recursive: true, force: true });
  });

  /** The errors of compiling `file` with `options`, strict, the declarations checked too: one line each. */
  function errorsOf(file: string, options: ts.CompilerOptions): string[] {
    const program = ts.createProgram([file], { ...options, strict: true, noEmit: true, skipLibCheck: false, skipDefaultLibCheck: true, lib: LIB });
    return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
      const where = diagnostic.file && diagnostic.start !== undefined
        ? `${path.relative(project, diagnostic.file.fileName)}:${diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1}: `
        : '';
      return where + ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
    });
  }

  it('types a page that names it with a reference, under the jsconfig fluidcad init writes', () => {
    const configPath = path.join(project, ProjectJsconfig.FILENAME);
    const config = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, project, undefined, configPath);
    expect(errorsOf(path.join(project, 'ui', 'page.ts'), { ...config.options, types: [] })).toEqual([]);
  });

  it('types a page built with its own tsconfig that lists it in types', () => {
    const page = path.join(project, 'ui', 'bundled.ts');
    fs.writeFileSync(page, fs.readFileSync(FIXTURE, 'utf8').replace(/^\/\/\/ <reference types="fluidcad\/workspace" \/>\n/, ''));
    expect(errorsOf(page, {
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022, types: ['fluidcad/workspace'],
      // `types` is looked up from the tsconfig's folder.
      configFilePath: path.join(project, 'ui', 'tsconfig.json'),
    })).toEqual([]);
  });

  it('is what tells a page\'s mistake: without it, window.fluidcad is not known', () => {
    const page = path.join(project, 'ui', 'untyped.ts');
    fs.writeFileSync(page, 'export const workspace = window.fluidcad.workspace;\n');
    expect(errorsOf(page, { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [] }).join('\n'))
      .toContain('Property \'fluidcad\' does not exist on type \'Window');
  });
});
