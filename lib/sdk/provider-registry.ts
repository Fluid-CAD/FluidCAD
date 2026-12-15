import type { Scene } from "../rendering/scene.js";
import { SceneDisposal } from "../rendering/scene-disposal.js";
import type { LengthUnit } from "../units/units.js";
import { Provider, UnknownProviderError } from "./provider.js";

/**
 * The providers a query may name, and the answers they gave.
 *
 * An answer is kept per scene, provider, unit and arguments, and given
 * again as it is (the same value: do not change it) until the scene is
 * disposed. A scene's content never changes once rendered, and each render
 * starts a new scene, so a new render computes again. When a scene is
 * disposed (`SceneDisposal.onDispose`: a compare replaced it, or a host
 * dropped it) each of its answers goes to its provider's `dispose`, and the
 * scene takes no more queries.
 *
 * Answers are filed under the provider that gave them, not its id alone:
 * a provider registered again under the same id after the first is
 * unregistered computes its own, and each provider disposes its own.
 */
export class Providers {

  private static readonly registered = new Map<string, Provider<any, any>>();

  /** Per scene, per provider, the answers by {@link keyOf}. */
  private static readonly answers = new WeakMap<Scene, Map<Provider<any, any>, Map<string, unknown>>>();

  /** The scenes already disposed: a query on one would keep an answer nothing disposes. */
  private static readonly retired = new WeakSet<Scene>();

  /**
   * Make `provider` queryable by its id. Registering it again is harmless;
   * another provider under an id already taken is refused. Answers the
   * unregister, which leaves the answers already given to their scenes.
   */
  static register(provider: Provider<any, any>): () => void {
    if (!(provider instanceof Provider)) {
      throw new Error('Providers.register(): the argument is a provider, as defineProvider({ id, compute }) makes it');
    }
    const taken = Providers.registered.get(provider.id);
    if (taken && taken !== provider) {
      throw new Error(`A provider "${provider.id}" is registered already: each id names one provider`);
    }
    Providers.registered.set(provider.id, provider);
    return () => {
      if (Providers.registered.get(provider.id) === provider) {
        Providers.registered.delete(provider.id);
      }
    };
  }

  static get(id: string): Provider<any, any> | null {
    return Providers.registered.get(id) ?? null;
  }

  /** Every registered provider, by id. */
  static list(): Provider<any, any>[] {
    return [...Providers.registered.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /**
   * What provider `id` answers about `scene` in `unit` for the arguments a
   * query sent (`rawArgs`: parsed JSON, or undefined for none). The
   * provider reads them first (`ProviderSpec.args`), and the answer is
   * looked up by what it read, so arguments that read the same share one.
   * Throws an `UnknownProviderError` for an id nobody registered (naming
   * the ids there are), a `ProviderArgsError` for arguments the provider
   * refuses, and an `Error` for a scene already disposed.
   */
  static query(scene: Scene, unit: LengthUnit, id: string, rawArgs?: unknown): unknown {
    const provider = Providers.get(id);
    if (!provider) {
      throw new UnknownProviderError(id, Providers.list().map(known => known.id));
    }
    if (Providers.retired.has(scene)) {
      throw new Error(`Provider "${id}" was asked about a scene already disposed: ask about the scene rendered now.`);
    }
    const args = provider.readArgs(rawArgs);
    const key = Providers.keyOf(unit, args);
    const given = Providers.answers.get(scene)?.get(provider);
    if (given?.has(key)) {
      return given.get(key);
    }
    const value = provider.compute({ scene, unit }, args);
    Providers.keep(scene, provider, key, value);
    return value;
  }

  /**
   * The ids of the registered providers whose fact holds of `scene`
   * (`ProviderSpec.fact`), sorted: the scene facts the providers add. A
   * fact that throws is logged and does not hold, so one provider's fault
   * never fails a render.
   */
  static facts(scene: Scene): string[] {
    const holding: string[] = [];
    for (const provider of Providers.list()) {
      if (!provider.hasFact) {
        continue;
      }
      try {
        if (provider.factHolds(scene)) {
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
   * `{ b, a }` are one request. Arguments are plain JSON, as a query sends
   * them; a key left undefined counts as left out, as in JSON.
   */
  static keyOf(unit: LengthUnit, args: unknown): string {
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
    return `${unit}\n${json ?? ''}`;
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
