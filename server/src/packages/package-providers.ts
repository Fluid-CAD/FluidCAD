import path from 'path';
import { normalizePath } from '../normalize-path.ts';
import { readProjectConfig } from '../project-config.ts';
import { Providers } from '../../../lib/dist/sdk/provider-registry.js';
import { Outputs } from '../../../lib/dist/sdk/output-registry.js';
import { PackageLayout } from './package-manifest.ts';
import { PackageOffers, type PackageRef } from './package-offers.ts';
import type { PackageResolver } from './resolver.ts';
import type { ProviderModuleLoad } from './provider-scan.ts';

/** The slice of the engine that evaluates provider modules (`FluidCadServer.loadProviderModules`). */
export interface ProviderModuleEngine {
  /** Each module's providers and outputs as its evaluation made them, or why it did not evaluate; null before the engine is up. */
  loadProviderModules(files: readonly string[]): Promise<ProviderModuleLoad[] | null>;
}

/** One package whose provider modules the engine loads: an installed one the catalogs offer, or the project's own. */
type ProviderSource = {
  name: string;
  /** The installed package, as the catalogs name it; null for the open project's own package. */
  package: PackageRef | null;
  /** Where its files are: the installed directory, or the project. */
  directory: string;
  /** Its provider modules, package-relative. */
  modules: string[];
  /** Why it can't be used here (its files differ from the pin, this engine is too old): nothing of it loads. */
  problem?: string;
  /** What it was loaded from: loaded again when this differs. */
  signature: string;
};

/** What the engine holds of one package. */
type HeldPackage = {
  signature: string;
  version: string | null;
  /** Takes out every provider and output it registered, outputs first. */
  unregister: () => void;
  /** Why one of its modules registers nothing, for its workspaces. */
  problem?: string;
  /** The files its provider modules were built from: an edit to one loads them again (the project's own package). */
  deps: Set<string>;
};

/**
 * The providers and outputs of the project's packages, in the engine's
 * registries (lib `Providers`, `Outputs`), for every package the workspaces are
 * offered from (workspace-panels-plan D14, D20, WP 5.7a): the project's
 * pins, the newest version in the user library of each package it does not
 * pin, and the open project's own package. A model need not import a
 * package for its providers to answer queries about the scene, tell their
 * facts, and its outputs to be listed in the Export dialog.
 *
 * {@link sync} makes the registries hold exactly those packages': a package
 * that left the set (unpinned, removed) has its providers and outputs
 * taken out, one whose version or directory changed (upgraded) has the old
 * version's taken out and the new one's loaded, and one new to the set is
 * loaded. A package the catalogs offer with a problem (its files differ
 * from the pin, this engine is too old) loads nothing.
 *
 * An installed package's modules are named in its manifest (`providers`,
 * `outputs`: what pack found in its `providers/` folder); the project's
 * own are whatever its `providers/` folder holds now, loaded again when one
 * of them, or a file one imports, changes ({@link noteFileChange}). The
 * engine evaluates them through the host's module runner, which names the
 * package around each evaluation, so a provider is keyed by the package
 * that defines it (`@acme/nest:sheets`); the project's own, which the
 * runner sees as project modules, are keyed by the package block's name
 * as they are registered. A provider or an output of another package than
 * the one whose module exports it is refused.
 *
 * A module that throws as it evaluates registers nothing, and never fails
 * a render: it is logged with its package and file, and the package's
 * workspaces say why in the workspace catalog ({@link problemOf}) and stay closed.
 * Its features and parts, which do not depend on it, still work.
 *
 * The registries and this class are the process's: one project per server,
 * as everything else of it. A sync waits for the one before it.
 */
export class PackageProviders {
  private static readonly held = new Map<string, HeldPackage>();
  /** The project whose packages are held, for {@link noteFileChange}. */
  private static project: string | null = null;
  /** The project's own package must be loaded again: a file of it changed. */
  private static ownStale = false;
  private static queue: Promise<unknown> = Promise.resolve();

  /**
   * Make the registries hold exactly the providers and outputs of
   * `project`'s packages. Answers whether anything changed: a package
   * loaded, taken out or loaded again, or a problem it reports.
   */
  static sync(project: string | null, engine: ProviderModuleEngine, resolver?: PackageResolver): Promise<boolean> {
    const run = PackageProviders.queue.then(() => PackageProviders.syncNow(project, engine, resolver));
    PackageProviders.queue = run.catch((): undefined => undefined);
    return run;
  }

