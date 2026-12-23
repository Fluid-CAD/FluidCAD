// What one scene host makes of projects, as JSON on stdout. A process for
// each host, over the built server, as the desktop runs it: under Vitest a
// model evaluated by Vite would link a copy of the library of its own.
//
//   node answers.mjs local|browser <questions.json>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIST = new URL('../../../dist/', import.meta.url);
const [which, questionsFile] = process.argv.slice(2);

// As server/src/index.ts does: the desktop's locations are read through Vite's source maps.
process.setSourceMapsEnabled(true);
const say = process.stdout.write.bind(process.stdout);
console.log = console.table = console.warn = console.error = () => {};

const { FluidCadServer } = await import(new URL('fluidcad-server/index.js', DIST));
const { CompileErrors } = await import(new URL('fluidcad-server/compile-errors.js', DIST));
const { LocalSceneHost } = await import(new URL('host/local-scene-host.js', DIST));
const { BrowserSceneHost } = await import(new URL('host/browser-scene-host.js', DIST));
const { extractSourceLocation } = await import(new URL('../../lib/dist/index.js', DIST));

const { renders, modules, sites } = JSON.parse(readFileSync(questionsFile, 'utf8'));

async function withHost(root, body) {
  const host = which === 'local' ? new LocalSceneHost(undefined, { linkEngine: false }) : new BrowserSceneHost();
  try {
    return await body(host, () => host.init(root));
  } finally {
    await host.close();
  }
}

/** A module that waits for itself never settles: give up on it, so that the test names it. */
const within = (promise) => Promise.race([promise, new Promise((_, fail) => setTimeout(fail, 15_000, new Error('never settles')))]);

const answers = { renders: [], modules: [], sites: [] };

for (const { root, entries, graphOf = [] } of renders) {
  await withHost(root, async (host) => {
    const server = new FluidCadServer(host);
    await server.init(root);
    for (const entry of entries) {
      const file = join(root, entry);
      const answer = { entry };
      try {
        const { result } = await within(server.processFile(file));
        answer.rows = result.map(({ type, name, sourceLocation, hasError, errorMessage }) => ({ type, name, sourceLocation, hasError, errorMessage }));
        answer.summary = server.getSceneSummary();
        answer.params = server.getParamDefinitions();
      } catch (error) {
        const { filePath, message, sourceLocation } = CompileErrors.describe(file, error, server.getPackageProblems());
        answer.error = { filePath, message, sourceLocation };
      }
      answer.dependencies = host.getModuleDependencies(file).sort();
      answer.importers = Object.fromEntries(graphOf.map((name) => [name, host.getModuleImporters(join(root, name)).sort()]));
      answers.renders.push(answer);
    }
  });
}

for (const { root, entry } of modules) {
  answers.modules.push(await withHost(root, async (host, init) => {
    await init();
    delete globalThis.sideEffect;
    try {
      return { value: JSON.parse(JSON.stringify((await within(host.loadModuleRaw(join(root, entry)))).result ?? null)) };
    } catch (error) {
      return { value: 'fails', error: String(error?.message ?? error) };
    }
  }));
}

for (const { root, entry, probe } of sites) {
  answers.sites.push(await withHost(root, async (host, init) => {
    await init();
    await host.loadModuleRaw(join(root, entry));
    const { sites: noted } = await host.loadModuleRaw(join(root, probe));
    return noted.map(([label, stack]) => [label, extractSourceLocation(stack)]);
  }));
}

say(JSON.stringify(answers), () => process.exit(0));
