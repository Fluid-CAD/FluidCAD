import { ModuleExports } from '../../../lib/dist/common/module-exports.js';
import { isAssemblyDefinition, isDrawingDefinition, isPartDefinition, type LoadModuleOptions } from './scene-host.ts';

/**
 * Resolve the exports of a module a render evaluated and build them: what
 * `SceneHost.loadModule` does beyond `loadModuleRaw`, the same in every host.
 */
export async function buildEntryExports(mod: Record<string, any>, options: LoadModuleOptions): Promise<void> {
  // Every export resolved first (a factory called for what it returns;
  // a class — a generator beside its defineAssembly() — is a declaration
  // and is never called), so the render can refuse the parts the module
  // does not export before any export builds.
  const exports: [string, unknown][] = [];
  for (const [name, value] of Object.entries(mod)) {
    exports.push([name, await ModuleExports.resolve(value)]);
  }
  options.onExports?.(exports);
  for (const [, result] of exports) {
    // A drawing file renders its drawing and nothing else (see
    // `LoadModuleOptions.drawing`).
    if (options.drawing) {
      if (isDrawingDefinition(result)) {
        result.run();
      }
      continue;
    }
    // assembly() definitions are LAZY — an exported factory (or a direct
    // definition export) creates no scene records until run. Entry-file
    // renders execute the definition at ROOT scope, so its `.grounded()`
    // declarations apply natively — this is what makes standalone editing
    // of a sub-assembly file work without a "grounded" parameter hack.
    if (isAssemblyDefinition(result)) {
      result.run();
    }
    // part() definitions are lazy too — exported ones materialize their
    // default variant so the defining file renders standalone (the
    // definition's own variant cache dedupes when an insert already
    // built it).
    if (isPartDefinition(result)) {
      result.materialize();
    }
  }
}
