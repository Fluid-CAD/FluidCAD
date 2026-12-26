import { Bytes } from '../bytes.ts';
import { BlockedImports } from '../host/blocked-imports.ts';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'path';
import JSZip from 'jszip';
import { normalizePath } from '../normalize-path.ts';
import { isScriptPath, readDeclaredUnit } from '../file-unit.ts';
import { RenderAssets } from '../files/render-assets.ts';
import { statOf } from '../files/stat-of.ts';
import {
  readProjectConfig,
  type LengthUnit,
  type PackageInfo,
  type ProjectConfig,
} from '../project-config.ts';
import { FluidCadServer } from '../fluidcad-server/index.ts';
import { FeatureModules } from '../feature-catalog/walk.ts';
import type { FeatureScanResult } from '../feature-catalog/scan.ts';
import type { CatalogConfiguration, GeneratedEntryFields, PartScanResult } from '../part-catalog/scan.ts';
import type { ProviderScanResult } from './provider-scan.ts';
import { FeatureDocs, GeneratedSchemas, listFeatureAssets, type DocGap, type FeatureMetaSnapshot } from '../../../lib/dist/index.js';
import { platform } from '../../../lib/dist/platform/index.js';
import { WORKSPACE_API_SINCE, WORKSPACE_API_VERSION, WORKSPACE_DECLARATION_SINCE, SDK_REVISION_SINCE, SDK_SINCE, SDK_VERSION } from '../../../lib/dist/sdk/version.js';
import { GeneratedAssets } from '../part-catalog/generated.ts';
import { DocLinks } from './doc-links.ts';
import { EsbuildPlugins } from './esbuild-plugins.ts';
import { InProcessEngine } from './in-process-engine.ts';
import { ModuleClosure } from './module-closure.ts';
import { PackageAuthoring } from './package-authoring.ts';
import { PackageContributions, type PackageContributionSet } from './package-contributions.ts';
import {
  PackageLayout,
  type PackageManifest,
  type PackageManifestFeature,
  type PackageManifestOutput,
  type PackageManifestPart,
  type PackageManifestProvider,
} from './package-manifest.ts';
import { Semver } from './semver.ts';

/**
 * The slice of an engine the packer evaluates a package's exports with.
 * `FluidCadServer` is one: the open project's running engine packs
 * through it (`POST /api/pack`), and the CLI boots an
 * {@link InProcessEngine} for it.
 */
export interface PackEngine {
  /** Why nothing can be evaluated (no `init.js`), or null. */
  describeMissingEngine(): string | null;
  scanFeaturesInFile(filePath: string): Promise<FeatureScanResult | null>;
  /** `options.renderGenerated`: build generated definitions too, as the pack's build check needs (`ScanOptions`). */
  scanPartsInFile(filePath: string, projectUnit?: LengthUnit, options?: { renderGenerated?: boolean }): Promise<PartScanResult | null>;
  /** An editor buffer overlaying a file: the engine evaluates it instead of the disk, which is what ships. */
  getLiveBuffer?(filePath: string): string | null;
  /**
   * One provider module's providers and outputs (`providers/*.provider.js`),
   * evaluated with nothing registered. Optional: a package without
   * provider modules packs on an engine without it.
   */
  scanProvidersInFile?(filePath: string): Promise<ProviderScanResult | null>;
}

export type PackPackageInputs = {
  projectPath: string;
  /** The packing engine's version: the manifest's `engine`, and the last fallback for `minEngine`. */
  fluidcadVersion: string;
  /** The engine to evaluate with. Omitted, one is booted in process over the project and closed after. */
  engine?: PackEngine;
};

export type PackPackageResult = {
  manifest: PackageManifest;
  zip: Uint8Array;
  /** Every file of the archive by its path, `manifest.json` included: the installed tree, byte for byte. */
  files: Record<string, Uint8Array>;
  /** What the author should look at; never a refusal, and never in the archive ({@link PackWarning}). */
  warnings: PackWarning[];
};

/**
 * What kind of warning a {@link PackWarning} is (package-docs DOC5, DOC6):
 * - `undocumented-fields`: a module's feature values, features, or part and
 *   assembly parameters without a useful description (`FeatureDocs`), one
 *   warning per module;
 * - `docs-link`: a relative link or image in a doc page that leads to no
 *   shipped file, or out of the package, one warning per link;
 * - `ui-unused`: a `ui/` folder in a package that declares no workspace, which
 *   stays out of the archive.
 */
export type PackWarningCode = 'undocumented-fields' | 'docs-link' | 'ui-unused';

/** Something pack noticed but packs anyway: the CLI prints it under the summary, `--json` and the MCP `pack` carry it. */
export type PackWarning = {
  code: PackWarningCode;
  /** The file it is about: the module, the page that holds the link, or the `ui` folder. */
  file: string;
  /** One sentence naming the file, for the author. */
  message: string;
  /** `docs-link`: the link as written, and its 1-based line. */
  target?: string;
  line?: number;
  /** `undocumented-fields`: the fields, in the module's order. */
  fields?: DocGap[];
};

/**
 * What kind of refusal a {@link PackageBuildError} is. The layout's own
 * (HD20, and `docs/`'s, DOC6) have codes the hub shares; every other check
 * is `refused`.
 * - `no-exports`: nothing in `features/`, `parts/`, `assemblies/` or `providers/`, and no workspace declared;
 * - `wrong-folder`: a module whose suffix belongs in another of the four folders;
 * - `outside-layout`: a shipped module outside the four folders, or a script in `docs/`;
 * - `docs-file`: a file in `docs/` that is neither a markdown page nor an image;
 * - `docs-too-large`: a doc page, a doc image or the whole of `docs/` over its cap;
 * - `ui-file`: a file in `ui/` of a type a workspace's page cannot load, or by the name that is FluidCAD's (`ui/_fluidcad`);
 * - `ui-too-large`: a file in `ui/`, or the whole of it, over its cap.
 * Three more name what the author must do before packing again, for a page
 * that offers the step (the Publish dialog, ui-packages-plan N3/N4):
 * - `not-a-package`: the project has no `package` block;
 * - `bad-config`: `fluidcad.json` can't be read, or its block, pin, unit or materials are broken;
 * - `unsaved-changes`: a shipped file whose editor buffer differs from the disk (a running engine packs).
 */
export type PackageBuildErrorCode = 'refused' | 'no-exports' | 'wrong-folder' | 'outside-layout' | 'docs-file' | 'docs-too-large' | 'ui-file' | 'ui-too-large' | 'not-a-package' | 'bad-config' | 'unsaved-changes';

/** A refusal to pack, worded for the author: one sentence that names the file. */
export class PackageBuildError extends Error {
  constructor(message: string, readonly code: PackageBuildErrorCode = 'refused') {
    super(message);
    this.name = 'PackageBuildError';
  }
}

/**
 * A file the engine read while an export module's parts built
 * (`PartScanResult.moduleAssets`, `ScannedPart.assets`): absolute, as the
 * engine named it, and the part or assembly whose build read it — null when
 * the module read it as it evaluated.
 */
type ReadAsset = { path: string; reader: string | null };

/** What the provider modules offer, as the manifest lists it. */
type ProviderExports = {
  providers: PackageManifestProvider[];
  outputs: PackageManifestOutput[];
};

/** What one evaluated export module offers, and the files its parts read as they built. */
type ModuleExports = {
  module: string;
  features: PackageManifestFeature[];
  parts: PackageManifestPart[];
  assets: ReadAsset[];
};

/**
 * Pack the project's package (`fluidcad.json` `package`) into a
 * `.fluidpkg` (research §2). Never writes to the project: the caller
 * writes the archive where it wants.
 */
