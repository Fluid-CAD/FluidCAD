import path from 'path';
import { platform, type FileEntry } from '../../../lib/dist/platform/index.js';
import type { FeatureMetaSnapshot, GeneratedSchema } from '../../../lib/dist/index.js';
import type { CatalogParamDef } from '../part-catalog/scan.ts';
import type { LengthUnit } from '../project-config.ts';
import { ProjectNames } from '../project-names.ts';
import {
  PackageContributions,
  type PackageCommand,
  type PackageDocument,
  type PackageWorkspace,
  type PackagePermission,
} from './package-contributions.ts';
import { PackageName } from './package-name.ts';

/** One feature builder a package exports, as its manifest snapshots it. */
export type PackageManifestFeature = {
  /**
   * The feature's plain id (`gear`), as its class declares it. An installed
   * package's features are keyed by the package at load time
   * (`@acme/gears:gear`, `FeatureKey`); the manifest never holds a key.
   */
  id: string;
  /** The name `index.js` re-exports the builder by. */
  exportName: string;
  /** The declaring module, package-relative: what the feature's images resolve against. */
  module: string;
  meta: FeatureMetaSnapshot;
};

/**
 * One row of a definition's `configurations()` table: the name
 * `insert(def, name)` takes and the `{ label: value }` cells it sets (a
 * parameter the row leaves out keeps its literal).
 */
export type PackageManifestConfiguration = {
  name: string;
  values: Record<string, unknown>;
};

/** One part or assembly definition a package exports. */
export type PackageManifestPart = {
  exportName: string;
  module: string;
  /** The `part('…')` or `assembly('…')` name, display only; the export name when it has none. */
  name: string;
  kind: 'part' | 'assembly';
  /** `value`: inserted as `insert(name)`; `factory`: as `insert(name())`. */
  exportKind: 'value' | 'factory';
  /** The definition's `param()` interface, defaults included. */
  params: CatalogParamDef[];
  /**
   * The definition's `configurations()` rows in declaration order, as the
   * pack's render declared them; absent when it declares no table. The hub
   * offers them as the model's configurations in its viewer.
   */
  configurations?: PackageManifestConfiguration[];
  /**
   * `'generated'` for a generated definition — a `definePart` in `parts/`
   * (`kind: 'part'`), a `defineAssembly` in `assemblies/` (`kind:
   * 'assembly'`) — whose interface is {@link schema}, not `params`; absent
   * for a `part()` or `assembly()` definition. The three fields below come
   * with it.
   */
  definitionKind?: 'generated';
  /**
   * A generated definition's schema snapshot (lib `GeneratedSchema`): its
   * values by id, its dialog, its label, icon and description, its
   * connectors. Image paths in it are as the author wrote them, relative to
   * one of {@link assetModules}; {@link images} has them resolved.
   */
  schema?: GeneratedSchema;
  /**
   * The modules the schema's images resolve against, package-relative (lib
   * `GeneratedAssetModules`): `definition`, the module that calls
   * `definePart()` / `defineAssembly()`, and `class`, the one that declares
   * the class's values; null for a base its schema has no image under.
   */
  assetModules?: { definition: string | null; class: string | null };
  /** Every image the schema declares, resolved, package-relative and sorted: each a file of the archive. */
  images?: string[];
};

/**
 * One provider a package's `providers/` folder exports, as its manifest
 * lists it: what a reader that runs no code (the catalogs, the workspace
 * checks, the hub) knows of it. The engine evaluates the module itself and
 * registers what it exports (`PackageProviders`).
 */
export type PackageManifestProvider = {
  /**
   * The provider's plain id (`sheets`), as its source declares it. The
   * engine keys it by the package at load time (`@acme/nest:sheets`); the
   * manifest never holds a key.
   */
  id: string;
  /** The name its module exports it by. */
  exportName: string;
  /** The declaring module, package-relative: `providers/sheets.provider.js`. */
  module: string;
  /** Whether it tells a scene fact, named by its key, that a workspace's `when` may wait on. */
  fact: boolean;
};

/** One output a package's `providers/` folder exports, as its manifest lists it. */
export type PackageManifestOutput = {
  /** The output's plain id; keyed by the package at load time, as a provider's. */
  id: string;
  exportName: string;
  /** The declaring module, package-relative. */
  module: string;
  /** What the Export dialog calls it. */
  title: string;
  /** The formats it writes, by file extension. */
  formats: string[];
  /** The plain id of the package's provider it writes from; absent for an output that writes from its input alone. */
  from?: string;
  /** `true` for an output that takes the data a request hands it (`input: true`): it may leave `from` out. */
  input?: true;
};

/**
 * A package archive's `manifest.json` (research §2): what installers, the
 * catalogs, upgrades and the hub read. Generated by `fluidcad pack`; the
 * author never writes it. Identity is copied from the project's
 * `package` block, which stays the only place an author writes it.
 *
 * `manifestVersion` is what tells a package from an archive of the old
 * model packer, whose `manifest.json` has a `schemaVersion` instead.
 *
 * Nothing in it records when it was packed, so packing the same tree twice
 * gives the same archive and the same tree hash. Archives packed before
 * that carry a `createdAt`; readers ignore it, like any field they don't
 * know.
 */
