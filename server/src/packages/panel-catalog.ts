import fs from 'fs';
import path from 'path';
import { PANEL_API_VERSION } from '../../../lib/dist/sdk/version.js';
import { readProjectConfig } from '../project-config.ts';
import {
  PackageContributions,
  type PackageCommand,
  type PackageContributionSet,
  type PackageDocument,
  type PackagePanel,
  type PackagePermission,
} from './package-contributions.ts';
import { PackageLayout } from './package-manifest.ts';
import { PackageOffers, type PackageRef } from './package-offers.ts';
import { PackageProviders } from './package-providers.ts';
import { PackageResolver } from './resolver.ts';

/** What every entry of the catalog says of where it comes from. */
type CatalogSource = {
  /**
   * The package it belongs to, and whether the project pins it
   * (`dependency`) or it is the library's newest version of one the project
   * does not pin (`library`); null for the open workspace's own package,
   * which is read from its `fluidcad.json`.
   */
  package: PackageRef | null;
  /** What the package's panels may ask of the host. */
  permissions: PackagePermission[];
  /**
   * Why the package can't be used here (its files differ from the pin, or
   * this engine is too old), worded as the render would refuse it: the
   * page says so instead of opening anything of it. On a panel, also why
   * the package's panels alone can't open here: they were packed against a
   * newer panel API than this engine's.
   */
  problem?: string;
};

/** A panel as the page reads it: the declaration, with its id keyed by its package (`@acme/nest:sheets`). */
export type PanelCatalogEntry = PackagePanel & CatalogSource;

/**
 * A command as the page reads it: the declaration, with its id keyed by its
 * package (`@acme/nest:nest`), and so the panel its `run` opens. An output
 * a `run` names stays as written.
 */
export type CommandCatalogEntry = PackageCommand & CatalogSource;

export type PanelCatalogList = { panels: PanelCatalogEntry[]; commands: CommandCatalogEntry[] };

/** Where a catalog asset is, or the answer that refuses it. */
export type PanelAssetLookup = { file: string } | { status: number; error: string };

/** A package of the catalog that declares a panel, as the route serving its pages reads it. */
export type PanelPages = {
  name: string;
  /** The directory `ui/` sits in: the installed package, or the workspace. */
  directory: string;
  /** The package paths it ships, from its manifest; null for the workspace, which ships what `ui/` holds. */
  files: readonly string[] | null;
  /** Why the package can't be used here; its pages are then not served. */
  problem?: string;
};

/**
 * A kind of document a package of the catalog declares, as the file kinds
 * registry takes it (`PackageFileKinds`): the declaration, its package, and
 * where the package's files are.
 */
export type CatalogDocument = {
  /** The package's name, which keys the kind and the panel it opens. */
  name: string;
  /** As on every entry of the catalog: null for the open workspace's own package. */
  package: PackageRef | null;
  document: PackageDocument;
  /** The directory `ui/` sits in: the installed package, or the workspace. */
  directory: string;
  /** Why the panel the document opens can't open here: the package's problem, or its panels'. */
  problem?: string;
};

/** One package the catalog reads: its name, what it declares, and where its files are. */
type Contributor = CatalogSource & {
  name: string;
  contributions: PackageContributionSet;
  /**
   * Why its panels, and they alone, can't open here: they were packed
   * against a newer panel API than this engine's, or one of its provider
   * modules did not load (`PackageProviders.problemOf`). Its commands, its
   * icons and the rest of the package are untouched; a command that opens
   * one of these panels is refused on the page with the panel's launcher.
   */
  panelProblem?: string;
  /** The directory `ui/` sits in: the installed package, or the workspace. */
  directory: string;
  /** The package paths it ships, from its manifest; null for the workspace, which ships what `ui/` holds. */
  files: readonly string[] | null;
};

