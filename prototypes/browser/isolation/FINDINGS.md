# Isolation: Monaco, sandboxed pages and the threaded kernel on one page

**Verdict.** Yes in Chromium 145, Firefox 146 and 162, and WebKit 26.0: on one page under COOP `same-origin` and COEP `require-corp`, Monaco, a sandboxed frame and the threaded kernel ran at the same time. **Kernel option A stands as far as isolation is concerned.** Nothing here calls for option B or C; whether threads are worth their cost is the kernel benchmark's question.

Three things have to change in the plan:

1. **A service worker cannot serve sandboxed pages as they are framed today** (feature 9). No engine asks it for a frame with the product's `sandbox` attribute, nor for any file such a page loads. A static "shell" document that the page sends its content to works in every engine, needs no service worker and keeps both of today's protections.
2. **The kernel loader must check that `SharedArrayBuffer` exists.** Where it is missing, the kernel starts normally and then hangs on the first parallel operation. That is the whole cause of the WebKitGTK stall.
3. **Ending the engine worker is not a clean stop everywhere** (feature 8). Close the kernel's thread pool first whenever the kernel still answers.

Reproduce with `node run.mjs`: 56 to 104 s, depending on what else the machine is doing. Raw answers go to `out/results.json`. `ENGINES`, `PARTS` and `STOCK` narrow a run.

## What was tested

| Name here | Browser |
|---|---|
| Chromium | Playwright's 145.0.7632.6, headless shell; the full build for Document-Isolation-Policy |
| Firefox 146 | Playwright's 146.0.1 |
| Firefox 162 | this machine's stock 162.0, no driver, throwaway profile; normal, and with permanent private browsing |
| WebKit 26.0 | Playwright's, in the container |
| WebKitGTK | this machine's 2.54.3 (GNOME Web), no driver, on a headless display |

The page uses the product's own `monaco-setup.ts` and `html-document.ts` header table, and the viewer's unmodified `dist-engines/0.2.0`. The model is the custom elbow tutorial. Everything below is **observed** unless marked **measured** or **inferred**. Timings were taken with other work running: read them as evidence of parallelism, not as a benchmark.

## Results

| Question | Chromium 145 | Firefox 146 / 162 | WebKit 26.0 | WebKitGTK 2.54.3 |
|---|---|---|---|---|
| Monaco: TypeScript diagnostic and completion, editor worker's diff, lazy chunks | works | works | works | works |
| Frame with the product's attribute: who answers | network, never the service worker | network, never the service worker | same | same |
| Static shell frame: script, image, style | works | works | works | works |
| Engine worker renders; pthread workers created / given a thread | 8 / 7 | 8 / 7 | 8 / 7 | 8 / 7, only with the patch below |
| Mesh of 48 tori on 1 and 8 threads (measured) | 1127, 211 ms | 162: 1651, 253 to 397 ms | 1651, 250 ms | 1389, 310 ms |
| Terminate while pthreads wait: all gone after | 2 s | under 0.1 s | under 0.1 s | **never** (7 of 8 stay) |
| The same, pool closed first | under 0.1 s | under 0.1 s | under 0.1 s | under 0.1 s |
| Terminate during one long kernel call | ends in 2 s | ends in under 0.1 s | ends in 0.03 to 0.2 s | ends in 0.03 to 0.23 s |
| Document-Isolation-Policy isolates the page | yes | no | no | no |

Evidence that pthreads really ran: each of eight OS threads burned about the same CPU during the eight-thread mesh (Chromium 190 to 210 ms each, WebKit 200 to 240 ms), read from `/proc`. Live workers were counted two ways: OS threads, and a Web Lock each pthread worker holds for life.

## 1. Monaco

Works unchanged, including under a strict page policy with no `unsafe-eval`. The warning in `monaco-setup.ts` that COEP complicates its workers did not show up in any engine.

## 2. Sandboxed frames

**Why the plain arrangement fails.** With `sandbox="allow-scripts allow-forms"` the document request goes to the network in all engines. On a static host that is a 404. Files the page loads by URL also go to the network, whichever attribute is used, because a document with an opaque origin has no service worker.

**Headers needed**, by who answers:

| Response | Chromium | Firefox | WebKit |
|---|---|---|---|
| Document from the network, product's attribute | COEP | COEP and CORP `cross-origin` | COEP |
| Document from the service worker (attribute with `allow-same-origin`, or none) | COEP | COEP | neither |
| Script, style, image of the page | CORP `cross-origin` | CORP `cross-origin` | CORP `cross-origin` |

COEP means `require-corp`. Sending COEP `require-corp` and CORP `cross-origin` on everything satisfies all engines.

**Two arrangements that work:**

| | Static shell (recommended) | Service worker plus `allow-same-origin` |
|---|---|---|
| How | The host serves a fixed `shell.html` with the product's policy; the page posts the HTML and its files; the shell writes them with `document.write` | The attribute gains `allow-same-origin`; the service worker's `sandbox` policy takes the origin away again |
| Page's origin | opaque; storage and parent are refused | the same |
| If the page navigates itself to a page of the app | still opaque | **gets the app's origin and can read the parent** |
| If no service worker answers | not needed | the host answers instead, without the policy (inferred) |
| The page's own files | must be inlined, or sent and turned into `blob:` URLs | must be inlined |

The product's bridge ran and posted messages in both. For the shell:

