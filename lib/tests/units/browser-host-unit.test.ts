// BrowserRenderResult.unit on every result path — success, compile error,
// rollback — and the fluidcad/units namespace the in-browser bundler links.

import { describe, it, expect } from "vitest";
import { BrowserEngineHost, ENGINE_NAMESPACE_SPECIFIERS, engineShimModuleSource } from "../../browser/index.js";
import { resolveProjectUnit } from "../../browser/host.js";
import { unit, sketch, extrude } from "../../core/index.js";
import { testRect } from "../helpers/profiles.js";

describe("BrowserEngineHost unit field", () => {
  const host = new BrowserEngineHost();

  it("exposes fluidcad/units to model code", () => {
    expect(ENGINE_NAMESPACE_SPECIFIERS).toContain("fluidcad/units");
    const shim = engineShimModuleSource("fluidcad/units");
    expect(shim).toContain("export const inch =");
    expect(shim).toContain("export const parseLengthUnit =");
  });

  it("reports mm for a model without unit()", async () => {
    await host.init();
    host.setProject({ "model.fluid.js": "" }, "model.fluid.js");
    host.setModuleEvaluator(async () => {
      sketch("xy", () => { testRect(10, 10); });
      extrude(5);
      return {};
    });
    const outcome = await host.render();
    expect(outcome.compileError).toBeNull();
    expect(outcome.unit).toBe("mm");
    // No unit() ran: the document follows the project unit the host booted with.
    expect(outcome.declaredUnit).toBeNull();
    expect(outcome.projectUnit).toBe("mm");
    expect((outcome.result[0] as { unit?: string }).unit).toBe("mm");

    const rolled = host.rollback(0);
    expect(rolled?.unit).toBe("mm");
    expect(rolled?.declaredUnit).toBeNull();
    expect(rolled?.projectUnit).toBe("mm");
  });

  it("follows the project's fluidcad.json when it names a unit", async () => {
    host.setProject({ "model.fluid.js": "", "fluidcad.json": '{ "unit": "in" }' }, "model.fluid.js");
    host.setModuleEvaluator(async () => {
      sketch("xy", () => { testRect(1, 1); });
      extrude(0.5);
      return {};
    });
    const outcome = await host.render();
    expect(outcome.compileError).toBeNull();
    expect(outcome.projectUnit).toBe("in");
    expect(outcome.declaredUnit).toBeNull();
    expect(outcome.unit).toBe("in");
    expect((outcome.result[0] as { unit?: string }).unit).toBe("in");

    // The next project without a descriptor goes back to the boot unit.
    host.setProject({ "model.fluid.js": "" }, "model.fluid.js");
    expect((await host.render()).projectUnit).toBe("mm");
  });

  it("still installs a project through setWorkspace, setProject's name through 0.1.0", async () => {
    host.setWorkspace({ "model.fluid.js": "", "fluidcad.json": '{ "unit": "in" }' }, "model.fluid.js");
    host.setModuleEvaluator(async () => {
      sketch("xy", () => { testRect(1, 1); });
      extrude(0.5);
      return {};
    });
    expect((await host.render()).projectUnit).toBe("in");
    host.setWorkspace({ "model.fluid.js": "" }, "model.fluid.js", { unit: "cm" });
    expect((await host.render()).projectUnit).toBe("cm");
    host.setProject({ "model.fluid.js": "" }, "model.fluid.js");
    expect((await host.render()).projectUnit).toBe("mm");
  });

  it("resolves the project unit: explicit option, then fluidcad.json, then the boot unit", () => {
    const enc = (text: string) => new TextEncoder().encode(text);
    expect(resolveProjectUnit("cm", enc('{ "unit": "in" }'), "mm")).toBe("cm");
    expect(resolveProjectUnit("inches", undefined, "mm")).toBe("in");
    expect(resolveProjectUnit(undefined, enc('{ "unit": "ft", "engine": "0.0.42" }'), "mm")).toBe("ft");
    expect(resolveProjectUnit(null, enc('{ "engine": "0.0.42" }'), "cm")).toBe("cm");
    expect(resolveProjectUnit(undefined, enc('{ "unit": "furlong" }'), "mm")).toBe("mm");
    expect(resolveProjectUnit(undefined, enc("not json"), "mm")).toBe("mm");
    expect(resolveProjectUnit("furlong", undefined, "mm")).toBe("mm");
    expect(resolveProjectUnit(undefined, undefined, "m")).toBe("m");
  });

  it("takes a manifest's fileUnits for the entry: its unit, its declaration, and its unit() accepted", async () => {
    host.setProject({ "parts/inch.part.js": "" }, "parts/inch.part.js", { unit: "mm", fileUnits: { "parts/inch.part.js": "in" } });
    host.setModuleEvaluator(async () => {
      // A bundled model: unit() can't find its file, and the manifest's
      // static read of this same statement stands in for it.
      unit("in");
      sketch("xy", () => { testRect(1, 1); });
      extrude(0.5);
      return {};
    });
    const outcome = await host.render();
    expect(outcome.compileError).toBeNull();
    expect(outcome.unit).toBe("in");
    expect(outcome.declaredUnit).toBe("in");
    expect(outcome.projectUnit).toBe("mm");
    expect((outcome.result[0] as { unit?: string }).unit).toBe("in");

    // Another entry of the same project that declares nothing follows the project unit.
    host.setProject({ "parts/inch.part.js": "", "parts/metric.part.js": "" }, "parts/metric.part.js", { unit: "mm", fileUnits: { "parts/inch.part.js": "in" } });
    host.setModuleEvaluator(async () => {
      sketch("xy", () => { testRect(10, 10); });
      extrude(5);
      return {};
    });
    const metric = await host.render();
    expect(metric.compileError).toBeNull();
    expect(metric.unit).toBe("mm");
    expect(metric.declaredUnit).toBeNull();
  });

  it("keys fileUnits like the entry and skips a unit that isn't one", () => {
    expect([...BrowserEngineHost.fileUnitsOf({ "parts/a.part.js": "inches", "/parts/b.part.js": "cm", "parts/c.part.js": "furlong", "": "mm" })]).toEqual([
      ["/parts/a.part.js", "in"],
      ["/parts/b.part.js", "cm"],
    ]);
    expect(BrowserEngineHost.fileUnitsOf(null).size).toBe(0);
    expect(BrowserEngineHost.fileUnitsOf(undefined).size).toBe(0);
  });

  it("carries the unit on the compile-error path", async () => {
    host.setProject({ "model.fluid.js": "" }, "model.fluid.js");
    host.setModuleEvaluator(async () => {
      // Outside a model file unit() cannot find its caller — the error is
      // surfaced as a compile error, and the result still names a unit.
      unit("in");
      return {};
    });
    const failed = await host.render();
    expect(failed.compileError?.message).toMatch(/unit\(\)/);
    expect(failed.unit).toBe("mm");
    expect(failed.declaredUnit).toBeNull();
    expect(failed.projectUnit).toBe("mm");
  });
});
