# Kernel benchmark: threaded against single-threaded

**Verdict: stay on option A, the threaded kernel. The single-threaded kernel is the fallback, not the only build.** The plan makes it the only build if it stays within about 1.3 times the threaded time. On a boolean-heavy part it takes 2.24 to 2.41 times as long in every engine. Lofts gain almost nothing from threads, and the owner's own assembly (`rc-car`) is 1.03 to 1.17 times slower without them.

As a fallback the single-threaded kernel is sound: same geometry, a little faster than the threaded kernel limited to one thread, and it runs on a page with no isolation.

Two limits of this verdict:

- **The plan does not say how to combine models.** This takes the worst case. The geometric mean is 1.12 to 1.18, which would pass.
- **The one model that fails was written for this benchmark.** `drilled-block` is synthetic. How often real parts are that boolean-heavy is not known here.

**A WebKit crash needs a check in real Safari.** Playwright's WebKit 26.0 crashed in two of the eight memory runs, with either kernel. See below.

## Rebuild time

Median ms of a full rebuild with nothing reused (`BrowserEngineHost.render()`, previous scene dropped), after the warm-up renders. Measured. Load average was 1.7 to 4.3 of 20 CPUs when each phase started. Large models have two or three samples (`rc-car` two), small ones up to 38; `node report.mjs timed` prints the spread.

| Engine | Model | 8 threads | 4 threads | 1 thread | single-threaded | st / 8 threads |
|---|---|---:|---:|---:|---:|---:|
| Chromium 145 | circle-loft | 97.8 | 98.0 | 99.1 | 91.8 | 0.94 |
|  | square-loft | 28.1 | 28.4 | 34.3 | 29.8 | 1.06 |
|  | vase | 362 | 353 | 373 | 370 | 1.02 |
|  | guided-loft-shell | 563 | 564 | 636 | 624 | 1.11 |
|  | gear-housing | 805 | 816 | 1026 | 960 | 1.19 |
|  | drilled-block | 1623 | 1780 | 3777 | 3650 | **2.25** |
|  | rc-car | 6893 | - | - | 7412 | 1.08 |
| | *geometric mean* | | | | | 1.18 |
| Firefox 162 | circle-loft | 112 | 123 | 128 | 108 | 0.96 |
|  | square-loft | 36.9 | 38.3 | 43.6 | 35.8 | 0.97 |
|  | vase | 467 | 460 | 468 | 429 | 0.92 |
|  | guided-loft-shell | 699 | 718 | 777 | 729 | 1.04 |
|  | gear-housing | 1327 | 1340 | 1638 | 1617 | 1.22 |
|  | drilled-block | 1866 | 2252 | 4368 | 4179 | **2.24** |
|  | rc-car | 9052 | - | - | 10620 | 1.17 |
| | *geometric mean* | | | | | 1.16 |
| WebKit 26.0 | circle-loft | 117 | 135 | 137 | 107 | 0.91 |
|  | square-loft | 38.3 | 46.4 | 47.8 | 37.9 | 0.99 |
|  | vase | 460 | 487 | 493 | 402 | 0.88 |
|  | guided-loft-shell | 682 | 694 | 776 | 704 | 1.03 |
|  | gear-housing | 991 | 1087 | 1368 | 1102 | 1.11 |
|  | drilled-block | 1704 | 2185 | 4468 | 3935 | **2.31** |
|  | rc-car | 9153 | - | - | 9444 | 1.03 |
| | *geometric mean* | | | | | 1.12 |
| Node 24.8 | circle-loft | 106 | 104 | 111 | 104 | 0.98 |
|  | square-loft | 35.7 | 36.4 | 54.2 | 35.0 | 0.98 |
|  | vase | 423 | 441 | 424 | 406 | 0.96 |
|  | guided-loft-shell | 638 | 639 | 714 | 692 | 1.08 |
|  | gear-housing | 971 | 934 | 1244 | 1148 | 1.18 |
|  | drilled-block | 1762 | 1963 | 4388 | 4253 | **2.41** |
|  | rc-car | 8455 | - | - | 8968 | 1.06 |
| | *geometric mean* | | | | | 1.17 |

