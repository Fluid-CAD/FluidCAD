import chokidar from 'chokidar';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * The suffixes the server recognises as FluidCAD scripts (mirror of
 * `server/src/file-kind.ts`): part-design files, assembly drivers, drawing
 * files, and the legacy `.fluid.js` alias for a part.
 */
const FLUID_SCRIPT_SUFFIXES = ['.part.js', '.assembly.js', '.drawing.js', '.fluid.js'];

/**
 * @param {string} filePath
 * @returns {boolean} whether the server would render this file as a model
 */
export function isFluidScriptFile(filePath) {
  return FLUID_SCRIPT_SUFFIXES.some((suffix) => filePath.endsWith(suffix));
}

/**
 * A `*.params.js` global-parameters module (mirror of `isParamsFile` in
 * `server/src/file-kind.ts`). Watched too, but never rendered as the scene:
 * a change is sent with `keepCurrent` so the open model re-renders against
 * it and the viewport stays where it is.
 *
 * @param {string} filePath
 * @returns {boolean}
 */
export function isParamsFile(filePath) {
  return filePath.endsWith('.params.js');
}

/**
 * Creates a file watcher that monitors FluidCAD script files (and the
 * `*.params.js` modules they import) in the project and sends live-update
 * IPC messages to the server process on changes.
 *
 * @param {string} projectPath - Absolute path to the project directory
 * @param {import('child_process').ChildProcess} server - The forked server process
 * @returns {import('chokidar').FSWatcher} The watcher instance (call .close() to stop)
 */
export function createFileWatcher(projectPath, server) {
  const debounceTimers = new Map();

  const watcher = chokidar.watch(projectPath, {
    ignored: /(^|[/\\])(node_modules|\.git)/,
    ignoreInitial: true,
  });

  function sendUpdate(filePath) {
    try {
      const code = readFileSync(filePath, 'utf-8');
      server.send({
        type: 'live-update',
        fileName: filePath,
        code,
        ...(isParamsFile(filePath) ? { keepCurrent: true } : {}),
      });
      console.log(`File changed: ${filePath}`);
    } catch (err) {
      console.error(`Failed to read ${filePath}:`, err.message);
    }
  }

  function onFileChange(filePath) {
    if (!isFluidScriptFile(filePath) && !isParamsFile(filePath)) {
      return;
    }

    if (debounceTimers.has(filePath)) {
      clearTimeout(debounceTimers.get(filePath));
    }

    debounceTimers.set(filePath, setTimeout(() => {
      debounceTimers.delete(filePath);
      sendUpdate(filePath);
    }, 300));
  }

  watcher.on('change', onFileChange);
  watcher.on('add', onFileChange);

  console.log(`Watching for FluidCAD script changes in ${projectPath}`);

  return watcher;
}

/**
 * Finds FluidCAD script files (`.part.js`, `.assembly.js`, `.fluid.js`) in
 * the top level of the project directory, ignoring node_modules and .git.
 *
 * @param {string} projectPath - Absolute path to the project directory
 * @returns {string[]} Absolute paths to discovered script files
 */
export function findFluidFiles(projectPath) {
  try {
    return readdirSync(projectPath)
      .filter((f) => isFluidScriptFile(f))
      .map((f) => join(projectPath, f));
  } catch {
    return [];
  }
}
