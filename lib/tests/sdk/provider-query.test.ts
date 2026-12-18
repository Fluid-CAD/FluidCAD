// What a provider reads besides the model: another provider's answer
// (`context.query`) and the materials table (`context.materials`). The
// scenes are real renders through the manager; the providers are
// registered as a package's, the way the host registers the open project's
// own package (`Providers.register(provider, packageName)`).

import { describe, it, expect, afterEach, vi } from "vitest";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import type { Scene } from "../../rendering/scene.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import { testRect } from "../helpers/profiles.js";
import { defineProvider, ProviderArgsError, type Provider, type ProviderContext } from "../../sdk/provider.js";
import { Providers } from "../../sdk/provider-registry.js";
import { ProviderMaterialTables } from "../../sdk/provider-materials.js";
import { getMaterials } from "../../common/materials.js";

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

/** The merged list `GET /api/materials` answers, with a project's oak and a global walnut. */
const MATERIALS = [
  ...getMaterials({ oak: { name: "Oak", density: 0.75, densityUnit: "g/cm³" } }),
  { id: "walnut", name: "Walnut", density: 640, densityUnit: "kg/m³", source: "global" },
];

describe("context.query", () => {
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
    getSceneManager().setProviderMaterials([]);
    vi.restoreAllMocks();
  });

  it("answers another provider of the package by its plain id, about the same scene and unit, its kept answer", () => {
    const sheets = vi.fn(({ unit, model }: ProviderContext, args: unknown) => ({ unit, parts: model.parts().length, solids: model.solids().length, args: args ?? null }));
    register(defineProvider({ id: "sheets", compute: sheets }), "@acme/nest");
    const scenes: Scene[] = [];
    register(defineProvider({
      id: "nest",
      compute: ({ scene, query }) => {
        scenes.push(scene);
        return { sheets: query("sheets"), wide: query("sheets", { wide: true }) };
      },
    }), "@acme/nest");

    const scene = renderBox(10);
    const manager = getSceneManager();
    const before = manager.query<{ unit: string }>(scene, "@acme/nest:sheets");
    const nest = manager.query<{ sheets: unknown; wide: unknown }>(scene, "@acme/nest:nest");
    expect(nest.sheets).toBe(before);
    expect(nest.wide).toEqual({ unit: "mm", parts: 0, solids: 1, args: { wide: true } });
    expect(sheets).toHaveBeenCalledTimes(2);
    expect(scenes).toEqual([scene]);

    // In another unit, the nested query is asked in that unit too.
    const inches = Providers.query(scene, "in", "@acme/nest:nest") as { sheets: { unit: string } };
    expect(inches.sheets.unit).toBe("in");
  });

  it("names FluidCAD's own by its plain id when the package has none by it, and another package's by its key", () => {
    register(defineProvider({ id: "test-engine-own", compute: () => "engine" }));
    register(defineProvider({ id: "theirs", compute: () => "theirs" }), "@acme/other");
    register(defineProvider({ id: "test-shadowed", compute: () => "engine shadowed" }));
    register(defineProvider({ id: "test-shadowed", compute: () => "package's" }), "@acme/nest");
    register(defineProvider({
      id: "asks",
      compute: ({ query }) => [query("test-engine-own"), query("@acme/other:theirs"), query("test-shadowed")],
    }), "@acme/nest");

    const scene = renderBox(10);
    expect(getSceneManager().query(scene, "@acme/nest:asks")).toEqual(["engine", "theirs", "package's"]);
  });

  it("refuses a provider that would wait on its own answer, naming the chain", () => {
    register(defineProvider({ id: "one", compute: ({ query }) => query("two") }), "@a/x");
    register(defineProvider({ id: "two", compute: ({ query }) => query("one") }), "@a/x");
    register(defineProvider({ id: "self", compute: ({ query }) => query("self") }), "@a/x");
    // Itself with other arguments is another request: no cycle.
    register(defineProvider({
      id: "deeper",
      compute: ({ query }, args: { depth?: number } | undefined) => (args?.depth ?? 0) >= 2 ? "bottom" : query("deeper", { depth: (args?.depth ?? 0) + 1 }),
    }), "@a/x");

    const scene = renderBox(10);
    const manager = getSceneManager();
    expect(() => manager.query(scene, "@a/x:one")).toThrow(
      '"@a/x:one" asks "@a/x:two", which asks "@a/x:one": a provider cannot wait on an answer that waits on its own.',
    );
    let error: unknown;
    try {
      manager.query(scene, "@a/x:self");
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toMatchObject({ name: "ProviderCycleError", chain: ["@a/x:self", "@a/x:self"] });
    expect(manager.query(scene, "@a/x:deeper")).toBe("bottom");

    // Nothing of a refused chain is left waiting: each provider is asked anew.
    expect(() => manager.query(scene, "@a/x:two")).toThrow('"@a/x:two" asks "@a/x:one", which asks "@a/x:two"');
  });

  it("fails as the asking provider's fault for an id no provider answers, and passes a refusal of arguments on", () => {
    register(defineProvider({ id: "lost", compute: ({ query }) => query("nowhere") }), "@acme/nest");
    register(defineProvider({
      id: "strict",
      args: (raw) => {
        if (raw === undefined) {
          throw new ProviderArgsError("strict takes { part }.");
        }
        return raw;
      },
      compute: () => "ok",
    }), "@acme/nest");
    register(defineProvider({ id: "careless", compute: ({ query }) => query("strict") }), "@acme/nest");

    const scene = renderBox(10);
    const manager = getSceneManager();
    let lost: unknown;
    try {
      manager.query(scene, "@acme/nest:lost");
    } catch (thrown) {
      lost = thrown;
    }
    expect(lost).toBeInstanceOf(Error);
    expect((lost as Error).name).toBe("Error");
    expect((lost as Error).message).toMatch(/^Provider "@acme\/nest:lost" asked for "@acme\/nest:nowhere", which no provider answers\. The providers are: /);
    expect(() => manager.query(scene, "@acme/nest:careless")).toThrow(ProviderArgsError);
  });
});

