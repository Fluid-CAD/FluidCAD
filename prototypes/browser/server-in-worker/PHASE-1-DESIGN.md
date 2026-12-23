# Phase 1 design: the seams, their order and their size

What `INJECTION-LIST.md` implies for the shared code. The interface and the commit split are proposals; nothing here was applied to the product. Counts come from `node scan/injection-list.mjs`.

## The decision

**Bind one platform per process, once, at the entry. Do not thread it through constructors.** `PackageRoots.` alone is used 139 times in 31 files, `readProjectConfig` 32 times in 20, and both are static calls. Passing a file interface to every caller would rewrite hundreds of signatures for a value that never varies: one process, or one worker, serves one project. `FluidCadServer` still takes its host as an argument, because hosts do vary (tests, scratch engines).

## The platform

It lives in `lib/platform/`, because `lib` needs it and cannot import from `server`.

```ts
export interface Platform {
  files: ProjectFiles;
  sha1(content: string | Uint8Array): string;      // hex
  sha256(content: string | Uint8Array): Uint8Array;
  env(name: string): string | undefined;           // undefined in the browser
  homeDirectory: string | null;                    // null in the browser: no user library, no ~ in messages
  engineVersion: string;
  engineAsset(name: EngineAsset): string;          // URL or path: the grammar, bridge.js, the workspace kit
  preferences: PreferenceStore;                    // read(), readSync(), write()
  fonts: FontSource;                               // list(), open(path)
  framesOf: ((stack: string) => StackFrame[]) | null;  // the module host's reading of a stack; null: lib parses it
  bundle: ModuleBundler | null;                    // esbuild; esbuild-wasm later
}
export function installPlatform(platform: Platform): void;
export const platform: Platform;                   // throws "no platform installed" when read too early
```

`lib/platform/default.ts` installs the Node platform and is imported by `lib/index.ts`. The browser build replaces that one file. Two copies of `lib` on a desktop, the case `lib-identity.ts` reports, each install their own Node platform, so nothing changes there.

### Project files

```ts
export type FileKind = 'file' | 'directory' | 'link' | 'other';
export type FileStat = { kind: FileKind; size: number; mtimeMs: number };

/** Synchronous. Errors carry Node's `code` (ENOENT, EEXIST, ENOTDIR, ENOTEMPTY). */
export interface ProjectFiles {
  readText(path: string): string;
  readBytes(path: string, options?: { followLinks?: boolean }): Uint8Array;
  stat(path: string, options?: { followLinks?: boolean }): FileStat | null;   // null: not there
  list(directory: string): { name: string; kind: FileKind }[];
  canonical(path: string): string;                       // links resolved; throws ENOENT
  write(path: string, content: string | Uint8Array, options?: { exclusive?: boolean; atomic?: boolean; mode?: number }): void;
  makeDirectory(path: string): void;                     // with its parents
  move(from: string, to: string): void;
  remove(path: string): void;                            // a file, or a tree
  removeEmptyDirectory(path: string): void;
  readTextLater(path: string): Promise<string>;
  listLater(directory: string): Promise<{ name: string; kind: FileKind }[]>;
}
```

Why this shape:

- **227 file calls become these.** The largest groups are `realpath` 43, `stat` 46, `readFile` 49 and `existsSync` 26.
- **Synchronous**, because 196 of the 227 are, including every one measured on a render.
- **It throws Node's codes**, because routes branch on `ENOENT` and `EEXIST` (`routes/files.ts:207`, `:313`, `:384`). Keeping them makes most replacements mechanical.
- **Two asynchronous reads stay.** 31 calls are asynchronous today, mostly catalog walks over a whole project. Making those synchronous would block the desktop's engine thread. The snapshot answers them at once.
- **`exclusive` and `atomic`** replace `wx` flags and `files/atomic-write.ts`.
- **`canonical` is the identity in the browser** apart from the ENOENT. It is the most frequent call measured: 20 of the 26 operations behind one file-tree request.