export type PackageManifest = {
  manifestVersion: 1;
  /** The package's name, `@acme/gears` (HD30). */
  name: string;
  version: string;
  description?: string;
  license?: string;
  author?: string;
  homepage?: string;
  keywords?: string[];
  /** The engine the package was packed and checked on. */
  engine: string;
  /** The lowest engine it supports: the block's `minEngine`, else the project's engine pin, else {@link engine}. */
  minEngine: string;
  /** `SDK_VERSION` of the packing engine (K10). */
  sdkVersion: number;
  /** The unit every file without its own `unit()` is in. */
  unit: LengthUnit;
  /** Per-file `unit()` declarations, by package path; empty when no file declares one. */
  fileUnits: Record<string, LengthUnit>;
  /** What the package offers: `features`, `parts` (assemblies count as parts), or both. */
  contents: ('features' | 'parts')[];
  features: PackageManifestFeature[];
  parts: PackageManifestPart[];
  /**
   * `WORKSPACE_API_VERSION` of the packing engine, written only when the
   * package has workspaces: an engine whose own is lower refuses the workspaces and
   * loads the rest. A manifest with workspaces and no `workspaceApi` was packed
   * before it was written, against version 1.
   */
  workspaceApi?: number;
  /**
   * What the package's workspaces may ask of the host (`PackageContributions`);
   * absent when the package declares none. This key and the two below are
   * copied, checked, from the `package` block, and each is written only
   * when it holds something, so a package without workspaces has none of them.
   */
  permissions?: PackagePermission[];
  /** The workspaces the package adds, each a page under `ui/`, `slot` filled in. */
  workspaces?: PackageWorkspace[];
  /** The commands the package adds, which exist while no workspace is open. */
  commands?: PackageCommand[];
  /**
   * The kinds of document the package adds, `subject` filled in: a file of
   * one's suffix opens one of its workspaces. Copied, checked, from the block,
   * and written only when it holds one, as the three above.
   */
  documents?: PackageDocument[];
  /**
   * The providers the package's `providers/` folder exports, plain ids,
   * each module's in export order; written only when there is one. Their
   * modules run in the engine of every project whose catalogs offer the
   * package (its pins, the library's packages it does not pin), whether a
   * model imports the package or not.
   */
  providers?: PackageManifestProvider[];
  /** The outputs the package's `providers/` folder exports; written only when there is one. */
  outputs?: PackageManifestOutput[];
  /** Every file of the archive except `manifest.json` itself, sorted. */
  files: string[];
};

/**
 * The shape a manifest's generated entry must have
 * ({@link PackageManifestPart.definitionKind}): what the installer refuses
 * an archive for, and what the manifest reader drops. The engine reads the
 * schema off the evaluated module at use; the manifest's copy is for
 * readers that never evaluate (the catalogs, the hub), so it must hold
 * together.
 *
 * The rules: `definitionKind` is `'generated'` or absent; a generated entry
 * has a `schema` object whose `definitionKind` is `'generated'`, whose
 * `kind` is the entry's own, with a string `id` and `label`, a `params`
 * object and a `layout` list; `assetModules` names package paths (or
 * null); and `images` lists package paths, each one of the archive's
 * `files` when the files are known.
 */
export class GeneratedManifestEntry {
  /** Why `part` is a malformed generated entry, as a sentence naming it; null when it is well formed, or no generated entry. */
  static problemOf(part: Record<string, any>, files?: readonly string[]): string | null {
    if (part.definitionKind === undefined) {
      return null;
    }
    const name = typeof part.exportName === 'string' ? `'${part.exportName}'` : 'a part';
    if (part.definitionKind !== 'generated') {
      return `${name}'s definitionKind ${JSON.stringify(part.definitionKind)} isn't one FluidCAD knows`;
    }
    const schema = part.schema;
    if (!GeneratedManifestEntry.isObject(schema) || schema.definitionKind !== 'generated' || schema.kind !== part.kind
      || typeof schema.id !== 'string' || typeof schema.label !== 'string'
      || !GeneratedManifestEntry.isObject(schema.params) || !Array.isArray(schema.layout)) {
      return `${name} is a generated ${part.kind ?? 'definition'} without a well-formed schema`;
    }
    const modules = part.assetModules;
    if (modules !== undefined && (!GeneratedManifestEntry.isObject(modules)
      || !['definition', 'class'].every((base) => modules[base] === null || modules[base] === undefined || typeof modules[base] === 'string'))) {
      return `${name}'s assetModules aren't package paths`;
    }
    const images = part.images ?? [];
    if (!Array.isArray(images) || !images.every((image: unknown) => typeof image === 'string')) {
      return `${name}'s images aren't a list of package paths`;
    }
    const missing = files ? images.find((image: string) => !files.includes(image)) : undefined;
    if (missing !== undefined) {
      return `${name} declares the image ${missing}, which the package doesn't ship`;
    }
    return null;
  }