describe("context.materials", () => {
  setupOC();

  const unregisters: (() => void)[] = [];
  afterEach(() => {
    while (unregisters.length > 0) {
      unregisters.pop()!();
    }
    getSceneManager().setProviderMaterials([]);
  });

  it("is empty until the host tells a table, then holds it by id, frozen", () => {
    const seen: ProviderContext["materials"][] = [];
    unregisters.push(Providers.register(defineProvider({ id: "test-materials", compute: ({ materials }) => {
      seen.push(materials);
      return Object.keys(materials).length;
    } })));
    const manager = getSceneManager();
    const scene = renderBox(10);

    expect(manager.query(scene, "test-materials")).toBe(0);
    expect(seen[0]).toBe(ProviderMaterialTables.EMPTY);

    manager.setProviderMaterials(MATERIALS);
    expect(manager.query(scene, "test-materials")).toBe(MATERIALS.length);
    const table = seen[1];
    expect(table.oak).toEqual({ name: "Oak", density: 0.75, densityUnit: "g/cm³", source: "project" });
    expect(table.walnut).toEqual({ name: "Walnut", density: 640, densityUnit: "kg/m³", source: "global" });
    expect(table["fluidcad-steel-1020"]).toEqual({ name: "Steel (AISI 1020)", density: 7.87, densityUnit: "g/cm³", source: "builtin" });
    expect(Object.isFrozen(table)).toBe(true);
    expect(Object.isFrozen(table.oak)).toBe(true);
    expect(JSON.parse(JSON.stringify(table)).oak.density).toBe(0.75);
  });

  it("keeps an answer per table: the same entries share it, an edited material asks again", () => {
    const compute = vi.fn(({ materials }: ProviderContext) => materials.oak?.density ?? null);
    unregisters.push(Providers.register(defineProvider({ id: "test-oak", compute })));
    const manager = getSceneManager();
    const scene = renderBox(10);

    manager.setProviderMaterials(MATERIALS);
    expect(manager.query(scene, "test-oak")).toBe(0.75);
    manager.setProviderMaterials(MATERIALS.map((material) => ({ ...material })));
    expect(manager.query(scene, "test-oak")).toBe(0.75);
    expect(compute).toHaveBeenCalledTimes(1);

    manager.setProviderMaterials(MATERIALS.map((material) => (material.id === "oak" ? { ...material, density: 0.8 } : material)));
    expect(manager.query(scene, "test-oak")).toBe(0.8);
    expect(compute).toHaveBeenCalledTimes(2);

    // The first table again: its answer is still kept.
    manager.setProviderMaterials(MATERIALS);
    expect(manager.query(scene, "test-oak")).toBe(0.75);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("reads the merged list leniently: an entry it cannot use is left out, an unknown unit or source read as fluidcad.json's", () => {
    const table = ProviderMaterialTables.of([
      { id: "oak", name: "Oak", density: 0.75, densityUnit: "g/cm³", source: "project" },
      { id: "oak", name: "Second oak", density: 9, densityUnit: "g/cm³", source: "global" },
      { id: "fog", name: "Fog", density: 0 },
      { name: "No id", density: 1 },
      { id: "odd", name: "Odd", density: 2, densityUnit: "stone/ft³", source: "elsewhere" },
      "not a material",
      null,
    ]);
    expect(Object.keys(table)).toEqual(["oak", "odd"]);
    expect(table.oak.name).toBe("Oak");
    expect(table.odd).toEqual({ name: "Odd", density: 2, densityUnit: "g/cm³", source: "project" });
    expect(ProviderMaterialTables.of(undefined)).toBe(ProviderMaterialTables.EMPTY);
    expect(ProviderMaterialTables.keyOf(ProviderMaterialTables.EMPTY)).toBe("");
    expect(ProviderMaterialTables.keyOf(table)).toBe(ProviderMaterialTables.keyOf(ProviderMaterialTables.of([
      { id: "odd", name: "Odd", density: 2 },
      { id: "oak", name: "Oak", density: 0.75, densityUnit: "g/cm³", source: "project" },
    ])));
  });

  it("is the table a nested query reads too", () => {
    unregisters.push(Providers.register(defineProvider({ id: "density", compute: ({ materials }) => materials.oak?.density ?? null }), "@acme/wood"));
    unregisters.push(Providers.register(defineProvider({ id: "weight", compute: ({ query }) => query("density") }), "@acme/wood"));
    const manager = getSceneManager();
    const scene = renderBox(10);
    manager.setProviderMaterials(MATERIALS);
    expect(manager.query(scene, "@acme/wood:weight")).toBe(0.75);
  });
});
