// Providers answer a named question about a rendered scene, once per
// scene, unit and arguments, through one query path
// (SceneManager.query). An answer is kept until its scene is disposed —
// replaced by a compare, or dropped by a host — and then goes to the
// provider's dispose. The scenes here are real renders through the
// manager, so disposal is the engine's own, not a stand-in.

import { describe, it, expect, afterEach, vi } from "vitest";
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
  });
});