  private static isObject(value: unknown): value is Record<string, any> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
}

/** One of the folders a package keeps its modules in (HD20): the three it exports from, and `providers/`. */
export type PackageFolder = 'features' | 'parts' | 'assemblies' | 'providers';

/** A module whose suffix belongs in another of the four folders. */
export type MisplacedModule = {
  /** Project-relative, POSIX. */
  path: string;
  /** The folder it sits in. */
  folder: PackageFolder;
  /** The folder its suffix belongs in. */
  belongsIn: PackageFolder;
};

/** A package's manifest entries by folder, as `fluidcad pack` lists them. */
export type PackageContents = {
  features: { id: string; exportName: string; module: string }[];
  parts: { exportName: string; name: string; module: string; params: number }[];
  assemblies: { exportName: string; name: string; module: string; params: number }[];
  /** The parts and assemblies together: a package needs one of them, or a workspace, to publish (`no-models`). */
  models: number;
  /** The author's doc pages, `docs/**\/*.md` in `files` order ({@link PackageLayout.docPagesOf}); empty for a package without `docs/`. */
  docs: string[];
  /** The workspaces the package adds, in manifest order; empty for a package without any. */
  workspaces: { id: string; title: string }[];
  /** The kinds of document the package adds, in manifest order; absent for a package without any. */
  documents?: { id: string; suffix: string; title: string }[];
  /** The providers its `providers/` folder exports, in manifest order; absent for a package without any. */
  providers?: { id: string; module: string; fact: boolean }[];
  /** The outputs its `providers/` folder exports, in manifest order; absent for a package without any. */
  outputs?: { id: string; module: string; title: string; formats: string[] }[];
};

/**
 * Where things are in a package, which is also the archive and the
 * installed directory, byte for byte.
 *
 * **The three folders (HD20).** A package keeps its feature modules in
 * `features/`, its parts in `parts/` and its assemblies in `assemblies/`,
 * nested folders and plain `.js` helpers allowed inside each. The folders
 * decide what it exports: every module in them whose suffix fits its
 * folder. Every script pack ships must live in one of them or in
 * `providers/` (below), and a module whose suffix belongs in another folder
 * is refused.
 *
 * **The root.** The three generated files sit at the root and those paths
 * are reserved: pack refuses a project file that would land on one.
 * README, LICENSE and CHANGELOG ship beside them.
 *
 * **Generated definitions.** A `definePart` export is a part and a
 * `defineAssembly` export an assembly, by their folders as any other. Their
 * images — a schema's icon, option pictures, asides and layout images — may
 * climb out of their module's directory (`'../features/icons/gear.png'`)
 * but never out of the package: each ships at its project path, and the
 * manifest entry lists them ({@link PackageManifestPart.images}).
 *
 * **Assets.** The files a part or assembly reads as it builds that no
 * import shows — a `load()`'s imported geometry, `imports/<name>.brep` with
 * its `.colors.json` and `.import.json` sidecars, and a `text()`'s font file
 * at the path the part names it by — ship at their project path, which
 * may lie outside the three folders: `imports/` sits at the root, beside
 * the generated files. The folder rule is for scripts; an asset is never
 * one. The manifest has no field of its own for them: they are entries of
 * `files` like any other.
 *
 * **`docs/` (package-docs DOC6).** An optional fourth folder that holds no
 * modules: the author's markdown pages (`.md`) and the images they show
 * (the feature image types), nested folders allowed. Pack ships all of it,
 * and readers find the pages as the `docs/**\/*.md` entries of `files`;
 * the manifest has no field of its own for them. A script there is
 * `outside-layout`, any other file type `docs-file`, and a page, an image
 * or the folder over its cap `docs-too-large` — the hub's port
 * (`api/src/format/package-layout.ts`) mirrors these rules, their codes,
 * their caps and their sentences.
 *
 * **`providers/` (package providers and outputs).** A fourth folder of
 * modules, `*.provider.js`, each exporting the providers and outputs it
 * defines (lib `Provider`, `Output`), plain `.js` helpers allowed beside
 * them. Pack evaluates each and lists what it exports in the manifest
 * (`providers`, `outputs`); `index.js` does not re-export them, since a
 * model has no use for them. The engine evaluates them itself, for every
 * package the project's catalogs offer, whether a model imports the
 * package or not. A provider module elsewhere, or another module in
 * `providers/`, is `wrong-folder`.
 *
 * **`ui/` (package workspaces).** An optional fifth folder, for the pages of
 * the workspaces a package declares (`PackageContributions`) and everything
 * those pages load: HTML, styles, scripts, JSON, pictures and fonts
 * ({@link UI_FILE}), nested folders allowed. Pack ships all of it when the
 * package declares a workspace, since a page names its scripts and pictures in
 * HTML, which no import shows; without one the folder stays home. Its
 * scripts are page code, not modules: nothing in the four folders may
 * import one (`outside-layout`), and they export nothing. A file of another
 * type is `ui-file`, and a file or the folder over its cap `ui-too-large`.
 * Nothing directly in it may be named `_fluidcad`, in any case
 * ({@link UI_RESERVED}): every page finds the files FluidCAD lends it
 * there, so a package's own would never be served (`ui-file`).
 *
 * Node builtins and import-free siblings only (the type imports vanish at
 * compile time): `package-fields.ts`, which the plain-JS CLI imports
 * compiled through `project-config.ts`, names the folders from here.
 */
