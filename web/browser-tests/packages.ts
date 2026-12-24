import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import { renamedFont } from '../../lib/tests/helpers/font-files.ts';
import { TreeHash } from '../../server/src/packages/tree-hash.ts';
import type { Files } from './engine.ts';

const REPO = path.join(import.meta.dirname, '../..');
const FIXTURES = path.join(REPO, 'server/tests/fixtures');

/** A package as `fluidcad pack` made it. */
export interface PackedPackage {
  name: string;
  version: string;
  integrity: string;
  zip: Buffer;
  /** What it is unpacked, by path in the package. */
  files: Record<string, Uint8Array>;
}

/** Real packages for the tests: the repository's own projects of one, packed by the command an author runs. */
export class Packages {
  /** The font a part of the kit is set in, which it ships and no machine has. */
  static readonly BRAND = 'Homestead1 Mono';

  /**
   * `@acme/kit`: features with pictures and one of raw OpenCascade, parts
   * with a parameter, an imported STEP file and a font of its own, one that
   * reads what the project hands it, and an assembly of them.
   */
  static kit(version = '0.1.0', edit: (files: Files) => void = () => {}): Promise<PackedPackage> {
    const files = Packages.folder('conformance-project');
    Packages.setVersion(files, version);
    Object.assign(files, {
      'parts/motor.part.js': "import { load, part } from 'fluidcad/core';\n\nexport const motor = part('Motor', () => {\n  load('motor.step');\n});\n",
      'parts/badge.part.js': Packages.lettered('Badge', "'fonts/brand.ttf'"),
      'parts/plaque.part.js': Packages.lettered('Plaque', "param('Font', '', 'text')", ", { from: 'project' }"),
      'fonts/brand.ttf': renamedFont('LiberationMono-Regular.ttf', 'Homestead1'),
    });
    for (const suffix of ['brep', 'colors.json', 'import.json']) {
      files[`imports/motor.${suffix}`] = fs.readFileSync(path.join(FIXTURES, `imported-step/spacer.${suffix}`));
    }
    edit(files);
    return Packages.pack(files);
  }

  /** `@acme/generated`: a generated part and a generated assembly. */
  static generated(): Promise<PackedPackage> {
    return Packages.pack(Packages.folder('generated-project'));
  }

  /** `@acme/parts-summary`: a question about any model, and the file written from its answer. */
  static summary(): Promise<PackedPackage> {
    return Packages.pack(Packages.folder('parts-summary-project'));
  }

  /** A package nobody could pack, as if someone had put it in the project by hand: its hash is right. */
  static byHand(name: string, files: Record<string, string>): PackedPackage {
    const manifest = {
      manifestVersion: 1, name, version: '1.0.0', description: '', engine: '0.3.0', minEngine: '0.0.46', sdkVersion: 1,
      unit: 'mm', fileUnits: {}, contents: [] as string[], features: [] as object[], parts: [] as object[], files: Object.keys(files).sort(),
    };
    const all = Object.fromEntries(Object.entries({ ...files, 'manifest.json': JSON.stringify(manifest, null, 2) })
      .map(([file, text]) => [file, new Uint8Array(Buffer.from(text))]));
    return { name, version: '1.0.0', integrity: TreeHash.ofFiles(all), zip: Buffer.alloc(0), files: all };
  }

  /** `packed` as it is in a project it was installed into. */
  static installed(packed: PackedPackage): Files {
    return Object.fromEntries(Object.entries(packed.files).map(([file, bytes]) => [`packages/${packed.name}/${packed.version}/${file}`, bytes]));
  }

  /** The pins of `packed`, as `fluidcad.json` holds them. */
  static pins(...packed: PackedPackage[]): Record<string, { version: string; integrity: string }> {
    return Object.fromEntries(packed.map(({ name, version, integrity }) => [name, { version, integrity }]));
  }

  private static async pack(files: Files): Promise<PackedPackage> {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-pack-'));
    try {
      for (const [file, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(scratch, 'project', file)), { recursive: true });
        fs.writeFileSync(path.join(scratch, 'project', file), content);
      }
      const { stdout } = await promisify(execFile)(process.execPath, [
        path.join(REPO, 'bin/fluidcad.js'), 'pack', '--json', '--project', path.join(scratch, 'project'), '-o', path.join(scratch, 'packed.fluidpkg'),
      ], { env: { ...process.env, HOME: scratch, FLUIDCAD_HOME: path.join(scratch, 'home'), FLUIDCAD_HUB_URL: 'http://127.0.0.1:9' } });
      const { name, version, savedTo } = JSON.parse(stdout);
      return await Packages.read(name, version, fs.readFileSync(savedTo));
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }

  private static async read(name: string, version: string, zip: Buffer): Promise<PackedPackage> {
    const entries = Object.values((await JSZip.loadAsync(zip)).files).filter(({ dir }) => !dir);
    const files = Object.fromEntries(await Promise.all(entries.map(async (entry) => [entry.name, await entry.async('uint8array')])));
    return { name, version, integrity: TreeHash.ofFiles(files), zip, files };
  }

  private static folder(name: string): Files {
    const folder = path.join(FIXTURES, name);
    return Object.fromEntries(fs.readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((file) => fs.statSync(path.join(folder, file)).isFile())
      .map((file) => [file.replaceAll(path.sep, '/'), new Uint8Array(fs.readFileSync(path.join(folder, file)))]));
  }

  private static setVersion(files: Files, version: string): void {
    const config = JSON.parse(Buffer.from(files['fluidcad.json']).toString());
    config.package.version = version;
    files['fluidcad.json'] = JSON.stringify(config);
  }

  private static lettered(name: string, font: string, options = ''): string {
    return `import { extrude, param, part, sketch, text } from 'fluidcad/core';

export const ${name.toLowerCase()} = part('${name}', () => {
  const font = ${font};
  sketch('xy', () => {
    text('ACME').size(8).font(font${options});
  });
  extrude(1);
});
`;
  }
}
