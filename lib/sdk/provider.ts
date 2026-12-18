import type { Scene } from "../rendering/scene.js";
import type { LengthUnit } from "../units/units.js";
import { FeatureKey } from "./feature-key.js";
import { FeatureNamespaces } from "./feature-namespaces.js";
import type { ProviderModel } from "./provider-model.js";
import type { ProviderMaterials } from "./provider-materials.js";

/**
 * What a provider computes from: the rendered model, and the unit the
 * answer's numbers are in. `model` is the documented, read-only view of it
 * (its kind, parts, loose solids, instances and sub-assemblies); `scene` is
 * the engine's own scene, unstable, for whatever the model does not reach.
 */
export type ProviderContext = {
  scene: Scene;
  unit: LengthUnit;
  model: ProviderModel;
  /**
   * The materials table, by id: FluidCAD's built-ins, the project's and the
   * user's own, as the Properties panel lists them. A part's `material` is
   * an id of it. Empty when FluidCAD told none (a unit test, a model built
   * with no project). An answer is kept per table: editing a material asks
   * again.
   */
  materials: ProviderMaterials;
  /**
   * Another provider's answer about the same scene, in the same unit: the
   * answer it keeps, computed first when nobody asked it yet. A plain id
   * names a provider of this one's own package, or, when the package has
   * none by that id, one of FluidCAD's (`flat-patterns`); another
   * package's is named by its key (`@acme/nest:sheets`). Throws what that
   * provider throws (a `ProviderArgsError` for arguments it refuses), and a
   * {@link ProviderCycleError} when it would wait on this one's answer.
   */
  query<T = unknown>(id: string, args?: unknown): T;
};

/**
 * What `defineProvider()` is told: a named question the engine answers
 * about a rendered scene, such as the flat patterns of its sheet metal
 * parts. Every surface asks it the same way (`SceneManager.query`), and
 * the answer is kept per scene and arguments until the scene is disposed.
 */
export type ProviderSpec<A, R> = {
  /**
   * The provider's name: `'flat-patterns'`. A provider defined in a
   * package's module is asked by its key, the package's name and this id
   * (`'@acme/nest:sheets'`), as a package's feature is
   * ({@link Provider.id}); its source declares the plain id.
   */
  id: string;
  /**
   * Reads the arguments a query sent (parsed JSON, or undefined when it
   * sent none) into the ones `compute` takes, filling defaults. Throws a
   * {@link ProviderArgsError} saying what is wrong. Left out, `compute`
   * takes the arguments as they came.
   */
  args?: (raw: unknown) => A;
  /** The answer: plain JSON, since it is sent as it is. Called once per scene, unit and arguments. */
  compute(context: ProviderContext, args: A): R;
  /** Releases what an answer holds of the kernel, when its scene is disposed. */
  dispose?(value: R): void;
  /**
   * Whether the scene holds anything this provider answers about: told with
   * every render as a scene fact named by the provider's id (`SceneFacts`),
   * which a workspace waits on with `when: '<id>'`. It runs after every render,
   * whether anyone asks the provider or not, so it must be cheap: look, do
   * not compute the answer to find out. `model` is the scene as `compute`'s
   * context reads it. Left out, the provider adds no fact.
   */
  fact?(scene: Scene, model: ProviderModel): boolean;
};

/**
 * Arguments a provider cannot use, in words for whoever sent them. Named
 * `'ProviderArgsError'` so a host maps it to a 400 by its name, without
 * importing the class. A provider whose `compute` finds the arguments do
 * not fit the scene (a part it does not hold) throws one too, with the
 * error it found as `cause`.
 */
export class ProviderArgsError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ProviderArgsError';
  }
}

/**
 * A provider asked, through `context.query`, for an answer that waits on
 * its own: `"@a/x:one" asks "@a/x:two", which asks "@a/x:one"`. Named
 * `'ProviderCycleError'`; `chain` holds the ids in the order they asked.
 */
export class ProviderCycleError extends Error {
  constructor(readonly chain: readonly string[]) {
    super(`${ProviderCycleError.told(chain)}: a provider cannot wait on an answer that waits on its own.`);
    this.name = 'ProviderCycleError';
  }

  /** `"a" asks "b", which asks "a"`. */
  private static told(chain: readonly string[]): string {
    const quoted = chain.map((id) => `"${id}"`);
    return quoted.slice(1).reduce((said, id, at) => `${said}${at === 0 ? ' asks ' : ', which asks '}${id}`, quoted[0]);
  }
}

/**
 * A query named a provider nobody registered. Named `'UnknownProviderError'`
 * so a host maps it to a 404 by its name; `known` lists the ids there are.
 */
export class UnknownProviderError extends Error {
  constructor(readonly id: string, readonly known: string[]) {
    super(known.length > 0
      ? `No provider "${id}". The providers are: ${known.join(', ')}.`
      : `No provider "${id}": none is registered.`);
    this.name = 'UnknownProviderError';
  }
}

/**
 * A question the engine answers about a rendered scene, made by
 * {@link defineProvider} and asked through the registry (`Providers`),
 * which keeps its answers per scene.
 *
 * **Its package.** A provider defined while an installed package's module
 * evaluates belongs to that package (`FeatureNamespaces.current`, the
 * source the host installs for features), and its {@link id} is its key,
 * `@acme/nest:sheets`, so two packages' `sheets` never collide; its
 * {@link plainId} is what its source declares. A provider defined anywhere
 * else (the engine's own, a project module, a test) is asked by its plain
 * id, unless the host registers it as a package's: the open project's
 * own package, whose modules no installed package owns
 * (`Providers.register(provider, packageName)`).
 *
 * **One class for every copy of the kernel.** A process may hold more than
 * one copy of the engine's modules (the tests' module runner gives the
 * server code its own, beside the copy a model's modules load). A provider
 * carries a registry-symbol brand, and {@link is} reads it, so a provider
 * made by one copy is one to every other.
 */
