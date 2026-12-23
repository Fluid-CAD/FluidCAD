// Asks the module runner and BrowserSceneHost of server/src the same questions
// in real browsers as the desktop's host answers here, and ends with a
// non-zero code when an answer differs. `npm start`, about half a minute;
// ENGINES=chromium,firefox narrows it. lib/dist and server/dist must be built.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { MODULE_CASES, SYNTAX_CASES } from '../../../server/tests/fixtures/module-runner/module-cases.ts';
import { ENGINES, runInBrowsers } from '../harness/browsers.mjs';
import { serve } from '../harness/serve.mjs';
import { openWorker } from './browser.mjs';
import { buildWeb, FLUIDCAD, WEB } from './build.mjs';

const FIXTURES = join(FLUIDCAD, 'server/tests/fixtures');
const SITES = ['sites.part.js', 'deep.part.js', 'crlf.part.js', 'My Projects/قطعة (1) 100%/a@b.part.js'];
/** Calls after an import on its line, which the desktop places one column early. */
const AFTER_AN_IMPORT = ['line 1', 'after an import', 'twice on a line'];

/** The text of every file below `root`, by path. */
const textFiles = (root) => Object.fromEntries(readdirSync(root, { recursive: true })
  .filter((name) => statSync(join(root, name)).isFile())
  .map((name) => [name, readFileSync(join(root, name), 'utf8')]));

const scratch = mkdtempSync(join(tmpdir(), 'fluidcad-scene-host-check-'));
const conformance = join(scratch, 'conformance');
cpSync(join(FIXTURES, 'conformance-project'), conformance, { recursive: true });
for (const name of ['model.part.js', 'post.js']) {
  cpSync(join(FIXTURES, 'module-runner', name), join(conformance, 'parts', name));
}
// A project that carries its package with it.
const packaged = join(scratch, 'packaged');
const kit = join(packaged, 'packages/@acme/kit/0.1.0');
mkdirSync(dirname(kit), { recursive: true });
cpSync(join(FIXTURES, 'packages/@acme/kit/0.1.0'), kit, { recursive: true });
const { TreeHash } = await import(join(FLUIDCAD, 'server/dist/packages/tree-hash.js'));
const integrity = await TreeHash.ofDirectory(kit);
Object.keys(textFiles(kit)).forEach((name) => chmodSync(join(kit, name), 0o444));
writeFileSync(join(packaged, 'init.js'), `import { init } from 'fluidcad'\n\nexport default await init()\n`);
writeFileSync(join(packaged, 'fluidcad.json'), JSON.stringify({ unit: 'mm', dependencies: { '@acme/kit': { version: '0.1.0', integrity } } }));
writeFileSync(join(packaged, 'model.part.js'), `import { standoff } from '@acme/kit';
import { part, cylinder, select } from 'fluidcad/core';
import { face } from 'fluidcad/filters';

export const p = part('P', () => {
  cylinder(20, 5);
  standoff(select(face().planar().onPlane('xy', 5)), { height: 12 });
});
`);
const sites = join(scratch, 'sites');
cpSync(join(FIXTURES, 'module-runner'), sites, { recursive: true });

console.log('Building, and asking the desktop...');
await buildWeb();
const questions = join(scratch, 'questions.json');
const RENDERS = [
  { root: conformance, entries: ['parts/model.part.js', 'parts/spacer.part.js', 'parts/washer.part.js', 'assemblies/stack.assembly.js'], graphOf: ['parts/helpers/sizes.js', 'parts/post.js'] },
  { root: packaged, entries: ['model.part.js'], graphOf: [] },
];
writeFileSync(questions, JSON.stringify({ renders: RENDERS, modules: [], sites: SITES.map((entry) => ({ root: sites, entry, probe: join(dirname(entry), 'probe.js') })) }));
const desktop = JSON.parse(execFileSync(process.execPath, ['--no-warnings', join(FIXTURES, 'module-runner/answers.mjs'), 'local', questions], {
  encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, FLUIDCAD_PACKAGES: join(scratch, 'library') },
}));

desktop.renders.filter(({ error }) => error).forEach(({ entry, error }) => { throw new Error(`the desktop cannot render ${entry}: ${error.message}`); });

