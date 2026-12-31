import { readFileSync, existsSync, readdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Shared by the commands: the fluidcad version they stamp onto what they
// make, and how `export` resolves the entry script.

/** The suffixes of a model an entry can be: a part or an assembly — mirrors the server's file-kind table. */
const SCRIPT_SUFFIXES = ['.part.js', '.assembly.js', '.fluid.js'];
/** The suffix of a drawing file: an entry too, whose export is its sheets. */
const DRAWING_SUFFIX = '.drawing.js';

/** The installed fluidcad version (from the package's own package.json). */
export function readPackageVersion() {
  try {
    const pkgPath = resolve(__dirname, '..', '..', 'package.json');
    return JSON.parse(readFileSync(pkgPath, 'utf8')).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * Resolve the entry script: the override if given, else the sole one.
 *
 * A drawing file draws a part that lives in the same project, so the two
 * are told apart rather than counted together: the sole part or assembly
 * is the entry, as it was before drawings, and a project's drawing is the
 * entry when it is the only script there is, or when `prefer: 'drawing'`
 * says the command can only mean a drawing (`fluidcad export svg` with no
 * `--plane`) and the project has exactly one.
 */
export function findEntry(project, override, { prefer } = {}) {
  if (override) {
    const abs = resolve(project, override);
    if (!existsSync(abs)) {
      throw new Error(`Entry file not found: ${abs}`);
    }
    return abs;
  }
  const files = readdirSync(project);
  const candidates = files.filter((f) => SCRIPT_SUFFIXES.some((suffix) => f.endsWith(suffix)));
  const drawings = files.filter((f) => f.endsWith(DRAWING_SUFFIX));
  if (drawings.length === 1 && (prefer === 'drawing' || candidates.length === 0)) {
    return resolve(project, drawings[0]);
  }
  if (candidates.length === 0) {
    if (drawings.length > 1) {
      throw new Error(`Multiple drawing files found: ${drawings.join(', ')}. Pass --entry to choose one.`);
    }
    throw new Error('No .part.js, .assembly.js, .drawing.js or .fluid.js files found in the project. Pass --entry to specify one.');
  }
  if (candidates.length > 1) {
    if (prefer === 'drawing' && drawings.length > 1) {
      throw new Error(
        `Multiple files found: drawings ${drawings.join(', ')}; models ${candidates.join(', ')}. Pass --entry to choose one.`,
      );
    }
    throw new Error(
      `Multiple model files found: ${candidates.join(', ')}. Pass --entry to choose one.`,
    );
  }
  return resolve(project, candidates[0]);
}
