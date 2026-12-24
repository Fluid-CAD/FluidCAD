# Module runner: findings

**Verdict: option A holds in all three engines, with one correction to the plan. WebKit ignores `sourceURL`: a frame of evaluated code has no file, line or column there.** In WebKit the runner has to load each file's function from a Blob URL instead. The rewrite, the registry and the rest of the runner are the same. With that, every statement gets the desktop's file and line in Chromium, Firefox and WebKitGTK.

**Decides:** build Phase 2 on the runner. The esbuild-wasm fallback would not avoid the WebKit problem, because its bundle is evaluated the same way (inferred).

**Still open:** "WebKit" here is the WebKitGTK 2.54.3 installed on this machine, driven by `webkitgtk.mjs`. Playwright's WebKit container never came up, and real Safari was not tested.

Reproduce with `npm start` (about a minute; `ENGINES=chromium,webkitgtk` narrows it) and `npm test`. The WebKitGTK part needs `gjs`, `Xvnc` and `dbus-run-session`, and is skipped without them.

Engines: Chromium 145.0.7632.6, Firefox 146.0.1, WebKitGTK 2.54.3, Node 24.8.0 for the desktop's side.

## Answers

| Question | Answer | Engines | How |
|---|---|---|---|
| Same file and line as the desktop? | 67 of 67 call sites: arrows, callbacks, methods, getters, class fields, static blocks, after `await`, CRLF, a path with spaces, Arabic, `%`, `@` and parentheses | all three | **measured** against the real `LocalSceneHost`, with a stub that records its caller |
| Same column? | 64 of 67. The other 3 are the desktop's own error: for a statement after an import on the same line it points one column early | all three | **measured** |
| Same with the real engine and kernel? | Type, name, file, line and column of every scene object: 35 of 35, 2 of 2, 2 of 2, 4 of 4. Dependencies alike | all three | **measured** over the conformance project plus a model using its features, kernel on one thread |
| Import and export forms, cycles, top-level await | 18 of 18 cases give the expected answer | all three | **measured** |
| Syntax errors | 13 of 13 at the right file, line and column. The parser finds them, not the engine | all three | **measured** |
| Errors thrown while evaluating | 8 of 8 kinds at the right file and line. WebKit's column for an undefined name is the name's end (11, not 4) | all three | **measured** |
| Invalidation and graph queries | `BrowserSceneHost` implements the server's `SceneHost` interface | Node | **observed** in unit tests; not yet run under `FluidCadServer` |
| Memory over 500 renders, nothing changed | Flat: 2.26 to 2.29 MB. 1 of 500 evaluations still reachable | Chromium; the count in all three | **measured** |
| Memory over 500 edits | `eval`: 2.33 to 2.40 MB. Blob loader: 2.57 to 4.19 MB, about 3.6 KB per edit of a 1.6 KB file | Chromium | **measured** |
| Memory with a native module per render (option D) | 7.3 to 37.5 MB, 500 of 500 held | Chromium; the count in all three | **measured** |
| Policy needed | See below | all three | **measured** |

WebKitGTK gives no heap figure. The resident memory `run.mjs` prints for it moves by more than 100 MB between samples, so it neither shows nor rules out growth.

## Frame formats

| Engine | Module body | Function | Other |
|---|---|---|---|
| Chromium | `    at eval (/p/a.part.js:3:7)` | `    at name (…)` | `at async eval (…)`, `at get value (…)`, `at new A (…)`, `at <static_initializer> (…)`, `at <instance_members_initializer> (…)` |
| Firefox | `@/p/a.part.js:3:7` | `name@…` | `async*@…`, `c<@…` for an inferred name, `get value@…` |
| WebKit, evaluated | `@` | `name@` | nothing to read, whatever form `sourceURL` takes |
| WebKit, Blob URL | `@blob:http://host/id:3:7` | `name@blob:…` | `map@[native code]`, `module code@…`, `A@` for a class field |

- **Spaces:** Chromium drops a `sourceURL` holding a space and Firefox cuts it there. Percent-encoding fixes both; other non-ASCII text can stay.
- **Header lines:** `new AsyncFunction` adds two lines in Chromium and Firefox. The runner evaluates a function expression, which adds none; only line 1 has a column offset.
- **Columns:** Firefox and WebKit report a different point of the call from V8. `CallSites` maps them all to V8's.
- **WebKit leaves frames out:** strict code has proper tail calls, so in `() => cylinder(1)` the arrow has no frame and the statement lands on its caller. A class field's value has a frame without a place. For WebKit the rewrite passes returned calls through the runner and computes field values in an arrow function.
- `ModuleLoader` chooses by asking the engine whether it names evaluated code, not by user agent.