const HOSTILE = {
  'closes the function': { result: { file: 'a.part.js', line: 1, column: 1 }, escaped: null },
  'an HTML comment': { result: false, escaped: null },
  '//# sourceURL=/project/other.part.js': { result: { file: 'a.part.js', line: 2, column: 9 }, escaped: null },
  '/*@ sourceURL=/project/other.part.js */': { result: { file: 'a.part.js', line: 2, column: 9 }, escaped: null },
  'a file name': { result: { file: `it's (1) "x" 100% @\nglobalThis.escaped = 'out'.part.js`, line: 2, column: 9 }, escaped: null },
};
const at = (line, column, file = 'main.part.js') => ({ file, line, column });
const ERRORS = {
  'a throw at the top level': at(3, 9), 'a throw after an await': at(3, 12), 'a throw in an imported file': at(2, 9, 'b.part.js'),
  'a call of a missing export': at(2, 14), 'a use of nothing': at(2, 4), 'a message that reads like a frame': at(2, 7),
  'an import of nothing': at(2, 1), 'a name the engine lacks': at(2, 1),
};

const server = await serve({ mounts: { '/': WEB, '/ocjs/': join(FLUIDCAD, 'node_modules/ocjs-fluidcad/dist') } });
console.log('Asking the browsers...');
const results = await runInBrowsers(async ({ page }) => {
  await page.goto(server.origin);
  const call = await openWorker(page, '/runner-worker.js');
  const answers = { loader: await call('loader') };
  for (const task of ['modules', 'syntax', 'errors', 'hostile']) {
    answers[task] = await call(task);
  }
  answers.sites = await call('sites', { files: textFiles(join(FIXTURES, 'module-runner')), scripts: SITES });
  await page.goto(server.origin);
  const render = await openWorker(page, '/engine-worker.js');
  answers.renders = [];
  for (const { root, entries, graphOf } of RENDERS) {
    for (const entry of entries) {
      answers.renders.push(await render('render', { root, files: textFiles(root), entry, graphOf }));
    }
  }
  return answers;
}, { engines: process.env.ENGINES?.split(',') ?? ENGINES, serial: true });
await server.close();
rmSync(scratch, { recursive: true, force: true });

let failed = false;
/** One line for a set of [label, got, wanted], and one for each that differs. */
function report(title, compared) {
  const wrong = compared.filter(([, got, wanted]) => !isDeepStrictEqual(got, wanted));
  failed ||= wrong.length > 0;
  console.log(`  ${title.padEnd(30)} ${compared.length - wrong.length} of ${compared.length}`);
  wrong.forEach(([label, got, wanted]) => console.log(`    ${label}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`.slice(0, 600)));
}

for (const { name, version, ok, error, value, log } of results) {
  console.log(`\n${name} ${version ?? ''}${ok ? ` (${value.loader})` : ''}`);
  if (!ok) {
    failed = true;
    console.log(`  failed: ${error}\n  ${log.join('\n  ')}`);
    continue;
  }
  report('module cases', MODULE_CASES.map(({ name: asked, expected }) => [`${asked} ${value.modules[asked].error ?? ''}`, value.modules[asked].value, expected]));
  report('syntax errors placed', SYNTAX_CASES.map(({ name: asked, line, column }) => [asked, value.syntax[asked]?.at, at(line, column)]));
  // WebKit points at the end of a name that is not there, not at its start.
  const errors = name === 'webkit' ? { ...ERRORS, 'a use of nothing': at(2, 11) } : ERRORS;
  report('errors placed', Object.entries(errors).map(([asked, place]) => [`${asked} (${value.errors[asked]?.message})`, value.errors[asked]?.at, place]));
  report('hostile files', Object.entries(HOSTILE).map(([asked, wanted]) => [asked, value.hostile[asked], wanted]));
  report('call sites', SITES.flatMap((script, n) => desktop.sites[n].map(([label, site], call) => {
    const [gotLabel, got, raw] = value.sites[script][call] ?? [];
    return [`${script} ${label} (${raw?.trim()})`, [gotLabel, got], [label, {
      file: script, line: site.line, column: site.column + (script === SITES[0] && AFTER_AN_IMPORT.includes(label) ? 1 : 0),
    }]];
  })));
  const plain = (answer) => JSON.parse(JSON.stringify(answer ?? null));
  report('renders: rows', desktop.renders.flatMap(({ entry, rows }, n) => [
    [`${entry}: error`, value.renders[n].error, null],
    [`${entry}: number of rows`, value.renders[n].rows.length, rows.length],
    ...rows.map((row, i) => [`${entry} ${i}`, plain(value.renders[n].rows[i]), plain(row)]),
  ]));
  report('renders: graph', desktop.renders.map(({ entry, dependencies, importers }, n) => [entry, [value.renders[n].dependencies, value.renders[n].importers], [dependencies, importers]]));
  report('renders: packages', [['model.part.js', value.renders.at(-1).packages, ['@acme/kit@0.1.0']]]);
}
process.exit(failed ? 1 : 0);