- `script-src` does not allow `blob:`, so scripts must be inlined; images may be `blob:`.
- A print view works with a policy that names the shell's script by hash: the document's own scripts were refused.
- The frame fires `load` twice, and `SandboxedFrame` takes a second `load` as the page having left. It needs to expect one more.
- In Firefox 162, `getComputedStyle` answered nothing for about 20 ms after the written document's `load`. A page that measures itself in its load handler can be caught by this.

**Network pages** (`"htmlView": { "network": true }`): a plain `<script src>` from a CDN that sends no CORP is blocked under COEP in every engine. It loads with `crossorigin` when the CDN allows CORS.

**Private windows.** Firefox 162 did run the service worker with permanent private browsing on, which contradicts feature 9. An ordinary private window was not tried.

## 3. The threaded kernel

### The WebKitGTK stall

WebKitGTK reports `crossOriginIsolated` as true and gives out shared wasm memory, but defines no `SharedArrayBuffer`, on the page or in workers. The kernel's `pthread_create` begins with `if(!globalThis.SharedArrayBuffer)return 6`, so no thread starts, and OCCT waits for good for one that never comes.

| Threads | 1 | 2 | 4 | 8 |
|---|---|---|---|---|
| As shipped | 1378 ms | hangs | hangs | hangs |
| With the constructor restored | 1389 ms | 753 ms | 427 ms | 310 ms |

- Not the thread count: two already hang.
- Not workers being late: all 8 were ready, and none was handed a thread.
- Not the parent blocking: a message to a nested worker arrives while its parent sits in `Atomics.wait`.
- Not the headless display: the same with GNOME Web on mutter and a bare web view on Xvnc.
- Not WebKit in general: WebKit 26.0 has the constructor and used 7 pthreads with no patch.

The loader-side fix, in `public/shared-memory.js`, run before the kernel:

```js
self.SharedArrayBuffer ??= new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer.constructor;
```

Whatever the product supports, the loader should refuse or go to one thread when the name is missing, rather than hang.

### Ending the worker

- **Chromium** takes 2 s to end workers that are blocked or computing, and 4 s when the engine worker was busy too. A replacement kernel starts meanwhile (0.3 to 0.5 s) and works, so for a few seconds two kernels are alive. That doubles memory for that time (inferred).
- **WebKitGTK** never ends a worker blocked in an endless wait. Each used kernel left 7 threads behind, across a page reload too. After 5 to 6 such kernels, the next failed with "Out of memory". With a busy kernel this happened in most runs, not all.
- **Closing the pool first** (`OSD_ThreadPool.DefaultPool().Init(1)`) made the end immediate everywhere. `Init(0)` does not do it: it means the default size.
- **Both WebKits** did not end a small wasm loop that calls nothing. It ran on until its code returned, and in WebKitGTK it survived a reload at full CPU. The one real kernel call tried did end, so this may not matter in practice; a hang inside some other OCCT loop could behave like the small one. It applies to a single-threaded kernel as well.

### Other observations

- The kernel uses the older wasm exception instructions (`try`): Firefox warns that they are deprecated. That answers the plan's seventh measurement.
- In Chromium, the first message a worker sent its new nested worker did not arrive while the sender blocked; later ones did. The kernel was not affected.
- A message posted to a module worker that is still in a top-level `await` can be lost (inferred from the platform's rules; the prototype avoids it).

## 4. Document-Isolation-Policy

In Chromium everything above worked the same, and it is much lighter: frames need no COEP, plain CDN scripts load in them, and popups keep their opener. Cross-origin images without CORP are still blocked in the page itself. It needs site isolation: Playwright's headless shell ignores the header, its full Chromium honours it. Firefox and WebKit ignore it, so it cannot replace COOP and COEP while those are supported.

## 5. Page policy

- **The page** can be strict: `script-src 'self'; worker-src 'self'; frame-src 'self'`, with `style-src 'unsafe-inline'` as in the viewer's policy.
- **The engine's own files** carry their own policy: `script-src 'self' 'unsafe-eval' blob:`. This exact split worked in every engine.
- `unsafe-eval` is required: the kernel's bindings are built with `new Function`. `wasm-unsafe-eval` alone fails; next to `unsafe-eval` it adds nothing.
- `blob:` is required because the viewer's worker imports the compiled model from a blob URL.

## 6. What COOP and COEP cost

| | Under COOP and COEP | Without |
|---|---|---|
| Popup of this origin, same headers | keeps its opener | keeps it |
| Popup of this origin without the headers, or of another site | handle reads as closed, no messages | keeps it |
| `window.open('')`, then writing to it | works | works |
| Opening another site twice under one tab name | two tabs | one tab |
| Image from another site without CORP | blocked; loads with `crossorigin` and CORS | loads |

A sign-in popup that posts its result back would not work; a redirect or a new tab would (inferred). Most `window.open` calls in `ui/src` pass `noopener` already.

## Not tested

- **Real Safari**, on macOS and iOS: whether `SharedArrayBuffer` is there in nested workers, whether waiting and computing workers end, memory limits, the service worker and frame results.
- Branded Chrome and Edge; Windows and macOS; phones.
- An ordinary Firefox private window beside a normal one.
- The current engine build: 0.2.0 is the viewer's published one.
- Memory held by leftover kernels was not measured, only their threads and the final failure.

## For the other prototypes

Playwright's Firefox 146 runs this wasm about four times slower than stock Firefox 162 (6285 against 1486 ms on one thread), with or without the driver attached. Whether that is the build or the version is unknown. Take Firefox timings from a stock build.