The in-memory implementation journals its writes, because 44 of the calls write: `fluidcad.json`, the UI state, STEP caches, renames, installs. The worker posts the journal to the page, and the dispatcher should hold a reply until the store has confirmed the writes the call made. Otherwise a route would answer "saved" before anything was. That last rule is inferred, not tried.

### What the plan listed separately and need not be

- **Asset writer and asset stamps.** Both are `lib/io/file-import.ts` calling `write` and `stat`, so the file interface covers them. Only the font source needs its own seam.
- **`path`.** Common code may keep importing it (306 uses in 63 files) and the browser build aliases it to a POSIX version. It is the one Node import the lint allows.

### Where Windows separators matter

Fourteen uses of `sep` in kept code, listed in `INJECTION-LIST.md`. All but `lib/project-unit.ts:125` are containment tests of the form `real.startsWith(root + sep)`. A single `platform.files`-based helper, `isWithin(root, path)`, can replace them. The rest of the code already sends `relative()` results through `normalizePath`. Browser roots are POSIX paths on every operating system, so the POSIX alias is right even on Windows.

## Stack frames

`lib/common/stack-frames.ts` parses `Error.stack` itself, which cannot work in WebKit: models load from Blob URLs there, and only the host knows whose each URL is. `StackFrames.parse` should ask `platform.framesOf` when a host sets it. The prototype replaces the method from outside, and with that lines, apply-feature and compile errors are right in WebKit. It belongs in commit 4.

## Hashing

All nine `createHash` sites are synchronous and WebCrypto's digest is not, so the browser needs a JavaScript implementation. The prototype's agrees with Node on 36 digests and runs at 64 MB/s for sha256 and 30 MB/s for sha1 in V8. **This changes the plan's Phase 5 row, which names WebCrypto.** WebCrypto could still serve an install, which is asynchronous anyway.

## Transport

`server/src/http/router.ts`: `Router`, `RouteRequest`, `RouteResponse`, `dispatch`. The prototype's is 230 lines over `path-to-regexp`, the matcher Express 5 itself uses. Fifty-two router files change one import line.

**The desktop keeps Express.** Routers are declared on the neutral `Router`, and `toExpress(router)` declares them again on a real `express.Router` (`src/transport/express-replay.ts`, 33 lines). Express goes on parsing, matching and answering, so ETags, HEAD and body limits do not change. Both ways were run against the repository's route tests; see `FINDINGS.md`.

**Replies and pushes go over one `MessagePort`**, or a reply can overtake the push that was sent before it (seen in WebKit).

The dispatcher must give a handler `res.on('close')` with `writableFinished` false when a caller aborts: model builds and hub installs use it to cancel. The host guard stays in the Node entry, since a worker's calls carry no `Host` header and would all be refused.

`server-core.ts` needs one more seam. It takes a `WebSocketServer`; it should take a source of connections (`onConnection`, `send`, `close`, `isOpen`), with `ws` behind it on Node and `MessagePort` in the worker. Everything else in it ran unchanged in the prototype.

## `FluidCadServer` and the entry

- `host` becomes a required argument. The default is used by `index.ts`, `scripts/perf/assembly-load.mjs` and 21 calls in 14 test files. `api.ts` keeps exporting `LocalSceneHost`.
- The engine-identity check (`lib-identity.ts`) moves behind the Vite host, the only one it concerns.
- `readProjectConfiguration` and `rememberProjectConfiguration` move out of `routes/project-state.ts`: the engine imports a route file for them today.
- **`index.ts` has to be split, which the plan does not mention.** Its 1,322 lines hold the render orchestration (`runLiveRender`, `emitSuccess`, `closeFile`, the version counter, the last scene by file) as module state beside the port, the IPC and the shutdown. Nothing can import it. `createEngineApp({ server, project, connections, engineVersion })` takes the orchestration and mounts the routers; `index.ts` keeps the process, the HTTP server, the host guard, the static UI, the watchers and discovery. The prototype had to copy a shortened `runLiveRender` (`src/engine-app.ts`) for want of this.
- **A browser host must give up one event-loop turn before it loads a module.** Without it, renders queued in a burst are never superseded: ten of ten were built and sent in Chromium and Firefox, against one of ten on the desktop. Phase 2 owns this; Phase 1 should state it on `SceneHost.loadModule`.