/**
 * The panels and commands the packages of a project add to the page, read
 * from their declarations without running any package code:
 *
 * - every package the feature catalog offers features from
 *   (`PackageOffers`): the ones the project pins, at the pinned version,
 *   then the newest version of each package in the user library it does
 *   not pin, each from its installed manifest. An entry says which it is
 *   (`package.availability`);
 * - the open workspace's own package, when the workspace is one, from the
 *   `package` block of its `fluidcad.json`: the author has not packed, and
 *   tries a panel from the workspace's own `ui/` folder.
 *
 * Ids are keyed by the package (`PackageContributions.keyOf`), so two
 * packages' panels never share one. A pin of the workspace's own name is
 * left out: the author's block is the one being tried.
 *
 * A package packed against a newer panel API than this engine's
 * (`PANEL_API_VERSION`) has its panels listed with a `problem` saying so,
 * and nothing else of it changes: its features and parts do not depend on
 * its panels. So does a package one of whose provider modules did not load
 * in the engine (`PackageProviders`): its panels would ask what it could
 * not tell.
 *
 * A panel's `when` that is no core fact names one of the package's own
 * providers by its plain id; it is keyed by the package here
 * (`PackageContributions.factOf`), as the engine keys the provider, which
 * tells the fact by its key.
 */
export class PanelCatalog {
  /** The catalog of `project`: the pins (by name), the library's packages (by name), then the workspace's own; empty without a project. */
  static of(project: string | null, resolver?: PackageResolver): PanelCatalogList {
    const panels: PanelCatalogEntry[] = [];
    const commands: CommandCatalogEntry[] = [];
    for (const contributor of PanelCatalog.contributors(project, resolver)) {
      const source: CatalogSource = {
        package: contributor.package,
        permissions: [...contributor.permissions],
        ...(contributor.problem !== undefined ? { problem: contributor.problem } : {}),
      };
      const key = (id: string) => PackageContributions.keyOf(contributor.name, id);
      const panelSource: CatalogSource = contributor.problem === undefined && contributor.panelProblem !== undefined
        ? { ...source, problem: contributor.panelProblem }
        : source;
      for (const panel of contributor.contributions.panels) {
        const when = panel.when !== undefined ? { when: PackageContributions.factOf(contributor.name, panel.when) } : {};
        panels.push({ ...panel, id: key(panel.id), ...when, ...panelSource });
      }
      for (const command of contributor.contributions.commands) {
        const run = 'panel' in command.run ? { ...command.run, panel: key(command.run.panel) } : command.run;
        commands.push({ ...command, id: key(command.id), run, ...source });
      }
    }
    return { panels, commands };
  }

  /**
   * The file behind an icon of the package that declares the panel or
   * command `key`. `packagePath` must be a path under `ui/` that the
   * package ships (its manifest lists it; for the workspace's own package,
   * `ui/` holds it), and the file must stay inside the package's `ui/`
   * once links are resolved. A package that can't be used here serves
   * nothing.
   */
  static asset(project: string | null, key: string, packagePath: string, resolver?: PackageResolver): PanelAssetLookup {
    const { packageName, id } = PackageContributions.parseKey(key);
    const contributor = PanelCatalog.contributors(project, resolver).find((candidate) =>
      candidate.name === packageName
      && (candidate.contributions.panels.some((panel) => panel.id === id)
        || candidate.contributions.commands.some((command) => command.id === id)));
    if (!contributor) {
      return { status: 404, error: `no panel or command '${key}' in this workspace` };
    }
    if (contributor.problem !== undefined) {
      return { status: 404, error: contributor.problem };
    }
    if (!PackageContributions.isUiPath(packagePath)) {
      return { status: 403, error: `'${packagePath}' is not a path under ${PackageLayout.UI}/` };
    }
    const shipped = contributor.files ?? PackageLayout.uiIn(contributor.directory);
    if (!shipped.includes(packagePath)) {
      return { status: 404, error: `${contributor.name} ships no '${packagePath}'` };
    }
    const directory = path.join(contributor.directory, PackageLayout.UI);
    let realDirectory: string;
    let realFile: string;
    try {
      realDirectory = fs.realpathSync(directory);
      realFile = fs.realpathSync(path.join(contributor.directory, packagePath));
    } catch {
      return { status: 404, error: `'${packagePath}' does not exist in ${contributor.name}` };
    }
    if (!realFile.startsWith(realDirectory + path.sep)) {
      return { status: 403, error: `'${packagePath}' leads outside ${contributor.name}'s ${PackageLayout.UI}/` };
    }
    return { file: realFile };
  }