export class PackageLayout {
  static readonly MANIFEST_VERSION = 1 as const;
  /** Generated: identity, compatibility, contents and snapshots. */
  static readonly MANIFEST = ProjectNames.PACKAGE_MANIFEST;
  /** Generated: the package entry, named re-exports of everything the package exports. */
  static readonly ENTRY = 'index.js';
  /** Generated: `{ unit, materials }` only, what the engine reads while rendering. */
  static readonly CONFIG = 'fluidcad.json';
  static readonly RESERVED: readonly string[] = [PackageLayout.MANIFEST, PackageLayout.ENTRY, PackageLayout.CONFIG];
  static readonly EXTENSION = '.fluidpkg';

  /** The folders a package's modules live in, in the order pack lists them: the three it exports from, then `providers/`. */
  static readonly FOLDERS: readonly PackageFolder[] = ['features', 'parts', 'assemblies', 'providers'];

  /** The three folders whose modules the package entry (`index.js`) re-exports. */
  static readonly EXPORT_FOLDERS: readonly PackageFolder[] = ['features', 'parts', 'assemblies'];

  /** The folder of provider modules, whose exports the engine registers instead of a model importing them. */
  static readonly PROVIDERS: PackageFolder = 'providers';

  /** The optional docs folder: markdown pages and their images, never a module (DOC6). */
  static readonly DOCS = 'docs';
  /** A doc page: a markdown file. */
  static readonly DOC_PAGE = /\.md$/i;
  /** An image a doc page shows: the types a feature's images take. */
  static readonly DOC_IMAGE = /\.(svg|png|jpe?g|webp)$/i;
  /** A script, as the layout rules read one (the hub's own test, case and all): `.js`, `.mjs` or `.cjs`. */
  static readonly SCRIPT = /\.(?:js|mjs|cjs)$/;

  /** The largest doc page: 256 KB (the hub's `docsPageBytes`). */
  static readonly DOCS_PAGE_BYTES = 256 * 1024;
  /** The largest doc image: 2 MB (the hub's `docsImageBytes`). */
  static readonly DOCS_IMAGE_BYTES = 2 * 1024 * 1024;
  /** All of `docs/` together: 4 MB (the hub's `docsBytes`). */
  static readonly DOCS_BYTES = 4 * 1024 * 1024;
  /** The most files `docs/` may hold: 200 (the hub's `docsFiles`). */
  static readonly DOCS_FILES = 200;

  /** The optional folder of workspace pages and the files they load, never a module. */
  static readonly UI = PackageContributions.UI_FOLDER;
  /** The name directly under `ui/` that is FluidCAD's (`PackageContributions.UI_RESERVED`): a package ships nothing by it. */
  static readonly UI_RESERVED = PackageContributions.UI_RESERVED;
  /**
   * A file `ui/` may hold, by its extension: a page, and the types a page's
   * files are served as (`FILE_TYPES` in `html-view/html-document.ts`).
   */
  static readonly UI_FILE = /\.(?:html?|css|m?js|json|svg|png|jpe?g|gif|webp|avif|woff2?|ttf|otf)$/i;
  /** The extensions {@link UI_FILE} takes, for a sentence. */
  private static readonly UI_FILE_TYPES =
    '.html, .htm, .css, .js, .mjs, .json, .svg, .png, .jpg, .jpeg, .gif, .webp, .avif, .woff, .woff2, .ttf, .otf';
  /** The largest file in `ui/`: 4 MB. */
  static readonly UI_FILE_BYTES = 4 * 1024 * 1024;
  /** All of `ui/` together: 16 MB. */
  static readonly UI_BYTES = 16 * 1024 * 1024;
  /** The most files `ui/` may hold: 500. */
  static readonly UI_FILES = 500;

  /**
   * The suffix ↔ folder table: which folder each kind of module belongs in.
   * `*.fluid.js` is a part, as everywhere in FluidCAD. A script with none of
   * these suffixes is a helper, at home in any of the four.
   */
  static readonly SUFFIX_FOLDERS: readonly (readonly [suffix: string, folder: PackageFolder])[] = [
    ['.feature.js', 'features'],
    ['.part.js', 'parts'],
    ['.fluid.js', 'parts'],
    ['.assembly.js', 'assemblies'],
    ['.provider.js', 'providers'],
  ];