## Policy

| Worker's `script-src` | `eval` loader | Blob loader | `new Function` |
|---|---|---|---|
| `'self'`, or with `'wasm-unsafe-eval'` | blocked | blocked | blocked |
| `'self' 'unsafe-eval'` | works | blocked | works |
| `'self' blob:` | blocked | works | blocked |
| `'self' 'unsafe-eval' blob:` | works | works | works |

- **Use the last row, on the worker script's own response only.** The page kept `script-src 'self'` throughout. The plan lists only `unsafe-eval`; `blob:` is new, for WebKit. `unsafe-eval` stays needed everywhere because `lib/selection/resolve-selection.ts` uses `new Function`.
- **Do not send `require-trusted-types-for 'script'` to the worker.** In Chromium and WebKitGTK it blocks plain `eval`, Blob modules and `new Function`. A policy object rescues only `eval`. Firefox 146 has no trusted types.

## Cost per render, in ms

| | Chromium | Firefox | WebKitGTK |
|---|---|---|---|
| 9 modules, 17,500 characters: first | 5.7 | 10.0 | 17.5 |
| nothing changed | 0.04 | 0.18 | 0.04 |
| entry edited | 0.42 | 0.95 | 0.90 |
| 70 modules, 189,000 characters: first | 22.5 | 57.8 | 42.4 |
| nothing changed | 0.5 | 3.0 | 0.4 |
| entry edited | 0.65 | 3.7 | 0.95 |

**Measured** with a stub engine, one run per figure on a shared machine; other runs differed by up to about half. The rewrite and the compiled function are cached by a file's text, so a render only calls the functions again.

## Parser: acorn

| | acorn 8.16 | tree-sitter (vendored) |
|---|---|---|
| Brotli size | 28.4 KB; 34.9 KB with the whole runner | 90.3 KB, plus a 55.5 KB grammar, already shipped for code edits |
| 10 files, 17,500 characters | 0.8 ms to parse, 1.8 ms for the whole rewrite | 4.3 ms to parse |
| The 13 syntax faults | all placed | 0 placed right, 9 not seen |

Acorn is chosen for correctness. A syntax error needs a place, and no engine gives a usable one for evaluated code (Chromium gives none). It is only a transitive dependency today and must become a real one.

## Where the desktop differs

Found by comparison, not fixed. In each, the runner gives the standard's answer.

- `export /* comment */ default` fails with "Unexpected token '*'".
- `({ a = 4 } = {})` on an imported name fails with "Unexpected token '.'", where the standard asks for a read-only error.
- An import read in a parameter's default, when the body declares a `var` of that name, is "not defined".
- An anonymous default function is not hoisted across a cycle.
- An imported tag function receives the module as `this`.
- A syntax error never carries a `sourceLocation`.

The runner follows the desktop, not the standard, in three places: a constant read too early in a cycle is `undefined`, sibling modules with top-level await run in order, and a missing export of a project file is `undefined`.

## For Phase 2

- `src/` is written to be carried over: no Node imports, file access injected.
- `lib`'s `StackFrames.parse` needs a per-host hook. This prototype replaces it at run time with `host.framesOf`, which maps Blob URLs to paths and columns to the source's.
- `runner.evaluating` replaces `AsyncLocalStorage` for the owning package. It is ambiguous only while several dynamic `import()`s run at once.
- Package resolution is an interface (`ScenePackages`) with no implementation yet.
- Not handled: TypeScript project files, and the old `<!--` and `-->` comments.

**For the isolation prototype:** in WebKitGTK the real kernel with eight threads had not finished a render after 15 s, on both models tried. On one thread the same renders took about 50 ms and 430 ms. Chromium and Firefox rendered with threads. **Observed**; the cause was not looked into.

## Not tested here

- Playwright's WebKit.
- Memory over many renders with the real kernel.
- Several browser versions; each engine was tried in one.

**Needs a real Safari:**

- frames of evaluated code, Blob module frames, tail calls and class fields
- Blob `import()` in a worker under the policy above, and trusted types
- memory over a long editing session, since every edit leaves one module behind
