// The scene facts (docs/workspace-panels-plan.md, WP 4.1): the names of the
// yes-or-no statements that hold of a rendered scene, told with every
// render for the page's panels to wait on. `sheetMetal` holds exactly when
// the flat patterns would list a part, and is told without unfolding one;
// `mates` of an assembly with a mate; `sectionView` of a scene with a
// saved section view; and a provider may add one under its id.

import { describe, it, expect, afterEach, afterAll, vi } from "vitest";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import type { Scene } from "../../rendering/scene.js";
import { SceneFacts } from "../../rendering/scene-facts.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import section from "../../core/section.js";
import part from "../../core/part.js";
import connector from "../../core/connector.js";
import insert from "../../core/insert.js";
import mate from "../../core/mate.js";
import select from "../../core/select.js";
import sheetMetal from "../../core/sheet-metal/sheet-metal.js";
import tab from "../../core/sheet-metal/tab.js";
import flange from "../../core/sheet-metal/flange.js";
import { face } from "../../filters/index.js";
import { FlatPattern } from "../../oc/sheet-metal/flat-pattern.js";
import { FlatPatterns } from "../../features/sheet-metal/flat-pattern-service.js";
import { defineProvider, type Provider } from "../../sdk/provider.js";
import { Providers } from "../../sdk/provider-registry.js";
import type { Part } from "../../features/part.js";
import { testRect } from "../helpers/profiles.js";

/** A tray: a tab with a flange round its outline. */
function tray(): Scene {
  sheetMetal(2);
  const base = tab(sketch("xy", () => { testRect(100, 60); })) as any;
  flange(20, base.endEdges());
  return render();
}

/** A plain box. */
function box(): Scene {
  sketch("xy", () => { testRect(20, 20); });
  extrude(10);
  return render();
}

/** A 20×20×10 block with a connector on its top face and one on its bottom face. */
function block(): Part {
  return part("block", () => {
    sketch("xy", () => { testRect(20, 20); });
    extrude(10);
    connector("top", select(face().planar().onPlane("xy", 10)));
    connector("bottom", select(face().planar().onPlane("xy", 0)));
  }) as unknown as Part;
}

/** Two blocks in an assembly, the second fastened onto the first when `mated`. */
function stack(mated: boolean): Scene {
  getSceneManager().startScene();
  const scene = getSceneManager().startAssemblyScene();
  const definition = block();
  const base = insert(definition).grounded();
  const lid = insert(definition).translate(100, 50, 30);
  if (mated) {
    mate("fastened", base.connectors.top, lid.connectors.bottom);
  }
  render();
  return scene;
}

describe("scene facts", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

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

  it("tell a sheet metal part as sheetMetal, without unfolding it", () => {
    const unfold = vi.spyOn(FlatPattern, "of");
    const scene = tray();
    expect(SceneFacts.of(scene)).toEqual(["sheetMetal"]);
    expect(getSceneManager().facts(scene)).toEqual(["sheetMetal"]);
    expect(unfold).not.toHaveBeenCalled();
    // The part the fact stands for is the one the flat patterns list.
    expect(FlatPatterns.of(scene)).toHaveLength(1);
  });

  it("tell a plain part nothing: no sheet metal, no mates, no section view", () => {
    expect(SceneFacts.of(box())).toEqual([]);
  });

  it("tell no sheet metal for a part that states the rules but was built with no sheet metal tool", () => {
    sheetMetal(2);
    sketch("xy", () => { testRect(20, 20); });
    extrude(10);
    const scene = render();
    expect(FlatPatterns.of(scene)).toEqual([]);
    expect(SceneFacts.of(scene)).toEqual([]);
  });

  it("tell an empty scene nothing", () => {
    expect(SceneFacts.of(render())).toEqual([]);
  });

  it("tell a saved section view as sectionView, beside the sheet metal", () => {
    sketch("xy", () => { testRect(20, 20); });
    extrude(10);
    section("A-A", "xz");
    expect(SceneFacts.of(render())).toEqual(["sectionView"]);

    getSceneManager().startScene();
    sheetMetal(2);
    const base = tab(sketch("xy", () => { testRect(100, 60); })) as any;
    flange(20, base.endEdges());
    section("Mid", "yz");
    expect(SceneFacts.of(render())).toEqual(["sheetMetal", "sectionView"]);
  });

  it("tell an assembly with a mate as mates, and one without none", () => {
    const mated = stack(true);
    expect(SceneFacts.of(mated)).toEqual(["mates"]);
    expect(getSceneManager().facts(mated)).toEqual(["mates"]);
    expect(SceneFacts.of(stack(false))).toEqual([]);
  });

  it("tell an assembly that inserts a sheet metal part as sheetMetal, as the flat patterns list the part", () => {
    getSceneManager().startScene();
    const scene = getSceneManager().startAssemblyScene();
    const trayPart = part("tray", () => {
      sheetMetal(2);
      const base = tab(sketch("xy", () => { testRect(100, 60); })) as any;
      flange(20, base.endEdges());
    }) as unknown as Part;
    insert(trayPart).grounded();
    render();
    expect(SceneFacts.of(scene)).toEqual(["sheetMetal"]);
    expect(FlatPatterns.of(scene)).toHaveLength(1);
  });

  it("add a provider's fact under its id when it holds, after the core facts, and none for a provider that tells none", () => {
    register(defineProvider({ id: "test-fact:solids", compute: () => null, fact: scene => scene.getAllSceneObjects().length > 0 }));
    register(defineProvider({ id: "test-fact:never", compute: () => null, fact: () => false }));
    register(defineProvider({ id: "test-fact:none", compute: () => null }));
    expect(SceneFacts.of(tray())).toEqual(["sheetMetal", "test-fact:solids"]);
    expect(Providers.facts(render())).toContain("test-fact:solids");
    getSceneManager().startScene();
    expect(SceneFacts.of(render())).toEqual([]);
  });

  it("a provider's fact that throws does not hold, and the others are still told", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    register(defineProvider({ id: "test-fact:broken", compute: () => null, fact: () => { throw new Error("The kernel gave up."); } }));
    register(defineProvider({ id: "test-fact:always", compute: () => null, fact: () => true }));
    expect(SceneFacts.of(box())).toEqual(["test-fact:always"]);
    expect(logged).toHaveBeenCalledWith('Provider "test-fact:broken" failed to tell its fact:', expect.any(Error));
  });

  it("a provider's fact must be a function, or left out", () => {
    expect(() => defineProvider({ id: "test-fact:bad", compute: () => 1, fact: true } as never))
      .toThrow(/provider 'test-fact:bad': 'fact' must be a function/);
  });
});
