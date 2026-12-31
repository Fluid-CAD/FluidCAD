import { readUnitStatement } from './code-editor/index.ts';
import { parseProjectUnit, type LengthUnit } from './project-config.ts';

/**
 * The suffixes a FluidCAD script can carry (lib `SCRIPT_SUFFIXES` less
 * `.params.js`, which is a script to the engine and a document here). A
 * drawing is one: its statements have source locations, it imports the
 * parts it draws, and the cross-file scans and a pack read it as they read
 * a part or an assembly.
 */
export const SCRIPT_SUFFIXES = ['.fluid.js', '.part.js', '.assembly.js', '.drawing.js'];

/**
 * Whether a path names a FluidCAD script: a part, an assembly or a drawing.
 * Only a part declares a unit (an assembly is in the project unit, a
 * drawing in paper millimetres); the others read as declaring none.
 */
export function isScriptPath(filePath: string): boolean {
  return SCRIPT_SUFFIXES.some(suffix => filePath.endsWith(suffix));
}

/**
 * A file's declared unit, read statically from its `unit('…')` statement —
 * no execution, so it works for files that don't evaluate (a broken import,
 * an engine that predates units) and from engine-free paths like `pack`.
 * Null when the file declares none, or declares something that isn't a
 * length unit (the lint reports that; readers fall back to the project
 * unit, which is what the runtime does for an undeclared file).
 */
export async function readDeclaredUnit(code: string): Promise<LengthUnit | null> {
  const statement = await readUnitStatement(code);
  if (!statement) {
    return null;
  }
  return parseProjectUnit(statement.unit);
}