  /** What a module of each suffix is called in a refusal. */
  private static readonly KIND_NAMES: Record<string, { one: string; many: string }> = {
    '.feature.js': { one: 'a feature module', many: 'feature modules' },
    '.part.js': { one: 'a part', many: 'parts' },
    '.fluid.js': { one: 'a part', many: 'parts' },
    '.assembly.js': { one: 'an assembly', many: 'assemblies' },
    '.provider.js': { one: 'a provider module', many: 'provider modules' },
  };

  /** Directory names the walk never enters, besides dot-entries. */
  private static readonly SKIPPED = ['node_modules'];

  /**
   * The archive's file name, `@acme/gears` 1.2.0 →
   * `acme-gears-1.2.0.fluidpkg`: what `fluidcad pack` writes, and the hub
   * download's scratch file.
   */
  static archiveName(name: string, version: string): string {
    const scope = PackageName.scope(name);
    if (scope === null) {
      throw new Error(`${JSON.stringify(name)} is not a package name: ${PackageName.RULE}.`);
    }
    return `${scope}-${PackageName.bareOf(name)}-${version}${PackageLayout.EXTENSION}`;
  }

  static isReserved(packagePath: string): boolean {
    return PackageLayout.RESERVED.includes(packagePath);
  }

  /** The folder a package path sits in (`parts/gears/spur.part.js` → `parts`), or null outside the four. */
  static folderOf(packagePath: string): PackageFolder | null {
    const slash = packagePath.indexOf('/');
    if (slash <= 0) {
      return null;
    }
    const top = packagePath.slice(0, slash);
    return (PackageLayout.FOLDERS as readonly string[]).includes(top) ? (top as PackageFolder) : null;
  }

  /** The folder a module's suffix belongs in, or null for a helper script or any other file. */
  static folderFor(packagePath: string): PackageFolder | null {
    const suffix = PackageLayout.suffixOf(packagePath);
    return suffix === null ? null : PackageLayout.SUFFIX_FOLDERS.find(([s]) => s === suffix)![1];
  }

  /** `features/`, `parts/`, `assemblies/` and `providers/`, for a sentence. */
  static describeFolders(folders: readonly PackageFolder[] = PackageLayout.FOLDERS): string {
    const named = folders.map((f) => `${f}/`);
    return named.length <= 1 ? (named[0] ?? '') : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;
  }

  /** Which of the four folders the project has, in {@link FOLDERS} order. */
  static foldersIn(projectPath: string): PackageFolder[] {
    return PackageLayout.FOLDERS.filter((folder) => {
      try {
        return platform.files.stat(path.join(projectPath, folder))?.kind === 'directory';
      } catch {
        return false;
      }
    });
  }

  /**
   * What the package exports, project-relative and sorted: every
   * `*.feature.js` in `features/`, every `*.part.js` and `*.fluid.js` in
   * `parts/` and every `*.assembly.js` in `assemblies/`, nested folders
   * included. Dot-entries and `node_modules` are skipped. A module in the
   * wrong folder is not an export: {@link misplacedIn} lists it. The
   * provider modules are not exports ({@link providersOf}).
   */
  static exportsOf(projectPath: string): string[] {
    return PackageLayout.modulesIn(projectPath)
      .filter((rel) => PackageLayout.folderFor(rel) === PackageLayout.folderOf(rel) && PackageLayout.folderOf(rel) !== PackageLayout.PROVIDERS);
  }

  /**
   * The provider modules, project-relative and sorted: every
   * `*.provider.js` in `providers/`, nested folders included, as
   * {@link exportsOf} reads the other folders. What pack evaluates for the
   * manifest's `providers` and `outputs`, and what the open project's own
   * package loads from while its author tries it.
   */
  static providersOf(projectPath: string): string[] {
    return PackageLayout.modulesIn(projectPath).filter((rel) => PackageLayout.folderOf(rel) === PackageLayout.PROVIDERS
      && PackageLayout.folderFor(rel) === PackageLayout.PROVIDERS);
  }

  /** Whether a package path is a provider module where one belongs: `providers/**\/*.provider.js`. */
  static isProviderModule(packagePath: string): boolean {
    return PackageLayout.folderOf(packagePath) === PackageLayout.PROVIDERS && PackageLayout.folderFor(packagePath) === PackageLayout.PROVIDERS;
  }

  /**
   * The provider modules an installed manifest names (`providers[].module`
   * and `outputs[].module`), each once, in manifest order: what the engine
   * evaluates to register the package's providers and outputs. Read
   * leniently, as an older engine reads a newer manifest: a module that is
   * no provider module, or that the package does not ship, is left out. A
   * manifest from before providers names none.
   */
  static providerModulesOf(manifest: unknown): string[] {
    const record = manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest as Record<string, unknown> : {};
    const files = Array.isArray(record.files) ? record.files : [];
    const out: string[] = [];
    for (const key of ['providers', 'outputs']) {
      for (const entry of Array.isArray(record[key]) ? record[key] as unknown[] : []) {
        const module = (entry as { module?: unknown } | null)?.module;
        if (typeof module === 'string' && PackageLayout.isProviderModule(module) && files.includes(module) && !out.includes(module)) {
          out.push(module);
        }
      }
    }
    return out;
  }

