// Providers answer a named question about a rendered scene, once per
// scene, unit and arguments, through one query path
// (SceneManager.query). An answer is kept until its scene is disposed —
// replaced by a compare, or dropped by a host — and then goes to the
// provider's dispose. The scenes here are real renders through the
// manager, so disposal is the engine's own, not a stand-in.

import { describe, it, expect, afterEach, vi } from "vitest";
import { AsyncLocalStorage } from "node:async_hooks";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import type { Scene } from "../../rendering/scene.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import { testRect } from "../helpers/profiles.js";
import {
  defineProvider, Provider, ProviderArgsError, UnknownProviderError, type ProviderContext, type ProviderSpec,
} from "../../sdk/provider.js";
import { Providers } from "../../sdk/provider-registry.js";
import { ProviderModels, type ProviderModel } from "../../sdk/provider-model.js";
import { FeatureNamespaces } from "../../sdk/feature-namespaces.js";

/**
 * The host's source, the way the server's scene host keeps one: the package
 * whose module is evaluating, held in an async context around it.
 */
class Evaluating {
  private static readonly owner = new AsyncLocalStorage<string | null>();

  static install(): void {
    FeatureNamespaces.use(() => Evaluating.owner.getStore() ?? null);
  }

  /** Run `body` as the evaluation of a module `owner` owns (null: a project module). */
  static as<T>(owner: string | null, body: () => T): T {
    return Evaluating.owner.run(owner, body);
  }
}

/** A rendered box, in a scene of its own. */
function renderBox(depth: number): Scene {
  const scene = getSceneManager().startScene();
  sketch("xy", () => {
    testRect(40, 20);
  });
  extrude(depth);
  render();
  return scene;
}

type Answer = { objects: number; unit: string; args: unknown };

/** A provider that counts its computes and records what it disposed. */
function counting(id: string, extra: Partial<ProviderSpec<unknown, Answer>> = {}) {
  const disposed: Answer[] = [];
  const compute = vi.fn(({ scene, unit }: ProviderContext, args: unknown): Answer => ({ objects: scene.getAllSceneObjects().length, unit, args }));
  const provider = defineProvider<unknown, Answer>({
    id,
    compute,
    dispose: (value) => { disposed.push(value); },
    ...extra,
  });
  return { provider, compute, disposed };
}