## Module boundary

| Layer | Where | May import |
|---|---|---|
| Common | `lib/**` except `lib/platform/node*`; `server/src/**` except the list below | common code, `path`, browser-safe packages |
| Node | `server/src/index.ts`, `server/src/host/**` except `scene-host.ts` and `source-url-encoding.ts`, `lib/platform/node.ts`, and the files in section 5 of the list | anything |
| Browser | a new `web/` (Phase 2) | common code, browser-safe packages |

The lint is `scan/scan.mjs` turned into a script with a test: no Node module but `path`, no `process`, `Buffer`, `__dirname` or `import.meta.dirname`, and no import of a Node file, in common code. Its Node list can only shrink. The repository has no ESLint, and the scan takes about two seconds. **Beside it, bundle the browser entry with no shims in the test run.** That is what caught fontkit, whose browser build lacks `openSync`: a failure that is not a Node import, which a lint cannot see.

Files the CLI and MCP import by path from `server/dist` (the hub publisher, the package builder, credentials) should stay where they are. Moving them into a `node/` directory would change about 40 paths in `bin/` and `mcp/` for no gain.

## Commits, each leaving the desktop green

| # | Commit | Size | Risk |
|---|---|---|---|
| 1 | `test(server)`: `pause-after` and `project-state` go through HTTP, not Express's internals | 2 files | none |
| 2 | `refactor(server)`: neutral router, replayed on Express; the route tests run a second time through the dispatcher | 52 import lines, 2 new files | low; proven here |
| 3 | `feat(engine)`: the platform, its Node and in-memory file implementations and one contract test for both | new files | none |
| 4 | `refactor(engine)`: `lib` reads and writes through it; the font source; stack frames | 19 uses in 3 files, and `font-registry.ts` | low; check the viewer build |
| 5 | `refactor(server)`: core file reads and containment | most of 119 calls in 36 files | medium: hot paths |
| 6 | `refactor(server)`: core file writes | the rest of them | medium: atomicity, exclusive create |
| 7 | `refactor(server)`: packages | 91 calls in 15 files | medium; 31 package test files cover it |
| 8 | `refactor(server)`: hashing, ids, bytes, one-turn waits | 9 and 39 uses | low; published tree hashes must not change |
| 9 | `refactor(server)`: preferences, home, environment, engine version and assets, bundler | the server's part of 61 uses in 17 files | low |
| 10 | `refactor(engine)`: `FluidCadServer` takes its host; identity check and remembered configuration move | 23 constructor calls | low |
| 11 | `refactor(server)`: cut the imports into left-out files | 24 imports in 17 files | medium: `package-roots.ts` is imported by 15 core files |
| 12 | `refactor(server)`: connections behind `server-core.ts` | 1 file, its tests | low |
| 13 | `refactor(server)`: `createEngineApp` out of `index.ts` | 1,322 lines | **highest**: ordering of renders and messages |
| 14 | `test(server)`: the boundary lint and the shimless browser bundle | 2 files | none |

Commits 1, 2, 3 and 10 do not depend on each other. The lint can land with commit 3, listing today's violations as allowed, so the list shrinks with each commit. Packages (7) and most of 11 are needed for Phase 5, not Phase 2, but `apply-feature` already imports the installer (`routes/foreign-exposure.ts` to `routes/part-catalog.ts` to `packages/package-adoption.ts`), so at least that chain has to be cut first.

After commit 4, rebuild the viewer: it aliases `fs`, `path` and `crypto` for `lib` with shims of its own, and a new import in `lib/platform/node.ts` could ask those shims for a name they lack.
