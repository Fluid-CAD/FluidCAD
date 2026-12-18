import type { Scene } from "../rendering/scene.js";
import { SceneDisposal } from "../rendering/scene-disposal.js";
import type { LengthUnit } from "../units/units.js";
import { FeatureKey } from "./feature-key.js";
import { Provider, UnknownProviderError } from "./provider.js";
import { ProviderModels } from "./provider-model.js";

/**
 * What a query knows beside the scene, the unit and the arguments: the
 * project's root, absolute, which a provider's model makes part files
 * relative to (`ProviderModel`). Null or left out when it is not known: a
 * unit test, a model built with no project.
 */
export type ProviderQueryOptions = { root?: string | null };

/** The registry's part every copy of the kernel shares: the packages' providers, by key. */
type SharedProviders = { packages: Map<string, Provider<any, any>> };

/**
 * The providers a query may name, and the answers they gave.
 *
 * An answer is kept per scene, provider, unit, arguments and project root,
 * and given again as it is (the same value: do not change it) until the scene is
 * disposed. A scene's content never changes once rendered, and each render
 * starts a new scene, so a new render computes again. When a scene is
 * disposed (`SceneDisposal.onDispose`: a compare replaced it, or a host
 * dropped it) each of its answers goes to its provider's `dispose`, and the
 * scene takes no more queries.
 *
 * Answers are filed under the provider that gave them, not its id alone:
 * a provider registered again under the same id after the first is
 * unregistered computes its own, and each provider disposes its own.
 *
 * **Where the providers are kept.** A package's provider, keyed by its
 * package (`@acme/nest:sheets`, `Provider.packageName`), is kept on a
 * registry symbol, so every copy of the kernel in the process sees it: the
 * server registers the packages' providers through its own import of the
 * engine, and the scene manager that asks them may be another copy (the
 * tests' module runner gives the server code a copy of its own). A
 * provider of no package (the engine's own, which each copy registers as
 * its modules load, or a test's) is kept by the copy that registers it, so
 * two copies never meet over `flat-patterns`, and each answers its own
 * scenes with its own code. The answers are each copy's: a scene is asked
 * through the copy that rendered it.
 *
 * **Registering again.** The same provider again is harmless. Another
 * provider under a taken key takes the first one's place when both belong
 * to the same package (a package's module evaluated again, after an edit
 * or for its next version): the first's answers stay with their scenes,
 * filed under it. Under a plain id, or a key another package holds, it is
 * refused.
 */
export class Providers {

  /** The providers of no package this copy registered, by id. */
  private static readonly registered = new Map<string, Provider<any, any>>();

  /** Where {@link shared} keeps the packages' providers: one slot for every copy. */
  private static readonly SLOT: unique symbol = Symbol.for('fluidcad.providers') as never;

  /** Per scene, per provider, the answers by {@link keyOf}. */
  private static readonly answers = new WeakMap<Scene, Map<Provider<any, any>, Map<string, unknown>>>();

  /** The scenes already disposed: a query on one would keep an answer nothing disposes. */
  private static readonly retired = new WeakSet<Scene>();

  /**
   * Make `provider` queryable by its id. Answers the unregister, which
   * leaves the answers already given to their scenes, and does nothing
   * once another provider took its place.
   *
   * `packageName` registers it as that package's: a provider of no package
   * is made the package's first (`Provider.claimFor`), so it is asked by
   * its key, as the host does for the providers of the open project's own
   * package; one of another package is refused.
   */
  static register(provider: Provider<any, any>, packageName?: string): () => void {
    if (!Provider.is(provider)) {
      throw new Error('Providers.register(): the argument is a provider, as defineProvider({ id, compute }) makes it');
    }
    if (packageName !== undefined && provider.packageName === null && Providers.registered.get(provider.id) === provider) {
      throw new Error(`Provider "${provider.id}" is registered under its plain id already: it cannot become ${packageName}'s.`);
    }
    const owner = packageName ?? provider.packageName;
    const id = owner === null ? provider.plainId : FeatureKey.of(owner, provider.plainId);
    const map = owner === null ? Providers.registered : Providers.shared().packages;
    const taken = map.get(id);
    if (taken && taken !== provider && (owner === null || taken.packageName !== owner)) {
      throw new Error(`A provider "${id}" is registered already: each id names one provider`);
    }
    if (packageName !== undefined) {
      provider.claimFor(packageName);
    }
    map.set(id, provider);
    return () => {
      if (map.get(id) === provider) {
        map.delete(id);
      }
    };
  }

  /** The provider a query names: one of no package this copy registered, else a package's. */
  static get(id: string): Provider<any, any> | null {
    return Providers.registered.get(id) ?? Providers.shared().packages.get(id) ?? null;
  }