- The plan inferred 1.7 to 2 times for mesh-heavy renders. The lofts do not show it: a round loft has one wall face, and one face is meshed on one thread.
- Chromium was a little faster than Node on every model here.
- The single-threaded build was 1 to 20% faster than the threaded build at one thread on the four larger parts. The one-thread setting is a fallback with no second artefact, but it still needs isolation to load.
- The first render in a fresh worker took up to 6 times the steady time on models under 150 ms, and 1.0 to 1.7 times on the rest.

WebKitGTK 2.54.3 was not in the timed pass. In a sanity run with a load of 5 to 7 and `SharedArrayBuffer` patched in, `drilled-block` took 1853 ms on 8 threads and 4081 ms single-threaded (2.20 times).

### How many threads

Four threads against eight, on the six parts (`rc-car` was not run with four):

| Engine | drilled-block | Worst of the others |
|---|---:|---:|
| Chromium | +10% | +1% |
| Node | +11% | +4% |
| Firefox | +21% | +10% |
| WebKit | +28% | +21% (square-loft, 38 against 46 ms) |

Eight idle threads instead of one cost 32 MB of process memory in Chromium at start, and 58 MB after a boolean-heavy model. In WebKit it was about 115 and 240 MB, from separate runs. Four threads were not measured for memory.

So most of the gain is there by four threads. **Suggestion (a judgement):** keep eight on desktop-class machines, since the memory saved in Chromium is small and Firefox and WebKit still gain; use four where memory is short. The default already follows the CPU count below eight.

## Start and restart

Median ms from `new Worker` to engine ready, files served from localhost. Measured. Threaded / single-threaded:

| Engine | Cold | Warm reload | Restart from scratch | Restart from a kept compiled module |
|---|---:|---:|---:|---:|
| Chromium | 278 / 270 | 245 / 231 | 239 / 231 | 178 / 156 |
| Firefox | 744 / 795 | 699 / 637 | 677 / 662 | 471 / 434 |
| WebKit | 546 / 564 | 484 / 442 | 495 / 432 | 331 / 307 |
| Node | 356 / 275 | 305 / 276 | 322 / 283 | 284 / 224 |

- Keeping the compiled module saves 12 to 34% of a restart (Node included). Restart is under 0.7 s everywhere, so terminate-and-recreate is a usable Stop.
- In Chromium the old kernel's threads live on for 1.9 s after `terminate()`, and process memory peaks at 516 MB. With the pool closed first they are gone at once and the peak is 355 MB. No lingering was seen in Firefox, WebKit or Node.

## Memory

Proportional set size of all the engine's processes, in MB, the browser itself included. Measured.

| Engine | Kernel | Before | Started | After `drilled-block` | After seven restarts | After terminate |
|---|---|---:|---:|---:|---:|---:|
| Chromium | 8 threads | 168 | 310 | 418 | 513 | 385 |
| | 1 thread | 168 | 278 | 360 | 379 | 279 |
| | single-threaded | 169 | 275 | 355 | 360 | 262 |
| Firefox | 8 threads | 532 | 944 | 873 | 1054 | 749 |
| | 1 thread | 501 | 898 | 874 | 999 | 739 |
| | single-threaded | 471 | 887 | 864 | 972 | 737 |
| WebKit | 8 threads (rerun) | 379 | 839 | 1493 | 1542 | 589 |
| | 1 thread | 387 | 724 | 1251 | 1287 | 527 |
| | single-threaded (rerun) | 388 | 702 | 990 | 1020 | 504 |