describe("providers", () => {
  setupOC();

  // The registry is the process's: every provider a test registers goes when it ends.
  const unregisters: (() => void)[] = [];
  function register<A, R>(provider: Provider<A, R>): Provider<A, R> {
    unregisters.push(Providers.register(provider));
    return provider;
  }

  afterEach(() => {
    while (unregisters.length > 0) {
      unregisters.pop()!();
    }
    vi.restoreAllMocks();
  });

  it("computes once per scene and arguments, and gives the same answer again", () => {
    const { provider, compute } = counting("test-count");
    register(provider);
    const scene = renderBox(10);
    const manager = getSceneManager();

    const first = manager.query<Answer>(scene, "test-count", { n: 1 });
    expect(first.objects).toBeGreaterThan(0);
    expect(first.unit).toBe("mm");
    expect(manager.query(scene, "test-count", { n: 1 })).toBe(first);
    expect(compute).toHaveBeenCalledTimes(1);

    const second = manager.query(scene, "test-count", { n: 2 });
    expect(second).not.toBe(first);
    expect(compute).toHaveBeenCalledTimes(2);
    expect(manager.query(scene, "test-count", { n: 2 })).toBe(second);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("reads arguments as one request whatever order their keys are in, at every depth", () => {
    const { provider, compute } = counting("test-order");
    register(provider);
    const scene = renderBox(10);
    const manager = getSceneManager();

    const a = manager.query(scene, "test-order", { a: 1, b: { c: 2, d: [1, { x: 1, y: 2 }] } });
    const b = manager.query(scene, "test-order", { b: { d: [1, { y: 2, x: 1 }], c: 2 }, a: 1 });
    expect(b).toBe(a);
    expect(compute).toHaveBeenCalledTimes(1);

    // A list's order is its content.
    manager.query(scene, "test-order", { a: 1, b: { c: 2, d: [{ x: 1, y: 2 }, 1] } });
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("files an answer under the arguments the provider read, so requests that read the same share it", () => {
    const { provider, compute } = counting("test-read", {
      args: (raw) => ({ fixed: (raw as { fixed?: unknown[] } | undefined)?.fixed ?? [] }),
    });
    register(provider);
    const scene = renderBox(10);
    const manager = getSceneManager();

    const none = manager.query<Answer>(scene, "test-read");
    expect(none.args).toEqual({ fixed: [] });
    expect(manager.query(scene, "test-read", {})).toBe(none);
    expect(manager.query(scene, "test-read", { fixed: [] })).toBe(none);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("computes again for a new scene and for another unit", () => {
    const { provider, compute } = counting("test-scenes");
    register(provider);
    const manager = getSceneManager();
    const first = renderBox(10);
    const firstAnswer = manager.query(first, "test-scenes");

    const next = renderBox(10);
    const nextAnswer = manager.query(next, "test-scenes");
    expect(nextAnswer).not.toBe(firstAnswer);
    expect(nextAnswer).toEqual(firstAnswer);
    expect(compute).toHaveBeenCalledTimes(2);

    // The earlier scene is not disposed yet: its answer is still kept.
    expect(manager.query(first, "test-scenes")).toBe(firstAnswer);
    expect(compute).toHaveBeenCalledTimes(2);

    const inInches = Providers.query(next, "in", "test-scenes") as Answer;
    expect(inInches.unit).toBe("in");
    expect(compute).toHaveBeenCalledTimes(3);
  });

  it("hands compute the scene's provider model, read from the project's root, and keeps an answer per root", () => {
    const compute = vi.fn(({ model }: ProviderContext) => ({ kind: model.kind, unit: model.unit }));
    register(defineProvider({ id: "test-model-root", compute }));
    const scene = renderBox(10);
    const manager = getSceneManager();

    expect(manager.query(scene, "test-model-root")).toEqual({ kind: "part", unit: "mm" });
    expect(compute.mock.calls[0][0].model).toBe(ProviderModels.of(scene, manager.rootPath || null));
    Providers.query(scene, "mm", "test-model-root", undefined, { root: "/elsewhere" });
    expect(compute).toHaveBeenCalledTimes(2);
    expect(compute.mock.calls[1][0].model).toBe(ProviderModels.of(scene, "/elsewhere"));
    Providers.query(scene, "mm", "test-model-root", undefined, { root: "/elsewhere" });
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("tells a fact the scene's provider model, the one a query on the manager's root reads", () => {
    const fact = vi.fn((_scene: Scene, model: ProviderModel) => model.solids().length > 0);
    register(defineProvider({ id: "test-model-fact", compute: () => null, fact }));
    const scene = renderBox(10);
    const manager = getSceneManager();

    expect(manager.facts(scene)).toContain("test-model-fact");
    expect(fact.mock.calls[0][1]).toBe(ProviderModels.of(scene, manager.rootPath || null));
  });

  it("does not keep an answer that failed", () => {
    let fail = true;
    const compute = vi.fn(() => {
      if (fail) {
        throw new Error("not yet");
      }
      return { ok: true };
    });
    register(defineProvider({ id: "test-fail", compute }));
    const scene = renderBox(10);
    const manager = getSceneManager();

    expect(() => manager.query(scene, "test-fail")).toThrow("not yet");
    fail = false;
    const answer = manager.query(scene, "test-fail");
    expect(answer).toEqual({ ok: true });
    expect(manager.query(scene, "test-fail")).toBe(answer);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("refuses arguments the provider cannot use with a ProviderArgsError, before computing", () => {
    const { provider, compute } = counting("test-args", {
      args: (raw) => {
        const n = (raw as { n?: unknown } | undefined)?.n;
        if (typeof n !== "number") {
          throw new ProviderArgsError("n must be a number.");
        }
        return { n };
      },
    });
    register(provider);
    const scene = renderBox(10);

    let thrown: unknown;
    try {
      getSceneManager().query(scene, "test-args", { n: "two" });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ProviderArgsError);
    // A host maps it to a 400 by its name, without importing the class.
    expect((thrown as Error).name).toBe("ProviderArgsError");
    expect((thrown as Error).message).toBe("n must be a number.");
    expect(compute).not.toHaveBeenCalled();

    expect(getSceneManager().query<Answer>(scene, "test-args", { n: 2 }).args).toEqual({ n: 2 });
  });

  it("names the providers there are when asked for one nobody registered", () => {
    register(counting("test-b").provider);
    register(counting("test-a").provider);
    const scene = renderBox(10);
    const manager = getSceneManager();

    const ids = manager.providers();
    expect(ids).toContain("test-a");
    expect(ids).toContain("test-b");
    expect(ids).toEqual([...ids].sort());

    let thrown: unknown;
    try {
      manager.query(scene, "test-missing");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(UnknownProviderError);
    expect((thrown as Error).name).toBe("UnknownProviderError");
    expect((thrown as Error).message).toMatch(/^No provider "test-missing"\. The providers are: .*test-a, test-b/);
    expect((thrown as UnknownProviderError).known).toEqual(ids);
  });

  it("disposes each answer of a scene when the scene is disposed, and takes no more queries on it", () => {
    const { provider, disposed } = counting("test-dispose");
    register(provider);
    const manager = getSceneManager();
    const first = renderBox(10);
    const one = manager.query(first, "test-dispose", { n: 1 });
    const two = manager.query(first, "test-dispose", { n: 2 });
    const kept = renderBox(20);
    manager.query(kept, "test-dispose", { n: 1 });
    expect(disposed).toEqual([]);

    manager.disposeScene(first);
    expect(disposed).toHaveLength(2);
    expect(disposed[0]).toBe(one);
    expect(disposed[1]).toBe(two);

    expect(() => manager.query(first, "test-dispose", { n: 1 })).toThrow(/already disposed/);
    // A scene disposed twice (a compare's, then a teardown's) disposes its answers once.
    manager.disposeScene(first);
    expect(disposed).toHaveLength(2);
  });

  it("disposes the answers of the scene a compare replaced, and the new scene computes its own", () => {
    const { provider, compute, disposed } = counting("test-compare");
    register(provider);
    const manager = getSceneManager();
    const first = renderBox(10);
    const before = manager.query(first, "test-compare");

    const next = manager.startScene();
    sketch("xy", () => {
      testRect(40, 20);
    });
    extrude(15);
    const merged = manager.compare(first, next);
    render();

    expect(disposed).toEqual([before]);
    const after = manager.query(merged, "test-compare");
    expect(after).not.toBe(before);
    expect(compute).toHaveBeenCalledTimes(2);
    expect(disposed).toEqual([before]);
  });

  it("goes on with the disposal when a provider's dispose throws", () => {
    const failing = counting("test-dispose-throws", {
      dispose: () => {
        throw new Error("cannot let go");
      },
    });
    const { provider, disposed } = counting("test-dispose-after");
    register(failing.provider);
    register(provider);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const manager = getSceneManager();
    const scene = renderBox(10);
    const objects = scene.getAllSceneObjects();
    manager.query(scene, "test-dispose-throws");
    const answer = manager.query(scene, "test-dispose-after");

    manager.disposeScene(scene);

    expect(disposed).toEqual([answer]);
    expect(error).toHaveBeenCalledWith('Provider "test-dispose-throws" failed to dispose an answer:', expect.any(Error));
    for (const obj of objects) {
      expect(obj.isDestroyed()).toBe(true);
    }
  });

  it("keeps the answers of a provider registered again under its id apart from the first's", () => {
    const first = counting("test-swap");
    const second = counting("test-swap");
    const unregisterFirst = Providers.register(first.provider);
    const manager = getSceneManager();
    const scene = renderBox(10);
    const before = manager.query(scene, "test-swap");
    unregisterFirst();

    register(second.provider);
    const after = manager.query(scene, "test-swap");
    expect(after).not.toBe(before);
    expect(second.compute).toHaveBeenCalledTimes(1);

    manager.disposeScene(scene);
    expect(first.disposed).toEqual([before]);
    expect(second.disposed).toEqual([after]);
  });

  it("refuses another provider under a taken id, and a spec that cannot work", () => {
    const taken = counting("test-taken").provider;
    register(taken);
    expect(() => Providers.register(taken)).not.toThrow();
    expect(() => Providers.register(counting("test-taken").provider)).toThrow(/"test-taken" is registered already/);
    expect(() => Providers.register({ id: "test-plain", compute: () => 1 } as never)).toThrow(/defineProvider/);

    expect(() => defineProvider({ id: "has space", compute: () => 1 })).toThrow(/'id' must be a name without spaces/);
    expect(() => defineProvider({ id: "test-no-compute" } as never)).toThrow(/provider 'test-no-compute': 'compute' must be a function/);
    expect(() => defineProvider({ id: "test-typo", compute: () => 1, dipose: () => {} } as never))
      .toThrow(/provider 'test-typo': 'dipose' is not a field of a provider/);
    expect(() => defineProvider({ id: "test-bad-args", compute: () => 1, args: 3 } as never))
      .toThrow(/provider 'test-bad-args': 'args' must be a function/);
  });

  it("spells the same request the same way, and no arguments apart from any", () => {
    expect(Providers.keyOf("mm", { b: 1, a: { d: 2, c: 3 } })).toBe(Providers.keyOf("mm", { a: { c: 3, d: 2 }, b: 1 }));
    expect(Providers.keyOf("mm", { a: 1, b: undefined })).toBe(Providers.keyOf("mm", { a: 1 }));
    expect(Providers.keyOf("mm", { a: 1 })).not.toBe(Providers.keyOf("in", { a: 1 }));
    expect(Providers.keyOf("mm", undefined)).not.toBe(Providers.keyOf("mm", null));
    expect(Providers.keyOf("mm", { a: 1 }, "/ws")).not.toBe(Providers.keyOf("mm", { a: 1 }));
    expect(Providers.keyOf("mm", { a: 1 }, "/ws")).not.toBe(Providers.keyOf("mm", { a: 1 }, "/other"));
  });
});

describe("a package's providers", () => {
  setupOC();

  const unregisters: (() => void)[] = [];
  function register<A, R>(provider: Provider<A, R>, packageName?: string): Provider<A, R> {
    unregisters.push(Providers.register(provider, packageName));
    return provider;
  }

  afterEach(() => {
    while (unregisters.length > 0) {
      unregisters.pop()!();
    }
    FeatureNamespaces.use(null);
    vi.restoreAllMocks();
  });

  it("is keyed by the package whose module is evaluating where it is defined, its plain id kept", () => {
    Evaluating.install();
    const sheets = Evaluating.as("@acme/nest", () => counting("sheets").provider);
    const mine = Evaluating.as(null, () => counting("test-mine").provider);
    expect(sheets.id).toBe("@acme/nest:sheets");
    expect(sheets.plainId).toBe("sheets");
    expect(sheets.packageName).toBe("@acme/nest");
    expect(mine.id).toBe("test-mine");
    expect(mine.packageName).toBeNull();

    register(sheets);
    expect(Providers.get("@acme/nest:sheets")).toBe(sheets);
    expect(Providers.get("sheets")).toBeNull();
    expect(Providers.list().map(provider => provider.id)).toContain("@acme/nest:sheets");
    const scene = renderBox(10);
    expect(getSceneManager().query<Answer>(scene, "@acme/nest:sheets").objects).toBeGreaterThan(0);
  });

  it("keys one of no package by the package the host registers it as, and refuses one of another package", () => {
    const own = counting("test-own").provider;
    register(own, "@acme/own");
    expect(own.id).toBe("@acme/own:test-own");
    expect(Providers.get("@acme/own:test-own")).toBe(own);
    expect(Providers.get("test-own")).toBeNull();

    Evaluating.install();
    const theirs = Evaluating.as("@acme/nest", () => counting("test-theirs").provider);
    expect(() => Providers.register(theirs, "@acme/own")).toThrow('Provider "@acme/nest:test-theirs" belongs to @acme/nest, not to @acme/own.');
    expect(Providers.get("@acme/own:test-theirs")).toBeNull();

    const plain = register(counting("test-plain-first").provider);
    expect(() => Providers.register(plain, "@acme/own")).toThrow(/registered under its plain id already/);
    expect(plain.id).toBe("test-plain-first");
  });

  it("takes the first one's place when the same package defines it again; under a plain id it is still refused", () => {
    Evaluating.install();
    const first = Evaluating.as("@acme/nest", () => counting("sheets"));
    const second = Evaluating.as("@acme/nest", () => counting("sheets"));
    const unregisterFirst = Providers.register(first.provider);
    unregisters.push(unregisterFirst);
    const scene = renderBox(10);
    const before = getSceneManager().query<Answer>(scene, "@acme/nest:sheets");

    register(second.provider);
    expect(Providers.get("@acme/nest:sheets")).toBe(second.provider);
    const after = getSceneManager().query<Answer>(scene, "@acme/nest:sheets");
    expect(after).not.toBe(before);
    // The first's unregister does nothing once it was replaced.
    unregisterFirst();
    expect(Providers.get("@acme/nest:sheets")).toBe(second.provider);

    // Answers given before the replacement are still disposed with their scene, each by its own provider.
    getSceneManager().disposeScene(scene);
    expect(first.disposed).toEqual([before]);
    expect(second.disposed).toEqual([after]);

    // Under a plain id, the first stays.
    register(counting("test-plain").provider);
    expect(() => Providers.register(counting("test-plain").provider)).toThrow(/"test-plain" is registered already/);
  });

  it("is one registry for every copy of the kernel: a package's provider registered through one copy is asked through another; one of no package stays the copy's", async () => {
    // A second copy of the registry and of the provider class, as another
    // copy of the kernel in the process has them (the tests' module runner
    // gives the server code its own).
    // @ts-expect-error the query makes it another module to the module runner: a second copy, which TypeScript has no declarations for
    const copy = await import("../../sdk/provider-registry.js?second-copy") as typeof import("../../sdk/provider-registry.js");
    // @ts-expect-error the query makes it another module to the module runner: a second copy, which TypeScript has no declarations for
    const providerCopy = await import("../../sdk/provider.js?second-copy") as typeof import("../../sdk/provider.js");
    expect(copy.Providers).not.toBe(Providers);
    expect(providerCopy.Provider).not.toBe(Provider);

    Evaluating.install();
    const sheets = Evaluating.as("@acme/nest", () => providerCopy.defineProvider({ id: "sheets", compute: ({ scene }) => scene.getAllSceneObjects().length }));
    expect(sheets).not.toBeInstanceOf(Provider);
    expect(Provider.is(sheets)).toBe(true);
    unregisters.push(copy.Providers.register(sheets));

    expect(Providers.get("@acme/nest:sheets")).toBe(sheets);
    const scene = renderBox(10);
    expect(getSceneManager().query<number>(scene, "@acme/nest:sheets")).toBeGreaterThan(0);

    const mine = counting("test-copy-own").provider;
    unregisters.push(copy.Providers.register(mine));
    expect(copy.Providers.get("test-copy-own")).toBe(mine);
    expect(Providers.get("test-copy-own")).toBeNull();
    // The engine's own flat-patterns is the copy's that registered it as its
    // modules loaded: a second copy registering its own never meets it.
    expect(Providers.get("flat-patterns")).not.toBeNull();
    expect(copy.Providers.get("flat-patterns")).toBeNull();
    expect(() => copy.Providers.register(providerCopy.defineProvider({ id: "flat-patterns", compute: () => [] }))).not.toThrow();
    unregisters.push(() => { const own = copy.Providers.get("flat-patterns"); if (own) copy.Providers.register(own)(); });
  });
});

