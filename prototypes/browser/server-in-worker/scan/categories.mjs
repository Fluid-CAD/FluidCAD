// Where each use goes in Phase 1. Rules by file first, by operation second;
// the first match wins. A new use that no rule covers is reported as
// `unsorted`, so re-running the scan in Phase 1 shows what was missed.

export const CATEGORIES = {
  files: 'Project-files interface (`platform.files`)',
  hash: 'Injected hashing (`platform.sha1`, `platform.sha256`)',
  host: 'Injected host',
  pure: 'Pure-JS or web-standard replacement',
  out: 'Left out of the browser build',
};

const S = 'server/src/';
/** [file pattern, category, what replaces it, first and last line (optional)] */
const FILE_RULES = [
  // The desktop's own process.
  [/^server\/src\/index\.ts$/, 'out', 'becomes the Node entry over `createEngineApp`'],
  [/^server\/src\/(routes\/agent|agent-credentials)\.ts$/, 'out', 'the agent stays a desktop feature'],
  [/^server\/src\/(global-registry|instance-file)\.ts$/, 'out', 'process discovery for MCP and the CLI'],
  [/^server\/src\/lib-identity\.ts$/, 'out', 'moves behind the Node SceneHost'],
  [/^server\/src\/host\//, 'out', 'the Vite SceneHost and its helpers'],
  [/^server\/src\/files\/atomic-write\.ts$/, 'out', 'becomes `platform.files.write` on Node'],
  [/^server\/src\/files\/project-watcher\.ts$/, 'out', 'the browser store announces its own changes'],
  [/^server\/src\/packages\/package-data-watcher\.ts$/, 'out', 'as the project watcher'],
  [/^server\/src\/packages\/(package-editor-types|package-type-links)\.ts$/, 'out', 'links under node_modules for tsserver'],
  [/^server\/src\/packages\/package-scratch\.ts$/, 'out', 'an install writes through the store'],
  [/^server\/src\/packages\/package-scaffold\.ts$/, 'out', 'only the CLI imports it'],
  [/^server\/src\/model-package\//, 'out', 'the retired model packer (only api.ts exports it)'],
  [/^server\/src\/routes\/engine-types\.ts$/, 'out', 'a static file per engine version'],
  [/^server\/src\/hub\/hub-(app-login|app-publish|credentials|download|file-cache|login|logout|maintainer|publisher|transport)\.ts$/, 'out', 'the browser has a hub transport and sign-in of its own (Phase 5)'],
  // What a host hands in.
  [/^server\/src\/preferences\.ts$/, 'host', 'preference store'],
  [/^server\/src\/fluidcad-home\.ts$/, 'host', 'user folder (null in the browser)'],
  [/^server\/src\/(hub\/hub-config|engine-health|routes\/health)\.ts$/, 'host', 'environment', ['express']],
  [/^server\/src\/html-view\/(html-document|workspace-kit)\.ts$/, 'host', 'engine asset (scripts shipped beside the code)', ['path.extname']],
  [/^server\/src\/code-editor\/parser\.ts$/, 'host', 'engine asset (grammar location)'],
  [/^server\/src\/packages\/module-closure\.ts$/, 'host', 'bundler (esbuild-wasm in the browser)'],
  [/^server\/src\/server-core\.ts$/, 'host', 'page connections', ['Buffer', 'crypto']],
  [/^lib\/io\/font-registry\.ts$/, 'host', 'font source'],
  [/^lib\/oc\/init\.ts$/, 'host', 'kernel loader'],
  [/^lib\/(common\/log|index)\.ts$/, 'host', 'environment (already guarded by `typeof process`)'],
  [/^lib\/(project-unit|rendering\/entry-file)\.ts$/, 'files', 'the `typeof process` guard goes with the direct fs call', ['path', 'fs']],
];

/** Single sites whose category is not their file's or their operation's. */
const SITE_RULES = [
  [`${S}packages/resolver.ts`, 'runningEngineVersion', 'host', 'engine version, handed in'],
  [`${S}packages/package-roots.ts`, 'process', 'host', 'environment'],
  [`${S}packages/package-roots.ts`, 'accessSync', 'host', 'checks the library setting; no library in the browser'],
  [`${S}packages/package-roots.ts`, 'constants', 'host', 'checks the library setting; no library in the browser'],
  [`${S}routes/model-build-answers.ts`, 'homedir', 'host', 'user folder (null in the browser)'],
  [`${S}edit-acks.ts`, 'process', 'pure', '`randomUUID`: the id only has to be unique'],
];

const NOTES = {
  path: 'nothing: `path` stays the one Node import common code may have, aliased to a POSIX `path` in the browser build',
  Buffer: '`Uint8Array` helpers: byteLength, base64, concat',
  random: '`globalThis.crypto`, the same call in Node 22 and every browser',
  express: '`Router` from `server/src/http/router.ts`',
  setImmediate: 'a one-turn helper over `MessageChannel`',
};

/** `use` with its category; `unsorted` when no rule covers it. */
export function categorize(use) {
  const module = use.module.replace('fs/promises', 'fs');
  for (const [file, what, category, note] of SITE_RULES) {
    if (use.file === file && (use.operation.includes(what) || use.module === what || use.in.includes(what))) {
      return { category, note };
    }
  }
  for (const [pattern, category, note, except] of FILE_RULES) {
    if (pattern.test(use.file) && !(except ?? []).some((e) => e === use.module || e === `${use.module}.${use.operation}`)) {
      return { category, note };
    }
  }
  if (module === 'path') return { category: 'pure', note: NOTES.path };
  if (module === 'fs') return { category: 'files', note: filesOperation(use.operation) };
  if (module === 'crypto') return use.operation === 'createHash' ? { category: 'hash', note: '' } : { category: 'pure', note: NOTES.random };
  if (module === 'Buffer') return { category: 'pure', note: NOTES.Buffer };
  if (module === 'express' && use.operation === 'Router') return { category: 'pure', note: NOTES.express };
  if (module === 'setImmediate') return { category: 'pure', note: NOTES.setImmediate };
  return { category: 'unsorted', note: '' };
}

/** The interface operation an fs call becomes. */
export function filesOperation(operation) {
  const name = operation.replace(/^promises\./, '').replace(/Sync$/, '').replace(/^constants\..*/, 'open');
  return {
    readFile: 'readText / readBytes', open: 'readBytes', existsSync: 'stat', exists: 'stat', stat: 'stat', lstat: 'stat', access: 'stat',
    realpath: 'canonical / within', readdir: 'list', writeFile: 'write', appendFile: 'readText and write', mkdir: 'makeDirectory', rename: 'move',
    unlink: 'remove', rm: 'remove', rmdir: 'removeEmptyDirectory', cp: 'list, readBytes and write', chmod: 'write (its mode, which the browser ignores)', symlink: 'none',
  }[name] ?? name;
}

export const isSync = (use) => {
  if (use.module === 'fs/promises' || use.operation.startsWith('promises.')) return false;
  return use.module === 'fs' ? /Sync$|^constants/.test(use.operation) : true;
};

/** Sites on hot paths that trace-hot.mjs's small project does not reach, read by hand. */
export const HOT_BY_READING = {
  'lib/io/file-import.ts:189': 'every load() a render builds', 'lib/io/file-import.ts:215': 'every load() a render builds',
  'lib/io/file-import.ts:318': 'every load() and text() a render evaluates',
  'lib/project-unit.ts:67': 'per directory, per render', 'lib/project-unit.ts:81': 'per directory, per render',
  'server/src/render-inputs.ts:116': 'per file whose stat moved',
  'server/src/packages/package-integrity.ts:40': 'per pinned package, per resolve', 'server/src/packages/package-integrity.ts:42': 'per file of a pinned package',
  'server/src/packages/package-manifests.ts:25': 'per package, per resolve',
  'server/src/packages/tree-hash.ts:78': 'per pinned package whose stamp moved', 'server/src/packages/tree-hash.ts:84': 'per file of such a package',
  'server/src/part-catalog/cache.ts:33': 'per part file listed', 'server/src/part-catalog/cache.ts:53': 'per part file listed',
  'server/src/files/project-paths.ts:41': 'every file route',
};