The single-threaded kernel restarted six times, not seven. The reruns replace the two crashed runs; load was 3 to 11 when they started. Node is left out: its variants share one process, so later rows start from what earlier ones left. The wasm heap reached 184 MB with eight threads and 128 MB with one or none.

## STEP import

Seconds to import, then to load and mesh, and the wasm heap's peak. Measured, one run each.

| Engine | Kernel | 39 MB, 12 solids | 8 MB, 58 solids | Heap peak | Browser processes, 39 MB file |
|---|---|---:|---:|---:|---:|
| Chromium | threaded | 4.7 + 4.1 | 1.8 + 2.0 | 551 MB | 821 MB |
| | single | 4.3 + 5.3 | 1.9 + 2.5 | 459 MB | 683 MB |
| Firefox | threaded | 5.5 + 5.3 | 2.4 + 2.6 | 551 MB | 1234 MB |
| | single | 4.9 + 6.6 | 2.2 + 3.0 | 459 MB | 1121 MB |
| WebKit | threaded | 5.4 + 5.8 | 2.6 + 3.2 | 551 MB | **3090 MB** |
| | single | 4.7 + 6.9 | 2.3 + 3.4 | 459 MB | **2226 MB** |
| Node | threaded | 5.2 + 4.7 | 2.3 + 2.4 | 551 MB | - |
| | single | 4.7 + 6.5 | 2.1 + 3.0 | 459 MB | - |

The heap grows in steps of about 20% and never shrinks, so a peak overstates what was used by up to that much. An import blocks the worker for about 10 s, so it needs a progress sign. WebKit's process memory is 3 to 4 times Chromium's for the same import; with the small limits of phones that could fail (inferred).

## The WebKit crash

**It is a real crash of the page's process, inside WebKit, not the kernel running out of memory.** Two of the three WebKit memory runs in the timed pass ended with "Target page, context or browser has been closed": the one with eight threads and the single-threaded one.

- Observed: both are segmentation faults of `WPEWebProcess` on a worker thread, at the same instruction of `libWPEWebKit` (offset 0x5448f15).
- Observed: that instruction reads a wasm local, and the bytes being run were `local.get`. In both, the register holding the address of the locals was not even aligned, so it held a wrong value.
- Inferred: this is a fault in WebKit's wasm interpreter. Wasm code cannot set that register, so neither kernel can have caused it by a memory error of its own.
- No sign of memory pressure: the kernel log shows no out-of-memory kill at either crash, the container has no memory limit, and the reruns that passed peaked at a 184 MB heap. My process accounting only reads `/proc`.
- Intermittent: three reruns passed, two single-threaded and one with eight threads. In all, two of eight memory runs crashed. The other WebKit phases, with over 70 more kernel starts, had none. What triggers it is not known.

**For the product:** a crash like this takes the whole page, editor included, not just the engine worker. A watchdog in the page cannot catch it. Unsaved edits must survive it, so the browser version needs its edits stored as they are made. Whether real Safari has the fault is unknown and should be tested first on a Mac: start a kernel, render `drilled-block`, replace the kernel, some hundred times.

## Other questions

| Question | Answer | Engine | How |
|---|---|---|---|
| Same geometry from both kernels? | Yes, on all seven models: equal bodies, faces, edges and triangles, volume within 1e-9 | Node, Chromium, Firefox, WebKit | observed |
| Is the comparison like for like? | Yes. The provenance of both files names the same sources, OCCT commit, emsdk and flags. The only differences are `-pthread`, `USE_PTHREADS`, `PTHREAD_POOL_SIZE`, `SHARED_MEMORY`, the `PThread` export and wasm-opt's `--enable-threads`. The `.d.ts` files match apart from the name. The installed 2.1.0 is byte-identical to the checkout's `dist/` | - | observed |
| Single-threaded kernel without isolation? | Starts and renders with no COOP or COEP | Chromium, Firefox, WebKit, WebKitGTK | observed |
| Download size | Threaded 24.0 MB, 5.22 MB as brotli. Single-threaded 24.4 MB, 5.24 MB | - | measured |

