import * as fluidcadRoot from "../index.js";
import * as core from "../core/index.js";
import * as filters from "../filters/index.js";
import * as constraints from "../core/constraints/index.js";
import * as shapes from "../core/shapes/index.js";
import * as sheetMetal from "../core/sheet-metal/index.js";
import * as drawing from "../core/drawing/index.js";
import * as math from "../math/index.js";
import * as units from "../units/index.js";
import * as sdk from "../sdk/index.js";
import * as sdkKernel from "../sdk/kernel.js";
import * as sdkOcct from "../sdk/occt.js";

/**
 * The engine's public module namespaces, keyed by the import specifiers user
 * models write. Must mirror the root package.json `exports` map — a model
 * compiled in the browser can only reach what the desktop resolver would
 * have offered it.
 */
const ENGINE_NAMESPACES: Record<string, Record<string, unknown>> = {
  "fluidcad": fluidcadRoot as unknown as Record<string, unknown>,
  "fluidcad/core": core as unknown as Record<string, unknown>,
  "fluidcad/filters": filters as unknown as Record<string, unknown>,
  "fluidcad/constraints": constraints as unknown as Record<string, unknown>,
  "fluidcad/shapes": shapes as unknown as Record<string, unknown>,
  "fluidcad/sheet-metal": sheetMetal as unknown as Record<string, unknown>,
  "fluidcad/drawing": drawing as unknown as Record<string, unknown>,
  "fluidcad/math": math as unknown as Record<string, unknown>,
  "fluidcad/units": units as unknown as Record<string, unknown>,
  "fluidcad/sdk": sdk as unknown as Record<string, unknown>,
  "fluidcad/sdk/kernel": sdkKernel as unknown as Record<string, unknown>,
  "fluidcad/sdk/occt": sdkOcct as unknown as Record<string, unknown>,
};

export const ENGINE_NAMESPACE_SPECIFIERS = Object.keys(ENGINE_NAMESPACES);

/** The engine's module for an import specifier as this very bundle runs it, or null for one it has none of. */
export function engineNamespace(specifier: string): Readonly<Record<string, unknown>> | null {
  return Object.hasOwn(ENGINE_NAMESPACES, specifier) ? ENGINE_NAMESPACES[specifier] : null;
}

/**
 * Expose the live namespaces on globalThis for the shim modules produced by
 * `engineShimModuleSource`. Import maps don't work in workers and a blob
 * module's source is inert text — globalThis is the only bridge back to this
 * bundle's single engine instance (two lib instances would mean two scene
 * managers and a broken registry).
 */
export function installEngineNamespaces(): void {
  (globalThis as { __fluidcad?: unknown }).__fluidcad = ENGINE_NAMESPACES;
}

/**
 * Source text of a module that re-exports one engine namespace from
 * globalThis. The in-browser bundler resolves each bare `fluidcad/*` import
 * in model code to one of these instead of bundling a second lib copy.
 */
export function engineShimModuleSource(specifier: string): string {
  const ns = ENGINE_NAMESPACES[specifier];
  if (!ns) {
    throw new Error(`Unknown fluidcad subpath: ${specifier}`);
  }
  const lines: string[] = [];
  for (const name of Object.keys(ns)) {
    if (name === "default") {
      lines.push(`export default globalThis.__fluidcad[${JSON.stringify(specifier)}].default;`);
    } else {
      lines.push(`export const ${name} = globalThis.__fluidcad[${JSON.stringify(specifier)}][${JSON.stringify(name)}];`);
    }
  }
  return lines.join("\n") + "\n";
}
