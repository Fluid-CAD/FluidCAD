# Can `FluidCadServer` and its routers run in a worker?

**Yes. Option A of feature 1 stands.** `FluidCadServer`, the render route, the code-transform routes and the apply-feature route run in a Web Worker on the real kernel, answered through a function with the shape of `fetch`, in Chromium and Firefox. No product file was changed. The whole of `server/src/index.ts` also starts and answers in a Chromium worker with the same shims.

**Phase 1 is larger than the plan says**, in three ways:

- 68 files call synchronous `fs`, not about 40.
- `server/src/index.ts` holds the render orchestration as module state that nothing can import. Splitting it is the riskiest commit in the phase, and the plan does not list it.
- Hashing cannot use WebCrypto where the code hashes today: all nine sites are synchronous.

It is also simpler in one: the plan's asset writer and asset stamps need no seams of their own, because the file interface covers them.

The work is in `INJECTION-LIST.md` (every use, sorted) and `PHASE-1-DESIGN.md` (interface, boundary, commits).

## Answers

Chromium is 145.0.7632.6 and Firefox 146.0.1, both from Playwright, headless, on an isolated page. The host is a fake `SceneHost` over a two-file in-memory project; `lib` and the threaded kernel are real.

| Question | Answer | Engine | How |
|---|---|---|---|
| What breaks with no shims? | 229 bundling errors. 47 of the 1,126 own source files reached import Node (43 server, 4 `lib`), and 25 npm packages do, almost all through Vite and Express. | esbuild | **measured**, `raw-bundle.mjs`, chains in `evidence/raw-node-imports.txt` |
| How much Node is there in all? | 995 uses in 161 of 1,312 files. 299 are in files the browser leaves out. | TypeScript API | **measured**, `scan/injection-list.mjs`; its import graph matches esbuild's |
| Render, transform, apply-feature through the shim? | All work. The fillet edit came back with a synthesized selector and rendered. | Chromium, Firefox | **measured**, `run.mjs`, 11 of 11 checks in each |
| Binary replies? | STL (15,090 bytes) and STEP (20,086 bytes) arrive whole. | Chromium, Firefox | **measured** |
| Worker asks the page? | The screenshot round trip returns the page's PNG. | Chromium, Firefox | **measured** |
| Pushes in order? | Yes, over one `MessagePort`. | Chromium, Firefox | **measured** |
| Errors? | 400, 404 and a compile error with the right file and line. | Chromium, Firefox | **measured** |
| Does it need Express? | No. Express adds 789 KB minified and 14 Node modules; the neutral router adds 9 KB. | esbuild | **measured** |
| Do the repository's route tests pass on the neutral router? | 2,141 of 2,154. Twelve failures are `pause-after.test.ts` reading `router.stack`. One, in `engine-types.test.ts`, also fails on Express here. | Node | **measured**, 117 files |
| Can the desktop keep Express under the same routers? | Yes: 2,139 of 2,154 with routes declared on the neutral router and replayed on Express. The two further failures are `project-state.test.ts` calling a router directly as middleware. | Node | **measured**, `REPLAY=1` |
| Does the whole server start? | Yes, in about 100 ms. Of 53 calls 34 answered below 400 and none 5xx. The rest lacked parameters, or needed what the build leaves out. | Chromium | **measured**, `run-full.mjs` |
| How many routes are not JSON in, JSON out? | 31 of 232. | TypeScript API | **measured**, `scan/routes.mjs`, list below |
| Do superseded renders work? | Only if the host yields. See below. | Chromium, Firefox | **measured** |

### Timings

| | Chromium | Firefox |
|---|---|---|
| Worker start to kernel ready | 209 ms | 798 ms |
| First render | 138 ms | 67 ms |
| Same code again | 0.8 ms | 0.9 ms |
| Code transform | 1.6 ms | 2.6 ms |
| Apply-feature | 26 ms | 25 ms |
| Small call, median | 0.30 ms | 0.42 ms |

One run each on a machine shared with other agents, with a two-feature model. They show the transport costs nothing that matters; they are not a benchmark. The same small call takes 0.79 ms over HTTP on the desktop. The worker script is 8.3 MB unminified.

### File operations per interaction

Counted in the whole server (**measured**, Chromium, `trace-hot.mjs`): render 13, same code 4, dialog preview 2, feature ghost 0, code transform 0, apply-feature 12, scene summary 4, file tree 26, save 12. The project has two files and no packages, so per-file and per-package costs do not show. Sites judged hot by reading are marked `read` in the list.