  /**
   * Whether a file the project's watcher saw change is one of the
   * project's own provider modules, or a file one of them was built
   * from: the next {@link sync} then loads the own package again.
   */
  static noteFileChange(absPath: string): boolean {
    const project = PackageProviders.project;
    if (project === null) {
      return false;
    }
    const file = normalizePath(absPath);
    const providersFolder = `${normalizePath(path.join(project, PackageLayout.PROVIDERS))}/`;
    const own = [...PackageProviders.held.values()].find((held) => held.version === null);
    const relevant = file.startsWith(providersFolder) || (own?.deps.has(file) ?? false);
    if (relevant) {
      PackageProviders.ownStale = true;
    }
    return relevant;
  }

  /**
   * Why the providers of package `name` registered nothing, or not all of
   * them, as a sentence its workspaces show; null when they all loaded. A
   * problem of another version than `version` (null: the project's own)
   * is not this package's.
   */
  static problemOf(name: string, version: string | null): string | null {
    const held = PackageProviders.held.get(name);
    if (held === undefined || held.version !== version) {
      return null;
    }
    return held.problem ?? null;
  }

  /** The packages whose providers and outputs are held, by name, with the version (null: the project's own). */
  static loaded(): { name: string; version: string | null; problem?: string }[] {
    return [...PackageProviders.held].map(([name, held]) => ({
      name,
      version: held.version,
      ...(held.problem !== undefined ? { problem: held.problem } : {}),
    }));
  }

  /** Take out every package's providers and outputs: a test's cleanup, or a server closing its project. */
  static unloadAll(): void {
    for (const held of PackageProviders.held.values()) {
      held.unregister();
    }
    PackageProviders.held.clear();
    PackageProviders.project = null;
    PackageProviders.ownStale = false;
  }

  /**
   * The problem sentence for a provider module that did not load
   * (`loaded` false: it threw as it evaluated), or whose exports could not
   * all be registered.
   */
  static moduleProblemSentence(name: string, version: string | null, module: string, error: string, loaded = false): string {
    const who = version === null ? name : `${name} ${version}`;
    return `${who} could not ${loaded ? 'use' : 'load'} ${module}: ${PackageProviders.oneLine(error)} `
      + 'Its workspaces stay closed until it loads; its features and parts still work.';
  }

  private static async syncNow(project: string | null, engine: ProviderModuleEngine, resolver?: PackageResolver): Promise<boolean> {
    let sources: ProviderSource[];
    try {
      sources = PackageProviders.sourcesOf(project, resolver);
    } catch (err) {
      // A config or a library that can't be read leaves the packages as they were.
      console.warn(`FluidCAD: the packages' providers could not be read: ${(err as Error)?.message ?? err}`);
      return false;
    }
    const wanted = new Map(sources.map((source) => [source.name, source]));
    const ownStale = PackageProviders.ownStale;
    PackageProviders.ownStale = false;
    PackageProviders.project = project;

    let changed = false;
    for (const [name, held] of [...PackageProviders.held]) {
      const source = wanted.get(name);
      if (source?.signature !== held.signature || (held.version === null && ownStale)) {
        held.unregister();
        PackageProviders.held.delete(name);
        changed = true;
      }
    }
    const toLoad = sources.filter((source) => !PackageProviders.held.has(source.name));
    if (toLoad.length === 0) {
      return changed;
    }
    for (const source of toLoad) {
      if (source.problem !== undefined) {
        // Nothing of it loads, and the catalogs already say why.
        PackageProviders.held.set(source.name, { signature: source.signature, version: source.package?.version ?? null, unregister: () => {}, deps: new Set() });
        continue;
      }
      let loads: ProviderModuleLoad[] | null;
      try {
        loads = await engine.loadProviderModules(source.modules.map((module) => normalizePath(path.join(source.directory, module))));
      } catch (err) {
        loads = source.modules.map((module): ProviderModuleLoad => ({
          file: normalizePath(path.join(source.directory, module)), providers: [], outputs: [], error: (err as Error)?.message ?? String(err), deps: [],
        }));
      }
      if (loads === null) {
        // The engine is not up yet: the sync after its start loads it.
        continue;
      }
      PackageProviders.held.set(source.name, PackageProviders.register(source, loads));
      changed = true;
    }
    return changed;
  }

