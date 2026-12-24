// What the desktop answers: the real `LocalSceneHost` (server/dist) and, for
// module semantics, Node's own ES modules, over the same files the browsers get.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FLUIDCAD, HERE } from './paths.mjs';

process.env.FLUIDCAD_LOG = 'silent';
// As server/src/index.ts does: the desktop's locations are read through Vite's source maps.
process.setSourceMapsEnabled(true);

const { LocalSceneHost } = await import(join(FLUIDCAD, 'server/dist/host/local-scene-host.js'));
const { extractSourceLocation, extractErrorSourceLocation } = await import(join(FLUIDCAD, 'lib/dist/index.js'));

export const plain = (value) => JSON.parse(JSON.stringify(value ?? null));

/** Runs `body` with a desktop host open on `root`. */
export async function withHost(root, body) {
  const host = new LocalSceneHost(undefined, { linkEngine: false });
  await host.init(root);
  // Vite warns of every dynamic import it cannot follow.
  host.server.config.logger.warn = () => {};
  try {
    return await body(host);
  } finally {
    await host.server.close();
  }
}

export function writeFiles(root, files) {
  rmSync(root, { recursive: true, force: true });
  for (const [name, text] of Object.entries({ 'package.json': '{ "type": "module" }', ...files })) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
}

/** A module that waits on itself never settles: give up on it after a second. */
const within = (promise) => Promise.race([promise, new Promise((_, fail) => setTimeout(fail, 1000, new Error('never settles')))]);
const answer = async (load) => {
  try {
    return { value: plain((await within(load())).result) };
  } catch (error) {
    return { value: 'fails', error: String(error?.message ?? error).split('\n')[0] };
  }
};

/** Every module case by the desktop host and by Node itself. */
export async function moduleAnswers(cases) {
  const answers = {};
  for (const [index, { name, files }] of cases.entries()) {
    const root = join(HERE, 'dist/oracle', `case-${index}`);
    writeFiles(root, files);
    const main = join(root, 'main.js');
    delete globalThis.sideEffect;
    const native = await answer(() => import(pathToFileURL(main).href));
    delete globalThis.sideEffect;
    const desktop = await withHost(root, (host) => answer(() => host.loadModuleRaw(main)));
    answers[name] = { native, desktop };
  }
  return answers;
}

/** Each location fixture's calls as the desktop places them. */
export async function siteAnswers(files) {
  const root = join(HERE, 'dist/oracle/sites');
  rmSync(root, { recursive: true, force: true });
  cpSync(join(HERE, 'cases'), root, { recursive: true });
  const answers = {};
  for (const file of files) {
    answers[file] = await withHost(root, async (host) => {
      await host.loadModuleRaw(join(root, file));
      const probe = await host.loadModuleRaw(join(root, dirname(file), 'probe.js'));
      return probe.sites.map(([label, stack]) => {
        const at = extractSourceLocation(stack);
        return [label, at && { file: at.filePath.slice(root.length + 1), line: at.line, column: at.column }];
      });
    });
  }
  return answers;
}

/** What the desktop says of each module that does not parse. */
export async function syntaxAnswers(cases) {
  const root = join(HERE, 'dist/oracle/syntax');
  const answers = {};
  for (const { name, source } of cases) {
    writeFiles(root, { 'main.part.js': source, 'lib.js': 'export const a = 1;' });
    answers[name] = await withHost(root, async (host) => {
      try {
        await host.loadModuleRaw(join(root, 'main.part.js'));
        return { message: null };
      } catch (error) {
        return { message: String(error.message), at: extractErrorSourceLocation(error), loc: error.loc ?? null };
      }
    });
  }
  return answers;
}

/** The conformance project, with a model over its features. */
export function conformanceProject() {
  const root = join(HERE, 'dist/oracle/conformance');
  rmSync(root, { recursive: true, force: true });
  cpSync(join(FLUIDCAD, 'server/tests/fixtures/conformance-project'), root, { recursive: true });
  for (const name of ['model.part.js', 'post.js']) {
    cpSync(join(HERE, 'cases', name), join(root, 'parts', name));
  }
  return root;
}

/** Each entry rendered by the desktop's server over its real host: every row's type and place. */
export async function renderAnswers(root, entries) {
  const { FluidCadServer } = await import(join(FLUIDCAD, 'server/dist/fluidcad-server/index.js'));
  const host = new LocalSceneHost(undefined, { linkEngine: false });
  const server = new FluidCadServer(host);
  await server.init(root);
  const answers = {};
  for (const entry of entries) {
    const { result } = await server.processFile(join(root, entry));
    answers[entry] = {
      rows: result.map(({ type, name, sourceLocation: at }) => ({
        type, name, at: at ? `${at.filePath.slice(root.length)}:${at.line}:${at.column}` : null,
      })),
      errors: result.filter((row) => row.hasError).map((row) => `${row.type}: ${row.errorMessage}`),
      dependencies: host.getModuleDependencies(join(root, entry)).map((file) => file.slice(root.length)),
      importers: host.getModuleImporters(join(root, 'parts/helpers/sizes.js')).map((file) => file.slice(root.length)),
    };
  }
  await host.server.close();
  return answers;
}

/** The text of every script and JSON file below `root`, by path. */
export function textFiles(root) {
  return Object.fromEntries(readdirSync(root, { recursive: true })
    .filter((name) => /\.(js|json)$/.test(name))
    .map((name) => [name, readFileSync(join(root, name), 'utf8')]));
}
