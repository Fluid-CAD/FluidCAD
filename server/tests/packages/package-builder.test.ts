import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import JSZip from 'jszip';
import {
  PackageBuildError,
  packPackage,
  type PackEngine,
  type PackPackageResult,
} from '../../src/packages/package-builder.ts';
import { PackageLayout } from '../../src/packages/package-manifest.ts';
import { PackageName } from '../../src/packages/package-name.ts';
import { PackageAuthoring } from '../../src/packages/package-authoring.ts';
import { TreeHash } from '../../src/packages/tree-hash.ts';
import { InProcessEngine } from '../../src/packages/in-process-engine.ts';
import { WORKSPACE_API_SINCE, WORKSPACE_API_VERSION, WORKSPACE_DECLARATION_SINCE, SDK_REVISION_SINCE, SDK_SINCE } from '../../../lib/dist/sdk/version.js';
import getSystemFonts from 'get-system-fonts';
import * as fontkit from 'fontkit';

// `fluidcad pack` (research §2) over a package project in the package
// layout (HD20): a copy of fixtures/package-project — two feature modules
// in features/ (the fastener with its option images), a part and its
// nested helper in parts/, a root test model and notes that must not ship,
// a README and a LICENSE. The folders decide the exports. Each pack boots
// the engine in process, as the CLI does.
//
// The part snapshots' `params` are not asserted here: under vitest the
// server's own copy of lib/dist is not the instance the project's kernel
// runs on, so the part scan's parameter registry stays empty. The CLI test
// (server/tests/cli/pack-command.test.ts) runs the compiled server, one
// instance, and asserts them.

const FIXTURES = path.resolve(__dirname, '../fixtures');
const PACKAGE_PROJECT = path.join(FIXTURES, 'package-project');

const PRE_LAYOUT_ARCHIVE = path.join(FIXTURES, 'pre-layout', 'acme-kit-0.1.0.fluidpkg');

const SHIPPED = [
  'LICENSE',
  'README.md',
  'features/fastener.feature.js',
  'features/fastener.svg',
  'features/fastener/counterbore.svg',
  'features/fastener/countersink.svg',
  'features/fastener/depth.svg',
  'features/fastener/m3.svg',
  'features/fastener/m4.svg',
  'features/fastener/m5.svg',
  'features/fastener/n4.svg',
  'features/fastener/n6.svg',
  'features/fastener/plain.svg',
  'features/fastener/section.svg',
  'features/standoff.feature.js',
  'features/standoff.svg',
  'fluidcad.json',
  'index.js',
  'parts/helpers/sizes.js',
  'parts/spacer.part.js',
];

const HELPER = 'parts/helpers/sizes.js';

const MATERIALS = { 'acme-pom': { name: 'POM', density: 1.41, densityUnit: 'g/cm³' } };

let scratch: string;
let ws: string;

const at = (rel: string) => path.join(ws, rel);

function write(rel: string, content: string): void {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), content);
}

function readConfig(): Record<string, any> {
  return JSON.parse(fs.readFileSync(at('fluidcad.json'), 'utf8'));
}

/** Rewrite the project's `package` block. */
function editPackage(edit: (block: Record<string, any>) => void): void {
  const config = readConfig();
  edit(config.package);
  write('fluidcad.json', JSON.stringify(config, null, 2) + '\n');
}

/** Run `fn` with the engine's own logging silenced. */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    return await fn();
  } finally {
    log.mockRestore();
    warn.mockRestore();
  }
}

function pack(extra: { engine?: PackEngine } = {}): Promise<PackPackageResult> {
  return quietly(() => packPackage({ projectPath: ws, fluidcadVersion: '0.0.46', ...extra }));
}

/** A pack while the clock reads `iso`. */
async function packAt(iso: string): Promise<PackPackageResult> {
  vi.setSystemTime(new Date(iso));
  try {
    return await pack();
  } finally {
    vi.useRealTimers();
  }
}

/** The refusal a pack ends in. */
async function refused(extra: { engine?: PackEngine } = {}): Promise<PackageBuildError> {
  try {
    await pack(extra);
  } catch (err) {
    expect(err).toBeInstanceOf(PackageBuildError);
    return err as PackageBuildError;
  }
  throw new Error('the pack was expected to be refused');
}

/** The sentence of the refusal a pack ends in. */
async function refusal(extra: { engine?: PackEngine } = {}): Promise<string> {
  return (await refused(extra)).message;
}

/** Prepend a line to the spacer's helper module. */
function prependToHelper(line: string): void {
  write(HELPER, `${line}\n${fs.readFileSync(at(HELPER), 'utf8')}`);
}

async function unzip(zip: Uint8Array): Promise<Record<string, Buffer>> {
  const archive = await JSZip.loadAsync(zip);
  const out: Record<string, Buffer> = {};
  for (const name of Object.keys(archive.files)) {
    if (!archive.files[name].dir) {
      out[name] = await archive.files[name].async('nodebuffer');
    }
  }
  return out;
}

/** Every entry under `dir`, project-relative: a file's bytes, a link's target, a directory's mark. */
function snapshotTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (abs: string) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = path.join(abs, entry.name);
      const rel = path.relative(dir, child).split(path.sep).join('/');
      if (entry.isSymbolicLink()) {
        out[rel] = `link → ${fs.readlinkSync(child)}`;
      } else if (entry.isDirectory()) {
        out[rel] = 'directory';
        walk(child);
      } else {
        out[rel] = fs.readFileSync(child).toString('base64');
      }
    }
  };
  walk(dir);
  return out;
}

/** A plate part whose standoff can't build: its hole is wider than its boss. */
const BROKEN_STANDOFF_PART = [
  `import { part, sketch, line, extrude, select } from 'fluidcad/core';`,
  `import { coincident, fix } from 'fluidcad/constraints';`,
  `import { face } from 'fluidcad/filters';`,
  `import { standoff } from '../features/standoff.feature.js';`,
  ``,
  `export const wobbly = part('Wobbly plate', () => {`,
  `  sketch('xy', () => {`,
  `    const a = line([0, 0], [40, 0]); const b = line([40, 0], [40, 30]); const c = line([40, 30], [0, 30]); const d = line([0, 30], [0, 0]);`,
  `    coincident(a.end(), b.start()); coincident(b.end(), c.start()); coincident(c.end(), d.start()); coincident(d.end(), a.start());`,
  `    fix(a.start(), [0, 0]); fix(b.start(), [40, 0]); fix(c.start(), [40, 30]); fix(d.start(), [0, 30]);`,
  `  });`,
  `  extrude(5);`,
  `  standoff(select(face().planar().onPlane('xy', 5)), { hole: 10, outer: 6 });`,
  `});`,
  ``,
].join('\n');

/** A copy of the standoff fixture under another class, export name and id. */
function standoffCopy(id: string, exportName: string): string {
  return fs.readFileSync(at('features/standoff.feature.js'), 'utf8')
    .replace("static id = 'standoff';", `static id = '${id}';`)
    .replace('export class Standoff ', 'export class StandoffCopy ')
    .replace('export const standoff = defineFeature(Standoff,', `export const ${exportName} = defineFeature(StandoffCopy,`);
}

beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-pack-'));
  ws = path.join(scratch, 'kit');
  fs.cpSync(PACKAGE_PROJECT, ws, { recursive: true });
});

afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe('the package-project fixture', () => {
  it('carries the JavaScript standoff fixture unchanged', () => {
    expect(fs.readFileSync(path.join(PACKAGE_PROJECT, 'features/standoff.feature.js'), 'utf8'))
      .toBe(fs.readFileSync(path.join(FIXTURES, 'custom-features/standoff.feature.js'), 'utf8'));
  });
});