export async function packPackage(inputs: PackPackageInputs): Promise<PackPackageResult> {
  return PackageBuilder.pack(inputs);
}

/**
 * Builds a package archive from a package project (research §2). The
 * exports are what the `features/`, `parts/` and `assemblies/` folders
 * hold ({@link PackageLayout.exportsOf}, HD20). The archive holds the
 * sources verbatim — the exports' closure, the images their features
 * declare, the files the exported parts and assemblies read as they build
 * (a `load()`'s `imports/` geometry, a `text()`'s font file), the README,
 * LICENSE and CHANGELOG, the `docs/` folder's pages and images, and, for a
 * package that declares a workspace, the whole `ui/` folder — plus
 * three generated files at its root: `index.js` (named re-exports), a
 * reduced `fluidcad.json` (`unit`, `materials`) and `manifest.json`. A
 * project without `docs/` packs exactly as it did before `docs/` shipped,
 * one whose parts read no files exactly as it did before they shipped, and
 * one that declares no workspace or command exactly as it did before `ui/` shipped.
 *
 * Every check is a refusal ({@link PackageBuildError}) naming the file:
 * 1. the `package` block is valid, and its `minEngine` is no older than
 *    the first FluidCAD of the SDK it is packed against (`SDK_SINCE`); no
 *    module sits in the wrong folder for its suffix (`wrong-folder`), and
 *    the folders hold something to export, `providers/` holds a module or
 *    the block declares a workspace (`no-exports`);
 * 2. every export module evaluates in the engine;
 * 3. no name is exported twice, and no feature id is declared twice (ids are plain, keyed by the package at load);
 * 4. every exported part and assembly builds with its defaults, no object in error;
 * 5. the closure stays inside the project: no `node_modules`, `init.js`,
 *    blocked built-in or other package, nothing on a reserved root path,
 *    and nothing outside the four folders (`outside-layout`);
 * 6. every image a feature declares exists inside its module's directory;
 * 7. `docs/` holds only markdown pages and the images they show (a script
 *    is `outside-layout`, anything else `docs-file`), none of them leading
 *    outside the project, a page at most 256 KB, an image at most 2 MB, and
 *    the folder at most 4 MB and 200 files (`docs-too-large`);
 * 8. every file an exported part or assembly reads as it builds (check 4)
 *    that no import shows — a `load()`'s `imports/<name>.brep` and its
 *    `.colors.json` and `.import.json` sidecars, a `text()`'s project font
 *    file — lies inside the project: not in `node_modules`, not outside it
 *    through a link or a `..`, not in an installed package (its project copy
 *    under `packages/` included: those files ship with that package), and
 *    not on a reserved root path. Each ships at
 *    its project path, outside the three folders too (`imports/` sits at
 *    the root), as the engine reads it there ({@link PackageLayout}'s
 *    assets). They are what the builds read, not a scan of the source or of
 *    `imports/`: an import no part loads stays home, and a sidecar the
 *    engine looked for and did not find is no refusal.
 *
 * 9. every generated definition (`definePart`, `defineAssembly`) builds
 *    with its defaults (check 4, its render asked for), each image its
 *    schema declares exists and stays inside the project — it may climb
 *    out of its module's directory, never out of the package — and ships
 *    at its project path (the manifest entry lists them); and the
 *    package's `minEngine` is no older than the first FluidCAD that speaks
 *    the SDK revision that added them (`SDK_REVISION_SINCE[1]`), or than
 *    the packing engine when that one, older still, evaluated them.
 * 10. every page, icon and template the block's workspaces, commands and
 *    documents name (`PackageContributions`) is a file under `ui/` that stays inside it
 *    once links are resolved, none under `ui/_fluidcad/`; and `ui/`, which
 *    ships whole at its project paths, holds nothing named `_fluidcad` in
 *    any case, a name that is FluidCAD's, and only the types a page loads
 *    (both `ui-file`), none leading outside the project, each file at
 *    most 4 MB and the folder at most 16 MB and 500 files
 *    (`ui-too-large`). No module of the four folders
 *    imports a file of `ui/` (check 5's `outside-layout`): engine code and
 *    page code do not import each other. A package with workspaces records the
 *    workspace API it is packed against (`workspaceApi`), and its `minEngine` is no
 *    older than the first FluidCAD that reads workspaces (`WORKSPACE_API_SINCE`) and
 *    everything the block declares for them (`WORKSPACE_DECLARATION_SINCE`), or
 *    than the packing engine when that one is older still.
 * 11. every provider module (`providers/**\/*.provider.js`, which
 *    `index.js` does not re-export) evaluates, exports a provider or an
 *    output, and each id is plain and declared once; an output writes from
 *    one of the package's own providers, or takes input (`input: true`) and
 *    may write from none; and a workspace's `when` that is no
 *    core fact names one of its providers that tells a fact; and the
 *    package's `minEngine` is no older than the first FluidCAD that speaks
 *    the SDK revision that added providers (`SDK_REVISION_SINCE[2]`), or,
 *    with an output that takes input, the one that added input
 *    (`SDK_REVISION_SINCE[3]`), or
 *    than the packing engine when that one is older still. The manifest lists them (`providers`, `outputs`, an output's
 *    `input` among its keys), plain ids, only when there is one.
 *
 * Nothing is refused for missing documentation (DOC4). Two things are
 * warned about instead ({@link PackWarning}), and the package still packs:
 * fields without a useful description (`undocumented-fields`, the
 * `FeatureDocs` rule), and doc links that lead nowhere (`docs-link`). A
 * `ui/` folder no workspace or command uses is warned about too (`ui-unused`).
 */
export class PackageBuilder {
  /** Root files that ship when present, matched without regard to case. */
  private static readonly EXTRAS = [/^readme\.md$/i, /^licen[cs]e(\..*)?$/i, /^changelog\.md$/i];
  /**
   * The date every zip entry carries: the zip format's epoch, never the
   * clock. Nothing in an archive depends on when it was packed, so the same
   * tree packs to the same bytes and the same tree hash.
   */
  private static readonly ENTRY_DATE = new Date('1980-01-01T00:00:00.000Z');

  /** The minor revision of the SDK that added generated definitions (`definePart`, `defineAssembly`): their floor is its line in `SDK_REVISION_SINCE`. */
  private static readonly GENERATED_REVISION = 1;

  /** The minor revision of the SDK that added providers and outputs (`defineProvider`, `defineOutput`). */
  private static readonly PROVIDERS_REVISION = 2;

  /** The minor revision of the SDK that added outputs that take input (`defineOutput` with `input: true`). */
  private static readonly OUTPUT_INPUT_REVISION = 3;

  private constructor(
    private readonly project: string,
    private readonly config: ProjectConfig,
    private readonly info: PackageInfo,
    private readonly inputs: PackPackageInputs,
  ) {}

  static async pack(inputs: PackPackageInputs): Promise<PackPackageResult> {
    const project = PackageBuilder.canonical(inputs.projectPath);
    const config = readProjectConfig(project);
    const builder = new PackageBuilder(project, config, PackageBuilder.packageOf(config), inputs);
    return builder.build();
  }

  /**
   * The project's validated `package` block. Refuses a plain project, and
   * a `fluidcad.json` whose block, unit, materials or engine pin is broken:
   * the archive's unit and materials come from it, and a broken one would
   * ship as mm with no materials.
   */
  static packageOf(config: ProjectConfig): PackageInfo {
    const problems = config.problems ?? {};
    for (const key of ['file', 'package'] as const) {
      if (problems[key]) {
        throw new PackageBuildError(`${problems[key]} Fix it, then try again.`, 'bad-config');
      }
    }
    if (!config.package) {
      throw new PackageBuildError(PackageAuthoring.NOT_A_PACKAGE, 'not-a-package');
    }
    for (const key of ['engine', 'unit', 'materials'] as const) {
      if (problems[key]) {
        throw new PackageBuildError(`${problems[key]} Fix it, then try again.`, 'bad-config');
      }
    }
    return config.package;
  }