  /**
   * Where the pages of a package are, for the route that serves them
   * (`PackageUi`): the package of the catalog that declares a panel, by its
   * name and, for an installed one, its exact version; `version` null asks
   * for the open workspace's own package. Null when the catalog lists no
   * such package, so nothing of a package the page is not offered is served.
   */
  static pages(project: string | null, name: string | null, version: string | null, resolver?: PackageResolver): PanelPages | null {
    const contributor = PanelCatalog.contributors(project, resolver).find((candidate) =>
      candidate.contributions.panels.length > 0
      && (version === null
        ? candidate.package === null
        : candidate.package !== null && candidate.name === name && candidate.package.version === version));
    if (!contributor) {
      return null;
    }
    return {
      name: contributor.name,
      directory: contributor.directory,
      files: contributor.files,
      ...(contributor.problem !== undefined ? { problem: contributor.problem } : {}),
    };
  }

  /**
   * The kinds of document the packages of the catalog declare: the pins'
   * first, then the workspace's own, then the library's packages the
   * project does not pin, each package's in its declaration order. The
   * first to declare a suffix keeps it (`PackageFileKinds`), so a package
   * that is only in the library never takes a suffix the project chose: one
   * it pins, or one its own package declares.
   */
  static documents(project: string | null, resolver?: PackageResolver): CatalogDocument[] {
    const rank = (contributor: Contributor): number => (contributor.package === null ? 1 : contributor.package.availability === 'library' ? 2 : 0);
    const contributors = PanelCatalog.contributors(project, resolver);
    const ordered = contributors.map((contributor, index) => ({ contributor, index }))
      .sort((a, b) => rank(a.contributor) - rank(b.contributor) || a.index - b.index)
      .map(({ contributor }) => contributor);
    const out: CatalogDocument[] = [];
    for (const contributor of ordered) {
      const problem = contributor.problem ?? contributor.panelProblem;
      for (const document of contributor.contributions.documents ?? []) {
        out.push({
          name: contributor.name,
          package: contributor.package,
          document,
          directory: contributor.directory,
          ...(problem !== undefined ? { problem } : {}),
        });
      }
    }
    return out;
  }

  /** Why a package's panels stay off on this engine, while the rest of it works. */
  static newerPanelApiSentence(name: string, version: string, panelApi: number): string {
    return `${name} ${version}'s panels need a newer FluidCAD (panel API ${panelApi}; this one has ${PANEL_API_VERSION}). `
      + 'Its features and parts still work.';
  }

  /** The packages the catalog reads, in its order; the ones that declare nothing left out. */
  private static contributors(project: string | null, resolver?: PackageResolver): Contributor[] {
    if (!project) {
      return [];
    }
    const config = readProjectConfig(project);
    const own = config.package ?? null;
    const out: Contributor[] = [];
    const offers = resolver ? PackageOffers.of(project, resolver) : PackageOffers.of(project);
    for (const offer of offers) {
      if (offer.name === own?.name) {
        continue;
      }
      const panelApi = PackageContributions.newerPanelApi(offer.manifest, PANEL_API_VERSION);
      const panelProblem = panelApi !== null
        ? PanelCatalog.newerPanelApiSentence(offer.name, offer.version, panelApi)
        : PackageProviders.problemOf(offer.name, offer.version);
      out.push({
        name: offer.name,
        package: { name: offer.name, version: offer.version, availability: offer.availability },
        contributions: PackageContributions.read(offer.manifest),
        permissions: PackageContributions.read(offer.manifest).permissions,
        directory: offer.directory,
        files: Array.isArray(offer.manifest.files) ? offer.manifest.files : [],
        ...(offer.problem !== undefined ? { problem: offer.problem } : {}),
        ...(panelProblem !== null ? { panelProblem } : {}),
      });
    }
    if (own?.contributions) {
      const panelProblem = PackageProviders.problemOf(own.name, null);
      out.push({
        name: own.name,
        package: null,
        contributions: own.contributions,
        permissions: own.contributions.permissions,
        directory: project,
        files: null,
        ...(panelProblem !== null ? { panelProblem } : {}),
      });
    }
    return out.filter((contributor) => contributor.contributions.panels.length > 0 || contributor.contributions.commands.length > 0);
  }
}
