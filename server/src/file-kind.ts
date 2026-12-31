import { FileKinds, FileTemplates } from './file-kinds.ts';

/**
 * The questions the server asks of a path's kind, answered from the
 * {@link FileKinds} registry (`file-kinds.ts`), which holds the suffixes.
 */

export type FluidScriptKind = 'part' | 'assembly' | 'drawing';

/** The scene a model file renders as; null for anything that is not a model. */
export function detectKind(filePath: string): FluidScriptKind | null {
  const kind = FileKinds.of(filePath);
  return kind?.role === 'model' ? kind.sceneKind ?? null : null;
}

export function isFluidScriptFile(filePath: string): boolean {
  return detectKind(filePath) !== null;
}

/**
 * A document (a params file, an `.html` page): not a model, never rendered
 * as the scene; opening it opens its workspace (`FileKinds`).
 */
export function isDocumentFile(filePath: string): boolean {
  return FileKinds.of(filePath)?.role === 'document';
}

/** The suffix of a global-parameters module (`docs/global-parameters-plan.md` §2.2). */
export const PARAMS_FILE_SUFFIX = FileKinds.PARAMS_SUFFIX;

/**
 * A `*.params.js` file: a module of exported `param()` declarations every
 * model in the project may import. It is not a model — `detectKind` stays
 * null for it, it is never rendered as the scene — so a path is one or the
 * other, never both.
 */
export function isParamsFile(filePath: string): boolean {
  return FileKinds.of(filePath)?.id === 'params';
}

/** What a new params file starts as: the one import its declarations need. */
export const PARAMS_FILE_TEMPLATE = FileTemplates.PARAMS;

/** The suffix of a custom feature module (`docs/custom-features`): the `FeatureModules` walker's. */
export const FEATURE_FILE_SUFFIX = FileKinds.FEATURE_SUFFIX;

/**
 * A `*.feature.js` file: a module whose named exports are feature builders
 * the toolbar's Custom menu offers. Not a model — `detectKind` stays null
 * for it — so a path is one or the other, never both.
 */
export function isFeatureFile(filePath: string): boolean {
  return FileKinds.of(filePath)?.id === 'feature';
}

/**
 * Starter content for a file the editor creates empty: its kind's template
 * ({@link FileTemplates}). A new part or assembly begins as an exported
 * `part()` / `assembly()` definition, a drawing as an exported `drawing()`
 * with one sheet, a params file with the `param` import
 * and nothing else — the Parameters panel adds its declarations — and a
 * feature file as a working feature. A file of no kind, or of a kind with no
 * template, starts blank.
 */
export function newFileContent(filePath: string): string {
  return FileKinds.of(filePath)?.template?.(filePath) ?? '';
}

/** What a new feature module starts as ({@link FileTemplates.feature}). */
export function newFeatureFileContent(filePath: string): string {
  return FileTemplates.feature(filePath);
}