  /**
   * Why an archive's manifest cannot be installed for its providers and
   * outputs, as a clause; null when nothing is wrong. Each key it has is a
   * list; each entry has a plain id unique in its list, an export name, and
   * a module that is a provider module the archive ships; an output has a
   * title, its formats, and writes from one of the package's providers, or
   * from no provider when it takes input (`input: true`).
   */
  static providersProblem(manifest: unknown, files: readonly string[]): string | null {
    const record = manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest as Record<string, any> : {};
    for (const key of ['providers', 'outputs']) {
      if (record[key] !== undefined && !Array.isArray(record[key])) {
        return `its "${key}" is not a list`;
      }
    }
    const ids = new Set<string>();
    for (const [key, noun] of [['providers', 'provider'], ['outputs', 'output']] as const) {
      const seen = new Set<string>();
      for (const entry of record[key] ?? []) {
        if (entry === null || typeof entry !== 'object' || !PackageContributions.isPlainId(entry.id)) {
          return `an entry of its "${key}" has no plain id`;
        }
        const name = `the ${noun} '${entry.id}'`;
        if (seen.has(entry.id)) {
          return `it lists ${name} twice`;
        }
        seen.add(entry.id);
        if (typeof entry.exportName !== 'string' || entry.exportName === '') {
          return `${name} has no export name`;
        }
        if (typeof entry.module !== 'string' || !PackageLayout.isProviderModule(entry.module)) {
          return `${name}'s module ${JSON.stringify(entry.module)} is not a provider module under ${PackageLayout.PROVIDERS}/`;
        }
        if (!files.includes(entry.module)) {
          return `${name} is in ${entry.module}, which the package doesn't ship`;
        }
        if (key === 'providers') {
          ids.add(entry.id);
          continue;
        }
        if (typeof entry.title !== 'string' || !Array.isArray(entry.formats) || !entry.formats.every((format: unknown) => typeof format === 'string')) {
          return `${name} has no title or no formats`;
        }
        if (entry.input !== undefined && entry.input !== true) {
          return `${name}'s input is ${JSON.stringify(entry.input)}, not true`;
        }
        if (entry.from === undefined && entry.input === true) {
          continue;
        }
        if (typeof entry.from !== 'string' || !ids.has(entry.from)) {
          return `${name} writes from ${JSON.stringify(entry.from)}, which is none of the package's providers`;
        }
      }
    }
    return null;
  }

  /** Every module in the four folders whose suffix belongs in another one, sorted. */
  static misplacedIn(projectPath: string): MisplacedModule[] {
    const out: MisplacedModule[] = [];
    for (const rel of PackageLayout.modulesIn(projectPath)) {
      const folder = PackageLayout.folderOf(rel)!;
      const belongsIn = PackageLayout.folderFor(rel)!;
      if (folder !== belongsIn) {
        out.push({ path: rel, folder, belongsIn });
      }
    }
    return out;
  }

  /** The `wrong-folder` sentence for a misplaced module. */
  static describeMisplaced(module: MisplacedModule): string {
    const kind = PackageLayout.KIND_NAMES[PackageLayout.suffixOf(module.path)!];
    return `${module.path} is ${kind.one} in ${module.folder}/, but ${kind.many} belong in ${module.belongsIn}/: move it there.`;
  }

  /** The `outside-layout` sentence for a script outside the four folders that nothing imports (the hub words it the same). */
  static describeOutsideLayout(packagePath: string): string {
    return `${packagePath} is outside ${PackageLayout.describeFolders()}: a package ships only what those folders hold. ` +
      `Move ${packagePath} into one of them.`;
  }

  /** Whether a package path sits in `docs/`. */
  static isDocsPath(packagePath: string): boolean {
    return packagePath.startsWith(`${PackageLayout.DOCS}/`);
  }

  static isDocPage(packagePath: string): boolean {
    return PackageLayout.isDocsPath(packagePath) && PackageLayout.DOC_PAGE.test(packagePath);
  }

  static isDocImage(packagePath: string): boolean {
    return PackageLayout.isDocsPath(packagePath) && PackageLayout.DOC_IMAGE.test(packagePath);
  }

  static isScript(packagePath: string): boolean {
    return PackageLayout.SCRIPT.test(packagePath);
  }