describe('packing a package project', () => {
  it('writes the manifest: identity from the package block, the engine, the unit, the snapshots and the files', async () => {
    const { manifest } = await pack();

    const { features, parts, ...rest } = manifest;
    expect(rest).toEqual({
      manifestVersion: 1,
      name: '@acme/kit',
      version: '0.1.0',
      description: 'A standoff, a fastener hole and a spacer',
      license: 'MIT',
      keywords: ['standoff', 'fastener'],
      engine: '0.0.46',
      // No minEngine in the block: the project's engine pin.
      minEngine: '0.0.46',
      sdkVersion: 1,
      unit: 'mm',
      fileUnits: { 'parts/spacer.part.js': 'in' },
      contents: ['features', 'parts'],
      // Nothing dated: no `createdAt` (see the reproducibility test).
      files: SHIPPED,
    });
    expect(features.map(({ id, exportName, module }) => ({ id, exportName, module }))).toEqual([
      { id: 'fastener', exportName: 'fastener', module: 'features/fastener.feature.js' },
      { id: 'standoff', exportName: 'standoff', module: 'features/standoff.feature.js' },
    ]);
    const standoff = features.find((f) => f.id === 'standoff')!;
    expect(standoff.meta).toMatchObject({ id: 'standoff', label: 'Standoff', icon: './standoff.svg' });
    expect(parts.map(({ params, ...part }) => part)).toEqual([
      { exportName: 'spacer', module: 'parts/spacer.part.js', name: 'Spacer', kind: 'part', exportKind: 'value' },
    ]);
  });

  it('ships the folders\' exports, their closure and images, the README and LICENSE: never the root test model, init.js or the notes', async () => {
    const { manifest, zip, files } = await pack();
    const archived = await unzip(zip);

    expect(Object.keys(archived).sort()).toEqual([...SHIPPED, 'manifest.json'].sort());
    for (const rel of ['demo.part.js', 'init.js', 'notes.txt']) {
      expect(archived[rel]).toBeUndefined();
    }
    // The sources are verbatim, and the result's files are the archive's.
    for (const rel of manifest.files.filter((f) => !PackageLayout.isReserved(f))) {
      expect(archived[rel].equals(fs.readFileSync(at(rel)))).toBe(true);
    }
    expect(Object.keys(files).sort()).toEqual(Object.keys(archived).sort());
    for (const rel of Object.keys(files)) {
      expect(Buffer.from(files[rel]).equals(archived[rel])).toBe(true);
    }
    expect(JSON.parse(archived['manifest.json'].toString('utf8'))).toEqual(manifest);
  });

  it('generates index.js: one named re-export line per module, sorted', async () => {
    const { files } = await pack();
    expect(Buffer.from(files['index.js']).toString('utf8')).toBe([
      '// Generated by `fluidcad pack`: every feature, part and assembly @acme/kit exports, by name.',
      'export { fastener } from "./features/fastener.feature.js";',
      'export { standoff } from "./features/standoff.feature.js";',
      'export { spacer } from "./parts/spacer.part.js";',
      '',
    ].join('\n'));
  });

  it('reduces fluidcad.json to the unit and the materials', async () => {
    const { files } = await pack();
    expect(JSON.parse(Buffer.from(files['fluidcad.json']).toString('utf8'))).toEqual({ unit: 'mm', materials: MATERIALS });
  });

  it('makes a project without a unit explicit in mm, and leaves materials out when it has none', async () => {
    const config = readConfig();
    delete config.unit;
    delete config.materials;
    write('fluidcad.json', JSON.stringify(config, null, 2));
    const { files, manifest } = await pack();
    expect(JSON.parse(Buffer.from(files['fluidcad.json']).toString('utf8'))).toEqual({ unit: 'mm' });
    expect(manifest.unit).toBe('mm');
  });

  it('packs the same tree to the same bytes whenever it runs: the same zip and tree hash, the extracted directory\'s', async () => {
    // Nothing is pinned: the clock moves years between the two packs, so
    // anything dated by it (a manifest field, the zip entries) would differ.
    const first = await packAt('2026-10-09T12:00:00.000Z');
    const second = await packAt('2031-03-17T08:30:46.000Z');

    const hash = TreeHash.ofFiles(first.files);
    expect(hash).toMatch(/^sha256-[A-Za-z0-9+/]{43}=$/);
    expect(TreeHash.ofFiles(second.files)).toBe(hash);
    expect(Buffer.from(second.zip).equals(first.zip)).toBe(true);

    const extracted = path.join(scratch, 'extracted');
    for (const [rel, bytes] of Object.entries(await unzip(first.zip))) {
      fs.mkdirSync(path.dirname(path.join(extracted, rel)), { recursive: true });
      fs.writeFileSync(path.join(extracted, rel), bytes);
    }
    expect(await TreeHash.ofDirectory(extracted)).toBe(hash);
  });

  it('writes nothing to the project: fluidcad.json stays byte-identical, and no engine link is planted', async () => {
    const config = fs.readFileSync(at('fluidcad.json'));
    const before = snapshotTree(ws);
    await pack();
    expect(fs.readFileSync(at('fluidcad.json')).equals(config)).toBe(true);
    expect(fs.existsSync(at('node_modules'))).toBe(false);
    expect(snapshotTree(ws)).toEqual(before);
  });

  it('packs again after `fluidcad version patch`, with the new version', async () => {
    const first = await pack();
    expect(PackageLayout.archiveName(first.manifest.name, first.manifest.version)).toBe('acme-kit-0.1.0.fluidpkg');

    PackageAuthoring.bumpVersion(ws, 'patch');
    const second = await pack();

    expect(second.manifest.version).toBe('0.1.1');
    expect(PackageLayout.archiveName(second.manifest.name, second.manifest.version)).toBe('acme-kit-0.1.1.fluidpkg');
    expect(TreeHash.ofFiles(second.files)).not.toBe(TreeHash.ofFiles(first.files));
  });

  it('takes minEngine from the block over the engine pin, and the packing engine when neither is set', async () => {
    // SDK_SINCE itself is the lowest a package for this SDK may declare.
    editPackage((block) => {
      block.minEngine = SDK_SINCE;
    });
    expect((await pack()).manifest.minEngine).toBe(SDK_SINCE);

    const config = readConfig();
    delete config.engine;
    delete config.package.minEngine;
    write('fluidcad.json', JSON.stringify(config, null, 2));
    expect((await pack()).manifest.minEngine).toBe('0.0.46');
  });

  it('ignores a stale manifest.json in the project root, as in a fork of an installed package, and writes its own', async () => {
    write('manifest.json', JSON.stringify({ manifestVersion: 1, name: '@acme/kit', version: '9.9.9', files: ['stale.js'] }));
    const { manifest, files } = await pack();
    expect(manifest.version).toBe('0.1.0');
    expect(JSON.parse(Buffer.from(files['manifest.json']).toString('utf8')).version).toBe('0.1.0');
    expect(manifest.files).not.toContain('manifest.json');
  });

  it('writes no raw OpenCascade flag, even for a feature that reaches it', async () => {
    write('features/raw.feature.js', [
      `import { Feature, defineFeature } from 'fluidcad/sdk';`,
      `import { getOC } from 'fluidcad/sdk/occt';`,
      ``,
      `export class Raw extends Feature.with({ face: { picker: 'face', label: 'On face' } }) {`,
      `  static id = 'raw';`,
      `  buildTool() { getOC(); return []; }`,
      `}`,
      ``,
      `export const raw = defineFeature(Raw, { label: 'Raw', description: 'Reaches raw OpenCascade', group: 'create', call: ['face'] });`,
      ``,
    ].join('\n'));
    const { manifest } = await pack();
    // A feature that reaches raw OpenCascade packs like any other: the manifest says nothing about it.
    expect(manifest.features.map((f) => f.id)).toEqual(['fastener', 'raw', 'standoff']);
    expect(manifest.features.every((f) => !('usesOcct' in f))).toBe(true);
  });

  it('snapshots an assembly in assemblies/ as a part of kind assembly', async () => {
    write('assemblies/pair.assembly.js', [
      `import { assembly, insert } from 'fluidcad/core';`,
      `import { spacer } from '../parts/spacer.part.js';`,
      ``,
      `export const pair = assembly('Spacer pair', () => {`,
      `  insert(spacer);`,
      `  insert(spacer).translate(20, 0, 0);`,
      `});`,
      ``,
    ].join('\n'));
    const { manifest, files } = await pack();
    expect(manifest.parts.map(({ params, ...part }) => part)).toEqual([
      { exportName: 'pair', module: 'assemblies/pair.assembly.js', name: 'Spacer pair', kind: 'assembly', exportKind: 'value' },
      { exportName: 'spacer', module: 'parts/spacer.part.js', name: 'Spacer', kind: 'part', exportKind: 'value' },
    ]);
    expect(Buffer.from(files['index.js']).toString('utf8')).toContain('export { pair } from "./assemblies/pair.assembly.js";');
    expect(PackageLayout.modelCount(manifest)).toBe(2);
    expect(PackageLayout.contentsOf(manifest).assemblies.map((a) => a.module)).toEqual(['assemblies/pair.assembly.js']);
  });
});

describe('the package layout: the folders decide the exports (HD20)', () => {
  it('exports a *.fluid.js model in parts/ as a part', async () => {
    write('parts/washer.fluid.js', [
      `import { cylinder, part } from 'fluidcad/core';`,
      ``,
      `export const washer = part('Washer', () => {`,
      `  cylinder(4, 1);`,
      `});`,
      ``,
    ].join('\n'));
    const { manifest, files } = await pack();
    expect(manifest.parts.map((p) => [p.module, p.exportName, p.kind])).toEqual([
      ['parts/spacer.part.js', 'spacer', 'part'],
      ['parts/washer.fluid.js', 'washer', 'part'],
    ]);
    expect(Buffer.from(files['index.js']).toString('utf8')).toContain('export { washer } from "./parts/washer.fluid.js";');
  });

  it('exports modules in nested folders, and ships a plain helper only when a module imports it', async () => {
    write('features/holes/bore.feature.js', standoffCopy('bore', 'bore'));
    fs.copyFileSync(at('features/standoff.svg'), at('features/holes/standoff.svg'));
    write('features/holes/unused.js', 'export const UNUSED = 1;\n');
    const { manifest } = await pack();
    expect(manifest.features.map((f) => f.module)).toEqual([
      'features/fastener.feature.js',
      'features/holes/bore.feature.js',
      'features/standoff.feature.js',
    ]);
    expect(manifest.files).toContain('features/holes/standoff.svg');
    expect(manifest.files).not.toContain('features/holes/unused.js');
  });

  it('packs a features-only package for a local install, with no models', async () => {
    fs.rmSync(at('parts'), { recursive: true });
    fs.rmSync(at('demo.part.js'));
    const { manifest } = await pack();
    expect(manifest.contents).toEqual(['features']);
    expect(manifest.parts).toEqual([]);
    expect(PackageLayout.modelCount(manifest)).toBe(0);
    expect(PackageLayout.contentsOf(manifest)).toMatchObject({ parts: [], assemblies: [], models: 0 });
  });

  it('keeps the manifest\'s shape: the same keys as an archive packed before the layout, less usesOcct', async () => {
    const archived = await unzip(fs.readFileSync(PRE_LAYOUT_ARCHIVE));
    const before = JSON.parse(archived['manifest.json'].toString('utf8'));
    const { manifest } = await pack();
    expect(Object.keys(manifest).sort()).toEqual(Object.keys(before).sort());
    // Features dropped usesOcct since; nothing else changed.
    expect(Object.keys(manifest.features[0]).sort()).toEqual(Object.keys(before.features[0]).filter((key) => key !== 'usesOcct').sort());
    expect(Object.keys(manifest.parts[0]).sort()).toEqual(Object.keys(before.parts[0]).sort());
    // The same package, moved into the folders: the same name and export
    // names, and the ids plain (the pre-layout archive's carried K4's scope).
    expect(manifest.features.map((f) => f.id)).toEqual(before.features.map((f: any) => f.id.replace(/^acme\./, '')));
    expect(manifest.parts.map((p) => p.exportName)).toEqual(before.parts.map((p: any) => p.exportName));
    expect(manifest.features.map((f) => f.module)).toEqual(before.features.map((f: any) => `features/${f.module}`));
  });
});