  /** Every registered provider, by id: this copy's own, and the packages'. */
  static list(): Provider<any, any>[] {
    const all = new Map(Providers.shared().packages);
    for (const [id, provider] of Providers.registered) {
      all.set(id, provider);
    }
    return [...all.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /**
   * What provider `id` answers about `scene` in `unit` for the arguments a
   * query sent (`rawArgs`: parsed JSON, or undefined for none). The
   * provider reads them first (`ProviderSpec.args`), and the answer is
   * looked up by what it read, so arguments that read the same share one.
   * `options.root` is the project's root, which the provider's
   * `context.model` reads part files from (see {@link ProviderQueryOptions});
   * an answer is kept per root too.
   * Throws an `UnknownProviderError` for an id nobody registered (naming
   * the ids there are), a `ProviderArgsError` for arguments the provider
   * refuses, and an `Error` for a scene already disposed.
   */
  static query(scene: Scene, unit: LengthUnit, id: string, rawArgs?: unknown, options: ProviderQueryOptions = {}): unknown {
    const provider = Providers.get(id);
    if (!provider) {
      throw new UnknownProviderError(id, Providers.list().map(known => known.id));
    }
    if (Providers.retired.has(scene)) {
      throw new Error(`Provider "${id}" was asked about a scene already disposed: ask about the scene rendered now.`);
    }
    const args = provider.readArgs(rawArgs);
    const root = options.root || null;
    const key = Providers.keyOf(unit, args, root);
    const given = Providers.answers.get(scene)?.get(provider);
    if (given?.has(key)) {
      return given.get(key);
    }
    const value = provider.compute({ scene, unit, model: ProviderModels.of(scene, root) }, args);
    Providers.keep(scene, provider, key, value);
    return value;
  }

  /**
   * The ids of the registered providers whose fact holds of `scene`
   * (`ProviderSpec.fact`), sorted: the scene facts the providers add. A
   * fact that throws is logged and does not hold, so one provider's fault
   * never fails a render. Each fact is told the scene's provider model, the
   * one a query on `options.root` reads.
   */
  static facts(scene: Scene, options: ProviderQueryOptions = {}): string[] {
    const holding: string[] = [];
    const model = ProviderModels.of(scene, options.root || null);
    for (const provider of Providers.list()) {
      if (!provider.hasFact) {
        continue;
      }
      try {
        if (provider.factHolds(scene, model)) {
          holding.push(provider.id);
        }
      } catch (error) {
        console.error(`Provider "${provider.id}" failed to tell its fact:`, error);
      }
    }
    return holding;
  }

  /**
   * Dispose every answer given about `scene` and take no more queries on
   * it. Scene disposal calls it; a second call does nothing. A `dispose`
   * that throws is logged, and the other answers are still disposed.
   */
  static release(scene: Scene): void {
    Providers.retired.add(scene);
    const byProvider = Providers.answers.get(scene);
    if (!byProvider) {
      return;
    }
    Providers.answers.delete(scene);
    for (const [provider, values] of byProvider) {
      for (const value of values.values()) {
        try {
          provider.dispose(value);
        } catch (error) {
          console.error(`Provider "${provider.id}" failed to dispose an answer:`, error);
        }
      }
    }
  }

  /**
   * The text two equal requests share: the unit, then the arguments as
   * JSON with each object's keys sorted, at every depth, so `{ a, b }` and
   * `{ b, a }` are one request, then the project's root when one is known.
   * Arguments are plain JSON, as a query sends them; a key left undefined
   * counts as left out, as in JSON.
   */
  static keyOf(unit: LengthUnit, args: unknown, root: string | null = null): string {
    const json = JSON.stringify(args, (_key, value) => {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return value;
      }
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(value).sort()) {
        sorted[key] = value[key];
      }
      return sorted;
    });
    // No arguments at all is not JSON text, so it cannot meet a request that has some.
    // JSON text holds no line break, so the root, last, cannot run into the arguments.
    return root === null ? `${unit}\n${json ?? ''}` : `${unit}\n${json ?? ''}\n${root}`;
  }

  /** The packages' providers, on the slot every copy of the kernel reads. */
  private static shared(): SharedProviders {
    const holder = globalThis as unknown as Record<symbol, SharedProviders | undefined>;
    let state = holder[Providers.SLOT];
    if (!state) {
      state = { packages: new Map() };
      holder[Providers.SLOT] = state;
    }
    return state;
  }

  private static keep(scene: Scene, provider: Provider<any, any>, key: string, value: unknown): void {
    let byProvider = Providers.answers.get(scene);
    if (!byProvider) {
      byProvider = new Map();
      Providers.answers.set(scene, byProvider);
    }
    let values = byProvider.get(provider);
    if (!values) {
      values = new Map();
      byProvider.set(provider, values);
    }
    values.set(key, value);
  }
}

// From the moment the registry loads, a disposed scene's answers go with it
// (as the generated-template cache registers its keeper when it loads).
SceneDisposal.onDispose(scene => Providers.release(scene));