## Exceptions and minimum browsers

Both builds use the **legacy** wasm exception instructions: `try`, `delegate` and `rethrow` are present, `try_table` and `throw_ref` are not (observed, disassembled with `wasm-opt -S`).

| Needs | Chrome | Firefox | Safari |
|---|---|---|---|
| Legacy exceptions | 95 | 100 | 15.2 |
| Fixed-width SIMD | 91 | 89 | 16.4 |
| Module workers | 80 | 114 | 15 |
| Workers started by workers (threaded only) | 69 | 34 | 16.4 |
| **Floor of this kernel in a module worker** | **95** | **114** | **16.4** |

Versions are from webassembly.org's `features.json` and MDN's compatibility data, not tested here. Neither build is limited by its exceptions. Firefox logs that the legacy form is deprecated (seen by the isolation prototype).

## What to carry into the product

- **A single-threaded kernel must keep OCCT's pool at one slot.** The package wrapper passes `pthreadPoolSize` to `OSD_ThreadPool.DefaultPool`, and by OCCT's source a larger pool would wait forever on threads that cannot start (inferred from the source, not run). `build-kernel.sh` pins it to 1. The engine itself needed no change.
- **Close the pool before `terminate()` when the kernel still answers**: `OSD_ThreadPool.DefaultPool().Init(1)`. A stuck kernel cannot be asked, so Stop has to allow for two kernels at once.
- **Check for `SharedArrayBuffer` before starting the threaded kernel.** Without it WebKitGTK hung on the first render at 8 and at 4 threads, and worked at 1. The bench patches it in there, and those rows say so.
- **Keep the URL of a model module short.** Loading the assembly from a `data:` URL took 35 s a render in Node against 9 s from a file. The engine records a stack trace per statement, and each line of it carries the URL (the cause is inferred). Blob URLs are short.
- STEP import needs only an in-memory `mkdirSync` and `writeFileSync`; `src/shims/fs.js` is all of it.

## Method

- `build-kernel.sh` derives `build-configs/fluidcad_single.yml` from the kernel checkout's threaded config and links it in `ghcr.io/taucad/opencascade.js:3.1.0-single-threaded` (2.4 GB download, 9.2 GB on disk). It took 12 minutes on a busy machine. It writes only to `dist/`.
- `build-worker.mjs` bundles the repository's `lib/dist` into a worker like the viewer's, and the models ahead of time, so the in-browser compile is in no timing. `make-step.mjs` writes the STEP files.
- `run.mjs` measures, `timed.sh` is the full pass, `report.mjs <label>` prints the tables. A call that does not finish in 45 s is recorded as a stall.
- Models: from the loft study, `circle-loft`, `square-loft`, `vase` and `guided-loft-shell`; `gear-housing`, the prismatic tutorial part; `drilled-block`, 45 crossing holes and 9 bosses; `rc-car` from the assembly study, read from the owner's sample projects and not copied here (`RC_CAR` sets the path).
- Chromium 145 and WebKit 26.0 are Playwright's. Firefox 162 and WebKitGTK 2.54.3 are this machine's. Playwright's Firefox 146 is several times slower on this wasm and is left out.
- Engines ran one after another, each kernel in a fresh browser. The raw results are in `dist/results/timed` and, for the WebKit reruns, `dist/results/webkit-memory` (not committed).
- Node runs the same worker bundle in a worker thread, not the desktop server.

## Not tested here

- Real Safari on macOS, iPadOS and iOS: the crash above, every timing, memory limits, and whether terminated threads end.
- Windows, macOS, ARM, and machines with fewer cores. This one has 20 logical CPUs, which favours threads; with 2 to 4 cores the threaded gain should be smaller (inferred).
- Real download time: files came from localhost.
- Phones and tablets.