  /** Register what one package's modules exported; a module that did not load, or names another package, is logged and its package's problem. */
  private static register(source: ProviderSource, loads: ProviderModuleLoad[]): HeldPackage {
    const version = source.package?.version ?? null;
    const unregisters: (() => void)[] = [];
    const deps = new Set<string>();
    const problems: string[] = [];
    const who = version === null ? source.name : `${source.name} ${version}`;
    // A module that threw as it evaluated, or (`loaded`) one whose exports could not all be registered.
    const refuse = (module: string, error: string, loaded = false) => {
      console.warn(`FluidCAD: ${who}: ${module} ${loaded ? 'is not fully used' : 'could not be loaded'}: ${error}`);
      problems.push(PackageProviders.moduleProblemSentence(source.name, version, module, error, loaded));
    };
    const relativeOf = (file: string) => normalizePath(path.relative(source.directory, file));

    // The providers first, so an output finds the provider it writes from.
    for (const load of loads) {
      for (const dep of load.deps) {
        deps.add(normalizePath(dep));
      }
      if (load.error !== undefined) {
        refuse(relativeOf(load.file), load.error);
        continue;
      }
      for (const { exportName, provider } of load.providers) {
        try {
          unregisters.push(Providers.register(provider, source.name));
        } catch (err) {
          refuse(relativeOf(load.file), `its provider '${exportName}' can't be registered: ${(err as Error).message}`, true);
        }
      }
    }
    for (const load of loads) {
      for (const { exportName, output } of load.outputs) {
        // An output that takes input may write from it alone, from no provider.
        const from = output.from;
        if (from && Providers.get(from.id) !== from) {
          refuse(relativeOf(load.file), `its output '${exportName}' writes from the provider '${from.plainId}', which no provider module of ${source.name} exports.`, true);
          continue;
        }
        try {
          unregisters.unshift(Outputs.register(output, source.name));
        } catch (err) {
          refuse(relativeOf(load.file), `its output '${exportName}' can't be registered: ${(err as Error).message}`, true);
        }
      }
    }
    return {
      signature: source.signature,
      version,
      unregister: () => {
        for (const unregister of unregisters) {
          unregister();
        }
      },
      ...(problems.length > 0 ? { problem: problems[0] } : {}),
      deps,
    };
  }

  /**
   * The packages whose provider modules the engine loads, as the workspace
   * catalog reads its packages (`WorkspaceCatalog`): the offers
   * (`PackageOffers`: the pins, then the library's packages the project
   * does not pin) that name a provider module in their manifest, a pin of
   * the project's own name left out, then the project's own package
   * when its `providers/` folder holds one.
   */
  private static sourcesOf(project: string | null, resolver?: PackageResolver): ProviderSource[] {
    if (!project) {
      return [];
    }
    const own = readProjectConfig(project).package ?? null;
    const out: ProviderSource[] = [];
    const offers = resolver ? PackageOffers.of(project, resolver) : PackageOffers.of(project);
    for (const offer of offers) {
      if (offer.name === own?.name) {
        continue;
      }
      const modules = PackageLayout.providerModulesOf(offer.manifest);
      if (modules.length === 0) {
        continue;
      }
      out.push({
        name: offer.name,
        package: { name: offer.name, version: offer.version, availability: offer.availability },
        directory: offer.directory,
        modules,
        ...(offer.problem !== undefined ? { problem: offer.problem } : {}),
        signature: [offer.version, offer.directory, offer.problem ?? ''].join('\u0000'),
      });
    }
    if (own) {
      const modules = PackageLayout.providersOf(project);
      if (modules.length > 0) {
        out.push({ name: own.name, package: null, directory: project, modules, signature: ['', project, ...modules].join('\u0000') });
      }
    }
    return out;
  }

  /** An error's message on one line, ending with a full stop. */
  private static oneLine(message: string): string {
    const line = message.split('\n').map((part) => part.trim()).filter((part) => part !== '').join(' ');
    return /[.!?]$/.test(line) ? line : `${line}.`;
  }
}
