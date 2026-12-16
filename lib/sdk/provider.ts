import type { Scene } from "../rendering/scene.js";
import type { LengthUnit } from "../units/units.js";

/** What a provider computes from: the rendered scene, and the unit the answer's numbers are in. */
export type ProviderContext = { scene: Scene; unit: LengthUnit };

/**
 * What `defineProvider()` is told: a named question the engine answers
 * about a rendered scene, such as the flat patterns of its sheet metal
 * parts. Every surface asks it the same way (`SceneManager.query`), and
 * the answer is kept per scene and arguments until the scene is disposed.
 */
export type ProviderSpec<A, R> = {
  /** The name a query asks by: `'flat-patterns'`; a package's is `'@acme/nest:sheets'`. */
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
   * which a panel waits on with `when: '<id>'`. It runs after every render,
   * whether anyone asks the provider or not, so it must be cheap: look, do
   * not compute the answer to find out. Left out, the provider adds no fact.
   */
  fact?(scene: Scene): boolean;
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
 */
export class Provider<A = unknown, R = unknown> {

  /** What a spec may hold: anything else is a typo, refused where the module loads. */
  private static readonly FIELDS = ['id', 'args', 'compute', 'dispose', 'fact'];

  private constructor(private readonly spec: Readonly<ProviderSpec<A, R>>) {}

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
    return new Provider(Object.freeze({ ...spec }));
  }

  get id(): string {
    return this.spec.id;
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

  /** Whether the provider's fact holds of `scene`; false for a provider that tells none. */
  factHolds(scene: Scene): boolean {
    return this.spec.fact?.(scene) === true;
  }
}

/**
 * A provider: a named question the engine answers about a rendered scene,
 * once per scene and arguments, registered to make it queryable.
 *
 * ```ts
 * const objectCount = defineProvider({
 *   id: 'object-count',
 *   compute: ({ scene }) => ({ count: scene.getAllSceneObjects().length }),
 * });
 * Providers.register(objectCount);
 * ```
 */
export function defineProvider<A, R>(spec: ProviderSpec<A, R>): Provider<A, R> {
  return Provider.define(spec);
}