export class Provider<A = unknown, R = unknown> {

  /** What a spec may hold: anything else is a typo, refused where the module loads. */
  private static readonly FIELDS = ['id', 'args', 'compute', 'dispose', 'fact'];

  /** The brand every provider carries, whichever copy of the kernel made it. */
  private static readonly BRAND: unique symbol = Symbol.for('fluidcad.provider') as never;

  /** The package the provider belongs to, or null (see {@link packageName}). */
  private owner: string | null;

  private constructor(private readonly spec: Readonly<ProviderSpec<A, R>>, owner: string | null) {
    this.owner = owner;
    Object.defineProperty(this, Provider.BRAND, { value: true });
  }

  /** Whether `value` is a provider, made by this copy of the kernel or another. */
  static is(value: unknown): value is Provider<any, any> {
    return value instanceof Provider
      || (typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[Provider.BRAND] === true);
  }

  /** Check `spec` and make its provider. A spec that cannot work throws, naming the field. */
  static define<A, R>(spec: ProviderSpec<A, R>): Provider<A, R> {
    if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) {
      throw new Error('defineProvider(): the argument describes the provider, such as { id: \'flat-patterns\', compute(context, args) { … } }');
    }
    const id = (spec as { id?: unknown }).id;
    if (typeof id !== 'string' || id === '' || /\s/.test(id)) {
      throw new Error(`defineProvider(): 'id' must be a name without spaces, such as 'flat-patterns', got ${JSON.stringify(id) ?? String(id)}`);
    }
    const where = `provider '${id}'`;
    for (const field of Object.keys(spec)) {
      if (!Provider.FIELDS.includes(field)) {
        throw new Error(`${where}: '${field}' is not a field of a provider — it has ${Provider.FIELDS.join(', ')}`);
      }
    }
    if (typeof spec.compute !== 'function') {
      throw new Error(`${where}: 'compute' must be a function, compute(context, args), that returns the answer`);
    }
    for (const field of ['args', 'dispose', 'fact'] as const) {
      if (spec[field] !== undefined && typeof spec[field] !== 'function') {
        throw new Error(`${where}: '${field}' must be a function, or left out`);
      }
    }
    return new Provider(Object.freeze({ ...spec }), FeatureNamespaces.current());
  }

  /**
   * The name a query asks by: the key of a package's provider
   * (`@acme/nest:sheets`, `FeatureKey`), the plain id of any other.
   */
  get id(): string {
    return this.owner === null ? this.spec.id : FeatureKey.of(this.owner, this.spec.id);
  }

  /** The id its source declares: `sheets` for `@acme/nest:sheets`. */
  get plainId(): string {
    return this.spec.id;
  }

  /** The public name of the package it belongs to (`@acme/nest`), or null for a provider of no package. */
  get packageName(): string | null {
    return this.owner;
  }

  /**
   * Make a provider of no package `packageName`'s, so its {@link id}
   * becomes its key: what the registry does for a provider the host
   * registers as a package's (`Providers.register(provider, packageName)`).
   * Claiming it again for the same package changes nothing; a provider of
   * another package is refused. Not for a provider already registered under
   * its plain id: the registry refuses that.
   */
  claimFor(packageName: string): void {
    if (this.owner === packageName) {
      return;
    }
    if (this.owner !== null) {
      throw new Error(`Provider "${this.id}" belongs to ${this.owner}, not to ${packageName}.`);
    }
    this.owner = packageName;
  }

  /** The arguments `compute` takes for what a query sent: the spec's `args` reading, or `raw` as it is. */
  readArgs(raw: unknown): A {
    return this.spec.args ? this.spec.args(raw) : raw as A;
  }

  compute(context: ProviderContext, args: A): R {
    return this.spec.compute(context, args);
  }

  /** Release an answer, when the spec says how; nothing otherwise. */
  dispose(value: R): void {
    this.spec.dispose?.(value);
  }

  /** Whether the provider tells a scene fact ({@link ProviderSpec.fact}). */
  get hasFact(): boolean {
    return this.spec.fact !== undefined;
  }

  /** Whether the provider's fact holds of `scene`, `model` its provider model; false for a provider that tells none. */
  factHolds(scene: Scene, model: ProviderModel): boolean {
    return this.spec.fact?.(scene, model) === true;
  }
}

/**
 * A provider: a named question the engine answers about a rendered scene,
 * once per scene and arguments, registered to make it queryable.
 *
 * ```js
 * // providers/objects.provider.js
 * import { defineProvider } from 'fluidcad/sdk';
 *
 * export const objectCount = defineProvider({
 *   id: 'object-count',
 *   compute: ({ scene }) => ({ count: scene.getAllSceneObjects().length }),
 * });
 * ```
 *
 * A package does not register its providers: it exports them from a module
 * of its `providers/` folder (`*.provider.js`), and the engine evaluates
 * those modules and registers what they export, keyed by the package
 * (`@acme/kit:object-count`). The engine's own register theirs with
 * `Providers.register`, which `fluidcad/sdk` does not export.
 */
export function defineProvider<A, R>(spec: ProviderSpec<A, R>): Provider<A, R> {
  return Provider.define(spec);
}