  /**
   * Every file under the project's `docs/`, project-relative and sorted,
   * nested folders included. Dot-entries and `node_modules` are skipped, as
   * in the three folders; empty without a `docs/` folder.
   */
  static docsIn(projectPath: string): string[] {
    const out: string[] = [];
    PackageLayout.walk(path.join(projectPath, PackageLayout.DOCS), PackageLayout.DOCS, out);
    return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /** A manifest's doc pages: the `docs/**\/*.md` entries of `files`, in its order. A manifest from before `docs/` has none. */
  static docPagesOf(manifest: Partial<Pick<PackageManifest, 'files'>>): string[] {
    return (manifest.files ?? []).filter((file) => PackageLayout.isDocPage(file));
  }

  /** The `docs-file` sentence: a file in `docs/` that is neither a page nor an image. */
  static describeDocsFile(packagePath: string): string {
    return `${packagePath} can't ship: ${PackageLayout.DOCS}/ holds markdown pages (.md) and the images they show ` +
      `(.svg, .png, .jpg, .jpeg, .webp) only. Move it out of ${PackageLayout.DOCS}/ or remove it.`;
  }

  /** The `docs-too-large` sentence for one page or image over its cap. */
  static describeDocsFileTooLarge(packagePath: string, bytes: number): string {
    const page = PackageLayout.DOC_PAGE.test(packagePath);
    const limit = page ? PackageLayout.DOCS_PAGE_BYTES : PackageLayout.DOCS_IMAGE_BYTES;
    return `${packagePath} is ${PackageLayout.size(bytes)}; ${page ? 'a page' : 'an image'} in ${PackageLayout.DOCS}/ can be at most ` +
      `${PackageLayout.size(limit)}. ${page ? 'Split it into smaller pages.' : 'Make it smaller.'}`;
  }

  /** The `docs-too-large` sentence for the whole folder: too many files, or too many bytes. */
  static describeDocsFolderTooLarge(files: number, bytes: number): string {
    if (files > PackageLayout.DOCS_FILES) {
      return `${PackageLayout.DOCS}/ holds ${files} files; it can hold at most ${PackageLayout.DOCS_FILES}.`;
    }
    return `${PackageLayout.DOCS}/ holds ${PackageLayout.size(bytes)}; it can hold at most ${PackageLayout.size(PackageLayout.DOCS_BYTES)}.`;
  }

  /** Whether a package path sits in `ui/`. */
  static isUiPath(packagePath: string): boolean {
    return packagePath.startsWith(`${PackageLayout.UI}/`);
  }

  /** Whether a package path is a file `ui/` may hold: inside it, of a type in {@link UI_FILE}. */
  static isUiFile(packagePath: string): boolean {
    return PackageLayout.isUiPath(packagePath) && PackageLayout.UI_FILE.test(packagePath);
  }

  /**
   * Every file under the project's `ui/`, project-relative and sorted,
   * nested folders included. Dot-entries and `node_modules` are skipped, as
   * in `docs/`; empty without a `ui/` folder.
   */
  static uiIn(projectPath: string): string[] {
    const out: string[] = [];
    PackageLayout.walk(path.join(projectPath, PackageLayout.UI), PackageLayout.UI, out);
    return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /**
   * The project path of what the project's `ui/` holds directly under
   * {@link UI_RESERVED}, a file or a folder, in any case (`ui/_FluidCAD`);
   * null when it holds nothing by that name, or there is no `ui/`.
   */
  static reservedUiEntry(projectPath: string): string | null {
    let names: string[];
    try {
      names = platform.files.list(path.join(projectPath, PackageLayout.UI)).map((entry) => entry.name);
    } catch {
      return null;
    }
    const name = names.find((entry) => entry.toLowerCase() === PackageLayout.UI_RESERVED);
    return name === undefined ? null : `${PackageLayout.UI}/${name}`;
  }

  /** The `ui-file` sentence for {@link UI_RESERVED}: the name is FluidCAD's. */
  static describeUiReserved(packagePath: string): string {
    return `${packagePath} can't ship: ${PackageLayout.UI}/${PackageLayout.UI_RESERVED} is FluidCAD's, where every workspace's page ` +
      `finds the files FluidCAD lends it (its stylesheet, ${PackageLayout.UI}/${PackageLayout.UI_RESERVED}/workspace-kit.css). Rename it.`;
  }

  /** The `ui-file` sentence: a file in `ui/` of a type a page cannot load. */
  static describeUiFile(packagePath: string): string {
    return `${packagePath} can't ship: ${PackageLayout.UI}/ holds a workspace's pages and the files they load ` +
      `(${PackageLayout.UI_FILE_TYPES}) only. Move it out of ${PackageLayout.UI}/ or remove it.`;
  }

  /** The `ui-too-large` sentence for one file over its cap. */
  static describeUiFileTooLarge(packagePath: string, bytes: number): string {
    return `${packagePath} is ${PackageLayout.size(bytes)}; a file in ${PackageLayout.UI}/ can be at most ` +
      `${PackageLayout.size(PackageLayout.UI_FILE_BYTES)}. Make it smaller.`;
  }

  /** The `ui-too-large` sentence for the whole folder: too many files, or too many bytes. */
  static describeUiFolderTooLarge(files: number, bytes: number): string {
    if (files > PackageLayout.UI_FILES) {
      return `${PackageLayout.UI}/ holds ${files} files; it can hold at most ${PackageLayout.UI_FILES}.`;
    }
    return `${PackageLayout.UI}/ holds ${PackageLayout.size(bytes)}; it can hold at most ${PackageLayout.size(PackageLayout.UI_BYTES)}.`;
  }

  /** The parts and assemblies a manifest lists: what the hub's `modelsPerVersion` caps. */
  static modelCount(manifest: Pick<PackageManifest, 'parts'>): number {
    return manifest.parts.length;
  }

  /**
   * Whether the hub has something to show for the package: a part or an
   * assembly, or a workspace. A package with neither (features or
   * providers alone) still packs, but `fluidcad publish` refuses it
   * (`no-models`), and so does the hub.
   */
  static hasModelOrWorkspace(manifest: Pick<PackageManifest, 'parts'> & Partial<Pick<PackageManifest, 'workspaces'>>): boolean {
    return PackageLayout.modelCount(manifest) > 0 || PackageContributions.read(manifest).workspaces.length > 0;
  }

  /** A manifest's entries by folder: features, parts, assemblies, each in manifest order, the doc pages, the workspaces and the kinds of document. */
  static contentsOf(manifest: Pick<PackageManifest, 'features' | 'parts'> & Partial<Pick<PackageManifest, 'files' | 'workspaces' | 'commands' | 'documents' | 'providers' | 'outputs'>>): PackageContents {
    const model = (p: PackageManifestPart) => ({
      exportName: p.exportName,
      name: p.name,
      module: p.module,
      params: p.params?.length ?? 0,
    });
    const contributed = PackageContributions.read(manifest);
    const documents = (contributed.documents ?? []).map((document) => ({ id: document.id, suffix: document.suffix, title: document.title }));
    return {
      features: manifest.features.map((f) => ({ id: f.id, exportName: f.exportName, module: f.module })),
      parts: manifest.parts.filter((p) => p.kind !== 'assembly').map(model),
      assemblies: manifest.parts.filter((p) => p.kind === 'assembly').map(model),
      models: PackageLayout.modelCount(manifest),
      docs: PackageLayout.docPagesOf(manifest),
      workspaces: contributed.workspaces.map((workspace) => ({ id: workspace.id, title: workspace.title })),
      ...(documents.length > 0 ? { documents } : {}),
      ...(manifest.providers && manifest.providers.length > 0
        ? { providers: manifest.providers.map((p) => ({ id: p.id, module: p.module, fact: p.fact === true })) }
        : {}),
      ...(manifest.outputs && manifest.outputs.length > 0
        ? { outputs: manifest.outputs.map((o) => ({ id: o.id, module: o.module, title: o.title, formats: [...o.formats] })) }
        : {}),
    };
  }

  /**
   * Bytes for a sentence, in the units the caps are written in: `300 KB`,
   * `2.4 MB`. Rounded up to a tenth, so a file one byte over a cap never
   * reads as the cap itself. The package data store's limits read the same
   * (`PackageData`).
   */
  static size(bytes: number): string {
    const [value, unit] = bytes >= 1024 * 1024 ? [bytes / (1024 * 1024), 'MB'] : [bytes / 1024, 'KB'];
    const tenths = Math.ceil(value * 10) / 10;
    return `${Number.isInteger(tenths) ? tenths : tenths.toFixed(1)} ${unit}`;
  }

  /** The module suffix of a path, or null. */
  private static suffixOf(packagePath: string): string | null {
    return PackageLayout.SUFFIX_FOLDERS.find(([suffix]) => packagePath.endsWith(suffix))?.[0] ?? null;
  }

  /** Every module with a suffix from the table inside the four folders, project-relative and sorted. */
  private static modulesIn(projectPath: string): string[] {
    const out: string[] = [];
    for (const folder of PackageLayout.foldersIn(projectPath)) {
      PackageLayout.walk(path.join(projectPath, folder), folder, out);
    }
    return out.filter((rel) => PackageLayout.suffixOf(rel) !== null).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /** Files under `dir`, as `prefix/…`. A linked file counts; a linked directory is not entered (no cycles). */
  private static walk(dir: string, prefix: string, out: string[]): void {
    let entries: FileEntry[];
    try {
      entries = platform.files.list(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || PackageLayout.SKIPPED.includes(entry.name)) {
        continue;
      }
      const abs = path.join(dir, entry.name);
      const rel = `${prefix}/${entry.name}`;
      if (entry.kind === 'directory') {
        PackageLayout.walk(abs, rel, out);
      } else if (entry.kind === 'file') {
        out.push(rel);
      } else if (entry.kind === 'link') {
        try {
          if (platform.files.stat(abs)?.kind === 'file') {
            out.push(rel);
          }
        } catch {
          // A dangling link is nothing to export.
        }
      }
    }
  }
}