  private async build(): Promise<PackPackageResult> {
    this.checkMinEngine();
    this.checkWorkspaceMinEngine();
    const exports = this.exports();
    const providerModules = PackageLayout.providersOf(this.project);
    const closure = await this.closure([...exports, ...providerModules]);
    this.checkLiveBuffers(closure);
    const docs = this.docs();
    const ui = this.ui();

    const evaluate = async (engine: PackEngine) => ({
      modules: await this.evaluate(engine, exports),
      provided: await this.evaluateProviders(engine, providerModules),
    });
    const { modules: evaluated, provided } = this.inputs.engine
      ? await evaluate(this.inputs.engine)
      // Pack writes nothing to the project, not even the engine's courtesy link.
      : await InProcessEngine.run(this.project, (engine) => evaluate(engine.server), { linkEngine: false });
    this.checkNames(evaluated);
    this.checkWhen(provided);
    this.checkProviderMinEngine(provided);

    const features = evaluated.flatMap((m) => m.features);
    const parts = evaluated.flatMap((m) => m.parts);
    this.checkGeneratedMinEngine(parts);
    const assets = this.assets(features);
    const images = this.generatedImages(parts);
    const read = this.readAssets(evaluated);
    const extras = await this.extras();
    const shipped = [...new Set([...closure, ...assets, ...images, ...read, ...extras, ...docs, ...ui.files])].sort();
    const result = await this.archive(shipped, features, parts, provided);
    return { ...result, warnings: [...this.undocumented(evaluated), ...this.docLinks(result.files), ...ui.warnings] };
  }

  // ---------------------------------------------------------------------------
  // Check 1: the block's engine floor, the layout and the exports
  // ---------------------------------------------------------------------------

  /**
   * The lowest engine the package supports, and where that came from: the
   * block's `minEngine`, else the project's engine pin, else the packing
   * engine.
   */
  private minEngine(): { version: string; from: 'block' | 'pin' | 'engine' } {
    if (this.info.minEngine !== undefined) {
      return { version: this.info.minEngine, from: 'block' };
    }
    if (Semver.isValid(this.config.engine)) {
      return { version: this.config.engine, from: 'pin' };
    }
    return { version: this.inputs.fluidcadVersion, from: 'engine' };
  }

  /**
   * A package packed against feature SDK N runs on no FluidCAD older than
   * SDK N's first one (`SDK_SINCE`), so a `minEngine` below it would claim
   * engines that can't load it, and an incompatible package would read
   * "Requires FluidCAD 0.0.40+" on a FluidCAD it can't run on either
   * (hub-plan H11 decision 3). Refused before anything is evaluated.
   */
  private checkMinEngine(): void {
    const { version, from } = this.minEngine();
    const floor = Semver.parse(SDK_SINCE);
    const declared = Semver.parse(version);
    if (!floor || !declared || Semver.compare(declared, floor) >= 0) {
      return;
    }
    const where = from === 'block'
      ? `its "minEngine" ${version} (fluidcad.json's package block)`
      : from === 'pin'
        ? `its minEngine ${version} (taken from fluidcad.json's "engine" pin, as the package block sets none)`
        : `its minEngine ${version} (this FluidCAD's version)`;
    throw new PackageBuildError(
      `${this.info.name} can't declare ${where}: it is packed against feature SDK ${SDK_VERSION}, which FluidCAD ${SDK_SINCE} ` +
        `introduced, so no older FluidCAD can load it. Set "minEngine" in the package block to ${SDK_SINCE} or later, then try again.`,
    );
  }

  /**
   * What the three folders export, refused when a module sits in the wrong
   * one of the four, or when neither they nor `providers/` hold anything and
   * the block declares no workspace: a workspace alone is a package, its page
   * in `ui/` and an entry that exports nothing.
   */
  private exports(): string[] {
    const [misplaced] = PackageLayout.misplacedIn(this.project);
    if (misplaced) {
      throw new PackageBuildError(PackageLayout.describeMisplaced(misplaced), 'wrong-folder');
    }
    const exports = PackageLayout.exportsOf(this.project);
    if (exports.length === 0 && PackageLayout.providersOf(this.project).length === 0 && this.contributions().workspaces.length === 0) {
      throw new PackageBuildError(
        `${this.info.name} exports nothing: put its feature modules in features/, its parts in parts/ and ` +
          'its assemblies in assemblies/. A package holds at least one of those, a provider in providers/, ' +
          'or a workspace declared under "workspaces" in fluidcad.json\'s package block.',
        'no-exports',
      );
    }
    return exports;
  }

  // ---------------------------------------------------------------------------
  // Check 5: the closure
  // ---------------------------------------------------------------------------

  /** The project-relative files the exports and the provider modules import, transitively, themselves included. */
  private async closure(exports: string[]): Promise<string[]> {
    let closure: ModuleClosure;
    try {
      closure = await ModuleClosure.of(this.project, {
        entries: exports.map((rel) => `./${rel}`),
        wrapperName: '__package_exports__.js',
        plugins: [EsbuildPlugins.refusePackageImports()],
      });
    } catch (err: any) {
      throw new PackageBuildError(PackageBuilder.describeEsbuildFailure(err));
    }
    for (const rel of closure.files) {
      const importer = closure.importersOf(rel)[0] ?? null;
      const by = importer ? `${importer} imports ${rel}` : `${rel}`;
      if (ModuleClosure.isOutsideProject(rel)) {
        throw new PackageBuildError(`${by}, which lies outside the project: a package ships only its own files.`);
      }
      if (ModuleClosure.isInNodeModules(rel)) {
        throw new PackageBuildError(`${by}, an npm dependency: a package can't carry npm dependencies yet.`);
      }
      if (rel === 'init.js') {
        throw new PackageBuildError(
          `${by}, which never ships: the engine that loads a package boots itself. Move what the module needs out of init.js.`,
        );
      }
      this.checkNotReserved(rel, importer ? `${importer} imports it` : 'it is exported');
      if (PackageLayout.folderOf(rel) === null) {
        throw new PackageBuildError(
          `${by}, which is outside ${PackageLayout.describeFolders()}: a package ships only what those folders hold. ` +
            `Move ${rel} into one of them.`,
          'outside-layout',
        );
      }
    }
    return closure.files;
  }

  /** A file that would land on one of the archive's generated root files. */
  private checkNotReserved(rel: string, why: string): void {
    if (PackageLayout.isReserved(rel)) {
      throw new PackageBuildError(
        `${rel} would ship at the package root (${why}), where the archive has its own generated ${rel}. Rename or move it.`,
      );
    }
  }

  /** esbuild's resolution errors as one sentence per error, each naming its file and line. */
  private static describeEsbuildFailure(err: any): string {
    const errors: any[] = Array.isArray(err?.errors) ? err.errors : [];
    if (errors.length === 0) {
      return err?.message ?? String(err);
    }
    return errors.map((e) => {
      const where = e.location ? `${normalizePath(e.location.file)}:${e.location.line}: ` : '';
      return `${where}${e.text}`;
    }).join('\n');
  }

