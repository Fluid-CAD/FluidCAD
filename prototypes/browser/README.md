# Browser version: Phase 0 prototypes

Throwaway code that answers the questions the browser plan (`docs/browser-version-plan.md`, a local file) rests on. Nothing in the product imports it. Each directory holds one prototype and a `FINDINGS.md` with its answers.

| Directory | Question |
|---|---|
| `isolation/` | Do Monaco, a sandboxed frame from a service worker and the threaded kernel share one isolated page? |
| `kernel-bench/` | What does a single-threaded kernel cost against the threaded one? |
| `runner/` | Does a function-body module runner keep the desktop's source locations in every engine? |
| `storage/` | How do a real folder and browser storage behave as the project store? |
| `server-in-worker/` | What breaks when `FluidCadServer` is bundled for a worker? |

`scene-host/` is no prototype: it puts the product's module runner and `BrowserSceneHost` to the desktop's answers in real browsers (`npm start` there; `ENGINES=chromium,firefox` without the WebKit container).

Nor is `page-transport/`: it puts the page's end of the message port (`ui/src/engine-transport`) and the server's (`message-port-connections.ts`) to work in real browsers, over the product's `createEngineApp` in a worker (`npm start` there).

`project-store/` is a check of the product too: it runs the store that keeps a project's files in the browser (`server/src/project-store`) in a worker, over the browser's own storage in Chromium and Firefox and over a real folder in Chromium, which it kills while it writes (`npm start` there; `node run.mjs storage` or `folder` for one of the two). No WebKit that runs on Linux has what the store needs.

`start-screen/` runs the web app's start page, as `npm run build:web-start` at the top of the repository built it: it makes, opens, downloads, deletes and imports projects in Chromium's and Firefox's own storage, and in Chromium in folders it picks (`npm start` there; `SHOTS=<folder>` keeps pictures of the page).

## Harness

`npm install` here once, then:

- `harness/serve.mjs`: `serve({ mounts, isolation, headers, handler })`, a static server with isolation headers (`coep`, `dip` or `none`).
- `harness/browsers.mjs`: `runInBrowsers(task, { engines, serial })` runs a task in Chromium, Firefox and WebKit. `ENGINES=chromium,firefox` narrows it. Use `serial: true` for anything timed.
- `npm run webkit` starts WebKit in a container, which `runInBrowsers` connects to. Needs podman.
- `node harness/smoke.mjs` checks all of the above.

Playwright's WebKit is not Safari: it shares the engine, not the storage policy, permissions or release schedule. Findings say which claims still need a real Safari.

## Findings format

Open with the verdict and what it decides. Then a table of question, answer, engine and version, and how it was observed. Mark each answer **measured**, **observed** or **inferred**, and list what could not be tested here.
