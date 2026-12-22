import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import JSZip from 'jszip';
import { WORKSPACE_API_SINCE, SDK_REVISION_SINCE } from '../../../lib/sdk/version.ts';
import { Semver } from '../../src/packages/semver.ts';

/**
 * `fluidcad pack`, run as the user runs it: the real `bin/fluidcad.js` in a
 * child process, over a copy of fixtures/package-project. The CLI imports
 * the compiled server out of `server/dist`, so these need `npm run
 * build:server` after a server change — the packer's rules are covered
 * against the sources in `server/tests/packages/package-builder.test.ts`.
 *
 * The child process runs one kernel for the server and the project, so the
 * part snapshots carry their parameters here (see that file's note).
 */

const REPO = path.resolve(import.meta.dirname, '../../..');
const CLI = path.join(REPO, 'bin', 'fluidcad.js');
const COMPILED = path.join(REPO, 'server', 'dist', 'packages', 'package-builder.js');
const FIXTURE = path.join(REPO, 'server', 'tests', 'fixtures', 'package-project');

let scratch: string;
let project: string;
let library: string;

/** Run the CLI in `cwd`, with this process's environment less the `unset` variables. */
function cli(args: string[], cwd = project, unset: string[] = []): { status: number | null; stdout: string; stderr: string } {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of unset) {
    delete env[name];
  }
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    // Nothing here touches the user library; point it at a temp directory anyway.
    env: { ...env, FLUIDCAD_PACKAGES: library },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** The project's entries, project-relative, with a file's size and mtime. */
function listing(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = path.relative(project, abs).split(path.sep).join('/');
      if (entry.isDirectory()) {
        out.push(`${rel}/`);
        walk(abs);
      } else {
        const stat = fs.lstatSync(abs);
        out.push(`${rel} ${stat.size} ${stat.mtimeMs}`);
      }
    }
  };
  walk(project);
  return out.sort();
}

function write(rel: string, contents: string): void {
  const abs = path.join(project, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, contents);
}

async function manifestOf(archive: string): Promise<Record<string, any>> {
  const zip = await JSZip.loadAsync(fs.readFileSync(archive));
  return JSON.parse(await zip.file('manifest.json')!.async('string'));
}

beforeAll(() => {
  expect(fs.existsSync(COMPILED), 'server/dist is not built: run `npm run build:server`').toBe(true);
});

beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-cli-pack-'));
  project = path.join(scratch, 'kit');
  library = path.join(scratch, 'library');
  fs.mkdirSync(library);
  fs.cpSync(FIXTURE, project, { recursive: true });
});

afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe('fluidcad pack', () => {
  it('writes <scope>-<name>-<version>.fluidpkg in the project, and nothing else, and prints the summary', async () => {
    const before = listing();
    const run = cli(['pack']);

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const archive = path.join(project, 'acme-kit-0.1.0.fluidpkg');
    expect(run.stdout.split('\n')).toEqual([
      expect.stringMatching(/^Packed @acme\/kit 0\.1\.0 → .*\/acme-kit-0\.1\.0\.fluidpkg$/),
      '  features/   2 features: fastener, standoff',
      '  parts/      1 part: spacer',
      '  assemblies/ 0 assemblies',
      expect.stringMatching(/^ {2}21 files, \d+\.\d kB, unit mm$/),
      '',
      // The fastener and the spacer document none of their fields (the standoff
      // documents all of its): a warning per module, and it still packs.
      '2 warnings (the package still packed):',
      '  ! features/fastener.feature.js: 7 fields without a description — fastener: at, standard, size, head, depth, marking, finishes. Give each a `description`.',
      '  ! parts/spacer.part.js: 1 field without a description — spacer: Length. Give it a `description`.',
      '',
    ]);
    // The archive is the only new entry; no engine link, no cache.
    const after = listing();
    expect(after.filter((entry) => !before.includes(entry))).toEqual([
      expect.stringMatching(/^acme-kit-0\.1\.0\.fluidpkg \d+ /),
    ]);
    expect(before.filter((entry) => !after.includes(entry))).toEqual([]);
    expect(fs.readdirSync(library)).toEqual([]);

    const manifest = await manifestOf(archive);
    expect(manifest.name).toBe('@acme/kit');
    expect(manifest.files).not.toContain('demo.part.js');
    expect(manifest.parts).toEqual([{
      exportName: 'spacer',
      module: 'parts/spacer.part.js',
      name: 'Spacer',
      kind: 'part',
      exportKind: 'value',
      params: [{ label: 'Length', defaultValue: 0.5, currentValue: 0.5, controlType: 'number', min: 0.1 }],
    }]);
  });

  it("snapshots a part's configurations() rows in declaration order, cells as declared; a part without a table carries none", async () => {
    write('parts/bolt.part.js', [
      `import { configurations, cylinder, param, part } from 'fluidcad/core';`,
      ``,
      `export const bolt = part('Bolt', () => {`,
      `  configurations({`,
      `    M8: { Diameter: 8, Length: 40 },`,
      `    M6: { Diameter: 6 },`,
      `  });`,
      `  const diameter = param('Diameter', 5, 'number', { description: 'Shank diameter' });`,
      `  const length = param('Length', 30, 'number', { description: 'Shank length' });`,
      `  cylinder(diameter / 2, length);`,
      `});`,
      ``,
    ].join('\n'));
    const run = cli(['pack']);
    expect(run.status).toBe(0);
    const manifest = await manifestOf(path.join(project, 'acme-kit-0.1.0.fluidpkg'));
    const bolt = manifest.parts.find((p: any) => p.exportName === 'bolt');
    expect(bolt.configurations).toEqual([
      { name: 'M8', values: { Diameter: 8, Length: 40 } },
      { name: 'M6', values: { Diameter: 6 } },
    ]);
    // The literals are what the pack's render showed; the rows sit beside them.
    expect(bolt.params.map((p: any) => [p.label, p.currentValue])).toEqual([['Diameter', 5], ['Length', 30]]);
    const spacer = manifest.parts.find((p: any) => p.exportName === 'spacer');
    expect('configurations' in spacer).toBe(false);
  });

  it('writes to the file -o names, or into the directory it names', () => {
    const file = path.join(scratch, 'out', 'kit.fluidpkg');
    fs.mkdirSync(path.dirname(file));
    expect(cli(['pack', '-o', file]).status).toBe(0);
    expect(fs.existsSync(file)).toBe(true);

    const dir = path.join(scratch, 'dist');
    fs.mkdirSync(dir);
    expect(cli(['pack', '--out', dir]).status).toBe(0);
    expect(fs.readdirSync(dir)).toEqual(['acme-kit-0.1.0.fluidpkg']);
    expect(fs.existsSync(path.join(project, 'acme-kit-0.1.0.fluidpkg'))).toBe(false);
  });

  it('takes the project from --project', () => {
    const elsewhere = path.join(scratch, 'elsewhere');
    fs.mkdirSync(elsewhere);
    const run = cli(['pack', '--project', project], elsewhere);
    expect(run.status).toBe(0);
    expect(fs.existsSync(path.join(project, 'acme-kit-0.1.0.fluidpkg'))).toBe(true);
  });

  it('still takes the project from -w and --workspace, the flag\'s name through 0.1.0, which help no longer lists', () => {
    const elsewhere = path.join(scratch, 'elsewhere');
    fs.mkdirSync(elsewhere);
    for (const flag of ['-w', '--workspace']) {
      fs.rmSync(path.join(project, 'acme-kit-0.1.0.fluidpkg'), { force: true });
      const run = cli(['pack', flag, project], elsewhere);
      expect(run.status).toBe(0);
      expect(fs.existsSync(path.join(project, 'acme-kit-0.1.0.fluidpkg'))).toBe(true);
    }
    const help = cli(['pack', '--help'], elsewhere).stdout;
    expect(help).toContain('--project <path>');
    expect(help).not.toContain('--workspace');
    expect(help).not.toMatch(/-w\b/);
  });

  it('builds a part that loads an imported STEP file and ships its geometry, run from another directory with --project', async () => {
    const imported = path.join(REPO, 'server', 'tests', 'fixtures', 'imported-step');
    for (const suffix of ['.brep', '.colors.json', '.import.json']) {
      write(`imports/motor${suffix}`, fs.readFileSync(path.join(imported, `spacer${suffix}`), 'utf8'));
    }
    write('imports/spare.brep', fs.readFileSync(path.join(imported, 'spacer.brep'), 'utf8'));
    write('parts/motor.part.js', [
      `import { part, load } from 'fluidcad/core';`,
      ``,
      `export const motor = part('Motor', () => {`,
      `  load('motor.step');`,
      `});`,
      ``,
    ].join('\n'));

    // As a terminal runs it: no served project's FLUIDCAD_PROJECT_PATH (nor the FLUIDCAD_WORKSPACE_PATH it was called before), and the repository as the directory.
    const run = cli(['pack', '--project', project, '--json'], REPO, ['FLUIDCAD_PROJECT_PATH', 'FLUIDCAD_WORKSPACE_PATH']);

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(project, 'acme-kit-0.1.0.fluidpkg')));
    const entries = Object.keys(zip.files).filter((name) => name.startsWith('imports/'));
    expect(entries).toEqual(['imports/', 'imports/motor.brep', 'imports/motor.colors.json', 'imports/motor.import.json']);
    expect(await zip.file('imports/motor.brep')!.async('string')).toBe(fs.readFileSync(path.join(project, 'imports/motor.brep'), 'utf8'));
  });

  it('packs again after `fluidcad version patch`, under the new version\'s name', async () => {
    expect(cli(['pack']).status).toBe(0);
    expect(cli(['version', 'patch']).status).toBe(0);
    const run = cli(['pack']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Packed @acme/kit 0.1.1');
    expect((await manifestOf(path.join(project, 'acme-kit-0.1.1.fluidpkg'))).version).toBe('0.1.1');
    expect(fs.existsSync(path.join(project, 'acme-kit-0.1.0.fluidpkg'))).toBe(true);
  });

  it('refuses a project that isn\'t a package, writing nothing', () => {
    const config = JSON.parse(fs.readFileSync(path.join(project, 'fluidcad.json'), 'utf8'));
    delete config.package;
    fs.writeFileSync(path.join(project, 'fluidcad.json'), JSON.stringify(config));
    const before = listing();

    const run = cli(['pack']);

    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toBe("This project isn't a package — run `fluidcad package init` first.\n");
    expect(listing()).toEqual(before);
  });

  it('prints a failed check\'s sentence and exits 1', () => {
    fs.rmSync(path.join(project, 'features', 'standoff.svg'));
    const run = cli(['pack']);
    expect(run.status).toBe(1);
    expect(run.stderr).toBe(
      "features/standoff.feature.js declares the image ./standoff.svg (feature 'standoff'), which doesn't exist next to the module.\n",
    );
  });

  it('refuses a minEngine older than the first FluidCAD of its feature SDK, naming both, and writes nothing', () => {
    const config = JSON.parse(fs.readFileSync(path.join(project, 'fluidcad.json'), 'utf8'));
    config.package.minEngine = '0.0.40';
    fs.writeFileSync(path.join(project, 'fluidcad.json'), JSON.stringify(config));
    const before = listing();
    const run = cli(['pack']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('"minEngine" 0.0.40');
    expect(run.stderr).toContain('feature SDK 1, which FluidCAD 0.0.45 introduced');
    expect(listing()).toEqual(before);
  });

  it('--json prints the archive and its contents by folder', () => {
    const run = cli(['pack', '--json', '-o', scratch]);

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const result = JSON.parse(run.stdout);
    expect(result).toEqual({
      name: '@acme/kit',
      version: '0.1.0',
      fileName: 'acme-kit-0.1.0.fluidpkg',
      savedTo: path.join(scratch, 'acme-kit-0.1.0.fluidpkg'),
      bytes: fs.statSync(path.join(scratch, 'acme-kit-0.1.0.fluidpkg')).size,
      files: 21,
      unit: 'mm',
      contents: {
        features: [
          { id: 'fastener', exportName: 'fastener', module: 'features/fastener.feature.js' },
          { id: 'standoff', exportName: 'standoff', module: 'features/standoff.feature.js' },
        ],
        parts: [{ exportName: 'spacer', name: 'Spacer', module: 'parts/spacer.part.js', params: 1 }],
        assemblies: [],
        models: 1,
        docs: [],
        workspaces: [],
      },
      warnings: [
        expect.objectContaining({ code: 'undocumented-fields', file: 'features/fastener.feature.js' }),
        {
          code: 'undocumented-fields',
          file: 'parts/spacer.part.js',
          message: 'parts/spacer.part.js: 1 field without a description — spacer: Length. Give it a `description`.',
          fields: [{ kind: 'param', owner: 'spacer', name: 'Length', label: 'Length', reason: 'missing' }],
        },
      ],
    });
  });

  it('lists the doc pages in the summary, ships docs/, and prints a broken link as a warning: still exit 0', async () => {
    write('docs/standoff.md', '# Standoff\n\n![A standoff](./images/standoff.svg)\n\nSee the [README](../README.md) and [the guide](./guide.md).\n');
    write('docs/images/standoff.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
    write('docs/fastener.md', '# Fastener\n');

    const run = cli(['pack']);

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const lines = run.stdout.split('\n');
    expect(lines).toContain('  docs/       2 pages: fastener.md, standoff.md');
    expect(lines).toContain('3 warnings (the package still packed):');
    expect(lines).toContain('  ! docs/standoff.md:5 links to ./guide.md, which leads to no file the package ships.');
    const manifest = await manifestOf(path.join(project, 'acme-kit-0.1.0.fluidpkg'));
    expect(manifest.files.filter((f: string) => f.startsWith('docs/'))).toEqual(['docs/fastener.md', 'docs/images/standoff.svg', 'docs/standoff.md']);

    const json = JSON.parse(cli(['pack', '--json', '-o', scratch]).stdout);
    expect(json.contents.docs).toEqual(['docs/fastener.md', 'docs/standoff.md']);
    expect(json.warnings.filter((w: any) => w.code === 'docs-link')).toEqual([{
      code: 'docs-link',
      file: 'docs/standoff.md',
      message: 'docs/standoff.md:5 links to ./guide.md, which leads to no file the package ships.',
      target: './guide.md',
      line: 5,
    }]);
  });

  it('lists the workspaces in the summary and in --json, ships ui/, and writes them into the manifest', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>\n';
    write('ui/sheets.html', '<!doctype html>\n<script src="sheets.js"></script>\n');
    write('ui/sheets.js', "document.body.textContent = 'Sheets';\n");
    write('ui/icons/sheets.svg', svg);
    const config = JSON.parse(fs.readFileSync(path.join(project, 'fluidcad.json'), 'utf8'));
    // A package with workspaces needs the first FluidCAD that shows them, or the packing one when that is older.
    const packing = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
    config.package.minEngine = Semver.compare(Semver.parse(packing)!, Semver.parse(WORKSPACE_API_SINCE)!) < 0 ? packing : WORKSPACE_API_SINCE;
    config.package.permissions = ['scene:read'];
    config.package.workspaces = [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html', icon: 'ui/icons/sheets.svg' }];
    config.package.commands = [{ id: 'nest', title: 'Nest parts', shortcut: 'np', run: { workspace: 'sheets' } }];
    write('fluidcad.json', JSON.stringify(config, null, 2) + '\n');

    const run = cli(['pack']);

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout.split('\n')).toContain('  ui/         1 workspace: sheets');
    const manifest = await manifestOf(path.join(project, 'acme-kit-0.1.0.fluidpkg'));
    expect(manifest.files.filter((f: string) => f.startsWith('ui/'))).toEqual(['ui/icons/sheets.svg', 'ui/sheets.html', 'ui/sheets.js']);
    expect(manifest.permissions).toEqual(['scene:read']);
    expect(manifest.workspaces).toEqual([{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html', slot: 'split', icon: 'ui/icons/sheets.svg' }]);
    expect(manifest.commands).toEqual([{ id: 'nest', title: 'Nest parts', run: { workspace: 'sheets' }, shortcut: 'np' }]);

    const json = JSON.parse(cli(['pack', '--json', '-o', scratch]).stdout);
    expect(json.contents.workspaces).toEqual([{ id: 'sheets', title: 'Cut sheets' }]);

    // A file of a type no page loads is refused with its code.
    write('ui/tool.exe', 'MZ');
    const refused = cli(['pack', '--json', '-o', scratch]);
    expect(refused.status).toBe(1);
    expect(JSON.parse(refused.stdout).code).toBe('ui-file');
  });

  it('lists the providers and outputs of providers/ in the summary and in --json, by plain id', async () => {
    // A package with providers needs the first FluidCAD that loads them, or the packing one when that is older.
    const config = JSON.parse(fs.readFileSync(path.join(project, 'fluidcad.json'), 'utf8'));
    const packing = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
    const providersSince = SDK_REVISION_SINCE[2];
    config.package.minEngine = Semver.compare(Semver.parse(packing)!, Semver.parse(providersSince)!) < 0 ? packing : providersSince;
    write('fluidcad.json', JSON.stringify(config, null, 2) + '\n');
    write('providers/sheets.provider.js', [
      "import { defineProvider, defineOutput } from 'fluidcad/sdk';",
      "export const sheets = defineProvider({ id: 'sheets', compute: ({ scene }) => ({ objects: scene.getAllSceneObjects().length }), fact: (scene) => scene.getAllSceneObjects().length > 0 });",
      "export const sheetsCsv = defineOutput({ id: 'sheets-csv', title: 'Sheet count', formats: ['csv'], from: sheets, write: (data, _o, _f, { baseName }) => ({ files: [{ fileName: baseName + '.csv', data: String(data.objects), mime: 'text/csv' }] }) });",
      '',
    ].join('\n'));

    const run = cli(['pack']);

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout.split('\n')).toContain('  providers/  1 provider, 1 output: sheets, sheets-csv');
    const manifest = await manifestOf(path.join(project, 'acme-kit-0.1.0.fluidpkg'));
    expect(manifest.files).toContain('providers/sheets.provider.js');
    expect(manifest.providers).toEqual([{ id: 'sheets', exportName: 'sheets', module: 'providers/sheets.provider.js', fact: true }]);

    const json = JSON.parse(cli(['pack', '--json', '-o', scratch]).stdout);
    expect(json.contents.providers).toEqual([{ id: 'sheets', module: 'providers/sheets.provider.js', fact: true }]);
    expect(json.contents.outputs).toEqual([{ id: 'sheets-csv', module: 'providers/sheets.provider.js', title: 'Sheet count', formats: ['csv'] }]);
  });

  it('warns about a ui/ folder with no workspace declared, and leaves it out', async () => {
    write('ui/sheets.html', '<!doctype html>\n');
    const run = cli(['pack']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('  ! ui/ holds 1 file, but the package block declares no workspace: ui/ was left out.');
    expect(run.stdout).not.toContain('  ui/ ');
    const manifest = await manifestOf(path.join(project, 'acme-kit-0.1.0.fluidpkg'));
    expect(manifest.files.some((f: string) => f.startsWith('ui/'))).toBe(false);
  });

  it('prints no warnings for a package whose fields are all documented and whose links resolve', () => {
    // A features-only package of the standoff, which documents every value: no
    // part, so no parameter to describe.
    fs.rmSync(path.join(project, 'parts'), { recursive: true });
    fs.rmSync(path.join(project, 'demo.part.js'));
    fs.rmSync(path.join(project, 'features', 'fastener.feature.js'));
    write('docs/standoff.md', '# Standoff\n\nSee the [README](../README.md).\n');

    const run = cli(['pack']);

    expect(run.status).toBe(0);
    expect(run.stdout).not.toContain('warning');
    expect(JSON.parse(cli(['pack', '--json', '-o', scratch]).stdout).warnings).toEqual([]);
  });

  it('refuses a file docs/ can\'t hold, with its code, and writes nothing', () => {
    write('docs/model.step', 'ISO-10303-21;');
    const before = listing();
    const run = cli(['pack', '--json']);
    expect(run.status).toBe(1);
    expect(JSON.parse(run.stdout)).toEqual({
      error: "docs/model.step can't ship: docs/ holds markdown pages (.md) and the images they show (.svg, .png, .jpg, .jpeg, .webp) only. Move it out of docs/ or remove it.",
      code: 'docs-file',
    });
    expect(listing()).toEqual(before);
  });

  it('--json prints a refusal as { error, code } and exits 1', () => {
    fs.renameSync(path.join(project, 'parts', 'spacer.part.js'), path.join(project, 'features', 'spacer.part.js'));
    const run = cli(['pack', '--json']);
    expect(run.status).toBe(1);
    expect(JSON.parse(run.stdout)).toEqual({
      error: 'features/spacer.part.js is a part in features/, but parts belong in parts/: move it there.',
      code: 'wrong-folder',
    });
  });

  it('says when a package has no parts, assemblies or workspaces: a local pack, not a publishable one', () => {
    fs.rmSync(path.join(project, 'parts'), { recursive: true });
    fs.rmSync(path.join(project, 'demo.part.js'));
    const run = cli(['pack']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('  parts/      0 parts\n');
    expect(run.stdout).toContain('  no parts, assemblies or workspaces: the hub needs at least one to publish\n');
  });

  it('says nothing of the hub for a package with a workspace and no part or assembly: the hub takes it', () => {
    fs.rmSync(path.join(project, 'parts'), { recursive: true });
    fs.rmSync(path.join(project, 'demo.part.js'));
    write('ui/sheets.html', '<!doctype html>\n<p>Sheets</p>\n');
    const config = JSON.parse(fs.readFileSync(path.join(project, 'fluidcad.json'), 'utf8'));
    const packing = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
    config.package.minEngine = Semver.compare(Semver.parse(packing)!, Semver.parse(WORKSPACE_API_SINCE)!) < 0 ? packing : WORKSPACE_API_SINCE;
    config.package.workspaces = [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html' }];
    write('fluidcad.json', JSON.stringify(config, null, 2) + '\n');

    const run = cli(['pack']);

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('  parts/      0 parts\n');
    expect(run.stdout).toContain('  ui/         1 workspace: sheets\n');
    expect(run.stdout).not.toContain('the hub needs');
  });

  it('no longer takes --entry or --name', () => {
    for (const flag of ['--entry', '--name']) {
      const run = cli(['pack', flag, 'x']);
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain(`unknown option '${flag}'`);
    }
  });
});
