import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ProjectPackages } from '../../src/packages/project-packages.ts';
import { PackageRoots } from '../../src/packages/package-roots.ts';
import { PackageScaffold } from '../../src/packages/package-scaffold.ts';
import { ProjectScaffold } from '../../src/project-scaffold.ts';
import { PackagePinError } from '../../src/packages/package-pins.ts';
import { PackageArchive, PackageArchiveError } from '../../src/packages/package-archive.ts';
import { ArchiveFixture } from './archive-fixture.ts';
import { LibrarySeed } from './library-seed.ts';
import { PackageProject } from './package-project.ts';

// The overview's identity (ui-packages-plan N1): whether the open project
// is itself a package, from its `fluidcad.json`. The page's Publish button
// reads it (U6), and a block that is there but broken still counts (U7).
// FLUIDCAD_PACKAGES points at a temp library so nothing reads the user's.

let tmp: string;
let project: string;
let savedLibrary: string | undefined;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-project-packages-'));
  project = path.join(tmp, 'project');
  fs.mkdirSync(project);
  savedLibrary = process.env.FLUIDCAD_PACKAGES;
  process.env.FLUIDCAD_PACKAGES = path.join(tmp, 'library');
  PackageRoots.forget();
});

afterEach(() => {
  if (savedLibrary === undefined) {
    delete process.env.FLUIDCAD_PACKAGES;
  } else {
    process.env.FLUIDCAD_PACKAGES = savedLibrary;
  }
  PackageRoots.forget();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('ProjectPackages.overview: the project as a package', () => {
  it('carries the block of a package project as its identity, with no problem', () => {
    PackageScaffold.write(project, { name: '@acme/kit', unit: null, engineVersion: '0.0.47' });

    const overview = ProjectPackages.overview(project);

    expect(overview.package).toEqual({ name: '@acme/kit', version: '1.0.0' });
    expect(overview.packageProblem).toBeUndefined();
    expect(overview.pins).toEqual([]);
  });

  it('gives a plain project null and no problem', () => {
    ProjectScaffold.write(project, { unit: null, engineVersion: '0.0.47' });

    const overview = ProjectPackages.overview(project);

    expect(overview.package).toBeNull();
    expect('packageProblem' in overview).toBe(false);
  });

  it('gives null outside a project', () => {
    const overview = ProjectPackages.overview(null);

    expect(overview.package).toBeNull();
    expect('packageProblem' in overview).toBe(false);
    expect(overview.project).toBeNull();
  });

  it('gives a block it cannot read as the problem sentence, with null identity (U7)', () => {
    fs.writeFileSync(path.join(project, 'fluidcad.json'), JSON.stringify({ engine: '0.0.47', package: { name: 'kit', version: '0.1.0' } }));

    const overview = ProjectPackages.overview(project);

    expect(overview.package).toBeNull();
    expect(overview.packageProblem).toBe('fluidcad.json has a "package" whose "name" "kit" needs your hub handle as its scope: write "@<your-handle>/kit".');
  });

  it('keeps the identity and the pins apart: a broken dependencies map leaves the block readable', () => {
    fs.writeFileSync(path.join(project, 'fluidcad.json'), JSON.stringify({ engine: '0.0.47', package: { name: '@acme/kit', version: '1.2.0' }, dependencies: 'nope' }));

    const overview = ProjectPackages.overview(project);

    expect(overview.package).toEqual({ name: '@acme/kit', version: '1.2.0' });
    expect(overview.packageProblem).toBeUndefined();
    expect(overview.pinsProblem).toBeDefined();
  });
});

// A package's kinds of document (workspace-panels-plan WP 4.3): a file of a
// suffix opens one package's workspace, so the project uses no two packages
// that open one suffix. Pinning the second is refused, naming both, before
// anything is written; installing it into the library is not.

/** A hand-made archive of `name` whose workspace opens `.job.json` files. */
function jobArchive(name: string, edit: (manifest: Record<string, any>) => void = () => {}): Promise<Buffer> {
  const files = {
    ...ArchiveFixture.defaultFiles(),
    'ui/sheets.html': '<!doctype html>\n<title>Sheets</title>\n',
    'ui/templates/job.json': '{\n  "model": ""\n}\n',
  };
  const manifest: Record<string, any> = {
    workspaces: [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html', slot: 'split' }],
    documents: [{ id: 'job', suffix: '.job.json', title: name === '@acme/kit' ? 'Nesting job' : 'Cutting job', workspace: 'sheets', subject: 'field', template: 'ui/templates/job.json' }],
    workspaceApi: 1,
  };
  edit(manifest);
  return ArchiveFixture.zip({ name, files, manifest });
}

describe('ProjectPackages: two packages that open one suffix', () => {
  let kit: PackageProject;

  beforeEach(() => {
    kit = new PackageProject('fluidcad-document-suffix-');
    kit.config(null);
  });

  afterEach(() => {
    kit.dispose();
  });

  async function refusal(promise: Promise<unknown>): Promise<PackagePinError> {
    const err = await promise.then(() => null, (caught: unknown) => caught);
    expect(err).toBeInstanceOf(PackagePinError);
    return err as PackagePinError;
  }

  it('refuses to pin a package whose suffix a pinned package opens, naming both, as a conflict, and writes nothing', async () => {
    await LibrarySeed.install(await jobArchive('@acme/kit'), { project: kit.root, pin: true });
    // Into the library it goes: no project uses it yet.
    await LibrarySeed.install(await jobArchive('@bea/nest'), { project: kit.root });
    const config = fs.readFileSync(kit.at('fluidcad.json'), 'utf8');

    const err = await refusal(ProjectPackages.useInstalled('@bea/nest', kit.root, { copy: true }));
    expect(err.code).toBe('document-suffix');
    expect(err.conflict).toBe(true);
    expect(err.message).toBe('@bea/nest opens .job.json files (Cutting job), and @acme/kit, which this project uses, already opens them (Nesting job). '
      + 'A file can open only one package\'s workspace, so @bea/nest was not added to the project. Remove @acme/kit from the project first to use @bea/nest here.');
    expect(fs.readFileSync(kit.at('fluidcad.json'), 'utf8')).toBe(config);
    expect(fs.existsSync(kit.at('packages/@bea/nest'))).toBe(false);

    // Installed and pinned in one go: refused before the install.
    const other = await jobArchive('@bea/nest', (manifest) => { manifest.version = '0.2.0'; });
    const pinned = await refusal(LibrarySeed.install(other, { project: kit.root, pin: true }));
    expect(pinned.code).toBe('document-suffix');
    expect(fs.readFileSync(kit.at('fluidcad.json'), 'utf8')).toBe(config);
  });

  it('pins a package of another suffix, and the same package again', async () => {
    await LibrarySeed.install(await jobArchive('@acme/kit'), { project: kit.root, pin: true });
    await LibrarySeed.install(await jobArchive('@bea/nest', (manifest) => { manifest.documents[0].suffix = '.cut.json'; }), { project: kit.root });
    await expect(ProjectPackages.useInstalled('@bea/nest', kit.root)).resolves.toMatchObject({ pin: 'pinned' });
    await expect(ProjectPackages.useInstalled('@acme/kit', kit.root)).resolves.toMatchObject({ pin: 'unchanged' });
  });

  it('refuses an archive that takes FluidCAD\'s own suffix as a bad manifest, naming the suffix and the kind', async () => {
    const zip = await jobArchive('@bea/nest', (manifest) => { manifest.documents[0].suffix = '.fluid.js'; });
    const err = await PackageArchive.inspect(zip, { root: PackageRoots.rootFor('library', null), engineVersion: ArchiveFixture.ENGINE })
      .then(() => null, (caught: unknown) => caught as PackageArchiveError);
    expect(err).toBeInstanceOf(PackageArchiveError);
    expect(err?.code).toBe('bad-manifest');
    expect(err?.message).toBe('@bea/nest\'s manifest.json is malformed: the document \'job\' takes the suffix .fluid.js, which is FluidCAD\'s own file kind "part" (Part).');
  });
});
