import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import * as sdk from "../../sdk/index.js";
import * as kernel from "../../sdk/kernel.js";
import * as occt from "../../sdk/occt.js";
import * as root from "../../index.js";
import { registerBuilder } from "../../index.js";
import { Provider } from "../../sdk/provider.js";
import { Output } from "../../sdk/output.js";
import { SDK_MINOR, SDK_MINOR_SINCE, SDK_REVISION_SINCE, SDK_SINCE } from "../../sdk/version.js";
import { ENGINE_NAMESPACE_SPECIFIERS, engineShimModuleSource } from "../../browser/index.js";

const PACKAGE_JSON = path.resolve(import.meta.dirname, "../../../package.json");

/** Package subpaths no model imports: the server, the browser host itself, the viewer bundle, the types of a workspace's page. */
const HOST_ONLY_EXPORTS = ["./server", "./server/api", "./browser", "./viewer-ui", "./viewer-ui/style.css", "./workspace"];

describe("the fluidcad/sdk entry points", () => {
  it("export Feature, defineFeature, definePart, Generator, defineAssembly, registerBuilder, parseCall, SDK_VERSION, and the provider and output API, never SceneObject", () => {
    expect(Object.keys(sdk).sort()).toEqual([
      "Feature", "Generator", "OutputRefusal", "ProviderArgsError", "SDK_VERSION", "defineAssembly", "defineFeature", "defineOutput",
      "definePart", "defineProvider", "parseCall", "registerBuilder",
    ]);
    expect(sdk.registerBuilder).toBe(registerBuilder);
    expect(Object.keys(kernel)).not.toContain("SceneObject");
  });

  it("export what a package's provider modules write with, and never the registries: the engine registers what a module exports", () => {
    const provider = sdk.defineProvider({ id: "object-count", compute: ({ scene }) => scene.getAllSceneObjects().length });
    expect(Provider.is(provider)).toBe(true);
    const output = sdk.defineOutput({
      id: "object-list", title: "Object list", formats: ["json"], from: provider,
      write: (data, _options, _format, { baseName }) => ({ files: [{ fileName: `${baseName}.json`, data: JSON.stringify(data), mime: "application/json" }] }),
    });
    expect(Output.is(output)).toBe(true);
    expect(new sdk.ProviderArgsError("no").name).toBe("ProviderArgsError");
    expect(new sdk.OutputRefusal("no", 422).status).toBe(422);
    for (const internal of ["Providers", "Outputs", "Provider", "Output", "UnknownProviderError", "UnknownOutputError"]) {
      expect(Object.keys(sdk)).not.toContain(internal);
    }
  });

  it("leave the root entry to the engine and its hosts: the provider API is the SDK's alone", () => {
    for (const name of ["defineProvider", "defineOutput", "ProviderArgsError", "OutputRefusal", "Provider", "Output"]) {
      expect(Object.keys(root), name).not.toContain(name);
    }
  });

  it("name the SDK version a package records: a positive integer, bumped only on a breaking SDK change", () => {
    expect(Number.isInteger(sdk.SDK_VERSION)).toBe(true);
    expect(sdk.SDK_VERSION).toBeGreaterThanOrEqual(1);
  });

  it("name the first FluidCAD of every minor revision, the current one's SDK_MINOR_SINCE, none older than the one before it", () => {
    const revisions = Object.keys(SDK_REVISION_SINCE).map(Number).sort((a, b) => a - b);
    expect(revisions).toEqual(Array.from({ length: SDK_MINOR + 1 }, (_, revision) => revision));
    expect(SDK_REVISION_SINCE[0]).toBe(SDK_SINCE);
    expect(SDK_REVISION_SINCE[SDK_MINOR]).toBe(SDK_MINOR_SINCE);
    const parts = (version: string) => version.split(".").map(Number);
    for (const revision of revisions.slice(1)) {
      const [before, since] = [parts(SDK_REVISION_SINCE[revision - 1]), parts(SDK_REVISION_SINCE[revision])];
      const order = before.map((n, i) => n - since[i]).find(d => d !== 0) ?? 0;
      expect(order, `revision ${revision}`).toBeLessThanOrEqual(0);
    }
    expect(Object.isFrozen(SDK_REVISION_SINCE)).toBe(true);
  });

  it("keep the unstable kernel to the surface the standoff builds with, the wrappers raw shapes come back into, and what a provider measures with", () => {
    expect(Object.keys(kernel).sort()).toEqual([
      "BodyShape", "BooleanOps", "Edge", "Face", "Mesh", "Primitives", "Shape", "ShapeFactory", "ShapeOps", "ShapeProps", "Sheet", "Solid", "Vertex", "Wire",
    ]);
  });

  it("keep raw OpenCascade to its own entry: the instance and the scope its code runs in", () => {
    expect(Object.keys(occt).sort()).toEqual(["OccScope", "getOC"]);
    expect(Object.keys(sdk)).not.toContain("getOC");
    expect(Object.keys(kernel)).not.toContain("getOC");
  });

  it("link in the browser host like every other engine namespace", () => {
    expect(ENGINE_NAMESPACE_SPECIFIERS).toContain("fluidcad/sdk");
    expect(ENGINE_NAMESPACE_SPECIFIERS).toContain("fluidcad/sdk/kernel");
    expect(ENGINE_NAMESPACE_SPECIFIERS).toContain("fluidcad/sdk/occt");
    expect(engineShimModuleSource("fluidcad/sdk")).toContain("export const Feature =");
    expect(engineShimModuleSource("fluidcad/sdk")).toContain("export const defineFeature =");
    expect(engineShimModuleSource("fluidcad/sdk")).toContain("export const definePart =");
    expect(engineShimModuleSource("fluidcad/sdk")).toContain("export const Generator =");
    expect(engineShimModuleSource("fluidcad/sdk")).toContain("export const defineAssembly =");
    expect(engineShimModuleSource("fluidcad/sdk")).toContain("export const SDK_VERSION =");
    expect(engineShimModuleSource("fluidcad/sdk")).toContain("export const defineProvider =");
    expect(engineShimModuleSource("fluidcad/sdk")).toContain("export const defineOutput =");
    expect(engineShimModuleSource("fluidcad/sdk/kernel")).toContain("export const Primitives =");
    expect(engineShimModuleSource("fluidcad/sdk/occt")).toContain("export const OccScope =");
  });

  it("are what the browser host links: every model-facing package export, and nothing else", () => {
    const exportsMap = JSON.parse(fs.readFileSync(PACKAGE_JSON, "utf8")).exports as Record<string, string>;
    const modelFacing = Object.keys(exportsMap)
      .filter(subpath => !HOST_ONLY_EXPORTS.includes(subpath))
      .map(subpath => subpath === "." ? "fluidcad" : `fluidcad/${subpath.slice(2)}`);
    expect([...ENGINE_NAMESPACE_SPECIFIERS].sort()).toEqual(modelFacing.sort());
  });
});