## What surprised

- **Bursts of renders are not superseded unless the host yields.** With an in-memory host the render never leaves the microtask queue, so the worker does not see the next request until it has finished: ten of ten renders were built and sent. The desktop built one and answered nine as superseded. Yielding one event-loop turn before each module load gave one of ten.
- **The host guard refuses every in-worker call**, because none carries a `Host` header. It belongs in the Node entry.
- **fontkit's browser build has no `openSync`**, which `lib/io/font-registry.ts` calls. That breaks the bundle without being a Node import.
- **The apply-feature route imports the package installer**, through the part catalog.
- **`child_process` is not used** anywhere in `server/src` or `lib`.
- **The engine imports a route file**: `server.ts` takes the remembered configuration from `routes/project-state.ts`.

## Routes that need more than JSON

Files and lines are in `server/src/routes`.

| Need | Routes | In a worker |
|---|---|---|
| Bytes, asked for with `fetch` | `POST /export` export.ts:331, `/pack` pack.ts:48, `/screenshot` screenshot.ts:31 | the shim returns them |
| Bytes or HTML at a URL | `/features/asset` feature-catalog.ts:34, `/files/raw` files.ts:473, `/part-catalog/asset` part-catalog.ts:201, `/workspaces/asset` workspace-catalog.ts:31, `/packages/inspected-icon` packages.ts:113, `/hub/files` and `/hub/media` hub.ts:191 and 200, `/html-view/:id/` and its files html-view.ts:162 and 130, `/print-view/:id` print-view.ts:48, `/package-ui` package-ui.ts:49 and 54 | a function cannot serve a URL: service worker or Blob URLs |
| Learning that the caller left, or that the reply went out | `/engine/restart` engine.ts:27, `/hub/search`, `/hub/inspect`, `/hub/install` hub.ts:137, 208 and 223, `/model-builds` model-builds.ts:343 | the dispatcher emits `close` and `finish` |
| Request headers or the mount path | `/agent` agent.ts:62, `/html-view` html-view.ts:81 and 208, `/package-ui` package-ui.ts:65, `/print-view` print-view.ts:72, `/hub/login` and `/hub/logout` hub.ts:253 and 278, `/publish` and its three steps publish.ts:134, 154, 169 and 185 | the dispatcher supplies them; the agent is left out |

No router in `server/src` streams. The UI builds URLs for most of the second row (`ui/src/api.ts:11238`, `:11332`, `:11346`, `:11658`, `ui/src/editor/editor-api.ts:158`). **Feature icons and image previews are among them, and the plan gives asset URLs to Phase 6, so Phase 2 needs Blob URLs or an early service worker** (inferred). The agent's own streaming router loads at run time and was not scanned.

## Not tested here

- **WebKit and Safari.** The WebKit container was not running whenever this was checked. `ENGINES=webkit node run.mjs` runs the scenario once it is up.
- **A real module loader.** The fake host's is a few regular expressions. The runner prototype answers that question.
- **Installed packages, assemblies, STEP import, text and fonts, large models** in the worker. Fonts are stubbed.
- **The file interface itself.** The prototype aliases `fs` to an in-memory shim, which shows that synchronous in-memory files suffice, not that the proposed interface fits all 227 calls.
- **Windows.** The separator list comes from reading.
- **Whether the page's UI runs on the shim.** Only a test page called it.

## Running it

From this directory, after `npm install` in `prototypes/browser`:

| Command | Does |
|---|---|
| `node run.mjs` | builds and runs the browser scenario; about 5 seconds for two engines |
| `node run-full.mjs` | the whole server in a worker (Chromium) |
| `node trace-hot.mjs` | file and hash operations per interaction (Chromium) |
| `node raw-bundle.mjs` | the shimless bundle and its import chains |
| `node scan/injection-list.mjs` | rescans and rewrites `INJECTION-LIST.md`; exits 1 on a use no rule sorts |
| `node scan/routes.mjs` | the routes and what they need |
| `node check-hash.mjs` | the JavaScript hashes against Node's |
| `npx vitest run --config prototypes/browser/server-in-worker/vitest.routes.config.ts <files>` | from the repository root: route tests on the neutral router; `REPLAY=1` replays on Express, `WITH_EXPRESS=1` uses Express alone |

The first `run-full.mjs` run let `GET /api/hub/search` attempt one request to the public hub, with an empty query and nothing about the user or project. It failed. The script now blocks every other origin.