  /**
   * A running engine evaluates a file's editor buffer, while the archive
   * ships the disk: refuse rather than check one text and ship another.
   */
  private checkLiveBuffers(closure: string[]): void {
    const engine = this.inputs.engine;
    if (!engine?.getLiveBuffer) {
      return;
    }
    for (const rel of closure) {
      const abs = normalizePath(join(this.project, rel));
      const buffer = engine.getLiveBuffer(abs);
      if (buffer === null || buffer === undefined) {
        continue;
      }
      let disk: string | null = null;
      try {
        disk = platform.files.readText(abs);
      } catch {
        disk = null;
      }
      if (disk !== buffer) {
        throw new PackageBuildError(`${rel} has unsaved changes: save it, then pack again.`, 'unsaved-changes');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Checks 2 and 4: evaluate every export module, build every part
  // ---------------------------------------------------------------------------

  private async evaluate(engine: PackEngine, exports: string[]): Promise<ModuleExports[]> {
    const missing = engine.describeMissingEngine();
    if (missing) {
      throw new PackageBuildError(missing);
    }
    const unit = this.config.unit ?? 'mm';
    const modules: ModuleExports[] = [];
    for (const rel of exports) {
      const abs = normalizePath(join(this.project, rel));
      const entry: ModuleExports = { module: rel, features: [], parts: [], assets: [] };
      if (!rel.endsWith('.assembly.js')) {
        const scan = await engine.scanFeaturesInFile(abs);
        if (scan === null) {
          throw new PackageBuildError(engine.describeMissingEngine() ?? 'The engine did not start.');
        }
        if (scan.error !== undefined) {
          throw new PackageBuildError(`${rel} doesn't evaluate: ${scan.error}`);
        }
        entry.features = scan.features.map((f) => ({ id: f.meta.id, exportName: f.exportName, module: rel, meta: f.meta }));
      }
      if (!FeatureModules.isModule(rel)) {
        // Generated definitions are built too: the catalog reads only their
        // schemas, but a package must build with its defaults (check 4).
        const scan = await engine.scanPartsInFile(abs, unit, { renderGenerated: true });
        if (scan === null) {
          throw new PackageBuildError(engine.describeMissingEngine() ?? 'The engine did not start.');
        }
        entry.parts = this.partsOf(rel, scan, new Set(entry.features.map((f) => f.exportName)));
        entry.assets = PackageBuilder.readsOf(scan);
      }
      if (entry.features.length === 0 && entry.parts.length === 0) {
        throw new PackageBuildError(
          `${rel} exports nothing a package can share: export its feature builders, parts or assemblies by name.`,
        );
      }
      modules.push(entry);
    }
    return modules;
  }

  /**
   * Evaluate every provider module (check 11): each must evaluate and
   * export a provider or an output; ids are plain and declared once; an
   * output writes from one of the package's own providers, or takes input
   * (`input: true`) and may then write from no provider. Nothing is
   * registered: the engine that loads the package registers them.
   */
  private async evaluateProviders(engine: PackEngine, modules: string[]): Promise<ProviderExports> {
    const out: ProviderExports = { providers: [], outputs: [] };
    if (modules.length === 0) {
      return out;
    }
    if (typeof engine.scanProvidersInFile !== 'function') {
      throw new PackageBuildError(`${modules[0]} is a provider module, and this engine cannot evaluate provider modules. Pack with a newer FluidCAD.`);
    }
    const providerAt = new Map<string, string>();
    const outputAt = new Map<string, string>();
    for (const rel of modules) {
      const scan = await engine.scanProvidersInFile(normalizePath(join(this.project, rel)));
      if (scan === null) {
        throw new PackageBuildError(engine.describeMissingEngine() ?? 'The engine did not start.');
      }
      if (scan.error !== undefined) {
        throw new PackageBuildError(`${rel} doesn't evaluate: ${scan.error}`);
      }
      if (scan.providers.length === 0 && scan.outputs.length === 0) {
        throw new PackageBuildError(
          `${rel} exports no provider or output: export each provider (defineProvider) and output (defineOutput) it defines by name.`,
        );
      }
      for (const [noun, entries, at] of [['provider', scan.providers, providerAt], ['output', scan.outputs, outputAt]] as const) {
        for (const entry of entries) {
          if (!PackageContributions.isPlainId(entry.id)) {
            throw new PackageBuildError(
              `${rel}: the ${noun} '${entry.exportName}' has the id ${JSON.stringify(entry.id)}, which is not a plain id `
                + '(dot-separated words of letters, digits, "-" and "_", each starting with a letter): the engine keys it by the package at load.',
            );
          }
          const other = at.get(entry.id);
          if (other !== undefined) {
            throw new PackageBuildError(`${other} and ${rel} both declare the ${noun} id '${entry.id}': give each ${noun} its own id.`);
          }
          at.set(entry.id, rel);
        }
      }
      out.providers.push(...scan.providers.map((p) => ({ id: p.id, exportName: p.exportName, module: rel, fact: p.fact })));
      out.outputs.push(...scan.outputs.map((o) => ({
        id: o.id, exportName: o.exportName, module: rel, title: o.title, formats: o.formats,
        ...(o.from !== undefined ? { from: o.from } : {}),
        ...(o.input === true ? { input: true as const } : {}),
      })));
    }
    for (const output of out.outputs) {
      if (output.from === undefined) {
        if (output.input === true) {
          continue;
        }
        throw new PackageBuildError(
          `${output.module}: the output '${output.id}' writes from no provider and takes no input: `
            + 'give it from, a provider one module of providers/ exports, or input: true to write from the data a request hands it.',
        );
      }
      if (!providerAt.has(output.from)) {
        throw new PackageBuildError(
          `${output.module}: the output '${output.id}' writes from the provider '${output.from}', which no module of providers/ exports: `
            + 'export that provider from one of them, as the engine registers only what they export.',
        );
      }
    }
    return out;
  }

  /** A workspace's `when` that is no core fact names one of the package's providers that tells a fact (check 11). */
  private checkWhen(provided: ProviderExports): void {
    const facts = provided.providers.filter((p) => p.fact).map((p) => p.id);
    for (const workspace of this.contributions().workspaces) {
      if (workspace.when === undefined) {
        continue;
      }
      const problem = PackageContributions.whenProblem(workspace.when, facts);
      if (problem !== null) {
        throw new PackageBuildError(`fluidcad.json has a "package" whose workspace "${workspace.id}" ${problem}. Fix it, then try again.`, 'bad-config');
      }
    }
  }

  /**
   * A package with providers runs on no engine older than the SDK revision
   * that added them (`SDK_REVISION_SINCE[2]`) — or, when
   * the packing engine is older still (a pre-release build), than that
   * engine (check 11). An older engine refuses such a package as a whole by
   * its `minEngine`, rather than loading its features and parts and leaving
   * its providers, its outputs and the workspaces that wait on them out without
   * a word, so the package's `minEngine` alone says which FluidCAD it needs.
   * The refusal names the first provider the manifest lists, or its first
   * output when it has none (an output that writes from its input alone).
   * An output that takes input runs on no engine older than the revision
   * that added input (`SDK_REVISION_SINCE[3]`): an older one refuses its
   * module. That floor is checked first, being the higher.
   */
  private checkProviderMinEngine(provided: ProviderExports): void {
    const taking = provided.outputs.find((output) => output.input === true);
    if (taking) {
      const floor = this.floorOf(SDK_REVISION_SINCE[PackageBuilder.OUTPUT_INPUT_REVISION]);
      const version = this.declaredBelow(floor);
      if (version !== null) {
        throw new PackageBuildError(
          `${this.info.name} can't declare minEngine ${version}: ${taking.module} exports '${taking.exportName}', an output that takes input ` +
            `(defineOutput with input: true), which FluidCAD ${floor} is the first to load. Set "minEngine" in the package block to ${floor} or later, then try again.`,
        );
      }
    }
    const [first] = provided.providers.length > 0 ? provided.providers : provided.outputs;
    if (!first) {
      return;
    }
    const floor = this.floorOf(SDK_REVISION_SINCE[PackageBuilder.PROVIDERS_REVISION]);
    const version = this.declaredBelow(floor);
    if (version === null) {
      return;
    }
    const what = provided.providers.length > 0 ? 'a provider (defineProvider)' : 'an output (defineOutput)';
    throw new PackageBuildError(
      `${this.info.name} can't declare minEngine ${version}: ${first.module} exports '${first.exportName}', ${what}, ` +
        `which FluidCAD ${floor} is the first to load. Set "minEngine" in the package block to ${floor} or later, then try again.`,
    );
  }

  /** One part module's parts and assemblies, refused when any fails to build with its defaults. */
  private partsOf(rel: string, scan: PartScanResult, featureNames: Set<string>): PackageManifestPart[] {
    for (const error of scan.errors) {
      if (error.exportName === null) {
        throw new PackageBuildError(`${rel} doesn't evaluate: ${error.message}`);
      }
      // The part scan calls every function export; a feature builder isn't a part.
      if (featureNames.has(error.exportName)) {
        continue;
      }
      throw new PackageBuildError(
        `${rel}: '${error.exportName}' doesn't build with its default parameters: ${error.message}`,
      );
    }
    const parts: PackageManifestPart[] = [];
    for (const part of scan.parts) {
      this.checkObjects(rel, part.exportName, part.objects);
      parts.push({
        exportName: part.exportName,
        module: rel,
        name: part.partName,
        kind: 'part',
        exportKind: part.kind,
        params: part.params,
        ...PackageBuilder.configurationsOf(part.configurations),
        ...this.generatedOf(rel, part.exportName, part),
      });
    }
    for (const assembly of scan.assemblies) {
      this.checkObjects(rel, assembly.exportName, assembly.objects);
      parts.push({
        exportName: assembly.exportName,
        module: rel,
        name: assembly.assemblyName ?? assembly.exportName,
        kind: 'assembly',
        exportKind: assembly.exportKind,
        params: assembly.params,
        ...PackageBuilder.configurationsOf(assembly.configurations),
        ...this.generatedOf(rel, assembly.exportName, assembly),
      });
    }
    return parts;
  }

  /**
   * A generated definition's manifest fields (its schema, and its image
   * modules package-relative; `images` is filled by check 9), or none for a
   * `part()` / `assembly()` definition. A module beyond the project is
   * refused: the closure check keeps every import inside it, so only a
   * class the engine could not place gets here.
   */
  private generatedOf(rel: string, exportName: string, entry: GeneratedEntryFields): Partial<PackageManifestPart> {
    if (entry.definitionKind !== 'generated' || !entry.schema) {
      return {};
    }
    const packaged = (module: string | null | undefined): string | null => {
      if (!module) {
        return null;
      }
      const inside = this.packagePath(module);
      if (inside === null) {
        throw new PackageBuildError(`${rel}: '${exportName}' is declared in ${module}, which lies outside the project: a package ships only its own files.`);
      }
      return inside;
    };
    const assets = GeneratedSchemas.assetsOf(entry.schema);
    return {
      definitionKind: 'generated',
      schema: entry.schema,
      assetModules: {
        definition: assets.definition.length > 0 ? packaged(entry.assetModules?.definition) ?? rel : null,
        class: assets.class.length > 0 ? packaged(entry.assetModules?.class) : null,
      },
    };
  }

  /** What a scanned module read as it evaluated, and what each of its parts and assemblies read as it built. */
  private static readsOf(scan: PartScanResult): ReadAsset[] {
    const reads = (paths: string[] | undefined, reader: string | null) => (paths ?? []).map((path) => ({ path, reader }));
    return [
      ...reads(scan.moduleAssets, null),
      ...scan.parts.flatMap((part) => reads(part.assets, part.exportName)),
      ...scan.assemblies.flatMap((assembly) => reads(assembly.assets, assembly.exportName)),
    ];
  }

  /** The manifest's `configurations` field for a scanned definition: its rows as declared, left out when it has none. */
  private static configurationsOf(rows: CatalogConfiguration[] | undefined): Pick<PackageManifestPart, 'configurations'> {
    if (!rows || rows.length === 0) {
      return {};
    }
    return { configurations: rows.map((row) => ({ name: row.name, values: { ...row.values } })) };
  }

  /** A part's rendered objects, refused at the first that failed to build: shape counts alone hide a failure. */
  private checkObjects(rel: string, exportName: string, objects: any[]): void {
    const [first] = FluidCadServer.collectObjectErrors(objects);
    if (first) {
      throw new PackageBuildError(
        `${rel}: '${exportName}' doesn't build with its default parameters: ` +
          `its ${first.name ?? first.uniqueKind ?? 'object'} fails (${first.message})`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Check 3: names and ids
  // ---------------------------------------------------------------------------

  private checkNames(modules: ModuleExports[]): void {
    const byName = new Map<string, string>();
    for (const module of modules) {
      for (const name of [...module.features.map((f) => f.exportName), ...module.parts.map((p) => p.exportName)]) {
        const other = byName.get(name);
        if (other !== undefined) {
          throw new PackageBuildError(
            `${other} and ${module.module} both export '${name}': the package entry re-exports by name, so rename one of them.`,
          );
        }
        byName.set(name, module.module);
      }
    }
    // Ids are plain (no scope prefix): a consumer's engine keys them by this
    // package's name at load (`@acme/kit:standoff`), so they only have to be
    // unique in here.
    const byId = new Map<string, string>();
    for (const feature of modules.flatMap((m) => m.features)) {
      const other = byId.get(feature.id);
      if (other !== undefined) {
        throw new PackageBuildError(
          `${other} and ${feature.module} both declare the feature id '${feature.id}': give each feature its own id.`,
        );
      }
      byId.set(feature.id, feature.module);
    }
  }

  // ---------------------------------------------------------------------------
  // Check 6: images
  // ---------------------------------------------------------------------------

  /** Every image the features declare, project-relative; each must exist inside its module's directory. */
  private assets(features: PackageManifestFeature[]): string[] {
    const out: string[] = [];
    for (const feature of features) {
      const directory = dirname(join(this.project, feature.module));
      for (const asset of listFeatureAssets(feature.meta)) {
        const abs = resolve(directory, asset);
        const where = `${feature.module} declares the image ${asset} (feature '${feature.id}')`;
        let realDirectory: string;
        let realFile: string;
        try {
          realDirectory = platform.files.canonical(directory);
          realFile = platform.files.canonical(abs);
        } catch {
          throw new PackageBuildError(`${where}, which doesn't exist next to the module.`);
        }
        if (!realFile.startsWith(realDirectory + sep) || statOf(realFile).kind !== 'file') {
          throw new PackageBuildError(`${where}, which leads outside the module's directory.`);
        }
        const rel = normalizePath(relative(this.project, abs));
        this.checkNotReserved(rel, `${feature.module} declares it`);
        out.push(rel);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Check 9: generated definitions
  // ---------------------------------------------------------------------------

  /**
   * A package of generated definitions runs on no engine older than the
   * SDK revision that added them (`SDK_REVISION_SINCE[1]`) — or, when the
   * packing engine is older still yet evaluated them (a pre-release build),
   * than that engine: the oldest one known to run them. A `minEngine` below
   * that floor is refused before anything ships.
   */
  private checkGeneratedMinEngine(parts: PackageManifestPart[]): void {
    const generated = parts.find((part) => part.definitionKind === 'generated');
    if (!generated) {
      return;
    }
    const floor = this.floorOf(SDK_REVISION_SINCE[PackageBuilder.GENERATED_REVISION]);
    const version = this.declaredBelow(floor);
    if (version === null) {
      return;
    }
    throw new PackageBuildError(
      `${this.info.name} can't declare minEngine ${version}: ${generated.module} exports '${generated.exportName}', a generated ` +
        `${generated.kind} (${generated.kind === 'part' ? 'definePart' : 'defineAssembly'}), which FluidCAD ${floor} is the first to run. ` +
        `Set "minEngine" in the package block to ${floor} or later, then try again.`,
    );
  }

  /**
   * The engine floor of something a package uses that FluidCAD `since` first
   * shipped: `since` itself, or the packing engine when that one is older
   * still (a pre-release build that evaluated it is the oldest engine known
   * to run it).
   */
  private floorOf(since: string): string {
    const first = Semver.parse(since);
    const packing = Semver.parse(this.inputs.fluidcadVersion);
    return first && packing && Semver.compare(packing, first) < 0 ? this.inputs.fluidcadVersion : since;
  }

  /** The package's `minEngine` when it is older than `floor`, else null (an unreadable version is no refusal of this check). */
  private declaredBelow(floor: string): string | null {
    const { version } = this.minEngine();
    const declared = Semver.parse(version);
    const least = Semver.parse(floor);
    return declared && least && Semver.compare(declared, least) < 0 ? version : null;
  }

  /**
   * Every image the generated definitions' schemas declare, project-
   * relative, each recorded on its manifest entry (`images`). Each resolves
   * against its module (`assetModules`) and must exist inside the project
   * once links are resolved — it may climb out of its module's directory,
   * never out of the package ({@link GeneratedAssets.resolveIn}).
   */
  private generatedImages(parts: PackageManifestPart[]): string[] {
    const out: string[] = [];
    for (const part of parts) {
      if (part.definitionKind !== 'generated' || !part.schema || !part.assetModules) {
        continue;
      }
      const images = new Set<string>();
      const assets = GeneratedSchemas.assetsOf(part.schema);
      for (const base of ['definition', 'class'] as const) {
        const module = part.assetModules[base];
        for (const asset of assets[base]) {
          const where = `${part.module}: '${part.exportName}' declares the image ${asset}`;
          if (module === null) {
            throw new PackageBuildError(`${where}, but the engine can't tell which module it is relative to.`);
          }
          const found = GeneratedAssets.resolveIn(join(this.project, module), asset, this.project, part.schema.label);
          if ('error' in found) {
            throw new PackageBuildError(found.status === 403
              ? `${where}, which leads outside the project: a package ships only its own files.`
              : `${where}, which doesn't exist next to ${module}.`);
          }
          const rel = normalizePath(relative(this.project, resolve(dirname(join(this.project, module)), asset)));
          this.checkNotReserved(rel, `${part.module} declares it`);
          images.add(rel);
        }
      }
      part.images = [...images].sort();
      out.push(...part.images);
    }
    return out;
  }

  /** `abs` as a project path, read against the project as given or as the filesystem names it; null outside it. */
  private packagePath(abs: string): string | null {
    const named = normalizePath(abs);
    for (const root of new Set([this.project, normalizePath(resolve(this.inputs.projectPath))])) {
      const rel = normalizePath(relative(root, named));
      if (!ModuleClosure.isOutsideProject(rel) && !isAbsolute(rel)) {
        return rel;
      }
    }
    try {
      const rel = normalizePath(relative(this.project, platform.files.canonical(named)));
      return !ModuleClosure.isOutsideProject(rel) && !isAbsolute(rel) ? rel : null;
    } catch {
      return null;
    }
  }

  /** The README, LICENSE and CHANGELOG at the project root, when present. */
  private async extras(): Promise<string[]> {
    const entries = await platform.files.listLater(this.project);
    return entries
      .filter((e) => e.kind === 'file' && PackageBuilder.EXTRAS.some((pattern) => pattern.test(e.name)))
      .map((e) => e.name);
  }

  // ---------------------------------------------------------------------------
  // Check 7: docs/
  // ---------------------------------------------------------------------------

  /** Every file under `docs/`, project-relative and sorted: pages and images only, each within its cap, and the folder within its own. */
  private docs(): string[] {
    const files = PackageLayout.docsIn(this.project);
    let realProject: string;
    try {
      realProject = platform.files.canonical(this.project);
    } catch {
      realProject = this.project;
    }
    let bytes = 0;
    for (const rel of files) {
      if (PackageLayout.isScript(rel)) {
        throw new PackageBuildError(PackageLayout.describeOutsideLayout(rel), 'outside-layout');
      }
      if (!PackageLayout.isDocPage(rel) && !PackageLayout.isDocImage(rel)) {
        throw new PackageBuildError(PackageLayout.describeDocsFile(rel), 'docs-file');
      }
      // A linked page or image ships its target's bytes: it must be the project's own.
      const real = platform.files.canonical(join(this.project, rel));
      if (!real.startsWith(realProject + sep)) {
        throw new PackageBuildError(`${rel} links to a file outside the project: a package ships only its own files.`);
      }
      const size = statOf(real).size;
      const cap = PackageLayout.isDocPage(rel) ? PackageLayout.DOCS_PAGE_BYTES : PackageLayout.DOCS_IMAGE_BYTES;
      if (size > cap) {
        throw new PackageBuildError(PackageLayout.describeDocsFileTooLarge(rel, size), 'docs-too-large');
      }
      bytes += size;
    }
    if (files.length > PackageLayout.DOCS_FILES || bytes > PackageLayout.DOCS_BYTES) {
      throw new PackageBuildError(PackageLayout.describeDocsFolderTooLarge(files.length, bytes), 'docs-too-large');
    }
    return files;
  }

  // ---------------------------------------------------------------------------
  // Check 10: ui/
  // ---------------------------------------------------------------------------

  /**
   * A package with workspaces shows none of them on an engine older than the
   * first FluidCAD that reads workspaces (`WORKSPACE_API_SINCE`) — or, when the
   * packing engine is older still (a pre-release build), than that engine:
   * the oldest one known to show them. A `minEngine` below that floor is
   * refused before anything is evaluated, as for generated definitions, so
   * the package's `minEngine` alone says which FluidCAD it needs. So is one
   * below the first FluidCAD that reads something the block declares for its
   * workspaces ({@link laterDeclarations}).
   */
  private checkWorkspaceMinEngine(): void {
    const [workspace] = this.contributions().workspaces;
    if (!workspace) {
      return;
    }
    const needs = [
      { since: WORKSPACE_API_SINCE, declares: `declares the workspace '${workspace.id}'`, first: 'to show workspaces' },
      ...this.laterDeclarations(),
    ];
    // The highest floor of those the version is below: the one that, once met, meets them all.
    let highest: { floor: string; declares: string; first: string } | null = null;
    for (const { since, declares, first } of needs) {
      const floor = this.floorOf(since);
      if (this.declaredBelow(floor) !== null && (highest === null || Semver.compare(Semver.parse(floor)!, Semver.parse(highest.floor)!) > 0)) {
        highest = { floor, declares, first };
      }
    }
    if (highest === null) {
      return;
    }
    const { floor, declares, first } = highest;
    throw new PackageBuildError(
      `${this.info.name} can't declare minEngine ${this.minEngine().version}: its package block ${declares}, ` +
        `and FluidCAD ${floor} is the first ${first}. Set "minEngine" in the package block to ${floor} or later, then try again.`,
    );
  }

  /**
   * What the block declares for its workspaces that the first FluidCAD to
   * show them does not read (`WORKSPACE_DECLARATION_SINCE`), each with the
   * version that does. A key that says the default (`"follows": "model"`,
   * `"hidden": false`) asks nothing of an engine.
   */
  private laterDeclarations(): { since: string; declares: string; first: string }[] {
    const { permissions, workspaces } = this.contributions();
    const found: { since: string; declares: string; first: string }[] = [];
    if (permissions.includes('files')) {
      found.push({ since: WORKSPACE_DECLARATION_SINCE.files, declares: "asks for the permission 'files'", first: 'to grant it' });
    }
    for (const workspace of workspaces) {
      if (workspace.follows === 'project') {
        found.push({
          since: WORKSPACE_DECLARATION_SINCE.followsProject,
          declares: `has the workspace '${workspace.id}' follow the project ("follows": "project")`,
          first: 'to keep it open across models',
        });
      }
      const hidden = workspace.commands?.find((button) => button.hidden === true);
      if (hidden) {
        found.push({
          since: WORKSPACE_DECLARATION_SINCE.hiddenButton,
          declares: `starts the button '${hidden.id}' of the workspace '${workspace.id}' hidden ("hidden": true)`,
          first: 'to hide one',
        });
      }
    }
    return found;
  }

  /** What the block declares for the page; nothing for a package without workspaces, commands or documents. */
  private contributions(): PackageContributionSet {
    return this.info.contributions ?? { permissions: [], workspaces: [], commands: [] };
  }

  /**
   * Every file under `ui/`, project-relative and sorted, for a package
   * whose workspaces or commands name a file there: the pages and icons they
   * name must exist inside `ui/`, and the folder must hold only what a page
   * loads, each file within its cap and the folder within its own. A
   * package that names no file of `ui/` ships none of it, and is warned
   * when the folder holds something.
   */
  private ui(): { files: string[]; warnings: PackWarning[] } {
    const files = PackageLayout.uiIn(this.project);
    const declared = PackageContributions.filesOf(this.contributions());
    if (declared.length === 0) {
      if (files.length === 0) {
        return { files: [], warnings: [] };
      }
      const held = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
      return {
        files: [],
        warnings: [{
          code: 'ui-unused',
          file: PackageLayout.UI,
          message: `${PackageLayout.UI}/ holds ${held}, but the package block declares no workspace: ${PackageLayout.UI}/ was left out. ` +
            'Declare the workspace under "workspaces" in the package block, or remove the folder.',
        }],
      };
    }

    // Every page finds FluidCAD's own files under this name: a package's would never be served.
    const reserved = PackageLayout.reservedUiEntry(this.project);
    if (reserved !== null) {
      throw new PackageBuildError(PackageLayout.describeUiReserved(reserved), 'ui-file');
    }

    let realProject: string;
    try {
      realProject = platform.files.canonical(this.project);
    } catch {
      realProject = this.project;
    }
    const realUi = join(realProject, PackageLayout.UI);
    for (const file of declared) {
      const where = `The ${file.owner} names the ${file.role} ${file.path}`;
      let real: string;
      try {
        real = platform.files.canonical(join(this.project, file.path));
      } catch {
        throw new PackageBuildError(`${where}, which doesn't exist in the project.`);
      }
      if (!real.startsWith(realUi + sep)) {
        throw new PackageBuildError(`${where}, which leads outside ${PackageLayout.UI}/: a workspace's files live in ${PackageLayout.UI}/.`);
      }
      if (statOf(real).kind !== 'file') {
        throw new PackageBuildError(`${where}, which is not a file.`);
      }
    }

    let bytes = 0;
    for (const rel of files) {
      if (!PackageLayout.isUiFile(rel)) {
        throw new PackageBuildError(PackageLayout.describeUiFile(rel), 'ui-file');
      }
      // A linked file ships its target's bytes: it must be the project's own.
      const real = platform.files.canonical(join(this.project, rel));
      if (!real.startsWith(realProject + sep)) {
        throw new PackageBuildError(`${rel} links to a file outside the project: a package ships only its own files.`);
      }
      const size = statOf(real).size;
      if (size > PackageLayout.UI_FILE_BYTES) {
        throw new PackageBuildError(PackageLayout.describeUiFileTooLarge(rel, size), 'ui-too-large');
      }
      // The installer scans every script of the archive for Node built-ins
      // and refuses the package on one: said here, before it is published.
      if (/\.(?:js|mjs)$/.test(rel)) {
        const blocked = BlockedImports.firstIn(platform.files.readText(real));
        if (blocked) {
          throw new PackageBuildError(
            `${rel} imports "${blocked}": a workspace's page runs in the browser, where Node's modules do not exist, and the package would be refused when it is installed.`,
            'ui-file',
          );
        }
      }
      bytes += size;
    }
    if (files.length > PackageLayout.UI_FILES || bytes > PackageLayout.UI_BYTES) {
      throw new PackageBuildError(PackageLayout.describeUiFolderTooLarge(files.length, bytes), 'ui-too-large');
    }
    return { files, warnings: [] };
  }

  // ---------------------------------------------------------------------------
  // Check 8: the files the parts read as they build
  // ---------------------------------------------------------------------------

  /**
   * Every file the exported parts and assemblies read as they built that
   * no import shows, project-relative ({@link RenderAssets.locate}): one
   * that does not exist is skipped, one beyond the project, in
   * `node_modules` or owned by an installed package (a project copy under
   * `packages/` included) refused, naming the module and the part that read
   * it.
   */
  private readAssets(modules: ModuleExports[]): string[] {
    const out = new Set<string>();
    for (const module of modules) {
      for (const asset of module.assets) {
        const location = RenderAssets.locate(asset.path, this.project);
        const reader = asset.reader === null ? module.module : `${module.module}: '${asset.reader}'`;
        switch (location.kind) {
          case 'missing':
            break;
          case 'package':
            throw new PackageBuildError(
              `${reader} reads ${RenderAssets.describePackageFile(location)}, which belongs to ` +
                `\`${location.package.name}\` ${location.package.version}: a package ships only its own files.`,
            );
          case 'outside':
            throw new PackageBuildError(`${reader} reads ${this.describeOutside(asset.path)}: a package ships only its own files.`);
          case 'node-modules':
            throw new PackageBuildError(
              `${reader} reads ${location.path}, which lies in node_modules: a package ships only its own files. ` +
                'Copy it into the project and read the copy.',
            );
          case 'project':
            this.checkNotReserved(location.path, `${reader} reads it`);
            out.add(location.path);
            break;
        }
      }
    }
    return [...out];
  }

  /**
   * A file read from beyond the project, for a sentence: by its project
   * path when the engine read it under the project (a link leads out),
   * else by its absolute path. The engine's root may be the project as
   * given or as the filesystem names it; either counts.
   */
  private describeOutside(assetAbs: string): string {
    const named = normalizePath(assetAbs);
    for (const root of new Set([this.project, normalizePath(resolve(this.inputs.projectPath))])) {
      const rel = normalizePath(relative(root, named));
      if (!ModuleClosure.isOutsideProject(rel) && !isAbsolute(rel)) {
        return `${rel}, which links to a file outside the project`;
      }
    }
    return `${named}, which lies outside the project`;
  }

  // ---------------------------------------------------------------------------
  // The warnings
  // ---------------------------------------------------------------------------

  /** Each module's fields without a useful description (`FeatureDocs`): one warning per module, in module order. */
  private undocumented(modules: ModuleExports[]): PackWarning[] {
    const out: PackWarning[] = [];
    for (const module of modules) {
      const fields = [
        ...module.features.flatMap((f) => FeatureDocs.missing(f.meta, f.exportName)),
        ...module.parts.flatMap((p) => PackageBuilder.undocumentedOf(p)),
      ];
      if (fields.length > 0) {
        out.push({ code: 'undocumented-fields', file: module.module, message: FeatureDocs.describe(fields, module.module), fields });
      }
    }
    return out;
  }

  /**
   * A part's or assembly's fields without a useful description: its
   * `param()` interface; for a generated definition, its own description,
   * and a generated assembly's values (a generated part's values are its
   * feature's, warned about with the feature).
   */
  private static undocumentedOf(part: PackageManifestPart): DocGap[] {
    if (part.definitionKind !== 'generated' || !part.schema) {
      return FeatureDocs.missingParams(part.params ?? [], part.exportName);
    }
    const gaps = FeatureDocs.missing(part.schema as unknown as FeatureMetaSnapshot, part.exportName);
    return part.kind === 'assembly' ? gaps : gaps.filter((gap) => gap.kind === 'feature');
  }

  /** Each relative link or image in a doc page that leads to no file of the archive, or out of the package. */
  private docLinks(files: Record<string, Uint8Array>): PackWarning[] {
    const out: PackWarning[] = [];
    for (const page of Object.keys(files).sort()) {
      if (!PackageLayout.isDocPage(page)) {
        continue;
      }
      for (const link of DocLinks.scan(Bytes.toText(files[page]))) {
        const target = DocLinks.resolve(page, link.target);
        if (target === null || (target.kind === 'file' && files[target.path] !== undefined)) {
          continue;
        }
        const where = target.kind === 'outside' ? 'which leads outside the package' : 'which leads to no file the package ships';
        out.push({
          code: 'docs-link',
          file: page,
          message: `${page}:${link.line} links to ${link.target}, ${where}.`,
          target: link.target,
          line: link.line,
        });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // The generated files and the archive
  // ---------------------------------------------------------------------------

  private async archive(
    shipped: string[],
    features: PackageManifestFeature[],
    parts: PackageManifestPart[],
    provided: ProviderExports = { providers: [], outputs: [] },
  ): Promise<Omit<PackPackageResult, 'warnings'>> {
    const files: Record<string, Uint8Array> = {};
    for (const rel of shipped) {
      files[rel] = await platform.files.readBytesLater(join(this.project, rel));
    }
    files[PackageLayout.ENTRY] = Bytes.ofText(this.entrySource(features, parts));
    files[PackageLayout.CONFIG] = Bytes.ofText(this.reducedConfig());
    const manifest = await this.manifest(files, features, parts, provided);
    files[PackageLayout.MANIFEST] = Bytes.ofText(JSON.stringify(manifest, null, 2) + '\n');

    // Folder entries are added here, dated like the files: JSZip's own
    // (`createFolders`) would be dated by the clock.
    const zip = new JSZip();
    const date = PackageBuilder.ENTRY_DATE;
    for (const rel of Object.keys(files).sort()) {
      for (const folder of PackageBuilder.folders(rel)) {
        if (zip.files[folder] === undefined) {
          zip.file(folder, null, { dir: true, date, createFolders: false });
        }
      }
      zip.file(rel, files[rel], { date, createFolders: false });
    }
    const bytes = await zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    return { manifest, zip: bytes, files };
  }

  /** The folders above an archive path, outermost first: `a/b/c.js` → `a/`, `a/b/`. */
  private static folders(rel: string): string[] {
    const parts = rel.split('/').slice(0, -1);
    return parts.map((_, i) => parts.slice(0, i + 1).join('/') + '/');
  }

  /** `index.js`: one named re-export line per module, modules and names sorted. */
  private entrySource(features: PackageManifestFeature[], parts: PackageManifestPart[]): string {
    const byModule = new Map<string, string[]>();
    for (const { module, exportName } of [...features, ...parts]) {
      byModule.set(module, [...(byModule.get(module) ?? []), exportName]);
    }
    const lines = [...byModule.keys()].sort().map((module) => {
      const names = byModule.get(module)!.sort().join(', ');
      return `export { ${names} } from ${JSON.stringify(`./${module}`)};`;
    });
    return [
      `// Generated by \`fluidcad pack\`: every feature, part and assembly ${this.info.name} exports, by name.`,
      ...lines,
      '',
    ].join('\n');
  }

  /** The package root's `fluidcad.json`: the unit made explicit, and the project's materials. */
  private reducedConfig(): string {
    const reduced = {
      unit: this.config.unit ?? 'mm',
      ...(this.config.materials !== null ? { materials: this.config.materials } : {}),
    };
    return JSON.stringify(reduced, null, 2) + '\n';
  }

  private async manifest(
    files: Record<string, Uint8Array>,
    features: PackageManifestFeature[],
    parts: PackageManifestPart[],
    provided: ProviderExports,
  ): Promise<PackageManifest> {
    const info = this.info;
    const optional: Partial<PackageManifest> = {};
    for (const key of ['description', 'license', 'author', 'homepage', 'keywords'] as const) {
      if (info[key] !== undefined) {
        (optional as any)[key] = info[key];
      }
    }
    const contents: PackageManifest['contents'] = [];
    if (features.length > 0) {
      contents.push('features');
    }
    if (parts.length > 0) {
      contents.push('parts');
    }
    // Each key only when it holds something: a package that declares none
    // packs to the bytes it always did. The workspace API goes with the workspaces.
    const { permissions, workspaces, commands, documents = [] } = this.contributions();
    const contributed: Partial<PackageManifest> = {
      ...(workspaces.length > 0 ? { workspaceApi: WORKSPACE_API_VERSION } : {}),
      ...(permissions.length > 0 ? { permissions } : {}),
      ...(workspaces.length > 0 ? { workspaces } : {}),
      ...(commands.length > 0 ? { commands } : {}),
      ...(documents.length > 0 ? { documents } : {}),
      ...(provided.providers.length > 0 ? { providers: [...provided.providers].sort((a, b) => PackageBuilder.byModuleThenName(a, b)) } : {}),
      ...(provided.outputs.length > 0 ? { outputs: [...provided.outputs].sort((a, b) => PackageBuilder.byModuleThenName(a, b)) } : {}),
    };
    return {
      manifestVersion: PackageLayout.MANIFEST_VERSION,
      name: info.name,
      version: info.version,
      ...optional,
      engine: this.inputs.fluidcadVersion,
      minEngine: this.minEngine().version,
      sdkVersion: SDK_VERSION,
      unit: this.config.unit ?? 'mm',
      fileUnits: await PackageBuilder.fileUnits(files),
      contents,
      features: [...features].sort((a, b) => PackageBuilder.byModuleThenName(a, b)),
      parts: [...parts].sort((a, b) => PackageBuilder.byModuleThenName(a, b)),
      ...contributed,
      files: Object.keys(files).sort(),
    };
  }

  /** Every shipped model script's `unit()` declaration, read statically. A page's script in `ui/` is no model and declares none. */
  private static async fileUnits(files: Record<string, Uint8Array>): Promise<Record<string, LengthUnit>> {
    const units: Record<string, LengthUnit> = {};
    for (const rel of Object.keys(files).sort()) {
      if (!isScriptPath(rel) || PackageLayout.isUiPath(rel)) {
        continue;
      }
      const unit = await readDeclaredUnit(Bytes.toText(files[rel]));
      if (unit) {
        units[rel] = unit;
      }
    }
    return units;
  }

  private static byModuleThenName(a: { module: string; exportName: string }, b: { module: string; exportName: string }): number {
    return a.module === b.module
      ? (a.exportName < b.exportName ? -1 : a.exportName > b.exportName ? 1 : 0)
      : (a.module < b.module ? -1 : 1);
  }

  /** The project as the filesystem names it, so esbuild's realpath'd inputs stay relative to it. */
  private static canonical(projectPath: string): string {
    try {
      return normalizePath(platform.files.canonical(projectPath));
    } catch {
      return normalizePath(projectPath);
    }
  }
}