describe('what pack refuses', () => {
  it('a minEngine older than the first FluidCAD of the SDK it is packed against (SDK_SINCE), from the block or the engine pin, before evaluating anything', async () => {
    expect(SDK_SINCE).toBe('0.0.45');
    editPackage((block) => {
      block.minEngine = '0.0.40';
    });
    const fromBlock = await refusal();
    expect(fromBlock).toBe(
      '@acme/kit can\'t declare its "minEngine" 0.0.40 (fluidcad.json\'s package block): it is packed against feature SDK 1, ' +
        'which FluidCAD 0.0.45 introduced, so no older FluidCAD can load it. Set "minEngine" in the package block to 0.0.45 or later, then try again.',
    );

    const config = readConfig();
    delete config.package.minEngine;
    config.engine = '0.0.44';
    write('fluidcad.json', JSON.stringify(config, null, 2));
    const scans = vi.fn();
    const fromPin = await refusal({ engine: { describeMissingEngine: () => null, scanFeaturesInFile: scans, scanPartsInFile: scans } });
    expect(fromPin).toContain('its minEngine 0.0.44 (taken from fluidcad.json\'s "engine" pin, as the package block sets none)');
    expect(fromPin).toContain('Set "minEngine" in the package block to 0.0.45 or later');
    expect(scans).not.toHaveBeenCalled();
  });

  it('a project with no package block', async () => {
    const config = readConfig();
    delete config.package;
    write('fluidcad.json', JSON.stringify(config, null, 2));
    expect(await refusal()).toBe("This project isn't a package — run `fluidcad package init` first.");
  });

  it('a package block without a version', async () => {
    editPackage((block) => {
      delete block.version;
    });
    const message = await refusal();
    expect(message).toContain('without a "version"');
    expect(message).toContain('Fix it, then try again.');
  });

  it('a package block that still lists exports, naming the folders the project has', async () => {
    editPackage((block) => {
      block.exports = ['features/standoff.feature.js'];
    });
    const err = await refused();
    expect(err.code).toBe('bad-config');
    expect(err.message).toBe(
      'fluidcad.json has a "package" with an "exports" list, but a package exports its features/, parts/ and assemblies/ ' +
        'folders: remove "exports" (this project has features/ and parts/). Fix it, then try again.',
    );
  });

  it('a part in assemblies/\'s place: parts/x.assembly.js is in the wrong folder', async () => {
    write('parts/pair.assembly.js', `export const NOTHING = 1;\n`);
    const err = await refused();
    expect(err.code).toBe('wrong-folder');
    expect(err.message).toBe('parts/pair.assembly.js is an assembly in parts/, but assemblies belong in assemblies/: move it there.');
  });

  it('a part in features/: features/x.part.js is in the wrong folder', async () => {
    fs.renameSync(at('parts/spacer.part.js'), at('features/spacer.part.js'));
    const err = await refused();
    expect(err.code).toBe('wrong-folder');
    expect(err.message).toBe('features/spacer.part.js is a part in features/, but parts belong in parts/: move it there.');
  });

  it('an import of a root-level module: outside the layout', async () => {
    write('lib/x.js', 'export const X = 1;\n');
    prependToHelper(`import { X } from '../../lib/x.js';`);
    const err = await refused();
    expect(err.code).toBe('outside-layout');
    expect(err.message).toBe(
      'parts/helpers/sizes.js imports lib/x.js, which is outside features/, parts/, assemblies/ and providers/: ' +
        'a package ships only what those folders hold. Move lib/x.js into one of them.',
    );
  });

  it('a project with nothing in the three folders', async () => {
    fs.rmSync(at('features'), { recursive: true });
    fs.rmSync(at('parts'), { recursive: true });
    const err = await refused();
    expect(err.code).toBe('no-exports');
    expect(err.message).toBe(
      '@acme/kit exports nothing: put its feature modules in features/, its parts in parts/ and its assemblies in ' +
        'assemblies/. A package holds at least one of those, a provider in providers/, or a workspace declared under "workspaces" ' +
        "in fluidcad.json's package block.",
    );
  });

  it('two modules exporting the same name', async () => {
    write('features/more.feature.js', standoffCopy('standoffCopy', 'standoff'));
    expect(await refusal()).toBe(
      "features/more.feature.js and features/standoff.feature.js both export 'standoff': the package entry re-exports by name, so rename one of them.",
    );
  });

  it('two features sharing an id', async () => {
    write('features/twin.feature.js', standoffCopy('standoff', 'twinStandoff'));
    expect(await refusal()).toBe(
      "features/standoff.feature.js and features/twin.feature.js both declare the feature id 'standoff': give each feature its own id.",
    );
  });

  it('a name without its scope in the package block, with the sentence saying to add the hub handle (HD30)', async () => {
    const config = JSON.parse(fs.readFileSync(at('fluidcad.json'), 'utf8'));
    config.package.name = 'kit';
    write('fluidcad.json', JSON.stringify(config, null, 2));
    expect(await refusal()).toContain('fluidcad.json has a "package" whose "name" "kit" needs your hub handle as its scope: write "@<your-handle>/kit".');
  });

  it('a name the grammar refuses in the package block, with the rule', async () => {
    const config = JSON.parse(fs.readFileSync(at('fluidcad.json'), 'utf8'));
    config.package.name = '@acme/3d-kit';
    write('fluidcad.json', JSON.stringify(config, null, 2));
    expect(await refusal()).toContain(`whose "name" "@acme/3d-kit" is not a package name (${PackageName.RULE})`);
  });

  it('an import from node_modules', async () => {
    write('node_modules/left-pad/package.json', JSON.stringify({ name: 'left-pad', main: 'index.js' }));
    write('node_modules/left-pad/index.js', 'module.exports = (s) => s;\n');
    prependToHelper(`import pad from 'left-pad';`);
    expect(await refusal()).toBe(
      "parts/helpers/sizes.js imports node_modules/left-pad/index.js, an npm dependency: a package can't carry npm dependencies yet.",
    );
  });

  it('an import of another package', async () => {
    prependToHelper(`import { gear } from '@acme/gears';`);
    expect(await refusal()).toBe(
      'parts/helpers/sizes.js:1: "@acme/gears" is the package @acme/gears: a package can\'t import another package yet.',
    );
  });

  it('a blocked Node built-in', async () => {
    prependToHelper(`import fs from 'fs';`);
    expect(await refusal()).toBe(
      'parts/helpers/sizes.js:1: Module "fs" is not allowed in FluidCAD scripts. Access to Node.js "fs" module is restricted for security.',
    );
  });

  it('an import from outside the project', async () => {
    fs.writeFileSync(path.join(scratch, 'shared.js'), 'export const SHARED = 1;\n');
    prependToHelper(`import { SHARED } from '../../../shared.js';`);
    expect(await refusal()).toBe(
      'parts/helpers/sizes.js imports ../shared.js, which lies outside the project: a package ships only its own files.',
    );
  });

  it('an import of init.js', async () => {
    prependToHelper(`import '../../init.js';`);
    expect(await refusal()).toContain('parts/helpers/sizes.js imports init.js, which never ships');
  });

  it('a part that fails to build with its default parameters', async () => {
    write('parts/broken.part.js', [
      `import { part, cylinder } from 'fluidcad/core';`,
      ``,
      `export const broken = part('Broken', () => {`,
      `  throw new Error('the broken part never builds');`,
      `});`,
      ``,
    ].join('\n'));
    expect(await refusal()).toBe(
      "parts/broken.part.js: 'broken' doesn't build with its default parameters: the broken part never builds",
    );
  });

  it('a part one of whose objects fails to build, though nothing throws', async () => {
    write('parts/wobbly.part.js', BROKEN_STANDOFF_PART);
    const message = await refusal();
    expect(message).toMatch(/^parts\/wobbly\.part\.js: 'wobbly' doesn't build with its default parameters: its .+ fails \(/);
    expect(message).toContain('must be narrower than the boss');
  });

  it('a module that doesn\'t evaluate', async () => {
    write('features/bad.feature.js', `throw new Error('no such luck');\n`);
    expect(await refusal()).toBe('features/bad.feature.js doesn\'t evaluate: no such luck');
  });

  it('an export module that exports nothing a package can share', async () => {
    write('features/empty.feature.js', `export const NOTHING = 1;\n`);
    expect(await refusal()).toBe(
      'features/empty.feature.js exports nothing a package can share: export its feature builders, parts or assemblies by name.',
    );
  });

  it('a missing declared image', async () => {
    fs.rmSync(at('features/fastener/m4.svg'));
    expect(await refusal()).toBe(
      "features/fastener.feature.js declares the image ./fastener/m4.svg (feature 'fastener'), which doesn't exist next to the module.",
    );
  });

  it('an authored root index.js in the closure', async () => {
    write('index.js', 'export const SIZE = 1;\n');
    prependToHelper(`import { SIZE } from '../../index.js';`);
    expect(await refusal()).toBe(
      'index.js would ship at the package root (parts/helpers/sizes.js imports it), where the archive has its own generated index.js. Rename or move it.',
    );
  });

  it.each(['manifest.json', 'fluidcad.json'])('a closure file at the reserved root path %s', async (reserved) => {
    if (reserved === 'manifest.json') {
      write('manifest.json', '{}\n');
    }
    prependToHelper(`import data from '../../${reserved}';`);
    expect(await refusal()).toBe(
      `${reserved} would ship at the package root (parts/helpers/sizes.js imports it), where the archive has its own generated ${reserved}. Rename or move it.`,
    );
  });

  it('a project without init.js: no engine to check the exports with', async () => {
    fs.rmSync(at('init.js'));
    expect(await refusal()).toContain('This project has no init.js');
  });

  it('a file whose editor buffer differs from the disk, when packing through a running engine', async () => {
    const scans = vi.fn();
    const engine: PackEngine = {
      describeMissingEngine: () => null,
      scanFeaturesInFile: scans,
      scanPartsInFile: scans,
      getLiveBuffer: (file) => (file.endsWith('/parts/helpers/sizes.js') ? 'export const SPACER_RADIUS = 9;\n' : null),
    };
    expect(await refusal({ engine })).toBe('parts/helpers/sizes.js has unsaved changes: save it, then pack again.');
    expect(scans).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// docs/ (package-docs DOC6) and the warnings (DOC5)
// ---------------------------------------------------------------------------

/** A docs page about the standoff: a relative image, a link up to the README, an https link, and link syntax in code. */
const STANDOFF_PAGE = [
  '# Standoff',
  '',
  '![A standoff on a plate](./images/standoff.svg)',
  '',
  'Read the [README](../README.md) first, and the [fastener page](guide/fastener.md#usage).',
  'The [SDK reference](https://fluidcad.io/docs/sdk) has the rest.',
  '',
  'Write a link as `[text](./missing-in-code-span.md)`:',
  '',
  '```md',
  '![never checked](./missing-in-fence.png)',
  '```',
  '',
].join('\n');

/** The standoff page, the fastener page under docs/guide/ and the image. */
function writeDocs(): void {
  write('docs/standoff.md', STANDOFF_PAGE);
  write('docs/guide/fastener.md', '# Fastener\n\nSee the [standoff](../standoff.md).\n');
  write('docs/images/standoff.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>\n');
}

const DOCS = ['docs/guide/fastener.md', 'docs/images/standoff.svg', 'docs/standoff.md'];

describe('docs/: pack ships the author\'s pages and images (package-docs DOC6)', () => {
  it('ships every page and image under docs/, nested folders too, in the archive and in manifest.files', async () => {
    writeDocs();
    const { manifest, files, zip, warnings } = await pack();
    expect(manifest.files).toEqual([...SHIPPED, ...DOCS].sort());
    for (const rel of DOCS) {
      expect(Buffer.from(files[rel]).equals(fs.readFileSync(at(rel))), rel).toBe(true);
    }
    expect(Object.keys(await unzip(zip)).filter((rel) => rel.startsWith('docs/')).sort()).toEqual(DOCS);
    expect(PackageLayout.contentsOf(manifest).docs).toEqual(['docs/guide/fastener.md', 'docs/standoff.md']);
    // Every link resolves: the image, the README, the other page; the https link and the code are never checked.
    expect(warnings.filter((w) => w.code === 'docs-link')).toEqual([]);
  });

  it('adds no manifest field for the pages: readers find them in files', async () => {
    const without = await pack();
    writeDocs();
    const withDocs = await pack();
    expect(Object.keys(withDocs.manifest).sort()).toEqual(Object.keys(without.manifest).sort());
    expect(withDocs.manifest.files.filter((f) => !f.startsWith('docs/'))).toEqual(without.manifest.files);
  });

  it('skips dot-entries in docs/, as in the three folders', async () => {
    writeDocs();
    write('docs/.DS_Store', 'junk');
    write('docs/.drafts/next.md', '# Not yet');
    expect((await pack()).manifest.files.filter((f) => f.startsWith('docs/'))).toEqual(DOCS);
  });

  it('packs a package without docs/ exactly as before: no docs entry, and the same bytes once docs/ is gone again', async () => {
    const before = await pack();
    expect(before.manifest.files.some((f) => f.startsWith('docs/'))).toBe(false);
    expect(Object.keys(await unzip(before.zip)).some((f) => f.startsWith('docs/'))).toBe(false);
    expect(PackageLayout.contentsOf(before.manifest).docs).toEqual([]);

    writeDocs();
    const withDocs = await pack();
    expect(Buffer.from(withDocs.zip).equals(before.zip)).toBe(false);

    fs.rmSync(at('docs'), { recursive: true });
    const after = await pack();
    expect(Buffer.from(after.zip).equals(before.zip)).toBe(true);
    expect(TreeHash.ofFiles(after.files)).toBe(TreeHash.ofFiles(before.files));
  });

  it('packs a tree with docs/ to the same bytes twice', async () => {
    writeDocs();
    const first = await packAt('2026-10-13T12:00:00.000Z');
    const second = await packAt('2030-01-01T00:00:00.000Z');
    expect(Buffer.from(second.zip).equals(first.zip)).toBe(true);
    expect(TreeHash.ofFiles(second.files)).toBe(TreeHash.ofFiles(first.files));
  });

  it('packs an archive PackageArchive.inspect accepts, docs and all', async () => {
    const { PackageArchive } = await import('../../src/packages/package-archive.ts');
    writeDocs();
    const { zip, files } = await pack();
    const root = path.join(scratch, 'inspect-root');
    fs.mkdirSync(root, { recursive: true });
    const inspection = await PackageArchive.inspect(zip, { root, engineVersion: '0.0.46' });
    try {
      expect(inspection.integrity).toBe(TreeHash.ofFiles(files));
      expect(inspection.manifest.files).toEqual(expect.arrayContaining(DOCS));
    } finally {
      PackageArchive.discard(inspection.token);
    }
  });
});

describe('what pack refuses in docs/ (layout rules, never missing docs)', () => {
  it('a script in docs/: outside-layout, with the layout\'s own sentence', async () => {
    writeDocs();
    write('docs/examples/run.js', 'export const x = 1;\n');
    const error = await refused();
    expect(error.code).toBe('outside-layout');
    expect(error.message).toBe(
      'docs/examples/run.js is outside features/, parts/, assemblies/ and providers/: a package ships only what those folders hold. Move docs/examples/run.js into one of them.',
    );
  });

  it('any other file type in docs/: docs-file', async () => {
    writeDocs();
    write('docs/cad/standoff.zip', 'PK');
    const error = await refused();
    expect(error.code).toBe('docs-file');
    expect(error.message).toBe(PackageLayout.describeDocsFile('docs/cad/standoff.zip'));
    expect(error.message).toContain('docs/cad/standoff.zip can\'t ship');
  });

  it('a page over 256 KB: docs-too-large, naming it', async () => {
    write('docs/ok.md', `# OK\n${'a'.repeat(PackageLayout.DOCS_PAGE_BYTES - 5)}`);
    write('docs/huge.md', `# Huge\n${'a'.repeat(PackageLayout.DOCS_PAGE_BYTES)}`);
    const error = await refused();
    expect(error.code).toBe('docs-too-large');
    expect(error.message).toMatch(/^docs\/huge\.md is 256\.1 KB; a page in docs\/ can be at most 256 KB\./);
  });

  it('an image over 2 MB: docs-too-large, naming it', async () => {
    write('docs/photo.png', Buffer.alloc(PackageLayout.DOCS_IMAGE_BYTES + 1).toString());
    const error = await refused();
    expect(error.code).toBe('docs-too-large');
    expect(error.message).toMatch(/^docs\/photo\.png is 2\.1 MB; an image in docs\/ can be at most 2 MB\./);
  });

  it('the folder over 4 MB, though every file is within its cap: docs-too-large', async () => {
    for (let i = 0; i < 3; i++) {
      write(`docs/shot-${i}.png`, 'x'.repeat(1.5 * 1024 * 1024));
    }
    const error = await refused();
    expect(error.code).toBe('docs-too-large');
    expect(error.message).toBe('docs/ holds 4.5 MB; it can hold at most 4 MB.');
  });

  it('the folder over 200 files: docs-too-large', async () => {
    for (let i = 0; i <= PackageLayout.DOCS_FILES; i++) {
      write(`docs/pages/p${String(i).padStart(3, '0')}.md`, `# Page ${i}\n`);
    }
    const error = await refused();
    expect(error.code).toBe('docs-too-large');
    expect(error.message).toBe('docs/ holds 201 files; it can hold at most 200.');
  });

  it('a linked page whose file lies outside the project', async () => {
    const outside = path.join(scratch, 'outside.md');
    fs.writeFileSync(outside, '# Elsewhere\n');
    fs.mkdirSync(at('docs'), { recursive: true });
    fs.symlinkSync(outside, at('docs/elsewhere.md'));
    expect(await refusal()).toBe('docs/elsewhere.md links to a file outside the project: a package ships only its own files.');
  });

  it('nothing for missing docs: a package with no docs/ and no description packs', async () => {
    const { manifest, warnings } = await pack();
    expect(manifest.name).toBe('@acme/kit');
    expect(warnings.length).toBeGreaterThan(0);
  });
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n';

const UI = [
  'ui/fonts/plex.woff2',
  'ui/icons/fit.svg',
  'ui/icons/nest.svg',
  'ui/icons/sheets.svg',
  'ui/sheets.css',
  'ui/sheets.html',
  'ui/sheets.js',
  'ui/templates/new.nest.json',
];

/** One workspace with a title bar button, a command that opens it and two permissions, as the block declares them. */
const WORKSPACE_BLOCK = {
  permissions: ['scene:read', 'selection'],
  workspaces: [{
    id: 'sheets',
    title: 'Cut sheets',
    entry: 'ui/sheets.html',
    icon: 'ui/icons/sheets.svg',
    commands: [{ id: 'fit', title: 'Fit the sheets to the workspace', icon: 'ui/icons/fit.svg', shortcut: 'mod+shift+f' }],
  }],
  commands: [{ id: 'nest', title: 'Nest parts', icon: 'ui/icons/nest.svg', shortcut: 'np', run: { workspace: 'sheets', args: { action: 'nest' } } }],
};

/** The page of the workspace and everything it loads. */
function writeUi(): void {
  write('ui/sheets.html', '<!doctype html>\n<link rel="stylesheet" href="sheets.css">\n<script src="sheets.js"></script>\n');
  write('ui/sheets.css', 'body { margin: 0; }\n');
  write('ui/sheets.js', "document.body.textContent = 'Sheets';\n");
  write('ui/icons/sheets.svg', SVG);
  write('ui/icons/fit.svg', SVG);
  write('ui/icons/nest.svg', SVG);
  write('ui/fonts/plex.woff2', 'wOF2');
  write('ui/templates/new.nest.json', '{ "sheets": [] }\n');
}

/** The project with the workspace declared and its `ui/` folder written. */
function writeWorkspace(edit: (block: Record<string, any>) => void = () => {}): void {
  writeUi();
  editPackage((block) => {
    Object.assign(block, structuredClone(WORKSPACE_BLOCK));
    edit(block);
  });
}

describe('ui/: pack ships a package\'s workspaces (workspace-panels-plan WP 5.1, check 10)', () => {
  it('packs a package with one workspace: ui/ ships whole, and the manifest has the workspace, the command and the permissions', async () => {
    writeWorkspace();
    const { manifest, files, zip, warnings } = await pack();
    expect(manifest.files).toEqual([...SHIPPED, ...UI].sort());
    for (const rel of UI) {
      expect(Buffer.from(files[rel]).equals(fs.readFileSync(at(rel))), rel).toBe(true);
    }
    expect(Object.keys(await unzip(zip)).filter((rel) => rel.startsWith('ui/')).sort()).toEqual(UI);
    expect(manifest.permissions).toEqual(['scene:read', 'selection']);
    // As written and checked, the slot filled in.
    expect(manifest.workspaces).toEqual([{ ...WORKSPACE_BLOCK.workspaces[0], slot: 'split' }]);
    expect(manifest.commands).toEqual(WORKSPACE_BLOCK.commands);
    expect(Object.keys(manifest).slice(-4)).toEqual(['permissions', 'workspaces', 'commands', 'files']);
    // The hub's schema knows two kinds of contents; readers find workspaces by the list.
    expect(manifest.contents).toEqual(['features', 'parts']);
    expect(PackageLayout.contentsOf(manifest).workspaces).toEqual([{ id: 'sheets', title: 'Cut sheets' }]);
    expect(warnings.filter((w) => w.code === 'ui-unused')).toEqual([]);
    // A page's script is no module of the package: the entry re-exports nothing of it.
    expect(Buffer.from(files['index.js']).toString()).not.toContain('ui/');
  });

  it('ships nothing of data/, the folders the package keeps its files in (workspace-improvements-plan D1)', async () => {
    writeWorkspace();
    // The open package's own project folder, another package's, and a stray file: pack ships only its folders.
    write('data/@acme/kit/quotes/desk.json', '{ "total": 42 }\n');
    write('data/@acme/kit/materials.csv', 'id,density\npom,1.41\n');
    write('data/@acme/other/a.json', '{}\n');
    write('data/readme.md', '# Data\n');
    const { manifest, files, zip } = await pack();
    expect(manifest.files).toEqual([...SHIPPED, ...UI].sort());
    expect(Object.keys(files).filter((rel) => rel.startsWith('data/'))).toEqual([]);
    expect(Object.keys(await unzip(zip)).filter((rel) => rel.startsWith('data/'))).toEqual([]);
  });

  it('reads no unit off a page\'s script: fileUnits is for the models', async () => {
    const before = (await pack()).manifest.fileUnits;
    writeWorkspace();
    write('ui/sheets.js', "import { unit } from 'fluidcad/core';\nunit('cm');\n");
    expect((await pack()).manifest.fileUnits).toEqual(before);
  });

  it('carries a workspace\'s rail button and a command\'s toolbar group into the manifest', async () => {
    writeWorkspace((block) => {
      block.workspaces[0].rail = true;
      block.commands[0].toolbar = 'sheet-metal';
    });
    const { manifest } = await pack();
    expect(manifest.workspaces?.[0]).toMatchObject({ id: 'sheets', icon: 'ui/icons/sheets.svg', rail: true });
    expect(manifest.commands?.[0]).toMatchObject({ id: 'nest', icon: 'ui/icons/nest.svg', toolbar: 'sheet-metal', run: { workspace: 'sheets', args: { action: 'nest' } } });

    writeWorkspace((block) => {
      block.workspaces[0].rail = true;
      delete block.workspaces[0].icon;
    });
    const error = await refused();
    expect(error.code).toBe('bad-config');
    expect(error.message).toBe('fluidcad.json has a "package" whose workspace "sheets" asks for a button in the side rail ("rail") without an "icon" to show there. Fix it, then try again.');
  });

  it('carries a title bar button\'s pick into the manifest, and refuses one that does not hold together (WP 5.10)', async () => {
    const pick = { kinds: ['part', 'assembly'], multiple: true, quantities: true, hint: 'The parts to nest' };
    writeWorkspace((block) => {
      block.workspaces[0].commands[0].pick = pick;
    });
    const { manifest } = await pack();
    expect(manifest.workspaces?.[0].commands?.[0]).toEqual({ ...WORKSPACE_BLOCK.workspaces[0].commands[0], pick });

    writeWorkspace((block) => {
      block.workspaces[0].commands[0].pick = { kinds: ['sketch'] };
    });
    const error = await refused();
    expect(error.code).toBe('bad-config');
    expect(error.message).toBe('fluidcad.json has a "package" whose workspace "sheets" has a button "fit" whose "pick" has "kinds" that is a list of: part, assembly, not empty. Fix it, then try again.');
  });

  it('writes the workspace API it packs against (workspaceApi) for a package with workspaces only, before the keys it versions', async () => {
    expect((await pack()).manifest).not.toHaveProperty('workspaceApi');
    writeWorkspace();
    const { manifest } = await pack();
    expect(manifest.workspaceApi).toBe(WORKSPACE_API_VERSION);
    expect(Object.keys(manifest).slice(-5)).toEqual(['workspaceApi', 'permissions', 'workspaces', 'commands', 'files']);

    // Commands that open no workspace version nothing of a frame.
    writeWorkspace((block) => {
      delete block.workspaces;
      delete block.permissions;
      block.commands = [{ id: 'dxf', title: 'Export sheets', icon: 'ui/icons/nest.svg', run: { output: 'flat-pattern' } }];
    });
    const commandsOnly = (await pack()).manifest;
    expect(commandsOnly.commands).toHaveLength(1);
    expect(commandsOnly).not.toHaveProperty('workspaceApi');
  });

  it('packs a package that holds a workspace and nothing else: its page, and an entry that exports nothing', async () => {
    for (const folder of ['features', 'parts', 'assemblies', 'docs']) {
      fs.rmSync(at(folder), { recursive: true, force: true });
    }
    writeWorkspace();
    const { manifest, files, warnings } = await pack();
    expect(manifest.features).toEqual([]);
    expect(manifest.parts).toEqual([]);
    expect(manifest).not.toHaveProperty('providers');
    expect(manifest.workspaces).toHaveLength(1);
    expect(manifest.workspaceApi).toBe(WORKSPACE_API_VERSION);
    expect(manifest.files.filter((rel) => !rel.startsWith('ui/'))).toEqual(['LICENSE', 'README.md', 'fluidcad.json', 'index.js']);
    expect(manifest.files.filter((rel) => rel.startsWith('ui/'))).toEqual(UI);
    expect(Buffer.from(files['index.js']).toString()).not.toContain('export {');
    expect(warnings).toEqual([]);
  });

  it('refuses a package with workspaces a minEngine older than the first FluidCAD that shows workspaces (WORKSPACE_API_SINCE), before evaluating anything', async () => {
    const packOn = (fluidcadVersion: string, engine?: PackEngine) =>
      quietly(() => packPackage({ projectPath: ws, fluidcadVersion, ...(engine ? { engine } : {}) }));
    writeWorkspace((block) => {
      block.minEngine = '0.1.0';
    });
    const scans = vi.fn();
    const error = await packOn('9.0.0', { describeMissingEngine: () => null, scanFeaturesInFile: scans, scanPartsInFile: scans }).then(() => null, (err) => err);
    expect(error).toBeInstanceOf(PackageBuildError);
    expect(error.message).toBe(
      `@acme/kit can't declare minEngine 0.1.0: its package block declares the workspace 'sheets', and FluidCAD ${WORKSPACE_API_SINCE} is the first ` +
        `to show workspaces. Set "minEngine" in the package block to ${WORKSPACE_API_SINCE} or later, then try again.`,
    );
    expect(scans).not.toHaveBeenCalled();

    writeWorkspace((block) => {
      block.minEngine = WORKSPACE_API_SINCE;
    });
    expect((await packOn('9.0.0')).manifest.minEngine).toBe(WORKSPACE_API_SINCE);

    // The same minEngine without workspaces is the package's own business.
    const config = readConfig();
    config.package = { name: config.package.name, version: config.package.version, minEngine: '0.1.0' };
    write('fluidcad.json', JSON.stringify(config, null, 2) + '\n');
    expect((await packOn('9.0.0')).manifest.minEngine).toBe('0.1.0');
  });

  it('takes the packing engine as the floor when it is older than WORKSPACE_API_SINCE: the oldest known to show the workspaces', async () => {
    writeWorkspace((block) => {
      block.minEngine = SDK_SINCE;
    });
    expect(await refusal()).toBe(
      `@acme/kit can't declare minEngine ${SDK_SINCE}: its package block declares the workspace 'sheets', and FluidCAD 0.0.46 is the first ` +
        'to show workspaces. Set "minEngine" in the package block to 0.0.46 or later, then try again.',
    );
    writeWorkspace((block) => {
      block.minEngine = '0.0.46';
    });
    expect((await pack()).manifest.minEngine).toBe('0.0.46');
  });

  it('refuses a minEngine older than the first FluidCAD that reads what the block declares for its workspaces (WORKSPACE_DECLARATION_SINCE), naming it', async () => {
    const packOn = (fluidcadVersion: string) => quietly(() => packPackage({ projectPath: ws, fluidcadVersion }));
    const refusedOn = async (fluidcadVersion: string): Promise<string> => {
      const error = await packOn(fluidcadVersion).then(() => null, (err) => err);
      expect(error).toBeInstanceOf(PackageBuildError);
      return error.message;
    };
    const cases: [since: string, says: string, declare: (block: Record<string, any>) => void][] = [
      [WORKSPACE_DECLARATION_SINCE.files, "asks for the permission 'files', and FluidCAD 0.3.0 is the first to grant it", (block) => {
        block.permissions.push('files');
      }],
      [WORKSPACE_DECLARATION_SINCE.followsProject, "has the workspace 'sheets' follow the project (\"follows\": \"project\"), and FluidCAD 0.3.0 is the first to keep it open across models", (block) => {
        block.workspaces[0].follows = 'project';
      }],
      [WORKSPACE_DECLARATION_SINCE.hiddenButton, "starts the button 'fit' of the workspace 'sheets' hidden (\"hidden\": true), and FluidCAD 0.3.0 is the first to hide one", (block) => {
        block.workspaces[0].commands[0].hidden = true;
      }],
    ];
    for (const [since, says, declare] of cases) {
      // The first that shows workspaces, and one older still: the version to set is the one that meets both.
      for (const minEngine of [WORKSPACE_API_SINCE, '0.1.0']) {
        writeWorkspace((block) => {
          block.minEngine = minEngine;
          declare(block);
        });
        expect(await refusedOn('9.0.0')).toBe(
          `@acme/kit can't declare minEngine ${minEngine}: its package block ${says}. Set "minEngine" in the package block to ${since} or later, then try again.`,
        );
      }
      writeWorkspace((block) => {
        block.minEngine = since;
        declare(block);
      });
      expect((await packOn('9.0.0')).manifest.minEngine).toBe(since);
    }

    // A key that says the default asks nothing of an engine.
    writeWorkspace((block) => {
      block.minEngine = WORKSPACE_API_SINCE;
      block.workspaces[0].follows = 'model';
      block.workspaces[0].commands[0].hidden = false;
    });
    expect((await packOn('9.0.0')).manifest.minEngine).toBe(WORKSPACE_API_SINCE);
  });

  it('writes each of the three keys only when it holds something', async () => {
    writeWorkspace((block) => {
      delete block.permissions;
      delete block.commands;
    });
    const { manifest } = await pack();
    expect(manifest.workspaces).toHaveLength(1);
    expect(manifest).not.toHaveProperty('permissions');
    expect(manifest).not.toHaveProperty('commands');
  });

  it('packs a package with no ui/ to the same bytes as before workspaces: the tree hash of the untouched packer', async () => {
    // The fixture's hash as the packer gave it before it knew `ui/`. A
    // change to the fixture or to the manifest's format moves it: compute
    // it again then, on a tree without that change's workspaces.
    const { files, manifest } = await pack();
    expect(TreeHash.ofFiles(files)).toBe('sha256-nsQVZq23vWtciwIq6rQpi8IZL4pUpPyHQMWY8XRh1gA=');
    for (const key of ['workspaceApi', 'permissions', 'workspaces', 'commands']) {
      expect(manifest).not.toHaveProperty(key);
    }
    expect(PackageLayout.contentsOf(manifest).workspaces).toEqual([]);
  });

  it('packs the same bytes once the workspace and ui/ are gone again, and a tree with them to the same bytes twice', async () => {
    const before = await pack();
    const config = fs.readFileSync(at('fluidcad.json'));
    writeWorkspace();
    const first = await packAt('2026-12-16T12:00:00.000Z');
    const second = await packAt('2030-01-01T00:00:00.000Z');
    expect(Buffer.from(first.zip).equals(before.zip)).toBe(false);
    expect(Buffer.from(second.zip).equals(first.zip)).toBe(true);

    fs.rmSync(at('ui'), { recursive: true });
    fs.writeFileSync(at('fluidcad.json'), config);
    const after = await pack();
    expect(Buffer.from(after.zip).equals(before.zip)).toBe(true);
  });

  it('warns about a ui/ folder no workspace is declared for, and leaves it out', async () => {
    const before = await pack();
    writeUi();
    const { manifest, zip, warnings } = await pack();
    expect(warnings.filter((w) => w.code === 'ui-unused')).toEqual([{
      code: 'ui-unused',
      file: 'ui',
      message: 'ui/ holds 8 files, but the package block declares no workspace: ui/ was left out. ' +
        'Declare the workspace under "workspaces" in the package block, or remove the folder.',
    }]);
    expect(manifest.files).toEqual(SHIPPED);
    expect(Buffer.from(zip).equals(before.zip)).toBe(true);
  });

  it('skips dot-entries in ui/, as in the three folders', async () => {
    writeWorkspace();
    write('ui/.DS_Store', 'junk');
    write('ui/.cache/old.exe', 'MZ');
    expect((await pack()).manifest.files.filter((f) => f.startsWith('ui/'))).toEqual(UI);
  });

  it('packs an archive PackageArchive.inspect accepts, and refuses one whose manifest names a page the archive lacks', async () => {
    const { PackageArchive } = await import('../../src/packages/package-archive.ts');
    writeWorkspace();
    const { zip, files, manifest } = await pack();
    const root = path.join(scratch, 'inspect-root');
    fs.mkdirSync(root, { recursive: true });
    const inspection = await PackageArchive.inspect(zip, { root, engineVersion: '0.0.46' });
    try {
      expect(inspection.integrity).toBe(TreeHash.ofFiles(files));
      expect(inspection.manifest.workspaces).toEqual(manifest.workspaces);
    } finally {
      PackageArchive.discard(inspection.token);
    }

    const repack = async (edit: (m: Record<string, any>) => void, drop: string[] = []) => {
      const edited = JSON.parse(Buffer.from(files['manifest.json']).toString());
      edit(edited);
      edited.files = edited.files.filter((file: string) => !drop.includes(file));
      const archive = new JSZip();
      for (const [rel, bytes] of Object.entries(files)) {
        if (!drop.includes(rel)) {
          archive.file(rel, rel === 'manifest.json' ? JSON.stringify(edited) : bytes);
        }
      }
      return archive.generateAsync({ type: 'nodebuffer' });
    };
    await expect(PackageArchive.inspect(await repack(() => {}, ['ui/sheets.html']), { root, engineVersion: '0.0.46' })).rejects.toMatchObject({
      code: 'bad-manifest',
      message: "@acme/kit's manifest.json is malformed: the workspace 'sheets' declares the entry ui/sheets.html, which the package doesn't ship.",
    });
    await expect(PackageArchive.inspect(await repack(() => {}, ['ui/icons/nest.svg']), { root, engineVersion: '0.0.46' })).rejects.toMatchObject({
      code: 'bad-manifest',
      message: "@acme/kit's manifest.json is malformed: the command 'nest' declares the icon ui/icons/nest.svg, which the package doesn't ship.",
    });
    await expect(PackageArchive.inspect(await repack((m) => { m.workspaces = { sheets: {} }; }), { root, engineVersion: '0.0.46' })).rejects.toMatchObject({
      code: 'bad-manifest',
      message: '@acme/kit\'s manifest.json is malformed: its "workspaces" is not a list.',
    });
  });
});

describe('pack ships a package\'s kinds of document (workspace-panels-plan WP 4.3)', () => {
  /** A nesting job, data about a model opened beside it, with a template; and a report, code about no model, in the model's place. */
  function writeDocuments(edit: (block: Record<string, any>) => void = () => {}): void {
    writeWorkspace((block) => {
      block.workspaces.push({ id: 'report', title: 'Cut report', entry: 'ui/sheets.html', slot: 'full' });
      block.documents = [
        { id: 'job', suffix: '.nest.json', title: 'Nesting job', workspace: 'sheets', subject: 'field', template: 'ui/templates/new.nest.json' },
        { id: 'report', suffix: '.report.js', title: 'Cut report', workspace: 'report' },
      ];
      edit(block);
    });
  }

  it('writes the documents into the manifest as checked, the subject filled in, and lists them in the contents', async () => {
    writeDocuments();
    const { manifest } = await pack();
    expect(manifest.documents).toEqual([
      { id: 'job', suffix: '.nest.json', title: 'Nesting job', workspace: 'sheets', subject: 'field', template: 'ui/templates/new.nest.json' },
      { id: 'report', suffix: '.report.js', title: 'Cut report', workspace: 'report', subject: 'none' },
    ]);
    expect(Object.keys(manifest).slice(-5)).toEqual(['permissions', 'workspaces', 'commands', 'documents', 'files']);
    expect(PackageLayout.contentsOf(manifest).documents).toEqual([
      { id: 'job', suffix: '.nest.json', title: 'Nesting job' },
      { id: 'report', suffix: '.report.js', title: 'Cut report' },
    ]);
    expect(manifest.files).toContain('ui/templates/new.nest.json');
  });

  it('writes no documents for a package that declares none', async () => {
    writeWorkspace();
    const { manifest } = await pack();
    expect('documents' in manifest).toBe(false);
    expect('documents' in PackageLayout.contentsOf(manifest)).toBe(false);
  });

  it('refuses a document on FluidCAD\'s own suffix, naming the kind, before evaluating anything', async () => {
    writeDocuments((block) => { block.documents[1].suffix = '.part.js'; });
    const error = await refused();
    expect(error.code).toBe('bad-config');
    expect(error.message).toBe('fluidcad.json has a "package" whose document "report" has the "suffix" ".part.js", which is FluidCAD\'s own file kind "part" (Part): choose another word. Fix it, then try again.');
  });

  it('refuses a template that is not in ui/', async () => {
    writeDocuments();
    fs.rmSync(at('ui/templates/new.nest.json'));
    expect(await refusal()).toBe('The document "job" names the template ui/templates/new.nest.json, which doesn\'t exist in the project.');
  });
});

describe('what pack refuses in ui/ and in the block\'s workspaces', () => {
  it('a declaration the block\'s reader refuses: bad-config, with the sentence naming the workspace', async () => {
    writeWorkspace((block) => { delete block.workspaces[0].entry; });
    const error = await refused();
    expect(error.code).toBe('bad-config');
    expect(error.message).toBe('fluidcad.json has a "package" whose workspace "sheets" has no "entry". Fix it, then try again.');
  });

  it('an entry that is missing from ui/, naming the workspace and the path', async () => {
    writeWorkspace();
    fs.rmSync(at('ui/sheets.html'));
    const error = await refused();
    expect(error.code).toBe('refused');
    expect(error.message).toBe('The workspace "sheets" names the entry ui/sheets.html, which doesn\'t exist in the project.');
  });

  it('a missing icon of a button or of a command, and an entry that is a folder', async () => {
    writeWorkspace();
    fs.rmSync(at('ui/icons/fit.svg'));
    expect(await refusal()).toBe('The workspace "sheets"\'s button "fit" names the icon ui/icons/fit.svg, which doesn\'t exist in the project.');
    write('ui/icons/fit.svg', SVG);
    fs.rmSync(at('ui/icons/nest.svg'));
    expect(await refusal()).toBe('The command "nest" names the icon ui/icons/nest.svg, which doesn\'t exist in the project.');
    write('ui/icons/nest.svg', SVG);
    fs.rmSync(at('ui/sheets.html'));
    fs.mkdirSync(at('ui/sheets.html'));
    expect(await refusal()).toBe('The workspace "sheets" names the entry ui/sheets.html, which is not a file.');
  });

  it('an entry outside ui/: by its path in the block, and through a link on disk', async () => {
    writeWorkspace((block) => { block.workspaces[0].entry = 'parts/sheets.html'; });
    const written = await refused();
    expect(written.code).toBe('bad-config');
    expect(written.message).toContain('whose workspace "sheets" has an "entry" "parts/sheets.html" that is not a path under ui/');

    writeWorkspace();
    write('pages/sheets.html', '<!doctype html>\n');
    fs.rmSync(at('ui/sheets.html'));
    fs.symlinkSync(at('pages/sheets.html'), at('ui/sheets.html'));
    const linked = await refused();
    expect(linked.code).toBe('refused');
    expect(linked.message).toBe('The workspace "sheets" names the entry ui/sheets.html, which leads outside ui/: a workspace\'s files live in ui/.');
  });

  it('a file of a type a page cannot load: ui-file', async () => {
    writeWorkspace();
    write('ui/tools/nest.exe', 'MZ');
    const error = await refused();
    expect(error.code).toBe('ui-file');
    expect(error.message).toBe(PackageLayout.describeUiFile('ui/tools/nest.exe'));
    expect(error.message).toContain('ui/tools/nest.exe can\'t ship');
  });

  it('anything named _fluidcad in ui/, a folder or a file, in any case: ui-file, the name being FluidCAD\'s', async () => {
    writeWorkspace();
    write('ui/_fluidcad/workspace-kit.css', 'body { margin: 0; }\n');
    const folder = await refused();
    expect(folder.code).toBe('ui-file');
    expect(folder.message).toBe(PackageLayout.describeUiReserved('ui/_fluidcad'));
    expect(folder.message).toBe('ui/_fluidcad can\'t ship: ui/_fluidcad is FluidCAD\'s, where every workspace\'s page finds the files FluidCAD lends it (its stylesheet, ui/_fluidcad/workspace-kit.css). Rename it.');

    fs.rmSync(at('ui/_fluidcad'), { recursive: true });
    write('ui/_FluidCAD', 'x');
    const file = await refused();
    expect(file.code).toBe('ui-file');
    expect(file.message).toBe(PackageLayout.describeUiReserved('ui/_FluidCAD'));

    // Deeper down, the name is the package's own.
    fs.rmSync(at('ui/_FluidCAD'));
    write('ui/lib/_fluidcad/theme.css', 'p { margin: 0; }\n');
    const { manifest } = await pack();
    expect(manifest.files).toContain('ui/lib/_fluidcad/theme.css');
  });

  it('a page or an icon named under ui/_fluidcad/: bad-config, before the folder is read', async () => {
    writeWorkspace((block) => { block.workspaces[0].entry = 'ui/_fluidcad/sheets.html'; });
    const entry = await refused();
    expect(entry.code).toBe('bad-config');
    expect(entry.message).toBe('fluidcad.json has a "package" whose workspace "sheets" has an "entry" "ui/_fluidcad/sheets.html" under ui/_fluidcad/, a name that is FluidCAD\'s. Fix it, then try again.');

    writeWorkspace((block) => { block.commands[0].icon = 'ui/_fluidcad/nest.svg'; });
    const icon = await refused();
    expect(icon.code).toBe('bad-config');
    expect(icon.message).toContain('"ui/_fluidcad/nest.svg" under ui/_fluidcad/, a name that is FluidCAD\'s');
  });

  it('a page script that imports a Node built-in: ui-file, before the installer would refuse it', async () => {
    writeWorkspace();
    write('ui/sheets.js', "import { readFileSync } from 'fs';\ndocument.body.textContent = 'Sheets';\n");
    const error = await refused();
    expect(error.code).toBe('ui-file');
    expect(error.message).toBe('ui/sheets.js imports "fs": a workspace\'s page runs in the browser, where Node\'s modules do not exist, and the package would be refused when it is installed.');
  });

  it('a file over 4 MB: ui-too-large, naming it', async () => {
    writeWorkspace();
    write('ui/data/stock.json', 'x'.repeat(PackageLayout.UI_FILE_BYTES + 1));
    const error = await refused();
    expect(error.code).toBe('ui-too-large');
    expect(error.message).toMatch(/^ui\/data\/stock\.json is 4\.1 MB; a file in ui\/ can be at most 4 MB\./);
  });

  it('the folder over 16 MB, though every file is within its cap, and over 500 files: ui-too-large', async () => {
    writeWorkspace();
    for (let i = 0; i < 5; i++) {
      write(`ui/data/stock-${i}.json`, 'x'.repeat(3.5 * 1024 * 1024));
    }
    const bytes = await refused();
    expect(bytes.code).toBe('ui-too-large');
    expect(bytes.message).toBe('ui/ holds 17.6 MB; it can hold at most 16 MB.');

    fs.rmSync(at('ui/data'), { recursive: true });
    for (let i = 0; i <= PackageLayout.UI_FILES - UI.length; i++) {
      write(`ui/tiles/t${String(i).padStart(3, '0')}.svg`, SVG);
    }
    const count = await refused();
    expect(count.code).toBe('ui-too-large');
    expect(count.message).toBe('ui/ holds 501 files; it can hold at most 500.');
  });

  it('a linked file whose target lies outside the project', async () => {
    writeWorkspace();
    const outside = path.join(scratch, 'outside.css');
    fs.writeFileSync(outside, 'body {}\n');
    fs.symlinkSync(outside, at('ui/elsewhere.css'));
    expect(await refusal()).toBe('ui/elsewhere.css links to a file outside the project: a package ships only its own files.');
  });

  it('a module of the three folders that imports a file of ui/: outside-layout, as before', async () => {
    writeWorkspace();
    write('ui/shared.js', 'export const SHEET = 1;\n');
    prependToHelper("import { SHEET } from '../../ui/shared.js';");
    const error = await refused();
    expect(error.code).toBe('outside-layout');
    expect(error.message).toContain('parts/helpers/sizes.js imports ui/shared.js, which is outside features/, parts/, assemblies/ and providers/');
  });

  it('a package with a ui/ folder, no workspace declared and nothing in the module folders: no-exports', async () => {
    writeUi();
    for (const folder of ['features', 'parts']) {
      fs.rmSync(at(folder), { recursive: true });
    }
    expect((await refused()).code).toBe('no-exports');
  });
});

describe('what the parts read: pack ships their imported geometry and font files (check 8)', () => {
  const IMPORTED_STEP = path.join(FIXTURES, 'imported-step');
  const MOTOR_ASSETS = ['imports/motor.brep', 'imports/motor.colors.json', 'imports/motor.import.json'];

  /** `imports/<name>.*` as a STEP import writes them, from the fixture's spacer, under `dir` (the project by default). */
  function importStep(name: string, dir = ws): void {
    fs.mkdirSync(path.join(dir, 'imports'), { recursive: true });
    for (const suffix of ['.brep', '.colors.json', '.import.json']) {
      fs.copyFileSync(path.join(IMPORTED_STEP, `spacer${suffix}`), path.join(dir, 'imports', `${name}${suffix}`));
    }
  }

  /** A part module whose part load()s `file`. */
  function loadingPart(exportName: string, file: string): string {
    return [
      `import { part, load } from 'fluidcad/core';`,
      ``,
      `export const ${exportName} = part('${exportName}', () => {`,
      `  load(${JSON.stringify(file)});`,
      `});`,
      ``,
    ].join('\n');
  }

  /** A part module whose part extrudes the letter A in `font`. */
  function letteringPart(font: string): string {
    return [
      `import { part, sketch, text, extrude } from 'fluidcad/core';`,
      ``,
      `export const badge = part('Badge', () => {`,
      `  sketch('xy', () => {`,
      `    text('A').size(10).font(${JSON.stringify(font)});`,
      `  });`,
      `  extrude(2);`,
      `});`,
      ``,
    ].join('\n');
  }

  /** A small system `.ttf` with an 'A' to copy into the project, or null on a machine without one (the font tests skip). */
  async function systemFont(): Promise<string | null> {
    const files: string[] = await (getSystemFonts as unknown as () => Promise<string[]>)();
    const candidates = files
      .filter((file) => file.toLowerCase().endsWith('.ttf'))
      .map((file) => ({ file, size: fs.statSync(file).size }))
      .sort((a, b) => a.size - b.size || a.file.localeCompare(b.file));
    for (const { file } of candidates) {
      try {
        const opened = fontkit.openSync(file) as any;
        const font = opened.fonts?.[0] ?? opened;
        if (font.hasGlyphForCodePoint(65)) {
          return file;
        }
      } catch {
        // Not a font fontkit reads; try the next.
      }
    }
    return null;
  }

  it('ships the .brep and both sidecars a part\'s load() reads, at their project paths, and no import nothing loads', async () => {
    importStep('motor');
    importStep('spare');
    write('parts/motor.part.js', loadingPart('motor', 'motor.step'));

    const { manifest, zip } = await pack();
    const archived = await unzip(zip);

    expect(manifest.files).toEqual([...SHIPPED, ...MOTOR_ASSETS, 'parts/motor.part.js'].sort());
    for (const rel of MOTOR_ASSETS) {
      expect(archived[rel].equals(fs.readFileSync(at(rel)))).toBe(true);
    }
    expect(Object.keys(archived).filter((rel) => rel.includes('spare'))).toEqual([]);
    expect(manifest.parts.map((p) => p.exportName)).toEqual(['motor', 'spacer']);
  });

  it('ships them from an assembly whose inserted part loads them, the part a helper no folder exports', async () => {
    importStep('motor');
    write('assemblies/parts/motor.js', loadingPart('motor', 'motor.step'));
    write('assemblies/rig.assembly.js', [
      `import { assembly, insert } from 'fluidcad/core';`,
      `import { motor } from './parts/motor.js';`,
      ``,
      `export const rig = assembly('Rig', () => {`,
      `  insert(motor);`,
      `});`,
      ``,
    ].join('\n'));

    const { manifest } = await pack();

    expect(manifest.files).toEqual(expect.arrayContaining([...MOTOR_ASSETS, 'assemblies/parts/motor.js', 'assemblies/rig.assembly.js']));
    expect(manifest.parts.map((p) => `${p.kind} ${p.exportName}`)).toEqual(['assembly rig', 'part spacer']);
  });

  it('builds and ships them whatever directory the packing process runs in, and the same tree packs to the same bytes', async () => {
    importStep('motor');
    write('parts/motor.part.js', loadingPart('motor', 'motor.step'));
    // The engine would read imports/ here if the process's directory rooted it.
    const elsewhere = path.join(scratch, 'elsewhere');
    fs.mkdirSync(elsewhere);
    const cwd = process.cwd();
    process.chdir(elsewhere);
    let first: PackPackageResult;
    try {
      first = await pack();
    } finally {
      process.chdir(cwd);
    }
    const second = await pack();

    expect(first.manifest.files).toEqual(expect.arrayContaining(MOTOR_ASSETS));
    expect(Buffer.from(second.zip).equals(first.zip)).toBe(true);
  });

  it('ships them when a running engine packs (the MCP pack), as when the CLI boots one', async () => {
    importStep('motor');
    write('parts/motor.part.js', loadingPart('motor', 'motor.step'));

    const viaEngine = await quietly(() => InProcessEngine.run(ws, (engine) => packPackage({
      projectPath: ws, fluidcadVersion: '0.0.46', engine: engine.server,
    }), { linkEngine: false }));
    const booted = await pack();

    expect(viaEngine.manifest.files).toEqual(expect.arrayContaining(MOTOR_ASSETS));
    expect(Buffer.from(viaEngine.zip).equals(booted.zip)).toBe(true);
  });

  it('ships the font file a part\'s text() reads, by its project path however the part spells it, and no other font', async () => {
    const font = await systemFont();
    if (!font) {
      return; // no .ttf on this machine to copy; skip
    }
    fs.mkdirSync(at('fonts'));
    fs.copyFileSync(font, at('fonts/brand.ttf'));
    fs.copyFileSync(font, at('fonts/unused.ttf'));
    write('parts/badge.part.js', letteringPart('./fonts//brand.ttf'));

    const { manifest, zip } = await pack();
    const archived = await unzip(zip);

    expect(manifest.files).toEqual([...SHIPPED, 'fonts/brand.ttf', 'parts/badge.part.js'].sort());
    expect(archived['fonts/brand.ttf'].equals(fs.readFileSync(at('fonts/brand.ttf')))).toBe(true);
    expect(archived['fonts/unused.ttf']).toBeUndefined();
  });

  it('refuses a file a part reads from outside the project through a link, naming the module and the part', async () => {
    // (A `..` out of imports/ never builds: the kernel refuses the name, and check 4 says so first.)
    const outside = path.join(scratch, 'shared');
    importStep('motor', outside);
    fs.symlinkSync(path.join(outside, 'imports'), at('imports'), 'dir');
    write('parts/motor.part.js', loadingPart('motor', 'motor.step'));

    expect(await refusal()).toBe(
      "parts/motor.part.js: 'motor' reads imports/motor.brep, which links to a file outside the project: a package ships only its own files.",
    );
  });

  it('refuses a font file a part reads from an installed package\'s project copy, though it lies inside the project', async () => {
    const font = await systemFont();
    if (!font) {
      return; // no .ttf on this machine to copy; skip
    }
    // An installed package by location plus marker: `packages/@scope/name/<version>/manifest.json`.
    const kit = at('packages/@acme/kit/1.0.0');
    fs.mkdirSync(path.join(kit, 'fonts'), { recursive: true });
    fs.writeFileSync(path.join(kit, 'manifest.json'), JSON.stringify({ name: '@acme/kit', version: '1.0.0' }));
    fs.copyFileSync(font, path.join(kit, 'fonts', 'brand.ttf'));
    write('parts/badge.part.js', letteringPart('packages/@acme/kit/1.0.0/fonts/brand.ttf'));

    expect(await refusal()).toBe(
      "parts/badge.part.js: 'badge' reads packages/@acme/kit/1.0.0/fonts/brand.ttf, which belongs to `@acme/kit` 1.0.0: " +
        'a package ships only its own files.',
    );
  });

  it('refuses a font file a part reads from node_modules', async () => {
    const font = await systemFont();
    if (!font) {
      return; // no .ttf on this machine to copy; skip
    }
    fs.mkdirSync(at('node_modules/acme-fonts'), { recursive: true });
    fs.copyFileSync(font, at('node_modules/acme-fonts/brand.ttf'));
    write('parts/badge.part.js', letteringPart('node_modules/acme-fonts/brand.ttf'));

    expect(await refusal()).toBe(
      "parts/badge.part.js: 'badge' reads node_modules/acme-fonts/brand.ttf, which lies in node_modules: " +
        'a package ships only its own files. Copy it into the project and read the copy.',
    );
  });
});

describe('what pack warns about, and packs anyway (package-docs DOC5, DOC6)', () => {
  it('a relative link or image that leads to no shipped file, or out of the package, with its line', async () => {
    writeDocs();
    write('docs/standoff.md', [
      STANDOFF_PAGE,
      '![Gone](./images/gone.svg)',
      'Not shipped: [the demo](../demo.part.js), [the notes](../notes.txt).',
      'Out: [up](../../elsewhere.md) and [root](/etc/hosts).',
      'Fine: [spacer](../parts/spacer.part.js) and [top](#standoff).',
    ].join('\n'));
    const { manifest, warnings } = await pack();
    expect(manifest.files).toContain('docs/standoff.md');
    const links = warnings.filter((w) => w.code === 'docs-link');
    expect(links.map((w) => [w.line, w.target])).toEqual([
      [14, './images/gone.svg'],
      [15, '../demo.part.js'],
      [15, '../notes.txt'],
      [16, '../../elsewhere.md'],
      [16, '/etc/hosts'],
    ]);
    expect(links.map((w) => w.message)).toEqual([
      'docs/standoff.md:14 links to ./images/gone.svg, which leads to no file the package ships.',
      'docs/standoff.md:15 links to ../demo.part.js, which leads to no file the package ships.',
      'docs/standoff.md:15 links to ../notes.txt, which leads to no file the package ships.',
      'docs/standoff.md:16 links to ../../elsewhere.md, which leads outside the package.',
      'docs/standoff.md:16 links to /etc/hosts, which leads outside the package.',
    ]);
    expect(links.every((w) => w.file === 'docs/standoff.md')).toBe(true);
  });

  it('a link to the README warns once the README is gone', async () => {
    writeDocs();
    fs.rmSync(at('README.md'));
    const links = (await pack()).warnings.filter((w) => w.code === 'docs-link');
    expect(links.map((w) => w.target)).toEqual(['../README.md']);
  });

  it('undocumented fields, one warning per module, the fields in declaration order: and it still packs', async () => {
    // The standoff with its values' descriptions taken out, the feature's own kept.
    write('features/standoff.feature.js', fs.readFileSync(at('features/standoff.feature.js'), 'utf8')
      .replace(/\n {4}description: (?:"[^"]*"|'[^']*'),/g, ''));
    const { manifest, warnings } = await pack();
    expect(manifest.features.map((f) => f.id)).toEqual(['fastener', 'standoff']);
    const undocumented = warnings.filter((w) => w.code === 'undocumented-fields');
    expect(undocumented.map((w) => w.file)).toEqual(['features/fastener.feature.js', 'features/standoff.feature.js']);
    const standoff = undocumented[1];
    expect(standoff.fields!.map((g) => `${g.owner}.${g.name}`)).toEqual(['standoff.face', 'standoff.height', 'standoff.outer', 'standoff.hole']);
    expect(standoff.message).toBe(
      'features/standoff.feature.js: 4 fields without a description — standoff: face, height, outer, hole. Give each a `description`.',
    );
  });

  it('no undocumented-fields warning once every field says something; one that repeats its label still counts', async () => {
    // The fixture documents every value: no warning for it.
    expect((await pack()).warnings.some((w) => w.code === 'undocumented-fields' && w.file === 'features/standoff.feature.js')).toBe(false);
    // The hole's description saying only its label still counts.
    write('features/standoff.feature.js', fs.readFileSync(at('features/standoff.feature.js'), 'utf8')
      .replace(/(hole: \{\n {4}type: 'length', default: 3, min: 0, label: 'Hole diameter',\n {4}description: )"[^"]*"/, "$1'Hole diameter'"));
    const undocumented = (await pack()).warnings.filter((w) => w.code === 'undocumented-fields');
    const standoff = undocumented.find((w) => w.file === 'features/standoff.feature.js')!;
    expect(standoff.fields).toEqual([{ kind: 'value', owner: 'standoff', name: 'hole', label: 'Hole diameter', reason: 'repeats-label' }]);
    expect(standoff.message).toBe(
      'features/standoff.feature.js: 1 field without a description — standoff: hole (repeats its label). Give it a `description`.',
    );
  });
});

/** A provider that tells a fact and an output writing from it, as a package's `providers/` module defines them. */
const SHEETS_PROVIDER = [
  `import { defineProvider, defineOutput } from 'fluidcad/sdk';`,
  `import { SHEET } from './sheet-size.js';`,
  ``,
  `export const sheets = defineProvider({`,
  `  id: 'sheets',`,
  `  compute: ({ scene }) => ({ sheets: 1, size: SHEET, objects: scene.getAllSceneObjects().length }),`,
  `  fact: (scene) => scene.getAllSceneObjects().length > 0,`,
  `});`,
  ``,
  `export const stock = defineProvider({ id: 'stock', compute: () => [] });`,
  ``,
  `export const sheetsCsv = defineOutput({`,
  `  id: 'sheets-csv', title: 'Sheets as CSV', formats: ['csv'], from: sheets,`,
  `  write: (data, _options, _format, { baseName }) => ({ files: [{ fileName: baseName + '.csv', data: String(data.sheets), mime: 'text/csv' }] }),`,
  `});`,
  ``,
].join('\n');

/** The project with one provider module in providers/ and the plain helper it imports. */
function writeProviders(source = SHEETS_PROVIDER): void {
  write('providers/sheets.provider.js', source);
  write('providers/sheet-size.js', 'export const SHEET = [1000, 500];\n');
}

describe('providers/: pack evaluates a package\'s providers and outputs (workspace-panels-plan WP 5.7a, check 11)', () => {
  it('lists them in the manifest by plain id, ships the module and its helper, and leaves them out of index.js', async () => {
    writeProviders();
    const { manifest, files } = await pack();
    expect(manifest.files).toEqual([...SHIPPED, 'providers/sheet-size.js', 'providers/sheets.provider.js'].sort());
    expect(manifest.providers).toEqual([
      { id: 'sheets', exportName: 'sheets', module: 'providers/sheets.provider.js', fact: true },
      { id: 'stock', exportName: 'stock', module: 'providers/sheets.provider.js', fact: false },
    ]);
    expect(manifest.outputs).toEqual([
      { id: 'sheets-csv', exportName: 'sheetsCsv', module: 'providers/sheets.provider.js', title: 'Sheets as CSV', formats: ['csv'], from: 'sheets' },
    ]);
    expect(Buffer.from(files['index.js']).toString('utf8')).not.toContain('providers/');
    // What the engine that installs it loads, and what a reader that runs no code knows of it.
    expect(PackageLayout.providerModulesOf(manifest)).toEqual(['providers/sheets.provider.js']);
    expect(PackageLayout.providersProblem(manifest, manifest.files)).toBeNull();
    expect(PackageLayout.contentsOf(manifest)).toMatchObject({
      providers: [{ id: 'sheets', module: 'providers/sheets.provider.js', fact: true }, { id: 'stock', module: 'providers/sheets.provider.js', fact: false }],
      outputs: [{ id: 'sheets-csv', module: 'providers/sheets.provider.js', title: 'Sheets as CSV', formats: ['csv'] }],
    });
  });

  it('packs a package without providers/ to the manifest it always did: no providers or outputs key', async () => {
    const { manifest } = await pack();
    expect(manifest).not.toHaveProperty('providers');
    expect(manifest).not.toHaveProperty('outputs');
  });

  it('takes a workspace waiting on a fact one of its providers tells, by its plain id, and refuses one no provider of it tells', async () => {
    writeProviders();
    writeWorkspace((block) => { block.workspaces[0].when = 'sheets'; });
    expect((await pack()).manifest.workspaces![0].when).toBe('sheets');

    writeWorkspace((block) => { block.workspaces[0].when = 'stock'; });
    const error = await refused();
    expect(error.code).toBe('bad-config');
    expect(error.message).toBe(
      'fluidcad.json has a "package" whose workspace "sheets" has a "when" "stock" that is neither a fact FluidCAD tells (sheetMetal, mates, sectionView) '
        + 'nor a fact one of its own providers tells: the providers in its providers/ folder that tell one are sheets. Fix it, then try again.',
    );
  });

  it('refuses a provider module in another folder, and a feature module in providers/: wrong-folder', async () => {
    write('features/sheets.provider.js', SHEETS_PROVIDER);
    let error = await refused();
    expect(error.code).toBe('wrong-folder');
    expect(error.message).toBe('features/sheets.provider.js is a provider module in features/, but provider modules belong in providers/: move it there.');

    fs.rmSync(at('features/sheets.provider.js'));
    write('providers/standoff.feature.js', fs.readFileSync(at('features/standoff.feature.js'), 'utf8'));
    error = await refused();
    expect(error.code).toBe('wrong-folder');
    expect(error.message).toBe('providers/standoff.feature.js is a feature module in providers/, but feature modules belong in features/: move it there.');
  });

  it('refuses a provider module that does not evaluate, or exports neither a provider nor an output', async () => {
    writeProviders(`import { defineProvider } from 'fluidcad/sdk';\nexport const broken = defineProvider({ id: 'broken' });\n`);
    expect(await refusal()).toMatch(/^providers\/sheets\.provider\.js doesn't evaluate: /);

    writeProviders(`export const SIZE = 3;\n`);
    expect(await refusal()).toBe(
      'providers/sheets.provider.js exports no provider or output: export each provider (defineProvider) and output (defineOutput) it defines by name.',
    );
  });

  it('refuses an id that is not plain, one declared twice, and an output writing from a provider no module of providers/ exports', async () => {
    writeProviders(SHEETS_PROVIDER.replace("id: 'stock'", "id: '@acme/kit:stock'"));
    expect(await refusal()).toContain("providers/sheets.provider.js: the provider 'stock' has the id \"@acme/kit:stock\", which is not a plain id");

    writeProviders();
    write('providers/more.provider.js', `import { defineProvider } from 'fluidcad/sdk';\nexport const again = defineProvider({ id: 'sheets', compute: () => 1 });\n`);
    expect(await refusal()).toBe(
      "providers/more.provider.js and providers/sheets.provider.js both declare the provider id 'sheets': give each provider its own id.",
    );

    fs.rmSync(at('providers/more.provider.js'));
    writeProviders(SHEETS_PROVIDER.replace('export const sheets = defineProvider', 'const sheets = defineProvider'));
    expect(await refusal()).toBe(
      "providers/sheets.provider.js: the output 'sheets-csv' writes from the provider 'sheets', which no module of providers/ exports: "
        + 'export that provider from one of them, as the engine registers only what they export.',
    );
  });

  it('refuses a minEngine older than the first FluidCAD that loads providers (SDK_REVISION_SINCE[2]), naming the provider', async () => {
    // The SDK revision that added providers: a later revision's additions do not raise their floor.
    const PROVIDERS_SINCE = SDK_REVISION_SINCE[2];
    const packOn = (fluidcadVersion: string) => quietly(() => packPackage({ projectPath: ws, fluidcadVersion }));
    writeProviders();
    editPackage((block) => {
      block.minEngine = '0.1.0';
    });
    const error = await packOn('9.0.0').then(() => null, (err) => err);
    expect(error).toBeInstanceOf(PackageBuildError);
    expect(error.message).toBe(
      `@acme/kit can't declare minEngine 0.1.0: providers/sheets.provider.js exports 'sheets', a provider (defineProvider), ` +
        `which FluidCAD ${PROVIDERS_SINCE} is the first to load. Set "minEngine" in the package block to ${PROVIDERS_SINCE} or later, then try again.`,
    );
    editPackage((block) => {
      block.minEngine = PROVIDERS_SINCE;
    });
    expect((await packOn('9.0.0')).manifest.minEngine).toBe(PROVIDERS_SINCE);

    // The same minEngine without providers is the package's own business.
    fs.rmSync(at('providers'), { recursive: true });
    editPackage((block) => {
      block.minEngine = '0.1.0';
    });
    expect((await packOn('9.0.0')).manifest.minEngine).toBe('0.1.0');
  });

  it('takes the packing engine as the providers\' floor when it is older than SDK_REVISION_SINCE[2]: the oldest known to load them', async () => {
    writeProviders();
    editPackage((block) => {
      block.minEngine = SDK_SINCE;
    });
    expect(await refusal()).toBe(
      `@acme/kit can't declare minEngine ${SDK_SINCE}: providers/sheets.provider.js exports 'sheets', a provider (defineProvider), ` +
        'which FluidCAD 0.0.46 is the first to load. Set "minEngine" in the package block to 0.0.46 or later, then try again.',
    );
    editPackage((block) => {
      block.minEngine = '0.0.46';
    });
    expect((await pack()).manifest.minEngine).toBe('0.0.46');
  });

  /** The sheets module and two outputs that take input: one writing from the input alone, one from a provider as well. */
  const TAKING_INPUT = SHEETS_PROVIDER + [
    `export const cutList = defineOutput({`,
    `  id: 'cut-list', title: 'Cut list', formats: ['csv'], input: true,`,
    `  write: (_data, _options, _format, { baseName, input }) => ({ files: [{ fileName: baseName + '.csv', data: input.rows.join('\\n'), mime: 'text/csv' }] }),`,
    `});`,
    ``,
    `export const sheetsQuote = defineOutput({`,
    `  id: 'sheets-quote', title: 'Sheets quote', formats: ['json'], from: sheets, input: true,`,
    `  write: (data, _options, _format, { baseName, input }) => ({ files: [{ fileName: baseName + '.json', data: JSON.stringify({ data, input }), mime: 'application/json' }] }),`,
    `});`,
    ``,
  ].join('\n');

  it('packs an output that takes input with input: true in its entry, and without from when it writes from its input alone; the installer takes it', async () => {
    writeProviders(TAKING_INPUT);
    const { manifest } = await pack();
    expect(manifest.outputs).toEqual([
      { id: 'cut-list', exportName: 'cutList', module: 'providers/sheets.provider.js', title: 'Cut list', formats: ['csv'], input: true },
      { id: 'sheets-csv', exportName: 'sheetsCsv', module: 'providers/sheets.provider.js', title: 'Sheets as CSV', formats: ['csv'], from: 'sheets' },
      { id: 'sheets-quote', exportName: 'sheetsQuote', module: 'providers/sheets.provider.js', title: 'Sheets quote', formats: ['json'], from: 'sheets', input: true },
    ]);
    expect(PackageLayout.providersProblem(manifest, manifest.files)).toBeNull();
    // What the installer refuses in a manifest it reads: an input that is not true, and an output with neither.
    const [alone] = manifest.outputs!;
    expect(PackageLayout.providersProblem({ ...manifest, outputs: [{ ...alone, input: 'yes' }] }, manifest.files)).toBe("the output 'cut-list''s input is \"yes\", not true");
    const { input: _input, ...neither } = alone;
    expect(PackageLayout.providersProblem({ ...manifest, outputs: [neither] }, manifest.files)).toBe("the output 'cut-list' writes from undefined, which is none of the package's providers");
  });

  it('refuses a minEngine older than the first FluidCAD that loads an output that takes input (SDK_REVISION_SINCE[3]), naming the output', async () => {
    const INPUT_SINCE = SDK_REVISION_SINCE[3];
    const packOn = (fluidcadVersion: string) => quietly(() => packPackage({ projectPath: ws, fluidcadVersion }));
    writeProviders(TAKING_INPUT);
    editPackage((block) => {
      block.minEngine = SDK_REVISION_SINCE[2];
    });
    const error = await packOn('9.0.0').then(() => null, (err) => err);
    expect(error).toBeInstanceOf(PackageBuildError);
    expect(error.message).toBe(
      `@acme/kit can't declare minEngine ${SDK_REVISION_SINCE[2]}: providers/sheets.provider.js exports 'cutList', an output that takes input ` +
        `(defineOutput with input: true), which FluidCAD ${INPUT_SINCE} is the first to load. Set "minEngine" in the package block to ${INPUT_SINCE} or later, then try again.`,
    );
    editPackage((block) => {
      block.minEngine = INPUT_SINCE;
    });
    expect((await packOn('9.0.0')).manifest.minEngine).toBe(INPUT_SINCE);
    // Without it, the providers' floor holds alone.
    writeProviders();
    editPackage((block) => {
      block.minEngine = SDK_REVISION_SINCE[2];
    });
    expect((await packOn('9.0.0')).manifest.minEngine).toBe(SDK_REVISION_SINCE[2]);
  });

  it('refuses an output an engine scans with neither from nor input: true', async () => {
    writeProviders(TAKING_INPUT);
    const error = await quietly(() => InProcessEngine.run(ws, ({ server }) => {
      // An engine whose scan lost the input of the output that writes from it alone.
      const engine: PackEngine = {
        describeMissingEngine: () => server.describeMissingEngine(),
        scanFeaturesInFile: (file) => server.scanFeaturesInFile(file),
        scanPartsInFile: (file, unit, options) => server.scanPartsInFile(file, unit, options),
        getLiveBuffer: (file) => server.getLiveBuffer(file),
        scanProvidersInFile: async (file) => {
          const scan = await server.scanProvidersInFile(file);
          return scan && { ...scan, outputs: scan.outputs.map(({ input: _input, ...output }) => output) };
        },
      };
      return packPackage({ projectPath: ws, fluidcadVersion: '0.0.46', engine });
    }, { linkEngine: false })).then(() => null, (err) => err);
    expect(error).toBeInstanceOf(PackageBuildError);
    expect(error.message).toBe(
      "providers/sheets.provider.js: the output 'cut-list' writes from no provider and takes no input: "
        + 'give it from, a provider one module of providers/ exports, or input: true to write from the data a request hands it.',
    );
  });

  it('packs a package whose only modules are in providers/', async () => {
    for (const folder of ['features', 'parts']) {
      fs.rmSync(at(folder), { recursive: true });
    }
    writeProviders();
    const { manifest } = await pack();
    expect(manifest.features).toEqual([]);
    expect(manifest.parts).toEqual([]);
    expect(manifest.providers!.map((provider) => provider.id)).toEqual(['sheets', 'stock']);
  });
});
